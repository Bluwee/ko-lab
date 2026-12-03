/* =====================================================================
   SEQ – 16-Step-Hip-Hop-Sequencer im PLAY-Tab (K.O.-II-Hardware-Look)
   Touch-Regel: Steps, Mute- und Level-Tasten sind normale Buttons (touch-action: manipulation)
   → vertikales Scrollen am Tablet bleibt überall möglich. touch-action:none nur auf den Knob-Kreisen.
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { LIVE } from '../audio/live';
import { toAudioBuffer } from '../audio/prepare';
import {
  BPM_MAX, BPM_MIN, GROOVES, LEVELS, SEQ_STEPS, SEQ_TRACKS, SWING_MAX, SWING_MIN, Sequencer,
  bounceLoop, groovePattern, sanitizePattern, trackSample, type SeqPattern, type StepVal,
} from '../audio/sequencer';
import { bus, status } from '../state/bus';
import { INIT_SETTINGS, clone } from '../state/settings';
import { STATE, holder, nextNumbered } from '../state/store';
import { addRecorded, loadStarterKit, setBusy } from './actions';
import { $, $$, esc, fmtSec, markSeg, pad2 } from './dom';
import { Knob } from './knob';

interface SeqStore { pattern: SeqPattern; bars: 1 | 2; groove: string | null }

export const SEQUI = {
  st: { pattern: groovePattern(GROOVES[0]), bars: 1, groove: GROOVES[0].id } as SeqStore,
  seq: null as Sequencer | null,
  bpmKnob: null as Knob | null,
  swingKnob: null as Knob | null,
  stepEls: [] as HTMLButtonElement[][],
  ledEls: [] as HTMLElement[],
  ph: -1,

  load(): void {
    try {
      const raw = localStorage.getItem('kolab.seq');
      if (raw) {
        const o = JSON.parse(raw) as Partial<SeqStore>;
        this.st.pattern = sanitizePattern(o.pattern);
        this.st.bars = o.bars === 2 ? 2 : 1;
        this.st.groove = typeof o.groove === 'string' ? o.groove : null;
      }
    } catch { /* ok */ }
  },
  save(): void { try { localStorage.setItem('kolab.seq', JSON.stringify(this.st)); } catch { /* ok */ } },

  build(): void {
    this.load();
    this.seq = new Sequencer(this.st.pattern);
    const p = this.st.pattern;
    this.bpmKnob = new Knob({
      label: 'BPM', min: BPM_MIN, max: BPM_MAX, step: 1, def: 88, main: true, fmt: v => v.toFixed(0) + ' BPM',
      onChange: v => { this.st.pattern.bpm = v; this.edited(false); },
    });
    this.swingKnob = new Knob({
      label: 'SWING', min: SWING_MIN, max: SWING_MAX, step: 0.01, def: 0.58, fmt: v => Math.round(v * 100) + ' %',
      onChange: v => { this.st.pattern.swing = v; this.edited(false); },
    });
    this.bpmKnob.set(p.bpm); this.swingKnob.set(p.swing);
    $('#knBpm').appendChild(this.bpmKnob.el);
    $('#knSwing').appendChild(this.swingKnob.el);
    $('#seqGrooves').innerHTML = GROOVES.map(g => `<button data-v="${g.id}">${esc(g.name.toUpperCase())}<small>${g.bpm} BPM · ${Math.round(g.swing * 100)} %</small></button>`).join('');

    // Raster: Playhead-LEDs + 6 Spuren × 16 Steps in 4er-Gruppen
    const grid = $('#seqGrid');
    const groups = (cls: string, mk: (i: number) => string) =>
      Array.from({ length: 4 }, (_, gI) => `<div class="sgrp">${Array.from({ length: 4 }, (_, k) => mk(gI * 4 + k)).join('')}</div>`).join('');
    let h = `<div class="seq-row seq-leds"><div class="seq-head"><span class="st-n">STEP</span></div><div class="seq-steps">${groups('led', i => `<span class="sled${i % 4 === 0 ? ' beat' : ''}">${i + 1}</span>`)}</div></div>`;
    for (let t = 0; t < SEQ_TRACKS; t++) {
      h += `<div class="seq-row" data-t="${t}"><div class="seq-head">
        <span class="st-n">${pad2(t + 1)}</span><span class="st-name"></span>
        <button class="st-m" data-mute="${t}" title="Mute">M</button>
        <button class="st-lv" data-lv="${t}" title="Spur-Lautstärke / Accent-Stufe"></button></div>
        <div class="seq-steps">${groups('stp', i => `<button class="stp${i % 4 === 0 ? ' beat' : ''}" data-t="${t}" data-s="${i}" aria-label="Spur ${t + 1} Step ${i + 1}"></button>`)}</div></div>`;
    }
    grid.innerHTML = h;
    this.ledEls = $$('#seqGrid .sled');
    this.stepEls = Array.from({ length: SEQ_TRACKS }, (_, t) => $$<HTMLButtonElement>(`#seqGrid .stp[data-t="${t}"]`));

    grid.addEventListener('click', e => {
      const el = e.target as Element;
      const stp = el.closest<HTMLElement>('.stp');
      if (stp) { // Tippen: AUS → AN → ACCENT → AUS
        const t = +stp.dataset.t!, s = +stp.dataset.s!, tr = this.st.pattern.tracks[t];
        tr.steps[s] = ((tr.steps[s] + 1) % 3) as StepVal;
        if (tr.steps[s] && !this.seq!.playing) this.audition(t, tr.steps[s]);
        this.edited(); return;
      }
      const m = el.closest<HTMLElement>('[data-mute]');
      if (m) { const tr = this.st.pattern.tracks[+m.dataset.mute!]; tr.mute = !tr.mute; this.edited(false); return; }
      const lv = el.closest<HTMLElement>('[data-lv]');
      if (lv) {
        const t = +lv.dataset.lv!, tr = this.st.pattern.tracks[t];
        tr.level = LEVELS[(LEVELS.indexOf(tr.level) + 1) % LEVELS.length];
        if (!this.seq!.playing) this.audition(t, 2);
        this.edited(false);
      }
    });
    $('#seqGrooves').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const g = GROOVES.find(x => x.id === b.dataset.v); if (!g) return;
      this.setPattern(groovePattern(g, this.st.pattern), g.id);
      status(`GROOVE · ${g.name.toUpperCase()} · ${g.bpm} BPM · SWING ${Math.round(g.swing * 100)} %`, 'ok', 2400);
    });
    $('#seqBars').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      this.st.bars = b.dataset.v === '2' ? 2 : 1; this.save(); this.refresh();
    });
    $('#seqPlay').addEventListener('click', () => this.toggle());
    $('#seqClear').addEventListener('click', () => {
      const p = this.st.pattern;
      p.tracks.forEach(t => { t.steps.fill(0); });
      this.edited();
      status('PATTERN GELEERT · BPM & SWING BLEIBEN', 'ok', 1800);
    });
    $('#seqBounce').addEventListener('click', () => { void this.bounce(); });
    $('#seqKit').addEventListener('click', () => { void loadStarterKit(); });
    this.refresh();
  },

  setPattern(p: SeqPattern, groove: string | null): void {
    this.st.pattern = p; this.st.groove = groove;
    if (this.seq) this.seq.pattern = p;
    this.bpmKnob!.set(p.bpm); this.swingKnob!.set(p.swing);
    this.save(); this.refresh();
  },
  /** Änderung am Pattern → Groove-Markierung lösen (nur bei Step-Änderungen), speichern, neu zeichnen */
  edited(stepsChanged = true): void {
    if (stepsChanged) this.st.groove = null;
    this.save(); this.refresh();
  },

  toggle(): void {
    const s = this.seq!;
    if (s.playing) { s.stop(); this.setPh(-1); }
    else {
      if (!STATE.samples.length) { status('KEINE SAMPLES · ERST „LOAD STARTER KIT“ ODER EIGENE SAMPLES LADEN', 'err', 4000); return; }
      s.start();
      status(`SEQ ▶ ${this.st.pattern.bpm} BPM · SWING ${Math.round(this.st.pattern.swing * 100)} % · FX-RACK LIVE DREHBAR`, 'ok', 2600);
    }
    this.refresh();
  },
  stop(): void { if (this.seq?.playing) this.toggle(); },

  /** Einzelnen Hit vorhören (beim Setzen von Steps, Sequencer gestoppt) */
  audition(t: number, val: StepVal): void {
    const smp = trackSample(t); if (!smp) return;
    LIVE.ensure();
    this.seq!.trigger(t, smp, holder().settings, 0, val);
  },

  async bounce(): Promise<void> {
    if (STATE.busy) return;
    if (!STATE.samples.length) { status('KEINE SAMPLES FÜR DEN BOUNCE', 'err'); return; }
    const p = this.st.pattern, bars = this.st.bars, rack = holder().settings;
    const ctx = ENGINE.init();
    setBusy(true); status(`BOUNCE ${bars} TAKT${bars > 1 ? 'E' : ''} · ${p.bpm} BPM …`, 'busy', 0);
    try {
      const r = await bounceLoop(p, bars, rack, ctx.sampleRate);
      if (!r) { status('PATTERN IST LEER (ODER ALLE SPUREN GEMUTET)', 'err', 3500); return; }
      const buf = toAudioBuffer(r.channels, r.sampleRate);
      // Bounce enthält bereits das FX-Rack → neutrale Settings; Loop exakt halten (kein Trim, keine Fades)
      const set = clone(INIT_SETTINGS), hw = rack.workshop;
      set.workshop.rate = hw.rate; set.workshop.speedHack = hw.speedHack;
      set.workshop.autoTrim = false; set.workshop.fades = false;
      const prefix = `Loop_${p.bpm}BPM`;
      const smp = addRecorded(`${prefix}_${pad2(nextNumbered(prefix))}`, buf, { settings: set, preset: null, presetDirty: false });
      smp.loop = true;
      bus.dirty = true;
      status(`${smp.name} IN DER LISTE · ${bars} TAKT${bars > 1 ? 'E' : ''} · ${fmtSec(r.seconds)} · NAHTLOS LOOPBAR`, 'ok', 6000);
    } catch (e) {
      console.error(e); status('BOUNCE-FEHLER: ' + ((e as Error).message || e), 'err', 7000);
    } finally { setBusy(false); }
  },

  setPh(step: number): void {
    if (step === this.ph) return;
    if (this.ph >= 0) { this.ledEls[this.ph]?.classList.remove('on'); this.stepEls.forEach(r => r[this.ph]?.classList.remove('ph')); }
    this.ph = step;
    if (step >= 0) { this.ledEls[step]?.classList.add('on'); this.stepEls.forEach(r => r[step]?.classList.add('ph')); }
  },

  /** rAF: Playhead exakt zum hörbaren Zeitpunkt nachführen */
  frame(): void {
    const s = this.seq;
    if (!s || !s.playing || !ENGINE.ctx) return;
    const ctx = ENGINE.ctx, now = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    let step = -1;
    while (s.queue.length && s.queue[0].time <= now) step = s.queue.shift()!.step;
    if (step >= 0) this.setPh(step);
  },

  /** Spurnamen = erste 6 Samples (läuft bei jeder Listenänderung über UI.refresh) */
  refreshNames(): void {
    for (let t = 0; t < SEQ_TRACKS; t++) {
      const row = document.querySelector<HTMLElement>(`#seqGrid .seq-row[data-t="${t}"]`); if (!row) continue;
      const smp = trackSample(t);
      row.querySelector('.st-name')!.textContent = smp ? smp.name : '— LEER —';
      row.classList.toggle('empty', !smp);
    }
    const empty = !STATE.samples.length;
    $('#seqKit').style.display = empty ? '' : 'none';
    ($('#seqBounce') as HTMLButtonElement).disabled = empty || STATE.busy;
  },

  refresh(): void {
    const p = this.st.pattern, playing = !!this.seq?.playing;
    for (let t = 0; t < SEQ_TRACKS; t++) {
      const tr = p.tracks[t];
      this.stepEls[t].forEach((el, i) => { el.classList.toggle('on', tr.steps[i] > 0); el.classList.toggle('acc', tr.steps[i] === 2); });
      const row = document.querySelector<HTMLElement>(`#seqGrid .seq-row[data-t="${t}"]`)!;
      row.classList.toggle('muted', tr.mute);
      row.querySelector('.st-m')!.classList.toggle('on', tr.mute);
      row.querySelector('.st-lv')!.textContent = 'VOL ' + Math.round(tr.level * 100);
    }
    markSeg('#seqGrooves', this.st.groove || '');
    markSeg('#seqBars', this.st.bars);
    $('#seqPlay').classList.toggle('playing', playing);
    $('#seqIco').textContent = playing ? '■' : '▶';
    $('#seqLbl').textContent = playing ? 'STOP' : 'PLAY';
    if (!playing) this.setPh(-1);
    this.refreshNames();
  },
};
