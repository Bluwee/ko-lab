/* =====================================================================
   MUSIKTHEORIE – Notennamen, Skalen, Akkorde, Scale-Snap
   (gemeinsam genutzt von PLAY-Keyboard und MIC-Studio)
   ===================================================================== */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export type ScaleId = 'off' | 'minor' | 'major' | 'minpent' | 'dorian';
export const SCALES: Record<Exclude<ScaleId, 'off'>, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  minpent: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
};
export const SCALE_LABEL: Record<ScaleId, string> = { off: 'CHROMATIC', minor: 'MINOR', major: 'MAJOR', minpent: 'MIN PENT', dorian: 'DORIAN' };

export type ChordId = 'single' | 'maj7' | 'min7' | 'min9' | 'dom7';
export const CHORDS: Record<ChordId, number[]> = { single: [0], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], min9: [0, 3, 10, 14], dom7: [0, 4, 7, 10] };

export const pc = (n: number): number => ((Math.round(n) % 12) + 12) % 12;
export const isBlack = (o: number): boolean => [1, 3, 6, 8, 10].includes(pc(o));

/** MIDI-Note → „A#3“ (C4 = 60) */
export const noteName = (m: number): string => NOTE_NAMES[pc(m)] + (Math.floor(Math.round(m) / 12) - 1);

/** Ist die Tonhöhenklasse Teil der Skala? */
export function inScale(m: number, root: number, scale: ScaleId): boolean {
  if (scale === 'off') return true;
  return SCALES[scale].includes(((pc(m) - root) % 12 + 12) % 12);
}

/**
 * Nächster Skalenton zu einer (gebrochenen) MIDI-Tonhöhe.
 * Bei Gleichstand gewinnt der Ton, der näher an der gerundeten Chromatik liegt.
 */
export function snapToScale(m: number, root: number, scale: ScaleId): number {
  const r = Math.round(m);
  if (scale === 'off') return r;
  let best = r, bd = Infinity;
  for (let d = -6; d <= 6; d++) {
    const c = r + d;
    if (!inScale(c, root, scale)) continue;
    const dist = Math.abs(c - m) + Math.abs(d) * 1e-3;
    if (dist < bd) { bd = dist; best = c; }
  }
  return best;
}
