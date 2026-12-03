/* =====================================================================
   16-STEP-SEQUENCER – Web-Audio-Lookahead-Scheduler mit echtem Swing
   · Timing: ein kurzer Timer (25 ms) plant nur VORAUS; jeder Hit wird exakt auf
     audioContext.currentTime-Basis über LIVE.playBuffer({ when }) gestartet → tight auf PC & Tablet.
   · Live: alle Hits laufen durch den LIVE-Bus = Shared-DSP-Graph des aktiven FX-Racks.
   · Bounce: identischer Signalweg im OfflineAudioContext (Eingang 0.85 → Graph → Sicherheits-Limiter),
     Ausklang wird an den Loop-Anfang zurückgefaltet → nahtlos loopbar.
   ===================================================================== */
import { tailSeconds, type Settings } from '../state/settings';
import { STATE, holder, type Sample } from '../state/store';
import { LIVE, type LiveVoice } from './live';
import { buildProcessingGraph } from './graph';
import { effectiveTrim, getRegionBuffer, liveGain } from './prepare';
import { clamp, semisToRate } from './util';
import { loadWorklets } from './worklets/loader';

export const SEQ_TRACKS = 6;
export const SEQ_STEPS = 16;
/** 0 = aus, 1 = an, 2 = Accent */
export type StepVal = 0 | 1 | 2;
export interface SeqTrack { steps: StepVal[]; mute: boolean; level: number }
export interface SeqPattern { bpm: number; swing: number; tracks: SeqTrack[] }

export const BPM_MIN = 60, BPM_MAX = 160, SWING_MIN = 0.5, SWING_MAX = 0.7;
export const LEVELS = [1, 0.75, 0.5, 0.25];
/** Pegel eines normalen Steps relativ zum Accent */
const NORMAL_VEL = 0.72;

/* ---------- Groove-Patterns (passend zum Starter-Kit: Kick, Snare, Closed Hat, Open Hat, Rhodes, Sub) ---------- */
export interface Groove { id: string; name: string; bpm: number; swing: number; rows: string[]; levels: number[] }
export const GROOVES: Groove[] = [
  { id: 'boombap', name: '90s BoomBap', bpm: 88, swing: 0.58, levels: [1, 1, 0.5, 0.5, 0.5, 0.75], rows: [
    'X......x..X.....',
    '....X.......X...',
    'x.X.x.X.x.X.x...',
    '..............x.',
    'X...............',
    'X......x..x.....',
  ] },
  { id: 'dilla', name: 'Dilla Drunk', bpm: 84, swing: 0.64, levels: [1, 0.75, 0.5, 0.5, 0.5, 0.75], rows: [
    'X.....x...x..x..',
    '....X.......X..x',
    'x.xX..x.x.xX..x.',
    '....x.......x...',
    'X.........x.....',
    'X.....x...x..x..',
  ] },
  { id: 'neosoul', name: 'Neo-Soul Bounce', bpm: 94, swing: 0.56, levels: [1, 0.75, 0.5, 0.5, 0.5, 0.75], rows: [
    'X..x......X..x..',
    '....X.......X...',
    'x.Xx..Xxx.Xx..Xx',
    '......x.......x.',
    'X.....x.........',
    'X..x......X..x..',
  ] },
];

const parseRow = (r: string): StepVal[] => Array.from({ length: SEQ_STEPS }, (_, i) => (r[i] === 'X' ? 2 : r[i] === 'x' ? 1 : 0));

export function emptyPattern(): SeqPattern {
  return { bpm: 88, swing: 0.58, tracks: Array.from({ length: SEQ_TRACKS }, () => ({ steps: new Array<StepVal>(SEQ_STEPS).fill(0), mute: false, level: 1 })) };
}
export function groovePattern(g: Groove, keepMutes?: SeqPattern): SeqPattern {
  return {
    bpm: g.bpm, swing: g.swing,
    tracks: g.rows.map((r, i) => ({ steps: parseRow(r), mute: keepMutes ? keepMutes.tracks[i].mute : false, level: g.levels[i] })),
  };
}
/** Gespeicherte/fremde Daten robust auf ein gültiges Pattern abbilden */
export function sanitizePattern(p: unknown): SeqPattern {
  const d = emptyPattern(), o = (p || {}) as Partial<SeqPattern>;
  d.bpm = clamp(Math.round(Number(o.bpm) || d.bpm), BPM_MIN, BPM_MAX);
  d.swing = clamp(Number(o.swing) || d.swing, SWING_MIN, SWING_MAX);
  if (Array.isArray(o.tracks)) o.tracks.slice(0, SEQ_TRACKS).forEach((t, i) => {
    if (!t) return;
    if (Array.isArray(t.steps)) d.tracks[i].steps = Array.from({ length: SEQ_STEPS }, (_, k) => (t.steps[k] === 2 ? 2 : t.steps[k] === 1 ? 1 : 0));
    d.tracks[i].mute = !!t.mute;
    d.tracks[i].level = LEVELS.includes(Number(t.level)) ? Number(t.level) : 1;
  });
  return d;
}

