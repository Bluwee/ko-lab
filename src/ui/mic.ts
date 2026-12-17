/* =====================================================================
   MIC-STUDIO (Tab 4)
   Modus 1 · DIRECT REC   – Aufnahme mit optionalem Count-In → Auto-Trim → neues Sample
   Modus 2 · TUNER & KEY  – YIN-Tuner (±50 Cent) + 5-s-Key-Scan → PLAY-Keyboard
   Modus 3 · HUM → SYNTH  – Summen/Singen → Noten → Rhodes/Bass/Pad/Sample durchs FX-Rack,
                            Render zu Samples, Export als SMF-Type-0-MIDI
   ===================================================================== */
import { Capture } from '../audio/capture';
import { ENGINE } from '../audio/engine';
import { toAudioBuffer, trimRecording } from '../audio/prepare';
import { gainToDb, hzToMidi, median } from '../audio/util';
import { downloadBlob, safeName } from '../audio/wav';
import { analyzeHum, noteMidi, type HumAnalysis, type HumNote } from '../mic/hum';
import { MIC_INPUT, MIC_MSG, MicError, deviceKind, listInputs, micSupport } from '../mic/input';
import { isKo2Audio } from '../audio/output';
import { copyText } from './clip';
import { KeyFinder, type KeyResult } from '../mic/keyfinder';
import { MelodyPlayer, renderMelody, type Instrument, type MelodyNote } from '../mic/melody';
import { buildSmf } from '../mic/smf';
import { Yin } from '../mic/yin';
import { bus, status } from '../state/bus';
import { NOTE_NAMES, SCALES, SCALE_LABEL, inScale, noteName, pc, type ScaleId } from '../state/music';
import { INIT_SETTINGS, clone } from '../state/settings';
import { STATE, current, holder, nextNumbered } from '../state/store';
import { addRecorded, selectSample } from './actions';
import { $, MONO_FONT, esc, fitCanvas, fmtSec, markSeg, pad2 } from './dom';
import { Knob } from './knob';
import { PLAY } from './play';
import { WAVE } from './wave';

type MicMode = 'rec' | 'tuner' | 'hum';
type KeyScale = Exclude<ScaleId, 'off'>;

interface MicPrefs {
  mode: MicMode; deviceId: string; deviceLabel: string; gainDb: number; bpm: number; countIn: boolean; autoTrim: boolean;
  inst: Instrument; snap: boolean; root: number; scale: KeyScale;
}

const PROGRAM: Record<Instrument, number> = { rhodes: 4, bass: 38, pad: 89, sample: 0 };
const INST_LABEL: Record<Instrument, string> = { rhodes: 'RHODES', bass: 'SUBBASS', pad: 'DUSTYPAD', sample: 'SAMPLE' };

