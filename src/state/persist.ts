/* =====================================================================
   PERSISTENZ (Runde 10.4) – Samples, Ordner und Slot-Plan überstehen Neuladen und Browser-Neustart.
   · samples (Metadaten, klein, bei jeder Änderung entprellt 500 ms) · sources (Audio, einmal je Sample)
   · Quelle: Original-Datei wie importiert (Blob) · Starter-Kit nur als Kennung (prozedural neu erzeugt) ·
     sonst PCM-Float32 aus dem Puffer (Aufnahmen, Bounces, Slices, Zurückgeholtes) – verlustfrei, ohne Dekoder.
   · Entfernte Samples bleiben 8 s im Papierkorb (RÜCKGÄNGIG), erst danach wird gelöscht.
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { renderStarterKit } from '../audio/starterKit';
import { bus, status } from './bus';
import { DB, STORAGE } from './db';
import { LIBRARY, type Folder } from './library';
import { PLAN } from './slotPlan';
import { STATE, type ChopState, type PadParams, type Range, type Sample } from './store';
import type { Settings } from './settings';

interface SampleRec {
  id: number; order: number; name: string; category: string | null;
  settings: Settings; preset: number | null; presetDirty: boolean;
  pad: PadParams | null; manualTrim: Range | null; loop: boolean; chop: ChopState | null; createdAt: number;
  src: 'file' | 'kit' | 'pcm'; kitKey?: string; srcHash?: string; srcRate?: number;
}
type SourceRec = { kind: 'file'; blob: Blob } | { kind: 'pcm'; rate: number; ch: number; length: number; data: Blob };

/** Papierkorb: IDs, die gerade entfernt wurden, aber noch per RÜCKGÄNGIG zurückkommen können */
export const TRASH = new Set<number>();

function toRec(s: Sample, order: number): SampleRec {
  const src = s.source?.kind === 'kit' ? 'kit' : s.source?.kind === 'file' ? 'file' : 'pcm';
  return {
    id: s.id, order, name: s.name, category: s.category ?? null,
    settings: s.settings, preset: s.preset, presetDirty: s.presetDirty,
    pad: s.pad || null, manualTrim: s.manualTrim, loop: !!s.loop, chop: s.chop || null, createdAt: s.createdAt || 0,
    src, kitKey: s.source?.kind === 'kit' ? s.source.key : undefined,
    srcHash: s._srcHash, srcRate: s._srcHash ? s.buffer.sampleRate : undefined,
  };
}
function toSource(s: Sample): SourceRec | null {
  if (s.source?.kind === 'kit') return null;
  if (s.source?.kind === 'file') return { kind: 'file', blob: s.source.blob };
  const b = s.buffer, chans: Float32Array[] = [];
  for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c));
  return { kind: 'pcm', rate: b.sampleRate, ch: b.numberOfChannels, length: b.length, data: new Blob(chans as BlobPart[]) };
}

