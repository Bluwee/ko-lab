# KO-LAB – Projektleitfaden

Sample-Werkstatt, FX-Rack, Chopper, Pads/Keys, 16-Step-Sequencer und Mikrofon-Studio für den **Teenage Engineering EP-133 K.O. II**.
Startansicht ist immer der Tab **K.O. II** (Web-K.O.-II, Bibliothek, Geräteliste, Wellenform). Sofort spielbar: Starter-Kit
(6 prozedurale Samples) lädt beim Start und liegt auf den Pads; Groove-Patterns im SEQ.
Vite + TypeScript, installierbare PWA (Android-Tablets), läuft komplett lokal im Browser – auch offline.
Live: https://bluwee.github.io/ko-lab/ · Referenz der alten Single-File-Version: `archive/legacy_r2.html` (nicht im Build).
Version nur in `package.json` pflegen (→ `__APP_VERSION__` per `vite.config.ts`, deklariert in `src/globals.d.ts`).

> **Vite-Falle beim Testen:** Nach Datei-Änderungen lädt eine laufende Dev-Session geänderte Module mit `?t=…`; die Tests importieren
> `/src/…` ohne Zeitstempel → zweite Modul-Instanz, Tests hängen bei „Zeitüberschreitung“. Vor Testläufen den Dev-Server neu starten.

## Befehle

```bash
npm install          # Abhängigkeiten
npm run dev          # Dev-Server (http://localhost:5173)
npx tsc --noEmit     # Typecheck (muss fehlerfrei sein)
npm run build        # Production-Build → dist/ (inkl. sw.js)
npm run preview -- --base /ko-lab/   # Build unter dem GitHub-Pages-Subpfad testen
npm run icons        # App-Icons (SVG + PNG) nach public/ neu erzeugen
npm run shots -- after   # Bildschirm-Matrix (8 Größen × 3 Zustände, Simulator) → shots/after/ (Dev-Server muss laufen)
npm run test:r11        # Runde-11-Test: Kategorie-Reiter, Import-Regeln, Laden nach Kategorie (Simulator)
npm run test:r10        # Runde-10-Test: Bibliothek, Ordner laden, Slot-Plan, Persistenz (Simulator, Dev-Server muss laufen)
npm run test:multi      # Upload-Test: 10 Samples Mono/Stereo, 46,875 + 32 kHz, Gegenprobe alter Upload-Weg (Simulator)
npm run test:upload     # 21 Samples seriell + verwaiste Dateien · npm run test:stereo: Stereo-Metadaten, STEREO ALS MONO
node tools/unusedCss.mjs   # CSS-Klassen/IDs ohne Verwendung in index.html/src (Kandidaten, von Hand prüfen)
```

Deployment: jeder Push auf `main` → `.github/workflows/deploy.yml` (Node 20, `npm ci`, Typecheck, Build, GitHub Pages).
Einmalig im Repo: *Settings → Pages → Source: GitHub Actions*.

## Architektur (`src/`)

