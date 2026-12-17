/* =====================================================================
   K.O. II (EP-133) über USB-C SysEx – Protokoll + FILE-Client
   ---------------------------------------------------------------------
   Grundlage: inoffizielle, an echter Hardware (OS 2.5.1) verifizierte Spezifikation
   „ep-series-sysex“ (Kevin Morrill, MIT-Lizenz) – github.com/kmorrill/ep-series-sysex
   sowie die Community-Vorarbeit (ep133-krate, ep133-ppak, ep133-export-to-daw).

   SICHERHEITSREGELN (aus der Spezifikation, NICHT aufweichen):
   · Das FILE-Subsystem ist single-threaded → jede Anfrage läuft über EINE Warteschlange.
   · Statusbyte liegt AUSSERHALB von packed7 → erst Status lesen, dann Rest dekodieren.
   · Debug-Frame (Byte 5 = 0x33) = Firmware-Fehlerschleife → sofort ALLE Dateizugriffe stoppen,
     Nutzer muss das Gerät aus- und einschalten. Kein automatischer Neuversuch.
   · Nie über das Dateiende hinaus lesen; nur exakt die gemeldete Größe.
   · Projekte werden von KO-LAB nicht angefasst – nur die Sample-Bibliothek (/sounds, Slots 1–999).
   ===================================================================== */

export const TE_MANUFACTURER = [0x00, 0x20, 0x76] as const;
export const EP133_PRODUCT = 0x33;
export const CMD_GREET = 0x01;
export const CMD_FILE = 0x05;
const BIT_IS_REQUEST = 0x40;
const BIT_REQUEST_ID_AVAILABLE = 0x20;
const DEBUG_MARKER = 0x33;
export const SOUNDS_NODE = 1000;
/** Dateierzeugung für Sounds: READ|FILE (0x04 allein wird abgelehnt) */
const SOUND_CREATE_FLAGS = 0x05;
const GET_PAGE_BYTES = 324;
const PUT_CHUNK_FALLBACK = 433;
/** Ein Gerät mit 128 MB (aktuelle Hardware); ältere Geräte: 64 MB */
export const KO2_NATIVE_RATE = 46875;
/** Upload-Sampleraten: 46,875 kHz nativ, 32 / 26,25 kHz ab OS 2.5 (Speicher sparen) */
export const KO2_RATES = [46875, 32000, 26250] as const;
export type Ko2Rate = typeof KO2_RATES[number];
/** tool = wie das offizielle Sample-Tool (Kanäle/Rate im PUT, Dateiname = Sample-Name) · legacy = bis v2.10 (alles per META danach) */
export type Ko2UploadMode = 'tool' | 'legacy';
export const ko2RateLabel = (r: number): string => r === 46875 ? '46,875 KHZ' : r === 26250 ? '26,25 KHZ' : (r / 1000).toFixed(0) + ' KHZ';

/* ---------- packed7 ---------- */
/** 8-Bit-Rohdaten → MIDI-taugliche 7-Bit-Gruppen (Flag-Byte + bis zu 7 Datenbytes; Bit 0 = erstes Byte) */
export function pack7(raw: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let o = 0; o < raw.length; o += 7) {
    let flags = 0; const lows: number[] = [];
    for (let b = 0; b < 7 && o + b < raw.length; b++) {
      const v = raw[o + b];
      if (v & 0x80) flags |= 1 << b;
      lows.push(v & 0x7F);
    }
    out.push(flags, ...lows);
  }
  return out;
}
export function unpack7(enc: ArrayLike<number>): number[] {
  const raw: number[] = [];
  let i = 0;
  while (i < enc.length) {
    const flags = enc[i++];
    for (let b = 0; b < 7 && i < enc.length; b++) {
      let v = enc[i++];
      if (flags & (1 << b)) v |= 0x80;
      raw.push(v);
    }
  }
  return raw;
}

