/* =====================================================================
   PRESETS – 9 klassische KO-LAB-Presets + 3 Hip-Hop/Soul-Presets
   ===================================================================== */
import { INIT_SETTINGS, clone, deepMerge, type DeepPartial, type Settings } from '../state/settings';
import type { Holder } from '../state/store';

export interface Preset { name: string; tag: string; patch: DeepPartial<Settings> }

/** Die 9 Original-Presets aus legacy_r2 (unverändert) */
export const CLASSIC_PRESETS: Preset[] = [
  { name: '90s BoomBap', tag: 'MPC-CRUNCH · PUNCH · MONO', patch: {
    workshop: { channel: 'mono' },
    fx: { sculpt: { on: true, hp: 35, lp: 9500 }, crunch: { on: true, drive: 0.35, bits: 12, rate: 32000 }, punch: { on: true, punch: 0.78, mix: 0.75 } } } },
  { name: 'Dilla Dusty', tag: 'TAPE · WOBBLE · SOFT LP', patch: {
    fx: { sculpt: { on: true, hp: 30, lp: 6200 }, tape: { on: true, warmth: 0.6, wobble: 0.35, crackle: 0.08 }, punch: { on: true, punch: 0.5, mix: 0.55 } } } },
  { name: 'Jazzy Chops', tag: 'HP 110 · WÄRME · RAUM', patch: {
    workshop: { fades: true },
    fx: { sculpt: { on: true, hp: 110, lp: 16000 }, tape: { on: true, warmth: 0.25, wobble: 0.05, crackle: 0 }, space: { on: true, size: 0.9, mix: 0.16, delay: 0 } } } },
  { name: 'Neo-Soul Keys', tag: 'CHORUS · TAPE · SAMT', patch: {
    fx: { sculpt: { on: true, hp: 40, lp: 8500 }, tape: { on: true, warmth: 0.45, wobble: 0.12, crackle: 0 }, chorus: { on: true, depth: 0.6, rate: 0.5 }, space: { on: true, size: 1.6, mix: 0.12, delay: 0 } } } },
  { name: 'SP-303 Vinyl Sim', tag: 'PUMP · CRACKLE · DRIFT', patch: {
    fx: { sculpt: { on: true, hp: 45, lp: 11000 }, crunch: { on: true, drive: 0.1, bits: 13, rate: 32000 }, tape: { on: true, warmth: 0.35, wobble: 0.25, crackle: 0.4 }, punch: { on: true, punch: 0.85, mix: 0.8 } } } },
  { name: 'Chipmunk Soul', tag: '+4 HT · HIGH-PASS · CRUNCH', patch: {
    fx: { pitch: { on: true, semis: 4 }, sculpt: { on: true, hp: 160, lp: 18000 }, crunch: { on: true, drive: 0.2, bits: 12, rate: 30000 } } } },
  { name: 'Radio / Phone Cut', tag: 'BANDPASS 400 HZ–3 KHZ', patch: {
    workshop: { channel: 'mono' },
    fx: { sculpt: { on: true, hp: 400, lp: 3000 }, tape: { on: true, warmth: 0.55, wobble: 0, crackle: 0 } } } },
  { name: "Knockin' Drums", tag: 'SUB · HARTER PUNCH · CLIP', patch: {
    workshop: { limiter: true },
    fx: { sculpt: { on: true, hp: 28, lp: 20000 }, sub: { on: true, amount: 0.6, clip: 0.55 }, punch: { on: true, punch: 0.92, mix: 0.85 } } } },
  { name: 'Clean & Loud', tag: 'TRIM · NORM −0.3 · LIMITER', patch: {
    workshop: { autoTrim: true, normalize: true, limiter: true, fades: true } } },
];

/** Runde 3: Hip-Hop / Soul */
export const SOUL_PRESETS: Preset[] = [
  { name: 'J Dilla Swing Warmth', tag: 'MPC60-RATE · TAPE · WARMER SUB', patch: {
    fx: {
      sculpt: { on: true, hp: 38, lp: 7200 },
      crunch: { on: true, drive: 0.18, bits: 13, rate: 36000 },
      tape: { on: true, warmth: 0.72, wobble: 0.28, crackle: 0.06 },
      sub: { on: true, amount: 0.35, clip: 0.22 },
      punch: { on: true, punch: 0.62, mix: 0.6 },
    } } },
  { name: 'Lo-Fi Tape Loop', tag: '22 KHZ · WOW/FLUTTER · DUB-DELAY', patch: {
    fx: {
      sculpt: { on: true, hp: 85, lp: 4800 },
      crunch: { on: true, drive: 0.22, bits: 11, rate: 22050 },
      tape: { on: true, warmth: 0.78, wobble: 0.62, crackle: 0.32 },
      chorus: { on: true, depth: 0.28, rate: 0.35 },
      space: { on: true, size: 1.2, mix: 0.12, delay: 0.18 },
    } } },
  { name: 'Crisp Vinyl Snare', tag: 'HP 140 · KNALL · VINYL-ROOM', patch: {
    workshop: { limiter: true, fades: true },
    fx: {
      sculpt: { on: true, hp: 140, lp: 16500 },
      punch: { on: true, punch: 0.88, mix: 0.82 },
      tape: { on: true, warmth: 0.2, wobble: 0, crackle: 0.3 },
      space: { on: true, size: 0.6, mix: 0.14, delay: 0 },
    } } },
];

export const PRESETS: Preset[] = [...CLASSIC_PRESETS, ...SOUL_PRESETS];

export function applyPreset(h: Holder, idx: number): void {
  const keep = h.settings.workshop;
  const s = deepMerge(clone(INIT_SETTINGS), clone(PRESETS[idx].patch));
  // Export-Format & Speicher-Entscheidungen bleiben beim Nutzer
  s.workshop.rate = keep.rate;
  s.workshop.speedHack = keep.speedHack;
  s.workshop.thresholdDb = keep.thresholdDb;
  h.settings = s;
  h.preset = idx;
  h.presetDirty = false;
}
