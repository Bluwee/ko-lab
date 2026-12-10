# KO-LAB – Rundenplan (Stand 10.12.2026)

> Für Claude Code. **Eine Runde = ein abgeschlossener, getesteter, gepushter Stand.** Nicht vorgreifen, nicht mischen.
> Reihenfolge: **Runde 5 → … → Runde 9 → Runde 10 (Bibliothek, Ordner, Slot-Plan) → Runde 11 (Kategorien in KO-LAB) → Runde 12 (Aufräumen, PC-Ordner).** Runde 5 und 6 brauchen das echte Gerät und haben deshalb Vorrang.
> Frühere lokale Kit-Arbeit (falls als Branch vorhanden) geht in **Runde 10** auf.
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
  den aktiven Ordner (Runde 10). Projekt-Lesen/-Backup und Pad-Zuweisung = eigene spätere Runde mit Backup-Pflicht.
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
  Mapping in einer Konstante `FACE_GROUPS`, damit Runde 10 die Gruppe D auf das aktive Kit legen kann.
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
- Starter-Kit lädt beim Start, solange die Liste leer ist (bis Runde 10 Persistenz bringt: bei jedem Start).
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

## Runde 9 · UX-Überarbeitung: verständlich für Einsteiger, skaliert auf jedem Bildschirm · Status: v2.8, Matrix 24/24 grün · **Abnahme 1–2 (Personentest) offen**

**Nutzerfeedback (06.12., nach v2.7):** „Noch unverständlich für neue User und schlecht zu skalieren.“ Ziel: Wer die
Seite zum ersten Mal öffnet, versteht in 5 Sekunden, was KO-LAB ist, und hat in 60 Sekunden Pads gespielt, den K.O. II
verbunden und ein Sample hochgeladen – ohne Erklärung. **Keine neuen Funktionen in dieser Runde**, nur Aufbau, Sprache,
Hierarchie, Layout-System. Kits (Runde 11) bauen danach auf dieser Struktur auf.

### Befund (Screenshots v2.7: 1440 × 900, 1280 × 720, 800 × 1280, 390 × 844)

| # | Problem | Wo |
|---|---|---|
| B1 | Über dem Gerät stehen **~30 Bedienelemente** um Aufmerksamkeit: 5 Technik-Chips (OUT, 42 MS, 16-BIT, 46.875 KHZ, AUDIO 44.1 · WORKLET), 13 Feature-Chips, 4 Kopf-Tasten, 3 Umschalter, Blätter-Leiste. Das Gerät beginnt bei 1280 × 720 erst unterhalb der Falz. | Kopf, Intro-Leiste, Gerätekopf |
| B2 | **Hauptaktion unklar:** `VERBINDEN` ist anthrazit, gleichzeitig sind fünf Dinge orange (Library-Kopf, 128 MB, beide Umschalter, Modus). Orange verliert seine Bedeutung. | ganze Startseite |
| B3 | **Drei Wörter für zwei Orte:** `KO-LAB`/`COMPUTER` und `GERÄT`/`K.O. II` wechseln je nach Umschalter (`PADS: KO-LAB · GERÄT`, `LAUTSPRECHER: COMPUTER · K.O. II`, Library `K.O. II · KO-LAB`). Badge `KL`, Zeichen `E` vor dem Gerätekopf ohne Bedeutung. | Umschalter, Display |
| B4 | **Hilfetexte als Großbuchstaben-Wände** in 9–10 px Mono unter jedem Block – schwer lesbar, wird übersprungen. Abgeschnittene Statuszeilen im Display (`OHNE GERÄ…`, `SEQ FÜ…`), Pad-Namen mitten im Wort gekürzt (`01_BOOMBAP_KIC`). | Display, Pads, Fußtexte |
| B5 | **Leere Zustände** als große leere Fläche: Library ohne Verbindung = leere Box mit 11 Bank-Reitern à „0“, Speicherbalken `– / 128 MB` + 128/64-Umschalter (eine einmalige Einstellung) prominent. | Library |
| B6 | **Layout bricht statt zu skalieren:** feste px-Größen + Viewport-Media-Queries. Logo bricht bei 1280 px in zwei Zeilen, Tab-Beschriftungen umbrechen (`K.O.`/`II`, `PREP`/`& FX`), Kopf-Chips umbrechen, Smartphone: 4 Kopf-Tasten über 2 Zeilen, Bank-Spalte frisst 25 % der Breite. Seite bei 800 × 1280 = 2 559 px, bei 390 × 844 = 3 077 px hoch. | global |
| B7 | **Navigation nach Technik statt nach Ablauf:** `PREP & FX` / `CHOP` sind Fachjargon; der Weg „Sound holen → bearbeiten → aufs Gerät“ ist nirgends sichtbar. | Tab-Leiste |
| B8 | Code: `home.ts` 666 Zeilen, Styles verteilt auf `styles.css`/`home.css` mit je eigenen Breakpoints, keine gemeinsamen Bausteine → jede Runde stapelt neue Leisten auf die Seite. | `src/ui/` |

