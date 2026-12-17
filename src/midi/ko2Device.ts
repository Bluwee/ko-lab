/* =====================================================================
   K.O. II GERÄTE-DIENST – Verbindung, Slot-Liste, Speicher, Upload/Löschen/Vorhören/Zurückholen
   Nutzt den FILE-Client aus ko2Sysex.ts. Nur Sample-Bibliothek (/sounds), keine Projekte.
   ===================================================================== */
import { hashOf } from '../audio/render';
import { bus, status } from '../state/bus';
import { INIT_SETTINGS, clone } from '../state/settings';
import { FACTORY_PLAN, PLAN, type SlotCat } from '../state/slotPlan';
import { addSample, holder, type Sample } from '../state/store';
import { DEVMAP } from './deviceMap';
import { THROUGHPUT, renderForKo2, slotHash } from './ko2Render';
import { KO2_NATIVE_RATE, KO2_RATES, Ko2Client, Ko2DebugFrameError, ko2Name, type Ko2FrameLog, type Ko2Rate, type Ko2SampleMeta, type Ko2Slot, type Ko2UploadMode } from './ko2Sysex';

/** 16-Bit-PCM (Little-Endian, interleaved) vom Gerät → AudioBuffer (kontextunabhängig) */
export function pcmToBuffer(pcm: Uint8Array, ch: number, rate: number): AudioBuffer | null {
  const frames = Math.floor(pcm.length / (2 * ch));
  if (!frames) return null;
  const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const buf = new AudioBuffer({ numberOfChannels: ch, length: frames, sampleRate: rate });
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let f = 0; f < frames; f++) d[f] = v.getInt16((f * ch + c) * 2, true) / 32768;
  }
  return buf;
}

/** Gelesener Geräteslot (Wellenform-Cache, gültig solange die Dateigröße gleich bleibt) */
export interface Ko2Wave { bytes: number; buf: AudioBuffer; meta: Ko2SampleMeta }

/** Werkseitige Bänke laut Gerät/Sample-Tool (Hunderter-Blöcke) – der wirksame Plan ist PLAN (state/slotPlan.ts) */
export const KO2_BANKS = FACTORY_PLAN.map(c => ({ from: c.from, to: c.to, label: c.name }));
/** Kategorie (eigener Slot-Plan) eines Slots */
export const bankOf = (slot: number) => ({ label: PLAN.labelOf(slot) });

/**
 * Verbindungszustände (Rundenplan 5.3) – jede Ursache hat ihre eigene Meldung:
 * noport = kein EP-133 in der MIDI-Liste · nooutput = Eingang ohne Ausgang · busy = Port belegt (open() abgelehnt)
 * nosysex = SysEx nicht erlaubt · connecting = open → GREET → LIST läuft · noanswer = keine Antwort
 * ready = verbunden · busy-op = Vorgang läuft · search = Kabel ab, wartet auf Wiederkehr · wedged = Firmware-Fehlerschleife
 */
export type Ko2State = 'off' | 'search' | 'noport' | 'nooutput' | 'busy' | 'nosysex' | 'connecting' | 'noanswer' | 'ready' | 'busy-op' | 'wedged';

export const KO2_STATE_MSG: Record<Ko2State, string> = {
  off: 'NICHT VERBUNDEN',
  search: 'K.O. II GETRENNT · WARTE AUF USB …',
  noport: 'K.O. II NICHT IN DER MIDI-LISTE · USB-C-DATENKABEL (KEIN LADEKABEL) · K.O. II EINSCHALTEN · ANDEREN USB-PORT',
  nooutput: 'EP-133-EINGANG OHNE AUSGANG · DIAGNOSE KOPIEREN UND SENDEN',
  busy: 'PORT BELEGT · SAMPLE-TOOL, ZWEITEN KO-LAB-TAB ODER DAW SCHLIESSEN, DANN NEU VERBINDEN',
  nosysex: 'SYSEX NICHT ERLAUBT · AUF VERBINDEN TIPPEN UND „MIDI-GERÄTE STEUERN“ ZULASSEN',
  connecting: 'VERBINDE …',
  noanswer: 'K.O. II ANTWORTET NICHT · K.O. II AUS/EIN, NEU VERBINDEN',
  ready: 'VERBUNDEN',
  'busy-op': 'ARBEITET …',
  wedged: 'FEHLERZUSTAND · K.O. II AUS/EIN, DANN NEU VERBINDEN',
};

