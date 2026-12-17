# KO-LAB – Rundenplan (Stand 17.12.2026)

> Für Claude Code. **Eine Runde = ein abgeschlossener, getesteter, gepushter Stand.** Nicht vorgreifen, nicht mischen.
> Ergänzt `docs/BACKLOG.md` (Nutzerfeedback). `CLAUDE.md`-Regeln gelten weiter (Shared DSP, Touch, SysEx).
> Abgeschlossene Runden 5–9 (Befund, Umsetzung, Abnahme-Checklisten): `docs/RUNDEN_ARCHIV.md`.

## Status

| Runde | Inhalt | Version | Offene Abnahme |
|---|---|---|---|
| 5 | K.O. II zuverlässig verbinden (Windows) | v2.4 | am Gerät: 2 (Fremdzugriff-Warnung), 3 (Auto-Reconnect) |
| 6 | Audio-Ausgabe wählen, MIC, K.O. II als USB-Audio | v2.5 | am Gerät: 1–4 |
| 7 | Startseite K.O. II | v2.6 | am Gerät |
| 8 | Sample-Tool-Aufbau + SOUND EDIT | v2.7 | am Gerät |
| 9 | UX für Einsteiger, Skalierung | v2.8 | Personentest 1–2 |
| 10 | Bibliothek, Ordner, Slot-Plan, Persistenz | v2.9 | am Gerät |
| 11 | Kategorien in KO-LAB | v2.10 | offen |
| **12a** | **Upload wie Sample-Tool, Performance, Übersicht, Aufräumen** | **v2.11** | **am Gerät: Upload-Checkliste unten** |
| 12 | Senden an K.O. II **und** PC-Ordner, gemerkte PC-Ordner (12.2, 12.3) | – | – |

## Ablauf jeder Runde

1. `git pull`, diese Datei + `CLAUDE.md` lesen, nur die aktuelle Runde umsetzen.
2. Diagnose zuerst, wo die Runde es verlangt – erst Ursache belegen, dann fixen.
3. `npx tsc --noEmit` fehlerfrei, `npm run build` grün.
4. Simulator-Test (siehe unten) für alles, was SysEx berührt.
5. Commit pro Runde (`KO-LAB v2.x: …`), push auf `main`, `CLAUDE.md` + diese Datei (Status-Zeile) aktualisieren.
6. Abnahme am Gerät durch den Nutzer anhand der **Abnahme-Checkliste** der Runde. Erst danach nächste Runde.

**Während der Nutzer am Gerät testet:** Claude Code spricht den K.O. II nie selbst an (kein WebMIDI-Browser, kein Skript).
Unter Windows kann immer nur **ein** Programm einen MIDI-Port öffnen.

### Simulator

`tools/ko2sim.js` = Fake-EP-133 nach Spezifikation (überschreibt `navigator.requestMIDIAccess`, Log in `window.__SIM`).
In Runde 5 als Dev-Hook einbauen: nur bei `import.meta.env.DEV` **und** URL-Parameter `?ko2sim`, per dynamischem
Import vor dem ersten MIDI-Zugriff. Nie im Production-Build. Simulator um die Fehlerfälle der jeweiligen Runde erweitern
(Flags am `__SIM`-Objekt, z. B. `__SIM.outName`, `__SIM.busy`, `__SIM.noGreet`).

---

## Runde 10 · Bibliothek, Ordner mit 1-Klick-Laden & eigener Slot-Plan · Status: v2.9, Simulator grün (`npm run test:r10`, Matrix 24/24) · **Abnahme am Gerät offen**

**Nutzerfeedback (10.12., Bruder nach dem Praxistest v2.8):**
1. „In der Ansicht KO-LAB kann ich Samples markieren, aber dann nur **Auswahl aufheben** oder **Auf K.O. II laden**.
   Ich kann Sounds nicht wieder aus KO-LAB rauswerfen oder sonst etwas mit ihnen machen.“
   (Code bestätigt: `#selBar` blendet `ZURÜCKHOLEN/UMBENENNEN/LÖSCHEN` für `lab` aus; Entfernen geht nur einzeln über das Display.)
2. **Ordner:** eigene Ordner in KO-LAB („Jungle Drums“, „Boom Bap“ …). **Doppelklick auf einen Ordner lädt alle seine
   Samples auf den K.O. II** – wie ein Preset. Im Ordner legt man fest, welches Sample in welchen Slot kommt.
3. **Eigener Slot-Plan:** Die Bänke sind je 100 Slots (Kicks 1–99 …). Wer nur 45 Kicks hat, will die Slots 46–99 für
   etwas anderes nutzen (z. B. Vocals, FX) und das selbst festlegen.

**Technisch geklärt:** Die 100er-Bänke sind nur eine Konvention – jedes Sample darf in jeden Slot (Slot = fid 1–999,
am Gerät per Nummer wählbar). Punkt 3 ist also machbar. **Offen (am Gerät prüfen und unter „Messwerte“ eintragen):**
was das Gerät beim Durchblättern für Slot 46 mit einem Vocal anzeigt (feste Kategorie „KICK“ oder nur Nummer/Name).
Kategorienamen **am Gerät** umbenennen kann KO-LAB nicht – KO-LAB zeigt und sortiert nach dem eigenen Plan.

**Ersetzt** den alten Kit-Plan (vorher „Runde 11 · Bibliothek, Ordner & Kits“). Falls Claude Code dafür lokal schon einen
Branch angefangen hat (`git branch`), brauchbare Teile übernehmen, Rest verwerfen. Die alte Aufräum-Runde wird **Runde 11**.

