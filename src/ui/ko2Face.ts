/* =====================================================================
   WEB-K.O.-II – eigene, schematische Darstellung im KO-LAB-Designsystem (kein Nachbau, kein Logo,
   nur die Gerätebezeichnung). Funktionale Anordnung wie am Gerät: Display, Gruppentasten A–D,
   12 Pads (7 8 9 / 4 5 6 / 1 2 3 / . 0 ENTER). Im Code erzeugt, keine Bilddatei.
   Pads sind echte <button>-Elemente (zuverlässig für Touch, Tastatur und Drag & Drop);
   Gehäuse und Display sind reines CSS. `touch-action: none` nur auf den einzelnen Pads.
   ===================================================================== */

/**
 * Gruppentasten → Slot-Bereiche. A–C wie die Werks-Bänke, D = frei wählbar (Standard: Wechselbereich 700–799).
 * Runde 8 legt D auf das aktive Kit.
 */
export const FACE_GROUPS: Array<{ key: string; label: string; from: number; to: number }> = [
  { key: 'A', label: 'KICKS', from: 1, to: 99 },
  { key: 'B', label: 'SNARES', from: 100, to: 199 },
  { key: 'C', label: 'CYMBALS', from: 200, to: 299 },
  { key: 'D', label: 'USER', from: 700, to: 799 },
];

/** Pad-Beschriftung in Leserichtung (Index 0 = oben links). Slot-Reihenfolge folgt derselben Richtung. */
export const PAD_LABELS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0', 'ENTER'];

/** Tastatur → Pad-Index (Ziffernblock und Hauptreihe; deutscher Ziffernblock liefert „,“) */
export function padForKey(key: string): number {
  if (key === ',') key = '.';
  return PAD_LABELS.indexOf(key === 'Enter' ? 'ENTER' : key);
}

/**
 * Noten echter Pad-Drücke → Pad-Index. VERMUTUNG (36 + Index, Leserichtung) – am Gerät messen und unter
 * „Messwerte“ in docs/RUNDEN.md eintragen. Unbekannte Noten werden nur im Display angezeigt.
 */
export const PAD_NOTE_BASE = 36;
export function padForNote(note: number): number {
  const i = note - PAD_NOTE_BASE;
  return i >= 0 && i < 12 ? i : -1;
}

export function faceMarkup(): string {
  const groups = FACE_GROUPS.map((g, i) => `<button class="k2-g" data-g="${i}" title="${g.label} · SLOTS ${g.from}–${g.to}"><span class="led"></span>${g.key}<small>${g.label}</small></button>`).join('');
  const pads = PAD_LABELS.map((l, i) => `<button class="k2-pad" data-i="${i}"><span class="k2-pl">${l}</span><span class="k2-ps"></span><span class="k2-pn"></span></button>`).join('');
  return `<div class="k2" aria-label="Web-K.O. II">
    <div class="k2-top">
      <button class="k2-disp" id="k2Disp" aria-label="Geräte-Display">
        <span class="k2-l1" id="k2L1"></span>
        <span class="k2-l2" id="k2L2"></span>
        <span class="k2-mem"><i id="k2Mem"></i></span>
      </button>
      <div class="k2-model">EP-133 K.O. II</div>
    </div>
    <div class="k2-groups" id="k2Groups">${groups}</div>
    <div class="k2-pads" id="k2Pads">${pads}</div>
  </div>`;
}
