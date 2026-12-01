/* =====================================================================
   MIKROFON-EINGANG – Geräteauswahl (intern / USB-C / Audio-Interface),
   Input-Gain, Pegel, Analyse-Abgriff. KEIN Lautsprecher-Monitoring (Feedback-Schutz):
   der Eingang endet in einem stummen Sink (Gain 0).
   ===================================================================== */
import { ENGINE } from '../audio/engine';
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
  const l = label.toLowerCase();
  if (/usb|interface|scarlett|focusrite|motu|audient|steinberg|ur22|irig|zoom|tascam|presonus|behringer|umc|apollo|ssl|rode|shure|yeti|blue/.test(l)) return 'USB / INTERFACE';
  if (/bluetooth|airpods|headset|buds|hands-free/.test(l)) return 'BLUETOOTH';
  if (/default|standard/.test(l)) return 'STANDARD';
  return 'INTERN';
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
  private buf = new Float32Array(4096);

  get open(): boolean { return !!this.stream; }

  async start(deviceId = ''): Promise<void> {
    const sup = micSupport();
    if (!sup.ok) throw new MicError(sup.code, sup.message);
    const ctx = ENGINE.init();
    if (ctx.state !== 'running') await ctx.resume();
    this.stop();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          // Studio-Aufnahme: keine Sprach-Optimierung des Browsers
          echoCancellation: false, noiseSuppression: false, autoGainControl: false,
          channelCount: { ideal: 2 },
        },
      });
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new MicError('denied', 'MIKROFON-ZUGRIFF VERWEIGERT · IN DEN BROWSER-EINSTELLUNGEN ERLAUBEN');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new MicError('notfound', 'KEIN MIKROFON GEFUNDEN · GERÄT ANSCHLIESSEN');
      if (name === 'NotReadableError' || name === 'AbortError') throw new MicError('busy', 'MIKROFON WIRD VON EINER ANDEREN APP BENUTZT');
      throw new MicError('unknown', 'MIKROFON-FEHLER: ' + ((e as Error).message || name));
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
