/* =====================================================================
   FX-RACK-DEFINITION – 8 Module, Knob-Bereiche & Formatierung
   ===================================================================== */
import type { FxId } from '../state/settings';
import { fmtHz, fmtPct } from './dom';

export interface RackKnob { k: string; label: string; min: number; max: number; step?: number; log?: boolean; bipolar?: boolean; main?: boolean; fmt: (v: number) => string }
export interface RackModule { id: FxId; n: string; name: string; sub: string; knobs: RackKnob[] }

export const RACK: RackModule[] = [
  { id: 'pitch', n: '01', name: 'PITCH', sub: 'TAPE-PITCH · TONHÖHE + TEMPO GEKOPPELT', knobs: [
    { k: 'semis', label: 'TAPE-PITCH', min: -12, max: 12, step: 1, bipolar: true, main: true, fmt: v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v) + ' HT' }] },
  { id: 'sculpt', n: '02', name: 'SCULPT', sub: 'MUD-CLEANER HP + WARMER LP · 24 DB/OKT', knobs: [
    { k: 'hp', label: 'HIGH-PASS', min: 20, max: 500, log: true, step: 1, main: true, fmt: v => v <= 20 ? 'OFF' : fmtHz(v) },
    { k: 'lp', label: 'LOW-PASS', min: 1000, max: 20000, log: true, step: 10, fmt: v => v >= 20000 ? 'OFF' : fmtHz(v) }] },
  { id: 'punch', n: '03', name: 'PUNCH', sub: 'SP-303-STYLE PUMP-KOMPRESSOR · PARALLEL', knobs: [
    { k: 'punch', label: 'PUNCH', min: 0, max: 1, step: 0.01, main: true, fmt: fmtPct },
    { k: 'mix', label: 'MIX', min: 0, max: 1, step: 0.01, fmt: fmtPct }] },
  { id: 'crunch', n: '04', name: 'CRUNCH', sub: 'SAMPLER-CHARAKTER · DRIVE / BITS / RATE', knobs: [
    { k: 'drive', label: 'DRIVE', min: 0, max: 1, step: 0.01, main: true, fmt: fmtPct },
    { k: 'bits', label: 'BIT-TIEFE', min: 8, max: 16, step: 1, fmt: v => v >= 16 ? 'OFF' : v + ' BIT' },
    { k: 'rate', label: 'RATE', min: 4000, max: 48000, log: true, step: 10, fmt: v => v >= 47000 ? 'OFF' : (v / 1000).toFixed(1) + ' KHZ' }] },
  { id: 'tape', n: '05', name: 'TAPE', sub: 'ANALOGE SÄTTIGUNG · WOW & FLUTTER · VINYL', knobs: [
    { k: 'warmth', label: 'WARMTH', min: 0, max: 1, step: 0.01, main: true, fmt: fmtPct },
    { k: 'wobble', label: 'WOBBLE', min: 0, max: 1, step: 0.01, fmt: fmtPct },
    { k: 'crackle', label: 'CRACKLE', min: 0, max: 1, step: 0.01, fmt: fmtPct }] },
  { id: 'sub', n: '06', name: 'SUB', sub: 'BASS-FUNDAMENT 75 HZ + SOFT-CLIPPER', knobs: [
    { k: 'amount', label: 'SUB 75 HZ', min: 0, max: 1, step: 0.01, main: true, fmt: v => '+' + (v * 12).toFixed(1) + ' DB' },
    { k: 'clip', label: 'SOFT-CLIP', min: 0, max: 1, step: 0.01, fmt: fmtPct }] },
  { id: 'chorus', n: '07', name: 'CHORUS', sub: 'JUNO-STYLE VINTAGE-CHORUS · BBD-WARM', knobs: [
    { k: 'depth', label: 'DEPTH', min: 0, max: 1, step: 0.01, main: true, fmt: fmtPct },
    { k: 'rate', label: 'RATE', min: 0.2, max: 1.5, step: 0.01, fmt: v => v.toFixed(2) + ' HZ' }] },
  { id: 'space', n: '08', name: 'SPACE', sub: 'VINTAGE-HALL (PROZEDURAL) + TAPE-DELAY', knobs: [
    { k: 'mix', label: 'HALL-MIX', min: 0, max: 1, step: 0.01, main: true, fmt: fmtPct },
    { k: 'size', label: 'GRÖSSE', min: 0.3, max: 4, step: 0.05, fmt: v => v.toFixed(2) + ' S' },
    { k: 'delay', label: 'DELAY', min: 0, max: 1, step: 0.01, fmt: v => v <= 0 ? 'OFF' : fmtPct(v) }] },
];
