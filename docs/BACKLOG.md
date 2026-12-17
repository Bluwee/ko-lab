# KO-LAB – Backlog aus Nutzerfeedback

Quelle: Praxistest am 05.12.2026. Nicks Bruder (K.O. II, **128-MB-Hardware**) hat die offizielle EP-Sample-Tool-Web-App
durchgeklickt und gesagt, was ihm dort fehlt und in KO-LAB rein soll. Reihenfolge = Priorität.
Alles bleibt an `CLAUDE.md` gebunden (Shared-DSP-Regel, Touch-Regeln, Design-System).

---

## P1 · Mehrfachauswahl & Massen-Aktionen in der Sample-Liste

> Stand Runde 4: Im K.O.-II-Tab umgesetzt (Antippen, Shift-Bereich, Strg+A, Entf, Esc; Löschen/Zurückholen/Umbenennen).
> Stand Runde 10 (v2.9): auch in der KO-LAB-Liste (Entfernen mit RÜCKGÄNGIG, Umbenennen mit Muster, Kategorie, Duplizieren, Export nur Auswahl, In Ordner). Offen: Umsortieren per Drag.

**Problem im Original-Tool:** Samples nur einzeln auswählbar, kein Strg+A, kein Entf, alles einzeln löschen/verschieben.

**Ziel in KO-LAB (`ui/app.ts` Liste, `ui/events.ts`, `ui/actions.ts`):**
- Auswahlmodell `STATE.selection: Set<id>` zusätzlich zum „aktiven“ Sample (`selectedId` bleibt = Rack/Waveform).
- Desktop: Klick = einzeln, **Strg/Cmd+Klick** = hinzufügen/entfernen, **Shift+Klick** = Bereich, **Strg+A** = alle, **Entf/Backspace** = Auswahl löschen (mit Rückfrage bzw. Undo), **Esc** = Auswahl aufheben.
- Tablet: Auswahl-Modus-Taste `AUSWAHL` → Checkboxen an jeder Zeile; langes Drücken auf eine Zeile startet ebenfalls den Auswahlmodus. Touch-Regeln beachten (Zeilen bleiben `touch-action: pan-y`, keine Drag-Trap).
- Aktionsleiste für die Auswahl: `LÖSCHEN`, `VERSCHIEBEN ↑/↓` bzw. Drag & Drop zum Umsortieren (Pointer-Capture-Regeln!), `KATEGORIE ZUWEISEN` (P2), `SETTINGS ANWENDEN` (bestehende Funktion auf Auswahl statt „alle“), `EXPORT ZIP` (nur Auswahl), `IN ORDNER SPEICHERN` (nur Auswahl).
- Rückgängig: mindestens 1 Schritt Undo für Löschen (Samples 10 s im Papierkorb halten, Status-Zeile `RÜCKGÄNGIG`).
- Pads/SEQ hängen an der Reihenfolge der Liste → nach Umsortieren `bus.dirty` + Hinweis, welche Pads sich geändert haben.

## P2 · Eigene Kategorien & frei definierbare Slot-Bereiche

> Stand Runde 4: Direkter Upload auf frei wählbare Slot-Nummern + Gerätebänke im K.O.-II-Tab vorhanden.
> Stand Runde 10 (v2.9): eigener Slot-Plan (⚙), Kategorie + feste Slots pro Sample im Ordner, AUTO-Slot. Offen: Vorlagen als JSON teilen.

**Problem auf dem Gerät/Original-Tool:** Feste Kategorien mit festen 100er-Blöcken (Kicks, Snares, Cymbals, Perc, Bass, Melodic, Loops, User 1, User 2 …).
Wer nur 40 Kicks hat, verschenkt 60 Plätze; eigene Kategorien wie „Vocals“ oder „Hi-Hats“ gehen nicht. Neue Aufnahmen landen automatisch in User 1/2.

**Ziel in KO-LAB:**
- **Slot-Map-Editor:** Nutzer definiert eigene Kategorien mit Name, Farbe und Slot-Bereich, z. B. `KICKS 1–40`, `PERCS 41–69`, `HI-HATS 70–89`, `VOCALS 90–120`. Bereiche dürfen die Gerätekategorien überlappen; Konflikte (Überschneidung zweier eigener Kategorien) werden rot markiert.
- Jedes Sample bekommt `category` + optional feste `slot`-Nummer; „Auto-Slot“ vergibt den nächsten freien Platz im Bereich.
- Ansicht nach Kategorien gruppiert (Akkordeon), Belegung pro Kategorie (`23/40`), Speicher pro Kategorie.
- Vorlagen speicherbar/teilbar (JSON-Export), Standard-Vorlage = Gerätekategorien.
- **Wichtig:** Die festen Gerätekategorien sind Firmware-Sache. KO-LAB kann sie nicht umbenennen, aber die eigene Einteilung verwalten und beim späteren SysEx-Transfer (Roadmap: `midi/ko2Sysex.ts`) die Samples auf die gewünschten Slot-Nummern schreiben. Bis dahin: Export-Dateinamen mit Slot-Präfix (`041_Perc_Shaker.wav`), damit die Reihenfolge im Sample-Tool stimmt.

## P3 · Dauerhaftes Sound-Design pro Sample („Snare einmal perfekt machen, immer wieder nutzen“)

