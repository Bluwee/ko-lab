/* =====================================================================
   1-KLICK-EXPORT IN ORDNER (File System Access API, Handle in IndexedDB)
   Fallback (Android/Firefox/Safari): normale WAV-/ZIP-Downloads.
   ===================================================================== */
import { getRender } from '../audio/render';
import { encodeWav, exportName } from '../audio/wav';
import { bus, status } from '../state/bus';
import { STATE, current } from '../state/store';
import { exportBatch, exportCurrent, setBusy } from './actions';
import { $ } from './dom';

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o: { id?: string; mode?: string; startIn?: string }) => Promise<DirHandle> };

const IDB = {
  db(): Promise<IDBDatabase> {
    return new Promise((res, rej) => {
      const r = indexedDB.open('ko-lab', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  },
  async get<T>(k: string): Promise<T | undefined> {
    const d = await this.db();
    return new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); });
  },
  async set(k: string, v: unknown): Promise<void> {
    const d = await this.db();
    return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  },
};

export const FOLDER = {
  handle: null as DirHandle | null,
  supported: typeof (window as PickerWindow).showDirectoryPicker === 'function',

  async init(): Promise<void> {
    if (this.supported) { try { const h = await IDB.get<DirHandle>('folder'); if (h && h.kind === 'directory') this.handle = h; } catch { /* ok */ } }
    this.info();
  },
  info(): void {
    const el = $('#folderInfo'), b = $('#btnLinkFolder');
    if (!this.supported) {
      el.textContent = 'ORDNER-EXPORT BRAUCHT CHROME/EDGE AUF DESKTOP · HIER SPEICHERN „SAVE TO FOLDER“-TASTEN ALS NORMALER WAV-/ZIP-DOWNLOAD';
      b.textContent = 'LINK FOLDER · HIER NICHT VERFÜGBAR';
      return;
    }
    el.textContent = this.handle ? `ORDNER: ${this.handle.name} · 1-KLICK-SPEICHERN OHNE DIALOG` : 'KEIN ORDNER VERKNÜPFT · Z. B. ABLETON „USER LIBRARY/SAMPLES“';
    b.classList.toggle('linked', !!this.handle);
    b.textContent = this.handle ? `ORDNER: ${this.handle.name.toUpperCase()} · ÄNDERN` : 'LINK FOLDER · ORDNER VERKNÜPFEN';
  },
  async link(): Promise<boolean> {
    if (!this.supported) { status('ORDNER-VERKNÜPFUNG HIER NICHT UNTERSTÜTZT → EXPORT .WAV / ZIP NUTZEN', 'err', 5000); return false; }
    try {
      const h = await (window as PickerWindow).showDirectoryPicker!({ id: 'kolab-export', mode: 'readwrite', startIn: 'music' });
      this.handle = h;
      try { await IDB.set('folder', h); } catch { /* ok */ }
      this.info(); status('ORDNER VERKNÜPFT: ' + h.name.toUpperCase(), 'ok');
      return true;
    } catch (e) {
      const err = e as DOMException;
      if (err.name !== 'AbortError') status('ORDNER-AUSWAHL NICHT MÖGLICH: ' + (err.message || err.name), 'err', 5000);
      return false;
    }
  },
  async ready(): Promise<boolean> {
    if (!this.handle && !(await this.link())) return false;
    try {
      const o = { mode: 'readwrite' as const };
      if ((await this.handle!.queryPermission(o)) === 'granted' || (await this.handle!.requestPermission(o)) === 'granted') return true;
    } catch { /* ok */ }
    status('KEINE SCHREIBERLAUBNIS FÜR DEN ORDNER', 'err', 4000);
    return false;
  },
  async unique(name: string): Promise<string> {
    const base = name.replace(/\.wav$/i, '');
    let n = name, k = 2;
    for (; ;) { try { await this.handle!.getFileHandle(n); n = `${base}_${k++}.wav`; } catch { return n; } }
  },
  async write(blob: Blob, name: string): Promise<string> {
    const fname = await this.unique(name);
    const fh = await this.handle!.getFileHandle(fname, { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
    return fname;
  },
  async saveCurrent(): Promise<void> {
    if (!this.supported) return exportCurrent();
    const smp = current(); if (!smp || STATE.busy) return;
    if (!(await this.ready())) return;
    setBusy(true);
    try {
      status('RENDER …', 'busy', 0);
      const r = await getRender(smp);
      const fn = await this.write(encodeWav(r.channels, r.sampleRate), exportName(smp));
      status(`GESPEICHERT → ${this.handle!.name}/${fn}`, 'ok', 6000);
    } catch (e) { console.error(e); status('SPEICHERN FEHLGESCHLAGEN: ' + ((e as Error).message || e), 'err', 8000); }
    finally { setBusy(false); }
  },
  async saveAll(): Promise<void> {
    if (!this.supported) return exportBatch();
    if (!STATE.samples.length || STATE.busy) return;
    if (!(await this.ready())) return;
    setBusy(true);
    const used = new Set<string>(), n = STATE.samples.length;
    try {
      for (let i = 0; i < n; i++) {
        const smp = STATE.samples[i];
        status(`RENDER ${i + 1}/${n} · ${smp.name}`, 'busy', 0);
        const r = await getRender(smp);
        await this.write(encodeWav(r.channels, r.sampleRate), exportName(smp, used));
        bus.dirty = true;
      }
      status(`${n} WAVS GESPEICHERT → ${this.handle!.name}`, 'ok', 6000);
    } catch (e) { console.error(e); status('SPEICHERN FEHLGESCHLAGEN: ' + ((e as Error).message || e), 'err', 8000); }
    finally { setBusy(false); }
  },
};