### Festgelegte Entscheidungen

- **Zwei Orte, zwei Wörter – überall gleich:** `KO-LAB` (die Werkstatt im Browser, deine Samples hier) und `K.O. II`
  (das Gerät). Die Wörter `GERÄT`, `COMPUTER`, `KL` verschwinden aus der UI. Ausnahme Tonausgabe: `TON: LAUTSPRECHER | K.O. II`.
- **Pro Zustand genau eine orange Hauptaktion:** nicht verbunden → `K.O. II VERBINDEN`; verbunden + KO-LAB-Samples
  markiert → `AUF K.O. II LADEN`. Alles andere grau/anthrazit. Orange sonst nur für Aktiv-LEDs, Pegelspitzen, IN/OUT.
- **Progressive Offenlegung:** Technik (Latenz, Raten, Worklet, Speichergröße 64/128 MB, Ports, Diagnose, Tonausgabe-Gerät)
  wandert in ein **System-Panel** (Taste `⚙` oben rechts, Seitenpanel/Sheet). Im Kopf bleibt nur eine Statuspille:
  `● K.O. II VERBUNDEN · OS 2.5.1` bzw. `○ K.O. II NICHT VERBUNDEN` (Antippen = verbinden bzw. System-Panel).
- **Navigation nach Arbeitsablauf, 4 Tabs:** `K.O. II` (Start, Übertragen) · `BEARBEITEN` (bisher PREP & FX + CHOP als
  Unteransicht `FX | CHOP`) · `SPIELEN` (PLAY: Pads/Keys/SEQ) · `AUFNEHMEN` (MIC). Interne Tab-IDs bleiben
  (`ko2/prep/chop/play/mic`) – nur Beschriftung und Gruppierung ändern sich, damit kein Code drumherum bricht.
- **Schrift-Regel:** UPPERCASE-Mono nur für Labels und Werte (≤ 3 Wörter). Erklärtexte in normaler Schreibung, 13 px,
  max. eine Zeile, direkt am Element. Lange Hilfetexte unter Blöcken entfallen → kommen in die Hilfe-Ebene (9.5).
- **Ein Layout-System für alle Größen:** Container Queries statt Viewport-Breakpoints, fluide Größen mit `clamp()`,
  feste Mindest-Trefferfläche 44 px bei `pointer: coarse`. Kein Text bricht in Tasten/Tabs um (`nowrap` + Kürzung mit `…`,
  voller Text im `title`).

### 9.1 Design-Tokens & Bausteine (`ui/tokens.css`, `ui/components.css`, `ui/components.ts`)

- `tokens.css`: Farben (bestehende), Abstände `--s1..--s6` = 4/8/12/16/24/32 px, Radien, Schatten (max. 2), Schriftgrößen
  fluid: `--fs-xs: clamp(10px, .55rem + .2cqi, 11px)`, `--fs-s`, `--fs-m` (13 px Fließtext), `--fs-l`, `--fs-xl`.
- `components.ts`: kleine DOM-Helfer statt Markup-Duplikaten: `seg(options)`, `button(kind: 'primary'|'secondary'|'ghost')`,
  `chip()`, `emptyState({ title, text, action })`, `sheet({ title, body })` (Seitenpanel ≥ 900 px, Bottom-Sheet darunter),
  `hint(text)` (einzeilig, normal geschrieben). Stile dazu nur in `components.css`.
