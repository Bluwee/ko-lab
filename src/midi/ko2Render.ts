/* =====================================================================
   UPLOAD-RENDER + CACHE (Runde 10.4, Store `renders`)
   Rendert exakt wie der WAV-Export (renderSample), nur mit der Upload-Rate → PCM 16 Bit (toPcm16, TPDF-Dither).
   Schlüssel = SHA-256 aus Quelle (Kanaldaten) + settingsHash + Upload-Rate (+ Loop) → gleiches Sample, gleiche
   Einstellungen = kein zweites Rendern. LRU, max. 300 MB; Index (Schlüssel, Bytes, zuletzt benutzt) in kv/renderIndex.
   ===================================================================== */
import { hashOf, renderSample } from '../audio/render';
import { DB } from '../state/db';
import type { Sample } from '../state/store';
import { ko2Name, toPcm16 } from './ko2Sysex';

const MAX_BYTES = 300 * 1048576;
interface RenderRec { pcm: ArrayBuffer; ch: 1 | 2; rate: number }
type Index = Record<string, { bytes: number; at: number }>;

function hex(buf: ArrayBuffer): string { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }

/** SHA-256 (Fallback ohne sicheren Kontext: FNV-1a 2 × 32 Bit) */
async function digest(parts: Array<ArrayBufferView | string>): Promise<string> {
  const enc = new TextEncoder();
  const views = parts.map(p => typeof p === 'string' ? enc.encode(p) : new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
  if (globalThis.crypto?.subtle) {
    const total = views.reduce((a, v) => a + v.length, 0), all = new Uint8Array(total);
    let o = 0; for (const v of views) { all.set(v, o); o += v.length; }
    return hex(await crypto.subtle.digest('SHA-256', all));
  }
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (const v of views) for (let i = 0; i < v.length; i++) { h1 = Math.imul(h1 ^ v[i], 0x01000193); h2 = Math.imul(h2 ^ v[i], 0x01000193) ^ (h2 >>> 13); }
  return 'fnv' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/** Inhalt der Quelle (unabhängig von Name/Einstellungen) – wird am Sample zwischengespeichert und persistiert */
export async function srcHash(smp: Sample): Promise<string> {
  if (smp._srcHash) return smp._srcHash;
  const b = smp.buffer, parts: Array<ArrayBufferView | string> = [`${b.sampleRate}|${b.numberOfChannels}|${b.length}|`];
  for (let c = 0; c < b.numberOfChannels; c++) parts.push(b.getChannelData(c));
  smp._srcHash = await digest(parts);
  return smp._srcHash;
}

/** Render-Schlüssel: Quelle + Einstellungen + Upload-Rate */
export async function renderKey(smp: Sample, rate: number): Promise<string> {
  return digest([await srcHash(smp), '|', hashOf(smp), '|', String(rate), '|', smp.loop ? 'L' : '']);
}
/** Geräte-Schlüssel: Render-Schlüssel + Name (ein umbenanntes Sample wird neu geschrieben) */
export const slotHash = (key: string, smp: Sample): string => key + '|' + ko2Name(smp.name);

export interface Ko2Render { pcm: Uint8Array; ch: 1 | 2; rate: number; key: string; cached: boolean }

let index: Index | null = null;
async function idx(): Promise<Index> {
  if (!index) { try { index = (await DB.get<Index>('kv', 'renderIndex')) || {}; } catch { index = {}; } }
  return index;
}

export async function renderForKo2(smp: Sample, rate: number): Promise<Ko2Render> {
  const key = await renderKey(smp, rate);
  const ix = await idx();
  if (ix[key]) {
    try {
      const r = await DB.get<RenderRec>('renders', key);
      if (r) { ix[key].at = Date.now(); void DB.put('kv', 'renderIndex', ix).catch(() => { /* ok */ }); return { pcm: new Uint8Array(r.pcm), ch: r.ch, rate: r.rate, key, cached: true }; }
    } catch { /* neu rendern */ }
    delete ix[key];
  }
  const target: Sample = smp.settings.workshop.rate === rate ? smp
    : { ...smp, settings: { ...smp.settings, workshop: { ...smp.settings.workshop, rate } }, analysis: null };
  const r = await renderSample(target);
  const pcm = toPcm16(r.channels), ch: 1 | 2 = r.ch === 2 ? 2 : 1;
  try {
    await DB.put('renders', key, { pcm: pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength), ch, rate: r.sampleRate } satisfies RenderRec);
    ix[key] = { bytes: pcm.length, at: Date.now() };
    // LRU: älteste Renders löschen, bis wieder unter 300 MB
    let total = Object.values(ix).reduce((a, x) => a + x.bytes, 0);
    const old = Object.entries(ix).sort((a, b) => a[1].at - b[1].at);
    const drop: string[] = [];
    while (total > MAX_BYTES && old.length) { const [k, v] = old.shift()!; if (k === key) continue; drop.push(k); total -= v.bytes; delete ix[k]; }
    if (drop.length) await DB.batch('renders', drop.map(k => ({ key: k, del: true })));
    await DB.put('kv', 'renderIndex', ix);
  } catch { /* Cache ist optional */ }
  return { pcm, ch, rate: r.sampleRate, key, cached: false };
}

/** Gemessener Durchsatz (Bytes/s) für die Dauer-Schätzung – `kolab.ko2bps` (kolab.ko2rate ist die Upload-Samplerate) */
export const THROUGHPUT = {
  bps(): number { try { const v = Number(localStorage.getItem('kolab.ko2bps')); return v > 500 ? v : 12000; } catch { return 12000; } },
  measure(bytes: number, ms: number): void {
    if (bytes < 4096 || ms < 50) return;
    const v = bytes / (ms / 1000), old = this.bps();
    try { localStorage.setItem('kolab.ko2bps', String(Math.round(old * 0.5 + v * 0.5))); } catch { /* ok */ }
  },
};
