/* =====================================================================
   QUELLPUFFER-VORBEREITUNG: Auto-Trim, Zero-Crossing, Rate-Crunch (Fallback), Fades
   Identisch für Vorschau, Live-Spiel & Export (kontextunabhängige AudioBuffer).
   ===================================================================== */
import { KO, type Settings } from '../state/settings';
import type { Range, RegionBuffer, Sample } from '../state/store';
import { dbToGain } from './util';

/** Auto-Trim: Stille vorn/hinten anhand Threshold (dBFS) */
export function autoTrimRange(smp: Sample, thrDb: number): Range {
  if (smp._at && smp._at.thr === thrDb) return smp._at.r;
  const b = smp.buffer, n = b.length, thr = dbToGain(thrDb), chs: Float32Array[] = [];
  for (let c = 0; c < b.numberOfChannels; c++) chs.push(b.getChannelData(c));
  let s = -1, e = -1;
  outer1: for (let i = 0; i < n; i++) for (const d of chs) if (Math.abs(d[i]) > thr) { s = i; break outer1; }
  outer2: for (let i = n - 1; i >= 0; i--) for (const d of chs) if (Math.abs(d[i]) > thr) { e = i; break outer2; }
  const r: Range = s < 0
    ? { s: 0, e: n, silent: true }
    : { s: Math.max(0, s - Math.floor(b.sampleRate * 0.001)), e: Math.min(n, e + 1 + Math.floor(b.sampleRate * 0.005)) };
  smp._at = { thr: thrDb, r };
  return r;
}

export function effectiveTrim(smp: Sample): Range {
  const w = smp.settings.workshop;
  if (w.autoTrim) return autoTrimRange(smp, w.thresholdDb);
  if (smp.manualTrim) return smp.manualTrim;
  return { s: 0, e: smp.buffer.length };
}

/**
 * Rate-Crunch im Quellpuffer (Sample & Hold) – nur im Fallback-Pfad.
 * Mit AudioWorklet übernimmt der `kolab-crusher`-Prozessor die Sample-Rate-Reduktion live im Graph.
 */
export function crunchRateFor(settings: Settings, sr: number, worklet: boolean): number {
  if (worklet) return 0;
  const c = settings.fx.crunch;
  return c.on && c.rate < 47000 && c.rate < sr * 0.98 ? c.rate : 0;
}

export function prepKey(smp: Sample, worklet: boolean): string {
  const t = effectiveTrim(smp);
  return `${t.s}|${t.e}|${smp.settings.workshop.fades ? 1 : 0}|${crunchRateFor(smp.settings, smp.buffer.sampleRate, worklet)}|${worklet ? 'w' : 'n'}`;
}
export const settingsHash = (smp: Sample, worklet: boolean): string => prepKey(smp, worklet) + '#' + JSON.stringify(smp.settings);

/** Vorbereiteter Quellpuffer: Trim → (Rate-Crunch) → Anti-Click-Fades */
export function buildPrepared(src: AudioBuffer, s: number, e: number, fades: boolean, srate: number): AudioBuffer {
  const sr = src.sampleRate, len = Math.max(1, e - s);
  const out = new AudioBuffer({ numberOfChannels: src.numberOfChannels, length: len, sampleRate: sr });
  const fl = fades ? Math.min(Math.floor(len / 2), Math.round(sr * KO.FADE_MS / 1000)) : 0;
  for (let c = 0; c < src.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    d.set(src.getChannelData(c).subarray(s, s + len));
    if (srate) {
      const step = sr / srate;
      let next = 0, hold = 0;
      for (let i = 0; i < len; i++) { if (i >= next) { hold = d[i]; next += step; } d[i] = hold; }
    }
    for (let i = 0; i < fl; i++) { const g = 0.5 - 0.5 * Math.cos(Math.PI * i / fl); d[i] *= g; d[len - 1 - i] *= g; }
  }
  return out;
}

export function getPrepared(smp: Sample, worklet: boolean): AudioBuffer {
  const key = prepKey(smp, worklet);
  if (smp._prep && smp._prep.key === key) return smp._prep.buf;
  const tr = effectiveTrim(smp);
  const out = buildPrepared(smp.buffer, tr.s, tr.e, smp.settings.workshop.fades, crunchRateFor(smp.settings, smp.buffer.sampleRate, worklet));
  smp._prep = { key, buf: out };
  return out;
}