- `styles.css`/`home.css`/`mic.css` nutzen nur noch Tokens; doppelte Knopf-/Segment-Stile entfernen.
- Container: `.app`, `.home`, `.k2` (Web-K.O.-II), `.lib` bekommen `container-type: inline-size`; ihre inneren Regeln
  hängen an `@container`, nicht an `@media (max-width)`. Viewport-Media-Queries nur noch für Kopf/Navigation.

### 9.2 Kopf & Navigation (`index.html`, `ui/app.ts`, `ui/actions.ts`)

- Kopfzeile eine Zeile: Logo `KO-LAB` (nie umbrechen) · Tabs · Statuspille · `?` (Hilfe) · `⚙` (System).
- Unterzeile „Sample-Werkstatt & FX-Rack …“ entfällt im Kopf (steht im Onboarding/`?`).
- Container < 760 px: Tabs wandern in eine **feste untere Leiste** (4 Einträge, Safe-Area-Abstand,
  `body { padding-bottom }` passend – kein Scroll-Trap). Kopf schrumpft auf Logo · Pille · `?` · `⚙`.
- `BEARBEITEN` zeigt oben den Unterschalter `FX | CHOP` (bisherige Tabs `prep`/`chop`).
- Aktuell ausgewähltes Sample als kleiner Chip im Kopf (`▶ 02_DUSTY_SNARE`), damit über alle Tabs klar ist, woran man arbeitet.

### 9.3 Startseite neu gewichtet (`ui/home/*.ts`, ersetzt `home.ts`)

Aufteilen in `home/index.ts` (Aufbau, Zustand), `home/face.ts` (bisher `ko2Face.ts`), `home/soundEdit.ts`,
`home/library.ts`, `home/onboarding.ts`. Jede Datei < 300 Zeilen.

- **Intro-Leiste mit 13 Chips entfällt.** Ersatz: 4 Kacheln im Onboarding/leeren Zustand (9.4) nach Ablauf:
  `VORBEREITEN` (Trim, FX-Rack, Chopper) · `SPIELEN` (Pads, Keys, 16-Step-Sequencer) · `AUFNEHMEN` (Mic, Hum → Melodie,
  Resample) · `ÜBERTRAGEN` (freie Slots, Mehrfachauswahl, 32/26,25 kHz, Kits bald). Jede Kachel springt in den Tab.
  Zeile darüber: „Alles aus dem Sample-Tool – plus eine komplette Werkstatt.“
- **Gerätekopf entfällt** (Status steht in der Pille, Diagnose im System-Panel). `AKTUALISIEREN` als kleines `↻` am Library-Kopf.
- **Web-K.O.-II** (links, max. 560 px breit, skaliert als Einheit über `cqi`):
  - Display: Zeile 1 = Status in Klartext ohne Kürzung (bei Platzmangel zweite Zeile statt `…`), darunter Wellenform,
    darunter Infozeile `SLOT 703 · 02_DUSTY_SNARE · 0,42 S · 39 KB`. Badge `KL` → Ortsangabe `KO-LAB` bzw. `K.O. II`.
  - Nicht verbunden: im Display eine orange Taste `K.O. II VERBINDEN` + Satz „USB-C-Kabel anschließen, K.O. II einschalten.“
  - Pad-Quelle und Tonausgabe als **ein** kompakter Schalterblock unter dem Display:
    `PADS: KO-LAB | K.O. II` und `TON: LAUTSPRECHER | K.O. II` (zweiter nur sichtbar, wenn USB-Audio erkannt).
  - Blätter-Leiste (`◀ KO-LAB 01–06 ▶`) in den Display-Rand integrieren (Pfeile links/rechts neben der Infozeile).
  - Pads: Taste + Slot-Nummer oben, Name zweizeilig mit `line-clamp: 2` (keine Kürzung mitten im Wort), `aspect-ratio: 1`.
  - SOUND EDIT eingeklappt hinter `SOUND EDIT ▾` (Zustand in `localStorage`), offen ab Container ≥ 1100 px.