### Festgelegte Entscheidungen

- **Begriffe:** In der KO-LAB-Bibliothek heißen die Sammlungen **`ORDNER`** (Wort des Nutzers). „Preset“ ist in der UI
  schon für die FX-Presets in BEARBEITEN vergeben → nicht verwenden. Festplatten-Ordner (Runde 11) heißen künftig `PC-ORDNER`.
- **Persistenz ist Pflicht:** Ordner ohne gespeicherte Samples wären nach dem Neuladen leer. Diese Runde speichert
  Samples, Ordner und Slot-Plan dauerhaft im Browser (IndexedDB), auch auf dem Android-Tablet.
- **Doppelklick lädt – aber nie ungefragt destruktiv:** Doppelklick (Touch: Doppeltipp, zusätzlich Taste `▶ LADEN`) öffnet
  sofort die Lade-Zusammenfassung; `ENTER`/`LADEN` bestätigt. Fremde Samples (Werk oder am Gerät aufgenommen), die
  überschrieben würden, werden **vorher automatisch in KO-LAB gesichert** (Ordner `GESICHERT VOM K.O. II · <Datum>`).
- **Projekte bleiben tabu** (Regel `CLAUDE.md`): Ordner laden schreibt nur `/sounds`. Hinweis einmalig: Projekte zeigen auf
  Slot-Nummern – ein anderer Ordner in denselben Slots ändert den Klang dieser Projekte (gewollt für Kit-Wechsel).

### 10.1 Aktionen für KO-LAB-Samples (Kritik Punkt 1) – `ui/home/library.ts`, `index.html` `#selBar`

Aktionsleiste bei Markierung in der Ansicht KO-LAB (Hauptaktion bleibt `AUF K.O. II LADEN`, Rest sekundär, bei Platzmangel
hinter `MEHR ▾`):

| Taste | Wirkung |
|---|---|
| `IN ORDNER ▾` | Liste der Ordner + `NEUER ORDNER AUS AUSWAHL …` |
| `UMBENENNEN` | 1 Sample: Name direkt in der Zeile bearbeiten · mehrere: Muster `Präfix_##` (z. B. `JUNGLE_01…`) |
| `KATEGORIE ▾` | Kategorie aus dem Slot-Plan setzen (10.3) – steuert, wohin das Sample automatisch geladen wird |
| `BEARBEITEN` | springt mit dem ersten markierten Sample in BEARBEITEN |
| `DUPLIZIEREN` | Kopie mit gleichen Einstellungen (`_2`) |
| `EXPORTIEREN` | WAV bzw. ZIP (bestehende Export-Funktion) |
| `ENTFERNEN` | aus KO-LAB entfernen (Rückfrage „n Samples entfernen? Auf dem K.O. II ändert sich nichts.“) + **Rückgängig** 8 s |

- Tastatur wie in der K.O.-II-Liste: `Entf` = Entfernen, `F2` = Umbenennen, `Strg+A`, `Esc`, Shift-Bereich.
- Rechtsklick/langes Drücken auf eine Zeile öffnet dieselben Aktionen als Menü.
- `ENTFERNEN` aus einem **Ordner** (Ordner geöffnet) heißt `AUS ORDNER NEHMEN` und löscht das Sample nicht aus KO-LAB.

### 10.2 Ordner mit 1-Klick-Laden (Punkt 2) – `state/library.ts`, `ui/home/folders.ts`, `midi/folderSync.ts`

**Bibliothek KO-LAB:** oben eine Ordner-Leiste: `ALLE` · Ordner (Name, Anzahl, Punkt = „liegt gerade auf dem K.O. II“) ·
`+ ORDNER`. Klick = öffnen/filtern, **Doppelklick = auf den K.O. II laden**. Umbenennen (F2/✎), Löschen (Samples bleiben),
Reihenfolge per Ziehen. Ein Sample kann in mehreren Ordnern liegen. Samples per Ziehen oder `IN ORDNER ▾` hinzufügen.

**Slot-Zuordnung im Ordner** (Ordner geöffnet → Spalte `SLOT` je Sample):
- Jedes Sample hat einen Ziel-Slot (Zahl direkt editierbar, Tab springt zum nächsten).
- `AUTO ▾`: **nach Kategorie** (jedes Sample in den nächsten freien Slot seiner Kategorie aus dem Slot-Plan) oder
  **fortlaufend ab Slot N** (z. B. alles ab 701). Standard: nach Kategorie, Samples ohne Kategorie fortlaufend in `USER 1`.
- Prüfung live: doppelte Slots rot, Slot außerhalb 1–999 rot, „belegt durch fremdes Sample“ orange mit Name.
- Optional pro Ordner: `PADS`-Ansicht – die ersten 12 Samples als Raster wie am Web-K.O.-II (nur Anzeige, keine Projekt-Zuweisung).

**Laden auf den K.O. II** (Doppelklick oder `▶ LADEN`):
1. Plan bauen: Ziel-Slots aus der Zuordnung.
2. Abgleich mit der Geräte-Karte (`device`-Store, s. 10.4): gleicher Hash im Slot → `UNVERÄNDERT`; KO-LAB-eigenes Sample →
   `ERSETZT`; leer → `NEU`; fremdes Sample → `FREMD` (wird vorher gesichert).
3. Zusammenfassung: `JUNGLE DRUMS → K.O. II · 12 NEU · 8 ERSETZT · 3 FREMD (WERDEN GESICHERT) · 5 UNVERÄNDERT · CA. 40 S`
   + Schalter `REST DES VORHERIGEN ORDNERS LÖSCHEN` (nur Slots, die KO-LAB selbst für einen anderen Ordner geschrieben hat; Standard an).