/* ---------- Timing ---------- */
export const sixteenth = (bpm: number): number => 60 / bpm / 4;
/**
 * Swing: jede gerade 16tel (2., 4., … = Index 1, 3, …) wird innerhalb ihres 8tel-Paares verschoben.
 * 50 % = gerade, 66.7 % = Triolen-Shuffle, 70 % = maximal „drunk“.
 */
export const swingOffset = (stepIdx: number, bpm: number, swing: number): number =>
  stepIdx % 2 === 1 ? (swing - 0.5) * 2 * sixteenth(bpm) : 0;
export const loopSeconds = (bpm: number, bars: number): number => sixteenth(bpm) * SEQ_STEPS * bars;

/** Spur → Sample (die ersten 6 Samples der Liste) */
export const trackSample = (i: number): Sample | null => STATE.samples[i] || null;
/** Closed Hat würgt Open Hat ab (klassischer Hi-Hat-Choke), wenn beide Spuren Hats sind */
const isHat = (s: Sample | null, re: RegExp): boolean => !!s && /hat|hh/i.test(s.name) && re.test(s.name);
export function chokeTarget(track: number): number | null {
  if (track === 2 && isHat(trackSample(2), /close|chh|hat/i) && isHat(trackSample(3), /open|ohh/i)) return 3;
  return null;
}

/* ---------- Live-Sequencer ---------- */
export class Sequencer {
  pattern: SeqPattern;
  playing = false;
  /** UI-Rückmeldung: Step + Zeitpunkt (AudioContext-Zeit), wann er hörbar wird */
  readonly queue: { step: number; time: number }[] = [];
  private timer = 0 as ReturnType<typeof setTimeout> | 0;
  private step = 0;
  private nextGrid = 0;              // ungeswingte Rasterzeit des nächsten Steps
  private last: (LiveVoice | null)[] = new Array(SEQ_TRACKS).fill(null);
  /** Timer-Takt & Vorausplanung (bei verstecktem Tab gedrosselte Timer → länger vorausplanen) */
  private readonly TICK_MS = 25;
  private ahead(): number { return document.hidden ? 1.2 : 0.12; }

  constructor(p: SeqPattern) { this.pattern = p; }

  start(): void {
    if (this.playing) return;
    const ctx = LIVE.ensure();
    LIVE.hold('seq', true);
    this.playing = true;
    this.step = 0;
    this.nextGrid = ctx.currentTime + 0.06;
    this.queue.length = 0;
    this.tick();
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = 0;
    for (const v of this.last) v?.release();
    this.last.fill(null);
    this.queue.length = 0;
    LIVE.hold('seq', false);
  }

  /** Lookahead-Scheduler: plant alle Steps, die in das Vorausfenster fallen */
  private tick = (): void => {
    if (!this.playing) return;
    const ctx = LIVE.ensure(), horizon = ctx.currentTime + this.ahead();
    // nach Tab-Pause/Hänger nicht im Zeitraffer nachholen
    if (this.nextGrid < ctx.currentTime - 0.2) this.nextGrid = ctx.currentTime + 0.02;
    while (this.nextGrid < horizon) {
      const p = this.pattern, t = this.nextGrid + swingOffset(this.step, p.bpm, p.swing);
      this.scheduleStep(this.step, t);
      this.queue.push({ step: this.step, time: t });
      this.nextGrid += sixteenth(p.bpm);           // BPM-Änderung greift ab dem nächsten Step
      this.step = (this.step + 1) % SEQ_STEPS;
    }
    this.timer = setTimeout(this.tick, this.TICK_MS);
  };

  private scheduleStep(step: number, t: number): void {
    const p = this.pattern, rack = holder().settings; // immer das gerade aktive FX-Rack
    for (let i = 0; i < SEQ_TRACKS; i++) {
      const tr = p.tracks[i], val = tr.steps[step];
      if (!val || tr.mute) continue;
      const smp = trackSample(i);
      if (!smp) continue;
      this.trigger(i, smp, rack, t, val);
    }
  }

