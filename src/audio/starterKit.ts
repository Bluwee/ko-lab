/* =====================================================================
   1-KLICK-STARTER-KIT – 6 Hip-Hop-/Soul-One-Shots, komplett prozedural per OfflineAudioContext.
   Keine externen Audiodateien: jedes Sample wird mit Oszillatoren, deterministischem Rauschen,
   Filtern und Hüllkurven gerendert und landet als normaler AudioBuffer in der Sample-Liste.
   Die Sample-Reihenfolge passt zu den Spuren des 16-Step-Sequencers (audio/sequencer.ts).
   ===================================================================== */
import { BUTTER } from '../state/settings';
import { CHORDS } from '../state/music';
import { SYNTH } from './synths';
import { CURVES, dbToGain, midiToHz, mulberry32 } from './util';

export interface KitSample { name: string; buffer: AudioBuffer }

type Voice = (ctx: OfflineAudioContext) => void;
interface KitDef { name: string; seconds: number; build: Voice }

/** Deterministisches weißes Rauschen als kontextunabhängiger Puffer */
function noiseBuffer(sr: number, seconds: number, seed: number): AudioBuffer {
  const len = Math.max(1, Math.ceil(sr * seconds)), buf = new AudioBuffer({ numberOfChannels: 1, length: len, sampleRate: sr });
  const d = buf.getChannelData(0), rng = mulberry32(seed);
  for (let i = 0; i < len; i++) d[i] = rng() * 2 - 1;
  return buf;
}

/** Sanfte Sättigung am Ende jeder Stimme (Shaper-Konvention: Vorverstärkung 0.5) */
function saturator(ctx: BaseAudioContext, amount: number): { input: GainNode; output: WaveShaperNode } {
  const input = new GainNode(ctx, { gain: 0.5 }), output = new WaveShaperNode(ctx, { curve: CURVES.soft(amount), oversample: '4x' });
  input.connect(output);
  return { input, output };
}

const KIT: KitDef[] = [
  { // warmer Punch + Sub-Body: Sinus-Pitch-Drop, Klick-Transient, leichte Sättigung
    name: '01_BoomBap_Kick', seconds: 0.62, build(ctx) {
      const t = 0.002, sat = saturator(ctx, 0.45);
      const body = new OscillatorNode(ctx, { type: 'sine', frequency: 160 }), bodyG = new GainNode(ctx, { gain: 0 });
      body.frequency.setValueAtTime(160, t); body.frequency.setTargetAtTime(52, t, 0.032); body.frequency.setTargetAtTime(46, t + 0.15, 0.2);
      bodyG.gain.setValueAtTime(0, t); bodyG.gain.linearRampToValueAtTime(1, t + 0.0015); bodyG.gain.setTargetAtTime(0.55, t + 0.002, 0.06); bodyG.gain.setTargetAtTime(0, t + 0.09, 0.13);
      const click = new AudioBufferSourceNode(ctx, { buffer: noiseBuffer(ctx.sampleRate, 0.03, 11) });
      const clickHp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 1800, Q: BUTTER }), clickG = new GainNode(ctx, { gain: 0 });
      clickG.gain.setValueAtTime(0.32, t); clickG.gain.setTargetAtTime(0, t, 0.004);
      body.connect(bodyG); bodyG.connect(sat.input);
      click.connect(clickHp); clickHp.connect(clickG); clickG.connect(sat.input);
      const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 7000, Q: BUTTER });
      sat.output.connect(lp); lp.connect(ctx.destination);
      body.start(t); click.start(t);
    },
  },
  { // knackiger Body + gefilterter Snare-Teppich, staubig abgerundet
    name: '02_Dusty_Snare', seconds: 0.5, build(ctx) {
      const t = 0.002, sat = saturator(ctx, 0.35);
      const tone = new OscillatorNode(ctx, { type: 'triangle', frequency: 230 }), toneG = new GainNode(ctx, { gain: 0 });
      tone.frequency.setValueAtTime(230, t); tone.frequency.setTargetAtTime(178, t, 0.02);
      toneG.gain.setValueAtTime(0, t); toneG.gain.linearRampToValueAtTime(0.85, t + 0.001); toneG.gain.setTargetAtTime(0, t + 0.002, 0.045);
      const ring = new OscillatorNode(ctx, { type: 'sine', frequency: 335 }), ringG = new GainNode(ctx, { gain: 0 });
      ringG.gain.setValueAtTime(0.35, t); ringG.gain.setTargetAtTime(0, t, 0.03);
      const nz = new AudioBufferSourceNode(ctx, { buffer: noiseBuffer(ctx.sampleRate, 0.5, 22) });
      const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 3800, Q: 0.7 }), hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 1200, Q: BUTTER });
      const nzG = new GainNode(ctx, { gain: 0 });
      nzG.gain.setValueAtTime(0, t); nzG.gain.linearRampToValueAtTime(0.95, t + 0.002); nzG.gain.setTargetAtTime(0.3, t + 0.003, 0.03); nzG.gain.setTargetAtTime(0, t + 0.05, 0.08);
      tone.connect(toneG); toneG.connect(sat.input); ring.connect(ringG); ringG.connect(sat.input);
      nz.connect(hp); hp.connect(bp); bp.connect(nzG); nzG.connect(sat.input);
      const dust = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 8500, Q: BUTTER }); // „dusty“: Höhen sanft abrunden
      sat.output.connect(dust); dust.connect(ctx.destination);
      tone.start(t); ring.start(t); nz.start(t);
    },
  },
  { // kurz & crispy: Rauschen + metallische Rechteck-Bank, steiler Hochpass
    name: '03_Closed_Hat', seconds: 0.16, build(ctx) { hat(ctx, 0.022, 33); },
  },
  { // länger & metallischer
    name: '04_Open_Hat', seconds: 0.75, build(ctx) { hat(ctx, 0.17, 44); },
  },
  { // warmer Neo-Soul-Akkord: D-Moll 9 über die Rhodes-Stimme des Smart-Keyboards
    name: '05_Rhodes_Min9', seconds: 2.9, build(ctx) {
      const t = 0.003, hold = 1.7, root = 50; // D3
      const sum = new GainNode(ctx, { gain: 1 });
      sum.connect(ctx.destination);
      CHORDS.min9.forEach((iv, k) => {
        const v = SYNTH.rhodes(ctx, midiToHz(root + iv), 0.72 - k * 0.04, t + k * 0.006); // minimal „gestrummt“
        v.out.connect(sum);
        const end = v.release(t + hold);
        v.stopAll(end + 0.05);
      });
    },
  },
  { // sauberer Sub-One-Shot (D2), kurzer Pitch-Kick für Definition, sanfter Clip für Obertöne
    name: '06_Warm_Sub', seconds: 1.5, build(ctx) {
      const t = 0.002, f = midiToHz(38), sat = saturator(ctx, 0.3);
      const osc = new OscillatorNode(ctx, { type: 'sine', frequency: f * 1.06 }), g = new GainNode(ctx, { gain: 0 });
      osc.frequency.setValueAtTime(f * 1.06, t); osc.frequency.setTargetAtTime(f, t, 0.018);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.95, t + 0.006); g.gain.setTargetAtTime(0.75, t + 0.01, 0.25); g.gain.setTargetAtTime(0, t + 0.9, 0.12);
      const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 420, Q: BUTTER });
      osc.connect(g); g.connect(sat.input); sat.output.connect(lp); lp.connect(ctx.destination);
      osc.start(t);
    },
  },
];