4. Ausführen seriell über `KO2.run`: Fremde sichern (`readSound` → KO-LAB, Ordner `GESICHERT VOM K.O. II · <Datum>`) →
   Uploads (Render-Cache, Upload-Rate aus ⚙) → Löschungen. Fortschritt je Sample, `ABBRECHEN` zwischen zwei Samples.
5. Danach Geräteliste neu lesen, Ordner bekommt den Punkt „auf dem K.O. II“, Statuszeile mit Ergebnis.
- Dauer-Schätzung aus gemessenem Durchsatz (Bytes/s der letzten Uploads, `localStorage` `kolab.ko2rate`).

### 10.3 Eigener Slot-Plan (Punkt 3) – `state/slotPlan.ts`, System-Panel ⚙ → `SLOT-PLAN`

- Der Plan ist eine Liste von Kategorien `{ id, name, from, to }` (lückenlos oder mit Lücken, **ohne Überlappung**, 1–999).
  Standard = heutige `KO2_BANKS`. Beispiel des Nutzers: `KICK 1–45 · VOX 46–99 · SNARE 100–199 …`.
- Editor im System-Panel: Tabelle Name · VON · BIS, `+ KATEGORIE`, `TEILEN` (z. B. KICK 1–99 bei 45 teilen → KICK 1–45 +
  NEU 46–99), Prüfung live (Überlappung rot), `STANDARD WIEDERHERSTELLEN`. Speichern in IndexedDB (`slotPlan`).
- Wo der Plan wirkt: Bank-Reiter der K.O.-II-Liste (Namen + Bereiche + Zähler), Filter, Gruppen A–D/Blättern am Web-K.O.-II
  (`FACE_GROUPS`), `KATEGORIE ▾` (10.1), `AUTO nach Kategorie` (10.2), Upload-Ziel `ZIEL ▾` beim normalen Laden,
  Speicheranzeige je Kategorie.
- **Belegung prüfen:** Ändert man einen Bereich, zeigt KO-LAB, welche schon belegten Slots jetzt in eine andere Kategorie
  fallen (z. B. „Slot 50 KICK_FAT liegt jetzt in VOX“). Nichts wird automatisch verschoben.
- Optional `UMZIEHEN` (nur auf Knopfdruck, eigener Bestätigungsdialog): Samples aus einem Bereich in freie Slots ihrer
  Kategorie verschieben = lesen → neu hochladen → alten Slot löschen, mit derselben Sicherung wie in 10.2.
  Projekte, die die alten Slot-Nummern nutzen, verlieren dabei den Sound → deutlicher Hinweis.

### 10.4 Persistenz – `state/db.ts` (IndexedDB `ko-lab`, Version 2, bestehender Store `kv` bleibt)

| Store | Inhalt |
|---|---|
| `samples` | `{ id, name, category, settings, pad, manualTrim, loop, createdAt, source }` – `source` = Original-Datei als `Blob` (wie importiert) bzw. WAV-Blob für Aufnahmen/Bounces; Starter-Kit nur als Kennung (wird prozedural neu erzeugt) |
| `folders` | `{ id, name, order, items: [{ sampleId, slot }], autoMode, startSlot, createdAt }` |
| `slotPlan` | Liste der Kategorien |
| `renders` | Render-Cache für den Upload (Schlüssel = SHA-256 aus Quelle + `settingsHash` + Upload-Rate), LRU, max. 300 MB |
| `device` | je Gerät (Seriennummer aus GREET, sonst `default`): `{ slot: { sampleId, hash, folderId, writtenAt } }` |

- Laden beim Start vor dem ersten Rendern der Liste; Speichern entprellt (500 ms). `navigator.storage.persist()` beim ersten
  Speichern anfragen; Belegung (`storage.estimate()`) im System-Panel.
- Starter-Kit nur noch beim allerersten Start automatisch (sonst wäre es nach jedem Entfernen wieder da).
- Migration: bestehender Export-Ordner-Handle (`kv`/`folder`) bleibt unangetastet.

### Tests (Simulator, `npm run shots` bleibt grün)

- Kritik 1: 5 KO-LAB-Samples markieren → `ENTFERNEN` → weg, `RÜCKGÄNGIG` → wieder da; `UMBENENNEN` mit Muster;
  `IN ORDNER` → neuer Ordner; `Entf`-Taste in der KO-LAB-Liste.
- Ordner `JUNGLE` (8 Samples, AUTO nach Kategorie) per Doppelklick laden → `__SIM.log` `put` auf die geplanten Slots;
  danach Ordner `BOOM BAP` (Teilüberschneidung) → nur Differenz übertragen, Reste von JUNGLE gelöscht, Werks-Samples nur
  nach Sicherung überschrieben (gesicherter Ordner enthält sie).
- Slot-Plan: KICK 1–45 / VOX 46–99 → Bank-Reiter zeigen beide, AUTO legt ein VOX-Sample auf 46.
- Abbruch mitten im Laden → Geräte-Karte konsistent. Neuladen der Seite → Samples, Ordner, Slot-Plan, Bearbeitungen sind da.

### Umsetzung (v2.9) · Abweichungen vom Plan

- Kein lokaler Kit-Branch vorhanden → nichts zu übernehmen.
- Audio liegt in einem eigenen Store `sources` (einmal geschrieben), Metadaten in `samples` → Umbenennen/Kategorie schreibt
  kein Audio neu. Aufnahmen/Resamples als Float32-PCM statt WAV (verlustfrei, kein Dekodieren nötig).
