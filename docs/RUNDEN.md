# KO-LAB – Rundenplan (Stand 06.12.2026)

> Für Claude Code. **Eine Runde = ein abgeschlossener, getesteter, gepushter Stand.** Nicht vorgreifen, nicht mischen.
> Reihenfolge: **Runde 5 → Runde 6 → Runde 7 → Runde 8 → Runde 9.** Runde 5 und 6 brauchen das echte Gerät und haben deshalb Vorrang.
> Bereits angefangene Arbeit an Ordnern/Kits liegt auf einem eigenen Branch und wird in **Runde 9** fortgesetzt.
> Ergänzt `docs/BACKLOG.md` (Nutzerfeedback). `CLAUDE.md`-Regeln gelten weiter (Shared DSP, Touch, SysEx).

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

## Runde 5 · K.O. II zuverlässig verbinden (Windows) · GERÄT NÖTIG · Status: v2.4, Simulator grün · **Abnahme 2–3 am Gerät offen**

**Befund (06.12.):** Live-Seite, Chrome/Windows, Tab K.O. II → VERBINDEN → „K.O. II NICHT GEFUNDEN“.
Die Meldung kommt aus `ui/device.ts` (`connect()`, 400-ms-Timeout), wenn `KO2.client` fehlt. Das passiert bei **drei
verschiedenen** Ursachen, die heute nicht unterschieden werden:

| Hypothese | Mechanismus im Code | Beleg über |
|---|---|---|
| H1 Kein Eingang mit EP-133-Namen | `DRIVERS.find(d => d.match(input))` trifft `ko2Driver` nie | Port-Liste |
| H2 Eingang ja, Ausgang nicht zugeordnet | `findOutput()` vergleicht Namen **exakt**; Windows benennt Ein-/Ausgang teils verschieden (`MIDIIN2 (EP-133)` / `MIDIOUT2 (EP-133)`, Windows-MIDI-Services: Suffixe) → `output = null` → `attachPort()` bricht **still** ab | Port-Liste |
| H3 Port belegt | Windows-MIDI ist exklusiv. Offizielles Sample-Tool, zweiter KO-LAB-Tab, DAW, Update-Utility | `port.open()` wirft `InvalidAccessError` |

### 5.1 Diagnose-Panel (zuerst bauen, dann mit dem Nutzer auswerten)

- Im K.O.-II-Tab einklappbarer Bereich **PORTS**: alle MIDI-Ein- und -Ausgänge mit `name`, `manufacturer`, `state`,
  `connection`, zugeordnetem Treiber und gefundenem Gegenstück (Ein-↔Ausgang).
- Knopf **DIAGNOSE KOPIEREN** → JSON in die Zwischenablage: Ports (wie oben), `sysexEnabled`, `navigator.userAgent`,
  `KO2.state`, `KO2.lastError`, GREET-Antwort, letzte 20 SysEx-Frames (Hex, je max. 48 Byte, Richtung + Zeitstempel).
  Ringpuffer dafür in `Ko2Client` (nur Metadaten, kein Audio).

### 5.2 Port-Zuordnung robust machen (`midi/manager.ts`) · **Hotfix erledigt** (`normPortName`, Ursache H2 bestätigt)

- `normPortName(n)`: Windows-Hüllen entfernen (`/^MIDI(IN|OUT)\d*\s*\((.*)\)$/i` → Inhalt), Suffixe in Klammern
  (`(MIDI 1.0 …)`, `Port 1` o. ä.) und Leerraum normalisieren, lowercase.
- `findOutput(input)`: 1) gleicher Name + Hersteller, 2) gleicher Name, 3) gleicher **normalisierter** Name,
  4) nur für K.O. II: einziger Ausgang mit `isKo2Port(name)`. Bei mehreren Kandidaten den mit gleichem `manufacturer`.
- `ko2Driver.match` prüft zusätzlich `manufacturer` (`/teenage/i`) als Fallback, falls der Name nichts Erkennbares enthält.

### 5.3 Ports explizit öffnen + Zustände trennen (`midi/ko2Device.ts`, `ui/device.ts`)

- Beim Anhängen `await input.open(); await output.open()` in `try/catch`. `InvalidAccessError` → Zustand **`busy`**.
- Neue Zustände statt eines Sammel-„nicht gefunden“:
  `noport` (kein EP-133 in der Liste) · `nooutput` (Eingang ohne Ausgang) · `busy` (Port belegt) · `nosysex` ·
  `noanswer` (keine GREET-Antwort) · `ready` · `busy-op` (Vorgang läuft, bisher `busy`) · `wedged`.
- Meldungen (kurz, technisch, deutsch, UPPERCASE):
  - `noport`: K.O. II NICHT IN DER MIDI-LISTE · USB-C-DATENKABEL (KEIN LADEKABEL) · GERÄT EIN · ANDEREN USB-PORT
  - `nooutput`: EP-133-EINGANG OHNE AUSGANG · DIAGNOSE KOPIEREN UND SENDEN
  - `busy`: PORT BELEGT · SAMPLE-TOOL, ZWEITEN KO-LAB-TAB ODER DAW SCHLIESSEN, DANN NEU VERBINDEN
  - `noanswer`: K.O. II ANTWORTET NICHT · GERÄT AUS/EIN, NEU VERBINDEN
- Den 400-ms-Timeout in `DEVICEUI.connect()` ersetzen: Ergebnis kommt aus dem tatsächlichen Verbindungsablauf (Promise).

### 5.4 GREET-Handshake (laut Spezifikation vor FILE INIT)

