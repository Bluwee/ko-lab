/* =====================================================================
   STANDARD MIDI FILE · Type 0 (eine Spur, alle Events auf Kanal 1)
   Kompatibel mit Ableton Live, Logic, FL Studio, Bitwig, Reaper.
   ===================================================================== */

export interface SmfNote { midi: number; start: number; dur: number; vel: number }
export interface SmfOptions { bpm: number; name?: string; program?: number; channel?: number; ppq?: number }

const vlq = (n: number): number[] => {
  n = Math.max(0, Math.round(n));
  const out = [n & 0x7F];
  while ((n >>= 7)) out.unshift((n & 0x7F) | 0x80);
  return out;
};
const u32 = (n: number) => [(n >>> 24) & 0xFF, (n >>> 16) & 0xFF, (n >>> 8) & 0xFF, n & 0xFF];
const u16 = (n: number) => [(n >>> 8) & 0xFF, n & 0xFF];
const ascii = (s: string) => Array.from(s).map(c => { const v = c.charCodeAt(0); return v < 128 ? v : 63; });

export function buildSmf(notes: SmfNote[], o: SmfOptions): Uint8Array {
  const ppq = o.ppq ?? 480, ch = (o.channel ?? 0) & 0x0F, bpm = Math.max(20, Math.min(300, o.bpm));
  const tick = (sec: number) => Math.round(sec * bpm / 60 * ppq);
  type Ev = { t: number; order: number; data: number[] };
  const ev: Ev[] = [];
  const name = ascii((o.name || 'KO-LAB HUM').slice(0, 64));
  ev.push({ t: 0, order: 0, data: [0xFF, 0x03, ...vlq(name.length), ...name] });             // Track-Name
  const uspq = Math.round(60_000_000 / bpm);
  ev.push({ t: 0, order: 0, data: [0xFF, 0x51, 0x03, (uspq >> 16) & 0xFF, (uspq >> 8) & 0xFF, uspq & 0xFF] }); // Tempo
  ev.push({ t: 0, order: 0, data: [0xFF, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] });            // 4/4
  if (o.program != null) ev.push({ t: 0, order: 1, data: [0xC0 | ch, o.program & 0x7F] });   // Programmwechsel

  for (const n of notes) {
    const note = Math.max(0, Math.min(127, Math.round(n.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(n.vel * 127)));
    const t0 = tick(n.start), t1 = Math.max(t0 + 1, tick(n.start + n.dur));
    ev.push({ t: t0, order: 3, data: [0x90 | ch, note, vel] });
    ev.push({ t: t1, order: 2, data: [0x80 | ch, note, 0x40] });  // Note-Off vor Note-On am gleichen Tick
  }
  ev.sort((a, b) => a.t - b.t || a.order - b.order);
  const end = ev.length ? ev[ev.length - 1].t : 0;
  ev.push({ t: end + ppq / 4, order: 9, data: [0xFF, 0x2F, 0x00] });                        // End of Track

  const trk: number[] = [];
  let last = 0;
  for (const e of ev) { trk.push(...vlq(e.t - last), ...e.data); last = e.t; }

  const bytes = [
    ...ascii('MThd'), ...u32(6), ...u16(0), ...u16(1), ...u16(ppq),
    ...ascii('MTrk'), ...u32(trk.length), ...trk,
  ];
  const out = new Uint8Array(bytes.length);
  out.set(bytes);
  return out;
}
