/* =====================================================================
   AUDIOWORKLET · kolab-rec
   Verlustfreier Stereo-Abgriff (Live-Resampling & Mikrofon-Aufnahme).
   Sendet Blöcke à 8192 Frames inkl. Start-Frame (für sample-genaues Count-In-Schneiden).
   ===================================================================== */
export {};

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}
declare function registerProcessor(name: string, ctor: unknown): void;
declare const currentFrame: number;

const BLOCK = 8192;

class KolabRec extends AudioWorkletProcessor {
  private n = 0;
  private start = -1;
  private L = new Float32Array(BLOCK);
  private R = new Float32Array(BLOCK);
  private alive = true;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      if (e.data === 'flush') this.send(true);
      else if (e.data === 'dispose') this.alive = false;
    };
  }

  private send(done: boolean): void {
    const L = this.L.slice(0, this.n), R = this.R.slice(0, this.n);
    this.port.postMessage({ L, R, frame: this.start, done }, [L.buffer, R.buffer]);
    this.n = 0; this.start = -1;
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.alive) return false;
    const i = inputs[0];
    const L = i && i[0], R = i && (i[1] || i[0]);
    const len = L ? L.length : 128;
    for (let k = 0; k < len; k++) {
      if (this.start < 0) this.start = currentFrame + k;
      this.L[this.n] = L ? L[k] : 0;
      this.R[this.n] = R ? R[k] : 0;
      if (++this.n === BLOCK) this.send(false);
    }
    return true;
  }
}

registerProcessor('kolab-rec', KolabRec);
