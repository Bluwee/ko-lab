/* =====================================================================
   MELODIE-ENGINE – spielt/rendert eine Notenliste durch das aktive FX-Rack
   Live: über den LIVE-Bus (Lookahead-Scheduler).
   Offline: eigener OfflineAudioContext mit EXAKT demselben Shared-DSP-Graph.
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { buildProcessingGraph } from '../audio/graph';
import { LIVE, type LiveVoice } from '../audio/live';
import { effectiveTrim, getRegionBuffer, liveGain, trimRecording } from '../audio/prepare';
import { SYNTH, SYNTH_OCT, type SynthType } from '../audio/synths';
import { holdParam, midiToHz, semisToRate } from '../audio/util';
import { loadWorklets } from '../audio/worklets/loader';
import { tailSeconds, type Settings } from '../state/settings';
import type { Sample } from '../state/store';

export type Instrument = SynthType | 'sample';
export interface MelodyNote { midi: number; start: number; dur: number; vel: number }

const RELEASE_S: Record<Instrument, number> = { rhodes: 0.7, bass: 0.35, pad: 2.6, sample: 0.2 };

/* ---------------- Live-Wiedergabe ---------------- */
export class MelodyPlayer {
  private timer = 0 as ReturnType<typeof setInterval> | 0;
  private idx = 0;
  private t0 = 0;
  private voices: LiveVoice[] = [];
  playing = false;
  onEnd: (() => void) | null = null;

  constructor(private notes: MelodyNote[], private inst: Instrument, private smp: Sample | null) { }

  start(): void {
    const ctx = LIVE.ensure();
    LIVE.hold('melody', true);
    this.t0 = ctx.currentTime + 0.12;
    this.idx = 0; this.playing = true;
    const tick = () => {
      if (!this.playing) return;
      const ahead = ctx.currentTime + 0.6;  // Lookahead – hält die Stimmenzahl im LIVE-Bus klein
      while (this.idx < this.notes.length && this.t0 + this.notes[this.idx].start < ahead) this.schedule(this.notes[this.idx++]);
      const last = this.notes[this.notes.length - 1];
      if (this.idx >= this.notes.length && (!last || ctx.currentTime > this.t0 + last.start + last.dur + RELEASE_S[this.inst])) this.stop();
    };
    tick();
    this.timer = setInterval(tick, 100);
  }

  private schedule(n: MelodyNote): void {
    const t = this.t0 + n.start, end = t + n.dur;
    let v: LiveVoice | null = null;
    if (this.inst === 'sample') {
      const smp = this.smp; if (!smp) return;
      const tr = effectiveTrim(smp);
      v = LIVE.playBuffer(getRegionBuffer(smp, tr.s, tr.e, smp.settings, LIVE.wk()), {
        rate: semisToRate(n.midi - 60) * LIVE.rate(), gain: liveGain(smp) * n.vel, group: 'melody', when: t,
      });
    } else {
      v = LIVE.synth(this.inst, n.midi + SYNTH_OCT[this.inst], n.vel, t);
      v.group = 'melody';
    }
    v.releaseAt(end);
    this.voices.push(v);
    if (this.voices.length > 64) this.voices.splice(0, this.voices.length - 64);
  }

  /** Spielposition in Sekunden (Melodie-Zeit) */
  position(): number { return this.playing && ENGINE.ctx ? ENGINE.ctx.currentTime - this.t0 : -1; }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.timer) clearInterval(this.timer);
    for (const v of this.voices) { if (v.kill) v.kill(); else v.stop(0.02); }
    this.voices = [];
    LIVE.hold('melody', false);
    this.onEnd?.();
  }
}

/* ---------------- Offline-Render ---------------- */
export async function renderMelody(notes: MelodyNote[], inst: Instrument, settings: Settings, smp: Sample | null, sampleRate: number): Promise<Float32Array[] | null> {
  if (!notes.length) return null;
  const endT = Math.max(...notes.map(n => n.start + n.dur));
  const pitch = settings.fx.pitch.on ? semisToRate(settings.fx.pitch.semis) : 1;
  const length = Math.ceil((endT + RELEASE_S[inst] + tailSeconds(settings) + 0.3) * sampleRate);
  const off = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate });
  const wk = await loadWorklets(off);

  // identisch zum LIVE-Bus: Eingang 0.85 → Shared-Graph → Sicherheits-Limiter
  const input = new GainNode(off, { gain: 0.85, channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  const safety = new DynamicsCompressorNode(off, { threshold: -2, knee: 2, ratio: 16, attack: 0.002, release: 0.12 });
  const g = buildProcessingGraph(off, null, settings, { input, worklets: wk, normGain: 1 });
  g.output.connect(safety); safety.connect(off.destination);
  g.start(0);

  const t0 = 0.02;
  for (const n of notes) {
    const t = t0 + n.start, end = t + n.dur;
    if (inst === 'sample') {
      if (!smp) continue;
      const tr = effectiveTrim(smp);
      const buf = getRegionBuffer(smp, tr.s, tr.e, settings, wk);
      const src = new AudioBufferSourceNode(off, { buffer: buf, playbackRate: semisToRate(n.midi - 60) * pitch });
      const vg = new GainNode(off, { gain: 0 }), gn = liveGain(smp) * n.vel;
      vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(gn, t + 0.002);
      holdParam(vg.gain, end); vg.gain.setTargetAtTime(0, end, 0.025);
      src.connect(vg); vg.connect(input);
      src.start(t); src.stop(end + 0.2);
    } else {
      const s = SYNTH[inst](off, midiToHz(n.midi + SYNTH_OCT[inst]) * pitch, n.vel, t);
      s.out.connect(input);
      const done = s.release(end);
      s.stopAll(done + 0.05);
    }
  }
  const rendered = await off.startRendering();
  g.dispose();
  return trimRecording([rendered.getChannelData(0), rendered.getChannelData(1)], sampleRate, -60, 2, 40);
}