| Ordner | Inhalt |
|---|---|
| `state/` | `settings.ts` (Datenmodell Werkstatt + FX, `INIT_SETTINGS`), `store.ts` (`STATE`, Samples, `current()`/`holder()`, `Sample.loop` für nahtlose Loops), `music.ts` (Skalen, Akkorde, Scale-Snap), `bus.ts` (entkoppelt Audio/MIC/MIDI von der UI: `dirty`, `status()`, `onTransport()`), `db.ts` (IndexedDB `ko-lab` v2, `STORAGE`), `slotPlan.ts` (`PLAN`, `FACTORY_PLAN`), `library.ts` (`LIBRARY`: Ordner, Slot-Zuweisung), `persist.ts` (`PERSIST`: Laden/Speichern der Bibliothek, `TRASH`), `categorize.ts` (Kategorie aus Ordner-/Dateiname/Länge) |
| `audio/` | `graph.ts` **Shared DSP Graph**, `engine.ts` (Vorschau, A/B, Loop, Meter), `live.ts` (Live-FX-Bus für Pads/Keys/Slices/Melodien), `render.ts` (Offline-Export + Hintergrund-Analyse), `prepare.ts` (Auto-Trim, Zero-Crossing, Region-Puffer, `trimRecording`), `synths.ts` (Rhodes, Sub Bass, Dusty Pad), `wav.ts` (16-Bit-PCM + TPDF-Dither), `capture.ts` (Recorder-Abgriff), `procedural.ts` (Hall-IR, Crackle-Puffer, 2×-Dezimation), `demo.ts`, `starterKit.ts` (6 One-Shots per `OfflineAudioContext`), `sequencer.ts` (16-Step-Lookahead-Scheduler, Swing, Grooves, Offline-Bounce), `output.ts` (Ausgabegerät per `setSinkId`) |
| `audio/worklets/` | `crusher.worklet.ts` (Bits + Sample-Rate-Reduktion), `tape.worklet.ts` (ADAA-Sättigung + Vinyl-Crackle), `recorder.worklet.ts`, `loader.ts` (lädt in jeden Live-/Offline-Kontext, Fallback) |
| `presets/` | 9 klassische + 3 Hip-Hop/Soul-Presets (`J Dilla Swing Warmth`, `Lo-Fi Tape Loop`, `Crisp Vinyl Snare`) |
| `midi/` | `manager.ts` (WebMIDI, Hot-Plug, SysEx nur auf Anfrage), `drivers.ts` (K.O. II, Launchpad, generisch), `types.ts` (Treiber-Schnittstelle inkl. SysEx-Hooks), `ko2Sysex.ts` (EP-133-SysEx: packed7, Framing, FILE-Client), `ko2Device.ts` (Geräte-Dienst: Slots, Speicher, Upload/Löschen/Vorhören/Zurückholen), `deviceMap.ts` (`DEVMAP`: was KO-LAB wohin geschrieben hat), `ko2Render.ts` (Render-Cache + `THROUGHPUT`), `folderSync.ts` (`SYNC`: Ordner laden = Plan → Sichern → Diff-Upload) |
| `mic/` | `input.ts` (Geräteauswahl, Gain, kein Monitoring), `yin.ts` (Pitch 70–1100 Hz), `keyfinder.ts` (Krumhansl-Schmuckler), `hum.ts` (Offline-Melodie-Extraktion), `melody.ts` (Live-Player + Offline-Render), `smf.ts` (SMF Type 0) |
| `ui/` | `app.ts` (Build/Refresh/Status), `actions.ts`, `events.ts`, `knob.ts`, `rack.ts`, `wave.ts` (Waveform + Marker + Meter), `chop.ts`, `play.ts` (Pads/Keys/REC, Unteransichten `pads`/`keys`/`seq`), `seq.ts` (SEQ-Ansicht: Raster, BPM/Swing, Grooves, Bounce), `mic.ts` (MIC-Tab, **lazy** über `micLoader.ts` → `MICLAZY.ui`/`load()`, erst beim ersten Öffnen von AUFNEHMEN), `device.ts` (K.O.-II-Tab: Mehrfachauswahl, Bänke, Upload-Plan), `home/` (Startseite: `index.ts` Fassade `HOME`, `model.ts`, `face.ts`, `voices.ts`, `soundEdit.ts`, `library.ts`, `onboarding.ts`, `labList.ts` (KO-LAB-Liste), `labActions.ts` (`LABACT`), `folders.ts` (Ordnerleiste, Laden)), `home.css`, `miniWave.ts`, `shell.ts` (Kopf, Statuspille, Sheets ⚙/?), `components.ts`/`components.css`/`tokens.css` (Bausteine, Runde 9; `menu`, `modal` ab Runde 10), `slotPlanUI.ts` (Slot-Plan-Editor im ⚙), `folder.ts`, `clip.ts` (Zwischenablage), `styles.css`, `mic.css` |

Boot in `src/main.ts`; ein einziger `requestAnimationFrame`-Loop rendert UI (nur wenn `bus.dirty`), Waveform, Meter, den MIC-Tab und den SEQ-Playhead (`SEQUI.frame()` läuft immer, damit die Playhead-Queue auch in anderen Tabs abgebaut wird).

## Shared-DSP-Regel (wichtigste Regel)

**Vorschau, Live-Spiel und Export müssen identisch klingen.** Deshalb:

- Jeder Effekt existiert genau einmal in `buildProcessingGraph()` (`audio/graph.ts`). Es gibt keine zweite DSP-Implementierung für Export oder Live-Bus.
- Der Graph wird mit `AudioContext` (Vorschau/Live-Bus) **und** `OfflineAudioContext` (Export, Analyse, Melodie-Render) gebaut. Kontextunabhängige Puffer (`new AudioBuffer`) statt `ctx.createBuffer`.
- Neue Effekte: Parameter in `state/settings.ts` → Knob in `ui/rack.ts` → Knoten + `setters[...]` in `graph.ts`. Gibt ein Setter `false` zurück, baut die Engine den Graph neu.
- Worklets werden **pro Kontext** über `loadWorklets(ctx)` geladen (auch Offline!). Fallback-Pfad (`?worklets=off` zum Testen): WaveShaper-Bits, Rate-Crunch als Sample & Hold im Quellpuffer (`crunchRateFor`), Crackle-Puffer. Cache-Keys (`prepKey`, `settingsHash`) enthalten den Worklet-Status.
- Worklet-Knoten bekommen beim `dispose()` eine `'dispose'`-Nachricht → `process()` gibt `false` zurück (sonst laufen sie ewig weiter).
- Aufnahmen, die das FX-Rack bereits enthalten (Resampling, Hum-Render, SEQ-Bounce), bekommen neutrale `INIT_SETTINGS` (nur Samplerate/Speed-Hack übernehmen) → kein doppeltes Processing.
- Offline-Renders von Live-Bus-Material (Hum-Render, SEQ-Bounce) bauen den Live-Bus exakt nach: Eingang `0.85` → `buildProcessingGraph(..., { input })` → Sicherheits-Limiter (−2 dB, 16:1).

## Design-System (K.O.-II / Dieter Rams)