- **Library** (rechts bzw. darunter):
  - Kopf neutral (Anthrazit statt Orange): `SAMPLES` + Quelle `KO-LAB | K.O. II` + `↻` + Zähler.
  - Speicher als dünne Leiste mit Text `38,2 / 128 MB frei 89,8 MB`; 128/64-Schalter → System-Panel.
  - Bank-Reiter: Container ≥ 700 px senkrechte Leiste (28 px Zeilen, Zähler nur wenn verbunden); darunter waagerechte,
    wischbare Chip-Reihe (`overflow-x: auto`, `scroll-snap`), die nicht die halbe Breite frisst.
  - Leerzustände über `emptyState()`: nicht verbunden → „Verbinde deinen K.O. II, um seine Samples zu sehen.“ +
    `K.O. II VERBINDEN` + „oder deine KO-LAB-Samples ansehen“; KO-LAB leer → „Zieh Audiodateien hierher“ + `DATEIEN WÄHLEN`
    + `STARTER-KIT LADEN`. Keine hohen leeren Boxen (`min-height` raus).
  - Aktionsleiste erscheint erst bei Markierung (kontextuell, unten an der Liste haftend):
    `3 MARKIERT · AUF K.O. II LADEN · UMBENENNEN · ZURÜCKHOLEN · LÖSCHEN`.
  - Alle Fußtexte (Antippen = markieren … Strg+A …) entfallen → Tastenkürzel in der Hilfe-Ebene.

### 9.4 Onboarding beim ersten Start (`home/onboarding.ts`, `localStorage` `kolab.onboarded`)

- Kein Modal. Drei kleine Hinweis-Karten nacheinander direkt am jeweiligen Element (Pfeil zeigt hin), jeweils mit
  `WEITER` und `ÜBERSPRINGEN`:
  1. Pads: „Tipp die Pads – das ist dein Starter-Kit.“ (weiter automatisch nach dem ersten Pad-Schlag)
  2. Library: „Zieh eigene Sounds hierher oder nimm sie unter AUFNEHMEN auf.“
  3. Statuspille: „Schließ deinen K.O. II an und lade Sounds direkt in seine Slots.“
- Danach die 4 Ablauf-Kacheln aus 9.3 einmalig unter dem Gerät, schließbar.
- `?` im Kopf startet die Tour erneut und zeigt die Tastenkürzel-Liste.

### 9.5 Hilfe-Ebene (`?`)

Sheet mit: Kurz erklärt (3 Sätze, was KO-LAB ist), Tour neu starten, Tastenkürzel (Pads 0–9/./Enter, Strg+A, Entf, Esc,
Shift-Bereich), „Was ist anders als im Sample-Tool“ (die 4 Kacheln), Hinweis Sample-Tool schließen, inoffizielles Tool.

### 9.6 System-Panel (`⚙`)

Gruppen: **K.O. II** (Verbinden/Trennen, OS-Version, Speichergröße 64/128 MB, Upload-Rate, Ports · Diagnose, Diagnose kopieren) ·
**Audio** (Ausgabegerät, Latenz, Samplerate, Worklet-Status, Mikrofon-Freigabe) · **App** (Version, Offline-Status, Daten zurücksetzen).

### 9.7 Bildschirm-Matrix & Screenshot-Test (`tools/shots.mjs`, Ausgabe `shots/`, in `.gitignore`)

Playwright-Skript, das mit Simulator (`?ko2sim`) jede Größe in drei Zuständen fotografiert (nicht verbunden / verbunden
mit 30 Slots / 5 KO-LAB-Samples markiert): **390 × 844, 800 × 1280, 1280 × 800, 1280 × 720, 1440 × 900, 1920 × 1080,
2560 × 1440** + 1280 × 720 bei 200 % Zoom. Prüft automatisch und gibt eine Tabelle aus:
- `scrollWidth ≤ innerWidth` (kein Querscrollen),
- kein Element in `.tab`, `.key`, `.seg button`, `.chip` mit mehr als einer Textzeile,
- Hauptaktion (orange) ist im ersten Bildschirm sichtbar,
- bei ≥ 1280 × 720: Display + alle 12 Pads ohne Scrollen sichtbar,
- Trefferflächen ≥ 44 px bei `pointer: coarse` (Emulation),
- genau **eine** Taste mit Klasse `primary` sichtbar.
Vorher-/Nachher-Screenshots (v2.7 vs. neu) dem Nutzer zeigen.

