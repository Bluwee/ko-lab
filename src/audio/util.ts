/* =====================================================================
   DSP-HILFEN (prozedural, deterministisch)
   ===================================================================== */

export function mulberry32(a: number): () => number {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (g: number): number => 20 * Math.log10(Math.max(g, 1e-9));
export const semisToRate = (s: number): number => Math.pow(2, s / 12);
export const midiToHz = (m: number, a4 = 440): number => a4 * Math.pow(2, (m - 69) / 12);
export const hzToMidi = (f: number, a4 = 440): number => 69 + 12 * Math.log2(f / a4);

/** Parameter auf aktuellen Wert einfrieren (für saubere Release-Hüllkurven) */
export function holdParam(p: AudioParam, t: number): void {
  if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
  else { const v = p.value; p.cancelScheduledValues(t); p.setValueAtTime(v, t); }
}

/** Shaper-Kurven arbeiten mit Vorverstärkung 0.5 → Kurve deckt Eingangspegel ±2.0 ab (kein hartes Clipping bei Overs) */
export function shaperCurve(fn: (v: number) => number, n = 4096): Float32Array {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = fn(((i / (n - 1)) * 2 - 1) * 2);
  return c;
}

export const CURVES = {
  drive: (d: number) => { const k = 0.05 + d * 14, t = Math.tanh(k); return shaperCurve(v => Math.tanh(k * v) / t); },
  bits: (b: number) => { const L = Math.pow(2, b - 1); return shaperCurve(v => Math.round(v * L) / L, 65536); },
  warm: (w: number) => {
    const k = 0.05 + w * 1.6, b = 0.18 * w, tb = Math.tanh(k * b), sl = k * (1 - tb * tb);
    return shaperCurve(v => (Math.tanh(k * (v + b)) - tb) / sl);
  },
  soft: (c: number) => { const k = 0.05 + c * 3.5, t = Math.tanh(k); return shaperCurve(v => Math.tanh(k * v) / t); },
};

export const crunchMakeup = (d: number): number => 1 / (1 + d * 0.9);
export const crackleGain = (c: number): number => Math.pow(c, 1.6) * 0.8;
export const chorusMod = (d: number): number => 0.0004 + d * 0.0032;
export const chorusWet = (d: number): number => 0.35 + d * 0.5;

export function punchParams(p: number) {
  const threshold = -6 - p * 32, ratio = 2.5 + p * 9.5;
  return { threshold, ratio, knee: 8 - p * 6, attack: 0.012 - p * 0.008, release: 0.22 - p * 0.14, makeup: dbToGain(-threshold * (1 - 1 / ratio) * 0.55) };
}

/** Median eines (kleinen) Zahlenfelds */
export function median(a: ArrayLike<number>): number {
  const s = Array.from(a).sort((x, y) => x - y);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