/** Warum „belegt“? port = open() abgelehnt · tab = zweiter KO-LAB-Tab · foreign = fremde SysEx-Antworten (Sample-Tool …) */
export type Ko2BusyWhy = 'port' | 'tab' | 'foreign';
const BUSY_MSG: Record<Ko2BusyWhy, string> = {
  port: KO2_STATE_MSG.busy,
  tab: 'ZWEITER KO-LAB-TAB IST MIT DEM K.O. II VERBUNDEN · DORT SCHLIESSEN, DANN HIER NEU VERBINDEN',
  foreign: 'ANDERES PROGRAMM GREIFT AUF DEN K.O. II ZU (Z. B. SAMPLE-TOOL) · SCHLIESSEN, DANN NEU VERBINDEN',
};
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** Lauschfenster vor dem ersten Zugriff: fremde Antworten = anderes Programm aktiv */
const LISTEN_MS = 400;
/** Hot-Plug: Gerät nach dem Einstecken kurz hochfahren lassen, dann bis zu 4 Versuche */
const AUTO_SETTLE_MS = 700, AUTO_RETRY_MS = 1500, AUTO_TRIES = 4;
/** Pause zwischen zwei Samples eines Uploads */
const SAMPLE_GAP_MS = 120;
let progressDirtyAt = 0;

export interface UploadPlanItem { smp: Sample; slot: number; replaces: Ko2Slot | null }

