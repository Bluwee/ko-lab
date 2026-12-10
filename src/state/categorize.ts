/* =====================================================================
   KATEGORIE BEIM IMPORT (Runde 11)
   Reihenfolge: geöffneter Reiter → Ordnername (tiefster zuerst) → Dateiname → Länge (> 2,5 s = LOOP) → UNSORTIERT.
   Treffer über ganze Wörter (CamelCase, _, -, Ziffern trennen). Gleichstand mehrerer Kategorien = kein Raten.
   Regeln hängen am Kategorie-Namen im Slot-Plan (eigene wie VOX greifen, sobald es sie gibt).
   ===================================================================== */
import { PLAN, type SlotCat } from './slotPlan';

const RULES: [string, RegExp][] = [
  ['KICK', /^(kick|kicks|kck|bd|bassdrum)$/],
  ['SNARE', /^(snare|snares|snr|sd|clap|claps|clp|rim)$/],
  ['CYMB', /^(hat|hats|hh|hihat|hihats|cymbal|cymbals|cym|ride|crash|oh|ch)$/],
  ['PERC', /^(perc|percs|percussion|shaker|tamb|conga|bongo|tom|toms|cowbell|clave|block)$/],
  ['BASS', /^(bass|808|sub|reese)$/],
  ['MELOD', /^(keys|key|chord|chords|pad|pads|piano|rhodes|synth|lead|pluck|stab|bell|guitar)$/],
  ['LOOP', /^(loop|loops|break|breaks|bpm)$/],
  ['SFX', /^(fx|sfx|riser|impact|sweep|noise|foley)$/],
  ['VOX', /^(vox|vocal|vocals|voice|adlib|chant)$/],
];

/** „01_BoomBap_Kick90bpm“ → ['01','boom','bap','kick','90','bpm'] */
function words(s: string): string[] {
  return s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)|(\d)([a-zA-Z])/g, '$1$3 $2$4')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
const catNamed = (n: string): SlotCat | null => PLAN.cats.find(c => c.name.toUpperCase() === n) || null;

/** Eindeutige Kategorie aus einem Namen oder null (kein Treffer bzw. Gleichstand) */
export function fromName(name: string): SlotCat | null {
  const w = words(name), hits = new Set<SlotCat>();
  for (const [n, re] of RULES) { const c = catNamed(n); if (c && w.some(x => re.test(x))) hits.add(c); }
  // Eigene Kategorien: ihr Name als Wort im Dateinamen (z. B. „HATS“)
  for (const c of PLAN.cats) if (!RULES.some(r => r[0] === c.name.toUpperCase()) && c.name.length > 2 && w.includes(c.name.toLowerCase())) hits.add(c);
  return hits.size === 1 ? [...hits][0] : null;
}

/** Regeln 2–4. `dirs` = Ordnerpfad der Datei (oberster zuerst) */
export function categorize(name: string, sec: number, dirs: string[] = []): SlotCat | null {
  for (let i = dirs.length - 1; i >= 0; i--) { const c = fromName(dirs[i]); if (c) return c; }
  const c = fromName(name);
  if (c) return c;
  return sec > 2.5 ? catNamed('LOOP') : null;
}
