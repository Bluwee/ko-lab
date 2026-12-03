/* =====================================================================
   OFFLINE-RENDER (Export + Hintergrund-Analyse) – exakt derselbe DSP-Graph wie die Vorschau
   ===================================================================== */
import { bus } from '../state/bus';
import { KO, outChannels, tailSeconds } from '../state/settings';
import { STATE, type Sample } from '../state/store';
import { ENGINE } from './engine';
import { buildProcessingGraph } from './graph';
import { effectiveTrim, getPrepared, settingsHash } from './prepare';
import { decimate2 } from './procedural';
import { dbToGain, semisToRate } from './util';
import { loadWorklets, workletsEnabled } from './worklets/loader';

export interface RenderResult {
  channels: Float32Array[];
  sampleRate: number;
  peak: number;
  normGain: number;
  frames: number;
  ch: number;
  clip: boolean;
}

/** Offline-Render: Graph → Normalize → Tail-Trim → End-Fade → ggf. 2×-Dezimation */
export async function renderSample(smp: Sample): Promise<RenderResult> {
  const s = smp.settings, ws = s.workshop, R = ws.rate, ch = outChannels(s);
  const tr = effectiveTrim(smp);
  const rate = s.fx.pitch.on ? semisToRate(s.fx.pitch.semis) : 1;
  const playDur = Math.max(1, tr.e - tr.s) / smp.buffer.sampleRate / rate;
  const length = Math.max(1, Math.ceil((playDur + tailSeconds(s)) * R));
  const off = new OfflineAudioContext({ numberOfChannels: ch, length, sampleRate: R });
  const wk = await loadWorklets(off);
  const prepared = getPrepared(smp, wk);
  const g = buildProcessingGraph(off, prepared, s, { normGain: 1, worklets: wk });
  g.output.connect(off.destination);
  g.start(0, 0);
  const rendered = await off.startRendering();
  g.dispose();
  let data: Float32Array[] = [];
  for (let c = 0; c < ch; c++) data.push(rendered.getChannelData(c));
  if (smp.loop) { // Loop-Samples: Länge exakt halten, Ausklang (z. B. Hall aus dem Rack) an den Anfang falten
    const lf = Math.max(1, Math.min(length, Math.round(playDur * R)));
    data = data.map(d => { const o = d.slice(0, lf); for (let i = lf; i < d.length; i++) o[i % lf] += d[i]; return o; });
  }

  let peak = 0;
  for (const d of data) for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  const normGain = ws.normalize && peak > 1e-6 ? dbToGain(KO.NORM_TARGET_DB) / peak : 1;
  if (normGain !== 1) for (const d of data) for (let i = 0; i < d.length; i++) d[i] *= normGain;

  let end = data[0].length;
  if (ws.autoTrim && !smp.loop) {
    const thr = dbToGain(ws.thresholdDb), minEnd = Math.min(length, Math.ceil(playDur * R));
    let i = length - 1;
    scan: for (; i >= minEnd; i--) for (const d of data) if (Math.abs(d[i]) > thr) break scan;
    end = Math.min(length, Math.max(minEnd, i + 1 + Math.round(0.01 * R)));
  }
  data = data.map(d => d.subarray(0, end));
  if (ws.fades) {
    const fl = Math.min(Math.floor(end / 2), Math.round(R * KO.FADE_MS / 1000));
    for (const d of data) for (let i = 0; i < fl; i++) d[end - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / fl);
  }
  if (ws.speedHack) data = data.map(decimate2);
  const outPeak = peak * normGain;
  return { channels: data, sampleRate: R, peak: outPeak, normGain, frames: data[0].length, ch, clip: outPeak > 1.0001 };
}

const RENDER_CACHE: { id: number | null; hash: string | null; r: RenderResult | null } = { id: null, hash: null, r: null };

export const hashOf = (smp: Sample): string => settingsHash(smp, workletsEnabled());

function storeAnalysis(smp: Sample, hash: string, r: RenderResult): void {
  smp.analysis = { hash, normGain: r.normGain, peak: r.peak, frames: r.frames, ch: r.ch, bytes: r.frames * r.ch * 2 + 44, clip: r.clip, sec: r.frames / r.sampleRate };
  RENDER_CACHE.id = smp.id; RENDER_CACHE.hash = hash; RENDER_CACHE.r = r;
}

export async function getRender(smp: Sample): Promise<RenderResult> {
  const h = hashOf(smp);
  if (RENDER_CACHE.id === smp.id && RENDER_CACHE.hash === h && RENDER_CACHE.r) return RENDER_CACHE.r;
  const r = await renderSample(smp);
  storeAnalysis(smp, hashOf(smp), r);
  return r;
}

export function dropRenderCache(id: number): void { if (RENDER_CACHE.id === id) RENDER_CACHE.r = null; }

/** Hintergrund-Analyse (Offline-Render) → exakter Normalize-Gain für die Vorschau + exakte Speichergröße */
export const ANALYSIS = {
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  run(smp: Sample, delayMs = 280): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.exec(smp); }, delayMs);
  },
  async exec(smp: Sample): Promise<void> {
    if (!STATE.samples.includes(smp)) return;
    const h = hashOf(smp);
    if (smp.analysis && smp.analysis.hash === h) return;
    const tok = smp._anTok = (smp._anTok || 0) + 1;
    try {
      const r = await renderSample(smp);
      if (tok !== smp._anTok || !STATE.samples.includes(smp)) return;
      storeAnalysis(smp, hashOf(smp), r);
      ENGINE.updateNorm();
      bus.dirty = true;
    } catch (e) { console.warn('Analyse fehlgeschlagen', e); }
  },
};
