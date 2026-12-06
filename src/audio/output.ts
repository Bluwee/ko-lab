/* =====================================================================
   AUSGABEGERÄT – Wiedergabe des einen Live-AudioContext (Vorschau, Pads, Keys, SEQ, Count-In)
   auf ein wählbares Gerät legen (`AudioContext.setSinkId`, Chrome/Edge ≥ 110).
   Offline-Renders (Export, Analyse, Bounce) sind davon unberührt → Shared-DSP-Regel bleibt.
   ===================================================================== */
import { bus, status } from '../state/bus';
import { ENGINE } from './engine';

/** K.O. II als USB-Audio-Gerät (ab OS 2.5) */
export const isKo2Audio = (label: string | null | undefined): boolean => /EP-?133|K\.?\s?O\.?\s?II/i.test(label || '');

type SinkCtx = AudioContext & { setSinkId(id: string): Promise<void>; sinkId?: string | object };

interface OutPref { deviceId: string; label: string }
const LS_KEY = 'kolab.audio';
const FADE_S = 0.02;

function loadPref(): OutPref {
  try { const p = JSON.parse(localStorage.getItem(LS_KEY) || 'null') as OutPref | null; if (p && typeof p.deviceId === 'string') return { deviceId: p.deviceId, label: String(p.label || '') }; } catch { /* ok */ }
  return { deviceId: '', label: '' };
}

export const OUTPUT = {
  supported: typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype,
  devices: [] as MediaDeviceInfo[],
  /** Wunschgerät des Nutzers ('' = Systemstandard) */
  pref: loadPref(),
  /** tatsächlich aktives Gerät ('' = Systemstandard) */
  active: '',
  activeLabel: '',
  /** Wunschgerät fehlt gerade (USB ab) → läuft auf Standard, kehrt automatisch zurück */
  fallback: false,
  switching: false,
  lastError: '',
  bound: false,

  /** Ohne Mikrofon-Freigabe liefert Chrome leere Gerätenamen */
  get namesHidden(): boolean { return this.devices.some(d => !d.label); },

  bind(): void {
    if (this.bound) return;
    this.bound = true;
    navigator.mediaDevices?.addEventListener?.('devicechange', () => { void this.onDeviceChange(); });
    void this.refresh();
  },

  async refresh(): Promise<void> {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.devices = all.filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    } catch { this.devices = []; }
    bus.dirty = true;
  },

  /** Gerätenamen freigeben: kurz das Mikrofon öffnen und sofort wieder schließen */
  async unlockNames(): Promise<boolean> {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach(t => t.stop());
      await this.refresh();
      // ID der gespeicherten Wahl kann sich nach der Freigabe nicht ändern, aber das Label kommt erst jetzt
      const d = this.find(this.pref);
      if (d && this.pref.deviceId && !this.pref.label) { this.pref.label = d.label; this.save(); }
      return true;
    } catch (e) {
      status('GERÄTENAMEN NICHT FREIGEGEBEN · MIKROFON-ZUGRIFF ERLAUBEN', 'err', 5000);
      this.lastError = (e as DOMException).name || String(e);
      return false;
    }
  },

  find(p: OutPref): MediaDeviceInfo | null {
    if (!p.deviceId) return null;
    return this.devices.find(d => d.deviceId === p.deviceId) || (p.label ? this.devices.find(d => d.label === p.label) : undefined) || null;
  },
  ko2(): MediaDeviceInfo | null { return this.devices.find(d => isKo2Audio(d.label)) || null; },
  save(): void { try { localStorage.setItem(LS_KEY, JSON.stringify(this.pref)); } catch { /* ok */ } },

  /** Nutzerwahl: merken und (falls der Kontext läuft) sofort umschalten */
  async choose(deviceId: string): Promise<boolean> {
    const d = this.devices.find(x => x.deviceId === deviceId);
    this.pref = { deviceId, label: d ? d.label : '' };
    this.save();
    this.fallback = false;
    const ok = await this.apply(deviceId, d ? d.label : '');
    if (ok) status('AUSGABE: ' + this.labelShort(), 'ok', 3000);
    return ok;
  },

  /** Beim Anlegen des Live-Kontexts: gespeicherte Wahl per ID, sonst per Label wiederfinden */
  async onContext(): Promise<void> {
    this.bind();
    if (!this.supported || !this.pref.deviceId) return;
    await this.refresh();
    const d = this.find(this.pref);
    if (d) await this.apply(d.deviceId, d.label);
    else if (!this.namesHidden || !this.pref.label) { this.fallback = true; bus.dirty = true; }
  },

  /** Umschalten mit 20-ms-Ausblendung des Master-Gains (sonst Knackser) */
  async apply(deviceId: string, label: string): Promise<boolean> {
    const ctx = ENGINE.ctx as SinkCtx | null;
    if (!this.supported) return false;
    if (!ctx) { this.active = deviceId; this.activeLabel = label; bus.dirty = true; return true; }   // wird bei init() angewandt
    if (this.active === deviceId && this.sinkOf(ctx) === deviceId) return true;
    this.switching = true; bus.dirty = true;
    const g = ENGINE.out?.gain, t = ctx.currentTime;
    try {
      if (g && ctx.state === 'running') {
        g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + FADE_S);
        await new Promise(r => setTimeout(r, FADE_S * 1000 + 15));
      }
      await ctx.setSinkId(deviceId);
      this.active = deviceId; this.activeLabel = label; this.lastError = '';
      return true;
    } catch (e) {
      const err = e as DOMException;
      this.lastError = `${err.name}: ${err.message}`;
      status('AUSGABE NICHT MÖGLICH: ' + (err.name === 'NotFoundError' ? 'GERÄT NICHT GEFUNDEN' : err.name === 'NotAllowedError' ? 'NICHT ERLAUBT' : (err.message || err.name)).toUpperCase(), 'err', 5000);
      return false;
    } finally {
      if (g) { const t2 = ctx.currentTime; g.cancelScheduledValues(t2); g.setValueAtTime(0, t2); g.linearRampToValueAtTime(1, t2 + FADE_S); }
      this.switching = false; bus.dirty = true;
    }
  },

  sinkOf(ctx: SinkCtx): string { return typeof ctx.sinkId === 'string' ? ctx.sinkId : ''; },

  /** USB ab → Standard; wieder da → zurück zum Wunschgerät */
  async onDeviceChange(): Promise<void> {
    await this.refresh();
    if (!this.supported || !this.pref.deviceId) return;
    const d = this.find(this.pref);
    if (!d && this.active === this.pref.deviceId) {
      this.fallback = true;
      if (ENGINE.ctx) await this.apply('', '');
      status(`AUSGABEGERÄT „${(this.pref.label || 'GERÄT').toUpperCase()}“ GETRENNT · WIEDERGABE ÜBER STANDARD`, 'err', 5000);
    } else if (d && (this.fallback || this.active !== d.deviceId)) {
      this.fallback = false;
      if (await this.apply(d.deviceId, d.label)) status('AUSGABE ZURÜCK AUF ' + this.labelShort(), 'ok', 3500);
    }
    bus.dirty = true;
  },

  labelShort(): string {
    if (!this.active) return 'STANDARD';
    const l = this.activeLabel || this.devices.find(d => d.deviceId === this.active)?.label || 'GERÄT';
    return (isKo2Audio(l) ? 'K.O. II' : l.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')).toUpperCase().slice(0, 28);
  },
  latencyMs(): number | null {
    const c = ENGINE.ctx as (AudioContext & { outputLatency?: number }) | null;
    if (!c) return null;
    return Math.round(((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000);
  },
};
