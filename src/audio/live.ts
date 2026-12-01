/* =====================================================================
   LIVE-FX-BUS (Pads, Keys, Slice-Vorhören, Melodie-Vorschau)
   Gleicher DSP-Graph wie Vorschau/Export, gespeist über einen externen Eingang.
   ===================================================================== */
import { tailSeconds } from '../state/settings';
import { holder } from '../state/store';
import { ENGINE } from './engine';
import { buildProcessingGraph, type ProcessingGraph } from './graph';
import { SYNTH, type SynthType } from './synths';
import { holdParam, midiToHz, semisToRate } from './util';

export interface LiveVoice {
  group: string | null;
  t0: number;
  ended: boolean;
  stopping?: boolean;
  rel?: boolean;
  padIndex?: number;
  onEnd?: (() => void) | null;
  stop(fade?: number): void;
  release(): void;
  /** geplantes Release (Melodie-Wiedergabe) */
  releaseAt(t: number): void;
  kill?(): void;
}

type BusGraph = ProcessingGraph & { og: GainNode };

export const LIVE = {
  input: null as GainNode | null,
  safety: null as DynamicsCompressorNode | null,
  graph: null as BusGraph | null,
  voices: new Set<LiveVoice>(),
  /** Halter, die den Bus trotz Stille am Leben halten (Resampling, Melodie-Player) */
  holds: new Set<string>(),
  idleTimer: 0 as ReturnType<typeof setTimeout> | 0,
  rebuildTimer: 0 as ReturnType<typeof setTimeout> | 0,
  MAX: 40,

  ensure(): AudioContext {
    const ctx = ENGINE.init();
    if (ctx.state !== 'running') void ctx.resume();
    if (!this.input) {
      this.input = new GainNode(ctx, { gain: 0.85, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      // Sicherheits-Limiter nur für das Live-Spiel (Akkorde + Pads gleichzeitig); Vorschau/Export bleiben unberührt
      this.safety = new DynamicsCompressorNode(ctx, { threshold: -2, knee: 2, ratio: 16, attack: 0.002, release: 0.12 });
      this.safety.connect(ENGINE.out!);
      ENGINE.onWorklets.push(ok => { if (ok) this.rebuildSoon(10); });
    }
    if (!this.graph) this.build();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    return ctx;
  },
  build(): void {
    const ctx = ENGINE.ctx!;
    this.input!.disconnect();
    const g = buildProcessingGraph(ctx, null, holder().settings, { input: this.input!, worklets: ENGINE.wk() }) as BusGraph;
    g.og = new GainNode(ctx, { gain: 1 });
    g.output.connect(g.og); g.og.connect(this.safety!);
    g.start(ctx.currentTime);
    const old = this.graph; this.graph = g;
    if (old) this.retire(old, 0.03);
  },
  retire(g: BusGraph, tc: number): void {
    const t = ENGINE.ctx!.currentTime;
    g.og.gain.setTargetAtTime(0, t, tc);
    setTimeout(() => { g.stop(); g.dispose(); try { g.og.disconnect(); } catch { /* ok */ } }, (tc * 8 + 0.1) * 1000);
  },
  rebuildSoon(ms = 60): void {
    if (!this.graph) return;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => { if (this.graph) this.build(); }, ms);
  },
  onSetting(path: string, v: unknown): void {
    if (!this.graph) return;
    const p = path.split('.');
    if (p[0] === 'fx' && p[2] !== 'on') {
      const fx = holder().settings.fx as unknown as Record<string, { on: boolean }>;
      if (!fx[p[1]].on || p[1] === 'pitch') return;                // Pitch wirkt pro Note
      if (path === 'fx.crunch.rate' && !this.graph.worklet) return;  // Fallback: Rate steckt im Region-Puffer
      if (!this.graph.set(path, v as number)) this.rebuildSoon();
    } else if (p[2] === 'on' || ['workshop.channel', 'workshop.limiter', 'workshop.speedHack', 'workshop.rate'].includes(path)) this.rebuildSoon(20);
  },
  rate(): number { const f = holder().settings.fx.pitch; return f.on ? semisToRate(f.semis) : 1; },
  /** Region-Puffer brauchen im Fallback-Pfad den Rate-Crunch eingebacken */
  wk(): boolean { return this.graph ? this.graph.worklet : ENGINE.wk(); },
  add(v: LiveVoice): void {
    this.voices.add(v);
    if (this.voices.size > this.MAX) {
      const old = this.voices.values().next().value;
      if (old) { if (old.kill) old.kill(); else old.stop(0.004); }
    }
    if (this.idleTimer) clearTimeout(this.idleTimer);
  },
  remove(v: LiveVoice): void { this.voices.delete(v); if (!this.voices.size) this.scheduleIdle(); },
  hold(key: string, on: boolean): void { if (on) this.holds.add(key); else { this.holds.delete(key); this.scheduleIdle(); } },
  /** Bus nach Ruhe abbauen (spart CPU, kein Dauer-Crackle) */
  scheduleIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.voices.size && !this.holds.size && this.graph) { this.retire(this.graph, 0.15); this.graph = null; }
    }, (tailSeconds(holder().settings) + 2.5) * 1000);
  },

  /** One-Shot/Gate-Stimme aus einem Puffer */
  playBuffer(buf: AudioBuffer, { rate = 1, gain = 1, group = null as string | null, onEnd = null as (() => void) | null, when = 0 } = {}): LiveVoice {
    const ctx = this.ensure(), t = Math.max(ctx.currentTime + 0.004, when);
    const src = new AudioBufferSourceNode(ctx, { buffer: buf, playbackRate: rate }), g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.002);
    src.connect(g); g.connect(this.input!); src.start(t);
    const v: LiveVoice = {
      group, t0: t, ended: false, onEnd,
      stop: (fade = 0.008) => {
        if (v.ended || v.stopping) return;
        v.stopping = true;
        const n = ctx.currentTime; holdParam(g.gain, n); g.gain.setTargetAtTime(0, n, fade / 3);
        try { src.stop(n + fade + 0.03); } catch { /* ok */ }
      },
      release: () => v.stop(0.07),
      releaseAt: (te: number) => {
        const at = Math.max(te, t + 0.01);
        g.gain.setValueAtTime(gain, at); g.gain.setTargetAtTime(0, at, 0.025);
        try { src.stop(at + 0.2); } catch { /* ok */ }
      },
    };
    src.onended = () => { v.ended = true; try { g.disconnect(); } catch { /* ok */ } this.remove(v); if (v.onEnd) v.onEnd(); };
    this.add(v);
    return v;
  },
  choke(test: (v: LiveVoice) => boolean): void { for (const v of [...this.voices]) if (test(v)) v.stop(); },

  /** Synth-Stimme (Rhodes/Bass/Pad) – `when` > 0 = geplanter Start (Melodie-Wiedergabe) */
  synth(type: SynthType, note: number, vel: number, when = 0): LiveVoice {
    const ctx = this.ensure(), t = Math.max(ctx.currentTime + 0.004, when);
    const f = midiToHz(note) * this.rate();
    const s = SYNTH[type](ctx, f, vel, t);
    s.out.connect(this.input!);
    let killTimer = 0 as ReturnType<typeof setTimeout> | 0;
    const v: LiveVoice = {
      group: 'keys', t0: t, ended: false,
      release: () => {
        if (v.rel) return;
        v.rel = true;
        const n = ctx.currentTime, end = s.release(n);
        killTimer = setTimeout(() => v.kill!(), (end - n) * 1000 + 60);
      },
      releaseAt: (te: number) => {
        if (v.rel) return;
        v.rel = true;
        const at = Math.max(te, t + 0.01), end = s.release(at);
        killTimer = setTimeout(() => v.kill!(), (end - ctx.currentTime) * 1000 + 60);
      },
      stop: () => v.release(),
      kill: () => {
        if (v.ended) return;
        v.ended = true;
        if (killTimer) clearTimeout(killTimer);
        s.stopAll(ctx.currentTime + 0.01);
        setTimeout(() => { try { s.out.disconnect(); } catch { /* ok */ } }, 80);
        this.remove(v);
      },
    };
    this.add(v);
    return v;
  },
};
