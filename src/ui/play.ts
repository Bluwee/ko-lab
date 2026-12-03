/* =====================================================================
   PLAY – 3×4 Pads + OP-1-Style Smart-Keyboard + Live-Resampling (REC)
   Touch: touch-action:none NUR auf einzelnen Pads/Tasten (.kpad, .kb/.pk).
   ===================================================================== */
import { Capture } from '../audio/capture';
import { ENGINE } from '../audio/engine';
import { LIVE, type LiveVoice } from '../audio/live';
import { effectiveTrim, getRegionBuffer, liveGain, toAudioBuffer, trimRecording } from '../audio/prepare';
import type { SynthType } from '../audio/synths';
import { SYNTH_OCT } from '../audio/synths';
import { clamp, semisToRate } from '../audio/util';
import { MIDI } from '../midi/manager';
import { status } from '../state/bus';
import { CHORDS, NOTE_NAMES, SCALES, isBlack, type ChordId, type ScaleId } from '../state/music';
import { INIT_SETTINGS, clone } from '../state/settings';
import { STATE, current, holder, nextNumbered } from '../state/store';
import { addRecorded } from './actions';
import { $, esc, fmtSec, markSeg, pad2 } from './dom';

export const PAD_CODES = ['Digit1', 'Digit2', 'Digit3', 'KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'KeyX', 'KeyC'];
export const KEY_CODES: Record<string, number> = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16, Quote: 17 };
const KEYLABEL: Record<string, string> = {};
[...PAD_CODES, ...Object.keys(KEY_CODES)].forEach(c => { KEYLABEL[c] = c.replace('Key', '').replace('Digit', '').replace('Semicolon', ';').replace('Quote', "'"); });

export type KeySource = 'sample' | SynthType;
export interface PlayState { mode: 'pads' | 'keys' | 'seq'; src: KeySource; oct: number; root: number; scale: ScaleId; chord: ChordId; choke: boolean }

interface Held { notes: number[]; voices: LiveVoice[] }