export const PERSIST = {
  /** Laden abgeschlossen und DB verfügbar → Änderungen werden gespeichert */
  ready: false,
  loading: true,
  failed: false,
  pending: false,
  saving: false,
  again: false,
  timer: 0 as ReturnType<typeof setTimeout> | 0,
  saved: new Map<number, string>(),
  srcSaved: new Set<number>(),
  foldersSaved: new Map<string, string>(),
  nextIdSaved: 0,

  /** Beim Start, vor dem ersten Rendern der Liste. Rückgabe first = allererster Start (→ Starter-Kit) */
  async load(): Promise<{ first: boolean; count: number }> {
    let first = true, count = 0;
    try {
      await PLAN.load();
      const [recs, folders, nextId, seeded] = await Promise.all([
        DB.all<SampleRec>('samples'), DB.all<Folder>('folders'), DB.get<number>('kv', 'nextId'), DB.get<boolean>('kv', 'seeded'),
      ]);
      const list = recs.map(r => r.value).sort((a, b) => a.order - b.order);
      // IDs sofort reservieren: Importe während des Ladens bekommen keine doppelte ID
      STATE.nextId = Math.max(STATE.nextId, nextId || 0, ...list.map(r => r.id + 1));
      const ctx = ENGINE.init();
      let kit: Map<string, AudioBuffer> | null = null;
      const loaded: Sample[] = [], fails: string[] = [];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (list.length > 3) status(`BIBLIOTHEK LADEN ${i + 1}/${list.length} · ${r.name}`, 'busy', 0);
        try {
          let buffer: AudioBuffer | undefined;
          let source: Sample['source'];
          if (r.src === 'kit') {
            kit ??= new Map((await renderStarterKit(ctx.sampleRate)).map(k => [k.name, k.buffer]));
            buffer = kit.get(r.kitKey || '');
            source = { kind: 'kit', key: r.kitKey || '' };
          } else {
            const src = await DB.get<SourceRec>('sources', r.id);
            if (src?.kind === 'file') { buffer = await ctx.decodeAudioData(await src.blob.arrayBuffer()); source = { kind: 'file', blob: src.blob }; }
            else if (src?.kind === 'pcm') {
              const all = new Float32Array(await src.data.arrayBuffer());
              buffer = new AudioBuffer({ numberOfChannels: src.ch, length: src.length, sampleRate: src.rate });
              for (let c = 0; c < src.ch; c++) buffer.copyToChannel(all.subarray(c * src.length, (c + 1) * src.length), c);
            }
          }
          if (!buffer) throw new Error('Quelle fehlt');
          const smp: Sample = {
            id: r.id, name: r.name, buffer, settings: r.settings, preset: r.preset, presetDirty: r.presetDirty,
            manualTrim: r.manualTrim, analysis: null, loop: r.loop || undefined, pad: r.pad || undefined,
            chop: r.chop || undefined, category: r.category, createdAt: r.createdAt, source,
            _srcHash: r.srcHash && r.srcRate === buffer.sampleRate ? r.srcHash : undefined,
          };
          loaded.push(smp);
          this.saved.set(smp.id, JSON.stringify(toRec(smp, loaded.length - 1)));
          this.srcSaved.add(smp.id);
        } catch (e) { console.warn('[KO-LAB] Sample nicht ladbar', r.name, e); fails.push(r.name); }
      }
      STATE.samples.splice(0, 0, ...loaded);
      LIBRARY.folders = folders.map(f => f.value);
      for (const f of LIBRARY.folders) this.foldersSaved.set(f.id, JSON.stringify(f));
      LIBRARY.prune(new Set(STATE.samples.map(s => s.id)));
      count = loaded.length;
      first = !seeded && !list.length;
      if (!seeded) void DB.put('kv', 'seeded', true).catch(() => { /* ok */ });
      this.nextIdSaved = nextId || 0;
      this.ready = true;
      if (fails.length) status(`${count} SAMPLES GELADEN · ${fails.length} NICHT LESBAR: ${fails.slice(0, 3).join(', ')}`, 'err', 8000);
      else if (count) status(`BIBLIOTHEK · ${count} SAMPLES · ${LIBRARY.folders.length} ORDNER`, 'ok', 3000);
    } catch (e) {
      console.warn('[KO-LAB] Speicher im Browser nicht verfügbar', e);
      this.failed = true;
    }
    this.loading = false;
    bus.dirty = true;
    addEventListener('pagehide', () => { void this.save(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void this.save(); });
    return { first, count };
  },

  /** Nach jeder UI-Änderung aufgerufen (bus.dirty) – entprellt 500 ms */
  schedule(): void {
    if (!this.ready) return;
    const now = Date.now();
    if (!this.pending) this.pendingSince = now;
    this.pending = true;
    if (this.timer) clearTimeout(this.timer);
    // Dauernde Änderungen (Upload, Knob-Drehen) dürfen das Speichern nicht endlos aufschieben → spätestens nach 2 s
    if (now - this.pendingSince > 2000) { this.timer = 0; void this.save(); return; }
    this.timer = setTimeout(() => { this.timer = 0; void this.save(); }, 500);
  },
  pendingSince: 0,
  /** Ungesicherte Änderungen (für beforeunload) */
  unsaved(): boolean { return this.ready ? this.pending : (!this.loading && STATE.samples.length > 0); },

  async save(): Promise<void> {
    if (!this.ready) return;
    if (this.saving) { this.again = true; return; }
    this.saving = true; this.pending = false; this.again = false;
    try {
      const live = new Set(STATE.samples.map(s => s.id)), keep = new Set([...live, ...TRASH]);
      const ops: Array<{ key: number; value?: unknown; del?: boolean }> = [];
      STATE.samples.forEach((s, i) => {
        const json = JSON.stringify(toRec(s, i));
        if (this.saved.get(s.id) !== json) { ops.push({ key: s.id, value: JSON.parse(json) }); this.saved.set(s.id, json); }
      });
      const gone = [...this.saved.keys()].filter(id => !keep.has(id));
      gone.forEach(id => { ops.push({ key: id, del: true }); this.saved.delete(id); });
      if (ops.length) { void STORAGE.ask(); await DB.batch('samples', ops); }
      for (const s of STATE.samples) {
        if (this.srcSaved.has(s.id)) continue;
        const src = toSource(s);
        if (src) await DB.put('sources', s.id, src);
        this.srcSaved.add(s.id);
      }
      if (gone.length) { await DB.batch('sources', gone.map(id => ({ key: id, del: true }))); gone.forEach(id => this.srcSaved.delete(id)); }
      // Ordner (endgültig entfernte Samples vorher herausnehmen)
      LIBRARY.prune(keep);
      const fops: Array<{ key: string; value?: unknown; del?: boolean }> = [];
      const fl = new Set(LIBRARY.folders.map(f => f.id));
      for (const f of LIBRARY.folders) {
        const json = JSON.stringify(f);
        if (this.foldersSaved.get(f.id) !== json) { fops.push({ key: f.id, value: JSON.parse(json) }); this.foldersSaved.set(f.id, json); }
      }
      for (const id of [...this.foldersSaved.keys()]) if (!fl.has(id)) { fops.push({ key: id, del: true }); this.foldersSaved.delete(id); }
      await DB.batch('folders', fops);
      if (STATE.nextId !== this.nextIdSaved) { await DB.put('kv', 'nextId', STATE.nextId); this.nextIdSaved = STATE.nextId; }
    } catch (e) {
      console.warn('[KO-LAB] Speichern fehlgeschlagen', e);
      status('SPEICHERN IM BROWSER FEHLGESCHLAGEN · SPEICHER VOLL? (⚙ → APP)', 'err', 6000);
      this.saved.clear(); this.foldersSaved.clear();   // beim nächsten Mal alles neu schreiben
    } finally {
      this.saving = false;
      if (this.again) this.schedule();
    }
  },
};