- Farben: Gehäuse `#E8E8E3`, Seite `#D9D9D3`, Hybrid-Display `#111111`, Signal-Orange `#FF4D00` (nur für aktive Zustände, Pegelspitzen, Hauptaktionen), Grau-Tasten `#C8C8C2`, Anthrazit `#2B2B2B`.
- Typografie: technische Monospace (`--mono`), UPPERCASE, Letter-Spacing .04–.14em. Werte immer im schwarzen LCD-Chip (`.k-val`, `.oct-v`).
- Bauteile: `.key` (Hardware-Taste mit 3-px-Unterkante), `.pad`/`.kpad`, `.tg` (Toggle mit LED), `.seg`/`.pseg` (Segment-Schalter), `.knob` (SVG, Hauptregler orange), `.display`/`.mic-disp` (schwarzes Display mit 6-px-Rahmen).
- Weniger, aber besser: keine Schatten-Orgien, keine Verläufe, keine Icons ohne Funktion. Texte deutsch, kurz, technisch.

## Touch-Scrolling-Regeln (Android-Tablets!)

- `touch-action: pan-y` (bzw. `pan-y pinch-zoom`) auf `html`, `body`, `.app` und allen Canvases (`#wave`, `#micCanvas`) → die Seite scrollt immer.
- `touch-action: none` **ausschließlich** auf: Knob-Kreisen (`.knob svg`), aktiven Slice-/Trim-Markern (`.mk`), einzelnen Pads (`.kpad`) und dem Keyboard (`.kb`, `.pk`).
- SEQ-Raster: Steps, `M`- und `VOL`-Tasten sind normale Buttons mit `touch-action: manipulation` (Klick = Toggle) → vertikales Scrollen startet überall im Raster.
- Canvas-Interaktion nur per Tap-Erkennung (pointerdown/up mit < 12 px Bewegung), nie per Drag.
- Drags immer mit `setPointerCapture` + Aufräumen in `pointerup`, `pointercancel` **und** `lostpointercapture`; nie zwei aktive Knobs.
- Mausrad auf Knobs nur, wenn fokussiert. Kein `100vh`+`overflow:hidden`, `padding-bottom` am `body` → kein Scroll-Trap am unteren Rand.

## Starter-Kit & Sequencer

- **Starter-Kit** (`audio/starterKit.ts`): `01_BoomBap_Kick`, `02_Dusty_Snare`, `03_Closed_Hat`, `04_Open_Hat`, `05_Rhodes_Min9` (nutzt `SYNTH.rhodes` + `CHORDS.min9`), `06_Warm_Sub`. Deterministisches Rauschen (`mulberry32`), Mono, −1 dBFS, Stille hinten weg, 3-ms-End-Fade. `loadStarterKit()` (`ui/actions.ts`) fügt sie wie Uploads mit der aktiven Vorlage hinzu (Kanal-Modus → Mono). Die Reihenfolge entspricht den SEQ-Spuren 1–6 – nicht ändern, ohne die `GROOVES` anzupassen.
- **Timing-Regel:** Der Sequencer triggert nie direkt aus einem Timer. `Sequencer.tick()` läuft alle 25 ms und plant alle Steps im Vorausfenster (120 ms, bei verstecktem Tab 1,2 s) über `LIVE.playBuffer({ when })` auf `audioContext.currentTime`. BPM-Änderungen greifen ab dem nächsten Step.
- **Swing:** `swingOffset()` verschiebt jede gerade 16tel (Index 1, 3, …) um `(swing − 0.5) · 2 · 16tel` (50 % = gerade, 66,7 % = Triole, max. 70 %).
- Pro Spur monophon (vorheriger Hit wird per `releaseAt(t)` sample-genau ausgeblendet); Closed Hat würgt Open Hat ab, wenn beide Spuren Hats sind (`chokeTarget`).
- Der Sequencer hält den Live-Bus mit `LIVE.hold('seq')` am Leben und läuft tab-übergreifend weiter (FX im PREP-Tab live drehbar). Live-FX = `holder().settings` (Rack des ausgewählten Samples).
- **Bounce** (`bounceLoop`): exakt n Takte; Ausklang über das Loop-Ende wird auf den Anfang gefaltet → nahtlos. Das Ergebnis bekommt `Sample.loop = true`, `autoTrim`/`fades` aus; `renderSample` hält Loop-Samples beim Export exakt auf Loop-Länge (Ausklang des Racks wird ebenfalls gefaltet, kein Tail-Trim).
- Pattern, Takte und gewählter Groove werden in `localStorage` (`kolab.seq`) gespeichert.

## K.O. II über USB-C (SysEx)

Grundlage: inoffizielle, an echter Hardware (OS 2.5.1) verifizierte Spezifikation **kmorrill/ep-series-sysex** (MIT). Heruntergeladene Referenz-Repos sind nur Lesematerial – nie deren Code ausführen.

