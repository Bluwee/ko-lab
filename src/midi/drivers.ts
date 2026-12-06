/* =====================================================================
   MIDI-TREIBER: Novation Launchpad + generische Keyboards/Pad-Controller
   ===================================================================== */
import { KO2 } from './ko2Device';
import { isKo2Port } from './ko2Sysex';
import type { MidiDriver } from './types';

/**
 * Teenage Engineering EP-133 K.O. II über USB-C: Sample-Bibliothek per SysEx (FILE-Protokoll).
 * Pad-Noten vom Gerät werden bewusst NICHT an KO-LAB weitergereicht (sonst klingt alles doppelt).
 */
export const ko2Driver: MidiDriver = {
  id: 'ko2',
  label: 'K.O. II',
  needsSysex: true,
  // Name enthält EP-133/K.O. II; Fallback: Hersteller (falls Windows den Namen verfremdet)
  match: input => isKo2Port(input.name) || (/teenage/i.test(input.manufacturer || '') && /133|k\.?\s?o/i.test(input.name || '')),
  attach(ctx) { KO2.attachPort(ctx.input, ctx.output, ctx.name, ctx.sysex); },
  detach() { KO2.maybeGone(); },
  // Pad-Noten nie auslösen (sonst Doppel-Trigger) – nur im Web-K.O.-II anzeigen
  onMessage(data) {
    const [st, d1, d2 = 0] = data;
    if ((st & 0xF0) === 0x90 && d2 > 0) KO2.notePressed((st & 0x0F) + 1, d1, d2);
    return true;
  },
  onSysex(data) { KO2.handleSysex(data); },
};

/**
 * Novation Launchpad (Mini MK3, X, Pro MK3, MK2 …)
 * – Session/Programmer-Layout (Noten 11–88, Zeile·10 + Spalte): untere linke 3×4-Matrix = Pads 01–12
 *   (oberste Reihe der Matrix = Pads 01–03, wie auf dem K.O. II)
 * – Drum-/Note-Layout (Noten 36–51): wie generische Controller (36 = Pad 01)
 * – LED-Feedback: Note-On auf dem Ausgang (Farbe 5 = Rot/Orange, 0 = aus)
 */
export const launchpadDriver: MidiDriver = {
  id: 'launchpad',
  label: 'LAUNCHPAD',
  match: input => /launchpad/i.test(input.name || ''),
  onMessage(data, ctx) {
    const [st, d1, d2 = 0] = data, cmd = st & 0xF0;
    const isOn = (cmd === 0x90 || cmd === 0xB0) && d2 > 0;
    const isOff = cmd === 0x80 || ((cmd === 0x90 || cmd === 0xB0) && d2 === 0);
    const row = Math.floor(d1 / 10), col = d1 % 10;
    const grid = d1 >= 11 && d1 <= 89 && col >= 1 && col <= 9;
    if (grid && row >= 1 && row <= 4 && col >= 1 && col <= 3) {
      const index = (4 - row) * 3 + (col - 1);
      if (isOn) ctx.emit({ type: 'pad', index, velocity: d2 / 127 });
      return isOn || isOff;
    }
    if (cmd === 0x90 || cmd === 0x80) {
      if (isOn) ctx.emit({ type: 'noteon', note: d1, velocity: d2 / 127 });
      else if (isOff) ctx.emit({ type: 'noteoff', note: d1 });
      return true;
    }
    return false;
  },
  lightPad(index, on, ctx) {
    if (!ctx.output) return;
    const row = 4 - Math.floor(index / 3), col = (index % 3) + 1;
    try { ctx.output.send([0x90, row * 10 + col, on ? 5 : 0]); } catch { /* Gerät getrennt */ }
  },
};

/** Generisch: USB-Keyboards, MPD/MPK, Drum-Pads (Noten 36–47 = Pads 01–12) */
export const genericDriver: MidiDriver = {
  id: 'generic',
  label: 'MIDI',
  match: () => true,
  onMessage(data, ctx) {
    const [st, d1, d2 = 0] = data, cmd = st & 0xF0;
    if (cmd === 0x90 && d2 > 0) { ctx.emit({ type: 'noteon', note: d1, velocity: d2 / 127 }); return true; }
    if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) { ctx.emit({ type: 'noteoff', note: d1 }); return true; }
    if (cmd === 0xB0) { ctx.emit({ type: 'cc', cc: d1, value: d2 / 127, channel: st & 0x0F }); return true; }
    return false;
  },
};

/** Treiber-Registry in Prioritätsreihenfolge (K.O. II vor allem anderen, generisch zuletzt) */
export const DRIVERS: MidiDriver[] = [ko2Driver, launchpadDriver, genericDriver];