- `Ko2Client.greet()`: Befehl `0x01`, leerer Body. Antwort = Packed7-String `key:value;key:value` (u. a. `product`,
  `sku`, `os_version`, `serial`). Parsen → `KO2.info`. Timeout 1500 ms → `noanswer`.
- **Umsetzung (Abweichung, bewusst):** Die Spezifikation (kmorrill/ep-series-sysex) beschreibt GREET nicht (weder Body noch
  Antwortformat). Deshalb wird die Antwort tolerant gelesen (Status + packed7, sonst alles ab Byte 8 als packed7). Ohne
  GREET-Antwort wird trotzdem FILE INIT/LIST versucht; erst wenn auch das scheitert → `noanswer`. Ob und wie das echte
  Gerät auf GREET antwortet, zeigt die Diagnose (`greet`, `greetError`) → bitte nach dem ersten Verbinden kopieren und senden.
- Reihenfolge beim Verbinden: open → GREET → FILE INIT → LIST.
- Kopfzeile zeigt `EP-133 · OS 2.5.x · VERBUNDEN`. `os_version` wird in Runde 6 (USB-Audio ab OS 2.5) gebraucht.
- Seriennummer nur intern (Diagnose-JSON kürzen auf letzte 4 Zeichen).

### 5.5 Hot-Plug

- `statechange`: Kabel ab → `search`, Kabel dran → automatisch neu verbinden (inkl. GREET), sofern SysEx-Recht da ist.
- Kein automatischer Neuversuch nach `wedged` (Regel aus `CLAUDE.md` bleibt).

### Tests (Simulator)

Ausgangsname abweichend (`MIDIOUT2 (EP-133)`) → verbindet · `open()` wirft → `busy` · keine GREET-Antwort → `noanswer` ·
GREET ok → Kopfzeile mit OS-Version · Kabel ab/an → `search` → `ready` · alle Runde-4-Abläufe weiter grün.

**Abnahme am Gerät (06.12., v2.3):** 1 ✓ verbindet · 2 ✗ `PORT BELEGT` kommt nicht · 3 ✗ kein Auto-Reconnect (Klick geht).
Ursache 2: Chrome teilt MIDI-Ports zwischen Tabs, Windows MIDI Services ist mehrfach nutzbar → `open()` wirft nie (H3 so nicht
erkennbar). Ursache 3: `statechange` beim Ein-/Ausstecken unzuverlässig bzw. Gerät beim ersten Versuch noch nicht bereit.
**Fix v2.4:** Web Lock (zweiter KO-LAB-Tab), Fremd-Antworten erkennen (Sample-Tool, solange es aktiv mit dem Gerät spricht),
Port-Wächter + Wiederholversuche, Auto-Connect beim Start, Ereignis-Log in der Diagnose, Knopf DIAGNOSE im Tab-Kopf.
Simulator: Kabel ab/an ohne `statechange` → erkannt nach ~1,1 s, `ready` nach Hochfahren · 6 s Bootzeit → 2. Versuch `ready` ·
zweiter Tab → ZWEITER KO-LAB-TAB · Fremd-Antwort beim Verbinden → ANDERES PROGRAMM · Autostart ~1,1 s · Regression grün.
**Abnahme 2–3 bitte mit v2.4 wiederholen.** Für 2: Sample-Tool in einem anderen Tab öffnen und dort etwas tun (Liste laden),
dann in KO-LAB verbinden bzw. arbeiten → Warnung. Ein Sample-Tool, das nur offen ist und nichts sendet, bleibt unsichtbar.

**Ergebnis Simulator (v2.3, 06.12.):** `EP-133 MIDI IN/OUT` (Microsoft) → `ready` in ~150 ms, Reihenfolge GREET → FILE INIT → LIST ·
WinMM `MIDIIN2/MIDIOUT2 (EP-133)` → `ready` · `open()` wirft → `busy` (PORT BELEGT) · keine GREET-Antwort → trotzdem `ready` ·
gar keine Antwort → `noanswer` nach ~4,6 s · kein EP-133 → `noport` · Eingang ohne passenden Ausgang → `nooutput` ·
Kabel ab/an → `search` → `ready` (22 ms) · Debug-Frame → `wedged`, Kabel ab/an verbindet **nicht** automatisch, Knopf
VERBINDEN schon · Upload (900/901, Metadaten 46 875 Hz), Umbenennen, Vorhören, Zurückholen, Löschen grün · keine parallelen
Zugriffe, kein Lesen über EOF · Diagnose-JSON ohne volle Seriennummer · Simulator nicht im Production-Build.

### Abnahme am Gerät

1. Sample-Tool geschlossen, ein KO-LAB-Tab → VERBINDEN → innerhalb 2 s `EP-133 · OS … · VERBUNDEN`.
2. Sample-Tool in zweitem Tab offen → Meldung `PORT BELEGT`.
3. USB ab/an → verbindet sich selbst neu.
4. Danach Runde-4-Test: Liste, Namen, ▶, 1 Upload nach 900–999, Zurückholen, Umbenennen, Löschen.
   Upload-Dauer messen (6 Starter-Kit-Samples + 1 Loop) und hier unter „Messwerte“ eintragen.

---

## Runde 6 · Audio-Ein- und -Ausgabe · GERÄT NÖTIG (USB-Audio) · Status: v2.5, Browser-Test (gestubbte Geräte) grün · **Abnahme 1–4 am Gerät offen**

**Befund (06.12.):** Ausgabe geht immer auf die Standard-Lautsprecher, keine Auswahl. MIC-Eingang funktioniert nicht
(genaues Fehlerbild zuerst per Diagnose aus 6.2 klären). Seit **OS 2.5** ist der K.O. II ein class-compliant
USB-Audio-Gerät (Stereo rein und raus) – Windows bringt den Treiber mit.