/* ---------- Framing ---------- */
export function buildRequest(product: number, requestId: number, command: number, rawPayload: ArrayLike<number>): number[] {
  const id = requestId & 0x0FFF, hi = (id >> 7) & 0x1F, lo = id & 0x7F;
  return [0xF0, ...TE_MANUFACTURER, product, 0x40, (BIT_IS_REQUEST | BIT_REQUEST_ID_AVAILABLE | hi) & 0x7F, lo, command, ...pack7(rawPayload), 0xF7];
}
/** Datenkörper ohne F0/F7 */
const body = (frame: ArrayLike<number>): number[] => {
  const a = Array.from(frame);
  if (a[0] === 0xF0) a.shift();
  if (a[a.length - 1] === 0xF7) a.pop();
  return a;
};
export const isTeFrame = (d: number[]): boolean => d.length >= 5 && d[0] === 0x00 && d[1] === 0x20 && d[2] === 0x76;
export const isDebugFrame = (d: number[]): boolean => isTeFrame(d) && d[4] === DEBUG_MARKER;
const ascii = (bytes: ArrayLike<number>): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i++) { const c = bytes[i]; if (c === 0) break; s += String.fromCharCode(c); }
  return s;
};

export class Ko2Error extends Error {}
/** Firmware-Fehlerschleife: Gerät aus- und einschalten, bevor weitere Dateizugriffe passieren */
export class Ko2DebugFrameError extends Ko2Error {
  constructor(public text: string) { super('K.O. II meldet Firmware-Fehler: ' + text); }
}
/** Saubere Ablehnung (Gerät bleibt gesund) */
export class Ko2RejectError extends Ko2Error {
  constructor(public status: number, public reason: string) { super(`K.O. II lehnt ab (${status}): ${reason}`); }
}

/** Antwort einem Request zuordnen. null = gehört nicht dazu. Wirft bei Debug-Frame. */
export function matchResponse(frame: ArrayLike<number>, requestId: number, command: number): { status: number; payload: number[] } | null {
  const d = body(frame);
  if (!isTeFrame(d)) return null;
  if (isDebugFrame(d)) throw new Ko2DebugFrameError(ascii(d.slice(5)).trim());
  if (d.length < 9 || d[4] !== 0x40) return null;
  const id = requestId & 0x0FFF;
  if (d[5] !== (BIT_REQUEST_ID_AVAILABLE | ((id >> 7) & 0x1F)) || d[6] !== (id & 0x7F) || d[7] !== command) return null;
  return { status: d[8], payload: unpack7(d.slice(9)) };   // Statusbyte NICHT mitdekodieren
}

/* ---------- Byte-Helfer (FILE-Ganzzahlen sind Big-Endian) ---------- */
const u16 = (v: number) => [(v >> 8) & 0xFF, v & 0xFF];
const u32 = (v: number) => [(v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF];
const rd16 = (p: number[], o: number) => (p[o] << 8) | p[o + 1];
const rd32 = (p: number[], o: number) => ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0;
const utf8 = (s: string) => Array.from(new TextEncoder().encode(s));
/** Gerätename: max. 20 ASCII-Zeichen */
export const ko2Name = (s: string): string => s.replace(/ß/g, 'ss').replace(/[ÄÖÜäöü]/g, c => ({ Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ä: 'ae', ö: 'oe', ü: 'ue' } as Record<string, string>)[c]).normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20) || 'SAMPLE';

export function putPayloadBytes(chunkSize: number): number {
  const maxPacked = Math.max(0, chunkSize - 6), overhead = 8 + 2 + 1;
  if (maxPacked <= overhead) return PUT_CHUNK_FALLBACK;
  const avail = maxPacked - 1 - overhead;
  return Math.max(1, avail - Math.floor(avail / 8));
}

export interface Ko2Slot { slot: number; flags: number; bytes: number; name: string }
export interface Ko2SampleMeta {
  name?: string; channels?: number; samplerate?: number; format?: string;
  'sample.start'?: number; 'sample.end'?: number; [k: string]: unknown;
}

/** Ergebnis des GREET-Handshakes (Befehl 0x01): `key:value;key:value` (u. a. product, sku, os_version, serial) */
export interface Ko2Info { fields: Record<string, string>; raw: string }

/** Eintrag im Frame-Ringpuffer (nur Metadaten für die Diagnose, kein Audio) */
export interface Ko2FrameLog { t: number; dir: 'out' | 'in'; len: number; hex: string }

