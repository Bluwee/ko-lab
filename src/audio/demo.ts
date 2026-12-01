/* =====================================================================
   DEMO-LOOP (prozedural): 90-BPM-BoomBap mit Rhodes-Akkorden, Stille vorn/hinten für Auto-Trim
   ===================================================================== */
import { mulberry32 } from './util';

export function makeDemoBuffer(sr: number): AudioBuffer {
  const spb = 60 / 90, step = spb / 4, pad0 = 0.35, pad1 = 0.55, loopLen = 8 * spb;
  const len = Math.ceil((pad0 + loopLen + pad1) * sr), L = new Float32Array(len), R = new Float32Array(len), rng = mulberry32(90);
  const add = (t0: number, dur: number, fn: (t: number) => number, pl = 1, pr = 1) => {
    const i0 = Math.floor((pad0 + t0) * sr), n = Math.floor(dur * sr);
    for (let i = 0; i < n && i0 + i < len; i++) { const v = fn(i / sr); L[i0 + i] += v * pl; R[i0 + i] += v * pr; }
  };
  const kick = (t: number) => Math.sin(2 * Math.PI * (48 * t + (90 / 28) * (1 - Math.exp(-t * 28)))) * Math.exp(-t * 6.5) * 0.95;
  const snare = (t: number) => (rng() * 2 - 1) * Math.exp(-t * 16) * 0.5 + Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 22) * 0.45;
  let hp = 0;
  const hat = (t: number) => { const n = rng() * 2 - 1, v = n - hp; hp = n; return v * Math.exp(-t * 70) * 0.16; };
  const keys = (fs: number[]) => (t: number) => {
    let v = 0;
    for (const f of fs) v += Math.sin(2 * Math.PI * f * t + 0.7 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 3));
    return v / fs.length * 0.4 * Math.exp(-t * 1.3) * (1 - Math.exp(-t * 300));
  };
  const chords = [[174.6, 207.65, 311.1, 392.0], [116.5, 277.2, 349.2, 415.3]];
  for (let bar = 0; bar < 2; bar++) {
    const b0 = bar * 16 * step;
    (bar ? [0, 3, 10] : [0, 7, 10]).forEach(s => add(b0 + s * step, 0.6, kick));
    [4, 12].forEach(s => add(b0 + s * step, 0.35, snare));
    for (let s = 0; s < 16; s += 2) { const sw = (s / 2) % 2 ? step * 0.18 : 0; add(b0 + s * step + sw, 0.12, hat, 0.75, 1); }
    add(b0, step * 9.5, keys(chords[bar]), 1, 0.85);
    add(b0 + 10 * step, step * 5.5, keys(chords[bar].map(f => f * 1.0)), 0.85, 1);
  }
  let pk = 0;
  for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.85 / (pk || 1);
  for (let i = 0; i < len; i++) { L[i] *= g; R[i] *= g; }
  const buf = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: sr });
  buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
  return buf;
}