### Umsetzung (v2.8, Stand 06.12.)

- `ui/tokens.css` (Farben, Abstände, Radien, `--fs-*` per `clamp`/`cqi`, `--hit` 40 px bzw. 44 px bei `pointer:coarse`,
  `--nav-h`), `ui/components.css` + `ui/components.ts` (`button`/`setKind`, `seg`, `chip`, `hint`, `emptyState`, `sheet`).
- `ui/shell.ts` (`SHELL`): Kopf, Statuspille, Sample-Chip, Unterschalter `#editSub` (FX & TRIM | CHOP), Sheets `⚙`/`?`,
  Esc. Tabs: K.O. II · BEARBEITEN · SPIELEN · AUFNEHMEN (IDs unverändert). Unter 760 px Tab-Leiste unten (fixed).
- `ui/home/` ersetzt `home.ts` + `ko2Face.ts`: `model.ts` (Zustand `H`, Gruppen, Seiten), `voices.ts` (Pad-Stimmen),
  `face.ts` (Display mit Statuszeile, CTA, Wellenform, Infozeile ◀▶; Schalter; Pads), `soundEdit.ts` (einklappbar),
  `library.ts` (Kopf, Speicherbalken, Bank-Reiter, Leerzustände, Aktionsleiste), `onboarding.ts` (3 Karten + Kacheln),
  `index.ts` (Fassade `HOME`). Alle < 300 Zeilen.
- Container: `#viewKo2` (home), `.k2`, `.lib`. `.app` ist bewusst **kein** Container (sonst wären `position:fixed`-Kinder
  – Tab-Leiste, Sheets – an ihn gebunden). Container-Queries stylen nie den Container selbst.
- **Primary-Regel:** genau eine sichtbare `.primary` je Zustand – Display-CTA (VERBINDEN / SAMPLES AUF K.O. II LADEN /
  „n AUF K.O. II LADEN“ im gestapelten Layout), sonst `#koUpload` in der Aktionsleiste.
- Abweichungen: Pad-Höhe im Zweispalten-Layout per JS (`FACE.fitPads()`, Rest-Höhe bis zum Fensterrand), nicht rein per
  `cqi`. SOUND EDIT ist standardmäßig nur ab 1100 px Breite **und** 860 px Höhe offen (gemerkt in `kolab.home.edit`).
  Kein „Trennen“ in der Pille (gibt es nicht – keine neuen Funktionen). Erklärtexte der Tabs PREP/CHOP/PLAY/MIC
  sind noch in Großbuchstaben (nur der Startseiten-Text wurde umgestellt).
- `tools/shots.mjs` (`npm run shots -- <label> [url]`): Auswahl im Zustand `sel` per echten Klicks (Modul-Importe aus dem
  Test liefern nach HMR eine zweite Instanz). Ergebnis: v2.7 0/24 (keine `.primary`, 48–138 zu kleine Touch-Ziele,
  Falz verfehlt bis 1920 px), v2.8 **24/24 grün**; Seitenhöhe 390 × 844 von 3077 auf 1390 px, 1280 × 720 von 1598 auf 868 px.

### Abnahme

1. **5-Sekunden-Test:** Jemand, der KO-LAB nicht kennt, sieht die Startseite 5 s und sagt danach, was die App macht.
2. **60-Sekunden-Test ohne Erklärung:** Pads spielen → K.O. II verbinden → ein Sample hochladen.
3. Matrix aus 9.7 grün, Vorher/Nachher-Screenshots abgenommen.
4. Alle bisherigen Funktionen erreichbar (Checkliste aus Runde 4–8 im Simulator durchklicken), Touch-Regeln eingehalten.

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

### 12.1 Aufräumen (keine Verhaltensänderung)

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