### 6.1 Ausgabegerät wählen (`audio/engine.ts`, neues `audio/output.ts`, UI in der Kopf-/Statusleiste)

- Feature-Erkennung: `'setSinkId' in AudioContext.prototype` (Chrome/Edge ≥ 110). Ohne Unterstützung Auswahl ausblenden.
- Liste: `enumerateDevices()` → `kind === 'audiooutput'`. **Namen gibt Chrome erst nach einer Mikrofon-Freigabe heraus**
  → Knopf `NAMEN FREIGEBEN`: kurz `getUserMedia({ audio: true })`, Tracks sofort stoppen, Liste neu laden.
- Auswahl wirkt auf den **einen** Live-`AudioContext` (Vorschau, Pads, Keys, SEQ, Count-In) per
  `await ctx.setSinkId(id)`. Offline-Renders bleiben unberührt (Shared-DSP-Regel unverändert).
- Umschalten nur mit kurzem Ausblenden des Master-Gains (20 ms), sonst Knackser.
- Speichern in `localStorage` (`kolab.audio`: `deviceId` + `label`). Beim Start per ID, sonst per Label wiederfinden.
- `devicechange`: Gerät weg → zurück auf Standard + Statusmeldung; Gerät wieder da → automatisch zurückwechseln.
- Anzeige `OUT: <NAME> · <LATENZ> MS` (`ctx.baseLatency + ctx.outputLatency`).

### 6.2 MIC-Eingang reparieren (`mic/input.ts`, `ui/mic.ts`)

Zuerst Diagnose im MIC-Tab (einklappbar, wie 5.1): ausgewähltes Gerät, `track.getSettings()` (`deviceId`,
`sampleRate`, `channelCount`, `echoCancellation` …), `ctx.state`, Fehlername der letzten `getUserMedia`-Ausnahme,
Liste aller `audioinput`-Geräte. Dann die bekannten Fehlerquellen beheben:

- **Veraltete Geräte-ID** (nach Neu-Einstecken): `OverconstrainedError` bei `{ exact: id }` → per Label neu suchen,
  sonst Standardgerät + Hinweis. Heute wird daraus fälschlich „KEIN MIKROFON GEFUNDEN“.
- **AudioContext angehalten:** Automatisches Wiederöffnen beim Tab-Wechsel ist keine Nutzergeste → `ctx.state`
  bleibt `suspended`, Pegel tot. Dann sichtbarer Knopf `TIPPEN ZUM AKTIVIEREN` statt stiller Nulllinie.
- **Pegelanzeige sofort** nach dem Öffnen, nicht erst beim Aufnehmen (Beweis, dass Signal ankommt).
- **Windows-Datenschutz blockiert** (`NotAllowedError` trotz Chrome-Freigabe) → Meldung mit Pfad:
  `EINSTELLUNGEN → DATENSCHUTZ UND SICHERHEIT → MIKROFON → MIKROFONZUGRIFF + DESKTOP-APPS ZUGRIFF ERLAUBEN`.
- **Chrome blockiert** → Meldung mit Pfad: `SCHLOSS-SYMBOL IN DER ADRESSLEISTE → WEBSITE-EINSTELLUNGEN → MIKROFON → ZULASSEN`.
- Kein `sampleRate`-Constraint setzen (Chrome resampelt auf die Kontext-Rate); Stereo bleibt `ideal: 2`.

### 6.3 K.O. II als USB-Audio-Gerät

- Erkennung: Label passt auf `/EP-?133|K\.?\s?O\.?\s?II/i` in `audioinput`/`audiooutput` → Kennzeichnung `K.O. II`
  im Dropdown. Fehlt das Gerät und `KO2.info.os_version < 2.5` → Hinweis `USB-AUDIO AB OS 2.5`.
- K.O.-II-Tab: Schalter `WIEDERGABE ÜBER K.O. II` (setzt 6.1 auf das K.O.-II-Ausgabegerät).
- MIC-Tab: Schnellwahl `VOM K.O. II AUFNEHMEN` (Eingang = K.O. II, Gain 0 dB, Count-In aus). Der Feedback-Schutz
  bleibt: kein Monitoring über Lautsprecher.
- **Pattern sampeln (optional, wenn Zeit):** `PATTERN AUFNEHMEN · n TAKTE` sendet über den MIDI-Ausgang
  `0xFA` (Start) zum Aufnahmebeginn und `0xFC` (Stop) nach `n · 4 · 60 / BPM` s + 1 s Ausklang. Anfang per
  Onset-Erkennung auf den ersten Transienten (Fenster 150 ms) schneiden, Ausklang wie beim SEQ-Bounce auf den
  Anfang falten → `Sample.loop = true`, neutrale `INIT_SETTINGS`. Setzt voraus, dass der K.O. II auf MIDI-Clock
  hört (Geräteeinstellung – vor dem Bau am Gerät prüfen und hier dokumentieren).

### Umsetzung v2.5 (Stand 06.12.)

- 6.1: `audio/output.ts` (`OUTPUT`), Auswahl als Kopfzeilen-Dropdown `OUT: …` + Latenz-Chip (`… MS`). Ohne Namen
  erscheint der Eintrag `→ GERÄTENAMEN FREIGEBEN …`. `ENGINE.onInit` wendet die gespeicherte Wahl beim Anlegen des
  Kontexts an. Getrenntes Wunschgerät bleibt als `· GETRENNT` (ausgegraut) sichtbar, bis es zurückkommt.
