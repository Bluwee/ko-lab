/* =====================================================================
   ORDNER IN KO-LAB (Runde 10.2) – eigene Sammlungen („Jungle Drums“, „Boom Bap“ …)
   Ein Sample kann in mehreren Ordnern liegen. Jedes Ordner-Sample hat einen Ziel-Slot:
   fest (Zahl) oder automatisch (null) – AUTO = nach Kategorie (Slot-Plan) oder fortlaufend ab Slot N.
   Wort in der UI: ORDNER (Festplatten-Ordner heißen ab Runde 11 PC-ORDNER).
   ===================================================================== */
import { bus } from './bus';
import { PLAN } from './slotPlan';
import { STATE, type Sample } from './store';

export interface FolderItem { sampleId: number; slot: number | null }
export type AutoMode = 'cat' | 'seq';
export interface Folder {
  id: string; name: string; order: number; items: FolderItem[];
  autoMode: AutoMode; startSlot: number; createdAt: number;
  /** automatisch angelegter Sicherungs-Ordner (Fremd-Samples vom K.O. II) */
  backup?: boolean;
}
/** Ziel-Slot eines Ordner-Samples, wie er beim Laden verwendet wird */
export interface FolderSlot { item: FolderItem; smp: Sample; slot: number | null; auto: boolean; issue: '' | 'dup' | 'range' | 'full' }

