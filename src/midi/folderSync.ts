/* =====================================================================
   ORDNER AUF DEN K.O. II LADEN (Runde 10.2) – wie ein Preset/Kit-Wechsel, nie ungefragt destruktiv
   1. Plan: Ziel-Slots aus dem Ordner (LIBRARY.slots)
   2. Abgleich mit der Geräte-Karte: UNVERÄNDERT (gleicher Inhalt) · ERSETZT (KO-LAB-eigen) · NEU (leer) ·
      FREMD (Werk/am Gerät aufgenommen → wird vorher nach KO-LAB gesichert)
   3. Optional: Reste des vorherigen Ordners löschen (nur Slots, die KO-LAB selbst für einen ANDEREN Ordner schrieb)
   4. Ausführen seriell in EINEM KO2.run: sichern → hochladen → löschen; ABBRECHEN wirkt zwischen zwei Samples.
   Nur /sounds – Projekte werden nie gelesen oder geschrieben.
   ===================================================================== */
import { hashOf } from '../audio/render';
import { bus, status } from '../state/bus';
import { LIBRARY, type Folder } from '../state/library';
import type { Sample } from '../state/store';
import { DEVMAP } from './deviceMap';
import { KO2 } from './ko2Device';
import { THROUGHPUT, renderKey, slotHash } from './ko2Render';
import type { Ko2Slot } from './ko2Sysex';

export type SyncKind = 'new' | 'replace' | 'foreign' | 'same';
export const SYNC_LBL: Record<SyncKind, string> = { new: 'NEU', replace: 'ERSETZT', foreign: 'FREMD', same: 'UNVERÄNDERT' };
export interface SyncItem { smp: Sample; slot: number; kind: SyncKind; prev: Ko2Slot | null }
export interface SyncPlan {
  folder: Folder; items: SyncItem[];
  /** Slots, die KO-LAB für einen anderen Ordner geschrieben hat und die jetzt frei werden */
  rest: number[];
  errors: string[];
  count: Record<SyncKind, number>;
  bytes: number;
}
export interface SyncResult { uploaded: number; saved: number; deleted: number; aborted: boolean; failed: boolean }

const dateDe = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

