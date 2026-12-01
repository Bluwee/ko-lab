/* =====================================================================
   AUDIOWORKLET · kolab-tape
   Tape-Sättigung (asymmetrische tanh-Kennlinie mit ADAA-Antialiasing 1. Ordnung)
   + Vinyl-Crackle-Generator (Poisson-Pops, Rauschen, Rumpeln, 220-Hz-Hochpass).
   Deterministisch (Seed) → Vorschau und Offline-Export klingen identisch.
   Eigenständige Datei ohne Imports (wird von Vite als Worklet-Modul gebündelt).
   ===================================================================== */
export {};

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(name: string, ctor: unknown): void;
declare const sampleRate: number;

type Params = Record<string, Float32Array>;

function mulberry32(a: number): () => number {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** numerisch stabiles log(cosh(z)) */
const logcosh = (z: number): number => { const a = Math.abs(z); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };

interface Pop { k: number; n: number; amp: number; pol: number; bal: number; left: boolean }

class KolabTape extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'warmth', defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'crackle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  private rng: () => number;
  private x1: number[] = [0, 0];
  private nextPop = 0;
  private pop: Pop | null = null;
  private bl = 0;
  private br = 0;
  /* 220-Hz-Hochpass (RBJ, Butterworth) für das Crackle-Signal, Zustand pro Kanal */
  private hp: { b0: number; b1: number; b2: number; a1: number; a2: number };
  private hz: number[][] = [[0, 0, 0, 0], [0, 0, 0, 0]];
  private alive = true;

  constructor(options?: { processorOptions?: { seed?: number } }) {
    super(options);
    // Graph.dispose() schickt 'dispose' → process() gibt false zurück, Knoten wird freigegeben
    this.port.onmessage = (e: MessageEvent) => { if (e.data === 'dispose') this.alive = false; };
    this.rng = mulberry32(options?.processorOptions?.seed ?? 33);
    this.nextPop = this.interval();
    const w0 = 2 * Math.PI * 220 / sampleRate, cs = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2), a0 = 1 + al;
    this.hp = { b0: (1 + cs) / 2 / a0, b1: -(1 + cs) / a0, b2: (1 + cs) / 2 / a0, a1: -2 * cs / a0, a2: (1 - al) / a0 };
  }

  private interval(): number { return Math.max(1, Math.floor(-Math.log(1 - this.rng()) * sampleRate / 9)); }

  /** Ein Crackle-Frame (L/R) erzeugen – gleiche Statistik wie der Fallback-Puffer */
  private crackleFrame(out: [number, number]): void {
    const r = this.rng;
    let l = 0, rr = 0;
    if (--this.nextPop <= 0) {
      this.nextPop = this.interval();
      const amp = Math.pow(r(), 2.2) * (r() < 0.07 ? 1 : 0.35), pol = r() < 0.5 ? -1 : 1;
      const n = 2 + Math.floor(r() * Math.max(2, sampleRate * 0.0008)), bal = 0.55 + r() * 0.45, left = r() < 0.5;
      this.pop = { k: 0, n, amp, pol, bal, left };
    }
    const p = this.pop;
    if (p) {
      const v = p.pol * p.amp * Math.exp(-p.k / (p.n * 0.35)) * (p.k % 2 ? -0.6 : 1);
      l += v * (p.left ? 1 : p.bal); rr += v * (p.left ? p.bal : 1);
      if (++p.k >= p.n) this.pop = null;
    }
    this.bl = 0.985 * this.bl + 0.015 * (r() * 2 - 1); this.br = 0.985 * this.br + 0.015 * (r() * 2 - 1);
    l += (r() * 2 - 1) * 0.004 + this.bl * 0.03; rr += (r() * 2 - 1) * 0.004 + this.br * 0.03;
    out[0] = l; out[1] = rr;
  }

  private hpf(c: number, x: number): number {
    const z = this.hz[c], h = this.hp;
    const y = h.b0 * x + h.b1 * z[0] + h.b2 * z[1] - h.a1 * z[2] - h.a2 * z[3];
    z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
    return y;
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Params): boolean {
    if (!this.alive) return false;
    const inp = inputs[0], out = outputs[0];
    if (!out || !out.length) return true;
    const w = params.warmth[0], cr = params.crackle[0];
    // Kennlinie f(x) = (tanh(k(x+b)) − tanh(kb)) / Steigung0  (DC-frei, Einheitssteigung im Nullpunkt)
    const k = 0.05 + w * 1.6, b = 0.18 * w, tb = Math.tanh(k * b), sl = k * (1 - tb * tb);
    const f = (x: number) => (Math.tanh(k * (x + b)) - tb) / sl;
    const F = (x: number) => (logcosh(k * (x + b)) / k - tb * x) / sl; // Stammfunktion für ADAA
    const crG = Math.pow(cr, 1.6) * 0.8;
    const n = out[0].length, frame: [number, number] = [0, 0];

    for (let i = 0; i < n; i++) {
      if (crG > 0) this.crackleFrame(frame); else { frame[0] = 0; frame[1] = 0; }
      for (let c = 0; c < out.length; c++) {
        const src = inp && inp.length ? inp[Math.min(c, inp.length - 1)] : null;
        let x = src ? src[i] : 0;
        x = x < -2 ? -2 : x > 2 ? 2 : x;
        const x0 = this.x1[c] ?? 0, dx = x - x0;
        const y = Math.abs(dx) < 1e-5 ? f((x + x0) * 0.5) : (F(x) - F(x0)) / dx;
        this.x1[c] = x;
        out[c][i] = y + (crG > 0 ? this.hpf(c & 1, frame[c & 1]) * crG : 0);
      }
    }
    return true;
  }
}

registerProcessor('kolab-tape', KolabTape);
