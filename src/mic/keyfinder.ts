/* =====================================================================
   KEY-FINDER – Krumhansl-Schmuckler-Algorithmus
   Gewichtetes Tonhöhenklassen-Histogramm (Dauer × Pegel × Klarheit)
   wird mit 24 rotierten Dur-/Moll-Profilen korreliert.
   ===================================================================== */
import { NOTE_NAMES, pc } from '../state/music';

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface KeyResult {
  root: number;
  mode: 'major' | 'minor';
  /** Korrelationskoeffizient −1…1 */
  score: number;
  /** relativer Vorsprung vor dem Zweitplatzierten (0…1) */
  confidence: number;
  label: string;
  runnerUp: string;
  histogram: number[];
}

function corr(a: number[], b: number[]): number {
  const n = a.length, ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

export class KeyFinder {
  hist = new Array<number>(12).fill(0);
  frames = 0;

  reset(): void { this.hist.fill(0); this.frames = 0; }

  /** Eine Tonhöhen-Beobachtung hinzufügen (MIDI, Gewicht) */
  add(midi: number, weight = 1): void {
    if (!isFinite(midi) || weight <= 0) return;
    this.hist[pc(midi)] += weight;
    this.frames++;
  }

  result(): KeyResult | null {
    const total = this.hist.reduce((s, v) => s + v, 0);
    if (total <= 0 || this.frames < 8) return null;
    const scores: { root: number; mode: 'major' | 'minor'; r: number }[] = [];
    for (let root = 0; root < 12; root++) {
      const rot = this.hist.map((_, i) => this.hist[(i + root) % 12]);
      scores.push({ root, mode: 'major', r: corr(rot, MAJOR) });
      scores.push({ root, mode: 'minor', r: corr(rot, MINOR) });
    }
    scores.sort((a, b) => b.r - a.r);
    const [a, b] = scores;
    const name = (s: { root: number; mode: string }) => `${NOTE_NAMES[s.root]} ${s.mode === 'major' ? 'MAJOR' : 'MINOR'}`;
    return {
      root: a.root, mode: a.mode, score: a.r,
      confidence: Math.max(0, Math.min(1, (a.r - b.r) * 4 + Math.max(0, a.r) * 0.5)),
      label: name(a), runnerUp: name(b), histogram: this.hist.map(v => v / total),
    };
  }
}
