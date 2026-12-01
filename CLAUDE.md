# KO-LAB – Projektleitfaden

Sample-Werkstatt, FX-Rack, Chopper, Pads/Keys und Mikrofon-Studio für den **Teenage Engineering EP-133 K.O. II**.
Vite + TypeScript, installierbare PWA (Android-Tablets), läuft komplett lokal im Browser – auch offline.
Live: https://bluwee.github.io/ko-lab/ · Referenz der alten Single-File-Version: `archive/legacy_r2.html` (nicht im Build).

## Befehle

```bash
npm install          # Abhängigkeiten
npm run dev          # Dev-Server (http://localhost:5173)
npx tsc --noEmit     # Typecheck (muss fehlerfrei sein)
npm run build        # Production-Build → dist/ (inkl. sw.js)
npm run preview -- --base /ko-lab/   # Build unter dem GitHub-Pages-Subpfad testen
npm run icons        # App-Icons (SVG + PNG) nach public/ neu erzeugen
```

Deployment: jeder Push auf `main` → `.github/workflows/deploy.yml` (Node 20, `npm ci`, Typecheck, Build, GitHub Pages).
Einmalig im Repo: *Settings → Pages → Source: GitHub Actions*.

## Architektur (`src/`)

| Ordner | Inhalt |
|---|---|
| `state/` | `settings.ts` (Datenmodell Werkstatt + FX, `INIT_SETTINGS`), `store.ts` (`STATE`, Samples, `current()`/`holder()`), `music.ts` (Skalen, Akkorde, Scale-Snap), `bus.ts` (entkoppelt Audio/MIC/MIDI von der UI: `dirty`, `status()`, `onTransport()`) |
| `audio/` | `graph.ts` **Shared DSP Graph**, `engine.ts` (Vorschau, A/B, Loop, Meter), `live.ts` (Live-FX-Bus für Pads/Keys/Slices/Melodien), `render.ts` (Offline-Export + Hintergrund-Analyse), `prepare.ts` (Auto-Trim, Zero-Crossing, Region-Puffer, `trimRecording`), `synths.ts` (Rhodes, Sub Bass, Dusty Pad), `wav.ts` (16-Bit-PCM + TPDF-Dither), `capture.ts` (Recorder-Abgriff), `procedural.ts` (Hall-IR, Crackle-Puffer, 2×-Dezimation), `demo.ts` |
| `audio/worklets/` | `crusher.worklet.ts` (Bits + Sample-Rate-Reduktion), `tape.worklet.ts` (ADAA-Sättigung + Vinyl-Crackle), `recorder.worklet.ts`, `loader.ts` (lädt in jeden Live-/Offline-Kontext, Fallback) |
| `presets/` | 9 klassische + 3 Hip-Hop/Soul-Presets (`J Dilla Swing Warmth`, `Lo-Fi Tape Loop`, `Crisp Vinyl Snare`) |
| `midi/` | `manager.ts` (WebMIDI, Hot-Plug), `drivers.ts` (Launchpad, generisch), `types.ts` (Treiber-Schnittstelle inkl. SysEx-Hooks) |
| `mic/` | `input.ts` (Geräteauswahl, Gain, kein Monitoring), `yin.ts` (Pitch 70–1100 Hz), `keyfinder.ts` (Krumhansl-Schmuckler), `hum.ts` (Offline-Melodie-Extraktion), `melody.ts` (Live-Player + Offline-Render), `smf.ts` (SMF Type 0) |
| `ui/` | `app.ts` (Build/Refresh/Status), `actions.ts`, `events.ts`, `knob.ts`, `rack.ts`, `wave.ts` (Waveform + Marker + Meter), `chop.ts`, `play.ts` (Pads/Keys/REC), `mic.ts` (MIC-Tab), `folder.ts`, `styles.css`, `mic.css` |

Boot in `src/main.ts`; ein einziger `requestAnimationFrame`-Loop rendert UI (nur wenn `bus.dirty`), Waveform, Meter und den MIC-Tab.

## Shared-DSP-Regel (wichtigste Regel)

**Vorschau, Live-Spiel und Export müssen identisch klingen.** Deshalb:

- Jeder Effekt existiert genau einmal in `buildProcessingGraph()` (`audio/graph.ts`). Es gibt keine zweite DSP-Implementierung für Export oder Live-Bus.
- Der Graph wird mit `AudioContext` (Vorschau/Live-Bus) **und** `OfflineAudioContext` (Export, Analyse, Melodie-Render) gebaut. Kontextunabhängige Puffer (`new AudioBuffer`) statt `ctx.createBuffer`.
- Neue Effekte: Parameter in `state/settings.ts` → Knob in `ui/rack.ts` → Knoten + `setters[...]` in `graph.ts`. Gibt ein Setter `false` zurück, baut die Engine den Graph neu.
- Worklets werden **pro Kontext** über `loadWorklets(ctx)` geladen (auch Offline!). Fallback-Pfad (`?worklets=off` zum Testen): WaveShaper-Bits, Rate-Crunch als Sample & Hold im Quellpuffer (`crunchRateFor`), Crackle-Puffer. Cache-Keys (`prepKey`, `settingsHash`) enthalten den Worklet-Status.
- Worklet-Knoten bekommen beim `dispose()` eine `'dispose'`-Nachricht → `process()` gibt `false` zurück (sonst laufen sie ewig weiter).
- Aufnahmen, die das FX-Rack bereits enthalten (Resampling, Hum-Render), bekommen neutrale `INIT_SETTINGS` (nur Samplerate/Speed-Hack übernehmen) → kein doppeltes Processing.

