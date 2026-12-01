/* =====================================================================
   YIN-PITCH-DETEKTOR (de Cheveigné & Kawahara, 2002)
   Monophon, ca. 70–1100 Hz: Differenzfunktion → kumulative mittlere Normierung (CMNDF)
   → absolute Schwelle → parabolische Interpolation.
   ===================================================================== */

export interface PitchResult {
  /** Grundfrequenz in Hz (0 = stimmlos / zu leise) */
  freq: number;
  /** 0…1 – wie periodisch das Signal ist (1 − CMNDF-Minimum) */
  clarity: number;
  /** RMS des Analysefensters */
  rms: number;
}

export interface YinOptions {
  minHz?: number;
  maxHz?: number;
  threshold?: number;
  /** Unterhalb dieses RMS gilt das Fenster als Stille */
  rmsGate?: number;
}

export class Yin {
  readonly minHz: number;
  readonly maxHz: number;
  readonly tauMin: number;
  readonly tauMax: number;
  /** benötigte Fensterlänge in Samples */
  readonly size: number;
  private d: Float32Array;
  private threshold: number;
  private rmsGate: number;

  constructor(readonly sampleRate: number, o: YinOptions = {}) {
    this.minHz = o.minHz ?? 70;
    this.maxHz = o.maxHz ?? 1100;
    this.threshold = o.threshold ?? 0.12;
    this.rmsGate = o.rmsGate ?? 0.006;
    this.tauMin = Math.max(2, Math.floor(sampleRate / this.maxHz));
    this.tauMax = Math.ceil(sampleRate / this.minHz);
    // Integrationsfenster W ≥ tauMax → gute Auflösung bis 70 Hz
    const W = Math.max(this.tauMax, Math.round(sampleRate * 0.02));
    this.size = W + this.tauMax + 2;
    this.d = new Float32Array(this.tauMax + 2);
  }

  /** Analysiert `buf[offset … offset+size)` */
  detect(buf: Float32Array, offset = 0): PitchResult {
    const tMax = this.tauMax, W = this.size - tMax - 2, d = this.d;
    let ss = 0;
    for (let i = 0; i < W + tMax && offset + i < buf.length; i++) { const v = buf[offset + i]; ss += v * v; }
    const rms = Math.sqrt(ss / (W + tMax));
    if (rms < this.rmsGate || offset + this.size > buf.length) return { freq: 0, clarity: 0, rms };

    // 1+2) Differenzfunktion
    d[0] = 0;
    for (let tau = 1; tau <= tMax; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const x = buf[offset + i] - buf[offset + i + tau]; s += x * x; }
      d[tau] = s;
    }
    // 3) kumulative mittlere Normierung
    let run = 0;
    d[0] = 1;
    for (let tau = 1; tau <= tMax; tau++) { run += d[tau]; d[tau] = run > 0 ? d[tau] * tau / run : 1; }

    // 4) absolute Schwelle: erstes lokales Minimum unter threshold
    let tau = -1;
    for (let t = this.tauMin; t < tMax; t++) {
      if (d[t] < this.threshold) {
        while (t + 1 < tMax && d[t + 1] < d[t]) t++;
        tau = t; break;
      }
    }
    if (tau < 0) {
      // kein Wert unter Schwelle → globales Minimum, nur bei guter Periodizität akzeptieren
      let best = this.tauMin;
      for (let t = this.tauMin; t < tMax; t++) if (d[t] < d[best]) best = t;
      if (d[best] > 0.3) return { freq: 0, clarity: 1 - d[best], rms };
      tau = best;
    }
    // 5) parabolische Interpolation
    const x0 = tau > 1 ? d[tau - 1] : d[tau], x2 = tau + 1 <= tMax ? d[tau + 1] : d[tau], x1 = d[tau];
    const den = x0 + x2 - 2 * x1;
    const shift = Math.abs(den) > 1e-12 ? (x0 - x2) / (2 * den) : 0;
    const t = tau + Math.max(-1, Math.min(1, shift));
    const freq = this.sampleRate / t;
    if (freq < this.minHz * 0.97 || freq > this.maxHz * 1.03) return { freq: 0, clarity: 1 - x1, rms };
    return { freq, clarity: Math.max(0, Math.min(1, 1 - x1)), rms };
  }
}
