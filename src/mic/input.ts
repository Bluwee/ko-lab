/* =====================================================================
   MIKROFON-EINGANG – Geräteauswahl (intern / USB-C / Audio-Interface),
   Input-Gain, Pegel, Analyse-Abgriff. KEIN Lautsprecher-Monitoring (Feedback-Schutz):
   der Eingang endet in einem stummen Sink (Gain 0).
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { isKo2Audio } from '../audio/output';
import { dbToGain } from '../audio/util';

export type MicErrorCode = 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown';

export class MicError extends Error {
  constructor(readonly code: MicErrorCode, message: string) { super(message); }
}

export function micSupport(): { ok: true } | { ok: false; code: MicErrorCode; message: string } {
  if (!window.isSecureContext) return { ok: false, code: 'insecure', message: 'MIKROFON BRAUCHT HTTPS ODER LOCALHOST · SEITE ÜBER HTTPS ÖFFNEN' };
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return { ok: false, code: 'unsupported', message: 'DIESER BROWSER UNTERSTÜTZT KEINE MIKROFON-AUFNAHME' };
  return { ok: true };
}

export async function listInputs(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter(d => d.kind === 'audioinput');
}

/** Gerätetyp grob erkennen (für die Anzeige im Dropdown) */
export function deviceKind(label: string): string {
  if (isKo2Audio(label)) return 'K.O. II';
  const l = label.toLowerCase();
  if (/usb|interface|scarlett|focusrite|motu|audient|steinberg|ur22|irig|zoom|tascam|presonus|behringer|umc|apollo|ssl|rode|shure|yeti|blue/.test(l)) return 'USB / INTERFACE';
  if (/bluetooth|airpods|headset|buds|hands-free/.test(l)) return 'BLUETOOTH';
  if (/default|standard/.test(l)) return 'STANDARD';
  return 'INTERN';
}

export interface MicLastError { name: string; message: string; constraint: string; at: string; tried: string }

/** Meldungen für „Zugriff verweigert“ – Chrome-Sperre vs. Windows-Datenschutz */
export const MIC_MSG = {
  chrome: 'MIKROFON IM BROWSER GESPERRT · SCHLOSS-SYMBOL IN DER ADRESSLEISTE → WEBSITE-EINSTELLUNGEN → MIKROFON → ZULASSEN',
  windows: 'WINDOWS BLOCKIERT DAS MIKROFON · EINSTELLUNGEN → DATENSCHUTZ UND SICHERHEIT → MIKROFON → MIKROFONZUGRIFF + DESKTOP-APPS ZUGRIFF ERLAUBEN',
  suspended: 'AUDIO PAUSIERT · TIPPEN ZUM AKTIVIEREN',
};

async function micPermission(): Promise<string> {
  try { return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state; } catch { return 'unbekannt'; }
}

export class MicInput {
  stream: MediaStream | null = null;
  src: MediaStreamAudioSourceNode | null = null;
  /** Input-Gain → Analyse & Aufnahme */
  gain: GainNode | null = null;
  /** Stereo-Abgriff (explizit 2 Kanäle) für Capture */
  tap: GainNode | null = null;
  analyser: AnalyserNode | null = null;
  deviceId = '';
  label = '';
  gainDb = 0;
  /** Letzter getUserMedia-Fehler (Diagnose) */
  lastError: MicLastError | null = null;
  /** Hinweis, wenn statt des gewünschten Geräts ein anderes geöffnet wurde */
  fallbackNote = '';
  private buf = new Float32Array(4096);

  get open(): boolean { return !!this.stream; }

  /** Kontext läuft nicht (Autoplay-Sperre ohne Nutzergeste) → Button „TIPPEN ZUM AKTIVIEREN“ */
  get suspended(): boolean { return !!ENGINE.ctx && ENGINE.ctx.state !== 'running'; }

  /** resume() wartet ohne Nutzergeste ewig → nie darauf blockieren */
  async wake(maxMs = 250): Promise<boolean> {
    const ctx = ENGINE.ctx;
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    await Promise.race([ctx.resume().catch(() => undefined), new Promise(r => setTimeout(r, maxMs))]);
    return (ctx.state as string) === 'running';
  }

