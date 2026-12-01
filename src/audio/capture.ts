/* =====================================================================
   CAPTURE – verlustfreier Stereo-Abgriff eines AudioNodes
   (Live-Resampling des Masters, Mikrofon-Aufnahme).
   AudioWorklet `kolab-rec`, Fallback: ScriptProcessorNode.
   ===================================================================== */
import { workletsReady, loadWorklets } from './worklets/loader';

interface Chunk { L: Float32Array; R: Float32Array; frame: number; done?: boolean }

export class Capture {
  private node: AudioWorkletNode | ScriptProcessorNode | null = null;
  private L: Float32Array[] = [];
  private R: Float32Array[] = [];
  private frames = 0;
  /** Kontext-Frame des ersten aufgenommenen Samples (für sample-genaues Schneiden) */
  firstFrame = -1;
  private done: (() => void) | null = null;
  active = false;

  constructor(private ctx: AudioContext, private src: AudioNode, private sink: AudioNode) { }

  async start(): Promise<void> {
    if (this.active) return;
    this.L = []; this.R = []; this.frames = 0; this.firstFrame = -1;
    let node: AudioWorkletNode | ScriptProcessorNode | null = null;
    if (await loadWorklets(this.ctx) && workletsReady(this.ctx)) {
      try {
        const n = new AudioWorkletNode(this.ctx, 'kolab-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
        n.port.onmessage = (e: MessageEvent<Chunk>) => this.push(e.data);
        node = n;
      } catch (e) { console.info('[KO-LAB] Recorder-Worklet fehlgeschlagen → ScriptProcessor', e); node = null; }
    }
    if (!node) {
      const sp = this.ctx.createScriptProcessor(4096, 2, 1);
      sp.onaudioprocess = e => {
        if (!this.active) return;
        const ib = e.inputBuffer;
        this.push({
          L: new Float32Array(ib.getChannelData(0)),
          R: new Float32Array(ib.getChannelData(ib.numberOfChannels > 1 ? 1 : 0)),
          frame: Math.round(e.playbackTime * this.ctx.sampleRate),
        });
      };
      node = sp;
    }
    this.src.connect(node); node.connect(this.sink);
    this.node = node; this.active = true;
  }

  private push(d: Chunk): void {
    if (d.L && d.L.length) {
      if (this.firstFrame < 0 && d.frame >= 0) this.firstFrame = d.frame;
      this.L.push(d.L); this.R.push(d.R); this.frames += d.L.length;
    }
    if (d.done && this.done) { const f = this.done; this.done = null; f(); }
  }

  /** Aufnahme beenden → zusammenhängende L/R-Kanäle */
  async stop(): Promise<{ L: Float32Array; R: Float32Array; firstFrame: number }> {
    const node = this.node; this.node = null;
    if (node && 'port' in node) {
      await new Promise<void>(res => { this.done = res; node.port.postMessage('flush'); setTimeout(res, 500); });
      node.port.onmessage = null;
      node.port.postMessage('dispose');
    } else if (node) (node as ScriptProcessorNode).onaudioprocess = null;
    this.active = false;
    if (node) {
      try { this.src.disconnect(node); } catch { /* ok */ }
      try { node.disconnect(); } catch { /* ok */ }
    }
    const n = this.frames, L = new Float32Array(n), R = new Float32Array(n);
    let o = 0;
    for (let k = 0; k < this.L.length; k++) { L.set(this.L[k], o); R.set(this.R[k], o); o += this.L[k].length; }
    this.L = []; this.R = [];
    return { L, R, firstFrame: this.firstFrame };
  }

  get seconds(): number { return this.frames / this.ctx.sampleRate; }
}