function hat(ctx: OfflineAudioContext, decay: number, seed: number): void {
  const t = 0.001, sum = new GainNode(ctx, { gain: 1 });
  // klassische Metall-Bank (inharmonische Rechteck-Partials)
  [205.3, 304.4, 369.6, 522.7, 540, 800].forEach(f => {
    const o = new OscillatorNode(ctx, { type: 'square', frequency: f * 1.7 }), g = new GainNode(ctx, { gain: 0.11 });
    o.connect(g); g.connect(sum); o.start(t);
  });
  const nz = new AudioBufferSourceNode(ctx, { buffer: noiseBuffer(ctx.sampleRate, decay * 6 + 0.05, seed) }), nzG = new GainNode(ctx, { gain: 0.55 });
  nz.connect(nzG); nzG.connect(sum); nz.start(t);
  const bp = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 10000, Q: 0.6 });
  const hp1 = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 7000, Q: BUTTER }), hp2 = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 7000, Q: BUTTER });
  const env = new GainNode(ctx, { gain: 0 });
  env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + 0.0008); env.gain.setTargetAtTime(0, t + 0.001, decay);
  sum.connect(bp); bp.connect(hp1); hp1.connect(hp2); hp2.connect(env); env.connect(ctx.destination);
}

/** Auf Ziel-Peak normalisieren, Stille hinten abschneiden, 3-ms-Fade am Ende → klickfreie One-Shots */
function finish(rendered: AudioBuffer, peakDb: number): AudioBuffer {
  const sr = rendered.sampleRate, ch: Float32Array[] = [];
  for (let c = 0; c < rendered.numberOfChannels; c++) ch.push(rendered.getChannelData(c));
  let pk = 0;
  for (const d of ch) for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
  const g = pk > 1e-6 ? dbToGain(peakDb) / pk : 1, thr = dbToGain(-62);
  let end = 0;
  for (const d of ch) for (let i = d.length - 1; i > end; i--) if (Math.abs(d[i] * g) > thr) { end = i; break; }
  const len = Math.min(rendered.length, end + Math.round(sr * 0.012)), fl = Math.min(Math.floor(len / 2), Math.round(sr * 0.003));
  const out = new AudioBuffer({ numberOfChannels: ch.length, length: Math.max(1, len), sampleRate: sr });
  ch.forEach((d, c) => {
    const o = d.slice(0, len);
    for (let i = 0; i < o.length; i++) o[i] *= g;
    for (let i = 0; i < fl; i++) o[len - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / fl);
    out.copyToChannel(o, c);
  });
  return out;
}

/** Rendert alle 6 Kit-Samples parallel als Mono-One-Shots (spart auf dem K.O. II die Hälfte Speicher) */
export async function renderStarterKit(sampleRate: number): Promise<KitSample[]> {
  return Promise.all(KIT.map(async def => {
    const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: Math.ceil(def.seconds * sampleRate), sampleRate });
    def.build(ctx);
    return { name: def.name, buffer: finish(await ctx.startRendering(), -1) };
  }));
}

export const STARTER_KIT_NAMES = KIT.map(k => k.name);
