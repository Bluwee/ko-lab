/* =====================================================================
   PROZEDURALE AUDIO-QUELLEN: Vintage-Hall-IR + Vinyl-Crackle (Fallback ohne Worklet)
   ===================================================================== */
import { mulberry32 } from './util';

/** Prozedurale Vintage-Impulsantwort (Plate/Room-Hybrid mit zunehmender Höhendämpfung) */
const IR_CACHE = new Map<string, AudioBuffer>();
export function getIR(sr: number, size: number): AudioBuffer {
  size = Math.round(size * 20) / 20;
  const key = sr + '|' + size;
  const hit = IR_CACHE.get(key);
  if (hit) return hit;
  const pre = Math.floor(sr * 0.012), len = Math.max(32, Math.floor(sr * size));
  const buf = new AudioBuffer({ numberOfChannels: 2, length: pre + len, sampleRate: sr });
  const taps = [0.0071, 0.0113, 0.0167, 0.0219, 0.0293, 0.0371, 0.0457];
  for (let ch = 0; ch < 2; ch++) {
    const rng = mulberry32(1337 + ch * 7919), d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr, env = Math.exp(-6.9 * t / size);
      const a = 0.08 + 0.55 * Math.exp(-t * 2.4 / size);
      lp += a * ((rng() * 2 - 1) - lp);
      const fadeIn = i < sr * 0.004 ? i / (sr * 0.004) : 1;
      d[pre + i] = lp * env * fadeIn * 1.6;
    }
    taps.forEach((tt, j) => {
      const idx = pre + Math.round(tt * sr * (ch ? 1.09 : 1));
      if (idx < d.length) d[idx] += (rng() < 0.5 ? -1 : 1) * 0.5 * Math.pow(0.82, j);
    });
  }
  IR_CACHE.set(key, buf);
  return buf;
}

/** Prozedurales Vinyl-Knacken (Pops + Rauschen + Rumpeln) – Puffer-Variante für den Fallback-Pfad */
const CRACKLE_CACHE = new Map<number, AudioBuffer>();
export function getCrackle(sr: number): AudioBuffer {
  const hit = CRACKLE_CACHE.get(sr);
  if (hit) return hit;
  const len = Math.floor(sr * 7.3), buf = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: sr });
  const L = buf.getChannelData(0), R = buf.getChannelData(1), rng = mulberry32(33);
  let i = 0;
  for (;;) {
    i += Math.floor(-Math.log(1 - rng()) * sr / 9);
    if (i >= len) break;
    const amp = Math.pow(rng(), 2.2) * (rng() < 0.07 ? 1 : 0.35), pol = rng() < 0.5 ? -1 : 1;
    const n = 2 + Math.floor(rng() * Math.max(2, sr * 0.0008)), bal = 0.55 + rng() * 0.45, left = rng() < 0.5;
    for (let k = 0; k < n && i + k < len; k++) {
      const v = pol * amp * Math.exp(-k / (n * 0.35)) * (k % 2 ? -0.6 : 1);
      L[i + k] += v * (left ? 1 : bal); R[i + k] += v * (left ? bal : 1);
    }
  }
  let bl = 0, br = 0;
  for (let j = 0; j < len; j++) {
    bl = 0.985 * bl + 0.015 * (rng() * 2 - 1); br = 0.985 * br + 0.015 * (rng() * 2 - 1);
    L[j] += (rng() * 2 - 1) * 0.004 + bl * 0.03; R[j] += (rng() * 2 - 1) * 0.004 + br * 0.03;
  }
  CRACKLE_CACHE.set(sr, buf);
  return buf;
}

/* --- Halbband-FIR + Dezimation (2×-Speed-Hack, sauber bandbegrenzt) --- */
const HB = (() => {
  const N = 63, M = 31, h = new Float32Array(N);
  let sum = 0;
  for (let k = 0; k < N; k++) {
    const x = k - M, fc = 0.45;
    const sinc = x === 0 ? fc : Math.sin(Math.PI * fc * x) / (Math.PI * x);
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * k / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * k / (N - 1));
    h[k] = sinc * w; sum += h[k];
  }
  for (let k = 0; k < N; k++) h[k] /= sum;
  return { h, N, M };
})();

export function decimate2(x: Float32Array): Float32Array {
  const { h, N, M } = HB, n = x.length, out = new Float32Array(Math.max(1, Math.floor(n / 2)));
  for (let m = 0; m < out.length; m++) {
    const c = 2 * m;
    let acc = 0;
    for (let k = 0; k < N; k++) { const idx = c + k - M; if (idx >= 0 && idx < n) acc += h[k] * x[idx]; }
    out[m] = acc;
  }
  return out;
}