export const SYNC = {
  running: false,
  abort: false,

  /** Plan bauen und mit dem K.O. II abgleichen (kein Gerätezugriff – nur Liste + Geräte-Karte) */
  async plan(f: Folder): Promise<SyncPlan> {
    await DEVMAP.ensure();
    const rows = LIBRARY.slots(f), errors: string[] = [];
    const bad = rows.filter(r => r.issue);
    if (!rows.length) errors.push('DER ORDNER IST LEER');
    for (const r of bad.slice(0, 4)) {
      errors.push(r.issue === 'dup' ? `SLOT ${r.slot} DOPPELT (${r.smp.name})` : r.issue === 'full' ? `KEIN FREIER SLOT FÜR ${r.smp.name}` : `SLOT AUSSERHALB 1–999 (${r.smp.name})`);
    }
    const items: SyncItem[] = [];
    const count: Record<SyncKind, number> = { new: 0, replace: 0, foreign: 0, same: 0 };
    let bytes = 0;
    const rate = KO2.uploadRate;
    for (const r of rows) {
      if (r.issue || r.slot == null) continue;
      const prev = KO2.occupied(r.slot), ours = DEVMAP.ours(r.slot);
      let kind: SyncKind = !prev ? 'new' : ours ? 'replace' : 'foreign';
      if (ours && ours.hash === slotHash(await renderKey(r.smp, rate), r.smp)) kind = 'same';
      items.push({ smp: r.smp, slot: r.slot, kind, prev });
      count[kind]++;
      if (kind !== 'same') bytes += estBytes(r.smp, rate);
    }
    const target = new Set(items.map(x => x.slot));
    const rest = Object.keys(DEVMAP.map).map(Number)
      .filter(s => !target.has(s) && DEVMAP.ours(s) && DEVMAP.map[s].folderId && DEVMAP.map[s].folderId !== f.id).sort((a, b) => a - b);
    return { folder: f, items, rest, errors, count, bytes };
  },

  /** Geschätzte Dauer in Sekunden (gemessener Durchsatz; Fremd-Sicherung = Lesen ≈ Schreiben) */
  seconds(p: SyncPlan, cleanup: boolean): number {
    const read = p.items.filter(x => x.kind === 'foreign').reduce((a, x) => a + (x.prev?.bytes || 0), 0);
    return Math.max(1, Math.round((p.bytes + read) / THROUGHPUT.bps() + p.items.length * 0.4 + (cleanup ? p.rest.length * 0.3 : 0)));
  },

  /** Ausführen (seriell über KO2.run). Fremde zuerst sichern, dann laden, dann Reste löschen. */
  async run(p: SyncPlan, cleanup: boolean): Promise<SyncResult> {
    const res: SyncResult = { uploaded: 0, saved: 0, deleted: 0, aborted: false, failed: false };
    if (this.running) return res;
    this.running = true; this.abort = false;
    const todo = p.items.filter(x => x.kind !== 'same');
    const foreign = todo.filter(x => x.kind === 'foreign');
    const steps = foreign.length + todo.length + (cleanup ? p.rest.length : 0);
    let step = 0;
    const r = await KO2.run('ORDNER LADEN', async c => {
      // 1. Fremde Samples sichern (Werk / am Gerät aufgenommen) – sonst gingen sie verloren
      if (foreign.length) {
        const bf = LIBRARY.create(`GESICHERT VOM K.O. II · ${dateDe()}`, [], { backup: true, autoMode: 'seq', startSlot: foreign[0].slot });
        for (const x of foreign) {
          if (this.abort) { res.aborted = true; return; }
          const smp = await KO2.fetchSlot(c, x.slot, step++, steps);
          if (!smp) throw new Error(`SLOT ${x.slot} NICHT LESBAR – LADEN ABGEBROCHEN, NICHTS ÜBERSCHRIEBEN`);
          LIBRARY.add(bf.id, [smp.id]);
          LIBRARY.setSlot(bf.id, smp.id, x.slot);   // Sicherung kennt ihren alten Platz → zurückladen per Doppelklick
          res.saved++;
        }
      }
      // 2. Hochladen
      for (const x of todo) {
        if (this.abort) { res.aborted = true; return; }
        await KO2.uploadOne(c, x.smp, x.slot, p.folder.id, step++, steps);
        res.uploaded++;
      }
      // Unveränderte Slots gehören ab jetzt zu diesem Ordner
      for (const x of p.items) if (x.kind === 'same') { const m = DEVMAP.map[x.slot]; if (m) { m.folderId = p.folder.id; m.sh = hashOf(x.smp); } }
      DEVMAP.save();
      // 3. Reste des vorherigen Ordners
      if (cleanup) for (const s of p.rest) {
        if (this.abort) { res.aborted = true; return; }
        KO2.progress = { label: `LÖSCHE SLOT ${s}`, frac: step++ / steps }; bus.dirty = true;
        await c.deleteSound(s);
        KO2.names.delete(s); KO2.waves.delete(s); DEVMAP.drop(s);
        res.deleted++;
      }
      DEVMAP.save();
    });
    // Liste ist maßgeblich – auch nach Abbruch/Fehler neu lesen
    if (KO2.state === 'ready') await KO2.refresh();
    DEVMAP.save();
    res.failed = r === null && !res.aborted && KO2.state !== 'ready';
    this.running = false; this.abort = false;
    bus.dirty = true;
    return res;
  },

  /** Liegt der Ordner (in diesem Stand) gerade auf dem K.O. II? – synchron, für den Punkt am Ordner */
  onDevice(f: Folder): boolean {
    if (!KO2.slots.length || !f.items.length) return false;
    const rows = LIBRARY.slots(f);
    return rows.length > 0 && rows.every(r => {
      if (r.issue || r.slot == null) return false;
      const m = DEVMAP.ours(r.slot);
      return !!m && m.sampleId === r.smp.id && m.folderId === f.id && m.sh === hashOf(r.smp);
    });
  },
};

/** Geschätzte Upload-Größe (Analyse vorhanden → exakt, sonst Länge × Kanäle) */
function estBytes(s: Sample, rate: number): number {
  const a = s.analysis;
  if (a) return Math.round((a.bytes - 44) * rate / s.settings.workshop.rate);
  const ch = s.settings.workshop.channel === 'stereo' && s.buffer.numberOfChannels > 1 ? 2 : 1;
  return Math.round(s.buffer.duration * rate * ch * 2);
}
