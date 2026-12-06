/* =====================================================================
   VORSCHAU-ENGINE (Live-AudioContext) – A/B, Loop, Live-Parameter, Pegelmeter
   ===================================================================== */
import { bus } from '../state/bus';
import { tailSeconds } from '../state/settings';
import { STATE, current, type Sample } from '../state/store';
import { buildProcessingGraph, type ProcessingGraph } from './graph';
import { effectiveTrim, getPrepared } from './prepare';
import { semisToRate } from './util';
import { loadWorklets, workletsReady } from './worklets/loader';

interface Voice {
  kind: 'A' | 'B';
  source: AudioBufferSourceNode;
  rate: number;
  duration: number;
  tail: number;
  vg?: GainNode;
  start(when: number, offset: number): void;
  stop(when: number): void;
  dispose(): void;
  set(path: string, v: number): boolean;
}

type ACtor = typeof AudioContext;

export const ENGINE = {
  ctx: null as AudioContext | null,
  out: null as GainNode | null,
  /** Stereo-Abgriff des Master-Ausgangs (Meter + Resampling) */
  up: null as GainNode | null,
  /** stummer Pull für Recorder/Analyser ohne hörbaren Ausgang */
  sink: null as GainNode | null,
  anL: null as AnalyserNode | null,
  anR: null as AnalyserNode | null,
  bufL: new Float32Array(1024),
  bufR: new Float32Array(1024),
  voice: null as Voice | null,
  playing: false, t0: 0, offset: 0, rate: 1, dur: 0, origin: 0, token: 0, smpId: null as number | null, loop: true,
  endTimer: 0 as ReturnType<typeof setTimeout> | 0,
  rebuildTimer: 0 as ReturnType<typeof setTimeout> | 0,
  /** Wird aufgerufen, sobald die Worklets im Live-Kontext bereitstehen (Live-Bus baut neu) */
  onWorklets: [] as Array<(ok: boolean) => void>,
  /** Wird einmal nach dem Anlegen des Live-Kontexts aufgerufen (z. B. Ausgabegerät anwenden) */
  onInit: [] as Array<(ctx: AudioContext) => void>,

  init(): AudioContext {
    if (this.ctx) return this.ctx;
    const AC: ACtor = window.AudioContext || (window as unknown as { webkitAudioContext: ACtor }).webkitAudioContext;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    this.out = new GainNode(ctx, { gain: 1 });
    const up = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    const sp = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    this.anL = new AnalyserNode(ctx, { fftSize: 1024 }); this.anR = new AnalyserNode(ctx, { fftSize: 1024 });
    this.out.connect(ctx.destination); this.out.connect(up); up.connect(sp); sp.connect(this.anL, 0); sp.connect(this.anR, 1);
    this.up = up;
    this.sink = new GainNode(ctx, { gain: 0 }); this.sink.connect(ctx.destination);
    void loadWorklets(ctx).then(ok => {
      // laufende Vorschau auf den Worklet-Pfad umstellen (gleicher Klang wie der Export)
      if (ok && this.playing && this.voice && this.voice.kind === 'B') this.rebuildSoon(10);
      this.onWorklets.forEach(f => f(ok));
      bus.onAudioInit(ctx);
    });
    bus.onAudioInit(ctx);
    this.onInit.forEach(f => f(ctx));
    return ctx;
  },

  /** Nutzt der Live-Kontext gerade die Worklet-Prozessoren? */
  wk(): boolean { return !!this.ctx && workletsReady(this.ctx); },

  normFor(smp: Sample): number {
    if (!smp.settings.workshop.normalize) return 1;
    return smp.analysis ? smp.analysis.normGain : 1;
  },
  position(): number {
    if (!this.playing || !this.ctx) return this.offset;
    const p = this.offset + Math.max(0, this.ctx.currentTime - this.t0) * this.rate;
    return this.loop && this.dur > 0 ? p % this.dur : Math.min(p, this.dur);
  },
  origPosition(): number { return this.origin + this.position(); },

  play(offset = 0): void {
    const smp = current(); if (!smp) return;
    const ctx = this.init();
    if (ctx.state !== 'running') void ctx.resume();
    this.halt(0.012);
    const tok = ++this.token, when = ctx.currentTime + 0.025;
    const vg = new GainNode(ctx, { gain: 0 });
    vg.connect(this.out!);
    vg.gain.setTargetAtTime(1, when, 0.004);
    let voice: Voice;
    if (STATE.ab === 'A') {
      const src = new AudioBufferSourceNode(ctx, { buffer: smp.buffer, loop: STATE.loop });
      src.connect(vg);
      voice = {
        kind: 'A', source: src, rate: 1, duration: smp.buffer.duration, tail: 0,
        start: (w, o) => src.start(w, o), stop: w => { try { src.stop(w); } catch { /* ok */ } },
        dispose: () => src.disconnect(), set: () => true,
      };
      this.origin = 0;
    } else {
      const wk = this.wk();
      const prep = getPrepared(smp, wk);
      const g: ProcessingGraph = buildProcessingGraph(ctx, prep, smp.settings, { normGain: this.normFor(smp), worklets: wk });
      const src = g.source!;
      src.loop = STATE.loop; src.loopStart = 0; src.loopEnd = prep.duration;
      g.output.connect(vg);
      voice = {
        kind: 'B', source: src, rate: g.rate, duration: g.duration, tail: tailSeconds(smp.settings),
        start: (w, o) => g.start(w, o), stop: w => g.stop(w), dispose: () => g.dispose(), set: (p, v) => g.set(p, v),
      };
      this.origin = effectiveTrim(smp).s / smp.buffer.sampleRate;
    }
    voice.vg = vg;
    this.dur = voice.duration;
    if (!(offset >= 0) || offset >= this.dur - 0.001) offset = 0;
    voice.start(when, offset);
    Object.assign(this, { voice, playing: true, t0: when, offset, rate: voice.rate, loop: STATE.loop, smpId: smp.id });
    voice.source.onended = () => {
      if (tok !== this.token) return;
      if (this.endTimer) clearTimeout(this.endTimer);
      this.endTimer = setTimeout(() => { if (tok === this.token) this.stop(); }, (voice.tail || 0) * 1000 + 60);
    };
    bus.onTransport();
  },
  playOrig(o: number): void {
    const smp = current(); if (!smp) return;
    let off = o;
    if (STATE.ab === 'B') off = o - effectiveTrim(smp).s / smp.buffer.sampleRate;
    this.play(Math.max(0, off));
  },
  halt(fade = 0.012): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    const v = this.voice; if (!v || !this.ctx) return;
    const t = this.ctx.currentTime;
    v.vg!.gain.cancelScheduledValues(t); v.vg!.gain.setTargetAtTime(0, t, fade / 3);
    v.stop(t + fade + 0.03);
    setTimeout(() => { v.dispose(); try { v.vg!.disconnect(); } catch { /* ok */ } }, (fade + 0.25) * 1000);
    this.voice = null;
  },
  stop(): void {
    this.token++;
    this.halt();
    this.playing = false; this.offset = 0;
    bus.onTransport();
  },
  toggle(): void { if (this.playing) this.stop(); else this.play(0); },
  setLoop(on: boolean): void {
    STATE.loop = on; this.loop = on;
    if (this.voice && this.playing && this.ctx) {
      const pos = this.position();
      this.voice.source.loop = on;
      if (on) { this.voice.source.loopStart = 0; this.voice.source.loopEnd = this.dur; }
      this.offset = pos; this.t0 = this.ctx.currentTime;
    }
  },
  setAB(mode: 'A' | 'B'): void {
    if (STATE.ab === mode) return;
    const o = this.playing && this.voice ? this.origPosition() : null;
    STATE.ab = mode;
    if (o != null) this.playOrig(o);
  },
  liveSet(path: string, v: number): void {
    if (!this.playing || !this.voice || this.voice.kind !== 'B' || this.smpId !== STATE.selectedId || !this.ctx) return;
    if (path === 'fx.pitch.semis') { this.offset = this.position(); this.t0 = this.ctx.currentTime; this.rate = semisToRate(v); }
    // Rate-Crunch steckt im Fallback-Pfad im Quellpuffer → dort Neuaufbau nötig
    if (path === 'fx.crunch.rate' && !this.wk()) { this.rebuildSoon(90); return; }
    if (!this.voice.set(path, v)) this.rebuildSoon(90);
  },
  updateNorm(): void {
    const smp = current();
    if (smp && this.playing && this.voice && this.voice.kind === 'B' && this.smpId === smp.id) this.voice.set('norm', this.normFor(smp));
  },
  rebuildSoon(ms = 40): void {
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => this.rebuild(), ms);
  },
  rebuild(): void {
    if (!this.playing || !this.voice || this.smpId !== STATE.selectedId) return;
    if (this.voice.kind === 'A') return;
    this.playOrig(this.origPosition());
  },
  levels(): [number, number] {
    if (!this.ctx || !this.anL || !this.anR) return [0, 0];
    this.anL.getFloatTimeDomainData(this.bufL); this.anR.getFloatTimeDomainData(this.bufR);
    let l = 0, r = 0;
    for (let i = 0; i < this.bufL.length; i++) { const a = Math.abs(this.bufL[i]), b = Math.abs(this.bufR[i]); if (a > l) l = a; if (b > r) r = b; }
    return [l, r];
  },
};