- 6.2: `MicInput.start(id, label)` wartet nie auf `resume()` (max. 250 ms), `OverconstrainedError` → per Label, sonst
  Standard + Hinweis; `NotAllowedError` → Windows-Meldung, wenn die Ausnahme „system“ enthält oder das Browser-Recht
  `granted` ist, sonst Chrome-Meldung. Knopf `AUDIO PAUSIERT · TIPPEN ZUM AKTIVIEREN` über dem MIC-Display.
  `MIKROFON · DIAGNOSE` (einklappbar, `DIAGNOSE KOPIEREN`). Gerätename wird in `kolab.mic.deviceLabel` mitgespeichert.
- 6.3: Kennzeichnung `K.O. II` in beiden Dropdowns, Schalter `WIEDERGABE ÜBER K.O. II` (K.O.-II-Tab, Abschnitt
  AUDIO ÜBER USB), `VOM K.O. II AUFNEHMEN` (MIC-Tab). **Pattern sampeln nicht gebaut** – erst am Gerät prüfen, ob
  der K.O. II auf MIDI-Clock (`0xFA`/`0xFC`) startet; Ergebnis bitte unter „Messwerte“ notieren.
- Browser-Test mit gestubbten `enumerateDevices`/`getUserMedia`/`setSinkId`: Wahl vor/nach Kontextstart, Trennen →
  Standard → Rückkehr, Schalter an/aus, Label-Wiederfinden, Standard-Fallback, Windows-/Chrome-/Belegt-Meldungen,
  Aktivieren-Knopf bei `suspended`, Diagnose, Schnellwahl inkl. „nicht gefunden“.

### Abnahme am Gerät

1. Ausgabe auf Kopfhörer/K.O. II umschalten, Pads + SEQ klingen dort, Umschalten ohne Knacken.
2. USB ab/an → Rückfall auf Standard, danach Rückkehr.
3. MIC: Pegel bewegt sich sofort nach dem Öffnen; Aufnahme vom Laptop-Mikro und vom K.O. II funktioniert.
4. Windows zeigt den K.O. II unter `Einstellungen → System → Sound` bei Ausgabe und Eingabe (Ergebnis hier notieren).

---

## Runde 7 · Startseite „K.O. II“: Web-K.O.-II, Bibliothek, Wellenform · Status: v2.6, Simulator grün · **Abnahme am Gerät offen**

**Nutzerwunsch (06.12.):** Der erste Tab, den man sieht, ist der K.O. II. Er bildet ungefähr das offizielle Sample-Tool
ab – mit einer Darstellung des Geräts und einer Wellenform –, und der Web-K.O.-II ist **bedienbar**. Gleichzeitig muss
sofort klar werden: Alles, was man aus dem Sample-Tool kennt, ist hier – und es gibt noch viel mehr.

**Referenz (Funktionen des offiziellen Tools, nur als Maßstab, nichts kopieren):** verbindet sich automatisch und listet
alle Sample-Slots; Dateien in Slots ziehen; Samples per Drag & Drop auf eine Darstellung des Geräts einem Pad zuweisen;
im unteren Bereich Gruppe/Pad-Belegung, Slot-Nummer, Name, Länge und aktuelles Projekt; Doppelklick = umbenennen;
löschen über X; Backup/Restore von Projekten.

### Festgelegte Entscheidungen

- **Eigene Zeichnung, kein Nachbau:** Der Web-K.O.-II ist ein eigenes, schematisches SVG im KO-LAB-Designsystem
  (Gehäuse `#E8E8E3`, Display `#111111`, Orange nur für Aktiv/Hauptaktion). Funktionale Anordnung wie am Gerät
  (Display, 4 Gruppentasten A–D, 12 Pads 3 × 4), aber keine kopierten Grafiken, kein Logo, kein Schriftzug außer
  der Gerätebezeichnung `EP-133 K.O. II`.
- **Projekte bleiben tabu (Regel aus `CLAUDE.md`):** Pad-Zuweisung in Projekten (Projekt schreiben) gibt es in dieser
  Runde **nicht**. Die Pads des Web-K.O.-II zeigen eine **Slot-Seite** (12 aufeinanderfolgende Slots einer Bank) bzw.
  das aktive Kit (Runde 9). Projekt-Lesen/-Backup und Pad-Zuweisung = eigene spätere Runde mit Backup-Pflicht.
- **Startansicht:** `STATE.tab` startet auf `ko2`; der Tab steht ganz links und heißt `K.O. II`. Die übrigen Tabs
  bleiben unverändert dahinter (PREP & FX · CHOP · PLAY · MIC). Letzter Tab wird nicht gemerkt – Start ist immer K.O. II.
- **Ohne Gerät sofort spielbar** (Grundsatz aus `CLAUDE.md`): Nicht verbunden → Pads spielen die Samples der
  KO-LAB-Liste lokal über `LIVE` (beim ersten Start das Starter-Kit, automatisch geladen). Verbunden → Umschalter
  `PADS: KO-LAB | GERÄT`.

### 7.1 Layout (`index.html`, neues `ui/home.ts`, `ui/home.css`; bestehendes `ui/device.ts` wird integriert, nicht doppelt)

Desktop/Tablet quer (≥ 1024 px), drei Spalten + Fußbereich:

| Links | Mitte | Rechts |
|---|---|---|
| **KO-LAB-Bibliothek** (Liste wie im PREP-Tab, Mehrfachauswahl, Drop-Zone für Dateien) | **Web-K.O.-II** (SVG) + Umschalter Pad-Quelle + Seitenwahl `SLOTS 1–12 ◀ ▶` | **Gerät** (Slot-Liste nach Bänken, Filter, Speicherbalken – das heutige `device.ts`) |

