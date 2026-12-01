/* =====================================================================
   HUM → NOTES – Offline-Melodie-Extraktion aus einer Gesangs-/Summ-Aufnahme
   1) Dezimation auf ~16 kHz (schnelles YIN, voller Bereich bis 1100 Hz)
   2) YIN-Pitch-Track im 10-ms-Raster + adaptives Rausch-Gate
   3) Median-Glättung gegen Vibrato, Lückenfüllung kurzer Aussetzer
   4) Segmentierung bei Tonhöhenwechsel (Hysterese), Stille oder neuem Anschlag (Pegel-Dip → Anstieg)
   5) Filter: Noten < 80 ms (Atemgeräusche, Konsonanten) werden verworfen
   ===================================================================== */
import { hzToMidi, median } from '../audio/util';
import { snapToScale, type ScaleId } from '../state/music';
import { Yin } from './yin';

export interface HumNote {
  /** gemessene (gebrochene) MIDI-Tonhöhe – Median über die Note */
  raw: number;
  /** Start in Sekunden (relativ zum Aufnahmebeginn) */
  start: number;
  /** exakte Haltedauer in Sekunden */
  dur: number;
  /** 0…1 aus dem Pegel */
  vel: number;
  /** Oktav-Verschiebung dieser Note (±1 …) */
  oct: number;
}

export interface HumAnalysis {
  notes: HumNote[];
  /** Roh-Tonhöhenverlauf für die Anzeige (MIDI oder NaN) */
  track: Float32Array;
  hop: number;
  duration: number;
}

export const HOP_S = 0.01;
export const MIN_NOTE_S = 0.08;

/** Ganzzahlige Dezimation mit gefenstertem Sinc-Tiefpass */
export function decimateTo(x: Float32Array, sr: number, target = 16000): { data: Float32Array; sr: number } {
  const q = Math.max(1, Math.floor(sr / target));
  if (q === 1) return { data: x, sr };
  const N = 8 * q + 1, M = (N - 1) / 2, fc = 0.45 / q, h = new Float32Array(N);
  let sum = 0;
  for (let k = 0; k < N; k++) {
    const t = k - M, s = t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * k / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * k / (N - 1));
    h[k] = s * w; sum += h[k];
  }
  for (let k = 0; k < N; k++) h[k] /= sum;
  const out = new Float32Array(Math.floor(x.length / q));
  for (let m = 0; m < out.length; m++) {
    const c = m * q;
    let acc = 0;
    for (let k = 0; k < N; k++) { const i = c + k - M; if (i >= 0 && i < x.length) acc += h[k] * x[i]; }
    out[m] = acc;
  }
  return { data: out, sr: sr / q };
}