export const KO2 = {
  client: null as Ko2Client | null,
  input: null as MIDIInput | null,
  output: null as MIDIOutput | null,
  portName: '',
  /** GREET-Antwort (product, sku, os_version, serial …); null = (noch) keine */
  info: null as Record<string, string> | null,
  greetRaw: '',
  greetError: '',
  /** Frame-Ringpuffer des letzten Clients (bleibt nach Fehlern für die Diagnose erhalten) */
  frames: [] as Ko2FrameLog[],
  /** laufender Verbindungsaufbau (für DEVICEUI.connect) */
  pending: null as Promise<Ko2State> | null,
  /** Nach einem Debug-Frame nur noch manuell (Knopf VERBINDEN) neu verbinden – nie automatisch */
  wedgedLock: false,
  manual: false,
  /** Rundlauf-Zähler: verwirft veraltete Verbindungsversuche (Kabel ab während des Aufbaus) */
  epoch: 0,
  busyWhy: 'port' as Ko2BusyWhy,
  /** Zustandsverlauf + Ereignisse für die Diagnose (max. 30) */
  history: [] as { t: number; ev: string }[],
  /** Web Lock „kolab-ko2“: nur ein KO-LAB-Tab spricht mit dem Gerät */
  lockRelease: null as (() => void) | null,
  foreignLogged: 0,
  state: 'off' as Ko2State,
  slots: [] as Ko2Slot[],
  /** Namen aus den Metadaten (LIST liefert nur Dateinamen) – bleibt über Listen-Aktualisierungen erhalten */
  names: new Map<number, string>(),
  /** Kapazität in MB (128 = aktuelle Hardware, 64 = erste Geräte) */
  capacityMb: (() => { try { return Number(localStorage.getItem('kolab.ko2mem')) === 64 ? 64 : 128; } catch { return 128; } })(),
  /** Upload-Samplerate (Standard 46,875 kHz; 32 / 26,25 kHz ab OS 2.5) */
  uploadRate: ((): Ko2Rate => { try { const r = Number(localStorage.getItem('kolab.ko2rate')); return (KO2_RATES as readonly number[]).includes(r) ? r as Ko2Rate : KO2_NATIVE_RATE; } catch { return KO2_NATIVE_RATE; } })(),
  progress: { label: '', frac: 0 },
  /** Fortschritts-Abonnent (nur der Balken) – kein kompletter UI-Neuaufbau pro Datenseite */
  onProgress: null as (() => void) | null,
  lastError: '',
  /** Fortschritt setzen: Balken sofort, restliche UI höchstens alle 250 ms (oder bei neuem Text) */
  setProgress(label: string, frac: number): void {
    const relabel = label !== this.progress.label;
    this.progress = { label, frac };
    this.onProgress?.();
    const now = performance.now();
    if (relabel || now - progressDirtyAt > 250) { progressDirtyAt = now; bus.dirty = true; }
  },

  setCapacity(mb: 64 | 128): void { this.capacityMb = mb; try { localStorage.setItem('kolab.ko2mem', String(mb)); } catch { /* ok */ } bus.dirty = true; },
  setUploadRate(r: Ko2Rate): void { this.uploadRate = r; try { localStorage.setItem('kolab.ko2rate', String(r)); } catch { /* ok */ } bus.dirty = true; },
  usedBytes(): number { return this.slots.reduce((a, s) => a + s.bytes, 0); },
  occupied(slot: number): Ko2Slot | null { return this.slots.find(s => s.slot === slot) || null; },

  pendingGone: false,
  /** Meldung zum Zustand (bei „belegt“ mit Grund) */
  msg(st?: Ko2State): string { const s = st ?? this.state; return s === 'busy' ? BUSY_MSG[this.busyWhy] : KO2_STATE_MSG[s]; },
  log(ev: string): void { this.history.push({ t: Date.now(), ev }); if (this.history.length > 30) this.history.shift(); },
  /** Kopfzeile: `EP-133 · OS 2.5.1 · VERBUNDEN` */
  headline(): string {
    const f = this.info, prod = (f && (f.product || f.sku)) || '', os = f && (f.os_version || f.sw_version);
    const parts = [];
    if (prod || this.portName) parts.push((prod || this.portName).toUpperCase());
    if (os && (this.state === 'ready' || this.state === 'busy-op')) parts.push('OS ' + os.toUpperCase());
    const m = this.msg();
    parts.push(this.state === 'ready' || this.state === 'busy-op' || this.state === 'connecting' ? m : m.split(' · ')[0]);
    if (this.state === 'ready' && this.client && Date.now() - this.client.foreign.last < 10000) parts.push('⚠ FREMDZUGRIFF');
    return parts.join(' · ');
  },
  setState(st: Ko2State): void {
    if (st !== this.state) this.log(st + (st === 'busy' ? ':' + this.busyWhy : ''));
    this.state = st; bus.dirty = true;
  },

  /** Web Lock holen (ifAvailable) – false = ein anderer KO-LAB-Tab hält das Gerät */
  async takeLock(): Promise<boolean> {
    if (this.lockRelease || typeof navigator === 'undefined' || !navigator.locks) return true;
    return new Promise<boolean>(res => {
      void navigator.locks.request('kolab-ko2', { ifAvailable: true }, lock => {
        if (!lock) { res(false); return; }
        res(true);
        return new Promise<void>(r => { this.lockRelease = () => { this.lockRelease = null; r(); }; });
      }).catch(() => res(true));
    });
  },
  dropLock(): void { this.lockRelease?.(); },

  /** Fremde SysEx-Antwort gesehen (Sample-Tool, zweiter Tab …) */
  foreignSeen(): void {
    if (this.state !== 'ready' && this.state !== 'busy-op') return;
    const now = Date.now();
    if (now - this.foreignLogged < 5000) { bus.dirty = true; return; }   // Meldung/Log höchstens alle 5 s
    this.foreignLogged = now;
    this.log('foreign');
    status('⚠ ANDERES PROGRAMM GREIFT AUF DEN K.O. II ZU (SAMPLE-TOOL?) · BITTE SCHLIESSEN – GLEICHZEITIGE ZUGRIFFE KÖNNEN DEN K.O. II BLOCKIEREN', 'err', 8000);
    bus.dirty = true;
  },

  /**
   * Vom MIDI-Treiber aufgerufen, sobald ein K.O.-II-Eingang erkannt wurde (auch bei Hot-Plug).
   * Ablauf: Ports öffnen → GREET → FILE INIT → LIST.
   */
  attachPort(input: MIDIInput | null, output: MIDIOutput | null, name: string, sysex: boolean): void {
    this.pendingGone = false;
    this.portName = name;
    const manual = this.manual;
    if (!sysex) { this.client = null; this.setState('nosysex'); return; }
    if (!output) { this.client = null; this.input = input; this.output = null; this.setState('nooutput'); return; }
    // Gleicher Port: laufenden Aufbau/Vorgang nie unterbrechen; „verbunden“ nur auf Knopfdruck neu aufbauen
    if (this.output === output && (this.state === 'busy-op' || this.state === 'connecting' || (this.state === 'ready' && !manual))) return;
    if (this.wedgedLock && !manual) { this.client = null; this.setState('wedged'); return; }
    this.manual = false;
    this.log(manual ? 'connect:manual' : 'connect:auto');
    this.pending = this.connectFlow(input, output, !manual);
  },

  /** Automatisch (Hot-Plug/Start): kurz warten, bei „antwortet nicht“ mehrfach versuchen */
  async connectFlow(input: MIDIInput | null, output: MIDIOutput, auto: boolean): Promise<Ko2State> {
    const ep = ++this.epoch;
    this.setState('connecting');
    if (auto) { await sleep(AUTO_SETTLE_MS); if (ep !== this.epoch) return this.state; }
    for (let i = 1; ; i++) {
      const r = await this.open(input, output, ep);
      if (ep !== this.epoch || !auto || r !== 'noanswer' || i >= AUTO_TRIES) return r;
      this.log('retry ' + (i + 1));
      this.setState('connecting');
      await sleep(AUTO_RETRY_MS);
      if (ep !== this.epoch) return this.state;
    }
  },

  async open(input: MIDIInput | null, output: MIDIOutput, ep: number): Promise<Ko2State> {
    this.input = input; this.output = output; this.client = null; this.info = null; this.greetRaw = ''; this.greetError = ''; this.lastError = '';
    this.setState('connecting');
    if (!(await this.takeLock())) {
      if (ep !== this.epoch) return this.state;
      this.busyWhy = 'tab'; this.lastError = 'Web Lock kolab-ko2 belegt';
      this.setState('busy');
      return this.state;
    }
    try {
      // Windows-MIDI ist exklusiv: belegter Port → InvalidAccessError
      if (input) await input.open();
      await output.open();
    } catch (e) {
      if (ep !== this.epoch) return this.state;
      const err = e as DOMException;
      this.lastError = `${err.name || 'Error'}: ${err.message || ''}`.trim();
      this.busyWhy = 'port';
      this.dropLock();
      this.setState('busy');
      return this.state;
    }
    if (ep !== this.epoch) return this.state;
    const c = new Ko2Client({ send: frame => output.send(frame) });
    c.onForeign = () => this.foreignSeen();
    this.client = c; this.frames = c.frames;
    // Lauschen: Antworten auf fremde Anfragen = Sample-Tool o. Ä. ist gerade aktiv → nicht dazwischenfunken
    await sleep(LISTEN_MS);
    if (ep !== this.epoch) return this.state;
    if (c.foreign.count) {
      this.client = null; this.busyWhy = 'foreign';
      this.lastError = `${c.foreign.count} fremde SysEx-Antwort(en) vor dem ersten Zugriff`;
      this.dropLock();
      this.setState('busy');
      return this.state;
    }
    try {
      const g = await c.greet(1500);
      this.info = g.fields; this.greetRaw = g.raw;
    } catch (e) {
      if (e instanceof Ko2DebugFrameError) { this.fail(e); return this.state; }
      // GREET ist in der Spezifikation nicht beschrieben → ohne Antwort trotzdem FILE versuchen
      this.greetError = (e as Error).message || String(e);
    }
    if (ep !== this.epoch) return this.state;
    try {
      const list = await c.listSounds();   // enthält FILE INIT
      if (ep !== this.epoch) return this.state;
      this.applyList(list);
      await DEVMAP.ensure();
      this.wedgedLock = false;
      this.setState('ready');
      setTimeout(() => { void this.autoNames(); }, 300);
      try { localStorage.setItem('kolab.ko2auto', '1'); } catch { /* ok */ }
      status(`${this.headline()} · ${list.length} SAMPLES · ${(this.usedBytes() / 1048576).toFixed(1)} MB BELEGT`, 'ok', 5000);
    } catch (e) {
      if (ep !== this.epoch) return this.state;
      if (e instanceof Ko2DebugFrameError) { this.fail(e); return this.state; }
      this.client = null;
      this.lastError = (e as Error).message || String(e);
      this.dropLock();
      this.setState('noanswer');
    }
    return this.state;
  },

  /** Nach jedem Port-Scan des Managers: kein EP-133-Eingang → `noport` (Kabel-ab-Fall regelt detach) */
  portsScanned(found: boolean, sysex: boolean): void {
    bus.dirty = true;
    if (found || !sysex) return;
    if (this.state === 'off' || this.state === 'connecting' || this.state === 'noanswer' || this.state === 'busy' || this.state === 'nooutput') this.setState('noport');
  },

  /** Bei jedem Hot-Plug werden alle Treiber kurz getrennt; nur wenn der K.O. II danach fehlt, wirklich trennen */
  maybeGone(): void {
    this.pendingGone = true;
    queueMicrotask(() => { if (this.pendingGone) this.detach(); });
  },
  detach(): void {
    const had = !!(this.client || this.output) || this.state === 'connecting';
    this.epoch++;
    this.client = null; this.input = null; this.output = null; this.slots = []; this.names.clear(); this.pending = null;
    this.dropLock();
    this.log('detach');
    if (this.state === 'wedged') { bus.dirty = true; return; }   // Sperre bleibt: nur manuell neu verbinden
    if (had && this.state !== 'nosysex') this.state = 'search';
    bus.dirty = true;
  },
  handleSysex(data: Uint8Array): void {
    this.client?.handle(data);
    if (this.client?.wedged && this.state !== 'wedged') this.fail(new Ko2DebugFrameError(this.client.wedged));
  },

  fail(e: unknown): void {
    const msg = (e as Error).message || String(e);
    if (e instanceof Ko2DebugFrameError) {
      this.state = 'wedged';
      this.wedgedLock = true;
      this.lastError = msg;
      status('K.O. II IM FEHLERZUSTAND · K.O. II AUS- UND WIEDER EINSCHALTEN, DANN NEU VERBINDEN', 'err', 0);
    } else {
      if (this.state === 'busy-op') this.state = 'ready';
      this.lastError = msg;
      status('K.O. II: ' + msg.toUpperCase(), 'err', 7000);
    }
    this.progress = { label: '', frac: 0 };
    bus.dirty = true;
  },

  /** Laufender Hintergrund-Zugriff (Namen nachladen) – Vordergrund-Aktionen warten kurz darauf statt abzubrechen */
  bg: null as Promise<unknown> | null,
  bgYield: false,

  async run<T>(label: string, fn: (c: Ko2Client) => Promise<T>): Promise<T | null> {
    if (this.bg && this.state === 'busy-op') { this.bgYield = true; await this.bg.catch(() => undefined); }
    const c = this.client;
    if (!c || this.state === 'wedged') { status(this.state === 'wedged' ? 'ERST K.O. II AUS-/EINSCHALTEN UND NEU VERBINDEN' : 'K.O. II NICHT VERBUNDEN', 'err'); return null; }
    if (this.state === 'busy-op') { status('K.O. II IST NOCH BESCHÄFTIGT', 'err', 2000); return null; }
    if (this.state !== 'ready') { status(this.msg(), 'err', 4000); return null; }
    if (Date.now() - c.foreign.last < 3000) { status(BUSY_MSG.foreign, 'err', 6000); return null; }
    this.state = 'busy-op'; this.progress = { label, frac: 0 }; bus.dirty = true;
    try {
      const r = await fn(c);
      this.state = 'ready';
      return r;
    } catch (e) { this.fail(e); return null; }
    finally { if (this.state === 'busy-op') this.state = 'ready'; this.setProgress('', 0); }
  },

  /** Gerätelisten übernehmen und bekannte Namen einsetzen */
  applyList(list: Ko2Slot[]): void {
    const present = new Set(list.map(s => s.slot));
    for (const k of [...this.names.keys()]) if (!present.has(k)) this.names.delete(k);
    this.slots = list.map(s => ({ ...s, name: this.names.get(s.slot) || s.name })).sort((a, b) => a.slot - b.slot);
  },

  async refresh(): Promise<void> {
    const r = await this.run('LISTE LADEN', c => c.listSounds());
    if (r) { this.applyList(r); status(`K.O. II · ${r.length} SAMPLES · ${(this.usedBytes() / 1048576).toFixed(1)} MB BELEGT`, 'ok'); }
    bus.dirty = true;
  },

  /**
   * Upload-Plan: Samples der Reihe nach ab `start` auf Slots verteilen.
   * skipOccupied = true → belegte Slots überspringen (sicher), sonst ersetzen.
   */
  /**
   * Runde 11: jedes Sample in den nächsten freien Slot seiner Kategorie (ohne Kategorie → USER 1).
   * `over` = passt nicht mehr in seine Kategorie. `force` legt alle in diese Kategorie, `used` teilt reservierte Slots.
   */
  planByCat(samples: Sample[], skipOccupied: boolean, force: SlotCat | null = null, used = new Set<number>()): { items: UploadPlanItem[]; over: Sample[] } {
    const items: UploadPlanItem[] = [], over: Sample[] = [];
    for (const smp of samples) {
      const c = force || PLAN.byId(smp.category) || PLAN.fallback();
      let slot = c.from;
      while (slot <= c.to && (used.has(slot) || (skipOccupied && this.occupied(slot)))) slot++;
      if (slot > c.to) { over.push(smp); continue; }
      used.add(slot);
      items.push({ smp, slot, replaces: this.occupied(slot) });
    }
    return { items, over };
  },

  plan(samples: Sample[], start: number, skipOccupied: boolean): UploadPlanItem[] {
    const out: UploadPlanItem[] = [];
    let slot = Math.max(1, Math.min(999, Math.round(start)));
    for (const smp of samples) {
      while (slot <= 999 && skipOccupied && this.occupied(slot)) slot++;
      if (slot > 999) break;
      out.push({ smp, slot, replaces: this.occupied(slot) });
      slot++;
    }
    return out;
  },

  /**
   * Rendert jedes Sample exakt wie der WAV-Export (renderSample, Render-Cache), nur mit der gewählten Upload-Rate,
   * überträgt es und trägt den Slot in die Geräte-Karte ein (folderId = Ordner, aus dem geladen wurde).
   */
  async upload(plan: UploadPlanItem[], folderId: string | null = null): Promise<number> {
    const ok: number[] = [];
    let err = '';
    await DEVMAP.ensure();
    await this.run('ÜBERTRAGUNG', async c => {
      try {
        for (let i = 0; i < plan.length; i++) {
          if (i) await sleep(SAMPLE_GAP_MS);   // dem FILE-Subsystem zwischen zwei Dateien Luft lassen
          await this.uploadOne(c, plan[i].smp, plan[i].slot, folderId, i, plan.length);
          ok.push(plan[i].slot);
        }
      } catch (e) { err = e instanceof Error ? e.message : String(e); if (e instanceof Ko2DebugFrameError) throw e; }
      finally { try { this.applyList(await c.listSounds()); } catch { /* Anzeige bleibt, Fehler steht im Protokoll */ } }   // Anzeige = was wirklich auf dem K.O. II liegt
    });
    if (err) status(`ÜBERTRAGUNG GESTOPPT BEI SLOT ${plan[ok.length]?.slot ?? '?'} · ${err} · FERTIG: ${ok.length ? ok.join(', ') : 'KEINER'}`, 'err', 15000);
    else if (ok.length) status(`${ok.length} SAMPLE${ok.length > 1 ? 'S' : ''} AUF DEN K.O. II ÜBERTRAGEN UND GEPRÜFT`, 'ok', 6000);
    return ok.length;
  },

  /**
   * Verwaiste Dateien unter /sounds: fid außerhalb 1–999, ohne Namen oder ohne lesbare Metadaten.
   * Nur Node 1000 (Samples), Projekte werden nie gelesen.
   */
  async findOrphans(): Promise<{ found: { fid: number; size: number; name: string; why: string }[]; checked: number; bytes: number } | null> {
    return this.run('VERWAISTE DATEIEN SUCHEN', async c => {
      const nodes = (await c.listSoundNodes()).filter(n => n.id !== 1000);
      const out: { fid: number; size: number; name: string; why: string }[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        this.setProgress(`PRÜFE ${i + 1}/${nodes.length}`, i / nodes.length);
        const why = n.id < 1 || n.id > 999 ? 'FID AUSSERHALB 1–999' : !n.name.trim() ? 'OHNE NAMEN' : !(await c.nodeMeta(n.id)) ? 'OHNE METADATEN' : '';
        if (why) out.push({ fid: n.id, size: n.size, name: n.name, why });
      }
      return { found: out, checked: nodes.length, bytes: nodes.reduce((a, n) => a + n.size, 0) };
    });
  },
  async deleteOrphans(fids: number[]): Promise<number> {
    let n = 0;
    await this.run('AUFRÄUMEN', async c => {
      for (const fid of fids) { this.setProgress(`LÖSCHE fid ${fid}`, n / fids.length); await c.deleteSoundNode(fid); DEVMAP.drop(fid); n++; }
      DEVMAP.save();
      this.applyList(await c.listSounds());
    });
    return n;
  },

  /** Upload-Protokoll für die Diagnose (je Sample: Slot, Bytes, Ergebnis, Dauer; max. 100) */
  uploadLog: [] as { t: string; slot: number; bytes: number; ch?: number; rate?: number; mode?: Ko2UploadMode; ok: boolean; ms: number; put?: string; meta?: string; err?: string; code?: number }[],
  /** UPLOAD-MODUS (⚙ ERWEITERT): tool = wie das Sample-Tool (Standard ab v2.11) · legacy = bis v2.10 – `kolab.ko2upmode` */
  uploadMode: ((): Ko2UploadMode => { try { return localStorage.getItem('kolab.ko2upmode') === 'legacy' ? 'legacy' : 'tool'; } catch { return 'tool'; } })(),
  setUploadMode(m: Ko2UploadMode): void { this.uploadMode = m; try { localStorage.setItem('kolab.ko2upmode', m); } catch { /* ok */ } this.log('upmode:' + m); bus.dirty = true; },
  /** STEREO ALS MONO LADEN (halbe Größe) – `kolab.ko2mono` */
  monoUpload: (() => { try { return localStorage.getItem('kolab.ko2mono') === '1'; } catch { return false; } })(),
  setMono(on: boolean): void { this.monoUpload = on; try { localStorage.setItem('kolab.ko2mono', on ? '1' : '0'); } catch { /* ok */ } bus.dirty = true; },

  /** Ein Sample in einen Slot (innerhalb von run): Render-Cache → PUT → Geräte-Karte → Durchsatz messen */
  async uploadOne(c: Ko2Client, smp: Sample, slot: number, folderId: string | null, i: number, n: number): Promise<void> {
    this.setProgress(`RENDER ${i + 1}/${n} · ${smp.name}`, i / n);
    const r = await renderForKo2(smp, this.uploadRate, this.monoUpload);
    // Metadaten müssen exakt zum PCM passen (Kanäle, Rate, Länge) – sonst gar nicht erst senden
    if (r.rate !== this.uploadRate || r.pcm.length !== r.frames * r.ch * 2) throw new Error(`${smp.name}: PCM passt nicht zu den Metadaten (${r.pcm.length} Byte, ${r.frames} Frames, ${r.ch} Kanäle, ${r.rate} Hz)`);
    const t0 = performance.now();
    const log = (ok: boolean, err?: string, code?: number) => {
      this.uploadLog.push({ t: new Date().toISOString().slice(11, 23), slot, bytes: r.pcm.length, ch: r.ch, rate: r.rate, mode: this.uploadMode, ok, ms: Math.round(performance.now() - t0),
        put: c.lastPutAnswer.map(b => b.toString(16).padStart(2, '0')).join(' '), ...(ok ? { meta: JSON.stringify(c.lastMeta).slice(0, 160) } : {}), ...(err ? { err } : {}), ...(code != null ? { code } : {}) });
      if (this.uploadLog.length > 100) this.uploadLog.shift();
    };
    try {
      await c.uploadSound(slot, r.pcm, {
        name: smp.name, channels: r.ch, samplerate: r.rate, mode: this.uploadMode, // echte Rate des Renders
        onProgress: f => this.setProgress(`SLOT ${slot} · ${smp.name}`, (i + f) / n),
      });
    } catch (e) { log(false, e instanceof Error ? e.message : String(e), (e as { status?: number }).status); throw e; }
    log(true);
    THROUGHPUT.measure(r.pcm.length, performance.now() - t0);
    this.names.set(slot, ko2Name(smp.name));
    this.waves.delete(slot);
    const entry = { slot, flags: 0, bytes: r.pcm.length, name: ko2Name(smp.name) };
    this.slots = [...this.slots.filter(s => s.slot !== slot), entry].sort((a, b) => a.slot - b.slot);
    DEVMAP.set(slot, { sampleId: smp.id, hash: slotHash(r.key, smp), folderId, writtenAt: Date.now(), bytes: r.pcm.length, sh: hashOf(smp) });
    DEVMAP.save();
  },

  async remove(slots: number[]): Promise<number> {
    let done = 0;
    await this.run('LÖSCHEN', async c => {
      for (let i = 0; i < slots.length; i++) {
        this.setProgress(`LÖSCHE SLOT ${slots[i]}`, i / slots.length);
        await c.deleteSound(slots[i]);
        done++;
      }
      for (const s of slots) { this.names.delete(s); this.waves.delete(s); DEVMAP.drop(s); }
      DEVMAP.save();
      this.applyList(await c.listSounds());   // Liste ist maßgeblich
    });
    if (done) status(`${done} SLOT${done > 1 ? 'S' : ''} AUF DEM K.O. II GELÖSCHT`, 'ok', 5000);
    return done;
  },

  /** Wellenform-Cache pro Slot (nur auf Anforderung gelesen, nie ganze Bänke) */
  waves: new Map<number, Ko2Wave>(),
  /** Echte Pad-Drücke am Gerät (nur Anzeige im Web-K.O.-II, kein Auslösen) */
  padNote: null as ((ch: number, note: number, vel: number) => void) | null,
  lastNote: null as { ch: number; note: number; t: number } | null,
  notePressed(ch: number, note: number, vel: number): void {
    this.lastNote = { ch, note, t: Date.now() };
    this.padNote?.(ch, note, vel);
    bus.dirty = true;
  },
  wave(slot: number): Ko2Wave | null {
    const w = this.waves.get(slot), s = this.occupied(slot);
    if (w && (!s || s.bytes !== w.bytes)) { this.waves.delete(slot); return null; }
    return w || null;
  },
  async readWave(slot: number): Promise<Ko2Wave | null> {
    const s = this.occupied(slot);
    if (!s) return null;
    const w = await this.run('WELLENFORM LADEN', async c => {
      const meta = await c.getSampleMeta(slot);
      const pcm = await c.readSound(slot, f => { this.setProgress(`WELLENFORM SLOT ${slot}`, f); });
      const ch = meta.channels === 2 ? 2 : 1, rate = Number(meta.samplerate) || KO2_NATIVE_RATE;
      const buf = pcmToBuffer(pcm, ch, rate);
      if (typeof meta.name === 'string' && meta.name) { s.name = meta.name; this.names.set(slot, meta.name); }
      return buf ? { bytes: s.bytes, buf, meta } : null;
    });
    if (w) this.waves.set(slot, w);
    return w;
  },

  async audition(slot: number): Promise<void> { await this.run('VORHÖREN', c => c.audition(slot)); },

  async rename(slot: number, name: string): Promise<void> {
    const ok = await this.run('UMBENENNEN', c => c.setSampleMeta(slot, { name: ko2Name(name) }));
    if (ok !== null) this.names.set(slot, ko2Name(name));
    if (ok !== null) status(`SLOT ${slot} HEISST JETZT „${ko2Name(name)}“`, 'ok');
  },

  /**
   * Namen im Hintergrund nachladen, solange die Liste nur Dateinamen wie „043.pcm“ zeigt (ältere Uploads, Werks-Samples).
   * In kleinen Paketen; jede Vordergrund-Aktion (run) hat Vorrang. Fehler bleiben still (Name bleibt dann die Nummer).
   */
  async autoNames(): Promise<void> {
    if (this.bg) return;
    const ep = this.epoch;
    const todo = () => this.slots.filter(s => !this.names.has(s.slot) && /^\d{1,3}(\.pcm)?$/i.test(s.name.trim())).map(s => s.slot);
    for (let guard = 0; guard < 200 && ep === this.epoch && this.client; guard++) {
      const list = todo();
      if (!list.length) break;
      if (this.state !== 'ready') { await sleep(800); continue; }
      const c = this.client, batch = list.slice(0, 6);
      this.state = 'busy-op'; this.bgYield = false; this.progress = { label: 'NAMEN LADEN', frac: 0 };
      const job = (async () => {
        for (const sl of batch) {
          if (this.bgYield || ep !== this.epoch) break;
          let nm = '';
          try { const m = await c.getSampleMeta(sl); if (typeof m.name === 'string') nm = m.name.trim(); }
          catch (e) { if (e instanceof Ko2DebugFrameError) throw e; }
          const s = this.occupied(sl);
          this.names.set(sl, nm || (s?.name ?? ''));
          if (s && nm) s.name = nm;
        }
      })();
      this.bg = job;
      try { await job; } catch (e) { this.bg = null; this.fail(e); return; }
      this.bg = null;
      if (this.state === 'busy-op') { this.state = 'ready'; this.progress = { label: '', frac: 0 }; }
      bus.dirty = true;
      await sleep(40);
    }
  },

  /** Namen aus den Metadaten nachladen (LIST liefert nur Dateinamen wie „043.pcm“) */
  async loadNames(slots: number[]): Promise<void> {
    await this.run('NAMEN LADEN', async c => {
      for (let i = 0; i < slots.length; i++) {
        this.setProgress(`NAMEN ${i + 1}/${slots.length}`, i / slots.length);
        const m = await c.getSampleMeta(slots[i]);
        const s = this.occupied(slots[i]);
        if (s && typeof m.name === 'string' && m.name) { s.name = m.name; this.names.set(slots[i], m.name); }
        if (s) (s as Ko2Slot & { meta?: unknown }).meta = m;
      }
    });
  },

  /** Slots vom Gerät als neue Samples in die KO-LAB-Liste holen (z. B. zum Bearbeiten) */
  async pull(slots: number[]): Promise<number> {
    let done = 0;
    await this.run('ZURÜCKHOLEN', async c => {
      for (let i = 0; i < slots.length; i++) if (await this.fetchSlot(c, slots[i], i, slots.length)) done++;
    });
    if (done) { status(`${done} SAMPLE${done > 1 ? 'S' : ''} VOM K.O. II IN DIE LISTE GEHOLT`, 'ok', 5000); bus.dirty = true; }
    return done;
  },

  /** Einen Slot lesen (Metadaten + PCM, nie über die Dateigröße hinaus) und als neues KO-LAB-Sample anlegen (innerhalb von run) */
  async fetchSlot(c: Ko2Client, slot: number, i: number, n: number): Promise<Sample | null> {
    this.setProgress(`HOLE SLOT ${slot}`, i / n);
    const meta = await c.getSampleMeta(slot);
    const pcm = await c.readSound(slot, f => { this.setProgress(`HOLE SLOT ${slot}`, (i + f) / n); });
    const ch = meta.channels === 2 ? 2 : 1, rate = Number(meta.samplerate) || KO2_NATIVE_RATE;
    const buf = pcmToBuffer(pcm, ch, rate);
    if (!buf) return null;
    const sl = this.occupied(slot);
    if (sl) this.waves.set(slot, { bytes: sl.bytes, buf, meta });
    const set = clone(INIT_SETTINGS), hw = holder().settings.workshop;
    set.workshop.rate = hw.rate;
    set.workshop.channel = ch === 1 ? 'mono' : 'stereo';
    const name = (typeof meta.name === 'string' && meta.name) || `KO2_${String(slot).padStart(3, '0')}`;
    const smp = addSample(name, buf, { settings: set, preset: null, presetDirty: false });
    smp.category = PLAN.of(slot)?.id ?? null;
    return smp;
  },
};

DEVMAP.bytesOf = slot => KO2.occupied(slot)?.bytes ?? null;
DEVMAP.deviceKey = () => (KO2.info?.serial ? 'sn:' + KO2.info.serial : 'default');

/** Für Diagnose in der Browser-Konsole erreichbar (window.__KO2) */
(globalThis as unknown as { __KO2?: typeof KO2 }).__KO2 = KO2;