- Übertragungsrate für die Zeitschätzung in `kolab.ko2bps` (`kolab.ko2rate` war schon die Upload-Samplerate).
- Schmale Bibliothek: unter 900 px wandern BEARBEITEN/KATEGORIE/DUPLIZIEREN/EXPORTIEREN unter MEHR ▾, unter 560 px auch IN ORDNER/UMBENENNEN.
- Nicht umgesetzt (optional/später): Ordner per Touch umsortieren (Desktop: Chip auf Chip ziehen), UMZIEHEN beim Slot-Plan,
  Pads-Ansicht eines Ordners vor dem Laden.
- Test: `tools/r10test.mjs` (Playwright, frisches Profil, nur Simulator) deckt alle Testpunkte oben ab.

### Abnahme am Gerät (mit dem Bruder)

1. Zwei Ordner (z. B. „Jungle“, „Boom Bap“, je 8–16 Samples) anlegen, Slots zuweisen, per Doppelklick laden, hin und her
   wechseln – Dauer stoppen, Klang am K.O. II prüfen.
2. Slot-Plan `KICK 1–45 / VOX 46–99`, ein Vocal laden, am Gerät ansehen, was bei Slot 46 angezeigt wird (→ Messwerte).
3. Samples in KO-LAB entfernen/umbenennen – fühlt sich das jetzt vollständig an?
4. Browser schließen, morgen wieder öffnen → alles noch da.

---

## Runde 11 · Kategorien in der KO-LAB-Bibliothek (Vorsortieren wie am K.O. II) · Status: v2.10, Simulator grün (`npm run test:r11`, Matrix 24/24) · **Abnahme offen**

> Nummerierung: Die Aufräum-/PC-Ordner-Runde ist jetzt **Runde 12** (Verweise auf „Runde 11“ innerhalb von Runde 10 meinen sie).
> Baut auf Runde 10 auf (`Sample.category`, Slot-Plan, Persistenz, `KATEGORIE ▾`).

**Nutzerfeedback (10.12., Bruder):** „KO-LAB baut ja selbst eine Datenbank auf. Ich werfe z. B. einmal Percs vom PC rein,
suche mir aus, welche für dieses Projekt auf den K.O. II kommen. Wenn ich danach Kicks mache, muss ich erst die Percs
löschen, sonst wühle ich durch einen Mix. Beim K.O. II gibt es unten schon das Raster KICK, SNARE, PERC, BASS, MELOD …
**genau so ein Raster will ich auch in KO-LAB**, damit ich vorsortieren kann und nicht jedes Mal alles löschen und neu
hochladen muss.“

**Ziel:** Die KO-LAB-Bibliothek ist eine dauerhafte, nach Kategorien sortierte Sample-Datenbank. Man importiert einmal,
blättert per Reiter wie am K.O. II und lädt gezielt – ohne Aufräumen zwischen Projekten.

### Festgelegte Entscheidungen

- **Zwei Achsen, klar getrennt:** **Kategorie** = Art des Sounds (Reiter rechts, genau wie in der K.O.-II-Liste) ·
  **Ordner** = eigene Sammlung für Projekt/Genre (Leiste oben, Runde 10). Ein Sample hat genau **eine** Kategorie und kann in
  beliebig vielen Ordnern liegen. Beides kombinierbar (Ordner „Jungle“ + Reiter PERC = nur die Jungle-Percs).
- **Kategorien = Slot-Plan:** Die KO-LAB-Reiter sind dieselben Kategorien wie im Slot-Plan (Runde 10.3, Standard KICK,
  SNARE, CYMB, PERC, BASS, MELOD, LOOP, USER 1, USER 2, SFX; eigene wie VOX erscheinen automatisch) + **`UNSORTIERT`**.
  Ändert der Nutzer den Slot-Plan, ändern sich die Reiter auf beiden Seiten gleich.
- **Kategorie bestimmt das Ziel:** Ein KICK-Sample geht beim normalen Laden automatisch in freie Slots der Kategorie KICK
  am K.O. II (überschreibbar über `ZIEL ▾`). Damit ist das „Ziel“-Raster unten beim Laden meist schon richtig vorgewählt.
- **Nichts wird gelöscht, um Ordnung zu halten:** Filtern statt Entfernen. Entfernen bleibt eine bewusste Aktion (Runde 10.1).

### 11.1 Kategorie-Reiter in der Ansicht KO-LAB (`ui/home/library.ts`, Baustein aus `device.ts` wiederverwenden)

- Gleiche Reiter-Leiste wie in der K.O.-II-Ansicht (gleicher Code, kein zweiter Nachbau): rechts senkrecht, schmal als
  wischbare Chip-Reihe. Reiter `ALLE` · Kategorien mit Zähler · `UNSORTIERT` (nur sichtbar, wenn > 0).
- Gewählter Reiter wird je Ansicht gemerkt (`localStorage` `kolab.lib.cat`), Wechsel KO-LAB ↔ K.O. II behält die Kategorie
  bei, wenn es sie dort gibt (KICK bleibt KICK).
- **Suchfeld** über der Liste (Name enthält …, sofort filternd, `/` fokussiert) – gegen das Wühlen bei großen Bibliotheken.
- Sortierung: Name · zuletzt hinzugefügt · Länge. Anzeige je Zeile: Name, Länge, Kategorie-Kürzel (nur im Reiter `ALLE`),
  Punkt = liegt auf dem K.O. II (aus der Geräte-Karte).
- Leere Kategorie: `emptyState` „Noch keine Kicks · Dateien hierher ziehen“ (Import landet direkt in dieser Kategorie).