export function analyzeHum(mono: Float32Array, srIn: number): HumAnalysis {
  const { data, sr } = decimateTo(mono, srIn);
  const hop = Math.max(1, Math.round(sr * HOP_S));

  // Frame-Pegel → adaptives Gate (Rauschboden des Raums / Interfaces)
  const probe = new Yin(sr, { rmsGate: 0 });
  const size = probe.size, nF = Math.max(0, Math.floor((data.length - size) / hop) + 1);
  const rms = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    let s = 0;
    const o = f * hop;
    for (let i = 0; i < size; i++) { const v = data[o + i]; s += v * v; }
    rms[f] = Math.sqrt(s / size);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)] || 0, top = sorted[Math.floor(sorted.length * 0.98)] || 0;
  // Rauschboden-basiertes Gate, aber höchstens −12 dB unter dem Spitzenpegel
  // (bei durchgehendem Summen ohne Pausen wäre das 10-%-Perzentil sonst das Signal selbst)
  const gate = Math.max(0.003, Math.min(floor * 2.2, top * 0.25), top * 0.06);
  const yin = new Yin(sr, { rmsGate: gate, threshold: 0.15 });

  // Pitch-Track
  const track = new Float32Array(nF).fill(NaN);
  for (let f = 0; f < nF; f++) {
    if (rms[f] < gate) continue;
    const r = yin.detect(data, f * hop);
    if (r.freq > 0 && r.clarity > 0.55) track[f] = hzToMidi(r.freq);
  }

  // Oktavsprünge einzelner Frames korrigieren (typischer YIN-Fehler) + kurze Aussetzer (≤ 2 Frames) füllen
  for (let f = 1; f < nF - 1; f++) {
    const a = track[f - 1], b = track[f], c = track[f + 1];
    if (isFinite(a) && isFinite(c) && Math.abs(a - c) < 1) {
      if (!isFinite(b) || Math.abs(Math.abs(b - a) - 12) < 1) track[f] = (a + c) / 2;
    }
  }
  for (let f = 1; f < nF - 2; f++) {
    if (!isFinite(track[f]) && !isFinite(track[f + 1]) && isFinite(track[f - 1]) && isFinite(track[f + 2]) && Math.abs(track[f - 1] - track[f + 2]) < 0.8) {
      track[f] = track[f + 1] = (track[f - 1] + track[f + 2]) / 2;
    }
  }

  // Median-Glättung (5 Frames = 50 ms) gegen Vibrato & Jitter
  const sm = new Float32Array(nF).fill(NaN), W = 2;
  for (let f = 0; f < nF; f++) {
    if (!isFinite(track[f])) continue;
    const win: number[] = [];
    for (let k = -W; k <= W; k++) { const v = track[f + k]; if (f + k >= 0 && f + k < nF && isFinite(v)) win.push(v); }
    sm[f] = median(win);
  }

  // Segmentierung
  const notes: HumNote[] = [];
  const timeOf = (f: number) => (f * hop + size / 2) / sr;
  const maxRms = top || 1;
  let seg: { s: number; vals: number[]; rms: number[] } | null = null;
  const close = (endF: number) => {
    if (!seg) return;
    const s = seg; seg = null;
    const start = timeOf(s.s), dur = (endF - s.s + 1) * hop / sr;
    if (dur < MIN_NOTE_S) return;
    const r = median(s.rms);
    notes.push({ raw: median(s.vals), start, dur, vel: Math.max(0.35, Math.min(1, 0.45 + 0.55 * r / maxRms)), oct: 0 });
  };
  for (let f = 0; f < nF; f++) {
    const v = sm[f];
    if (!isFinite(v)) { close(f - 1); continue; }
    if (!seg) { seg = { s: f, vals: [v], rms: [rms[f]] }; continue; }
    const ref = median(seg.vals.slice(-12));
    // Tonhöhenwechsel: Abweichung > 0.7 HT, die mindestens 3 Frames anhält (Hysterese gegen Vibrato)
    let jump = false;
    if (Math.abs(v - ref) > 0.7) {
      jump = true;
      for (let k = 1; k <= 2; k++) { const w = sm[f + k]; if (!isFinite(w) || Math.abs(w - ref) <= 0.7 || Math.abs(w - v) > 0.9) { jump = false; break; } }
    }
    // Neuer Anschlag gleicher Tonhöhe: Pegel-Dip in den letzten 60 ms, dann deutlicher Anstieg
    let onset = false;
    if (f - seg.s > 8) {
      const recent = Array.from(rms.subarray(Math.max(seg.s, f - 6), f)), dip = Math.min(...recent), segMed = median(seg.rms);
      onset = dip < segMed * 0.45 && rms[f] > dip * 2.2 && rms[f] > segMed * 0.6;
    }
    if (jump || onset) { close(f - 1); seg = { s: f, vals: [v], rms: [rms[f]] }; }
    else { seg.vals.push(v); seg.rms.push(rms[f]); }
  }
  close(nF - 1);

  return { notes, track, hop: hop / sr, duration: mono.length / srIn };
}

/** Endgültige Tonhöhe einer Note (Chromatisch oder Scale-Snap) inkl. Oktav-Shift */
export function noteMidi(n: HumNote, snap: boolean, root: number, scale: ScaleId, globalOct = 0): number {
  const base = snap ? snapToScale(n.raw, root, scale) : Math.round(n.raw);
  return base + 12 * (n.oct + globalOct);
}