Fuß über volle Breite: **Wellenform + Infozeile** des ausgewählten Samples (KO-LAB oder Geräteslot):
`SLOT 703 · 02_DUSTY_SNARE · 0,42 S · 46,9 KHZ · MONO · 39 KB` + Knöpfe `▶` `UMBENENNEN` `ZURÜCKHOLEN` `LÖSCHEN`.
Hochformat/Smartphone: gestapelt (Web-K.O.-II → Fuß → Gerät → Bibliothek). Touch-Regeln aus `CLAUDE.md` gelten:
Container `pan-y`, nur die einzelnen Pads `touch-action: none`.

### 7.2 Web-K.O.-II (`ui/ko2Face.ts`, SVG im Code erzeugt, keine Bilddatei)

- **Display** (oben, schwarz): Zeile 1 Verbindungszustand (`EP-133 · OS 2.5.x · VERBUNDEN` / `NICHT VERBUNDEN`),
  Zeile 2 zuletzt gespielter Slot + Name, Zeile 3 Mini-Speicherbalken. Tippen auf das Display = `VERBINDEN`, wenn getrennt.
- **Gruppentasten A–D:** wählen die Slot-Seite. A = Kicks (1–99), B = Snares (100–199), C = Cymbals (200–299),
  D = frei wählbar (Standard: Wechselbereich 700–799). Innerhalb der Bank blättern `◀ ▶` in 12er-Schritten.
  Mapping in einer Konstante `FACE_GROUPS`, damit Runde 9 die Gruppe D auf das aktive Kit legen kann.
- **12 Pads** (Beschriftung wie am Gerät 7 8 9 / 4 5 6 / 1 2 3 / . 0 ENTER, darunter Slot-Nummer + gekürzter Name;
  belegte Pads hell, leere Pads gestrichelt):
  - Pad-Quelle **KO-LAB:** spielt das zugeordnete KO-LAB-Sample über `LIVE.playBuffer` (identisch zum Export,
    Shared-DSP-Regel), Latenz wie PLAY-Tab.
  - Pad-Quelle **GERÄT:** `KO2.audition(slot)` → Klang kommt aus dem K.O. II. Während eines laufenden Uploads gesperrt
    (Anzeige `BESCHÄFTIGT`), nie parallel zu anderen FILE-Zugriffen (`KO2.run`).
  - Tastatur: `1–9`, `0`, `.`, `Enter` spielen die gleichnamigen Pads (nur im Tab K.O. II, nicht in Eingabefeldern).
  - **Spiegeln echter Pad-Drücke:** Noten vom K.O. II (die heute ignoriert werden) lassen das passende Web-Pad kurz
    aufleuchten – **nur Anzeige, kein Auslösen** (kein Doppel-Trigger). Noten-Mapping per Messung am Gerät ermitteln
    und unter „Messwerte“ eintragen.
- **Drag & Drop:**
  - KO-LAB-Sample oder Datei aus dem Explorer auf ein Pad ziehen → Upload in genau diesen Slot (Rückfrage, wenn belegt).
  - Mehrere Samples auf ein Pad → aufeinanderfolgende Slots ab diesem Pad (belegte überspringen wie `KO2.plan`).
  - Geräteslot aus der rechten Liste auf die KO-LAB-Bibliothek ziehen → `ZURÜCKHOLEN`.
  - Touch-Ersatz für Drag & Drop: Sample markieren → Pad antippen → Rückfrage `IN SLOT 703 LADEN?`.

### 7.3 Wellenform (`ui/miniWave.ts`)

- Eigene, schlanke Canvas-Komponente (nicht `wave.ts`, das am Werkstatt-Sample hängt): Peaks vorberechnen
  (min/max je Pixelspalte), `devicePixelRatio`, Neuzeichnen nur bei Größen- oder Datenwechsel, Abspielposition als Linie.
- KO-LAB-Sample: Wellenform des **gerenderten** Klangs (mit FX), damit sichtbar ist, was auf das Gerät geht.
- Geräteslot: Audio liegt erst nach dem Lesen vor → Knopf `WELLENFORM LADEN` (liest per `KO2.readSound`, Fortschritt,
  Cache pro Slot + Dateigröße, verworfen bei Upload/Löschen in diesem Slot). Kein automatisches Lesen ganzer Bänke.
- Canvas: `touch-action: pan-y`, Tippen (< 12 px Bewegung) = abspielen/stoppen.

### 7.4 „Kennst du – und noch viel mehr“ (Botschaft in der Startansicht)

Schmale Leiste unter der Kopfzeile, zwei Blöcke, kurz und technisch:

- **WIE IM SAMPLE-TOOL:** `SLOTS LESEN · HOCHLADEN · LÖSCHEN · UMBENENNEN · VORHÖREN · ZURÜCKHOLEN · SPEICHER`
- **NUR IN KO-LAB:** `FX-RACK · AUTO-TRIM · CHOPPER · PADS & KEYS · 16-STEP-SEQUENCER · MIC & HUM-TO-MELODY ·
  STARTER-KIT · MEHRFACHAUSWAHL · UPLOAD IN FREIE SLOTS · 32/26,25-KHZ-UPLOAD · KITS (bald)`

Jeder Eintrag im rechten Block ist eine Taste, die direkt in den passenden Tab springt (FX-RACK → PREP & FX usw.).
Leiste einklappbar (`✕`), Zustand in `localStorage` (`kolab.home.intro`). Keine Herstellernamen, kein Logo.

### Tests

Playwright + Simulator: Start landet im Tab K.O. II · ohne Gerät spielen alle 12 Pads das Starter-Kit · Verbinden →
Display zeigt OS-Version · Pad-Quelle GERÄT → `__SIM.log` enthält `play`-Einträge mit richtigen Slots ·
Drag & Drop eines KO-LAB-Samples auf Pad 5 → Upload in den richtigen Slot · Wellenform eines Geräteslots laden ·
Hochformat 800 × 1280: keine horizontale Scrollleiste, Seite scrollt vertikal auch über dem Web-K.O.-II.

