/* =====================================================================
   BUS – entkoppelt Audio-/MIDI-/MIC-Module von der UI-Schicht.
   Die UI registriert ihre Implementierungen beim Boot (ui/app.ts).
   ===================================================================== */

export type StatusKind = 'ok' | 'err' | 'busy' | '';

export const bus = {
  /** UI muss im nächsten Frame neu gezeichnet werden */
  dirty: true,
  /** Waveform muss neu gezeichnet werden */
  waveDirty: true,
  status: (_msg: string, _kind: StatusKind = 'ok', _hold = 3200): void => { /* von UI ersetzt */ },
  onTransport: (): void => { /* von UI ersetzt */ },
  onAudioInit: (_ctx: AudioContext): void => { /* von UI ersetzt */ },
  /** Einstellungen des aktiven Halters haben sich extern geändert (z. B. MIC → PLAY-Tonart) */
  syncControls: (): void => { /* von UI ersetzt */ },
};

export const markDirty = (): void => { bus.dirty = true; };
export const status = (msg: string, kind: StatusKind = 'ok', hold = 3200): void => bus.status(msg, kind, hold);