### 11.2 Kategorie beim Import automatisch setzen (`state/categorize.ts`)

Reihenfolge, erste Regel gewinnt:
1. **Import in einen geöffneten Reiter** → diese Kategorie (Nutzer hat sie gewählt).
2. **Ordnername** beim Import ganzer PC-Ordner (Drag & Drop eines Verzeichnisses über `webkitGetAsEntry()`, rekursiv;
   Button `ORDNER IMPORTIEREN` über `showDirectoryPicker` bzw. `<input webkitdirectory>` als Fallback) – Unterordner
   `Kicks/`, `Perc/` usw. werden zugeordnet.
3. **Dateiname**, Wortgrenzen, ohne Groß/Klein (Tabelle in `categorize.ts`, erweiterbar):
   KICK `kick|kck|bd|bassdrum` · SNARE `snare|snr|sd|clap|clp|rim` · CYMB `hat|hh|hihat|cymbal|cym|ride|crash|oh|ch` ·
   PERC `perc|shaker|tamb|conga|bongo|tom|cowbell|clave|block` · BASS `bass|808|sub|reese` ·
   MELOD `keys|key|chord|pad|piano|rhodes|synth|lead|pluck|stab|bell|guitar` · LOOP `loop|break|\d{2,3}\s?bpm` ·
   SFX `fx|sfx|riser|impact|sweep|noise|foley` · VOX (nur wenn im Slot-Plan) `vox|vocal|voice|adlib|chant`.
4. **Länge** als Hilfe: > 2,5 s und kein Treffer → Vorschlag LOOP, sonst `UNSORTIERT`.
- Kein Raten bei Gleichstand (z. B. `kick_snare_loop`) → `UNSORTIERT`.
- Nach dem Import: Statuszeile `24 IMPORTIERT · 10 PERC · 8 KICK · 6 UNSORTIERT` + Taste `UNSORTIERTE ANSEHEN`.
- Bestehende Samples ohne Kategorie (aus Runde 10 oder älter) laufen beim ersten Start einmal durch die Regeln 3–4.

### 11.3 Umsortieren schnell gemacht

- Samples auf einen Reiter ziehen = Kategorie ändern (mehrere markierte auf einmal).
- `KATEGORIE ▾` in der Aktionsleiste (aus Runde 10.1) + Tastenkürzel `Alt+1 … Alt+0` für die ersten zehn Kategorien.
- Im Reiter `UNSORTIERT`: Vorhören per Leertaste/Antippen, dann Kategorie-Taste – schnelles Durchsortieren.

### 11.4 Laden aus einer Kategorie

- Markierte Samples → `AUF K.O. II LADEN`: Ziel = freie Slots der jeweiligen Kategorie (gemischte Auswahl wird auf die
  passenden Bereiche verteilt). Vorschau im bestehenden Upload-Plan: `8 PERC → 312–319 · 2 KICK → 46, 47`.
- Kein Platz mehr in einer Kategorie → Meldung mit Optionen `IN USER 1 LADEN` · `SLOT-PLAN ÄNDERN` · `ABBRECHEN`.

### Tests

Import von 20 Dateien mit gemischten Namen + einem Verzeichnis `Perc/` → Kategorien wie erwartet, Gleichstände in
UNSORTIERT · Reiter PERC zeigt nur Percs, Suchfeld filtert innerhalb · Ziehen auf Reiter KICK ändert die Kategorie ·
Laden aus gemischter Auswahl verteilt auf die richtigen Slot-Bereiche (`__SIM.log`) · eigener Slot-Plan mit VOX → Reiter VOX
erscheint in beiden Ansichten · Neuladen → Kategorien bleiben · Screenshot-Matrix grün.

### Umsetzung (v2.10) · Abweichungen

- Nach dem Import nur die Statuszeile (`24 IMPORTIERT · 10 PERC · …`), keine eigene Taste `UNSORTIERTE ANSEHEN` (Reiter UNSORTIERT erscheint automatisch).
- Vorhören per Leertaste im Reiter UNSORTIERT nicht eigens gebaut (Antippen/Display wie bisher).
- „Kein Platz“: Rückfrage `IN USER 1 LADEN` · `ABBRECHEN`, Slot-Plan-Hinweis im Text statt eigener Taste.
- Eine gemeinsame Reiter-Auswahl für beide Ansichten (statt je Ansicht gemerkt); UNSORTIERT gilt nur in KO-LAB.

### Abnahme (mit dem Bruder)

Einen echten Sample-Ordner mit Unterordnern importieren → stimmt die Vorsortierung? Für ein Projekt nur Percs laden, danach
nur Kicks – ohne etwas zu löschen. Zeit, um 10 Unsortierte einzuordnen, < 1 Minute.

---

## Runde 12a · Upload wie das Sample-Tool + Performance + Übersicht + Aufräumen · Status: v2.11, Simulator grün · **Abnahme am Gerät offen**

**Befund (17.12.):** Mehrere Samples hintereinander kommen am K.O. II nicht richtig an. Ein Mitschnitt des offiziellen
Sample-Tools (Fixture in icherniukh/ep133-krate) zeigt das PUT-Öffnen
`02 00 05 0061 03E8 0000EE08 "kick-46875hz" 00 {"channels":1,"samplerate":46875}` – Kanäle und Rate stehen im Anlegen-Befehl,
der Dateiname ist der Sample-Name. KO-LAB hat bis v2.10 `NNN.pcm` angelegt und `channels/samplerate/format` erst danach per
META gesetzt; laut Spezifikation (kmorrill/ep-series-sysex) sind diese Felder nach dem Anlegen **read-only**.