## Design-System (K.O.-II / Dieter Rams)

- Farben: Gehäuse `#E8E8E3`, Seite `#D9D9D3`, Hybrid-Display `#111111`, Signal-Orange `#FF4D00` (nur für aktive Zustände, Pegelspitzen, Hauptaktionen), Grau-Tasten `#C8C8C2`, Anthrazit `#2B2B2B`.
- Typografie: technische Monospace (`--mono`), UPPERCASE, Letter-Spacing .04–.14em. Werte immer im schwarzen LCD-Chip (`.k-val`, `.oct-v`).
- Bauteile: `.key` (Hardware-Taste mit 3-px-Unterkante), `.pad`/`.kpad`, `.tg` (Toggle mit LED), `.seg`/`.pseg` (Segment-Schalter), `.knob` (SVG, Hauptregler orange), `.display`/`.mic-disp` (schwarzes Display mit 6-px-Rahmen).
- Weniger, aber besser: keine Schatten-Orgien, keine Verläufe, keine Icons ohne Funktion. Texte deutsch, kurz, technisch.

## Touch-Scrolling-Regeln (Android-Tablets!)

- `touch-action: pan-y` (bzw. `pan-y pinch-zoom`) auf `html`, `body`, `.app` und allen Canvases (`#wave`, `#micCanvas`) → die Seite scrollt immer.
- `touch-action: none` **ausschließlich** auf: Knob-Kreisen (`.knob svg`), aktiven Slice-/Trim-Markern (`.mk`), einzelnen Pads (`.kpad`) und dem Keyboard (`.kb`, `.pk`).
- Canvas-Interaktion nur per Tap-Erkennung (pointerdown/up mit < 12 px Bewegung), nie per Drag.
- Drags immer mit `setPointerCapture` + Aufräumen in `pointerup`, `pointercancel` **und** `lostpointercapture`; nie zwei aktive Knobs.
- Mausrad auf Knobs nur, wenn fokussiert. Kein `100vh`+`overflow:hidden`, `padding-bottom` am `body` → kein Scroll-Trap am unteren Rand.

## MIC-Studio

- Kein Lautsprecher-Monitoring: Mikrofon → Gain → Analyser/Capture → **stummer Sink** (Gain 0). Count-In-Klicks gehen auf die Lautsprecher, die Aufnahme wird sample-genau ab der „Eins“ geschnitten (`Capture.firstFrame`).
- `getUserMedia` ohne Echo-Cancellation/Noise-Suppression/AGC. Mikrofon wird beim Verlassen des Tabs freigegeben und beim Zurückkehren wieder geöffnet.
- Hum-Analyse: Dezimation auf ~16 kHz, YIN im 10-ms-Raster, adaptives Gate (max. −12 dB unter Spitze), Oktavfehler-Korrektur, Median-Glättung (5 Frames), Segmentierung mit Hysterese + Onset-Erkennung, Noten < 80 ms verworfen.

## Roadmap

1. **Nächster Meilenstein: echte K.O.-II-Anbindung über USB-C SysEx** – neuer Treiber `src/midi/ko2Sysex.ts` (implementiert `MidiDriver` mit `needsSysex: true`, `match()` auf den EP-133-Port, `onSysex()`/Handshake), in `DRIVERS` (`midi/drivers.ts`) **vor** `genericDriver` eintragen. Ziel: Samples direkt in Slots übertragen, Speicherstand vom Gerät lesen (64-MB-Balken mit echten Daten), Projekt-Backup.
2. MIDI-Learn: CC → Knob-Mapping (Event `cc` ist bereits im Manager vorhanden).
3. Persistenz der Sample-Liste (IndexedDB/OPFS), Projekt-Export.
4. Hum → Quantisierung auf das BPM-Raster, Swing.

## Konventionen

- TypeScript `strict`; `npx tsc --noEmit` muss vor jedem Commit fehlerfrei sein.
- Keine neuen Runtime-Abhängigkeiten ohne Not (aktuell nur `jszip`). Alles muss offline funktionieren.
- `base: './'` in `vite.config.ts` nicht ändern; Pfade im Code immer relativ (`./sw.js`, `new URL(..., import.meta.url)`).
- Inoffizielles Community-Tool – keine Teenage-Engineering-Logos oder -Markennamen im UI außer der Gerätebezeichnung.