export const MICUI = {
  st: { mode: 'rec', deviceId: '', deviceLabel: '', gainDb: 0, bpm: 90, countIn: true, autoTrim: true, inst: 'rhodes', snap: true, root: 0, scale: 'minor' } as MicPrefs,
  gainKnob: null as unknown as Knob,
  bpmKnob: null as unknown as Knob,
  cv: null as unknown as HTMLCanvasElement,
  g: null as unknown as CanvasRenderingContext2D,
  yin: null as Yin | null,
  wantOpen: false,
  opening: false,
  devs: [] as MediaDeviceInfo[],
  diagT: 0,

  /* Aufnahme (DIRECT REC + HUM) */
  rec: {
    phase: 'idle' as 'idle' | 'count' | 'rec',
    target: 'rec' as 'rec' | 'hum',
    cap: null as Capture | null,
    downbeat: 0,
    clicks: [] as OscillatorNode[],
    MAX_S: 300,
  },
  scope: new Float32Array(480),
  scopeIdx: 0,
  peakHold: { v: 0, t: 0 },

  /* Tuner + Key-Scan */
  tune: { recent: [] as number[], midi: NaN, cents: 0, hz: 0, last: 0 },
  scan: { active: false, t0: 0, finder: new KeyFinder(), result: null as KeyResult | null, lastT: 0 },

  /* Hum */
  hum: {
    analysis: null as HumAnalysis | null,
    notes: [] as HumNote[],
    undo: [] as HumNote[][],
    globalOct: 0,
    tool: 'del' as 'del' | 'up' | 'down',
    player: null as MelodyPlayer | null,
    live: [] as { t: number; m: number }[],
    tap: null as { x: number; y: number; id: number } | null,
    rendering: false,
  },

  load(): void { try { Object.assign(this.st, JSON.parse(localStorage.getItem('kolab.mic') || '{}')); } catch { /* ok */ } },
  save(): void { try { localStorage.setItem('kolab.mic', JSON.stringify(this.st)); } catch { /* ok */ } },

  /* ------------------------------------------------------------------ BUILD */
  build(): void {
    this.load();
    if (!localStorage.getItem('kolab.mic') && PLAY.st.scale !== 'off') { this.st.root = PLAY.st.root; this.st.scale = PLAY.st.scale; }
    this.cv = $<HTMLCanvasElement>('#micCanvas');
    this.g = this.cv.getContext('2d')!;
    $('#micBar').innerHTML = '<span></span>'.repeat(48);
    $('#humRoot').innerHTML = NOTE_NAMES.map((n, i) => `<button data-v="${i}">${n}</button>`).join('');

    this.gainKnob = new Knob({
      label: 'INPUT-GAIN', min: -12, max: 30, step: 0.5, def: 0, main: true,
      fmt: v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(1) + ' DB',
      onChange: v => { this.st.gainDb = v; MIC_INPUT.setGainDb(v); this.save(); },
    });
    this.gainKnob.set(this.st.gainDb);
    MIC_INPUT.gainDb = this.st.gainDb;
    $('#knMicGain').appendChild(this.gainKnob.el);
    this.bpmKnob = new Knob({
      label: 'BPM · COUNT-IN/MIDI', min: 50, max: 180, step: 1, def: 90,
      fmt: v => v.toFixed(0) + ' BPM', onChange: v => { this.st.bpm = v; this.save(); },
    });
    this.bpmKnob.set(this.st.bpm);
    $('#knMicBpm').appendChild(this.bpmKnob.el);

    $('#micPower').addEventListener('click', () => { void (MIC_INPUT.open ? this.close(true) : this.open()); });
    $<HTMLSelectElement>('#micDevice').addEventListener('change', e => {
      this.st.deviceId = (e.target as HTMLSelectElement).value;
      this.st.deviceLabel = this.devs.find(d => d.deviceId === this.st.deviceId)?.label || '';
      this.save();
      if (MIC_INPUT.open) void this.open();
    });
    // Autoplay-Sperre: Kontext läuft erst nach einer Geste
    $('#micWake').textContent = MIC_MSG.suspended;
    $('#micWake').addEventListener('click', () => { void ENGINE.ctx?.resume().then(() => { bus.dirty = true; }); });
    $('#micKo2').addEventListener('click', () => { void this.fromKo2(); });
    $('#micDiagCopy').addEventListener('click', () => { void MIC_INPUT.diagnose().then(d => copyText(JSON.stringify(d, null, 2), 'MIC-DIAGNOSE')); });
    $('#micDiag').addEventListener('toggle', () => { this.diagT = 0; });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => { void this.refreshDevices(); });

    $('#micModes').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      this.setMode(b.dataset.v as MicMode);
    });
    $('#micRecBtn').addEventListener('click', () => this.toggleRec('rec'));
    $('#micCountIn').addEventListener('click', () => { this.st.countIn = !this.st.countIn; this.save(); this.refresh(); });
    $('#micAutoTrim').addEventListener('click', () => { this.st.autoTrim = !this.st.autoTrim; this.save(); this.refresh(); });

    $('#micKeyScan').addEventListener('click', () => { void this.startScan(); });
    $('#micKeyToPlay').addEventListener('click', () => this.keyToPlay());
    $('#micKeyToHum').addEventListener('click', () => this.keyToHum());

    const seg = (id: string, fn: (v: string) => void) => $(id).addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (b) { fn(b.dataset.v!); this.save(); this.refresh(); }
    });
    seg('#humInst', v => { this.stopMelody(); this.st.inst = v as Instrument; });
    seg('#humSnap', v => { this.st.snap = v === 'on'; });
    seg('#humScale', v => { this.st.scale = v as KeyScale; });
    seg('#humRoot', v => { this.st.root = +v; });
    seg('#humTool', v => { this.hum.tool = v as 'del' | 'up' | 'down'; });
    $('#humRecBtn').addEventListener('click', () => this.toggleRec('hum'));
    $('#humOctDn').addEventListener('click', () => { this.hum.globalOct = Math.max(-3, this.hum.globalOct - 1); this.stopMelody(); this.refresh(); });
    $('#humOctUp').addEventListener('click', () => { this.hum.globalOct = Math.min(3, this.hum.globalOct + 1); this.stopMelody(); this.refresh(); });
    $('#humUndo').addEventListener('click', () => this.undo());
    $('#humPlay').addEventListener('click', () => this.toggleMelody());
    $('#humRender').addEventListener('click', () => { void this.renderToSamples(); });
    $('#humMidi').addEventListener('click', () => this.exportMidi());

    // Noten-Balken antippen (Canvas bleibt pan-y → Wischen scrollt die Seite)
    this.cv.addEventListener('pointerdown', e => { if (e.button > 0) return; this.hum.tap = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    this.cv.addEventListener('pointerup', e => {
      const t = this.hum.tap; this.hum.tap = null;
      if (!t || t.id !== e.pointerId || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12) return;
      if (this.st.mode === 'hum') this.tapNote(e.clientX, e.clientY);
    });
    this.cv.addEventListener('pointercancel', () => { this.hum.tap = null; });

    this.setMode(this.st.mode, true);
    void this.refreshDevices();
  },

  /* ------------------------------------------------------------------ STATE */
  setMode(m: MicMode, silent = false): void {
    if (this.rec.phase !== 'idle' && !silent) { status('ERST AUFNAHME STOPPEN', 'err', 1800); return; }
    if (m !== 'tuner') this.scan.active = false;
    if (m !== 'hum') this.stopMelody();
    this.st.mode = m; this.save();
    document.body.classList.remove('mic-rec', 'mic-tuner', 'mic-hum');
    document.body.classList.add('mic-' + m);
    this.refresh();
  },

  refresh(): void {
    const st = this.st, open = MIC_INPUT.open, rec = this.rec;
    markSeg('#micModes', st.mode);
    $('#micPower').classList.toggle('mic-on', open);
    $('#micPower').classList.toggle('on', open);
    $('#micPowerLbl').textContent = this.opening ? 'VERBINDE …' : open ? 'MIC AUS' : 'MIC AKTIVIEREN';
    $('#micDevName').textContent = open ? MIC_INPUT.label.toUpperCase() : 'AUS';
    $('#micCountIn').classList.toggle('on', st.countIn);
    $('#micAutoTrim').classList.toggle('on', st.autoTrim);
    const recBtn = (id: string, lbl: string, target: 'rec' | 'hum', idle: string) => {
      const mine = rec.target === target && rec.phase !== 'idle';
      $(id).classList.toggle('on', mine && rec.phase === 'rec');
      $(id).classList.toggle('count', mine && rec.phase === 'count');
      $(lbl).textContent = !mine ? idle : rec.phase === 'count' ? 'COUNT-IN … (ABBRECHEN)' : '■ STOP';
    };
    recBtn('#micRecBtn', '#micRecLbl', 'rec', 'REC');
    recBtn('#humRecBtn', '#humRecLbl', 'hum', 'REC MELODIE');
    // Tuner / Key
    $('#micKeyScan').classList.toggle('on', this.scan.active);
    $('#micKeyScanLbl').textContent = this.scan.active ? 'SCAN LÄUFT …' : '5 S KEY SCAN';
    const r = this.scan.result;
    ($('#micKeyToPlay') as HTMLButtonElement).disabled = !r;
    ($('#micKeyToHum') as HTMLButtonElement).disabled = !r;
    $('#micKeyResult').classList.toggle('found', !!r && !this.scan.active);
    // Hum
    markSeg('#humInst', st.inst); markSeg('#humSnap', st.snap ? 'on' : 'off'); markSeg('#humScale', st.scale); markSeg('#humRoot', st.root);
    markSeg('#humTool', this.hum.tool);
    $('#humKeyLbl').textContent = `${NOTE_NAMES[st.root]} ${SCALE_LABEL[st.scale]}`;
    $('#humOctV').textContent = 'OKT ' + (this.hum.globalOct > 0 ? '+' : this.hum.globalOct < 0 ? '−' : '±') + Math.abs(this.hum.globalOct);
    const has = this.hum.notes.length > 0, busy = rec.phase !== 'idle' || this.hum.rendering;
    ($('#humPlay') as HTMLButtonElement).disabled = !has || busy;
    ($('#humRender') as HTMLButtonElement).disabled = !has || busy || STATE.busy;
    ($('#humMidi') as HTMLButtonElement).disabled = !has || busy;
    ($('#humUndo') as HTMLButtonElement).disabled = !this.hum.undo.length;
    $('#humPlay').textContent = this.hum.player ? '■ STOP MELODY' : '▶ PLAY MELODY';
    $('#humRender').textContent = this.hum.rendering ? 'RENDER …' : 'RENDER TO SAMPLES';
  },

  /* ------------------------------------------------------------------ GERÄTE */
  async refreshDevices(): Promise<void> {
    const sel = $<HTMLSelectElement>('#micDevice');
    let devs: MediaDeviceInfo[] = [];
    try { devs = await listInputs(); } catch { /* ok */ }
    this.devs = devs = devs.filter(d => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const cur = MIC_INPUT.open ? MIC_INPUT.deviceId : this.st.deviceId;
    const opts = ['<option value="">STANDARD-MIKROFON (SYSTEM)</option>'];
    devs.forEach((d, i) => {
      const label = d.label || `EINGANG ${i + 1} (NAME NACH FREIGABE SICHTBAR)`;
      opts.push(`<option value="${esc(d.deviceId)}">${isKo2Audio(label) ? 'K.O. II · ' : ''}${esc(label.toUpperCase())} · ${deviceKind(label)}</option>`);
    });
    sel.innerHTML = opts.join('');
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
    const sup = micSupport();
    $('#micHint').textContent = !sup.ok ? sup.message : 'KEIN MONITORING ÜBER LAUTSPRECHER (FEEDBACK-SCHUTZ) · KOPFHÖRER EMPFOHLEN';
    $('#micHint').classList.toggle('hot', !sup.ok);
  },

  async open(): Promise<boolean> {
    if (this.opening) return false;
    this.opening = true; this.refresh();
    try {
      await MIC_INPUT.start(this.st.deviceId, this.st.deviceLabel);
      MIC_INPUT.setGainDb(this.st.gainDb);
      // Gerät per Name wiedergefunden → neue ID merken; Name immer mitspeichern
      if (this.st.deviceId && !MIC_INPUT.fallbackNote) { this.st.deviceId = MIC_INPUT.deviceId; this.st.deviceLabel = MIC_INPUT.label; this.save(); }
      this.yin = new Yin(ENGINE.ctx!.sampleRate, { rmsGate: 0.004 });
      this.wantOpen = true;
      WAVE.levelSource = () => { const l = MIC_INPUT.level().peak; return [l, l]; };
      status('MIC AKTIV · ' + MIC_INPUT.label.toUpperCase(), 'ok', 2500);
      await this.refreshDevices();
      if (MIC_INPUT.fallbackNote) { $('#micHint').textContent = MIC_INPUT.fallbackNote; $('#micHint').classList.add('hot'); status(MIC_INPUT.fallbackNote, 'err', 5000); }
      this.diagT = 0;
      return true;
    } catch (e) {
      const msg = e instanceof MicError ? e.message : 'MIKROFON-FEHLER: ' + ((e as Error).message || e);
      status(msg, 'err', 7000);
      $('#micHint').textContent = msg; $('#micHint').classList.add('hot');
      this.diagT = 0;
      return false;
    } finally {
      this.opening = false; this.refresh();
    }
  },

  /** VOM K.O. II AUFNEHMEN: Eingang = K.O. II, Gain 0 dB, Count-In aus, Direct Rec */
  async fromKo2(): Promise<void> {
    await this.refreshDevices();
    let d = this.devs.find(x => isKo2Audio(x.label));
    if (!d && this.devs.some(x => !x.label)) {
      // Namen sind ohne Freigabe verborgen → einmal Standard öffnen, dann erneut suchen
      if (!MIC_INPUT.open && !(await this.open())) return;
      await this.refreshDevices();
      d = this.devs.find(x => isKo2Audio(x.label));
    }
    if (!d) {
      const msg = 'K.O. II NICHT ALS AUDIO-EINGANG GEFUNDEN · USB-AUDIO GIBT ES AB OS 2.5 · KABEL PRÜFEN';
      status(msg, 'err', 6000); $('#micHint').textContent = msg; $('#micHint').classList.add('hot');
      return;
    }
    this.st.deviceId = d.deviceId; this.st.deviceLabel = d.label;
    this.st.gainDb = 0; this.gainKnob.set(0); MIC_INPUT.setGainDb(0);
    this.st.countIn = false;
    this.save();
    this.setMode('rec');
    if (await this.open()) status('EINGANG: K.O. II · GAIN 0 DB · COUNT-IN AUS · REC DRÜCKEN, DANN AM K.O. II SPIELEN', 'ok', 5000);
  },

  renderDiag(now: number): void {
    const box = $('#micDiag') as HTMLDetailsElement;
    if (!box.open || now - this.diagT < 1000) return;
    this.diagT = now;
    void MIC_INPUT.diagnose().then(d => {
      const ctx = d.ctx as { state: string; sampleRate: number } | null, tr = d.track as { readyState: string; muted: boolean; settings: MediaTrackSettings } | null;
      const le = MIC_INPUT.lastError;
      const rows: Array<[string, string]> = [
        ['AUDIO', ctx ? `${ctx.state.toUpperCase()} · ${(ctx.sampleRate / 1000).toFixed(1)} KHZ` : 'NOCH NICHT GESTARTET'],
        ['RECHT', String(d.permission).toUpperCase()],
        ['SPUR', tr ? `${tr.readyState.toUpperCase()}${tr.muted ? ' · STUMM' : ''} · ${tr.settings.channelCount ?? '?'} KANAL · ${tr.settings.sampleRate ? (tr.settings.sampleRate / 1000).toFixed(1) + ' KHZ' : '? KHZ'} · AEC ${tr.settings.echoCancellation ? 'AN' : 'AUS'} · NS ${tr.settings.noiseSuppression ? 'AN' : 'AUS'} · AGC ${tr.settings.autoGainControl ? 'AN' : 'AUS'}` : 'GESCHLOSSEN'],
        ['FEHLER', le ? `${le.name}${le.constraint ? ' (' + le.constraint + ')' : ''} · ${le.message} · ${le.at.slice(11, 19)}` : '—'],
        ...this.devs.map((x, i): [string, string] => [`IN ${i + 1}`, (x.label || '(NAME VERBORGEN)') + (x.deviceId === MIC_INPUT.deviceId && MIC_INPUT.open ? '  ◀ AKTIV' : '')]),
      ];
      $('#micDiagInfo').innerHTML = rows.map(([k, v]) => `<div class="mic-diag-r"><b>${k}</b><span>${esc(v)}</span></div>`).join('');
    });
  },

  close(user = false): void {
    if (this.rec.phase !== 'idle') void this.stopRec(true);
    this.scan.active = false;
    MIC_INPUT.stop();
    if (user) this.wantOpen = false;
    WAVE.levelSource = null;
    this.refresh();
  },

  /** Tab betreten: Mikrofon wieder öffnen, falls es beim Verlassen aktiv war */
  enter(): void {
    void this.refreshDevices();
    if (this.wantOpen && !MIC_INPUT.open) void this.open();
    this.refresh();
  },
  /** Tab verlassen: laufende Aufnahme sauber abschließen, Mikrofon freigeben (Akku/Datenschutz) */
  leave(): void {
    if (this.rec.phase !== 'idle') void this.stopRec(false);
    this.stopMelody();
    const keep = this.wantOpen;
    this.close();
    this.wantOpen = keep;
  },

  /* ------------------------------------------------------------------ AUFNAHME */
  toggleRec(target: 'rec' | 'hum'): void {
    if (this.rec.phase !== 'idle') {
      if (this.rec.target !== target) return;
      void this.stopRec(this.rec.phase === 'count');
      return;
    }
    void this.startRec(target);
  },

  async startRec(target: 'rec' | 'hum'): Promise<void> {
    if (!MIC_INPUT.open && !(await this.open())) return;
    this.stopMelody();
    const ctx = ENGINE.ctx!;
    if (ctx.state !== 'running') await ctx.resume();
    const cap = new Capture(ctx, MIC_INPUT.tap!, ENGINE.sink!);
    await cap.start();
    const rec = this.rec;
    rec.cap = cap; rec.target = target; rec.clicks = [];
    this.hum.live = [];
    const spb = 60 / this.st.bpm;
    if (this.st.countIn) {
      const t0 = ctx.currentTime + 0.12;
      for (let k = 0; k < 4; k++) rec.clicks.push(this.click(t0 + k * spb, k === 0));
      rec.downbeat = t0 + 4 * spb;
      rec.phase = 'count';
    } else {
      rec.downbeat = ctx.currentTime;
      rec.phase = 'rec';
    }
    this.refresh();
    status(this.st.countIn ? `COUNT-IN · ${this.st.bpm} BPM` : '● REC', 'busy', 0);
  },

  /** Metronom-Klick → Lautsprecher (wird NICHT aufgenommen: Aufnahme beginnt erst auf der Eins) */
  click(t: number, accent: boolean): OscillatorNode {
    const ctx = ENGINE.ctx!;
    const o = new OscillatorNode(ctx, { type: 'square', frequency: accent ? 1760 : 1175 });
    const f = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: accent ? 1760 : 1175, Q: 3 });
    const g = new GainNode(ctx, { gain: 0 });
    o.connect(f); f.connect(g); g.connect(ENGINE.out!);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.32, t + 0.001); g.gain.setTargetAtTime(0, t + 0.002, 0.012);
    o.start(t); o.stop(t + 0.09);
    o.onended = () => { try { g.disconnect(); } catch { /* ok */ } };
    return o;
  },

  async stopRec(cancel: boolean): Promise<void> {
    const rec = this.rec, cap = rec.cap;
    if (rec.phase === 'idle' || !cap) return;
    const target = rec.target;
    rec.clicks.forEach(o => { try { o.stop(); } catch { /* ok */ } });
    rec.clicks = [];
    rec.phase = 'idle'; rec.cap = null;
    this.refresh();
    const { L, R, firstFrame } = await cap.stop();
    if (cancel) { status('AUFNAHME ABGEBROCHEN', 'ok', 1800); this.refresh(); return; }
    const sr = ENGINE.ctx!.sampleRate;
    // Count-In sample-genau abschneiden
    const cut = Math.max(0, Math.round(rec.downbeat * sr) - Math.max(0, firstFrame));
    const l = L.subarray(Math.min(cut, L.length)), r = R.subarray(Math.min(cut, R.length));
    if (l.length < sr * 0.05) { status('AUFNAHME ZU KURZ', 'err', 3000); return; }
    let diff = 0;
    for (let i = 0; i < l.length; i += 7) diff = Math.max(diff, Math.abs(l[i] - r[i]));
    const stereo = diff > 1e-4;
    if (target === 'hum') { this.finishHum(l, r, stereo, sr); return; }
    this.finishDirect(stereo ? [l.slice(), r.slice()] : [l.slice()], sr);
  },

  /** Adaptiver Auto-Trim-Threshold: Rauschboden + 12 dB (−66 … −30 dBFS) */
  trimThreshold(chs: Float32Array[], sr: number): number {
    const blk = Math.max(64, Math.round(sr * 0.02)), d = chs[0], rms: number[] = [];
    for (let o = 0; o + blk <= d.length; o += blk) { let s = 0; for (let i = o; i < o + blk; i++) s += d[i] * d[i]; rms.push(Math.sqrt(s / blk)); }
    rms.sort((a, b) => a - b);
    const floor = rms[Math.floor(rms.length * 0.1)] || 1e-5;
    return Math.min(-30, Math.max(-66, gainToDb(floor) + 12));
  },

  finishDirect(chs: Float32Array[], sr: number): void {
    let out: Float32Array[] | null = chs;
    if (this.st.autoTrim) out = trimRecording(chs, sr, this.trimThreshold(chs, sr), 10, 80);
    else out = trimRecording(chs, sr, -200, 0, 0); // nur Anti-Click-Fades
    if (!out) { status('AUFNAHME ZU LEISE – INPUT-GAIN ERHÖHEN?', 'err', 4000); return; }
    const buf = toAudioBuffer(out, sr);
    const h = holder();
    const smp = addRecorded(`Mic_Rec_${pad2(nextNumbered('Mic_Rec'))}`, buf, { settings: clone(h.settings), preset: h.preset, presetDirty: h.presetDirty });
    selectSample(smp.id);
    status(`${smp.name} IN DER LISTE · ${fmtSec(buf.duration)} · ${out.length === 1 ? 'MONO' : 'STEREO'}${this.st.autoTrim ? ' · AUTO-TRIM' : ''}`, 'ok', 6000);
    bus.dirty = true;
  },

  finishHum(l: Float32Array, r: Float32Array, stereo: boolean, sr: number): void {
    const mono = new Float32Array(l.length);
    for (let i = 0; i < l.length; i++) mono[i] = stereo ? (l[i] + r[i]) * 0.5 : l[i];
    status('ANALYSE …', 'busy', 0);
    setTimeout(() => {
      const a = analyzeHum(mono, sr);
      if (this.hum.notes.length) this.hum.undo.push(this.hum.notes.map(n => ({ ...n })));
      this.hum.analysis = a;
      this.hum.notes = a.notes;
      this.hum.globalOct = 0;
      this.refresh();
      if (!a.notes.length) status('KEINE NOTEN ERKANNT – LAUTER/DEUTLICHER SUMMEN?', 'err', 4000);
      else status(`${a.notes.length} NOTEN ERKANNT · ${fmtSec(a.duration)} · TIPPEN = BEARBEITEN`, 'ok', 5000);
    }, 20);
  },

  /* ------------------------------------------------------------------ TUNER & KEY */
  async startScan(): Promise<void> {
    if (this.scan.active) { this.scan.active = false; this.refresh(); return; }
    if (!MIC_INPUT.open && !(await this.open())) return;
    this.scan.finder.reset();
    this.scan.result = null;
    this.scan.active = true;
    this.scan.t0 = performance.now(); this.scan.lastT = this.scan.t0;
    status('KEY SCAN · 5 SEKUNDEN MELODIE SINGEN/SPIELEN', 'busy', 0);
    this.refresh();
  },
  finishScan(): void {
    this.scan.active = false;
    const r = this.scan.finder.result();
    this.scan.result = r;
    if (!r) status('ZU WENIG TÖNE ERKANNT – NOCHMAL VERSUCHEN', 'err', 4000);
    else status(`TONART: ${r.label} · SICHERHEIT ${Math.round(r.confidence * 100)} %`, 'ok', 5000);
    this.drawKey();
    this.refresh();
  },
  keyToPlay(): void {
    const r = this.scan.result; if (!r) return;
    PLAY.setKey(r.root, r.mode);
    status(`PLAY-KEYBOARD: ${r.label} · SMART KEYS AKTIV`, 'ok', 3500);
  },
  keyToHum(): void {
    const r = this.scan.result; if (!r) return;
    this.st.root = r.root; this.st.scale = r.mode; this.st.snap = true; this.save();
    this.setMode('hum');
    status(`HUM-SNAP: ${r.label}`, 'ok', 2500);
  },
  drawKey(): void {
    const r = this.scan.result, f = this.scan.finder;
    const total = f.hist.reduce((s, v) => s + v, 0) || 1, mx = Math.max(...f.hist.map(v => v / total), 0.01);
    $('#pcHist').innerHTML = f.hist.map((v, i) => `<span class="${r && i === r.root ? 'root' : ''}" style="height:${Math.round(v / total / mx * 100)}%"></span>`).join('');
    $('#pcHistL').innerHTML = NOTE_NAMES.map(n => `<span>${n}</span>`).join('');
    $('#krName').textContent = this.scan.active ? 'SCANNE …' : r ? r.label : '— TONART —';
    $('#krMeta').textContent = this.scan.active
      ? `${Math.max(0, 5 - (performance.now() - this.scan.t0) / 1000).toFixed(1)} S · ${f.frames} TON-FRAMES`
      : r ? `SICHERHEIT ${Math.round(r.confidence * 100)} % · ALTERNATIVE: ${r.runnerUp} · SKALA: ${SCALES[r.mode].map(s => NOTE_NAMES[(r.root + s) % 12]).join(' ')}`
        : 'MELODIE SINGEN ODER AUF DER GITARRE SPIELEN, DANN SCAN STARTEN';
  },

  /* ------------------------------------------------------------------ HUM-EDIT */
  finalNotes(): MelodyNote[] {
    const st = this.st;
    return this.hum.notes.map(n => ({ midi: noteMidi(n, st.snap, st.root, st.scale, this.hum.globalOct), start: n.start, dur: n.dur, vel: n.vel }));
  },
  rollGeom(): { W: number; H: number; dpr: number; x0: number; t1: number; lo: number; hi: number; xOf: (t: number) => number; yOf: (m: number) => number; rowH: number } {
    const { w: W, h: H, dpr } = fitCanvas(this.cv);
    const notes = this.finalNotes(), a = this.hum.analysis;
    const ms = notes.map(n => n.midi);
    let lo = ms.length ? Math.min(...ms) - 2 : 48, hi = ms.length ? Math.max(...ms) + 2 : 72;
    if (hi - lo < 14) { const c = (hi + lo) / 2; lo = Math.floor(c - 7); hi = Math.ceil(c + 7); }
    const t1 = Math.max(a ? a.duration : 1, ...notes.map(n => n.start + n.dur), 1) + 0.1;
    const x0 = 34 * dpr, pad = 8 * dpr;
    const rowH = (H - pad * 2) / (hi - lo + 1);
    return {
      W, H, dpr, x0, t1, lo, hi, rowH,
      xOf: t => x0 + (t / t1) * (W - x0 - pad),
      yOf: m => pad + (hi - m) * rowH,
    };
  },
  tapNote(cx: number, cy: number): void {
    if (!this.hum.notes.length || this.hum.player) return;
    const r = this.cv.getBoundingClientRect(), G = this.rollGeom();
    const x = (cx - r.left) * G.dpr, y = (cy - r.top) * G.dpr;
    const fin = this.finalNotes();
    let best = -1, bd = Infinity;
    fin.forEach((n, i) => {
      const x1 = G.xOf(n.start), x2 = G.xOf(n.start + n.dur), y1 = G.yOf(n.midi), yc = y1 + G.rowH / 2;
      const dx = x < x1 ? x1 - x : x > x2 ? x - x2 : 0, dy = Math.max(0, Math.abs(y - yc) - Math.max(G.rowH / 2, 10 * G.dpr));
      const d = dx + dy * 2;
      if (d < bd) { bd = d; best = i; }
    });
    if (best < 0 || bd > 18 * G.dpr) return;
    this.hum.undo.push(this.hum.notes.map(n => ({ ...n })));
    if (this.hum.undo.length > 40) this.hum.undo.shift();
    const n = this.hum.notes[best];
    if (this.hum.tool === 'del') { this.hum.notes.splice(best, 1); status(`NOTE ${noteName(fin[best].midi)} GELÖSCHT`, 'ok', 1400); }
    else { n.oct += this.hum.tool === 'up' ? 1 : -1; status(`NOTE → ${noteName(noteMidi(n, this.st.snap, this.st.root, this.st.scale, this.hum.globalOct))}`, 'ok', 1400); }
    this.refresh();
  },
  undo(): void {
    const u = this.hum.undo.pop(); if (!u) return;
    this.stopMelody();
    this.hum.notes = u; this.refresh();
  },

  /* ------------------------------------------------------------------ HUM-AKTIONEN */
  toggleMelody(): void {
    if (this.hum.player) { this.stopMelody(); return; }
    const notes = this.finalNotes(); if (!notes.length) return;
    if (this.st.inst === 'sample' && !current()) { status('SAMPLE-MODUS: ERST EIN SAMPLE AUSWÄHLEN', 'err', 2500); return; }
    const p = new MelodyPlayer(notes, this.st.inst, current());
    p.onEnd = () => { if (this.hum.player === p) { this.hum.player = null; this.refresh(); } };
    this.hum.player = p;
    p.start();
    this.refresh();
  },
  stopMelody(): void { const p = this.hum.player; this.hum.player = null; p?.stop(); },

  async renderToSamples(): Promise<void> {
    const notes = this.finalNotes(); if (!notes.length || this.hum.rendering) return;
    const smp = current();
    if (this.st.inst === 'sample' && !smp) { status('SAMPLE-MODUS: ERST EIN SAMPLE AUSWÄHLEN', 'err', 2500); return; }
    this.hum.rendering = true; this.refresh();
    status('RENDER MELODIE DURCH DAS FX-RACK …', 'busy', 0);
    try {
      const sr = ENGINE.init().sampleRate;
      const chs = await renderMelody(notes, this.st.inst, holder().settings, smp, sr);
      if (!chs) { status('RENDER LEER', 'err', 3000); return; }
      const buf = toAudioBuffer(chs, sr);
      // FX-Rack ist bereits eingerechnet → neutrale Settings (kein doppeltes Processing), Exportformat bleibt
      const set = clone(INIT_SETTINGS), hw = holder().settings.workshop;
      set.workshop.rate = hw.rate; set.workshop.speedHack = hw.speedHack;
      const prefix = 'Hum_' + INST_LABEL[this.st.inst];
      const s = addRecorded(`${prefix}_${pad2(nextNumbered(prefix))}`, buf, { settings: set, preset: null, presetDirty: false });
      status(`${s.name} IN DER LISTE · ${fmtSec(buf.duration)} · ${notes.length} NOTEN`, 'ok', 6000);
    } catch (e) {
      console.error(e); status('RENDER-FEHLER: ' + ((e as Error).message || e), 'err', 7000);
    } finally { this.hum.rendering = false; this.refresh(); }
  },

  exportMidi(): void {
    const notes = this.finalNotes(); if (!notes.length) return;
    const st = this.st, key = `${NOTE_NAMES[st.root].replace('#', 's')}${st.scale === 'major' ? 'maj' : st.scale === 'minor' ? 'min' : st.scale}`;
    const name = `KO-LAB HUM ${INST_LABEL[st.inst]} ${st.snap ? key : 'CHROM'}`;
    const bytes = buildSmf(notes, { bpm: st.bpm, name, program: PROGRAM[st.inst] });
    const file = safeName(`KO-LAB_HUM_${INST_LABEL[st.inst]}_${st.snap ? key : 'CHROM'}_${st.bpm}BPM`, 60) + '.mid';
    downloadBlob(new Blob([bytes], { type: 'audio/midi' }), file);
    status(`MIDI EXPORT · ${file} · ${notes.length} NOTEN · ${st.bpm} BPM`, 'ok', 5000);
  },

  /* ------------------------------------------------------------------ FRAME */
  frame(): void {
    const open = MIC_INPUT.open, now = performance.now();
    const wake = $('#micWake');
    if (wake.hidden !== !(open && MIC_INPUT.suspended)) wake.hidden = !(open && MIC_INPUT.suspended);
    this.renderDiag(now);
    // Pegelmeter (48 Segmente, −60 … 0 dBFS)
    const lv = open ? MIC_INPUT.level() : { peak: 0, rms: 0 };
    const db = gainToDb(lv.peak), n = Math.max(0, Math.min(48, Math.round((db + 60) / 60 * 48)));
    if (lv.peak >= this.peakHold.v || now - this.peakHold.t > 1500) { this.peakHold = { v: lv.peak, t: now }; }
    $('#micBar').querySelectorAll('span').forEach((el, i) => { el.className = i < n ? (i >= 43 ? 'hot' : 'lit') : ''; });
    const hdb = gainToDb(this.peakHold.v), dbEl = $('#micDb');
    dbEl.textContent = open && hdb > -90 ? (hdb >= -0.1 ? 'CLIP' : hdb.toFixed(1) + ' DB') : '−∞ DB';
    dbEl.classList.toggle('clip', hdb > -1);

    // Scope (rollender Pegelverlauf)
    this.scope[this.scopeIdx] = lv.peak; this.scopeIdx = (this.scopeIdx + 1) % this.scope.length;

    // Pitch-Erkennung (Tuner, Key-Scan, Hum-Live-Spur)
    const wantPitch = open && this.yin && (this.st.mode === 'tuner' || (this.rec.phase === 'rec' && this.rec.target === 'hum'));
    let midi = NaN, clarity = 0, rms = 0;
    if (wantPitch) {
      const d = MIC_INPUT.timeData(), y = this.yin!;
      const r = y.detect(d, d.length - y.size);
      if (r.freq > 0 && r.clarity > 0.6) { midi = hzToMidi(r.freq); clarity = r.clarity; rms = r.rms; this.tune.hz = r.freq; }
    }
    if (this.st.mode === 'tuner') this.updateTuner(midi, now);
    if (this.scan.active) {
      const dt = (now - this.scan.lastT) / 1000; this.scan.lastT = now;
      if (isFinite(midi)) this.scan.finder.add(midi, Math.min(0.1, dt) * clarity * Math.min(1, rms * 20));
      this.drawKey();
      if (now - this.scan.t0 >= 5000) this.finishScan();
    }

    // Aufnahme-Status
    const rec = this.rec, ctx = ENGINE.ctx;
    if (rec.phase !== 'idle' && ctx) {
      if (rec.phase === 'count' && ctx.currentTime >= rec.downbeat) { rec.phase = 'rec'; status('● REC', 'busy', 0); this.refresh(); }
      const t = ctx.currentTime - rec.downbeat;
      if (rec.phase === 'rec' && rec.target === 'hum' && isFinite(midi)) this.hum.live.push({ t, m: midi });
      if (rec.phase === 'rec' && t > rec.MAX_S) void this.stopRec(false);
    }
    this.draw();
  },

  updateTuner(midi: number, now: number): void {
    const tu = this.tune;
    if (isFinite(midi)) {
      tu.recent.push(midi); if (tu.recent.length > 5) tu.recent.shift();
      const m = median(tu.recent);
      if (isFinite(tu.midi) && Math.abs(Math.round(m) - Math.round(tu.midi)) === 0) tu.cents += ((m - Math.round(m)) * 100 - tu.cents) * 0.35;
      else tu.cents = (m - Math.round(m)) * 100;
      tu.midi = m; tu.last = now;
    } else if (now - tu.last > 700) { tu.midi = NaN; tu.recent = []; }
  },

  /* ------------------------------------------------------------------ ZEICHNEN */
  draw(): void {
    const { w: W, h: H, dpr } = fitCanvas(this.cv), g = this.g;
    g.fillStyle = '#111111'; g.fillRect(0, 0, W, H);
    g.font = `${Math.round(10 * dpr)}px ${MONO_FONT}`; g.textBaseline = 'top';
    const ro = $('#micRo');
    let roHtml = '', inTune = false;
    const rec = this.rec, ctx = ENGINE.ctx, open = MIC_INPUT.open;
    const footL = $('#micFootL'), footR = $('#micFootR');

    if (rec.phase !== 'idle' && ctx) {
      const t = ctx.currentTime - rec.downbeat;
      if (rec.phase === 'count') roHtml = `<div class="big">${Math.min(4, Math.max(1, 4 - Math.floor(-t / (60 / this.st.bpm))))}</div><div class="sub">COUNT-IN · <b>${this.st.bpm} BPM</b></div>`;
      footL.innerHTML = rec.phase === 'rec' ? `<span class="hot">● REC</span> <b>${fmtSec(Math.max(0, t))}</b>` : `COUNT-IN · ${this.st.bpm} BPM`;
    } else footL.innerHTML = open ? `MIC <b>${esc(MIC_INPUT.label.toUpperCase().slice(0, 40))}</b>` : 'MIC AUS · OBEN „MIC AKTIVIEREN“';
    footR.innerHTML = open && ctx ? `${(ctx.sampleRate / 1000).toFixed(1)} KHZ · GAIN ${this.st.gainDb > 0 ? '+' : ''}${this.st.gainDb.toFixed(1)} DB` : '';

    if (this.st.mode === 'tuner') {
      inTune = this.drawTuner(g, W, H, dpr);
      const tu = this.tune;
      if (isFinite(tu.midi)) {
        const nm = Math.round(tu.midi), c = Math.round(tu.cents);
        roHtml = `<div class="big">${NOTE_NAMES[pc(nm)]}<sub>${Math.floor(nm / 12) - 1}</sub></div><div class="sub"><b>${tu.hz.toFixed(1)} HZ</b> · ${c > 0 ? '+' : c < 0 ? '−' : '±'}${Math.abs(c)} CENT</div>`;
      } else if (!roHtml) roHtml = `<div class="big" style="color:#3A3A3A">—</div><div class="sub">${open ? 'TON SPIELEN ODER SINGEN' : 'MIC AKTIVIEREN'}</div>`;
    } else if (this.st.mode === 'hum') {
      this.drawRoll(g, dpr);
      if (!this.hum.notes.length && rec.phase === 'idle' && !roHtml) roHtml = `<div class="sub">„REC MELODIE“ → SUMMEN/SINGEN → STOP<br><br>NOTEN ERSCHEINEN HIER ALS BALKEN</div>`;
    } else {
      this.drawScope(g, W, H, dpr);
      if (!open && !roHtml) roHtml = `<div class="sub">MIC AKTIVIEREN · EINGANG OBEN WÄHLEN</div>`;
    }
    if (ro.innerHTML !== roHtml) ro.innerHTML = roHtml;
    ro.classList.toggle('in-tune', inTune);
  },

  drawScope(g: CanvasRenderingContext2D, W: number, H: number, dpr: number): void {
    const mid = H / 2, N = this.scope.length, rec = this.rec.phase === 'rec';
    g.strokeStyle = '#1D1D1D'; g.lineWidth = 1;
    for (let i = 1; i < 12; i++) { const x = Math.round(i * W / 12) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    g.strokeStyle = '#2C2C2C'; g.beginPath(); g.moveTo(0, Math.round(mid) + 0.5); g.lineTo(W, Math.round(mid) + 0.5); g.stroke();
    const bw = W / N;
    for (let k = 0; k < N; k++) {
      const v = this.scope[(this.scopeIdx + k) % N], h = Math.max(1, Math.min(1, v) * mid * 0.95);
      g.fillStyle = v >= 0.89 ? '#FF4D00' : rec ? '#EDEDE6' : '#7A7A74';
      g.fillRect(k * bw, mid - h, Math.max(1, bw - dpr * 0.5), h * 2);
    }
    g.fillStyle = rec ? '#FF4D00' : '#7A7A74';
    g.fillText(rec ? '● REC · DIREKT' : 'INPUT · LIVE', 6 * dpr, 6 * dpr);
  },

  /** Cent-Skala −50…+50, Nadel; true = gestimmt (±5 Cent) */
  drawTuner(g: CanvasRenderingContext2D, W: number, H: number, dpr: number): boolean {
    const tu = this.tune, y = H - 28 * dpr, x0 = 20 * dpr, x1 = W - 20 * dpr, xc = (x0 + x1) / 2;
    const xOf = (c: number) => xc + (c / 50) * (x1 - x0) / 2;
    g.strokeStyle = '#2C2C2C'; g.lineWidth = dpr;
    for (let c = -50; c <= 50; c += 5) {
      const x = Math.round(xOf(c)) + 0.5, big = c % 25 === 0;
      g.strokeStyle = c === 0 ? '#FF4D00' : big ? '#5A5A55' : '#2C2C2C';
      g.beginPath(); g.moveTo(x, y - (big ? 16 : 8) * dpr); g.lineTo(x, y); g.stroke();
    }
    g.fillStyle = '#7A7A74'; g.textAlign = 'center';
    [-50, -25, 0, 25, 50].forEach(c => g.fillText((c > 0 ? '+' : '') + c, xOf(c), y + 6 * dpr));
    g.textAlign = 'left';
    g.fillText('CENT', 6 * dpr, 6 * dpr);
    if (!isFinite(tu.midi)) return false;
    const c = Math.max(-50, Math.min(50, tu.cents)), ok = Math.abs(c) <= 5;
    const x = xOf(c);
    g.fillStyle = ok ? '#FF4D00' : '#EDEDE6';
    g.fillRect(Math.round(x - 1.5 * dpr), y - 40 * dpr, Math.round(3 * dpr), 40 * dpr);
    g.beginPath(); g.moveTo(x, y - 46 * dpr); g.lineTo(x - 6 * dpr, y - 56 * dpr); g.lineTo(x + 6 * dpr, y - 56 * dpr); g.fill();
    // flach/scharf-Pfeile
    g.fillStyle = c < -5 ? '#FF4D00' : '#2C2C2C'; g.fillText('♭ TIEFER', x0, 6 * dpr + 14 * dpr);
    g.fillStyle = c > 5 ? '#FF4D00' : '#2C2C2C'; g.textAlign = 'right'; g.fillText('HÖHER ♯', x1, 6 * dpr + 14 * dpr); g.textAlign = 'left';
    return ok;
  },

  /** Piano-Roll: Noten-Balken (orange), Roh-Tonhöhenspur (grau), Skalen-Zeilen, Playhead */
  drawRoll(g: CanvasRenderingContext2D, dpr: number): void {
    const G = this.rollGeom(), { W, H, x0, lo, hi, rowH, xOf, yOf } = G, st = this.st;
    const recording = this.rec.phase !== 'idle' && this.rec.target === 'hum';
    // Zeilen
    for (let m = lo; m <= hi; m++) {
      const y = yOf(m), black = [1, 3, 6, 8, 10].includes(pc(m)), sc = st.snap && inScale(m, st.root, st.scale);
      g.fillStyle = sc ? (pc(m) === st.root ? '#2A1A12' : '#1C1A18') : black ? '#0C0C0C' : '#141414';
      g.fillRect(x0, y, W - x0, rowH);
      if (pc(m) === 0 || (st.snap && pc(m) === st.root)) {
        g.fillStyle = pc(m) === st.root && st.snap ? '#FF4D00' : '#7A7A74';
        if (rowH > 7 * dpr) g.fillText(noteName(m), 4 * dpr, y + Math.max(0, rowH / 2 - 5 * dpr));
        g.fillStyle = '#262626'; g.fillRect(x0, y + rowH - 1, W - x0, 1);
      }
    }
    // Takt-Raster (BPM)
    const spb = 60 / st.bpm;
    g.strokeStyle = '#222'; g.lineWidth = 1;
    for (let b = 0, t = 0; t < G.t1; b++, t = b * spb) {
      const x = Math.round(xOf(t)) + 0.5;
      g.strokeStyle = b % 4 === 0 ? '#333' : '#1E1E1E';
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    if (recording) {
      // Live-Spur während der Aufnahme
      g.fillStyle = '#FF4D00';
      const t1 = Math.max(G.t1, ...this.hum.live.map(p => p.t));
      for (const p of this.hum.live) {
        const x = x0 + (p.t / t1) * (W - x0 - 8 * dpr), y = yOf(p.m) + rowH / 2;
        if (y > 0 && y < H) g.fillRect(x, y - dpr, 2 * dpr, 2 * dpr);
      }
      g.fillText('● REC · TONHÖHE LIVE', x0 + 6 * dpr, 6 * dpr);
      return;
    }
    // Roh-Spur
    const a = this.hum.analysis;
    if (a) {
      g.fillStyle = 'rgba(237,237,230,0.28)';
      const decim = Math.max(1, Math.floor(a.track.length / (W / dpr)));
      for (let f = 0; f < a.track.length; f += decim) {
        const m = a.track[f]; if (!isFinite(m)) continue;
        const y = yOf(m + 12 * this.hum.globalOct) + rowH / 2;
        if (y > 0 && y < H) g.fillRect(xOf(f * a.hop), y - dpr * 0.5, Math.max(1, dpr), dpr);
      }
    }
    // Noten-Balken
    const notes = this.finalNotes(), playPos = this.hum.player ? this.hum.player.position() : -1;
    notes.forEach(n => {
      const x1 = xOf(n.start), x2 = xOf(n.start + n.dur), y = yOf(n.midi);
      const active = playPos >= n.start && playPos < n.start + n.dur;
      g.fillStyle = active ? '#FFFFFF' : '#FF4D00';
      g.fillRect(x1, y + 1, Math.max(2 * dpr, x2 - x1 - dpr), Math.max(2 * dpr, rowH - 2));
      if (x2 - x1 > 30 * dpr && rowH > 9 * dpr) { g.fillStyle = active ? '#111' : '#FFFFFF'; g.fillText(noteName(n.midi), x1 + 3 * dpr, y + Math.max(1, rowH / 2 - 5 * dpr)); }
    });
    if (playPos >= 0) { g.fillStyle = '#FFFFFF'; g.fillRect(Math.round(xOf(playPos)), 0, Math.max(1, Math.round(1.5 * dpr)), H); }
    g.fillStyle = '#7A7A74'; g.textAlign = 'right';
    g.fillText(`${notes.length} NOTEN · ${st.snap ? NOTE_NAMES[st.root] + ' ' + SCALE_LABEL[st.scale] : 'CHROMATIC'} · TOOL: ${this.hum.tool === 'del' ? 'LÖSCHEN' : this.hum.tool === 'up' ? '+1 OKT' : '−1 OKT'}`, W - 6 * dpr, 6 * dpr);
    g.textAlign = 'left';
  },
};
