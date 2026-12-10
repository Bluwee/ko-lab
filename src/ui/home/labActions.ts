/* =====================================================================
   STARTSEITE · AKTIONEN FÜR KO-LAB-SAMPLES (Runde 10.1)
   IN ORDNER ▾ · UMBENENNEN (1: in der Zeile, mehrere: Muster `Präfix_##`) · KATEGORIE ▾ · BEARBEITEN ·
   DUPLIZIEREN · EXPORTIEREN · ENTFERNEN (Rückfrage + 8 s RÜCKGÄNGIG) bzw. AUS ORDNER NEHMEN (Ordner geöffnet).
   Dieselben Aktionen als Menü per Rechtsklick/langes Drücken auf eine Zeile.
   ===================================================================== */
import { bus, status } from '../../state/bus';
import { LIBRARY, type FolderItem } from '../../state/library';
import { PERSIST, TRASH } from '../../state/persist';
import { PLAN } from '../../state/slotPlan';
import { STATE, uniqueName, type Sample } from '../../state/store';
import { clone } from '../../state/settings';
import { exportSamples, removeSample, selectSample, setTab } from '../actions';
import { menu, type MenuItem } from '../components';
import { DEVICEUI } from '../device';
import { $ } from '../dom';
import { LABLIST } from './labList';
import { H } from './model';
import { VOICES } from './voices';

interface Trashed { smp: Sample; index: number; folders: Array<{ fid: string; pos: number; item: FolderItem }> }
const UNDO_MS = 8000;

