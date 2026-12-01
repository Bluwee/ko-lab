/* =====================================================================
   VINTAGE-SYNTHS (prozedural): RHODES · SUB BASS · DUSTY PAD
   Kontextunabhängig → identisch im Live-AudioContext und im OfflineAudioContext.
   ===================================================================== */
import { BUTTER } from '../state/settings';
import { CURVES, holdParam } from './util';

export interface SynthVoice {
  out: AudioNode;
  /** Release ab Zeitpunkt n einleiten → Rückgabe: Zeitpunkt, an dem die Stimme verklungen ist */
  release(n: number): number;
  stopAll(n: number): void;
}
export type SynthType = 'rhodes' | 'bass' | 'pad';
export type SynthFn = (ctx: BaseAudioContext, f: number, vel: number, t: number) => SynthVoice;

let RHODES_CURVE: Float32Array | null = null;

const stopOsc = (oscs: OscillatorNode[], n: number) => oscs.forEach(o => { try { o.stop(n); } catch { /* ok */ } });

export const SYNTH: Record<SynthType, SynthFn> = {
  /** FM-Tine + sanfte Glocke + Röhrenwärme */
  rhodes(ctx, f, vel, t) {
    const nyq = ctx.sampleRate / 2;
    RHODES_CURVE = RHODES_CURVE || CURVES.warm(0.35);
    const car = new OscillatorNode(ctx, { frequency: f }), mod = new OscillatorNode(ctx, { frequency: f }), bell = new OscillatorNode(ctx, { frequency: Math.min(f * 4, nyq * 0.8) });
    const modG = new GainNode(ctx, { gain: 0 }), bellG = new GainNode(ctx, { gain: 0 }), vca = new GainNode(ctx, { gain: 0 }), pre = new GainNode(ctx, { gain: 0.5 });
    const sh = new WaveShaperNode(ctx, { curve: RHODES_CURVE }), lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: Math.min(5200, nyq * 0.9), Q: BUTTER });
    mod.connect(modG); modG.connect(car.frequency); car.connect(vca); bell.connect(bellG); bellG.connect(vca); vca.connect(pre); pre.connect(sh); sh.connect(lp);
    modG.gain.setValueAtTime((0.6 + 1.6 * vel) * f, t); modG.gain.setTargetAtTime(f * 0.18, t, 0.32);
    bellG.gain.setValueAtTime(0.1 * vel, t); bellG.gain.setTargetAtTime(0, t, 0.09);
    const pk = 0.55 * vel;
    vca.gain.setValueAtTime(0, t); vca.gain.linearRampToValueAtTime(pk, t + 0.004); vca.gain.setTargetAtTime(pk * 0.35, t + 0.004, 0.9); vca.gain.setTargetAtTime(0, t + 2.5, 2.8);
    const all = [car, mod, bell];
    all.forEach(o => o.start(t));
    return { out: lp, release(n) { holdParam(vca.gain, n); vca.gain.setTargetAtTime(0, n, 0.11); return n + 0.7; }, stopAll(n) { stopOsc(all, n); } };
  },

  /** Moog-artiger Sub: Sinus-Fundament + gefilterter Saw mit Filter-Envelope */
  bass(ctx, f, vel, t) {
    const nyq = ctx.sampleRate / 2;
    const saw = new OscillatorNode(ctx, { type: 'sawtooth', frequency: f }), sub = new OscillatorNode(ctx, { type: 'sine', frequency: f });
    const sg = new GainNode(ctx, { gain: 0.3 }), bg = new GainNode(ctx, { gain: 0.9 }), vca = new GainNode(ctx, { gain: 0 }), pre = new GainNode(ctx, { gain: 0.5 });
    const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: f * 2, Q: 5 }), sh = new WaveShaperNode(ctx, { curve: CURVES.soft(0.35) });
    saw.connect(sg); sg.connect(lp); lp.connect(vca); sub.connect(bg); bg.connect(vca); vca.connect(pre); pre.connect(sh);
    lp.frequency.setValueAtTime(Math.min(f * 12 + vel * 1800, nyq * 0.9), t); lp.frequency.setTargetAtTime(f * 2.5, t, 0.09);
    vca.gain.setValueAtTime(0, t); vca.gain.linearRampToValueAtTime(0.62 * vel, t + 0.006); vca.gain.setTargetAtTime(0.5 * vel, t + 0.006, 0.3);
    saw.start(t); sub.start(t);
    return { out: sh, release(n) { holdParam(vca.gain, n); vca.gain.setTargetAtTime(0, n, 0.05); return n + 0.35; }, stopAll(n) { stopOsc([saw, sub], n); } };
  },

  /** Verstimmte Saws + Sub-Triangle, langsam atmender Tiefpass */
  pad(ctx, f, vel, t) {
    const oscs = [-9, 0, 8].map(c => new OscillatorNode(ctx, { type: 'sawtooth', frequency: f, detune: c }));
    const tri = new OscillatorNode(ctx, { type: 'triangle', frequency: f / 2 });
    const mix = new GainNode(ctx, { gain: 0.13 }), tg = new GainNode(ctx, { gain: 1.4 }), vca = new GainNode(ctx, { gain: 0 });
    const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1400, Q: BUTTER });
    const lfo = new OscillatorNode(ctx, { frequency: 0.17 }), lfoG = new GainNode(ctx, { gain: 380 });
    const vib = new OscillatorNode(ctx, { frequency: 4.6 }), vibG = new GainNode(ctx, { gain: 3 });
    oscs.forEach(o => { o.connect(mix); vibG.connect(o.detune); });
    tri.connect(tg); tg.connect(mix); mix.connect(lp); lp.connect(vca);
    lfo.connect(lfoG); lfoG.connect(lp.frequency); vib.connect(vibG);
    vca.gain.setValueAtTime(0, t); vca.gain.setTargetAtTime(0.65 * vel, t, 0.28);
    const all = [...oscs, tri, lfo, vib];
    all.forEach(o => o.start(t));
    return { out: vca, release(n) { holdParam(vca.gain, n); vca.gain.setTargetAtTime(0, n, 0.5); return n + 2.6; }, stopAll(n) { stopOsc(all, n); } };
  },
};

/** Oktav-Offset pro Synth (Sub-Bass klingt zwei Oktaven tiefer, wie im PLAY-Keyboard) */
export const SYNTH_OCT: Record<SynthType, number> = { rhodes: 0, bass: -24, pad: 0 };
