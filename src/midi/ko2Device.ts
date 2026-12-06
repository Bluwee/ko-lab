/* =====================================================================
   K.O. II GERÄTE-DIENST – Verbindung, Slot-Liste, Speicher, Upload/Löschen/Vorhören/Zurückholen
   Nutzt den FILE-Client aus ko2Sysex.ts. Nur Sample-Bibliothek (/sounds), keine Projekte.
   ===================================================================== */
import { renderSample } from '../audio/render';
import { bus, status } from '../state/bus';
import { INIT_SETTINGS, clone } from '../state/settings';
import { addSample, holder, type Sample } from '../state/store';
import { KO2_NATIVE_RATE, KO2_RATES, Ko2Client, Ko2DebugFrameError, ko2Name, toPcm16, type Ko2FrameLog, type Ko2Rate, type Ko2Slot } from './ko2Sysex';

/** Werkseitige Bänke laut Gerät/Sample-Tool (Hunderter-Blöcke) */
export const KO2_BANKS = [
  { from: 1, to: 99, label: 'KICKS' },
  { from: 100, to: 199, label: 'SNARES' },
  { from: 200, to: 299, label: 'CYMBALS' },
  { from: 300, to: 399, label: 'PERC' },
  { from: 400, to: 499, label: 'BASS' },
  { from: 500, to: 599, label: 'MELODIC' },
  { from: 600, to: 699, label: 'LOOPS' },
  { from: 700, to: 799, label: 'USER 1' },
  { from: 800, to: 899, label: 'USER 2' },
  { from: 900, to: 999, label: '900–999' },
] as const;
export const bankOf = (slot: number) => KO2_BANKS.find(b => slot >= b.from && slot <= b.to)!;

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
  noport: 'K.O. II NICHT IN DER MIDI-LISTE · USB-C-DATENKABEL (KEIN LADEKABEL) · GERÄT EIN · ANDEREN USB-PORT',
  nooutput: 'EP-133-EINGANG OHNE AUSGANG · DIAGNOSE KOPIEREN UND SENDEN',
  busy: 'PORT BELEGT · SAMPLE-TOOL, ZWEITEN KO-LAB-TAB ODER DAW SCHLIESSEN, DANN NEU VERBINDEN',
  nosysex: 'SYSEX NICHT ERLAUBT · AUF VERBINDEN TIPPEN UND „MIDI-GERÄTE STEUERN“ ZULASSEN',
  connecting: 'VERBINDE …',
  noanswer: 'K.O. II ANTWORTET NICHT · GERÄT AUS/EIN, NEU VERBINDEN',
  ready: 'VERBUNDEN',
  'busy-op': 'ARBEITET …',
  wedged: 'FEHLERZUSTAND · GERÄT AUS/EIN, DANN NEU VERBINDEN',
};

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
  state: 'off' as Ko2State,
  slots: [] as Ko2Slot[],
  /** Namen aus den Metadaten (LIST liefert nur Dateinamen) – bleibt über Listen-Aktualisierungen erhalten */
  names: new Map<number, string>(),
  /** Kapazität in MB (128 = aktuelle Hardware, 64 = erste Geräte) */
  capacityMb: (() => { try { return Number(localStorage.getItem('kolab.ko2mem')) === 64 ? 64 : 128; } catch { return 128; } })(),
  /** Upload-Samplerate (Standard 46,875 kHz; 32 / 26,25 kHz ab OS 2.5) */
  uploadRate: ((): Ko2Rate => { try { const r = Number(localStorage.getItem('kolab.ko2rate')); return (KO2_RATES as readonly number[]).includes(r) ? r as Ko2Rate : KO2_NATIVE_RATE; } catch { return KO2_NATIVE_RATE; } })(),
  progress: { label: '', frac: 0 },
  lastError: '',

  setCapacity(mb: 64 | 128): void { this.capacityMb = mb; try { localStorage.setItem('kolab.ko2mem', String(mb)); } catch { /* ok */ } bus.dirty = true; },
  setUploadRate(r: Ko2Rate): void { this.uploadRate = r; try { localStorage.setItem('kolab.ko2rate', String(r)); } catch { /* ok */ } bus.dirty = true; },
  usedBytes(): number { return this.slots.reduce((a, s) => a + s.bytes, 0); },
  occupied(slot: number): Ko2Slot | null { return this.slots.find(s => s.slot === slot) || null; },

  pendingGone: false,
  /** Kopfzeile: `EP-133 · OS 2.5.1 · VERBUNDEN` */
  headline(): string {
    const f = this.info, prod = (f && (f.product || f.sku)) || '', os = f && (f.os_version || f.sw_version);
    const parts = [];
    if (prod || this.portName) parts.push((prod || this.portName).toUpperCase());
    if (os && (this.state === 'ready' || this.state === 'busy-op')) parts.push('OS ' + os.toUpperCase());
    parts.push(this.state === 'ready' || this.state === 'busy-op' || this.state === 'connecting' ? KO2_STATE_MSG[this.state] : KO2_STATE_MSG[this.state].split(' · ')[0]);
    return parts.join(' · ');
  },
  setState(st: Ko2State): void { this.state = st; bus.dirty = true; },

  /**
   * Vom MIDI-Treiber aufgerufen, sobald ein K.O.-II-Eingang erkannt wurde (auch bei Hot-Plug).
   * Ablauf: Ports öffnen → GREET → FILE INIT → LIST.
   */
  attachPort(input: MIDIInput | null, output: MIDIOutput | null, name: string, sysex: boolean): void {
    this.pendingGone = false;
    this.portName = name;
    if (!sysex) { this.client = null; this.setState('nosysex'); return; }
    if (!output) { this.client = null; this.input = input; this.output = null; this.setState('nooutput'); return; }
    if (this.output === output && (this.state === 'ready' || this.state === 'busy-op' || this.state === 'connecting')) return;
    if (this.wedgedLock && !this.manual) { this.client = null; this.setState('wedged'); return; }
    this.manual = false;
    this.pending = this.open(input, output);
  },

  async open(input: MIDIInput | null, output: MIDIOutput): Promise<Ko2State> {
    const ep = ++this.epoch;
    this.input = input; this.output = output; this.client = null; this.info = null; this.greetRaw = ''; this.greetError = ''; this.lastError = '';
    this.setState('connecting');
    try {
      // Windows-MIDI ist exklusiv: belegter Port → InvalidAccessError
      if (input) await input.open();
      await output.open();
    } catch (e) {
      if (ep !== this.epoch) return this.state;
      const err = e as DOMException;
      this.lastError = `${err.name || 'Error'}: ${err.message || ''}`.trim();
      this.setState('busy');
      return this.state;
    }
    if (ep !== this.epoch) return this.state;
    const c = new Ko2Client({ send: frame => output.send(frame) });
    this.client = c; this.frames = c.frames;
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
      this.wedgedLock = false;
      this.setState('ready');
      status(`${this.headline()} · ${list.length} SAMPLES · ${(this.usedBytes() / 1048576).toFixed(1)} MB BELEGT`, 'ok', 5000);
    } catch (e) {
      if (ep !== this.epoch) return this.state;
      if (e instanceof Ko2DebugFrameError) { this.fail(e); return this.state; }
      this.client = null;
      this.lastError = (e as Error).message || String(e);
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
      status('K.O. II IM FEHLERZUSTAND · GERÄT AUS- UND WIEDER EINSCHALTEN, DANN NEU VERBINDEN', 'err', 0);
    } else {
      if (this.state === 'busy-op') this.state = 'ready';
      this.lastError = msg;
      status('K.O. II: ' + msg.toUpperCase(), 'err', 7000);
    }
    this.progress = { label: '', frac: 0 };
    bus.dirty = true;
  },

  async run<T>(label: string, fn: (c: Ko2Client) => Promise<T>): Promise<T | null> {
    const c = this.client;
    if (!c || this.state === 'wedged') { status(this.state === 'wedged' ? 'ERST GERÄT AUS-/EINSCHALTEN UND NEU VERBINDEN' : 'K.O. II NICHT VERBUNDEN', 'err'); return null; }
    if (this.state === 'busy-op') { status('K.O. II IST NOCH BESCHÄFTIGT', 'err', 2000); return null; }
    if (this.state !== 'ready') { status(KO2_STATE_MSG[this.state], 'err', 4000); return null; }
    this.state = 'busy-op'; this.progress = { label, frac: 0 }; bus.dirty = true;
    try {
      const r = await fn(c);
      this.state = 'ready';
      return r;
    } catch (e) { this.fail(e); return null; }
    finally { if (this.state === 'busy-op') this.state = 'ready'; this.progress = { label: '', frac: 0 }; bus.dirty = true; }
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

  /** Rendert jedes Sample exakt wie der WAV-Export (renderSample), nur mit der gewählten Upload-Rate, und überträgt es */
  async upload(plan: UploadPlanItem[]): Promise<number> {
    let done = 0;
    const rate = this.uploadRate;
    await this.run('ÜBERTRAGUNG', async c => {
      for (let i = 0; i < plan.length; i++) {
        const { smp, slot } = plan[i];
        this.progress = { label: `RENDER ${i + 1}/${plan.length} · ${smp.name}`, frac: i / plan.length }; bus.dirty = true;
        const target: Sample = smp.settings.workshop.rate === rate ? smp
          : { ...smp, settings: { ...smp.settings, workshop: { ...smp.settings.workshop, rate } }, analysis: null };
        const r = await renderSample(target);
        const pcm = toPcm16(r.channels);
        await c.uploadSound(slot, pcm, {
          name: smp.name, channels: r.ch === 2 ? 2 : 1, samplerate: r.sampleRate, // echte Rate des Renders
          onProgress: f => { this.progress = { label: `SLOT ${slot} · ${smp.name}`, frac: (i + f) / plan.length }; bus.dirty = true; },
        });
        this.names.set(slot, ko2Name(smp.name));
        const entry = { slot, flags: 0, bytes: pcm.length, name: ko2Name(smp.name) };
        this.slots = [...this.slots.filter(s => s.slot !== slot), entry].sort((a, b) => a.slot - b.slot);
        done++;
      }
      this.applyList(await c.listSounds());
    });
    if (done) status(`${done} SAMPLE${done > 1 ? 'S' : ''} AUF DEN K.O. II ÜBERTRAGEN`, 'ok', 6000);
    return done;
  },

  async remove(slots: number[]): Promise<number> {
    let done = 0;
    await this.run('LÖSCHEN', async c => {
      for (let i = 0; i < slots.length; i++) {
        this.progress = { label: `LÖSCHE SLOT ${slots[i]}`, frac: i / slots.length }; bus.dirty = true;
        await c.deleteSound(slots[i]);
        done++;
      }
      for (const s of slots) this.names.delete(s);
      this.applyList(await c.listSounds());   // Liste ist maßgeblich
    });
    if (done) status(`${done} SLOT${done > 1 ? 'S' : ''} AUF DEM K.O. II GELÖSCHT`, 'ok', 5000);
    return done;
  },

  async audition(slot: number): Promise<void> { await this.run('VORHÖREN', c => c.audition(slot)); },

  async rename(slot: number, name: string): Promise<void> {
    const ok = await this.run('UMBENENNEN', c => c.setSampleMeta(slot, { name: ko2Name(name) }));
    if (ok !== null) this.names.set(slot, ko2Name(name));
    if (ok !== null) status(`SLOT ${slot} HEISST JETZT „${ko2Name(name)}“`, 'ok');
  },

  /** Namen aus den Metadaten nachladen (LIST liefert nur Dateinamen wie „043.pcm“) */
  async loadNames(slots: number[]): Promise<void> {
    await this.run('NAMEN LADEN', async c => {
      for (let i = 0; i < slots.length; i++) {
        this.progress = { label: `NAMEN ${i + 1}/${slots.length}`, frac: i / slots.length }; bus.dirty = true;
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
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        this.progress = { label: `HOLE SLOT ${slot}`, frac: i / slots.length }; bus.dirty = true;
        const meta = await c.getSampleMeta(slot);
        const pcm = await c.readSound(slot, f => { this.progress = { label: `HOLE SLOT ${slot}`, frac: (i + f) / slots.length }; bus.dirty = true; });
        const ch = meta.channels === 2 ? 2 : 1, rate = Number(meta.samplerate) || KO2_NATIVE_RATE;
        const frames = Math.floor(pcm.length / (2 * ch));
        if (!frames) continue;
        const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        const buf = new AudioBuffer({ numberOfChannels: ch, length: frames, sampleRate: rate });
        for (let c2 = 0; c2 < ch; c2++) {
          const d = buf.getChannelData(c2);
          for (let f = 0; f < frames; f++) d[f] = v.getInt16((f * ch + c2) * 2, true) / 32768;
        }
        const set = clone(INIT_SETTINGS), hw = holder().settings.workshop;
        set.workshop.rate = hw.rate;
        set.workshop.channel = ch === 1 ? 'mono' : 'stereo';
        const name = (typeof meta.name === 'string' && meta.name) || `KO2_${String(slot).padStart(3, '0')}`;
        addSample(name, buf, { settings: set, preset: null, presetDirty: false });
        done++;
      }
    });
    if (done) { status(`${done} SAMPLE${done > 1 ? 'S' : ''} VOM K.O. II IN DIE LISTE GEHOLT`, 'ok', 5000); bus.dirty = true; }
    return done;
  },
};

/** Für Diagnose in der Browser-Konsole erreichbar (window.__KO2) */
(globalThis as unknown as { __KO2?: typeof KO2 }).__KO2 = KO2;