### Umsetzung v2.6 (Stand 06.12.)

- Dateien: `ui/home.ts` (Logik), `ui/home.css`, `ui/ko2Face.ts` (`FACE_GROUPS`, `PAD_LABELS`, Markup), `ui/miniWave.ts`.
  `device.ts` bleibt die eine Geräte-Oberfläche (Bibliothek links, Geräteliste rechts) – nichts doppelt.
- **Abweichung:** Der Web-K.O.-II ist HTML/CSS statt SVG (ebenfalls im Code erzeugt, keine Bilddatei). Grund: Pads sind
  echte `<button>` → `touch-action: none` pro Pad, Tastatur-Fokus und Drag & Drop funktionieren zuverlässig.
- **Abweichung Layout Desktop:** Die Bibliothek läuft über beide Zeilen (sie ist mit Ziel/Rate/Audio lang), der Fuß
  (Wellenform + Infozeile) sitzt unter Web-K.O.-II + Gerät statt ganz unten. Hochformat < 1024 px wie geplant gestapelt.
- Slot-Reihenfolge der Pads = Leserichtung (Pad „7“ = erster Slot der Seite), wie beim Launchpad-Treiber.
- Pad-Quelle KO-LAB spielt den **gerenderten** Klang (`renderSample`, Rack enthalten) direkt auf den Master – kein
  zweites Processing; sichtbare Pads werden im Hintergrund vorgerendert. Verbunden → Quelle springt auf GERÄT, bis der
  Nutzer selbst wählt.
- Statuszeile der Startseite im Fuß (`#homeStatus`), Top-Display/Transport/Werkstatt sind im Tab K.O. II ausgeblendet.
- Starter-Kit lädt beim Start, solange die Liste leer ist (bis Runde 9 Persistenz bringt: bei jedem Start).
- Spiegeln echter Pad-Drücke: `ko2Driver.onMessage` → `KO2.notePressed` (nur Anzeige). Mapping **vermutet**
  (`PAD_NOTE_BASE` 36 + Index); das Display zeigt `PAD AM GERÄT · NOTE n · KANAL k` → bitte am Gerät ablesen und unten
  unter „Messwerte“ eintragen, dann `padForNote` anpassen.
- Doppelklick auf einen Geräteslot = umbenennen (wie im Sample-Tool).
- Simulator-Test grün: Start im Tab K.O. II · ohne Gerät 6 Pads mit Starter-Kit, Quelle KO-LAB · Display antippen
  verbindet, OS 2.5.1 im Display · GERÄT-Pads → `__SIM.log` `play 701` / `play 2` (Gruppe A, Taste „8“) · Drop
  KO-LAB-Sample auf Pad „5“ → `put 5` · Datei-Drop auf Pad „1“ → Import + `put 7` · belegter Slot → Rückfrage, Abbruch
  = kein Upload · 3 Samples auf belegtes Pad → `put 4, 6, 8` · Touch-Ersatz → `IN SLOT 3 LADEN?` → `put 3` · Slot auf
  Bibliothek ziehen → zurückgeholt · WELLENFORM LADEN → Infozeile `SLOT 5 · 02_DUSTY_SNARE · 0,42 S · 46,9 KHZ · MONO ·
  39 KB` · Hochformat 800 × 1280 ohne horizontale Scrollleiste.

### Abnahme am Gerät

Seite öffnen → K.O. II ist die erste Ansicht · Pads spielen ohne Verbindung · verbinden → Pad-Quelle GERÄT spielt aus
dem K.O. II · echte Pad-Drücke leuchten im Web-K.O.-II auf · ein Sample per Drag & Drop auf ein Pad hochladen und am
Gerät hören · Wellenform eines Geräte-Samples laden.

---

## Runde 8 · Startseite im Stil des Sample-Tools + SOUND EDIT · Status: v2.7, Simulator grün · **Abnahme am Gerät offen**

**Nutzerwunsch (06.12., mit Screenshot des offiziellen Sample-Tools):** Wer vom offiziellen Tool kommt, soll die
Startseite sofort wiedererkennen und von dort in die weiteren Werkzeuge finden. Der Web-K.O.-II soll so interaktiv sein
wie das Original (Pads 0–9, Bank-Tasten rechts) und darüber hinaus: Sounds direkt am Web-Gerät einstellen
(ONESHOT / KEY / LEGATO, Knobs) – „als würde man physisch interagieren“. Hören wahlweise über den K.O.-II-Lautsprecher.

### Festgelegte Entscheidungen

- **Wiedererkennen über Aufbau und Abläufe, nicht über Grafik:** Gerät links, SAMPLE LIBRARY rechts mit Bank-Reitern am
  rechten Rand (KICK 1–99 … SFX 900–999), Display mit Wellenform + IN/OUT-Markern und Infozeile
  `GRUPPE · PAD · SLOT · NAME · LÄNGE · GRÖSSE · MODUS`, Zeilen mit Nummer, Name, Länge, Größe, ✕ und ↓.
  Weiterhin im KO-LAB-Designsystem, kein Logo, keine kopierten Grafiken, kein Name „Sample Tool“ (Regel aus `CLAUDE.md`).
- **SOUND EDIT wirkt zuerst nur in KO-LAB (Nutzerentscheidung 06.12.):** Die Pad-Parameter liegen am Gerät im Projekt –
  Projekte bleiben tabu. Projekt-Lesen/-Schreiben (mit Backup-Pflicht) ist eine eigene spätere Runde.