**Umsetzung:**
- A · Upload: JSON im PUT, Dateiname = Name, danach nur `{name}` per META; Prüfung Größe + Name + Kanäle + Rate; 120 ms Pause
  zwischen Samples; ⚙ ERWEITERT → UPLOAD-MODUS WIE SAMPLE-TOOL | ALT (`kolab.ko2upmode`); Modus + gelesene Metadaten im Diagnose-JSON.
  Simulator: `metaRO` (ignore/reject/off), Test `npm run test:multi`.
- B · Performance: Fortschritt pro Datenseite nur noch Balken (UI max. alle 250 ms); Größenschätzung je Refresh einmal pro Sample;
  Sample-Liste nur bei Änderung neu; Pegelanzeige ruht bei Stille und auf der Startseite; MIC-Studio (`ui/micLoader.ts`) und
  jszip lazy → Startbundle 380 → 246 KB; Speichern spätestens nach 2 s auch bei Dauer-Änderungen (vorher bei langen Uploads nie).
- C · Übersicht: SPIELEN/AUFNEHMEN ohne Presets/Transport, Display kompakt, links nur SAMPLES; einheitliche Begriffe
  (+ DATEIEN, + STARTER-KIT, STARTER-KIT LADEN, PC-ORDNER); eine orange Hauptaktion je Ansicht; Kategorie-Reiter auch in KO-LAB
  rechts; K.O.-II-Namen laden automatisch im Hintergrund (Vordergrund-Aktionen haben Vorrang); ⚙ in Abschnitte gegliedert.
- D · Aufräumen: Version aus `package.json` (`__APP_VERSION__`), ungenutzte Importe/CSS entfernt (`tools/unusedCss.mjs`),
  „GERÄT“ → „K.O. II“ bzw. „MIDI-GERÄT“, englische Reste übersetzt, Runden 5–9 archiviert.

### Abnahme am Gerät

1. ⚙ → ERWEITERT: UPLOAD-MODUS steht auf WIE SAMPLE-TOOL.
2. 6 Starter-Kit-Samples + 1 Stereo-Loop markieren → AUF K.O. II LADEN → Meldung „… ÜBERTRAGEN UND GEPRÜFT“.
3. Am K.O. II: alle 7 spielen in richtiger Tonhöhe und Länge, Namen stimmen (auch im offiziellen Sample-Tool).
4. Dasselbe mit Upload-Rate 32 kHz (⚙) → Tonhöhe und Länge stimmen.
5. Falls etwas scheitert: ⚙ → ERWEITERT → PORTS · DIAGNOSE → DIAGNOSE KOPIEREN und senden (enthält `uploads[].meta`).

---

## Runde 12 · Aufräumen + Senden an K.O. II **und** Ordner + gemerkte Ordner · Status: offen

**Nutzerwunsch (06.12., nach v2.8):** Eine kleine Aufräum-Runde, die gleich ermöglicht, Samples **gleichzeitig auf den
K.O. II und auf den Laptop** zu bringen. Außerdem soll sich KO-LAB **Ordner merken**, die über mehrere Sitzungen bestehen
bleiben – damit man Samples nicht bei jedem Start neu hinzufügen muss.

**Rahmen:** Kein neues Großfeature. 10.1 ist reines Aufräumen, 10.2 und 10.3 bauen auf vorhandenem Code auf
(`ui/folder.ts` speichert heute schon **einen** Export-Ordner-Handle in IndexedDB `ko-lab`/`kv`/`folder`).
Baut auf Runde 10 (Bibliothek/Ordner/Persistenz) auf: gemerkte PC-Ordner sind eine weitere Quelle für die KO-LAB-Bibliothek.

> **Begriff (ab Runde 10):** Festplatten-Ordner heißen in der UI `PC-ORDNER` (`ORDNER` = KO-LAB-Ordner aus Runde 10). Alle `ORDNER: <NAME>`-Texte dieser Runde entsprechend als `PC-ORDNER: <NAME>` umsetzen. IndexedDB-Version und Stores an Runde 10 anschließen (Version 3, Stores `places`/`scan`/`edits` zusätzlich).

### Festgelegte Entscheidungen

- **Dritter Ort heißt `ORDNER`** (+ Ordnername), nicht „Laptop“ oder „Computer“: `KO-LAB` (Werkstatt im Browser) ·
  `K.O. II` (Gerät) · `ORDNER: DRUMS` (ein Ordner auf der Festplatte). Gilt in UI, Statusmeldungen und Hilfe.
- **Ordner bleiben auf der Festplatte die Quelle:** KO-LAB merkt sich nur den Zugriff (Handle) und einen Index der
  Dateinamen. Audio wird **nicht** in den Browser kopiert (kein doppelter Speicher, Dateien bleiben im Explorer sichtbar).
- **Ordner entfernen = nur vergessen**, nie Dateien löschen. KO-LAB schreibt in Ordner nur neue Dateien
  (`_2`, `_3` bei Namensgleichheit), überschreibt nie.
- **Dauerhafter Zugriff:** Handles in IndexedDB; Chrome ab 122 bietet beim erneuten Freigeben „Bei jedem Besuch erlauben“
  an → danach keine Abfrage mehr. Ohne diese Wahl: höchstens **ein** Klick pro Sitzung (`ORDNER FREIGEBEN`).
- **Ohne File-System-Access (Android-Tablet, Firefox, Safari):** Ersatz-Ort `IM BROWSER` (OPFS,
  `navigator.storage.getDirectory()`): importierte Dateien werden dort abgelegt und beim nächsten Start wieder gelistet;
  Ziel `ORDNER` wird dort zum ZIP-/WAV-Download.

