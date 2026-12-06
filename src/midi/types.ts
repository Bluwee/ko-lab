/* =====================================================================
   MIDI-TREIBER-SCHNITTSTELLE
   Jeder Treiber erkennt „seine“ Geräte und übersetzt Rohdaten in App-Ereignisse.
   Vorbereitet für den nächsten Meilenstein: `ko2Sysex.ts` (EP-133 K.O. II über USB-C SysEx),
   der zusätzlich `sysex: true` anfordert und `onSysex`/`send` nutzt.
   ===================================================================== */

export type MidiEvent =
  | { type: 'pad'; index: number; velocity: number }
  | { type: 'noteon'; note: number; velocity: number }
  | { type: 'noteoff'; note: number }
  | { type: 'cc'; cc: number; value: number; channel: number };

export interface MidiDriverContext {
  /** Eingang des Geräts (z. B. zum expliziten Öffnen) */
  input: MIDIInput;
  /** Ausgang des gleichen Geräts (für LED-Feedback, SysEx-Handshake …) */
  output: MIDIOutput | null;
  /** Portname (z. B. „EP-133“) */
  name: string;
  /** Wurde SysEx-Zugriff vom Browser erlaubt? */
  sysex: boolean;
  emit(e: MidiEvent): void;
}

export interface MidiDriver {
  readonly id: string;
  readonly label: string;
  /** Benötigt der Treiber SysEx-Zugriff? (z. B. K.O. II Sample-Transfer) */
  readonly needsSysex?: boolean;
  /** Passt der Treiber zu diesem Eingang? Reihenfolge der Registry = Priorität */
  match(input: MIDIInput): boolean;
  /** Gerät verbunden (z. B. Programmer-Mode aktivieren, LEDs initialisieren) */
  attach?(ctx: MidiDriverContext): void;
  detach?(ctx: MidiDriverContext): void;
  /** Kanal-/Notenmeldungen übersetzen; true = verarbeitet */
  onMessage(data: Uint8Array, ctx: MidiDriverContext): boolean;
  /** SysEx-Nachrichten (F0 … F7) – für ko2Sysex.ts */
  onSysex?(data: Uint8Array, ctx: MidiDriverContext): void;
  /** Visuelles Feedback auf dem Controller (Pad leuchtet beim Abspielen) */
  lightPad?(index: number, on: boolean, ctx: MidiDriverContext): void;
}