- **Parameter-Modell (wie am Gerät):** `Sample.pad` = Wiedergabe-Parameter (`mode` oneshot/key/legato, `vol`, `pitch`,
  `attack`, `release`, `pan`) – wirken nur beim Spielen, werden nicht ins Sample gerechnet. **IN/OUT** = Sample-Trim
  (`manualTrim`, schaltet Auto-Trim für dieses Sample ab) – wird wie bisher in Export und Upload eingerechnet.
- Pad-Wiedergabe = gerenderter Klang (Shared-DSP-Regel unverändert) + Stimmen-Parameter (Rate, Gain, Pan, Hüllkurve).
- **Hören am K.O. II:** Schalter `LAUTSPRECHER: COMPUTER | K.O. II` am Web-Gerät = Ausgabegerät aus Runde 6 (USB-Audio ab
  OS 2.5). Pad-Quelle GERÄT spielt wie bisher per `audition` direkt am K.O. II.

### 8.1 Layout
- Desktop: zwei Spalten – Web-K.O.-II links, SAMPLE LIBRARY rechts. Library-Kopf: Speicher (MB) und Anzahl, Umschalter
  `K.O. II | KO-LAB`. KO-LAB-Ansicht enthält Markieren + Übertragen (Ziel, Start-Slot, Rate, USB-Audio, Upload).
- Bank-Reiter rechts (vertikal) filtern die Liste **und** legen Gruppe D des Web-Geräts auf diese Bank.
- Hochformat < 1024 px: gestapelt (Gerät → Library). Fuß-Canvas entfällt, die Wellenform sitzt im Geräte-Display.

### 8.2 Display
- Wellenform des ausgewählten Sounds: KO-LAB = Quelle mit IN/OUT-Markern (wie SOUND EDIT am Gerät), Geräteslot = gelesener
  Klang (Knopf `WELLENFORM LADEN`). Tippen = spielen. Infozeile wie oben, Statuszeile im Display.

### 8.3 SOUND EDIT
- Modus-Tasten ONESHOT / KEY / LEGATO, Knobs VOL, PITCH (±12 HT), ATTACK, RELEASE, PAN, IN, OUT (bestehende `Knob`-Klasse,
  Touch-Regeln). ONESHOT spielt immer ganz, KEY nur solange gedrückt (Release), LEGATO wie KEY, aber erneutes Drücken
  während der Klang läuft startet nicht neu.
- Für Geräteslots ausgegraut mit Hinweis `SOUND EDIT AM GERÄT = PROJEKT · FOLGT IN EINER SPÄTEREN RUNDE`.

### Tests
Simulator: Layout wiedererkennbar (Gerät links, Library rechts, Bank-Reiter) · Bank-Reiter SNARE → Liste gefiltert, Gruppe D
= 100–111 · KO-LAB-Pad im KEY-Modus verstummt beim Loslassen, ONESHOT nicht · PITCH +12 → doppelte Rate · IN/OUT ändert
Export-Länge · Lautsprecher-Schalter setzt das Ausgabegerät · Hochformat ohne horizontale Scrollleiste.

### Umsetzung (v2.7)
- `ui/ko2Face.ts`: Display (`#k2Wave`, Infozeile `#k2Info`, Status), Aktionen ▶ / WELLENFORM LADEN / UMBENENNEN /
  ZURÜCKHOLEN / LÖSCHEN, SOUND EDIT (`#k2Mode`, `#k2Knobs`), Gruppen A–D mit Bank-Namen, Pads.
- `ui/home.ts`: Stimmen (`voices`) je Pad: Quelle → Gain (Hüllkurve) → `StereoPanner` → `ENGINE.out`; Rate = 2^(pitch/12).
  KEY/LEGATO: `pointerup`/`keyup` → Release. LEGATO: erneuter Druck während des Ausklangs übernimmt die Stimme.
  IN/OUT setzt `manualTrim` + `autoTrim = false` (fließt in `renderSample` → Export, Upload, Pad-Klang).
- `ui/miniWave.ts`: `marks` (IN/OUT, abgedunkelt außerhalb). `ui/device.ts`: Bank-Reiter `#koFilter` (Name, Bereich,
  Anzahl), Zeilen mit Länge/Größe und ▶ ↓ ✕ je Slot. `KO2_BANKS`-Namen wie am Gerät (KICK … SFX).
- Simulator-Test grün: Bank-Reiter MELOD → 2 Zeilen, Gruppe D = 500–511 · KEY: Stimme nach Loslassen weg, ONESHOT läuft
  weiter · PITCH +7 → Rate 1,498 · LEGATO: zweiter Druck = gleiche Stimme · IN 10 % / OUT 50 % → Export 0,62 s → 0,31 s
  (inkl. Rack-Ausklang) · Lautsprecher-Schalter → `setSinkId('ko2dev')` / `''` (gestubbt) · Geräteslot gewählt →
  SOUND EDIT ausgegraut mit Hinweis · Hochformat 800 × 1280 ohne horizontale Scrollleiste · Build ohne Simulator-Code.

### Abnahme
Umsteiger erkennt den Aufbau wieder · Pads, Bank-Reiter und SOUND EDIT fühlen sich wie am Gerät an · Klang über den
K.O.-II-Lautsprecher (USB-Audio) hörbar.

---

## Runde 9 · Bibliothek, Ordner & Kits mit 1-Klick-Wechsel auf den K.O. II · Status: begonnen (Branch)

**Nutzerwunsch (06.12.):** Eigene Ordner wie „Drill“, „Reggae“ – frei benennbar. Klick auf einen Ordner lädt dessen
Samples als Kit direkt auf den K.O. II, um schnell zwischen Kits zu wechseln. Deckt Backlog P1 (Mehrfachauswahl in der
Sample-Liste), P2 (eigene Kategorien/Slot-Bereiche) und den Persistenz-Teil von P3 ab.

