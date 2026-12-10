/* =====================================================================
   INDEXEDDB `ko-lab` (Runde 10, Version 2) – dauerhafter Speicher im Browser (auch Android-Tablet)
   Stores: kv (seit v1: Export-Ordner-Handle, Zähler, Flags) · samples (Metadaten) · sources (Audio-Quellen)
           folders · slotPlan · renders (Upload-Render-Cache) · device (Geräte-Karte je K.O. II)
   Alle Schlüssel liegen außerhalb der Werte (out-of-line). Fehler werden geschluckt → App läuft auch ohne DB.
   ===================================================================== */

export const DB_NAME = 'ko-lab';
export const DB_VERSION = 2;
export type StoreName = 'kv' | 'samples' | 'sources' | 'folders' | 'slotPlan' | 'renders' | 'device';
const STORES: StoreName[] = ['kv', 'samples', 'sources', 'folders', 'slotPlan', 'renders', 'device'];

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise<IDBDatabase>((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('IndexedDB fehlt')); return; }
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    r.onsuccess = () => {
      const d = r.result;
      d.onversionchange = () => { d.close(); dbp = null; };   // neuere Version in anderem Tab → freigeben
      res(d);
    };
    r.onerror = () => { dbp = null; rej(r.error); };
    r.onblocked = () => console.warn('[KO-LAB] IndexedDB-Upgrade wartet auf andere Tabs');
  });
  return dbp;
}

const done = (t: IDBTransaction) => new Promise<void>((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });

export const DB = {
  get available(): boolean { return typeof indexedDB !== 'undefined'; },

  async get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
    const d = await open();
    return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); });
  },
  async put(store: StoreName, key: IDBValidKey, value: unknown): Promise<void> {
    const d = await open();
    const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(value, key);
    return done(t);
  },
  async del(store: StoreName, key: IDBValidKey): Promise<void> {
    const d = await open();
    const t = d.transaction(store, 'readwrite'); t.objectStore(store).delete(key);
    return done(t);
  },
  /** Mehrere Schreib-/Löschvorgänge in EINER Transaktion */
  async batch(store: StoreName, ops: Array<{ key: IDBValidKey; value?: unknown; del?: boolean }>): Promise<void> {
    if (!ops.length) return;
    const d = await open();
    const t = d.transaction(store, 'readwrite'), os = t.objectStore(store);
    for (const o of ops) { if (o.del) os.delete(o.key); else os.put(o.value, o.key); }
    return done(t);
  },
  /** Alle Einträge (Schlüssel + Wert) – nur für kleine Stores (samples, folders), nie für renders/sources */
  async all<T>(store: StoreName): Promise<Array<{ key: IDBValidKey; value: T }>> {
    const d = await open();
    return new Promise((res, rej) => {
      const out: Array<{ key: IDBValidKey; value: T }> = [];
      const q = d.transaction(store).objectStore(store).openCursor();
      q.onsuccess = () => { const c = q.result; if (!c) { res(out); return; } out.push({ key: c.key, value: c.value as T }); c.continue(); };
      q.onerror = () => rej(q.error);
    });
  },
  async keys(store: StoreName): Promise<IDBValidKey[]> {
    const d = await open();
    return new Promise((res, rej) => { const q = d.transaction(store).objectStore(store).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  },
};

/** Speicher dauerhaft anfragen (einmal) und Belegung lesen – für das System-Panel */
export const STORAGE = {
  asked: false,
  persisted: null as boolean | null,
  usage: 0, quota: 0,
  async ask(): Promise<void> {
    if (this.asked || !navigator.storage) return;
    this.asked = true;
    try { this.persisted = (await navigator.storage.persisted?.()) || (await navigator.storage.persist?.()) || false; } catch { /* ok */ }
  },
  async estimate(): Promise<void> {
    try {
      const e = await navigator.storage?.estimate?.();
      if (e) { this.usage = e.usage || 0; this.quota = e.quota || 0; }
      if (this.persisted === null) this.persisted = (await navigator.storage?.persisted?.()) ?? null;
    } catch { /* ok */ }
  },
};
