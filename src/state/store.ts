/* =====================================================================
   STORE – zentraler App-State + Sample-Verwaltung
   ===================================================================== */
import { INIT_SETTINGS, clone, type Settings } from './settings';

export interface Range { s: number; e: number; silent?: boolean }

export interface Analysis {
  hash: string;
  normGain: number;
  peak: number;
  frames: number;
  ch: number;
  bytes: number;
  clip: boolean;
  sec: number;
}

export type ChopMode = 'auto' | 'grid' | 'lazy';
export interface ChopState { mode: ChopMode; sens: number; grid: number; markers: number[] | null; snap: boolean; sel: number }

export type RegionBuffer = AudioBuffer & { _pk?: number };

/** Wiedergabe-Modus eines Pads (wie am K.O. II) */
export type PlayMode = 'oneshot' | 'key' | 'legato';
/**
 * SOUND EDIT (Runde 8): Wiedergabe-Parameter eines Pads – wirken nur beim Spielen, werden NICHT ins Sample gerechnet
 * (am Gerät liegen sie im Projekt). IN/OUT ist dagegen der Sample-Trim (`manualTrim`).
 */
export interface PadParams { mode: PlayMode; vol: number; pitch: number; attack: number; release: number; pan: number }
export const PAD_DEFAULT: PadParams = { mode: 'oneshot', vol: 0, pitch: 0, attack: 0, release: 40, pan: 0 };
export const padOf = (s: Sample): PadParams => s.pad || (s.pad = { ...PAD_DEFAULT });

export interface Sample {
  id: number;
  name: string;
  buffer: AudioBuffer;
  settings: Settings;
  preset: number | null;
  presetDirty: boolean;
  manualTrim: Range | null;
  analysis: Analysis | null;
  chop?: ChopState;
  /** nahtloser Loop (Sequencer-Bounce): Export exakt auf Loop-Länge, Ausklang wird an den Anfang gefaltet */
  loop?: boolean;
  /** SOUND EDIT: Wiedergabe-Parameter (Pads der Startseite) */
  pad?: PadParams;
  /* interne Caches */
  _prep?: { key: string; buf: AudioBuffer };
  _at?: { thr: number; r: Range };
  _rc?: Map<string, RegionBuffer>;
  _lg?: { k: string; g: number };
  _anTok?: number;
}

/** Halter der aktiven Einstellungen (Sample oder Vorlage, solange nichts geladen ist) */
export interface Holder { settings: Settings; preset: number | null; presetDirty: boolean }

export type Tab = 'prep' | 'chop' | 'play' | 'mic' | 'ko2';

export const STATE = {
  samples: [] as Sample[],
  selectedId: null as number | null,
  template: { settings: clone(INIT_SETTINGS), preset: null, presetDirty: false } as Holder,
  loop: true,
  ab: 'B' as 'A' | 'B',
  tab: 'ko2' as Tab,   // Startansicht ist immer K.O. II (wird nicht gemerkt)
  nextId: 1,
  busy: false,
};

export const current = (): Sample | null => STATE.samples.find(s => s.id === STATE.selectedId) || null;
export const holder = (): Holder => current() || STATE.template;

export function addSample(name: string, buffer: AudioBuffer, from: Holder): Sample {
  const smp: Sample = {
    id: STATE.nextId++, name, buffer, settings: clone(from.settings), preset: from.preset, presetDirty: from.presetDirty,
    manualTrim: null, analysis: null,
  };
  STATE.samples.push(smp);
  return smp;
}

/** Nächste freie Nummer für automatisch benannte Samples, z. B. `Synth_Rec_03` */
export function nextNumbered(prefix: string): number {
  let num = 1;
  const re = new RegExp('^' + prefix + '_(\\d+)$');
  STATE.samples.forEach(x => { const m = re.exec(x.name); if (m) num = Math.max(num, +m[1] + 1); });
  return num;
}
