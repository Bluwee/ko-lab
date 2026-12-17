/* =====================================================================
   WebMIDI-MANAGER – Geräteerkennung, Treiber-Zuordnung, Hot-Plug
   ===================================================================== */
import { DRIVERS } from './drivers';
import { KO2 } from './ko2Device';
import { isKo2Port } from './ko2Sysex';
import type { MidiDriver, MidiDriverContext, MidiEvent } from './types';

export interface MidiPort {
  input: MIDIInput;
  output: MIDIOutput | null;
  driver: MidiDriver;
  ctx: MidiDriverContext;
}

export type MidiState = 'off' | 'na' | 'denied' | 'ready';

export interface PortInfo { type: 'input' | 'output'; name: string; manufacturer: string; state: string; connection: string; driver: string; partner: string }

export class MidiManager {
  access: MIDIAccess | null = null;
  ports: MidiPort[] = [];
  state: MidiState = 'off';
  /** App-Ereignisse (Pads, Noten, CC) */
  onEvent: (e: MidiEvent, port: MidiPort) => void = () => { /* von UI gesetzt */ };
  onChange: () => void = () => { /* von UI gesetzt */ };
  /** Dev-Hook: Simulator muss geladen sein, bevor requestMIDIAccess fällt (nie echtes WebMIDI im Sim-Test) */
  before: Promise<unknown> = Promise.resolve();
  /** Letzte 20 Port-Ereignisse (statechange + Wächter) für die Diagnose */
  events: { t: number; ev: string }[] = [];
  private sig = '';
  private watch = 0 as ReturnType<typeof setInterval> | 0;

  private logEv(ev: string): void { this.events.push({ t: Date.now(), ev }); if (this.events.length > 20) this.events.shift(); }
  /** Fingerabdruck der verfügbaren Ports (ohne `connection`, sonst löst unser eigenes open() Schleifen aus) */
  private portSig(): string {
    if (!this.access) return '';
    const all = [...this.access.inputs.values(), ...this.access.outputs.values()] as MIDIPort[];
    return all.filter(p => p.state !== 'disconnected').map(p => p.type + ':' + p.id + ':' + p.name).sort().join('|');
  }