- **Nur die Sample-Bibliothek** (`/sounds`, Slots 1–999, fid = Slotnummer). Projekte (fid ≥ 2000) werden von KO-LAB nie gelesen oder geschrieben.
- **Ein Zugriff zur Zeit:** `Ko2Client.exclusive()` serialisiert alles. Das FILE-Subsystem ist single-threaded; parallele Sitzungen (auch das offizielle Sample-Tool in einem zweiten Tab!) bringen das Gerät in eine Fehlerschleife.
- **Statusbyte vor packed7** abtrennen; nie über die gemeldete Dateigröße hinaus lesen.
- **Debug-Frame** (Byte 5 = `0x33`) → `Ko2DebugFrameError`, Zustand `wedged`: keine weiteren Zugriffe, Nutzer muss das Gerät aus-/einschalten und neu verbinden. Kein automatischer Neuversuch.
- Löschen = `0x06 <fid u16>` (nicht `0x06 0x02`). **Upload wie das offizielle Sample-Tool** (Mitschnitt, ab v2.11 Standard): PUT-Öffnen
  `02 00 05 <fid> 03E8 <size u32> <Name>\0{"channels":N,"samplerate":R}` (JSON ohne NUL, Dateiname = Sample-Name ≤ 20 ASCII) → Seiten →
  leere EOF-Seite → INIT → META nur `{name}`. `channels/samplerate/format` sind laut Spezifikation nach dem Anlegen **read-only** –
  nie nachträglich per META setzen. Alter Weg (`NNN.pcm`, alles per META) nur noch als ⚙ ERWEITERT → UPLOAD-MODUS ALT (`kolab.ko2upmode`).
- **Upload strikt bestätigt** (`uploadSound`): INIT → PUT (Antwort-fid muss = Slot) → Seiten → EOF → INIT → META-Name (Wiederholung, solange der Slot noch nicht committet ist) → LIST-Eintrag mit exakter Größe + Name, Kanäle und Rate per getMeta. 120 ms Pause zwischen zwei Samples. Fehler stoppt den Lauf, danach immer LIST neu lesen; Protokoll `KO2.uploadLog` im Diagnose-JSON. ⚙ VERWAISTE DATEIEN SUCHEN (nur Node 1000). Simulator streng (Überlappung, PUT ohne INIT → Waise, Kanäle/Rate nur beim PUT setzbar: `metaRO` ignore/reject/off); Tests `npm run test:upload`, `npm run test:multi` (10 gemischte Samples, 32 kHz, Gegenprobe ALT). PCM wird gegen Metadaten geprüft (Kanäle, Rate, Frames × Kanäle × 2); abgelehntes Anlegen bzw. (ALT) abgelehnte META → Code + Grund, Slot nie halb stehen lassen, Code + Grund in Status/Protokoll; STEREO ALS MONO (`kolab.ko2mono`); Test `npm run test:stereo`.
- Upload rendert über `renderSample` (exakt wie der WAV-Export), immer mit 46 875 Hz; PCM 16 Bit Little-Endian interleaved (`toPcm16`, TPDF-Dither).
- SysEx-Rechte nur über den Knopf im K.O.-II-Tab anfordern (`MIDI.connect(true)`); Pads/Launchpad laufen ohne SysEx.
- Pad-Noten des K.O. II werden in KO-LAB ignoriert (sonst Doppel-Trigger).
- **Verbinden** (`KO2.attachPort` → `open()`): Ports explizit öffnen → GREET (`0x01`) → FILE INIT → LIST. Jede Ursache hat einen eigenen Zustand + Meldung (`KO2_STATE_MSG`): `noport`, `nooutput`, `busy` (Port belegt, `InvalidAccessError`), `nosysex`, `connecting`, `noanswer`, `ready`, `busy-op` (Vorgang läuft), `search` (Kabel ab), `wedged`. Keine Timeout-Rätselei in der UI: `DEVICEUI.connect()` wartet auf `KO2.pending`.
- **Port-Zuordnung:** Windows benennt Ein-/Ausgang verschieden (`EP-133 MIDI IN` / `EP-133 MIDI OUT`, WinMM `MIDIIN2 (EP-133)`). `findOutput()`: exakt → `normPortName` → einziger EP-133-Ausgang.
- **GREET** ist in der Spezifikation nicht beschrieben → Antwort tolerant lesen; ohne Antwort trotzdem FILE versuchen, erst wenn auch das scheitert `noanswer`. Seriennummer nur intern (Diagnose kürzt auf die letzten 4 Zeichen, GREET-Antwort im Frame-Log ausgeblendet).
- **Hot-Plug:** Kabel ab → `search`, Kabel dran → automatisch neu verbinden (700 ms Hochfahren, bis zu 4 Versuche). `statechange` kommt unter Windows nicht zuverlässig → zusätzlich Port-Wächter (`MidiManager.portSig`, alle 1,5 s, ohne Gerätezugriff). Nach `wedged` nur über den Knopf VERBINDEN (`wedgedLock`). Auto-Connect beim Start nur, wenn schon einmal verbunden (`kolab.ko2auto`) **und** das SysEx-Recht bereits erteilt ist (keine Abfrage ohne Knopfdruck).
- **„Port belegt“ gibt es so nicht:** Chrome teilt MIDI-Ports zwischen Tabs, Windows MIDI Services erlaubt mehrere Programme pro Port → `open()` schlägt praktisch nie fehl. Erkennung stattdessen: Web Lock `kolab-ko2` (zweiter KO-LAB-Tab → `busy`/`tab`) und fremde SysEx-Antworten (IDs, die wir nicht gesendet haben → `busy`/`foreign` beim Verbinden nach 400 ms Lauschfenster, Warnung + Sperre im Betrieb). Request-IDs starten zufällig. Ein **untätiges** Sample-Tool ist nicht erkennbar.
- **Diagnose:** K.O.-II-Tab → PORTS · DIAGNOSE (alle Ports mit Treiber/Gegenstück) und DIAGNOSE KOPIEREN (JSON inkl. der letzten 20 SysEx-Frames aus dem Ringpuffer in `Ko2Client`).
- **Simulator:** `npm run dev` → `http://localhost:5173/?ko2sim` (optional `&inName=…&outName=…&mf=…&busy=1&noGreet=1&noFile=1`), zur Laufzeit `__SIM.unplug()/plug()`, `__SIM.busy`, `__SIM.wedgeOnDelete`. Nur DEV (`import.meta.env.DEV`), nie im Build; `MIDI.connect()` wartet auf den Simulator (`MIDI.before`), damit im Sim-Test nie echtes WebMIDI angefasst wird. Vor jedem Live-Test am Gerät damit testen.