export const LABACT = {
  undo: null as { items: Trashed[]; timer: ReturnType<typeof setTimeout> } | null,

  build(): void {
    $('#labFolder').addEventListener('click', e => this.toFolder(e.currentTarget as HTMLElement));
    $('#labRename').addEventListener('click', () => this.rename());
    $('#labCat').addEventListener('click', e => this.category(e.currentTarget as HTMLElement));
    $('#labEdit').addEventListener('click', () => this.edit());
    $('#labDup').addEventListener('click', () => this.duplicate());
    $('#labExport').addEventListener('click', () => { void exportSamples(this.samples()); });
    $('#labRemove').addEventListener('click', () => this.remove());
    $('#labMore').addEventListener('click', e => this.menu(e.currentTarget as HTMLElement, true));
    $('#undoBtn').addEventListener('click', () => this.restore());
  },

  /** ALLE markierten Samples (auch durch Reiter/Suche gerade ausgeblendete), sichtbare zuerst in Listen-Reihenfolge */
  samples(): Sample[] {
    const vis = LIBRARY.visibleSamples().filter(s => DEVICEUI.src.set.has(s.id)), seen = new Set(vis.map(s => s.id));
    return [...vis, ...STATE.samples.filter(s => DEVICEUI.src.set.has(s.id) && !seen.has(s.id))];
  },

  /** Aktionsmenü (MEHR ▾ bzw. Rechtsklick) */
  menu(at: HTMLElement | { x: number; y: number }, more = false): void {
    const n = this.samples().length, f = LIBRARY.open();
    if (!n) return;
    const items: MenuItem[] = [
      { label: 'IN ORDNER …', onClick: () => this.toFolder(at) },
      { label: 'UMBENENNEN', hint: n > 1 ? 'MUSTER' : 'F2', onClick: () => this.rename() },
      { label: 'KATEGORIE …', onClick: () => this.category(at) },
      { label: 'BEARBEITEN', onClick: () => this.edit() },
      { label: 'DUPLIZIEREN', onClick: () => this.duplicate() },
      { label: n > 1 ? 'EXPORTIEREN (ZIP)' : 'EXPORTIEREN (WAV)', onClick: () => { void exportSamples(this.samples()); } },
      { sep: true, label: '' },
      { label: f ? 'AUS ORDNER NEHMEN' : 'ENTFERNEN', hint: 'ENTF', onClick: () => this.remove() },
    ];
    // MEHR ▾ zeigt nur, was in der schmalen Leiste fehlt; Rechtsklick zeigt alles
    menu(at, more ? items.slice(0, 6).filter(i => !/^(UMBENENNEN|EXPORTIEREN|KATEGORIE)/.test(i.label)) : items, `${n} MARKIERT`);
  },

  toFolder(at: HTMLElement | { x: number; y: number }): void {
    const ids = this.samples().map(s => s.id);
    if (!ids.length) return;
    const items: MenuItem[] = LIBRARY.sorted().filter(f => !f.backup || f.id === LIBRARY.openId).map(f => ({
      label: f.name.toUpperCase(), hint: String(f.items.length), disabled: f.id === LIBRARY.openId,
      onClick: () => { const k = LIBRARY.add(f.id, ids); status(k ? `${k} IN ORDNER „${f.name.toUpperCase()}“` : 'SCHON IM ORDNER', 'ok', 3000); },
    }));
    if (items.length) items.push({ sep: true, label: '' });
    items.push({ label: 'NEUER ORDNER AUS AUSWAHL …', onClick: () => this.newFolder(ids) });
    menu(at, items, 'IN ORDNER');
  },
  newFolder(ids: number[]): void {
    const name = window.prompt('Name des neuen Ordners:', 'Neuer Ordner');
    if (!name || !name.trim()) return;
    const f = LIBRARY.create(name.trim(), ids);
    LIBRARY.setCat('');   // sonst blendet ein Reiter einen Teil des neuen Ordners aus
    LIBRARY.setOpen(f.id);
    DEVICEUI.src.clear();
    status(`ORDNER „${f.name.toUpperCase()}“ ANGELEGT · ${f.items.length} SAMPLES · DOPPELKLICK LÄDT IHN AUF DEN K.O. II`, 'ok', 6000);
  },

  rename(): void {
    const list = this.samples();
    if (!list.length) return;
    if (list.length === 1) { LABLIST.startEdit(list[0].id); return; }
    const base = list[0].name.replace(/[_\s-]*\d+$/, '') || 'SAMPLE';
    const pat = window.prompt(`${list.length} Samples umbenennen – Muster (## = Nummer):`, `${base}_##`);
    if (!pat || !pat.trim()) return;
    const m = /#+/.exec(pat), width = m ? Math.max(2, m[0].length) : 2;
    list.forEach((s, i) => {
      const num = String(i + 1).padStart(width, '0');
      s.name = uniqueName(m ? pat.trim().replace(/#+/, num) : `${pat.trim()}_${num}`, s);
    });
    status(`${list.length} SAMPLES UMBENANNT`, 'ok', 2500);
    bus.dirty = true;
  },

  category(at: HTMLElement | { x: number; y: number }): void {
    const list = this.samples();
    if (!list.length) return;
    const one = list.every(s => s.category === list[0].category) ? list[0].category ?? null : undefined;
    const set = (id: string | null) => this.applyCat(list.map(s => s.id), id);
    menu(at, [
      ...PLAN.cats.map(c => ({ label: c.name, hint: `${c.from}–${c.to}`, on: one === c.id, onClick: () => set(c.id) })),
      { sep: true, label: '' },
      { label: 'UNSORTIERT', hint: 'LADEN → ' + PLAN.fallback().name, on: one === null, onClick: () => set(null) },
    ], 'KATEGORIE');
  },

  /**
   * Kategorie für Samples setzen (nur KO-LAB, nichts geht an den K.O. II). Danach Markierung leeren und den Reiter
   * öffnen, in den sie gewandert sind – Menü KATEGORIE ▾ und Ziehen auf einen Reiter enden gleich.
   */
  applyCat(ids: number[], id: string | null): void {
    const c = PLAN.byId(id);
    let n = 0;
    for (const sid of ids) { const s = STATE.samples.find(x => x.id === sid); if (s) { s.category = c?.id; n++; } }
    if (!n) return;
    DEVICEUI.src.clear();
    LIBRARY.setCat(c ? c.id : '_none');
    status(`${n} → ${c ? c.name : 'UNSORTIERT'}`, 'ok', 3000);
    bus.dirty = true;
  },

  edit(): void {
    const s = this.samples()[0]; if (!s) return;
    selectSample(s.id); setTab('prep');
  },

  duplicate(): void {
    const list = this.samples(); if (!list.length) return;
    const f = LIBRARY.open(), made: number[] = [];
    for (const s of list) {
      const c: Sample = {
        id: STATE.nextId++, name: uniqueName(s.name.replace(/_\d+$/, '') + '_2'), buffer: s.buffer, settings: clone(s.settings),
        preset: s.preset, presetDirty: s.presetDirty, manualTrim: s.manualTrim ? { ...s.manualTrim } : null, analysis: null,
        loop: s.loop, pad: s.pad ? { ...s.pad } : undefined, category: s.category, createdAt: Date.now(), source: s.source, _srcHash: s._srcHash,
      };
      STATE.samples.splice(STATE.samples.indexOf(s) + 1, 0, c);
      made.push(c.id);
    }
    if (f) LIBRARY.add(f.id, made);
    DEVICEUI.src.clear(); made.forEach(id => DEVICEUI.src.set.add(id));
    status(`${made.length} DUPLIKAT${made.length > 1 ? 'E' : ''} ANGELEGT`, 'ok', 2500);
    bus.dirty = true;
  },

  /** ENTFERNEN bzw. AUS ORDNER NEHMEN (Ordner geöffnet: Samples bleiben in KO-LAB) */
  remove(): void {
    const list = this.samples(); if (!list.length) return;
    const f = LIBRARY.open();
    if (f) {
      LIBRARY.take(f.id, list.map(s => s.id));
      DEVICEUI.src.clear();
      status(`${list.length} AUS ORDNER „${f.name.toUpperCase()}“ GENOMMEN · IN KO-LAB BLEIBEN SIE`, 'ok', 3500);
      return;
    }
    const n = list.length;
    if (!window.confirm(`${n} Sample${n > 1 ? 's' : ''} aus KO-LAB entfernen? Auf dem K.O. II ändert sich nichts.`)) return;
    this.finish();
    const items: Trashed[] = list.map(smp => ({
      smp, index: STATE.samples.indexOf(smp),
      folders: LIBRARY.folders.flatMap(fo => { const pos = fo.items.findIndex(x => x.sampleId === smp.id); return pos >= 0 ? [{ fid: fo.id, pos, item: fo.items[pos] }] : []; }),
    })).sort((a, b) => a.index - b.index);
    for (const t of items) { TRASH.add(t.smp.id); removeSample(t.smp.id); VOICES.renders.delete(t.smp.id); }
    if (H.sel?.kind === 'lab' && list.some(s => s.id === (H.sel as { id: number }).id)) H.sel = null;
    DEVICEUI.src.clear();
    this.undo = { items, timer: setTimeout(() => this.finish(), UNDO_MS) };
    $('#undoTxt').textContent = `${n} SAMPLE${n > 1 ? 'S' : ''} ENTFERNT`;
    $('#undoBar').hidden = false;
    bus.dirty = true;
  },
  /** RÜCKGÄNGIG: Samples an ihre alte Position, zurück in ihre Ordner */
  restore(): void {
    const u = this.undo; if (!u) return;
    clearTimeout(u.timer); this.undo = null;
    for (const t of u.items) {
      STATE.samples.splice(Math.min(t.index, STATE.samples.length), 0, t.smp);
      TRASH.delete(t.smp.id);
      for (const fo of t.folders) { const f = LIBRARY.get(fo.fid); if (f && !f.items.some(x => x.sampleId === t.smp.id)) f.items.splice(Math.min(fo.pos, f.items.length), 0, fo.item); }
      DEVICEUI.src.set.add(t.smp.id);
    }
    if (STATE.selectedId == null && u.items[0]) selectSample(u.items[0].smp.id);
    $('#undoBar').hidden = true;
    status(`${u.items.length} SAMPLE${u.items.length > 1 ? 'S' : ''} WIEDER DA`, 'ok', 2500);
    bus.dirty = true;
  },
  /** Rückgängig-Fenster vorbei → endgültig (Speicher räumt beim nächsten Sichern auf) */
  finish(): void {
    const u = this.undo; if (!u) return;
    clearTimeout(u.timer); this.undo = null;
    u.items.forEach(t => TRASH.delete(t.smp.id));
    $('#undoBar').hidden = true;
    PERSIST.schedule();
    bus.dirty = true;
  },
};