/** Region-Puffer für Live-Spiel (Pads, Slices, Keys): Trim/Fades des Samples + Rate-Crunch des aktuellen FX-Racks (nur Fallback) */
export function getRegionBuffer(smp: Sample, s: number, e: number, rack: Settings, worklet: boolean): RegionBuffer {
  const srate = crunchRateFor(rack, smp.buffer.sampleRate, worklet), fades = smp.settings.workshop.fades;
  const key = `${s}|${e}|${fades ? 1 : 0}|${srate}`;
  smp._rc = smp._rc || new Map();
  const hit = smp._rc.get(key);
  if (hit) { smp._rc.delete(key); smp._rc.set(key, hit); return hit; }
  const b: RegionBuffer = buildPrepared(smp.buffer, s, e, fades, srate);
  let pk = 0;
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; } }
  b._pk = pk;
  smp._rc.set(key, b);
  if (smp._rc.size > 40) { const first = smp._rc.keys().next().value; if (first != null) smp._rc.delete(first); }
  return b;
}

/** Pegelausgleich fürs Live-Spiel: folgt dem Normalize-Schalter des Samples (Peak des getrimmten Bereichs) */
export function liveGain(smp: Sample): number {
  if (!smp.settings.workshop.normalize) return 1;
  const k = prepKey(smp, false);
  if (smp._lg && smp._lg.k === k) return smp._lg.g;
  const tr = effectiveTrim(smp);
  let pk = 0;
  for (let c = 0; c < smp.buffer.numberOfChannels; c++) {
    const d = smp.buffer.getChannelData(c);
    for (let i = tr.s; i < tr.e; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; }
  }
  const g = pk > 1e-5 ? Math.min(dbToGain(KO.NORM_TARGET_DB) / pk, 16) : 1;
  smp._lg = { k, g };
  return g;
}

/** Zero-Crossing-Snap: nächster Nulldurchgang (Summe L+R) im ±ms-Fenster */
export function zeroCross(buf: AudioBuffer, f: number, ms = 6): number {
  const sr = buf.sampleRate, n = buf.length, R = Math.round(sr * ms / 1000);
  const d0 = buf.getChannelData(0), d1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const v = (i: number) => (d1 ? d0[i] + d1[i] : d0[i]);
  let best = f, bd = Infinity;
  for (let k = Math.max(1, f - R); k <= Math.min(n - 1, f + R); k++) {
    const a = v(k - 1), c = v(k);
    if ((a <= 0 && c > 0) || (a >= 0 && c < 0)) { const dist = Math.abs(k - f); if (dist < bd) { bd = dist; best = k; } }
  }
  return best;
}

/**
 * Auto-Trim für rohe Aufnahmen (Resampling, Mikrofon): Stille vorn/hinten entfernen + Anti-Click-Fades.
 * Gibt null zurück, wenn nichts über dem Threshold liegt.
 */
export function trimRecording(chs: Float32Array[], sr: number, thrDb = -54, preMs = 5, postMs = 30): Float32Array[] | null {
  const n = chs[0]?.length || 0, thr = dbToGain(thrDb);
  let s = -1, e = -1;
  outerS: for (let i = 0; i < n; i++) for (const d of chs) if (Math.abs(d[i]) > thr) { s = i; break outerS; }
  outerE: for (let i = n - 1; i >= 0; i--) for (const d of chs) if (Math.abs(d[i]) > thr) { e = i; break outerE; }
  if (s < 0 || e - s < sr * 0.02) return null;
  s = Math.max(0, s - Math.round(sr * preMs / 1000));
  e = Math.min(n, e + Math.round(sr * postMs / 1000));
  const len = e - s, fl = Math.min(Math.floor(len / 2), Math.round(sr * KO.FADE_MS / 1000));
  return chs.map(d => {
    const o = d.slice(s, e);
    for (let i = 0; i < fl; i++) { const g = 0.5 - 0.5 * Math.cos(Math.PI * i / fl); o[i] *= g; o[len - 1 - i] *= g; }
    return o;
  });
}

/** Float32-Kanäle → AudioBuffer */
export function toAudioBuffer(chs: Float32Array[], sr: number): AudioBuffer {
  const buf = new AudioBuffer({ numberOfChannels: chs.length, length: Math.max(1, chs[0].length), sampleRate: sr });
  chs.forEach((d, c) => buf.copyToChannel(d, c));
  return buf;
}