  /** Ein Hit: pro Spur monophon (vorheriger Hit wird sample-genau zum neuen Zeitpunkt ausgeblendet) */
  trigger(i: number, smp: Sample, rack: Settings, t: number, val: StepVal): void {
    const tr = effectiveTrim(smp);
    const buf = getRegionBuffer(smp, tr.s, tr.e, rack, LIVE.wk());
    const gain = liveGain(smp) * this.pattern.tracks[i].level * (val === 2 ? 1 : NORMAL_VEL);
    this.last[i]?.releaseAt(t);
    const ch = chokeTarget(i);
    if (ch != null) { this.last[ch]?.releaseAt(t); this.last[ch] = null; }
    const v = LIVE.playBuffer(buf, { rate: LIVE.rate(), gain, group: 'seq', when: t });
    this.last[i] = v;
    v.onEnd = () => { if (this.last[i] === v) this.last[i] = null; };
  }
}

/* ---------- Offline-Bounce ---------- */
export interface BounceResult { channels: Float32Array[]; sampleRate: number; seconds: number }

/**
 * Rendert das Pattern (1 oder 2 Takte) exakt wie live: gleiche Hits, gleicher Swing, gleiches FX-Rack.
 * Länge = exakt n Takte; alles, was über das Loop-Ende hinausklingt (Hall, Delay, lange Samples),
 * wird auf den Anfang addiert → der Loop klingt beim Wiederholen wie im Dauerbetrieb.
 */
export async function bounceLoop(pattern: SeqPattern, bars: 1 | 2, settings: Settings, sampleRate: number): Promise<BounceResult | null> {
  const p = pattern, loopLen = loopSeconds(p.bpm, bars), loopFrames = Math.round(loopLen * sampleRate);
  const rate = settings.fx.pitch.on ? semisToRate(settings.fx.pitch.semis) : 1;
  let longest = 0;
  for (let i = 0; i < SEQ_TRACKS; i++) {
    const smp = trackSample(i);
    if (smp && !p.tracks[i].mute && p.tracks[i].steps.some(Boolean)) {
      const tr = effectiveTrim(smp);
      longest = Math.max(longest, (tr.e - tr.s) / smp.buffer.sampleRate / rate);
    }
  }
  if (!longest) return null;
  const tail = Math.min(8, longest + tailSeconds(settings) + 0.2);
  const length = loopFrames + Math.ceil(tail * sampleRate);
  const off = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate });
  const wk = await loadWorklets(off);

  // identisch zum LIVE-Bus: Eingang 0.85 → Shared-Graph → Sicherheits-Limiter
  const input = new GainNode(off, { gain: 0.85, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const safety = new DynamicsCompressorNode(off, { threshold: -2, knee: 2, ratio: 16, attack: 0.002, release: 0.12 });
  const g = buildProcessingGraph(off, null, settings, { input, worklets: wk, normGain: 1 });
  g.output.connect(safety); safety.connect(off.destination);
  g.start(0);

  const last: ({ g: GainNode; src: AudioBufferSourceNode; gain: number } | null)[] = new Array(SEQ_TRACKS).fill(null);
  const release = (i: number, at: number) => {
    const v = last[i]; if (!v) return;
    v.g.gain.setValueAtTime(v.gain, at); v.g.gain.setTargetAtTime(0, at, 0.025); // = LiveVoice.releaseAt
    try { v.src.stop(at + 0.2); } catch { /* ok */ }
    last[i] = null;
  };
  const d = sixteenth(p.bpm);
  for (let n = 0; n < SEQ_STEPS * bars; n++) {
    const step = n % SEQ_STEPS, t = n * d + swingOffset(step, p.bpm, p.swing);
    for (let i = 0; i < SEQ_TRACKS; i++) {
      const tr = p.tracks[i], val = tr.steps[step], smp = trackSample(i);
      if (!val || tr.mute || !smp) continue;
      const trim = effectiveTrim(smp);
      const buf = getRegionBuffer(smp, trim.s, trim.e, settings, wk);
      const gain = liveGain(smp) * tr.level * (val === 2 ? 1 : NORMAL_VEL);
      release(i, t);
      const ch = chokeTarget(i);
      if (ch != null) release(ch, t);
      const src = new AudioBufferSourceNode(off, { buffer: buf, playbackRate: rate }), vg = new GainNode(off, { gain: 0 });
      vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(gain, t + 0.002);
      src.connect(vg); vg.connect(input); src.start(t);
      last[i] = { g: vg, src, gain };
    }
  }
  const rendered = await off.startRendering();
  g.dispose();

  // Ausklang auf den Loop-Anfang zurückfalten (mehrfach, falls der Ausklang länger als der Loop ist)
  const channels = [0, 1].map(c => {
    const src = rendered.getChannelData(c), out = src.slice(0, loopFrames);
    for (let i = loopFrames; i < src.length; i++) out[i % loopFrames] += src[i];
    return out;
  });
  return { channels, sampleRate, seconds: loopLen };
}