## Startseite K.O. II (Runde 7)

- Tab `ko2` steht links und ist die Startansicht (`STATE.tab`, `<body class="tab-ko2">`); der letzte Tab wird nicht gemerkt.
  Im Tab sind Top-Display, Transport und Werkstatt ausgeblendet → Statusmeldungen gehen zusätzlich nach `#homeStatus`.
- `HOME` (`ui/home/`) nutzt `DEVICEUI` (Bibliothek `#koSrc`, Geräteliste `#koSlots`) mit – keine zweite Liste.
- Pads: Quelle KO-LAB = gerenderter Klang (`renderSample`) direkt auf `ENGINE.out` (Rack ist drin, kein Live-Bus);
  Quelle GERÄT = `KO2.audition`, gesperrt bei `busy-op`. `FACE_GROUPS` (A–D → Slot-Bereiche) ist der Haken für Runde 10 (D folgt bis dahin dem Bank-Reiter).
- Drag & Drop: `application/x-kolab-samples` (IDs) auf Pad = Upload in genau diesen Slot (Rückfrage, wenn belegt),
  mehrere = ab Slot, belegte überspringen; `application/x-kolab-slots` auf die Bibliothek = `KO2.pull`. Touch-Ersatz:
  markieren → Pad antippen → Rückfrage. Dateien auf ein Pad = importieren + hochladen.
- Wellenform: `MiniWave` (Peaks je Spalte, DPR, zeichnet nur bei Änderung). Geräteslots nur auf Knopfdruck lesen
  (`KO2.readWave`, Cache `KO2.waves` je Slot + Dateigröße, verworfen bei Upload/Löschen).
- Echte Pad-Noten vom K.O. II lösen nie aus: `ko2Driver.onMessage` → `KO2.notePressed` → nur Aufleuchten + Display.

## Startseite im Stil des Sample-Tools + SOUND EDIT (Runde 8)

- Wiedererkennen über Aufbau, nicht Grafik: Web-K.O.-II links (Display mit Wellenform, Infozeile, Aktionen, SOUND EDIT,
  Gruppen A–D, Pads), SAMPLE LIBRARY rechts (`#libView` K.O. II | KO-LAB, Bank-Reiter `#koFilter` rechts). Kein Logo,
  kein Name „Sample Tool“. Unter 1024 px gestapelt.
- Bank-Reiter filtern die Geräteliste **und** legen Gruppe D auf die Bank (`HOME.setBankD`, `kolab.home.bankD`).
  `KO2_BANKS`-Namen: KICK, SNARE, CYMB, PERC, BASS, MELOD, LOOP, USER 1, USER 2, SFX.
- **`Sample.pad`** (`PadParams`, `padOf()`): `mode` oneshot/key/legato, `vol`, `pitch`, `attack`, `release`, `pan` –
  nur Wiedergabe-Parameter der Pads (Stimme: Rate, Gain-Hüllkurve, `StereoPanner`), nie ins Sample gerechnet.
  **IN/OUT** = `manualTrim` (+ `autoTrim = false`) → geht über `renderSample` in Export und Upload.
- SOUND EDIT wirkt nur auf KO-LAB-Samples; für Geräteslots ausgegraut (Pad-Parameter liegen am Gerät im Projekt → spätere Runde).
- KEY/LEGATO brauchen das Loslassen: Pads `pointerup`/`pointercancel`/`lostpointercapture`, Tastatur `HOME.keyUp`.
- Schalter `TON: LAUTSPRECHER | K.O. II` (`#homeSpk`) = `OUTPUT.choose('')` bzw. `DEVICEUI.toggleAudioOut()` (USB-Audio).

## UX-System (Runde 9, v2.8)

