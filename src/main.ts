/* =====================================================================
   KO-LAB · Boot
   ===================================================================== */
import './ui/tokens.css';
import './ui/styles.css';
import './ui/components.css';
import './ui/mic.css';
import './ui/home.css';
import { SHELL } from './ui/shell';
import { ENGINE } from './audio/engine';
import { bus } from './state/bus';
import { STATE } from './state/store';
import { UI } from './ui/app';
import { CHOP } from './ui/chop';
import { bindEvents, bindMidi } from './ui/events';
import { FOLDER } from './ui/folder';
import { MICLAZY } from './ui/micLoader';
import { PLAY } from './ui/play';
import { SEQUI } from './ui/seq';
import { DEVICEUI } from './ui/device';
import { HOME } from './ui/home';
import { WAVE } from './ui/wave';
import { fmtSec } from './ui/dom';
import { registerServiceWorker } from './pwa';
import { MIDI } from './midi/manager';
import { PERSIST } from './state/persist';
import { categorize } from './state/categorize';
import { PLAN } from './state/slotPlan';
import { PLANUI } from './ui/slotPlanUI';
import { selectSample } from './ui/actions';

// Dev-Hook: EP-133-Simulator (fake requestMIDIAccess) nur mit `npm run dev` und `?ko2sim`.
// import.meta.env.DEV ist im Production-Build `false` → der Import fällt komplett heraus.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('ko2sim')) {
  MIDI.before = import('../tools/ko2sim.js').then(() => console.info('[KO-LAB] EP-133-Simulator aktiv (window.__SIM)'));
}

function frame(): void {
  if (bus.dirty) { PERSIST.schedule(); UI.refresh(); }
  if (STATE.tab === 'chop' && CHOP.playing) bus.waveDirty = true;
  if (ENGINE.playing) {
    bus.waveDirty = true;
    const pc = document.getElementById('posChip');
    if (pc) pc.innerHTML = `POS <b>${fmtSec(ENGINE.position())}</b>`;
  }
  if (bus.waveDirty) { bus.waveDirty = false; WAVE.draw(); }
  if (STATE.tab !== 'ko2') WAVE.drawMeter();   // Display (mit Pegel) ist auf der Startseite ausgeblendet
  if (STATE.tab === 'mic') MICLAZY.ui?.frame();
  if (STATE.tab === 'ko2') HOME.frame();
  SEQUI.frame(); // Playhead-Queue auch in anderen Tabs abbauen (Sequencer läuft tab-übergreifend)
  requestAnimationFrame(frame);
}

SHELL.build();   // zuerst: verschiebt System-/Hilfe-Inhalte ins Panel (IDs bleiben gleich)
UI.build();
CHOP.buildUI();
PLAY.build();
SEQUI.build();
DEVICEUI.build();
HOME.build();
PLANUI.build();
bindEvents();
bindMidi();
WAVE.init();
void FOLDER.init();
UI.syncControls();
UI.onTransport();
requestAnimationFrame(frame);
registerServiceWorker();
// Bibliothek (Samples, Ordner, Slot-Plan) aus IndexedDB, dann nur beim allerersten Start das Starter-Kit
void PERSIST.load().then(r => {
  if (STATE.selectedId == null && STATE.samples.length) selectSample(STATE.samples[0].id);
  PLANUI.reset();
  // Runde 11: Samples ohne Kategorie (aus v2.9 und älter) einmal nach Name/Länge einsortieren
  try {
    if (!localStorage.getItem('kolab.cat.v1')) {
      for (const s of STATE.samples) if (!PLAN.byId(s.category)) s.category = categorize(s.name, s.buffer.duration)?.id;
      localStorage.setItem('kolab.cat.v1', '1'); bus.dirty = true;
    }
  } catch { /* ok */ }
  if (r.first || PERSIST.failed) HOME.autoKit();   // ohne Gerät sofort spielbar: Pads der Startseite spielen das Starter-Kit
});