  get supported(): boolean { return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'; }

  /**
   * Zugriff anfordern. `sysex` nur für den K.O.-II-Gerätezugriff (Browser fragt dann
   * „MIDI-Geräte steuern und neu programmieren“). Pads/Keys/Launchpad brauchen kein SysEx.
   */
  async connect(sysex = false): Promise<MidiState> {
    await this.before;
    if (!this.supported) { this.state = 'na'; this.onChange(); return this.state; }
    if (this.access && (!sysex || this.access.sysexEnabled)) { this.bind(); return this.state; }
    try {
      if (this.access) this.access.onstatechange = null;
      this.access = await navigator.requestMIDIAccess({ sysex });
      this.access.onstatechange = e => {
        const p = (e as MIDIConnectionEvent).port;
        if (p) this.logEv(`${p.type} „${p.name}“ ${p.state}/${p.connection}`);
        if (this.portSig() !== this.sig) this.bind();   // reine open/close-Wechsel lösen keinen Neuaufbau aus
      };
      this.state = 'ready';
      this.bind();
      // Wächter: manche Windows-Treiber melden Ein-/Ausstecken nicht zuverlässig per statechange → Port-Liste vergleichen
      if (!this.watch) this.watch = setInterval(() => {
        if (this.access && this.portSig() !== this.sig) { this.logEv('wächter: port-liste geändert'); this.bind(); }
      }, 1500);
    } catch {
      this.access = null;
      this.state = 'denied';
      this.onChange();
    }
    return this.state;
  }

  /**
   * Zum Eingang passenden Ausgang finden. Windows benennt die Ports eines Geräts unterschiedlich
   * (Windows-MIDI-Treiber: „EP-133 MIDI IN“ / „EP-133 MIDI OUT“, ältere Treiber: „MIDIIN2 (X)“ / „MIDIOUT2 (X)“).
   */
  private findOutput(input: MIDIInput): MIDIOutput | null {
    if (!this.access) return null;
    const outs = [...this.access.outputs.values()].filter(o => o.state !== 'disconnected');
    const n = normPortName(input.name), sameMf = (o: MIDIOutput) => o.manufacturer === input.manufacturer;
    return outs.find(o => o.name === input.name && sameMf(o))
      || outs.find(o => o.name === input.name)
      || outs.find(o => normPortName(o.name) === n && sameMf(o))
      || outs.find(o => normPortName(o.name) === n)
      || this.onlyKo2Output(input, outs);
  }

  /** Letzte Stufe, nur für den K.O. II: der einzige EP-133-Ausgang (mehrere → gleicher Hersteller zuerst) */
  private onlyKo2Output(input: MIDIInput, outs: MIDIOutput[]): MIDIOutput | null {
    if (!isKo2Port(input.name)) return null;
    const ko = outs.filter(o => isKo2Port(o.name));
    return ko.length === 1 ? ko[0] : ko.find(o => o.manufacturer === input.manufacturer) || ko[0] || null;
  }

  private bind(): void {
    if (!this.access) return;
    this.sig = this.portSig();
    for (const p of this.ports) { p.input.onmidimessage = null; p.driver.detach?.(p.ctx); }
    const inputs = [...this.access.inputs.values()].filter(i => i.state !== 'disconnected');
    this.ports = inputs.map(input => {
      const driver = DRIVERS.find(d => d.match(input))!;
      const output = this.findOutput(input);
      const port = { input, output, driver } as MidiPort;
      port.ctx = { input, output, name: input.name || '', sysex: !!this.access?.sysexEnabled, emit: e => this.onEvent(e, port) };
      input.onmidimessage = (e: MIDIMessageEvent) => {
        const data = e.data;
        if (!data || !data.length) return;
        if (data[0] === 0xF0) { driver.onSysex?.(data, port.ctx); return; }
        driver.onMessage(data, port.ctx);
      };
      driver.attach?.(port.ctx);
      return port;
    });
    KO2.portsScanned(this.ports.some(p => p.driver.id === 'ko2'), !!this.access.sysexEnabled);
    this.onChange();
  }

  /** Alle MIDI-Ports mit Treiber und gefundenem Gegenstück (Diagnose-Panel im K.O.-II-Tab) */
  portInfo(): PortInfo[] {
    if (!this.access) return [];
    const ins = [...this.access.inputs.values()], outs = [...this.access.outputs.values()];
    const pair = new Map<MIDIOutput, MIDIInput>();
    const rows: PortInfo[] = ins.map(i => {
      const o = i.state !== 'disconnected' ? this.findOutput(i) : null;
      if (o) pair.set(o, i);
      return { type: 'input', name: i.name || '', manufacturer: i.manufacturer || '', state: i.state, connection: i.connection,
        driver: DRIVERS.find(d => d.match(i))?.id || '', partner: o ? o.name || '' : '' };
    });
    for (const o of outs) {
      const i = pair.get(o);
      rows.push({ type: 'output', name: o.name || '', manufacturer: o.manufacturer || '', state: o.state, connection: o.connection,
        driver: i ? DRIVERS.find(d => d.match(i))?.id || '' : '', partner: i ? i.name || '' : '' });
    }
    return rows;
  }

  /** LED-Feedback an alle Controller, die es unterstützen */
  lightPad(index: number, on: boolean): void {
    for (const p of this.ports) p.driver.lightPad?.(index, on, p.ctx);
  }

  label(): { text: string; live: boolean } {
    switch (this.state) {
      case 'na': return { text: 'N/A', live: false };
      case 'denied': case 'off': return { text: 'OFF', live: false };
    }
    if (!this.ports.length) return { text: 'KEIN MIDI-GERÄT', live: false };
    const p = this.ports[0], name = (p.input.name || p.driver.label).toUpperCase().slice(0, 22);
    return { text: name + (this.ports.length > 1 ? ` +${this.ports.length - 1}` : ''), live: true };
  }
}

/** Portnamen vergleichbar machen: Windows-Hüllen und IN/OUT-Endungen entfernen */
export function normPortName(name: string | null | undefined): string {
  let n = (name || '').trim();
  const wrap = /^MIDI(?:IN|OUT)\d*\s*\((.*)\)$/i.exec(n);
  if (wrap) n = wrap[1];
  n = n.replace(/\s*\((?:MIDI[^)]*|port[^)]*)\)\s*$/i, '');
  n = n.replace(/[\s_-]*(?:MIDI\s*)?(?:IN|OUT|INPUT|OUTPUT)(?:\s*\d+)?$/i, '');
  return n.replace(/\s+/g, ' ').trim().toLowerCase();
}

export const MIDI = new MidiManager();