- **Zwei Orte, zwei Wörter:** KO-LAB | K.O. II überall (Ausnahme Tonausgabe: LAUTSPRECHER | K.O. II). Nie GERÄT, COMPUTER, KL im UI.
- **Genau eine `.primary`** (orange) sichtbar je Zustand: Display-CTA `#k2Primary` (VERBINDEN / SAMPLES AUF K.O. II LADEN /
  „n AUF K.O. II LADEN“ im gestapelten Layout), sonst `#koUpload` in der Aktionsleiste `#selBar`. Aktive Segmente = Anthrazit.
- **Text:** GROSSBUCHSTABEN nur für Labels/Tasten; Erklärtexte `.txt` normal geschrieben, eine Zeile. Tasten/Tabs/Segmente `nowrap`.
- **Bausteine:** `tokens.css` (`--s*`, `--r*`, `--fs-*` per `clamp`+`cqi`, `--hit` 40 px / 44 px bei `pointer:coarse`, `--nav-h`),
  `components.css`/`components.ts` (`button`, `setKind`, `seg`, `chip`, `hint`, `emptyState`, `sheet`). `[hidden]` gilt immer (`!important`).
- **Kopf** (`ui/shell.ts`, `SHELL`): Logo · Tabs K.O. II / BEARBEITEN (= prep + chop, Unterschalter `#editSub`) / SPIELEN / AUFNEHMEN
  (interne IDs ko2/prep/chop/play/mic bleiben) · Sample-Chip `#curChip` · Statuspille `#statusPill` (nicht verbunden → verbinden,
  sonst System-Panel) · `?` (`#helpBody`) · `⚙` (`#sysBody`: Port, Verbinden, Upload-Rate, Diagnose, Audio-Ausgabe, Version,
  Zurücksetzen). `sheet()` hängt die vorhandenen Elemente um → IDs/Listener bleiben. Unter 760 px Tab-Leiste unten (fixed).
- **Container:** `#viewKo2` (home), `.k2`, `.lib` – `.app` ist **kein** Container (sonst hängen `position:fixed`-Kinder daran).
  Container-Queries stylen nie den Container selbst. Zweispaltig ab 900 px Container-Breite; Pad-Höhe dann per `FACE.fitPads()`.
- **Startseite** `ui/home/*` (je < 300 Zeilen); SOUND EDIT einklappbar (`kolab.home.edit`, Standard offen ab 1100 × 860).
  Onboarding: 3 Karten (`kolab.onboarded`), Kacheln (`kolab.tiles = '0'` = ausgeblendet), Tour erneut über `?`.
- **Prüfung:** `npm run shots -- <label>` gegen den Simulator (8 Größen × 3 Zustände: kein Querscroll, einzeilige Labels,
  genau eine Primary im Bild, Falz ab 1280 × 720, 44 px bei Touch). Vor jedem UI-Commit grün halten.

## Bibliothek, Ordner, Slot-Plan & Persistenz (Runde 10, v2.9)

- **Persistenz** (`state/persist.ts`, IndexedDB `ko-lab` **v2**): Stores `kv`, `samples` (nur Metadaten/Settings/Pad/Trim),
  `sources` (Audio einmalig: Originaldatei als Blob, Aufnahmen als Float32-PCM, Starter-Kit nur als Schlüssel → neu erzeugt),
  `folders`, `slotPlan`, `renders` (LRU 300 MB), `device`. Laden vor dem ersten Rendern der Liste, Speichern entprellt 500 ms
  über `bus.dirty` (`PERSIST.schedule()`), `pagehide` sichert. Starter-Kit nur beim allerersten Start (`kv`/`seeded`).
  `ui/folder.ts` nutzt `DB` (ein eigener v1-Opener würde an der v2-DB scheitern). Neue Stores → Version erhöhen (Runde 12: v3).
- **Ordner** (`LIBRARY`): Ordner enthält Verweise (`sampleId` + feste `slot` oder AUTO). AUTO = nach Kategorie (nächster freier
  Slot im Bereich, sonst Rückfall USER 1) oder fortlaufend ab Startslot. Feste Slots werden zuerst reserviert; Konflikte
  `dup`/`range`/`full` → rot, Laden gesperrt.
- **Ordner laden** (`SYNC`, Doppelklick/▶ LADEN): Plan gegen `DEVMAP` (je Gerät: Seriennummer, sonst `default`; „unser“ nur
  bei gleicher Dateigröße) → UNVERÄNDERT / ERSETZT / NEU / FREMD. Fremde Slots werden **vorher** per `fetchSlot` in den Ordner
  „GESICHERT VOM K.O. II · <Datum>“ zurückgeholt (scheitert das, bricht der Lauf ab). Optional Rest des vorherigen Ordners
  löschen (nur Slots, die KO-LAB selbst geschrieben hat). Alles in **einem** `KO2.run`, ABBRUCH nur zwischen zwei Samples.
- **Render-Cache** (`ko2Render.ts`): Schlüssel = SHA-256 der Quelle + `hashOf(settings)` + Rate; Upload weiterhin exakt
  über `renderSample` (Shared-DSP-Regel). Übertragungsrate für die Zeitschätzung in `kolab.ko2bps` (`kolab.ko2rate` ist die Upload-Samplerate).