export const PLAY = {
  st: { mode: 'pads', src: 'rhodes', oct: 4, root: 0, scale: 'off', chord: 'single', choke: true } as PlayState,
  padEls: [] as HTMLButtonElement[],
  padCount: new Array<number>(12).fill(0),
  keyEls: new Map<number, HTMLDivElement>(),
  held: new Map<string, Held>(),
  downCount: new Map<number, number>(),
  ptr: new Map<number, number>(),

  load(): void { try { Object.assign(this.st, JSON.parse(localStorage.getItem('kolab.play') || '{}')); } catch { /* ok */ } },
  save(): void { try { localStorage.setItem('kolab.play', JSON.stringify(this.st)); } catch { /* ok */ } },
  base(): number { return 12 * (this.st.oct + 1); },

  build(): void {
    this.load();
    // Pads
    const box = $('#pads');
    for (let i = 0; i < 12; i++) {
      const el = document.createElement('button');
      el.className = 'kpad';
      el.innerHTML = `<span class="pn">${pad2(i + 1)}</span><span class="pkey"></span><span class="pname"></span><span class="pmeta"></span>`;
      el.addEventListener('pointerdown', e => { if (e.button > 0) return; e.preventDefault(); el.classList.add('down'); this.hitPad(i, 1); });
      (['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const).forEach(t => el.addEventListener(t, () => el.classList.remove('down')));
      el.addEventListener('contextmenu', e => e.preventDefault());
      box.appendChild(el); this.padEls.push(el);
    }
    // Grundton-Buttons
    $('#kRoot').innerHTML = NOTE_NAMES.map((n, i) => `<button data-v="${i}">${n}</button>`).join('');
    // Segment-Schalter
    const seg = (id: string, key: keyof PlayState, num = false) => $(id).addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      this.allOff();
      (this.st as unknown as Record<string, unknown>)[key] = num ? +b.dataset.v! : b.dataset.v;
      this.save(); this.refresh();
    });
    seg('#playMode', 'mode'); seg('#kSrc', 'src'); seg('#kChord', 'chord'); seg('#kScale', 'scale'); seg('#kRoot', 'root', true);
    $('#octDn').addEventListener('click', () => this.octave(-1));
    $('#octUp').addEventListener('click', () => this.octave(1));
    $('#btnChoke').addEventListener('click', () => { this.st.choke = !this.st.choke; this.save(); this.refresh(); });
    $('#btnRec').addEventListener('click', () => { void (REC.active ? REC.stop() : REC.start()); });
    // Keyboard: Multi-Touch + Glissando über Pointer Capture am Keyboard-Container
    const kb = $('#kb');
    kb.addEventListener('pointerdown', e => {
      const k = (e.target as Element).closest<HTMLElement>('.pk'); if (!k || e.button > 0) return;
      e.preventDefault();
      try { kb.setPointerCapture(e.pointerId); } catch { /* ok */ }
      const o = +k.dataset.o!; this.ptr.set(e.pointerId, o);
      this.noteOn('p' + e.pointerId, this.base() + o, this.velFrom(e, k));
    });
    kb.addEventListener('pointermove', e => {
      if (!this.ptr.has(e.pointerId)) return;
      const el = document.elementFromPoint(e.clientX, e.clientY), k = el && el.closest ? el.closest<HTMLElement>('.pk') : null;
      if (!k) return;
      const o = +k.dataset.o!;
      if (o !== this.ptr.get(e.pointerId)) { this.ptr.set(e.pointerId, o); this.noteOn('p' + e.pointerId, this.base() + o, this.velFrom(e, k)); }
    });
    const end = (e: PointerEvent) => { if (!this.ptr.has(e.pointerId)) return; this.ptr.delete(e.pointerId); this.noteOff('p' + e.pointerId); };
    (['pointerup', 'pointercancel', 'lostpointercapture'] as const).forEach(t => kb.addEventListener(t, end));
    kb.addEventListener('contextmenu', e => e.preventDefault());
    this.buildKeys();
    // Echte Tastenbeschriftung (z. B. QWERTZ) falls verfügbar
    try {
      const kbd = (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
      if (kbd && kbd.getLayoutMap) kbd.getLayoutMap().then(m => {
        for (const c of Object.keys(KEYLABEL)) { const v = m.get(c); if (v) KEYLABEL[c] = v.toUpperCase(); }
        this.buildKeys(); this.refresh();
      }).catch(() => { /* ok */ });
    } catch { /* ok */ }
    this.refresh();
  },
  velFrom(e: PointerEvent, k: HTMLElement): number { const r = k.getBoundingClientRect(); return clamp(0.55 + 0.45 * (e.clientY - r.top) / Math.max(1, r.height), 0.4, 1); },
  buildKeys(): void {
    const kb = $('#kbIn'); kb.innerHTML = ''; this.keyEls.clear();
    const inv: Record<number, string> = {};
    for (const [c, o] of Object.entries(KEY_CODES)) inv[o] = KEYLABEL[c];
    let whites = 0;
    for (let o = 0; o <= 24; o++) if (!isBlack(o)) whites++;
    const ww = 100 / whites;
    let wi = 0;
    for (let o = 0; o <= 24; o++) {
      const el = document.createElement('div'), black = isBlack(o);
      el.className = 'pk ' + (black ? 'b' : 'w'); el.dataset.o = String(o);
      if (black) { el.style.left = (wi * ww - ww * 0.31) + '%'; el.style.width = (ww * 0.62) + '%'; }
      else { el.style.left = (wi * ww) + '%'; el.style.width = `calc(${ww}% - 3px)`; wi++; }
      el.innerHTML = `<span class="kl">${inv[o] != null ? esc(inv[o]) : ''}</span><span class="nn"></span><span class="sc"></span>`;
      kb.appendChild(el); this.keyEls.set(o, el);
    }
  },
  octave(d: number): void { this.allOff(); this.st.oct = clamp(this.st.oct + d, 1, 6); this.save(); this.refresh(); },
  /** Tonart von außen setzen (MIC → Key-Scan) */
  setKey(root: number, scale: ScaleId): void {
    this.allOff();
    this.st.root = root; this.st.scale = scale; this.st.mode = 'keys';
    this.save(); this.refresh();
  },
  refresh(): void {
    const st = this.st;
    markSeg('#playMode', st.mode); markSeg('#kSrc', st.src); markSeg('#kChord', st.chord); markSeg('#kScale', st.scale); markSeg('#kRoot', st.root);
    $('#padsBox').style.display = st.mode === 'pads' ? '' : 'none';
    $('#keysBox').style.display = st.mode === 'keys' ? '' : 'none';
    $('#seqBox').style.display = st.mode === 'seq' ? '' : 'none';
    $('#btnChoke').classList.toggle('on', st.choke);
    $('#octV').textContent = 'C' + st.oct + (st.src === 'bass' ? ' (−2 OKT)' : '');
    const base = this.base(), sc = st.scale === 'off' ? null : SCALES[st.scale];
    for (const [o, el] of this.keyEls) {
      const rel = ((base + o - st.root) % 12 + 12) % 12;
      el.classList.toggle('insc', !!sc && sc.includes(rel));
      el.classList.toggle('root', !!sc && rel === 0);
      el.classList.toggle('down', (this.downCount.get(base + o) || 0) > 0);
      el.querySelector('.nn')!.textContent = (o % 12 === 0) ? 'C' + (st.oct + Math.floor(o / 12)) : '';
    }
    this.refreshPads();
  },
  refreshPads(): void {
    for (let i = 0; i < 12; i++) {
      const el = this.padEls[i], smp = STATE.samples[i];
      if (!el) continue;
      el.classList.toggle('empty', !smp);
      el.querySelector('.pkey')!.textContent = KEYLABEL[PAD_CODES[i]];
      el.querySelector('.pname')!.textContent = smp ? smp.name : '— LEER —';
      el.querySelector('.pmeta')!.textContent = smp ? `${fmtSec((effectiveTrim(smp).e - effectiveTrim(smp).s) / smp.buffer.sampleRate)} · MIDI ${36 + i}` : `MIDI ${36 + i}`;
      el.classList.toggle('playing', this.padCount[i] > 0);
    }
  },
  /** Pad triggern (Touch, Tastatur, MIDI) – live durch das FX-Rack, optional Choke */
  hitPad(i: number, vel = 1): void {
    const smp = STATE.samples[i];
    if (!smp) { status(`PAD ${pad2(i + 1)} IST LEER · SAMPLES LINKS LADEN`, 'err', 1800); return; }
    const tr = effectiveTrim(smp);
    LIVE.choke(v => v.group === 'pad' && (this.st.choke || v.padIndex === i));
    LIVE.ensure();
    const v = LIVE.playBuffer(getRegionBuffer(smp, tr.s, tr.e, holder().settings, LIVE.wk()), { rate: LIVE.rate(), gain: liveGain(smp) * (0.35 + 0.65 * vel), group: 'pad' });
    v.padIndex = i;
    this.padCount[i]++; this.padEls[i].classList.add('playing');
    MIDI.lightPad(i, true);
    v.onEnd = () => {
      this.padCount[i] = Math.max(0, this.padCount[i] - 1);
      if (!this.padCount[i]) { this.padEls[i].classList.remove('playing'); MIDI.lightPad(i, false); }
    };
  },
  flashPad(i: number): void { const el = this.padEls[i]; if (!el) return; el.classList.add('down'); setTimeout(() => el.classList.remove('down'), 110); },
  noteOn(id: string, note: number, vel = 0.85): void {
    this.noteOff(id);
    const notes = CHORDS[this.st.chord].map(iv => note + iv);
    const v1 = notes.length > 1 ? vel * 0.55 : vel; // Akkord-Stimmen pegelgerecht
    const voices = notes.map(n => this.voice(n, v1)).filter((v): v is LiveVoice => !!v);
    if (!voices.length) return;
    this.held.set(id, { notes, voices });
    notes.forEach(n => this.mark(n, 1));
  },
  noteOff(id: string): void {
    const h = this.held.get(id); if (!h) return;
    this.held.delete(id);
    h.voices.forEach(v => v.release());
    h.notes.forEach(n => this.mark(n, -1));
  },
  allOff(): void { for (const id of [...this.held.keys()]) this.noteOff(id); this.ptr.clear(); },
  mark(n: number, d: number): void {
    const c = (this.downCount.get(n) || 0) + d;
    if (c <= 0) this.downCount.delete(n); else this.downCount.set(n, c);
    const el = this.keyEls.get(n - this.base()); if (el) el.classList.toggle('down', c > 0);
  },
  voice(note: number, vel: number): LiveVoice | null {
    const src = this.st.src;
    if (src === 'sample') {
      const smp = current();
      if (!smp) { status('SAMPLE-MODUS: ERST EIN SAMPLE AUSWÄHLEN', 'err', 1800); return null; }
      const tr = effectiveTrim(smp);
      LIVE.ensure();
      return LIVE.playBuffer(getRegionBuffer(smp, tr.s, tr.e, holder().settings, LIVE.wk()), { rate: semisToRate(note - 60) * LIVE.rate(), gain: liveGain(smp) * vel, group: 'keys' });
    }
    return LIVE.synth(src, note + SYNTH_OCT[src], vel);
  },
};

/* =====================================================================
   LIVE-RESAMPLING (REC) – nimmt den Master inkl. FX-Rack auf
   ===================================================================== */
export const REC = {
  active: false,
  cap: null as Capture | null,
  t0: 0,
  timer: 0 as ReturnType<typeof setInterval> | 0,
  MAX_S: 180,

  async start(): Promise<void> {
    if (this.active) return;
    const ctx = ENGINE.init();
    if (ctx.state !== 'running') await ctx.resume();
    LIVE.hold('rec', true);
    this.cap = new Capture(ctx, ENGINE.up!, ENGINE.sink!);
    await this.cap.start();
    this.active = true; this.t0 = performance.now();
    this.timer = setInterval(() => {
      const s = (performance.now() - this.t0) / 1000;
      $('#recTime').textContent = s.toFixed(1) + ' S';
      if (s > this.MAX_S) void this.stop();
    }, 100);
    this.ui();
    status('● REC · SPIELE PADS / KEYS – ALLES INKL. FX WIRD AUFGENOMMEN', 'busy', 0);
  },
  async stop(): Promise<void> {
    if (!this.active || !this.cap) return;
    if (this.timer) clearInterval(this.timer);
    const { L, R } = await this.cap.stop();
    this.cap = null; this.active = false;
    this.ui();
    LIVE.hold('rec', false);
    const sr = ENGINE.ctx!.sampleRate;
    const chs = trimRecording([L, R], sr, -54, 5, 30);
    if (!chs) { status('AUFNAHME LEER – NICHTS GESPIELT?', 'err', 3500); return; }
    const buf = toAudioBuffer(chs, sr);
    // Aufnahme enthält bereits das FX-Rack → neutrale Settings (kein doppeltes Processing), Exportformat bleibt
    const set = clone(INIT_SETTINGS), hw = holder().settings.workshop;
    set.workshop.rate = hw.rate; set.workshop.speedHack = hw.speedHack;
    const smp = addRecorded(`Synth_Rec_${pad2(nextNumbered('Synth_Rec'))}`, buf, { settings: set, preset: null, presetDirty: false });
    status(`${smp.name} IN DER LISTE · ${fmtSec(buf.duration)} · ANTIPPEN ZUM BEARBEITEN`, 'ok', 6000);
  },
  ui(): void {
    $('#btnRec').classList.toggle('on', this.active);
    $('#recLbl').textContent = this.active ? 'STOP REC' : 'REC / RESAMPLE';
    $('#recChip').classList.toggle('on', this.active);
    if (!this.active) $('#recTime').textContent = '0.0 S';
  },
};