### 12.1 Aufräumen (keine Verhaltensänderung) · **größtenteils in 12a erledigt** (offen: Startseiten-Abschnitte in CLAUDE.md zusammenfassen)

- **Begriffe:** „Gerät“ nur noch, wo ein Audio-/MIDI-Gerät allgemein gemeint ist (Ausgabegerät, Mikrofon). Wo der
  K.O. II gemeint ist → `K.O. II`. Bekannte Stellen: `KO2_STATE_MSG` (`noport`, `noanswer`, `wedged`),
  `ko2Device.ts` Statusmeldungen (Fehlerzustand, erst aus-/einschalten), `mic.ts` („REC DRÜCKEN, DANN AM GERÄT SPIELEN“),
  `manager.ts` (`KEIN GERÄT` → `KEIN MIDI-GERÄT`). Danach `grep -rn "GERÄT" src index.html` durchgehen.
- **Schrift-Regel aus Runde 9 fertigziehen:** Hinweistexte in BEARBEITEN, SPIELEN, AUFNEHMEN über `hint()` in normaler
  Schreibung; Großbuchstaben nur für Labels/Werte. Englische Reste entfernen (`LINK FOLDER`, `SAVE TO FOLDER`).
- **Eine Versionsquelle:** `package.json` `version` → Vite `define: { __APP_VERSION__ }` → Fußzeile, System-Panel,
  Diagnose-JSON. Heute doppelt gepflegt: `APP_VERSION = '2.8'` hart in `ui/shell.ts`, `package.json` steht auf `2.0.0`.
  Pro Runde Version hochzählen (diese Runde: `2.9.0`).
- **Toter Code:** einmal `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` und Unbenutztes entfernen (nicht als
  Dauer-Einstellung). Kleines Skript `tools/unusedCss.mjs`: Klassen/IDs aus den CSS-Dateien, die in `index.html` und `src/`
  nicht vorkommen → Liste prüfen, löschen. Alte IDs aus dem Geräte-Tab vor Runde 9 entfernen.
- **Doku verschlanken:**
  - `CLAUDE.md`: Architektur-Tabelle auf Stand bringen (`ui/home/*`, `shell.ts`, `tokens.css`, `components.*`,
    `state/places.ts` neu); die Abschnitte „Startseite Runde 7 / Runde 8 / Runde 9“ zu **einem** Abschnitt „Startseite“
    mit dem heutigen Stand zusammenfassen; Design-System-Typografie an die Runde-9-Regel anpassen; nummerierte
    Alt-Roadmap durch Verweis auf `docs/RUNDEN.md` ersetzen.
  - `docs/RUNDEN.md`: Abgeschlossene Runden 5–9 nach `docs/RUNDEN_ARCHIV.md` verschieben. Hier bleibt nur eine
    Status-Tabelle (Runde · Version · offene Abnahme am Gerät) + aktuelle/kommende Runden + Messwerte.
  - `docs/BACKLOG.md`: Status je Punkt (P1–P5) aktualisieren.

### 12.2 Senden an: K.O. II und/oder Ordner (`ui/home/library.ts`, `ui/send.ts` neu, nutzt `KO2`, `FOLDER`)

- Die Hauptaktion der markierten KO-LAB-Samples wird **`SENDEN`** mit zwei Ziel-Schaltern daneben:
  `K.O. II` · `ORDNER: <NAME>` (beide an/aus, mindestens eins an, Wahl in `localStorage` `kolab.targets`).
  Beschriftung folgt der Wahl: `AUF K.O. II LADEN` · `IN ORDNER SPEICHERN` · `AUF K.O. II + IN ORDNER`.
  Kein Ziel-Ordner gesetzt → Schalter `ORDNER WÄHLEN …` öffnet den Picker.
- Ablauf pro Sample, seriell: rendern → in Ordner schreiben → auf K.O. II laden. Für den K.O. II mit der Upload-Rate
  (46,875 / 32 / 26,25 kHz), für den Ordner mit der Export-Rate des Samples; sind beide gleich, **einmal** rendern.
  Fehler bei einem Ziel brechen das andere nicht ab. Fortschritt: `3/12 · 05_RHODES_MIN9 · ORDNER ✓ · K.O. II …`.
  Abschluss-Zeile: `12 IN ORDNER · 11 AUF K.O. II · 1 FEHLER (KEIN FREIER SLOT)`.
- Dateien in Ordner: Name wie Export (`exportName`), nie überschreiben.
- **K.O. II → Ordner sichern:** In der K.O.-II-Liste für markierte Slots Aktion `IN ORDNER SICHERN`:
  `KO2.readSound` (seriell über `KO2.run`, nie über die Dateigröße hinaus) → WAV mit der Rate aus den Metadaten →
  Unterordner je Bank (`KICK/001_NAME.wav`, `SNARE/104_NAME.wav` …). Damit lässt sich die Sample-Bibliothek des
  K.O. II komplett auf den Laptop sichern. (Projekte bleiben unberührt.)
- Ohne File-System-Access: Ziel `ORDNER` = ein Download (1 Datei → WAV, mehrere → ZIP über `jszip`).

### 12.3 Gemerkte Ordner (`state/places.ts` neu, ersetzt die Speicherung in `ui/folder.ts`)