### Festgelegte Entscheidungen

- **Ordner = Kit.** Ein Sample kann in mehreren Ordnern liegen. Löschen eines Ordners löscht keine Samples.
- **Wechselbereich:** Standard **Slots 700–799**, gemeinsam für alle Kits. Pro Kit einstellbar (Start-Slot,
  max. Anzahl). Kits überschreiben nur ihren Bereich – Werks-Samples und alles außerhalb bleiben unangetastet.
- **Nur eigene Slots ersetzen/löschen:** KO-LAB merkt sich, welche Slots es selbst geschrieben hat. Liegt im
  Bereich ein fremdes Sample, wird es nie ohne ausdrückliche Rückfrage überschrieben.
- **Projekte:** Projekte auf dem K.O. II zeigen auf Slot-Nummern. Kit-Wechsel ändert den Klang jedes Projekts, das den
  Bereich nutzt (gewollt: ein Projekt spielt jedes Kit). Einmaliger Hinweis beim ersten Kit-Wechsel.

### 9.1 Persistenz (`state/db.ts`, IndexedDB `kolab`, Version 1)

- Stores: `samples` (id, name, settings, loop, createdAt, Audio als Float32 pro Kanal + `sampleRate`),
  `kits` (id, name, sampleIds in Reihenfolge, slotStart, slotMax, createdAt),
  `renders` (Schlüssel = Hash, 16-Bit-PCM für den Upload, Rate, Kanäle),
  `device` (Seriennummer aus GREET → `{ slot: { sampleId, hash, kitId } }`).
- `navigator.storage.persist()` beim ersten Speichern anfragen; Speicherbelegung (`storage.estimate()`) anzeigen.
- Speichern entprellt (500 ms) bei jeder Änderung; Laden beim Start vor dem ersten Rendern der Liste.
- Hash = SHA-256 (`crypto.subtle`) über Quell-Audio + `settingsHash` + Upload-Rate.

### 9.2 Mehrfachauswahl in der Sample-Liste (Backlog P1)

- `Selection<T>` aus `ui/device.ts` in ein eigenes Modul auslagern und in der Sample-Liste wiederverwenden:
  Antippen, Shift-Bereich, Strg+A, Entf, Esc. Massen-Aktionen: löschen, in Ordner legen, aus Ordner nehmen, Vorlage anwenden.
- Touch: Auswahl-Modus per langem Druck (500 ms), danach Antippen = umschalten. Touch-Regeln aus `CLAUDE.md` beachten.

### 9.3 Ordner-UI (in der Bibliothek der Startansicht aus Runde 7 und im PREP-Tab)

- Leiste mit `ALLE` + Ordnern als `.seg`-Tasten, `+ ORDNER`, Umbenennen (Doppeltipp / ✎), Löschen (Rückfrage).
- Aktiver Ordner filtert die Liste. Zähler pro Ordner, Gesamtgröße beim Upload-Rate-Rendering.
- Pro Ordner Knopf **AUF K.O. II** (orange, Hauptaktion) und Anzeige, ob dieses Kit gerade auf dem Gerät liegt.
- Gruppe D des Web-K.O.-II (`FACE_GROUPS`) zeigt das aktive Kit; Pads spielen es lokal oder vom Gerät.

### 9.4 Kit-Wechsel auf den K.O. II (`midi/kitSync.ts`, nutzt `KO2`)

1. Plan: Samples des Kits in Reihenfolge → Slots `slotStart …`. Prüfen, dass alles in den Bereich passt.
2. Vorrendern über `renderSample` (wie Export/Upload) mit Cache in `renders` → Wechsel kostet danach nur Transferzeit.
3. Abgleich mit `device`-Map: unverändert (gleicher Hash) → überspringen; geändert/neu → hochladen;
   eigene Slots im Bereich, die das neue Kit nicht braucht → löschen.
4. Rückfrage mit Zusammenfassung: `ERSETZT 12 · NEU 3 · LÖSCHT 2 · UNVERÄNDERT 5 · CA. 40 S`. Dauer aus gemessenem
   Durchsatz (Bytes/s der letzten Uploads in `localStorage`, Startwert aus den Runde-5-Messwerten).
5. Ausführung seriell über `KO2.run` (ein Zugriff zur Zeit), Fortschritt je Sample, Abbruch zwischen zwei Samples möglich.
6. Danach `device`-Map aktualisieren, Liste neu lesen, Speicherbalken aktualisieren.

### Tests

Simulator: Kit A laden → Kit B laden (Teilüberschneidung) → nur Differenz übertragen · fremdes Sample im Bereich →
Rückfrage · Abbruch mitten im Wechsel → konsistente `device`-Map · Reload → Bibliothek, Ordner und Kits sind noch da.

### Abnahme am Gerät

Zwei Kits mit je 8–16 Samples anlegen, mehrmals hin- und herwechseln, Dauer stoppen; im Projekt auf dem K.O. II hören,
dass die Pads das jeweilige Kit spielen; Werks-Samples unverändert.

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
| Noten-Nummern der 12 Pads (für das Spiegeln in Runde 7) | – (Display der Startseite zeigt `NOTE n · KANAL k` beim Drücken) |
| Startet der K.O. II auf MIDI-Clock `0xFA`/`0xFC`? (Voraussetzung Pattern-Sampling, Runde 6.3) | – |
| Upload-Rate 32 / 26,25 kHz: Tonhöhe + Länge am Gerät korrekt? (Feature seit 2be1d22) | – |
