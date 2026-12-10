/* =====================================================================
   STARTSEITE · gemeinsamer Zustand (Pad-Quelle, Gruppe, Seite, Auswahl) und Pad-Zuordnung.
   Zwei Orte, zwei Wörter: KO-LAB (Samples im Browser) und K.O. II (das Gerät).
   ===================================================================== */
import { KO2, KO2_BANKS } from '../../midi/ko2Device';
import { bus } from '../../state/bus';
import { STATE, type PlayMode, type Sample } from '../../state/store';
import { DEVICEUI } from '../device';
import { pad2 } from '../dom';

export type Src = 'lab' | 'dev';
export type Sel = { kind: 'lab'; id: number } | { kind: 'dev'; slot: number } | null;
export interface PadInfo { slot: number; smp: Sample | null; filled: boolean; num: string; name: string; valid: boolean }

export const MIME_SMP = 'application/x-kolab-samples';
export const MIME_SLOT = 'application/x-kolab-slots';
export const MODE_LBL: Record<PlayMode, string> = { oneshot: 'ONESHOT', key: 'KEY', legato: 'LEGATO' };
export const de = (n: number, d: number) => n.toFixed(d).replace('.', ',');
export const shortName = (n: string) => n.replace(/\.pcm$/i, '');
/** Umbruch nur an Wortgrenzen (_ - . Leerzeichen) – Namen werden nie mitten im Wort gekürzt */
export const wrapName = (n: string) => n.toUpperCase().replace(/[<>&"]/g, '').replace(/([_\-.])/g, '$1<wbr>');

/**
 * Gruppentasten → Slot-Bereiche. A–C wie die Werks-Bänke, D = frei wählbar (Standard: 700–799).
 * Runde 10 legt D auf den geladenen Ordner; bis dahin folgt D dem gewählten Bank-Reiter.
 */
export const FACE_GROUPS: Array<{ key: string; label: string; from: number; to: number }> = [
  { key: 'A', label: 'KICK', from: 1, to: 99 },
  { key: 'B', label: 'SNARE', from: 100, to: 199 },
  { key: 'C', label: 'CYMB', from: 200, to: 299 },
  { key: 'D', label: 'USER 1', from: 700, to: 799 },
];
/** Pad-Beschriftung in Leserichtung (Index 0 = oben links) */
export const PAD_LABELS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'ENTER'];
/** Tastatur → Pad-Index (deutscher Ziffernblock liefert „,“) */
export function padForKey(key: string): number {
  if (key === ',') key = '.';
  return PAD_LABELS.indexOf(key === 'Enter' ? 'ENTER' : key);
}
/** Noten echter Pad-Drücke → Pad-Index. VERMUTUNG (36 + Index) – am Gerät messen (docs/RUNDEN.md „Messwerte“). */
export const PAD_NOTE_BASE = 36;
export function padForNote(note: number): number { const i = note - PAD_NOTE_BASE; return i >= 0 && i < 12 ? i : -1; }

export const H = {
  src: 'lab' as Src,
  srcPicked: false,
  group: 3,
  page: 0,
  labPage: 0,
  sel: null as Sel,
  last: '',
  flash: new Map<number, number>(),

  live(): boolean { return !!KO2.client && (KO2.state === 'ready' || KO2.state === 'busy-op'); },
  /** Gerät und Liste untereinander (schmal) → Hauptaktion „Auf K.O. II laden“ sitzt im Display statt in der Leiste */
  stacked(): boolean { const h = document.getElementById('viewKo2'); return !!h && h.getBoundingClientRect().width < 900; },
  /** Touch-Ersatz für Drag & Drop: KO-LAB-Samples markiert + Pads auf K.O. II → Pad antippen lädt */
  loadMode(): boolean { return this.src === 'dev' && this.live() && DEVICEUI.src.set.size > 0; },
  grp() { return FACE_GROUPS[this.group]; },
  pages(): number { return this.src === 'lab' ? Math.max(1, Math.ceil(STATE.samples.length / 12)) : Math.ceil((this.grp().to - this.grp().from + 1) / 12); },
  turn(d: number): void {
    if (this.src === 'lab') this.labPage = Math.max(0, Math.min(this.pages() - 1, this.labPage + d));
    else this.page = Math.max(0, Math.min(this.pages() - 1, this.page + d));
    bus.dirty = true;
  },
  pad(i: number): PadInfo {
    if (this.src === 'lab') {
      const n = this.labPage * 12 + i, smp = STATE.samples[n] || null;
      return { slot: 0, smp, filled: !!smp, num: smp ? '#' + pad2(n + 1) : '', name: smp ? smp.name : '', valid: true };
    }
    const g = this.grp(), slot = g.from + this.page * 12 + i, valid = slot <= g.to && slot <= 999;
    const occ = valid ? KO2.occupied(slot) : null;
    return { slot, smp: null, filled: !!occ, num: valid ? String(slot).padStart(3, '0') : '', name: occ ? shortName(occ.name || '') : '', valid };
  },
  /** Seitenbereich für die Anzeige */
  pageLabel(): string {
    if (this.src === 'lab') {
      const a = this.labPage * 12 + 1, b = Math.min(STATE.samples.length, a + 11);
      return STATE.samples.length ? `KO-LAB ${pad2(a)}–${pad2(b)}` : 'KO-LAB · LEER';
    }
    const g = this.grp(), a = g.from + this.page * 12, b = Math.min(g.to, a + 11);
    return `${g.key} · ${a}–${b}`;
  },
  /** Gruppe D folgt dem Bank-Reiter (bis Runde 10 sie auf den geladenen Ordner legt) */
  setBankD(i: number, show: boolean): void {
    const b = KO2_BANKS[i];
    FACE_GROUPS[3] = { key: 'D', label: b.label, from: b.from, to: b.to };
    try { localStorage.setItem('kolab.home.bankD', String(i)); } catch { /* ok */ }
    if (show) {
      this.group = 3; this.page = 0;
      if (this.live() && this.src !== 'dev') { this.src = 'dev'; this.srcPicked = true; }
    }
    bus.dirty = true;
  },
  /** Pad, unter dem ein Sample/Slot gerade liegt ('' wenn nicht sichtbar) */
  padLabelOf(s: Sel): string {
    if (!s) return '';
    for (let i = 0; i < 12; i++) {
      const p = this.pad(i);
      if (s.kind === 'lab' ? p.smp?.id === s.id : this.src === 'dev' && p.slot === s.slot) return PAD_LABELS[i] === 'ENTER' ? 'ENT' : PAD_LABELS[i];
    }
    return '';
  },
};
