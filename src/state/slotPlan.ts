/* =====================================================================
   EIGENER SLOT-PLAN (Runde 10.3) – Kategorien { id, name, from, to } auf den Slots 1–999
   Die 100er-Bänke des K.O. II sind nur eine Konvention: jedes Sample darf in jeden Slot.
   KO-LAB zeigt, filtert und verteilt nach diesem Plan; am Gerät selbst lässt sich nichts umbenennen.
   Regeln: 1 ≤ von ≤ bis ≤ 999, keine Überlappung, Lücken erlaubt. Gespeichert in IndexedDB `slotPlan`/`plan`.
   ===================================================================== */
import { bus } from './bus';
import { DB } from './db';

export interface SlotCat { id: string; name: string; from: number; to: number }

/** Werks-Einteilung (Standard) – Namen wie am Gerät/Sample-Tool */
export const FACTORY_PLAN: readonly SlotCat[] = [
  { id: 'kick', name: 'KICK', from: 1, to: 99 },
  { id: 'snare', name: 'SNARE', from: 100, to: 199 },
  { id: 'cymb', name: 'CYMB', from: 200, to: 299 },
  { id: 'perc', name: 'PERC', from: 300, to: 399 },
  { id: 'bass', name: 'BASS', from: 400, to: 499 },
  { id: 'melod', name: 'MELOD', from: 500, to: 599 },
  { id: 'loop', name: 'LOOP', from: 600, to: 699 },
  { id: 'user1', name: 'USER 1', from: 700, to: 799 },
  { id: 'user2', name: 'USER 2', from: 800, to: 899 },
  { id: 'sfx', name: 'SFX', from: 900, to: 999 },
];

export interface PlanIssue { row: number; field: 'name' | 'from' | 'to' | 'range'; msg: string }

const copy = (c: readonly SlotCat[]): SlotCat[] => c.map(x => ({ ...x }));
export const newCatId = (): string => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const PLAN = {
  cats: copy(FACTORY_PLAN),
  /** Zähler: ändert sich bei jeder Planänderung (für Render-Signaturen) */
  rev: 0,

  async load(): Promise<void> {
    try {
      const v = await DB.get<SlotCat[]>('slotPlan', 'plan');
      if (Array.isArray(v) && v.length && !this.validate(v).length) { this.cats = copy(v).sort((a, b) => a.from - b.from); this.rev++; }
    } catch { /* ok: Standard bleibt */ }
  },

  /** Prüft einen (Entwurfs-)Plan. Leer = gültig. */
  validate(cats: readonly SlotCat[]): PlanIssue[] {
    const out: PlanIssue[] = [];
    const names = new Map<string, number>();
    cats.forEach((c, i) => {
      const nm = c.name.trim().toUpperCase();
      if (!nm) out.push({ row: i, field: 'name', msg: 'Name fehlt' });
      else if (names.has(nm)) out.push({ row: i, field: 'name', msg: `Name doppelt („${nm}“)` });
      names.set(nm, i);
      if (!Number.isInteger(c.from) || c.from < 1 || c.from > 999) out.push({ row: i, field: 'from', msg: 'VON muss 1–999 sein' });
      if (!Number.isInteger(c.to) || c.to < 1 || c.to > 999) out.push({ row: i, field: 'to', msg: 'BIS muss 1–999 sein' });
      if (c.from > c.to) out.push({ row: i, field: 'range', msg: 'VON ist größer als BIS' });
    });
    for (let i = 0; i < cats.length; i++) for (let j = i + 1; j < cats.length; j++) {
      const a = cats[i], b = cats[j];
      if (a.from <= b.to && b.from <= a.to) {
        const msg = `${a.name || '?'} und ${b.name || '?'} überlappen (${Math.max(a.from, b.from)}–${Math.min(a.to, b.to)})`;
        out.push({ row: i, field: 'range', msg }, { row: j, field: 'range', msg });
      }
    }
    return out;
  },

  /** Plan übernehmen (nur gültig). Rückgabe: Fehler oder leer */
  set(cats: readonly SlotCat[]): PlanIssue[] {
    const issues = this.validate(cats);
    if (issues.length) return issues;
    this.cats = copy(cats).map(c => ({ ...c, name: c.name.trim().toUpperCase() })).sort((a, b) => a.from - b.from);
    this.rev++;
    void DB.put('slotPlan', 'plan', this.cats).catch(() => { /* ok */ });
    bus.dirty = true;
    return [];
  },
  reset(): void { this.set(FACTORY_PLAN); },
  isFactory(): boolean { return JSON.stringify(this.cats) === JSON.stringify(FACTORY_PLAN); },

  of(slot: number): SlotCat | null { return this.cats.find(c => slot >= c.from && slot <= c.to) || null; },
  byId(id: string | null | undefined): SlotCat | null { return id ? this.cats.find(c => c.id === id) || null : null; },
  index(id: string): number { return this.cats.findIndex(c => c.id === id); },
  /** Kategorie für Samples ohne eigene Kategorie: USER 1, sonst die letzte */
  fallback(): SlotCat { return this.byId('user1') || this.cats[this.cats.length - 1]; },
  /** Anzeige-Name einer Slot-Nummer ohne Kategorie */
  labelOf(slot: number): string { return this.of(slot)?.name || 'OHNE KATEGORIE'; },

  /** Kategorie bei Slot `at` teilen: [from, at-1] bleibt, [at, to] wird neu (Name `NEU`) */
  split(cats: SlotCat[], row: number, at: number): SlotCat[] | null {
    const c = cats[row];
    if (!c || at <= c.from || at > c.to) return null;
    let name = 'NEU', k = 2;
    while (cats.some(x => x.name.toUpperCase() === name)) name = `NEU ${k++}`;
    const out = cats.slice();
    out.splice(row, 1, { ...c, to: at - 1 }, { id: newCatId(), name, from: at, to: c.to });
    return out;
  },
};
