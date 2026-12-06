/* =====================================================================
   K.O. II GERÄTE-DIENST – Verbindung, Slot-Liste, Speicher, Upload/Löschen/Vorhören/Zurückholen
   Nutzt den FILE-Client aus ko2Sysex.ts. Nur Sample-Bibliothek (/sounds), keine Projekte.
   ===================================================================== */
import { renderSample } from '../audio/render';
import { bus, status } from '../state/bus';
import { INIT_SETTINGS, clone } from '../state/settings';
import { addSample, holder, type Sample } from '../state/store';
import { KO2_NATIVE_RATE, KO2_RATES, Ko2Client, Ko2DebugFrameError, ko2Name, toPcm16, type Ko2Rate, type Ko2Slot } from './ko2Sysex';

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

export type Ko2State = 'off' | 'nosysex' | 'search' | 'ready' | 'busy' | 'wedged';

export interface UploadPlanItem { smp: Sample; slot: number; replaces: Ko2Slot | null }

export const KO2 = {
  client: null as Ko2Client | null,
  output: null as MIDIOutput | null,
  portName: '',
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
  /** Vom MIDI-Treiber aufgerufen, sobald ein K.O.-II-Port erkannt wurde */
  attachPort(output: MIDIOutput | null, name: string, sysex: boolean): void {
    this.pendingGone = false;
    if (!output) return;
    if (!sysex) { this.state = 'nosysex'; this.portName = name; bus.dirty = true; return; }
    if (this.output === output && this.client) return;
    this.output = output; this.portName = name;
    this.client = new Ko2Client({ send: frame => output.send(frame) });
    this.state = 'ready'; this.lastError = '';
    bus.dirty = true;
    void this.refresh();
  },
  /** Bei jedem Hot-Plug werden alle Treiber kurz getrennt; nur wenn der K.O. II danach fehlt, wirklich trennen */
  maybeGone(): void {
    this.pendingGone = true;
    queueMicrotask(() => { if (this.pendingGone) this.detach(); });
  },
  detach(): void {
    this.client = null; this.output = null; this.slots = []; this.names.clear();
    if (this.state !== 'nosysex') this.state = 'search';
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
      this.lastError = msg;
      status('K.O. II IM FEHLERZUSTAND · GERÄT AUS- UND WIEDER EINSCHALTEN, DANN NEU VERBINDEN', 'err', 0);
    } else {
      if (this.state === 'busy') this.state = 'ready';
      this.lastError = msg;
      status('K.O. II: ' + msg.toUpperCase(), 'err', 7000);
    }
    this.progress = { label: '', frac: 0 };
    bus.dirty = true;
  },

  async run<T>(label: string, fn: (c: Ko2Client) => Promise<T>): Promise<T | null> {
    const c = this.client;
    if (!c || this.state === 'wedged') { status(this.state === 'wedged' ? 'ERST GERÄT AUS-/EINSCHALTEN UND NEU VERBINDEN' : 'K.O. II NICHT VERBUNDEN', 'err'); return null; }
    if (this.state === 'busy') { status('K.O. II IST NOCH BESCHÄFTIGT', 'err', 2000); return null; }
    this.state = 'busy'; this.progress = { label, frac: 0 }; bus.dirty = true;
    try {
      const r = await fn(c);
      this.state = 'ready';
      return r;
    } catch (e) { this.fail(e); return null; }
    finally { if (this.state === 'busy') this.state = 'ready'; this.progress = { label: '', frac: 0 }; bus.dirty = true; }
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
