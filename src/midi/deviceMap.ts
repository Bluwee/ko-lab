/* =====================================================================
   GERÄTE-KARTE (Runde 10.4, Store `device`) – was hat KO-LAB selbst auf welchen Slot geschrieben?
   Je K.O. II (Seriennummer aus GREET, sonst `default`): { slot: { sampleId, hash, folderId, writtenAt, bytes, sh } }
   Ein Eintrag gilt nur, solange der Slot auf dem Gerät noch genau diese Dateigröße hat – sonst ist der Slot
   „fremd“ (Werk, am Gerät aufgenommen oder vom Sample-Tool überschrieben).
   ===================================================================== */
import { DB } from '../state/db';

export interface SlotRec {
  sampleId: number;
  /** Inhalts-Schlüssel (Quelle + Einstellungen + Upload-Rate + Name) */
  hash: string;
  folderId: string | null;
  writtenAt: number;
  bytes: number;
  /** settingsHash zum Zeitpunkt des Schreibens (synchron prüfbar → Punkt „auf dem K.O. II“) */
  sh: string;
}
type Map0 = Record<number, SlotRec>;

export const DEVMAP = {
  key: '',
  map: {} as Map0,
  /** liefert die aktuelle Belegung (Slot → Bytes) – von ko2Device gesetzt, um Zyklen zu vermeiden */
  bytesOf: (_slot: number): number | null => null,
  deviceKey: (): string => 'default',

  /** Karte des verbundenen Geräts laden (einmal je Gerät) */
  async ensure(): Promise<void> {
    const k = this.deviceKey();
    if (k === this.key) return;
    try { this.map = (await DB.get<Map0>('device', k)) || {}; } catch { this.map = {}; }
    this.key = k;
  },
  save(): void { if (this.key) void DB.put('device', this.key, this.map).catch(() => { /* ok */ }); },
  set(slot: number, r: SlotRec): void { this.map[slot] = r; },
  drop(slot: number): void { delete this.map[slot]; },
  /** Eintrag nur, wenn der Slot noch genau so belegt ist, wie KO-LAB ihn geschrieben hat */
  ours(slot: number): SlotRec | null {
    const r = this.map[slot], b = this.bytesOf(slot);
    return r && b != null && b === r.bytes ? r : null;
  },
  /** Belegt, aber nicht (mehr) von KO-LAB geschrieben */
  foreign(slot: number): boolean { return this.bytesOf(slot) != null && !this.ours(slot); },
};