/** `key:value;key:value` → Objekt (tolerant gegenüber Leerraum, Zeilenumbrüchen und fehlenden Werten) */
export function parseGreet(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(/[;\u000a\u000d]+/)) {
    const i = part.indexOf(':');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

/** Transport-Schnittstelle (WebMIDI-Port oder Test-Simulator) */
export interface Ko2Transport { send(frame: number[]): void }

/* ---------- FILE-Client ---------- */
export class Ko2Client {
  product = EP133_PRODUCT;
  /** Zufälliger Start: zwei Programme/Tabs mit derselben ID-Folge würden sich sonst Antworten „stehlen“ */
  private reqId = 1 + Math.floor(Math.random() * 3800);
  /** Eigene Request-IDs der letzten 60 s → Antworten mit fremder ID = anderes Programm greift zu */
  private sent = new Map<number, number>();
  /** Fremde Antworten (Sample-Tool, zweiter Tab …): Anzahl + Zeitpunkt der letzten */
  foreign = { count: 0, last: 0 };
  onForeign: () => void = () => { /* von KO2 gesetzt */ };

  private nextId(): number {
    const id = this.reqId++ & 0x0FFF;
    if (this.reqId > 0x0FFF) this.reqId = 1;
    const now = Date.now();
    this.sent.set(id, now);
    if (this.sent.size > 256) for (const [k, t] of this.sent) if (now - t > 60000) this.sent.delete(k);
    return id;
  }
  private waiters = new Set<(frame: number[]) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  /** true nach einem Debug-Frame: bis zum Neuverbinden (nach Aus-/Einschalten) keine Zugriffe mehr */
  wedged: string | null = null;
  chunkSize = 512;
  /** Letzte 20 SysEx-Frames (Richtung, Länge, max. 48 Byte Hex) für DIAGNOSE KOPIEREN */
  frames: Ko2FrameLog[] = [];

  constructor(private transport: Ko2Transport) {}

  private logFrame(dir: 'out' | 'in', frame: ArrayLike<number>): void {
    const a = Array.from(frame);
    // GREET-Antworten enthalten die Seriennummer → nur den Kopf protokollieren
    const greetReply = dir === 'in' && a.length > 9 && a[5] === 0x40 && a[8] === CMD_GREET && !(a[6] & BIT_IS_REQUEST);
    const shown = greetReply ? a.slice(0, 10) : a.slice(0, 48);
    const hex = shown.map(b => b.toString(16).padStart(2, '0')).join(' ') + (greetReply ? ' … (GREET, AUSGEBLENDET)' : a.length > 48 ? ' …' : '');
    this.frames.push({ t: Date.now(), dir, len: a.length, hex });
    if (this.frames.length > 20) this.frames.shift();
  }

  /** Eingehende SysEx-Nachricht vom Gerät */
  handle(frame: ArrayLike<number>): void {
    this.logFrame('in', frame);
    const d = body(frame);
    // Antwort (kein Request-Bit) mit ID, die wir nie gesendet haben → anderes Programm spricht mit dem Gerät
    if (isTeFrame(d) && d.length >= 8 && d[4] === 0x40 && !(d[5] & BIT_IS_REQUEST) && (d[5] & BIT_REQUEST_ID_AVAILABLE)) {
      const id = ((d[5] & 0x1F) << 7) | d[6];
      if (!this.sent.has(id)) { this.foreign.count++; this.foreign.last = Date.now(); this.onForeign(); }
    }
    if (isDebugFrame(d)) this.wedged = ascii(d.slice(5)).trim() || 'debug';
    for (const w of [...this.waiters]) w(Array.from(frame));
  }

  /** Alle Operationen strikt nacheinander (FILE-Subsystem ist single-threaded) */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private request(raw: number[], timeoutMs = 3000, command = CMD_FILE): Promise<number[]> {
    if (this.wedged) return Promise.reject(new Ko2DebugFrameError(this.wedged));
    const id = this.nextId();
    return new Promise<number[]>((resolve, reject) => {
      let timer = 0 as ReturnType<typeof setTimeout> | 0;
      const done = () => { this.waiters.delete(waiter); if (timer) clearTimeout(timer); };
      const waiter = (frame: number[]) => {
        try {
          const m = matchResponse(frame, id, command);
          if (!m) return;
          done();
          if (m.status !== 0) reject(new Ko2RejectError(m.status, ascii(m.payload)));
          else resolve(m.payload);
        } catch (e) { done(); reject(e); }
      };
      this.waiters.add(waiter);
      timer = setTimeout(() => { done(); reject(new Ko2Error('Zeitüberschreitung – K.O. II antwortet nicht')); }, timeoutMs);
      try { const f = buildRequest(this.product, id, command, raw); this.logFrame('out', f); this.transport.send(f); }
      catch (e) { done(); reject(e); }
    });
  }

  /**
   * GREET (Befehl 0x01, leerer Body) – laut Rundenplan vor FILE INIT. Die Antwort ist ein
   * packed7-Text `key:value;…`. Das genaue Antwortformat ist in der Spezifikation nicht beschrieben →
   * tolerant: erst „Statusbyte + packed7“ (wie FILE), sonst alles ab Byte 8 als packed7.
   */
  greet(timeoutMs = 1500): Promise<Ko2Info> {
    return this.exclusive(() => {
      if (this.wedged) return Promise.reject(new Ko2DebugFrameError(this.wedged));
      const id = this.nextId();
      return new Promise<Ko2Info>((resolve, reject) => {
        let timer = 0 as ReturnType<typeof setTimeout> | 0;
        const done = () => { this.waiters.delete(waiter); if (timer) clearTimeout(timer); };
        const waiter = (frame: number[]) => {
          const d = body(frame);
          if (!isTeFrame(d)) return;
          if (isDebugFrame(d)) { done(); reject(new Ko2DebugFrameError(ascii(d.slice(5)).trim())); return; }
          if (d.length < 8 || d[4] !== 0x40 || d[7] !== CMD_GREET) return;
          if (d[5] !== (BIT_REQUEST_ID_AVAILABLE | ((id >> 7) & 0x1F)) || d[6] !== (id & 0x7F)) return;
          done();
          const txt = (b: number[]) => new TextDecoder().decode(new Uint8Array(b.filter(x => x !== 0)));
          const withStatus = d.length > 8 ? txt(unpack7(d.slice(9))) : '';
          const raw = withStatus.includes(':') ? withStatus : txt(unpack7(d.slice(8)));
          if (d.length > 8 && withStatus.includes(':') && d[8] !== 0) { reject(new Ko2RejectError(d[8], raw)); return; }
          resolve({ fields: parseGreet(raw), raw });
        };
        this.waiters.add(waiter);
        timer = setTimeout(() => { done(); reject(new Ko2Error('Keine GREET-Antwort')); }, timeoutMs);
        try { const f = buildRequest(this.product, id, CMD_GREET, []); this.logFrame('out', f); this.transport.send(f); }
        catch (e) { done(); reject(e); }
      });
    });
  }

  private async fileInit(write = true): Promise<number> {
    const max = 4 * 1024 * 1024;
    const p = await this.request([0x01, write ? 0x01 : 0x00, ...u32(max)]);
    const cs = p.length >= 5 ? rd32(p, 1) : 0;
    this.chunkSize = cs > 0 ? cs : 512;
    return this.chunkSize;
  }

  private async listNodes(node: number): Promise<{ id: number; flags: number; size: number; name: string }[]> {
    const out: { id: number; flags: number; size: number; name: string }[] = [];
    for (let page = 0; page < 1000; page++) {
      const p = await this.request([0x04, ...u16(page), ...u16(node)]);
      if (p.length <= 2) break;
      if (rd16(p, 0) !== page) throw new Ko2Error(`Unerwartete Listen-Seite ${rd16(p, 0)} (erwartet ${page})`);
      let o = 2;
      while (o + 7 <= p.length) {
        const id = rd16(p, o), flags = p[o + 2], size = rd32(p, o + 3);
        let e = o + 7; while (e < p.length && p[e] !== 0) e++;
        out.push({ id, flags, size, name: new TextDecoder().decode(new Uint8Array(p.slice(o + 7, e))) });
        o = e + 1;
      }
    }
    return out;
  }

  private async getMeta(fid: number): Promise<Ko2SampleMeta> {
    let text = '';
    for (let page = 0; page < 200; page++) {
      const p = await this.request([0x07, 0x02, ...u16(fid), ...u16(page)]);
      if (p.length <= 2) break;
      if (rd16(p, 0) !== page) throw new Ko2Error('Unerwartete Metadaten-Seite');
      const chunk = p.slice(2), z = chunk.indexOf(0);
      text += new TextDecoder().decode(new Uint8Array(z >= 0 ? chunk.slice(0, z) : chunk));
      if (p[p.length - 1] === 0) break;
    }
    if (!text) return {};
    try { return JSON.parse(text) as Ko2SampleMeta; } catch { return { _raw: text }; }
  }

  private async setMeta(fid: number, meta: Ko2SampleMeta): Promise<void> {
    if ('sound.playmode' in meta && !('envelope.release' in meta)) throw new Ko2Error('sound.playmode nur zusammen mit envelope.release schreiben');
    await this.request([0x07, 0x01, ...u16(fid), ...utf8(JSON.stringify(meta)), 0]);
  }

  /**
   * PUT: INIT → Öffnen → Datenseiten → leere EOF-Seite → INIT.
   * `openMeta` = JSON, das direkt hinter dem NUL-terminierten Dateinamen im Öffnen-Befehl steht – so macht es das
   * offizielle Sample-Tool (Mitschnitt: `name\0{"channels":1,"samplerate":46875}`, ohne abschließendes NUL).
   */
  private async writeFile(fid: number, data: Uint8Array, parent: number, nodeName: string, flags: number, onProgress?: (f: number) => void, openMeta?: Record<string, unknown>): Promise<void> {
    const cs = await this.fileInit(true);
    const per = putPayloadBytes(cs);
    const extra = openMeta ? utf8(JSON.stringify(openMeta)) : [];
    const open = await this.request([0x02, 0x00, flags, ...u16(fid), ...u16(parent), ...u32(data.length), ...utf8(nodeName), 0, ...extra], 15000);
    this.lastPutAnswer = open.slice(0, 8);
    if (open.length < 2) throw new Ko2Error(`PUT ohne Slot-Bestätigung (Antwort ${open.length} Byte) – Slot ${fid}`);
    if (rd16(open, 0) !== fid) throw new Ko2Error(`K.O. II meldet Slot ${rd16(open, 0)} statt ${fid}`);
    let page = 0;
    for (let off = 0; off < data.length; off += per, page++) {
      const chunk = data.subarray(off, Math.min(data.length, off + per));
      await this.request([0x02, 0x01, ...u16(page), ...Array.from(chunk)], 15000);
      onProgress?.(Math.min(1, (off + chunk.length) / data.length));
    }
    await this.request([0x02, 0x01, ...u16(page)], 15000);   // leere Seite = EOF
    await new Promise(r => setTimeout(r, 50));
    await this.fileInit(true);
  }

  private async readFile(fid: number, onProgress?: (f: number) => void): Promise<Uint8Array> {
    const open = await this.request([0x03, 0x00, ...u16(fid), 0, 0, 0, 0]);
    if (open.length < 7) throw new Ko2Error('Unerwartete Antwort beim Öffnen');
    const size = rd32(open, 3), out = new Uint8Array(size);
    let got = 0;
    const pages = Math.ceil(size / GET_PAGE_BYTES);
    for (let page = 0; page < pages && got < size; page++) {   // exakt bis zur gemeldeten Größe, nie darüber hinaus
      const p = await this.request([0x03, 0x01, ...u16(page)]);
      if (p.length < 2 || rd16(p, 0) !== page) throw new Ko2Error('Unerwartete Datenseite');
      const n = Math.min(size - got, p.length - 2);
      out.set(p.slice(2, 2 + n), got); got += n;
      onProgress?.(got / size);
    }
    return out;
  }

  /* ---------- Öffentliche API (alle exklusiv serialisiert) ---------- */

  /** Belegte Sample-Slots (1–999) mit Rohgröße in Bytes */
  listSounds(): Promise<Ko2Slot[]> {
    return this.exclusive(async () => {
      await this.fileInit(true);
      const nodes = await this.listNodes(SOUNDS_NODE);
      return nodes.filter(n => n.id >= 1 && n.id <= 999).map(n => ({ slot: n.id, flags: n.flags, bytes: n.size, name: n.name }));
    });
  }

  getSampleMeta(slot: number): Promise<Ko2SampleMeta> {
    return this.exclusive(async () => { await this.fileInit(true); return this.getMeta(checkSlot(slot)); });
  }

  /** Nur Name/Defaults ändern (Teil-Merge). Kein Einfluss auf Projekte. */
  setSampleMeta(slot: number, meta: Ko2SampleMeta): Promise<void> {
    return this.exclusive(async () => { await this.fileInit(true); await this.setMeta(checkSlot(slot), meta); });
  }

  /** Antwort-Bytes des letzten PUT-Öffnens (Upload-Protokoll) */
  lastPutAnswer: number[] = [];

  /**
   * Sample hochladen (ersetzt einen belegten Slot!) – PCM: 16 Bit, Little-Endian, interleaved.
   * Strikt: INIT → PUT → Seiten → EOF → INIT → META → Bestätigung. META wird wiederholt, solange der K.O. II den Slot
   * nach dem EOF noch nicht kennt; danach muss der Slot im LIST mit genau dieser Größe stehen und den Namen tragen.
   * Erst dann gibt die Warteschlange den nächsten Zugriff frei. Scheitert die Bestätigung → Fehler (Upload stoppt).
   */
  uploadSound(slot: number, pcm: Uint8Array, o: { name: string; channels: 1 | 2; samplerate?: number; mode?: Ko2UploadMode; onProgress?: (f: number) => void }): Promise<void> {
    return this.exclusive(async () => {
      const fid = checkSlot(slot), name = ko2Name(o.name), rate = o.samplerate ?? KO2_NATIVE_RATE, tool = (o.mode ?? 'tool') === 'tool';
      const kind = `${o.channels === 2 ? 'Stereo' : 'Mono'}, ${rate} Hz`;
      if (tool) {
        // Wie das offizielle Sample-Tool: Kanäle + Rate gehören zum Anlegen der Datei (laut Spezifikation danach read-only),
        // der Dateiname ist der Sample-Name. Danach nur noch den Namen als Metadatum setzen.
        try { await this.writeFile(fid, pcm, SOUNDS_NODE, name, SOUND_CREATE_FLAGS, o.onProgress, { channels: o.channels, samplerate: rate }); }
        catch (e) { if (e instanceof Ko2RejectError) throw new Ko2RejectError(e.status, `Anlegen abgelehnt (${kind}): ${e.reason || 'ohne Text'}`); throw e; }
        await this.metaRetry(fid, { name }, e => new Ko2RejectError(e.status, `Name abgelehnt: ${e.reason || 'ohne Text'} – Audio liegt im Slot, Name fehlt`));
      } else {
        // ALT (bis v2.10): Datei als „NNN.pcm“, alle Metadaten erst nach dem Upload
        await this.writeFile(fid, pcm, SOUNDS_NODE, `${String(slot).padStart(3, '0')}.pcm`, SOUND_CREATE_FLAGS, o.onProgress);
        await this.metaRetry(fid, { samplerate: rate, channels: o.channels, format: 's16', name }, async e => {
          // Daten ohne passende Metadaten spielen falsch (Stereo als Mono = halbe Geschwindigkeit) → Slot wieder entfernen
          try { await this.fileInit(true); await this.request([0x06, ...u16(fid)], 10000); } catch { /* bleibt ggf. als Waise */ }
          return new Ko2RejectError(e.status, `Metadaten abgelehnt (${kind}): ${e.reason || 'ohne Text'} – Slot wieder gelöscht`);
        });
      }
      const entry = (await this.listNodes(SOUNDS_NODE)).find(n => n.id === fid);
      if (!entry) throw new Ko2Error(`Slot ${slot} fehlt nach dem Upload in der Liste des K.O. II`);
      if (entry.size !== pcm.length) throw new Ko2Error(`Slot ${slot}: ${entry.size} statt ${pcm.length} Byte auf dem K.O. II`);
      const m = await this.getMeta(fid);
      this.lastMeta = m;
      if ((m.name ?? entry.name) !== name) throw new Ko2Error(`Slot ${slot}: Name „${String(m.name ?? entry.name)}“ statt „${name}“`);
      if (Number(m.channels ?? 1) !== o.channels) throw new Ko2Error(`Slot ${slot}: K.O. II meldet ${String(m.channels ?? 1)} Kanal/Kanäle statt ${o.channels} – würde falsch abspielen`);
      if (m.samplerate != null && Number(m.samplerate) !== rate) throw new Ko2Error(`Slot ${slot}: K.O. II meldet ${String(m.samplerate)} Hz statt ${rate} Hz – würde falsch abspielen`);
    });
  }

  /** Metadaten des letzten bestätigten Uploads (Diagnose) */
  lastMeta: Ko2SampleMeta = {};

  /** META schreiben; abgelehnt, solange der Slot nach dem EOF noch nicht committet ist → bis zu 6 Versuche mit Pause */
  private async metaRetry(fid: number, meta: Ko2SampleMeta, onGiveUp: (e: Ko2RejectError) => Ko2Error | Promise<Ko2Error>): Promise<void> {
    for (let k = 0; ; k++) {
      try { await this.setMeta(fid, meta); return; }
      catch (e) {
        if (!(e instanceof Ko2RejectError)) throw e;
        if (k >= 5) throw await onGiveUp(e);
        await new Promise(r => setTimeout(r, 150 * (k + 1))); await this.fileInit(true);
      }
    }
  }

  /** Alle Einträge unter /sounds (Node 1000) ungefiltert – für die Suche nach verwaisten Dateien */
  listSoundNodes(): Promise<{ id: number; flags: number; size: number; name: string }[]> {
    return this.exclusive(async () => { await this.fileInit(true); return this.listNodes(SOUNDS_NODE); });
  }
  /** Metadaten beliebiger Einträge unter /sounds (null = keine/ungültig) */
  nodeMeta(fid: number): Promise<Ko2SampleMeta | null> {
    return this.exclusive(async () => { await this.fileInit(true); try { const m = await this.getMeta(fid); return Object.keys(m).length ? m : null; } catch { return null; } });
  }
  /** Eintrag unter /sounds löschen – nur, wenn er dort frisch gelistet ist (nie den Ordner selbst, nie Projekte ≥ 2000) */
  deleteSoundNode(fid: number): Promise<void> {
    return this.exclusive(async () => {
      if (fid === SOUNDS_NODE || fid < 1 || fid >= 2000) throw new Ko2Error(`fid ${fid} ist kein Sample`);
      await this.fileInit(true);
      if (!(await this.listNodes(SOUNDS_NODE)).some(n => n.id === fid)) throw new Ko2Error(`fid ${fid} liegt nicht unter /sounds`);
      await this.request([0x06, ...u16(fid)], 10000);
    });
  }

  /** Rohes PCM eines Slots lesen (für Rückholung in die KO-LAB-Liste) */
  readSound(slot: number, onProgress?: (f: number) => void): Promise<Uint8Array> {
    return this.exclusive(async () => { await this.fileInit(false); const d = await this.readFile(checkSlot(slot), onProgress); await this.fileInit(true); return d; });
  }

  /** Slot löschen (destruktiv) – richtige Form: 0x06 <fid>, NICHT 0x06 0x02 */
  deleteSound(slot: number): Promise<void> {
    return this.exclusive(async () => { await this.fileInit(true); await this.request([0x06, ...u16(checkSlot(slot))], 10000); });
  }

  /** Rohes Sample auf dem Gerät abspielen (ohne Trim/Hüllkurve) */
  audition(slot: number): Promise<void> {
    return this.exclusive(async () => { await this.fileInit(true); await this.request([0x05, 0x01, ...u16(checkSlot(slot))]); });
  }
}

function checkSlot(slot: number): number {
  if (!Number.isInteger(slot) || slot < 1 || slot > 999) throw new Ko2Error(`Slot ${slot} liegt außerhalb 1–999`);
  return slot;
}

/** Ist dieser MIDI-Port der K.O. II? */
export const isKo2Port = (name: string | null | undefined): boolean => /EP-?133|K\.?\s?O\.?\s?II|KO ?II/i.test(name || '');

/** Float-Kanäle → 16-Bit-PCM, Little-Endian, interleaved, mit TPDF-Dither (wie der WAV-Export) */
export function toPcm16(channels: Float32Array[]): Uint8Array {
  const nCh = channels.length, len = channels[0].length, out = new Uint8Array(len * nCh * 2), v = new DataView(out.buffer);
  let seed = 0xC0FFEE | 0;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let o = 0;
  for (let i = 0; i < len; i++) for (let c = 0; c < nCh; c++) {
    const x = Math.round(channels[c][i] * 32767 + (rnd() - rnd()));
    v.setInt16(o, x < -32768 ? -32768 : x > 32767 ? 32767 : x, true); o += 2;
  }
  return out;
}
