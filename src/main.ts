/* =====================================================================
   KO-LAB · Boot
   ===================================================================== */
import './ui/styles.css';
import './ui/mic.css';
import { ENGINE } from './audio/engine';
import { bus } from './state/bus';
import { STATE } from './state/store';
import { UI } from './ui/app';
import { CHOP } from './ui/chop';
import { bindEvents, bindMidi } from './ui/events';
import { FOLDER } from './ui/folder';
import { MICUI } from './ui/mic';
import { PLAY } from './ui/play';
import { SEQUI } from './ui/seq';
import { DEVICEUI } from './ui/device';
import { WAVE } from './ui/wave';
import { fmtSec } from './ui/dom';
import { registerServiceWorker } from './pwa';
import { MIDI } from './midi/manager';

// Dev-Hook: EP-133-Simulator (fake requestMIDIAccess) nur mit `npm run dev` und `?ko2sim`.
// import.meta.env.DEV ist im Production-Build `false` → der Import fällt komplett heraus.
if (import.meta.env.DEV && new URLSearchParams(location.search).has('ko2sim')) {
  MIDI.before = import('../tools/ko2sim.js').then(() => console.info('[KO-LAB] EP-133-Simulator aktiv (window.__SIM)'));
}

function frame(): void {
  if (bus.dirty) UI.refresh();
  if (STATE.tab === 'chop' && CHOP.playing) bus.waveDirty = true;
  if (ENGINE.playing) {
    bus.waveDirty = true;
    const pc = document.getElementById('posChip');
    if (pc) pc.innerHTML = `POS <b>${fmtSec(ENGINE.position())}</b>`;
  }
  if (bus.waveDirty) { bus.waveDirty = false; WAVE.draw(); }
  WAVE.drawMeter();
  if (STATE.tab === 'mic') MICUI.frame();
  SEQUI.frame(); // Playhead-Queue auch in anderen Tabs abbauen (Sequencer läuft tab-übergreifend)
  requestAnimationFrame(frame);
}

UI.build();
CHOP.buildUI();
PLAY.build();
SEQUI.build();
MICUI.build();
DEVICEUI.build();
bindEvents();
bindMidi();
WAVE.init();
void FOLDER.init();
UI.syncControls();
UI.onTransport();
requestAnimationFrame(frame);
registerServiceWorker();