- **Slot-Plan** (`PLAN`, ⚙ → SLOT-PLAN): eigene Kategorien mit Bereichen 1–999, Überlappung/Lücken live geprüft, Übernehmen
  verschiebt nie etwas am Gerät (verschobene belegte Slots werden nur angezeigt). Wirkt auf Bank-Reiter, Filter, Gruppen A–D,
  KATEGORIE ▾, AUTO und Ziel-Bank. `KO2_BANKS` = Werksplan (`FACTORY_PLAN`).
- **KO-LAB-Aktionen** in `#selBar`: IN ORDNER ▾, UMBENENNEN (1 = inline, n = Muster `Name_##`), KATEGORIE ▾, BEARBEITEN,
  DUPLIZIEREN, EXPORTIEREN, ENTFERNEN (Rückfrage + 8 s RÜCKGÄNGIG, Papierkorb `TRASH`); im Ordner AUS ORDNER NEHMEN.
  Schmal: weniger Tasten, Rest unter MEHR ▾ (LADEN, UMBENENNEN, EXPORTIEREN, ENTFERNEN, AUFHEBEN immer sichtbar; alle Aktionen und der Display-Löschknopf wirken auf alle Markierten). Tasten: Entf, F2, Strg+A, Esc, Shift-Bereich; Rechtsklick = Menü.
- Am K.O. II ändert Entfernen/Umbenennen in KO-LAB nichts. Projekte bleiben unberührt (Hinweis einmalig beim ersten Laden).

## Kategorien in der KO-LAB-Bibliothek (Runde 11, v2.10)

- **Zwei Achsen:** Kategorie (Reiter `#koFilter`, genau eine je Sample, = Slot-Plan-Kategorien + `UNSORTIERT`) und Ordner (Leiste oben).
  Eine Reiter-Leiste für beide Ansichten; Auswahl = `LIBRARY.cat` (`kolab.lib.cat`), `DEVICEUI.filter` ist daraus abgeleitet → KICK bleibt KICK.
  `LIBRARY.visibleSamples()` filtert nach Ordner, Reiter, Suche (`#labSearch`, `/`) und sortiert (`#labSort`, nur ohne Ordner).
- **Import** (`importFiles`/`importDrop`): geöffneter Reiter → Ordnername (Verzeichnis-Drop rekursiv, `+ PC-ORDNER` = `#dirIn`)
  → Dateiname (ganze Wörter, `state/categorize.ts`) → > 2,5 s = LOOP → UNSORTIERT. Gleichstand = UNSORTIERT. Altbestand einmalig (`kolab.cat.v1`).
- **Umsortieren:** Samples auf einen Reiter ziehen, `KATEGORIE ▾`, `Alt+1 … Alt+0` → `LABACT.applyCat` (nur KO-LAB, Markierung leeren, Ziel-Reiter öffnen). ZIEL-Raster eingeklappt (`ZIEL ÄNDERN`).
- **Laden:** ZIEL `NACH KATEGORIE` (`DEVICEUI.auto`, Standard) → `KO2.planByCat` (freie Slots je Kategorie, ohne → USER 1);
  Kategorie voll → Rückfrage „IN USER 1 LADEN“. Bank-Taste oder AB SLOT schaltet auf fortlaufend um. Punkt in der Zeile = liegt auf dem K.O. II.

## Audio-Ausgabe (Runde 6)

- `audio/output.ts` (`OUTPUT`): Ausgabegerät des **einen** Live-`AudioContext` per `setSinkId` (nur Chrome/Edge ≥ 110,
  sonst Auswahl ausgeblendet). Offline-Renders bleiben unberührt. Umschalten mit 20-ms-Fade auf `ENGINE.out`.
- Wahl in `kolab.audio` (`deviceId` + `label`), angewandt über `ENGINE.onInit`; `devicechange` → Rückfall auf
  Standard bzw. automatische Rückkehr. Gerätenamen erst nach Mikrofon-Freigabe (`OUTPUT.unlockNames()`).
- K.O. II als USB-Audio (ab OS 2.5): `isKo2Audio(label)`; Schalter im K.O.-II-Tab, Schnellwahl im MIC-Tab.

## MIC-Studio

- Kein Lautsprecher-Monitoring: Mikrofon → Gain → Analyser/Capture → **stummer Sink** (Gain 0). Count-In-Klicks gehen auf die Lautsprecher, die Aufnahme wird sample-genau ab der „Eins“ geschnitten (`Capture.firstFrame`).
- `getUserMedia` ohne Echo-Cancellation/Noise-Suppression/AGC, ohne `sampleRate`-Constraint. Nie auf `ctx.resume()` warten
  (ohne Geste hängt es) → `MIC_INPUT.suspended` zeigt `TIPPEN ZUM AKTIVIEREN`. Veraltete ID (`OverconstrainedError`) →
  per Label (`kolab.mic.deviceLabel`), sonst Standard + Hinweis. Fehlermeldungen unterscheiden Windows-Datenschutz und
  Chrome-Sperre (`MIC_MSG`). Diagnose: MIC-Tab → MIKROFON · DIAGNOSE. Mikrofon wird beim Verlassen des Tabs freigegeben und beim Zurückkehren wieder geöffnet.