export const newFolderId = (): string => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const LIBRARY = {
  folders: [] as Folder[],
  /** geöffneter Ordner in der Ansicht KO-LAB (null = ALLE) */
  openId: null as string | null,
  /** Kategorie-Reiter (Runde 11): '' = ALLE, '_none' = UNSORTIERT, sonst Kategorie-ID; gilt für beide Ansichten */
  cat: (() => { try { return localStorage.getItem('kolab.lib.cat') || ''; } catch { return ''; } })(),
  query: '',
  sort: 'list' as 'list' | 'name' | 'new' | 'len',
  setCat(id: string): void { this.cat = id; try { localStorage.setItem('kolab.lib.cat', id); } catch { /* ok */ } bus.dirty = true; },
  /** Sample gehört zum Reiter? (Kategorie, die es im Slot-Plan nicht mehr gibt = UNSORTIERT) */
  inCat(s: Sample, cat?: string): boolean {
    if (cat === undefined) cat = LIBRARY.cat;
    if (!cat) return true;
    const c = PLAN.byId(s.category);
    return cat === '_none' ? !c : c?.id === cat;
  },

  sorted(): Folder[] { return this.folders.slice().sort((a, b) => a.order - b.order); },
  get(id: string | null | undefined): Folder | null { return id ? this.folders.find(f => f.id === id) || null : null; },
  open(): Folder | null { return this.get(this.openId); },
  setOpen(id: string | null): void { this.openId = this.get(id) ? id : null; bus.dirty = true; },

  uniqueName(name: string, except?: Folder): string {
    const n0 = name.trim() || 'ORDNER';
    const taken = new Set(this.folders.filter(f => f !== except).map(f => f.name.toLowerCase()));
    if (!taken.has(n0.toLowerCase())) return n0;
    for (let k = 2; ; k++) { const n = `${n0} ${k}`; if (!taken.has(n.toLowerCase())) return n; }
  },
  create(name: string, ids: number[] = [], o: Partial<Folder> = {}): Folder {
    const f: Folder = {
      id: newFolderId(), name: this.uniqueName(name), order: this.folders.reduce((m, x) => Math.max(m, x.order + 1), 0),
      items: [], autoMode: 'cat', startSlot: 701, createdAt: Date.now(), ...o,
    };
    this.folders.push(f);
    this.add(f.id, ids);
    bus.dirty = true;
    return f;
  },
  rename(id: string, name: string): void { const f = this.get(id); if (f && name.trim()) { f.name = this.uniqueName(name, f); bus.dirty = true; } },
  remove(id: string): void {
    this.folders = this.folders.filter(f => f.id !== id);
    if (this.openId === id) this.openId = null;
    bus.dirty = true;
  },
  /** Ordner an Position `to` (0-basiert) schieben */
  move(id: string, to: number): void {
    const list = this.sorted(), i = list.findIndex(f => f.id === id);
    if (i < 0) return;
    const [f] = list.splice(i, 1);
    list.splice(Math.max(0, Math.min(list.length, to)), 0, f);
    list.forEach((x, k) => { x.order = k; });
    bus.dirty = true;
  },
  /** Samples hinzufügen (schon enthaltene werden übersprungen). Rückgabe: Anzahl neu */
  add(id: string, ids: number[]): number {
    const f = this.get(id); if (!f) return 0;
    const have = new Set(f.items.map(x => x.sampleId));
    let n = 0;
    for (const sid of ids) if (!have.has(sid) && STATE.samples.some(s => s.id === sid)) { f.items.push({ sampleId: sid, slot: null }); have.add(sid); n++; }
    if (n) bus.dirty = true;
    return n;
  },
  take(id: string, ids: number[]): void {
    const f = this.get(id); if (!f) return;
    const del = new Set(ids);
    f.items = f.items.filter(x => !del.has(x.sampleId));
    bus.dirty = true;
  },
  /** Ordner, in denen ein Sample liegt */
  of(sampleId: number): Folder[] { return this.sorted().filter(f => f.items.some(x => x.sampleId === sampleId)); },
  /** Endgültig entfernte Samples aus allen Ordnern nehmen (nicht während RÜCKGÄNGIG läuft) */
  prune(valid: Set<number>): void {
    for (const f of this.folders) {
      const n = f.items.length;
      f.items = f.items.filter(x => valid.has(x.sampleId));
      if (f.items.length !== n) bus.dirty = true;
    }
  },
  setSlot(id: string, sampleId: number, slot: number | null): void {
    const it = this.get(id)?.items.find(x => x.sampleId === sampleId);
    if (it) { it.slot = slot; bus.dirty = true; }
  },
  /** AUTO ▾: Modus wählen und alle festen Slots verwerfen (neu verteilen) */
  setAuto(id: string, mode: AutoMode, startSlot?: number): void {
    const f = this.get(id); if (!f) return;
    f.autoMode = mode;
    if (startSlot) f.startSlot = Math.max(1, Math.min(999, Math.round(startSlot)));
    f.items.forEach(x => { x.slot = null; });
    bus.dirty = true;
  },

  /** Samples der aktuell sichtbaren KO-LAB-Liste (geöffneter Ordner oder alle) */
  visibleSamples(): Sample[] {
    const f = this.open();
    const all = f ? f.items.map(x => STATE.samples.find(s => s.id === x.sampleId)).filter((s): s is Sample => !!s) : STATE.samples;
    const q = this.query.trim().toLowerCase();
    const out = all.filter(s => this.inCat(s) && (!q || s.name.toLowerCase().includes(q)));
    if (f || this.sort === 'list') return out;
    const key = this.sort;
    return out.slice().sort((a, b) => key === 'name' ? a.name.localeCompare(b.name, 'de', { numeric: true })
      : key === 'new' ? (b.createdAt || 0) - (a.createdAt || 0) : b.buffer.duration - a.buffer.duration);
  },

  /**
   * Ziel-Slots eines Ordners. Feste Slots zuerst reservieren, dann AUTO verteilen:
   * cat = nächster freier Slot der Kategorie des Samples (ohne Kategorie → USER 1), seq = fortlaufend ab startSlot.
   * „Frei“ heißt: von keinem anderen Sample dieses Ordners belegt (der K.O. II wird erst beim Laden verglichen).
   */
  slots(f: Folder): FolderSlot[] {
    const rows: FolderSlot[] = [];
    const used = new Set<number>();
    for (const item of f.items) {
      const smp = STATE.samples.find(s => s.id === item.sampleId);
      if (!smp) continue;
      rows.push({ item, smp, slot: item.slot, auto: item.slot == null, issue: '' });
      if (item.slot != null && item.slot >= 1 && item.slot <= 999) used.add(item.slot);
    }
    let seq = f.startSlot;
    const next = new Map<string, number>();
    for (const r of rows) {
      if (!r.auto) continue;
      if (f.autoMode === 'seq') {
        while (seq <= 999 && used.has(seq)) seq++;
        r.slot = seq <= 999 ? seq++ : null;
      } else {
        const cat = PLAN.byId(r.smp.category) || PLAN.fallback();
        let s = next.get(cat.id) ?? cat.from;
        while (s <= cat.to && used.has(s)) s++;
        r.slot = s <= cat.to ? s : null;
        next.set(cat.id, s + 1);
      }
      if (r.slot != null) used.add(r.slot);
      else r.issue = 'full';
    }
    const count = new Map<number, number>();
    rows.forEach(r => { if (r.slot != null) count.set(r.slot, (count.get(r.slot) || 0) + 1); });
    for (const r of rows) {
      if (r.issue) continue;
      if (r.slot == null || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > 999) r.issue = 'range';
      else if ((count.get(r.slot) || 0) > 1) r.issue = 'dup';
    }
    return rows;
  },
};