- **Datenmodell** (IndexedDB `ko-lab`, Version 2, Migration: alter `kv`/`folder`-Eintrag wird Ort mit Rolle `ziel`):
  - `places`: `{ id, name, handle, role: 'quelle' | 'ziel' | 'beides', addedAt, lastScan, fileCount }`
  - `scan`: je Ort die Dateiliste `{ path, size, lastModified }` → beim Start **sofort** anzeigen, dann im Hintergrund prüfen.
  - `edits`: Bearbeitungen je Datei, Schlüssel `placeId:path:size:lastModified` → `{ name, settings, pad, manualTrim }`
    (nur JSON, nie Audio). Wird beim Laden der Datei wieder angewandt → FX/SOUND EDIT/IN-OUT gehen nicht mehr verloren.
- **Bibliothek (Ansicht KO-LAB):** oben Abschnitt `ORDNER` mit den gemerkten Orten (Name · Anzahl · Zustand) und `+ ORDNER`.
  Einen Ort öffnen = seine Audiodateien auflisten (Unterordner als einklappbare Gruppen, Tiefe ≤ 4, max. 5 000 Dateien,
  Endungen wav/aif/aiff/flac/mp3/ogg/m4a). Dateien werden **erst bei Gebrauch** dekodiert (Antippen = vorhören,
  markieren, ziehen, senden) und dann zu normalen KO-LAB-Samples mit Herkunft `{ placeId, path }`.
- **Zugriff beim nächsten Start:** `queryPermission({ mode })` je Ort (Quelle `read`, Ziel/beides `readwrite`).
  `granted` → still neu einlesen. `prompt` → eine schmale Leiste `2 ORDNER WIEDER FREIGEBEN` → Klick fragt nacheinander
  (`requestPermission`, Nutzergeste). Hinweis einmalig: „Wähle ‚Bei jedem Besuch erlauben‘, dann fragt Chrome nicht mehr.“
  Ordner weg/umbenannt → Ort grau `NICHT GEFUNDEN · NEU WÄHLEN | VERGESSEN`.
- **Aktualisieren:** `↻` am Ort und beim Zurückkehren in den Tab (`visibilitychange`, nur Vergleich Name/Größe/Datum,
  ohne Dekodieren).
- **Nicht gesicherte Samples** (Aufnahmen, Bounces, Starter-Kit, per Drag & Drop ohne Ort): Kennzeichnung `NUR IN DIESER
  SITZUNG` + Aktion `IN ORDNER SICHERN` (schreibt WAV in den Ziel-Ordner; ab dann ist das Sample dateibasiert).
- **Fallback `IM BROWSER`** (kein `showDirectoryPicker`): importierte Dateien → OPFS `kolab/samples/`, gleicher Listen-
  Aufbau wie ein Ort, `navigator.storage.persist()` anfragen, Belegung (`storage.estimate()`) im System-Panel.

### Tests

Fake-Dateisystem als Dev-Hook (`?fakefs`, nur DEV, wie `?ko2sim`): `tools/fakeFs.js` liefert `showDirectoryPicker`
mit OPFS-basierten Handles und steuerbarem `queryPermission` (`granted`/`prompt`/`denied`).
Fälle: 2 Orte anlegen → Neuladen → Liste sofort da, ohne Picker · `prompt` → Leiste → freigeben → Liste aktuell ·
Senden an beide Ziele: WAVs im Ort + `__SIM.log` mit `put` · Sendefehler K.O. II (Slots voll) → Ordner trotzdem
geschrieben · K.O. II → Ordner: WAV-Header mit Rate aus den Metadaten, Bank-Unterordner · Bearbeitung (PITCH, IN/OUT,
FX) übersteht Neuladen · Migration alter Export-Ordner · ohne `showDirectoryPicker` → Ort `IM BROWSER`.
Screenshot-Matrix (`npm run shots`) bleibt 24/24.

### Abnahme am Laptop

1. Zwei echte Ordner merken (z. B. `Drums`, `Drill`), alle Tabs schließen, KO-LAB neu öffnen → Ordner und Dateien sind da;
   höchstens einmal „Bei jedem Besuch erlauben“.
2. 5 Samples markieren → `AUF K.O. II + IN ORDNER` → WAVs im Explorer sichtbar und Samples am K.O. II spielbar.
3. 3 Slots vom K.O. II `IN ORDNER SICHERN` → WAVs in Bank-Unterordnern, klingen wie am Gerät.
4. Ein Sample bearbeiten (PITCH, IN/OUT), Seite neu laden → Bearbeitung ist noch da.

---

## Messwerte (vom Gerät, bitte nach Runde 5 eintragen)

| Messung | Wert |
|---|---|
| OS-Version (GREET) | – |
| MIDI-Portnamen Windows (Ein/Aus) | `EP-133 MIDI IN` / `EP-133 MIDI OUT`, Hersteller `Microsoft Corporation`, beide `open()` OK, SysEx OK (06.12.) |
| Upload 6 Starter-Kit-Samples (Größe / Zeit) | – |
| Upload 1 Loop (Größe / Zeit) | – |
| Durchsatz (KB/s) | – |
| USB-Audio in Windows sichtbar (Aus/Ein) | – |
| Anzeige am Gerät für Slot 46 mit Vocal (feste Kategorie oder Nummer/Name?) | – |
| Noten-Nummern der 12 Pads (für das Spiegeln in Runde 7) | – (Display der Startseite zeigt `NOTE n · KANAL k` beim Drücken) |
| Startet der K.O. II auf MIDI-Clock `0xFA`/`0xFC`? (Voraussetzung Pattern-Sampling, Runde 6.3) | – |
| Upload-Rate 32 / 26,25 kHz: Tonhöhe + Länge am Gerät korrekt? (Feature seit 2be1d22) | – |