  private gum(deviceId: string): Promise<MediaStream> {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        // Studio-Aufnahme: keine Sprach-Optimierung des Browsers, keine feste Samplerate
        echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        channelCount: { ideal: 2 },
      },
    });
  }

  private note(e: unknown, tried: string): void {
    const d = e as DOMException & { constraint?: string };
    this.lastError = { name: d?.name || 'Error', message: d?.message || String(e), constraint: d?.constraint || '', at: new Date().toISOString(), tried };
  }

  /**
   * Öffnet das Mikrofon. `deviceId` = Wunschgerät, `label` = dessen gespeicherter Name
   * (IDs ändern sich z. B. nach Browser-Daten löschen → per Name wiederfinden, sonst Standard).
   */
  async start(deviceId = '', label = ''): Promise<void> {
    const sup = micSupport();
    if (!sup.ok) throw new MicError(sup.code, sup.message);
    const ctx = ENGINE.init();
    void this.wake();
    this.stop();
    this.fallbackNote = '';
    let stream: MediaStream | null = null;
    try {
      stream = await this.gum(deviceId);
    } catch (e) {
      this.note(e, deviceId ? 'id' : 'default');
      const name = (e as DOMException).name;
      if (name === 'OverconstrainedError' && deviceId) {
        // Gerät mit dieser ID gibt es nicht mehr → per Name suchen, sonst Standard
        let alt = '';
        try { alt = (await listInputs()).find(d => label && d.label === label && d.deviceId !== deviceId)?.deviceId || ''; } catch { /* ok */ }
        try {
          stream = await this.gum(alt);
          this.fallbackNote = alt ? '' : `„${(label || 'GERÄT').toUpperCase()}“ NICHT GEFUNDEN · STANDARD-MIKROFON GEÖFFNET`;
        } catch (e2) { this.note(e2, alt ? 'label' : 'default'); e = e2; }
      }
      if (!stream) throw await this.mapError(e);
    }
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    this.deviceId = track?.getSettings().deviceId || deviceId;
    this.label = track?.label || 'MIKROFON';
    this.src = new MediaStreamAudioSourceNode(ctx, { mediaStream: stream });
    this.gain = new GainNode(ctx, { gain: dbToGain(this.gainDb) });
    this.tap = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    this.analyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0 });
    this.src.connect(this.gain);
    this.gain.connect(this.tap);
    this.gain.connect(this.analyser);
    // Pull über stummen Sink – niemals hörbar (Feedback-Schutz)
    this.analyser.connect(ENGINE.sink!);
    track?.addEventListener('ended', () => this.stop());
  }

  private async mapError(e: unknown): Promise<MicError> {
    const d = e as DOMException, name = d?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      // „Permission denied by system“ = Windows-Datenschutz; Browser-Recht „granted“ + trotzdem verweigert = ebenfalls Windows
      const perm = await micPermission();
      const sys = /system/i.test(d.message || '') || perm === 'granted';
      return new MicError('denied', sys ? MIC_MSG.windows : MIC_MSG.chrome);
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return new MicError('notfound', 'KEIN MIKROFON GEFUNDEN · GERÄT ANSCHLIESSEN ODER IN WINDOWS AKTIVIEREN');
    if (name === 'NotReadableError' || name === 'AbortError') return new MicError('busy', 'MIKROFON WIRD VON EINER ANDEREN APP BENUTZT ODER IST GESTÖRT · ANDERE APP SCHLIESSEN');
    return new MicError('unknown', 'MIKROFON-FEHLER: ' + ((e as Error)?.message || name));
  }

  /** Diagnose-Daten (MIC-Tab → DIAGNOSE KOPIEREN) */
  async diagnose(): Promise<Record<string, unknown>> {
    const track = this.stream?.getAudioTracks()[0];
    let inputs: Array<Record<string, string>> = [];
    try { inputs = (await listInputs()).map(d => ({ id: d.deviceId.slice(0, 8), group: d.groupId.slice(0, 8), label: d.label || '(verborgen)' })); } catch { /* ok */ }
    const c = ENGINE.ctx as (AudioContext & { outputLatency?: number }) | null;
    return {
      app: 'KO-LAB MIC', time: new Date().toISOString(), ua: navigator.userAgent,
      secure: window.isSecureContext, permission: await micPermission(),
      ctx: c ? { state: c.state, sampleRate: c.sampleRate, baseLatency: c.baseLatency, outputLatency: c.outputLatency } : null,
      open: this.open, label: this.label, fallbackNote: this.fallbackNote,
      track: track ? { readyState: track.readyState, muted: track.muted, enabled: track.enabled, settings: { ...track.getSettings(), deviceId: (track.getSettings().deviceId || '').slice(0, 8), groupId: (track.getSettings().groupId || '').slice(0, 8) } } : null,
      lastError: this.lastError, inputs,
    };
  }

  stop(): void {
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    for (const n of [this.src, this.gain, this.tap, this.analyser]) { try { n?.disconnect(); } catch { /* ok */ } }
    this.stream = null; this.src = null; this.gain = null; this.tap = null; this.analyser = null;
  }

  setGainDb(db: number): void {
    this.gainDb = db;
    if (this.gain && ENGINE.ctx) this.gain.gain.setTargetAtTime(dbToGain(db), ENGINE.ctx.currentTime, 0.02);
  }

  /** Aktuelles Analysefenster (4096 Samples, nach Input-Gain) */
  timeData(): Float32Array {
    if (this.analyser) this.analyser.getFloatTimeDomainData(this.buf);
    else this.buf.fill(0);
    return this.buf;
  }

  /** Spitzen- und RMS-Pegel der letzten ~1024 Samples */
  level(): { peak: number; rms: number } {
    const d = this.timeData();
    let pk = 0, ss = 0;
    for (let i = d.length - 1024; i < d.length; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; ss += d[i] * d[i]; }
    return { peak: pk, rms: Math.sqrt(ss / 1024) };
  }
}

export const MIC_INPUT = new MicInput();