- Hum-Analyse: Dezimation auf ~16 kHz, YIN im 10-ms-Raster, adaptives Gate (max. −12 dB unter Spitze), Oktavfehler-Korrektur, Median-Glättung (5 Frames), Segmentierung mit Hysterese + Onset-Erkennung, Noten < 80 ms verworfen.

## Aufräum-Runde 12a (v2.11)

- **Upload wie das Sample-Tool** (Details im SysEx-Abschnitt). Upload-Modus ALT nur zur Diagnose.
- **Fortschritt** immer über `KO2.setProgress(label, frac)`: Balken sofort (`KO2.onProgress`), `bus.dirty` höchstens alle 250 ms –
  nie `bus.dirty = true` pro SysEx-Seite (baut sonst die ganze UI 60×/s neu, mitten im Upload).
- **Hintergrund-Zugriffe** (`KO2.autoNames`: Namen für Slots, die nur „NNN.pcm“ heißen): kleine Pakete, `KO2.bg`; `KO2.run` wartet
  darauf (`bgYield`) statt mit „NOCH BESCHÄFTIGT“ abzubrechen. Fehler bleiben still, Debug-Frame → `fail` wie immer.
- **UI.refresh**: `estimateExport` ist während eines Durchlaufs je Sample gemerkt (JSON-Hash nur einmal), `#list` nur bei Änderung.
  Listen der Startseite haben eigene Signaturen (`sigDev`, `LAB.sig`, `sigFilter`). Pegel (`WAVE.drawMeter`) ruht bei Stille.
- **Persistenz**: `PERSIST.schedule` entprellt 500 ms, speichert aber spätestens 2 s nach der ersten ungesicherten Änderung.
- **Tabs SPIELEN/AUFNEHMEN**: ohne Presets/Transport, Display kompakt, links nur SAMPLES (`#pWork`/`#pExport` nur in BEARBEITEN).
- **Eine orange Hauptaktion** je Ansicht: `.key.primary`; Zustände (z. B. VERBUNDEN) nie orange, nur die LED.
- **⚙-Panel**: Abschnitte `<details class="sys-sec">` K.O. II (offen) · SLOT-PLAN · AUDIO · APP; Experten-Kram unter `#koAdv` ERWEITERT.
- **Begriffe**: „GERÄT“ nur für Audio-/MIDI-Geräte allgemein (`MIDI-GERÄT`, Ausgabegerät); sonst `K.O. II`. Festplatte = `PC-ORDNER`.

## Roadmap

> **Vor jeder Coding-Runde `docs/RUNDEN.md` (detaillierter Rundenplan, Reihenfolge verbindlich) und `docs/BACKLOG.md` lesen.** Dort steht das priorisierte Nutzerfeedback (Praxistest 05.12.2026):
> P1 Mehrfachauswahl & Massen-Aktionen in der Sample-Liste · P2 eigene Kategorien & Slot-Bereiche · P3 dauerhaftes Sound-Design
> (ENV, Pan, „Als neues Sample speichern“ + Persistenz) · P4 128 MB & OS-2.5-Sampleraten (26,25 / 32 kHz) · P5 Recherche K.O. II als USB-Audio-Ausgang.
> Backlog-Punkte haben Vorrang vor den Punkten unten, außer der Nutzer sagt etwas anderes.

1. ~~K.O.-II-Anbindung über USB-C SysEx~~ **umgesetzt (Runde 4)**: Slots lesen, Upload, Löschen, Umbenennen, Vorhören, Zurückholen, echter Speicherstand. Offen: Live-Test am Gerät auswerten, Projekt-Backup (nur lesend), eigene Kategorien/Slot-Pläne (Backlog P2) auf den Upload-Plan aufsetzen.
2. MIDI-Learn: CC → Knob-Mapping (Event `cc` ist bereits im Manager vorhanden).
3. ~~Persistenz der Sample-Liste~~ **umgesetzt (Runde 10, IndexedDB)**. Offen: Projekt-Export (Bibliothek als Datei).
4. Hum → Quantisierung auf das SEQ-BPM-Raster inkl. Swing (`swingOffset` aus `audio/sequencer.ts` wiederverwenden).
5. SEQ: mehr als 6 Spuren/Pattern-Ketten, Step-Velocity per MIDI, Launchpad-LEDs als Step-Anzeige.

## Konventionen

- TypeScript `strict`; `npx tsc --noEmit` muss vor jedem Commit fehlerfrei sein.
- Keine neuen Runtime-Abhängigkeiten ohne Not (aktuell nur `jszip`). Alles muss offline funktionieren.
- `base: './'` in `vite.config.ts` nicht ändern; Pfade im Code immer relativ (`./sw.js`, `new URL(..., import.meta.url)`).
- Inoffizielles Community-Tool – keine Teenage-Engineering-Logos oder -Markennamen im UI außer der Gerätebezeichnung.
