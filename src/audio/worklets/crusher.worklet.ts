/* =====================================================================
   AUDIOWORKLET · kolab-crusher
   Authentischer MPC/SP-Bitcrusher: Sample-Rate-Reduktion (Zero-Order-Hold ohne
   Anti-Aliasing-Filter → echtes Aliasing wie bei 12-Bit-Samplern) + Bit-Quantisierung.
   Läuft identisch im Live-AudioContext und im OfflineAudioContext (Export).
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

class KolabCrusher extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: 16, minValue: 1, maxValue: 16, automationRate: 'k-rate' },
      { name: 'rate', defaultValue: 48000, minValue: 500, maxValue: 192000, automationRate: 'k-rate' },
    ];
  }

  private phase: number[] = [1, 1, 1, 1];
  private hold: number[] = [0, 0, 0, 0];
  private alive = true;

  constructor() {
    super();
    // Graph.dispose() schickt 'dispose' → process() gibt false zurück, Knoten wird freigegeben
    this.port.onmessage = (e: MessageEvent) => { if (e.data === 'dispose') this.alive = false; };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Params): boolean {
    if (!this.alive) return false;
    const inp = inputs[0], out = outputs[0];
    if (!out || !out.length) return true;
    if (!inp || !inp.length) { for (const ch of out) ch.fill(0); return true; }

    const bits = params.bits[0], rate = params.rate[0];
    const doBits = bits < 16, L = Math.pow(2, bits - 1);
    const doRate = rate < 47000 && rate < sampleRate * 0.98, step = rate / sampleRate;

    for (let c = 0; c < out.length; c++) {
      const x = inp[Math.min(c, inp.length - 1)], y = out[c];
      let ph = this.phase[c] ?? 1, h = this.hold[c] ?? 0;
      for (let i = 0; i < y.length; i++) {
        let v = x[i];
        if (doRate) { ph += step; if (ph >= 1) { ph -= 1; h = v; } v = h; }
        if (doBits) { const u = v < -2 ? -2 : v > 2 ? 2 : v; v = Math.round(u * L) / L; }
        y[i] = v;
      }
      this.phase[c] = ph; this.hold[c] = h;
    }
    return true;
  }
}

registerProcessor('kolab-crusher', KolabCrusher);