**Problem:** Auf dem Gerät gelten Envelope, Pitch, Pan, Timing usw. nur pro Projekt. Im Sample-Tool kann man nur trimmen – kein Choppen, kein Panorama, keine Hüllkurve.

**Ziel in KO-LAB:**
- Fehlende gerätetypische Parameter ins Rack (Shared-DSP-Regel: `state/settings.ts` → `ui/rack.ts` → `audio/graph.ts`):
  - **AMP/ENV:** Attack, Decay/Hold, Release (Hüllkurve auf den Quellpuffer bzw. GainNode-Automation, offline identisch).
  - **PAN/BALANCE** L↔R (StereoPannerNode; bei Mono-Export Hinweis, dass Pan entfällt).
  - **PITCH fein** (Cent) zusätzlich zu Halbtönen.
- Button **`ALS NEUES SAMPLE SPEICHERN`**: rendert das bearbeitete Sample (Export-Pfad `renderSample`) und legt es als neues Sample mit neutralen `INIT_SETTINGS` in die Liste (`Snare_Dusty_v2`) → wie Resampling, kein doppeltes Processing.
- Zusammen mit Roadmap-Punkt „Persistenz der Sample-Liste (IndexedDB/OPFS)“: eigene **Bibliothek**, die über Sessions hinweg bleibt. Ohne Persistenz ist P3 nur halb so viel wert → Persistenz direkt mit umsetzen.
  **Stand Runde 10 (v2.9): Persistenz umgesetzt** (IndexedDB, Rack/Pad-Parameter/Trim bleiben erhalten).

## P4 · Speicher & Formate an aktuelle Hardware/Firmware anpassen

> Stand Runde 4: Kapazität 64/128 MB umschaltbar (Standard 128 MB) – erledigt. Sampleraten 26,25/32 kHz seit 2be1d22 wählbar;
> ab v2.11 geht die Rate wie beim Sample-Tool im PUT mit (vorher nachträglich per META → am Gerät evtl. ignoriert). Abnahme am Gerät offen.

- **128 MB:** Der Bruder hat die 128-MB-Hardware-Revision. Speicherbalken umschaltbar `64 MB / 128 MB` (Einstellung merken, Standard 128 MB), `KO.MEMORY_BYTES` nicht mehr fest.
- **OS 2.5 – niedrigere Sampleraten:** Laut Firmware-Update stehen neben 46,875 kHz auch **26,25 kHz und 32 kHz** zur Verfügung, ausdrücklich zum Speichersparen; Mono-Samples bis 40 s. → Export-Samplerate um `32000` und `26250` erweitern, Speicherberechnung entsprechend.
  **Vorher am Gerät prüfen:** Behält das EP-Sample-Tool beim Import eine 32-/26,25-kHz-WAV bei oder rechnet es auf 46,875 kHz hoch? Erst danach als „spart Speicher“ beschriften.
- Hinweistext in der Werkstatt aktualisieren: MP3/FLAC sparen auf dem Gerät nichts; sparen tun Mono, Trim, niedrigere Samplerate (OS 2.5) und 2×-Speed-Hack.

## P5 · Recherche: K.O. II als Audio-Ausgang des PCs

**Wunsch:** PC-/Laptop-Sound über den K.O. II hören, Headset nur am K.O. II – dann hört man PC und Sampler gleichzeitig.
- Das ist **keine Web-App-Funktion**, sondern Firmware/USB. Laut Bericht zu **OS 2.5** kann der K.O. II Stereo-Audio per USB in **beide Richtungen** mit Computer/Smartphone austauschen.
- To-do: am Gerät mit OS 2.5 prüfen, ob Windows den K.O. II als Wiedergabegerät anbietet und ob dieser Ton am Kopfhörerausgang ankommt. Ergebnis als kurze Anleitung in KO-LAB (Hilfe/Info-Seite) aufnehmen, inkl. exakter Menüpfade.
- Optional später in KO-LAB: Audioausgang wählen (`AudioContext.setSinkId`, Chrome) → KO-LAB-Vorschau direkt auf den K.O. II legen.

## Nebenbefund

- Im offiziellen Tool wurde bei einer Melodie keine Waveform angezeigt (Fehler dort, nicht in KO-LAB). KO-LAB soll für jedes importierbare Sample immer eine Waveform zeigen; bei Decode-Fehlern klare Meldung statt leerer Fläche.
- Positiv hervorgehoben: Presets als 1-Klick-Sounds, CHOP-Tab, MIC-Recording, Nutzung am Tablet, installierbar als App. Diese Bereiche bei Umbauten nicht verschlechtern.

## Nachtrag Praxistest 10.12.2026 (v2.8) → Runde 10 (umgesetzt in v2.9, Abnahme am Gerät offen)

- KO-LAB-Liste: markierte Samples lassen sich nur hochladen oder abwählen – Entfernen, Umbenennen, In-Ordner fehlen.
- Ordner in KO-LAB („Jungle Drums“, „Boom Bap“), Doppelklick lädt den ganzen Ordner auf den K.O. II, Slot pro Sample festlegbar.
- Eigener Slot-Plan: z. B. nur 45 Kicks → Slots 46–99 für Vocals/FX nutzen (P2 konkretisiert).
- (Bruder, 2. Nachricht) Kategorie-Raster KICK/SNARE/PERC … auch in der KO-LAB-Bibliothek, um einmal importierte Samples vorzusortieren statt zwischen Projekten alles zu löschen → Runde 11.
