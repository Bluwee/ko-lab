/* =====================================================================
   EVENTS – Klicks, Drag & Drop, Tastatur, MIDI-Routing
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { makeDemoBuffer } from '../audio/demo';
import { MIDI } from '../midi/manager';
import { status } from '../state/bus';
import { getPath } from '../state/settings';
import { STATE, addSample, current, holder, type Tab } from '../state/store';
import { HOME } from './home';
import { applyToAll, exportBatch, exportCurrent, importDrop, importFiles, loadStarterKit, onSettingChange, removeSample, selectPreset, selectSample } from './actions';
import { UI } from './app';
import { CHOP } from './chop';
import { $ } from './dom';
import { FOLDER } from './folder';
import { releaseActiveKnob } from './knob';
import { MICLAZY } from './micLoader';
import { KEY_CODES, PAD_CODES, PLAY } from './play';
import { SEQUI } from './seq';
import { DEVICEUI } from './device';
import { SHELL } from './shell';
import { clamp } from '../audio/util';
import { PERSIST } from '../state/persist';

function midiLabel(): void {
  const l = MIDI.label();
  $('#midiLbl').textContent = l.text;
  $('#btnMidi').classList.toggle('live', l.live);
}

export function bindMidi(): void {
  MIDI.onChange = midiLabel;
  MIDI.onEvent = e => {
    switch (e.type) {
      case 'pad': PLAY.hitPad(e.index, e.velocity); PLAY.flashPad(e.index); break;
      case 'noteon':
        // PADS & SEQ: Noten triggern die 12 Pads (Fingerdrumming zum laufenden Beat)
        if (PLAY.st.mode !== 'keys') { const i = ((e.note - 36) % 12 + 12) % 12; PLAY.hitPad(i, e.velocity); PLAY.flashPad(i); }
        else PLAY.noteOn('m' + e.note, e.note, 0.3 + 0.7 * e.velocity);
        break;
      case 'noteoff': if (PLAY.st.mode === 'keys') PLAY.noteOff('m' + e.note); break;
      case 'cc': break; // vorbereitet: CC → Knob-Mapping (MIDI-Learn)
    }
  };
}

async function connectMidi(): Promise<void> {
  const st = await MIDI.connect();
  if (st === 'na') status('WEBMIDI HIER NICHT VERFÜGBAR (BROWSER/IFRAME) · PADS & KEYS PER TOUCH/TASTATUR', 'err', 5000);
  else if (st === 'denied') status('MIDI NICHT ERLAUBT · ÜBER HTTPS/LOCALHOST ÖFFNEN UND FREIGEBEN', 'err', 6000);
  else status(MIDI.ports.length ? 'MIDI: ' + MIDI.ports.map(p => p.input.name).join(', ').toUpperCase() : 'MIDI BEREIT · KEIN MIDI-GERÄT GEFUNDEN', 'ok', 4000);
  midiLabel();
}

export function bindEvents(): void {
  $('#btnPlay').addEventListener('click', () => { if (!current()) { status('ERST EIN SAMPLE LADEN', 'err'); return; } ENGINE.toggle(); });
  $('#btnLoop').addEventListener('click', () => { ENGINE.setLoop(!STATE.loop); UI.onTransport(); });
  $('#btnAB').addEventListener('click', () => {
    ENGINE.setAB(STATE.ab === 'A' ? 'B' : 'A'); UI.onTransport();
    status(STATE.ab === 'A' ? 'A · ORIGINAL (UNBEARBEITET)' : 'B · BEARBEITET', 'ok', 1600);
  });
  const fileIn = $<HTMLInputElement>('#fileIn');
  $('#btnImport').addEventListener('click', () => fileIn.click());
  $('#dropzone').addEventListener('click', e => { if (!(e.target as Element).closest('#btnKitEmpty')) fileIn.click(); });
  // 1-Klick-Starter-Kit (leere Liste, Display und kompakt im Listenkopf)
  ['#btnKitEmpty', '#btnKitDisp', '#btnKit'].forEach(id => $(id).addEventListener('click', e => { e.stopPropagation(); void loadStarterKit(); }));
  $('#btnPickDisp').addEventListener('click', e => { e.stopPropagation(); fileIn.click(); });
  fileIn.addEventListener('change', () => { if (fileIn.files) void importFiles(fileIn.files); fileIn.value = ''; });
  const dirIn = $<HTMLInputElement>('#dirIn');   // PC-Ordner samt Unterordnern (Kategorie aus dem Ordnernamen)
  dirIn.addEventListener('change', () => { if (dirIn.files) void importFiles(dirIn.files); dirIn.value = ''; });
  $('#btnDemo').addEventListener('click', () => {
    const ctx = ENGINE.init();
    const smp = addSample('DEMO_BOOMBAP_90BPM', makeDemoBuffer(ctx.sampleRate), holder());
    selectSample(smp.id); UI.syncControls();
    status('DEMO-LOOP ERZEUGT · PRESETS AUSPROBIEREN', 'ok');
  });
  $('#btnExport').addEventListener('click', () => { void exportCurrent(); });
  $('#btnZip').addEventListener('click', () => { void exportBatch(); });
  $('#btnApplyAll').addEventListener('click', applyToAll);

  $('#presets').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('.pad'); if (b) selectPreset(+b.dataset.preset!); });
  $('#list').addEventListener('click', e => {
    const del = (e.target as Element).closest<HTMLElement>('[data-del]');
    if (del) { e.stopPropagation(); removeSample(+del.dataset.del!); return; }
    const row = (e.target as Element).closest<HTMLElement>('.row'); if (row) selectSample(+row.dataset.id!);
  });
  // Toggles, Bypass & Segment-Schalter (Werkstatt + Rack)
  document.addEventListener('click', e => {
    const t = e.target as Element;
    const segBtn = t.closest<HTMLElement>('.seg button');
    if (segBtn) {
      const seg = segBtn.parentElement as HTMLElement;
      const v = seg.dataset.num ? +segBtn.dataset.value! : segBtn.dataset.value;
      onSettingChange(seg.dataset.path!, v); return;
    }
    const tg = t.closest<HTMLElement>('.tg[data-path], .byp[data-path]');
    if (tg) { const p = tg.dataset.path!; onSettingChange(p, !getPath(holder().settings, p)); }
  });
  // Drag & Drop
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  const drop = $('#drop');
  window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; drop.classList.add('show'); });
  window.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) drop.classList.remove('show'); });
  window.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; drop.classList.remove('show'); void importDrop(e.dataTransfer!); });
  // Tabs, MIDI, Ordner-Export
  $('#tabs').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('.tab'); if (b) SHELL.pick(b.dataset.tab as Tab); });
  $('#btnMidi').addEventListener('click', () => { void connectMidi(); });
  $('#btnLinkFolder').addEventListener('click', () => { void FOLDER.link(); });
  $('#btnSaveCur').addEventListener('click', () => { void FOLDER.saveCurrent(); });
  $('#btnSaveAll').addEventListener('click', () => { void FOLDER.saveAll(); });

  // Tastatur
  window.addEventListener('keydown', e => {
    const tgt = e.target as Element;
    if (tgt.closest && tgt.closest('input,textarea,select')) return;
    if (e.key === 'Escape' && SHELL.escape()) return;
    if (tgt.closest && tgt.closest('.sheet, dialog, .menu')) return;   // Tastatur in Panel/Dialog/Menü nicht an Pads/Listen weitergeben
    if (STATE.tab === 'ko2' && (HOME.key(e) || DEVICEUI.key(e))) return;   // Pads 1–9/0/./Enter · Strg+A / Entf / Esc
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onKnob = !!(tgt.closest && tgt.closest('.knob'));
    if (STATE.tab === 'play' && !onKnob && e.code !== 'Space') {
      if (PLAY.st.mode !== 'keys') { // PADS & SEQ
        const i = PAD_CODES.indexOf(e.code);
        if (i >= 0) { e.preventDefault(); if (!e.repeat) { PLAY.hitPad(i, 1); PLAY.flashPad(i); } return; }
      } else {
        if (e.code === 'KeyZ' || e.code === 'KeyX') { e.preventDefault(); if (!e.repeat) PLAY.octave(e.code === 'KeyZ' ? -1 : 1); return; }
        const o = KEY_CODES[e.code];
        if (o != null) { e.preventDefault(); if (!e.repeat) PLAY.noteOn('k' + e.code, PLAY.base() + o, 0.85); return; }
      }
    }
    if (STATE.tab === 'mic' && e.code === 'KeyR' && !onKnob) {
      e.preventDefault();
      const MICUI = MICLAZY.ui;
      if (MICUI && !e.repeat && (MICUI.st.mode === 'rec' || MICUI.st.mode === 'hum')) MICUI.toggleRec(MICUI.st.mode);
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      const smp = current();
      if (STATE.tab === 'chop' && smp && smp.chop && smp.chop.mode === 'lazy' && ENGINE.playing) { if (!e.repeat) CHOP.tap(); }
      else if (STATE.tab === 'play' && PLAY.st.mode === 'seq') { if (!e.repeat) SEQUI.toggle(); }
      else $('#btnPlay').click();
    }
    else if (e.key === 'l' || e.key === 'L') $('#btnLoop').click();
    else if (e.key === 'b' || e.key === 'B') $('#btnAB').click();
    else if (/^[0-9]$/.test(e.key) && !onKnob && STATE.tab !== 'play') selectPreset(e.key === '0' ? 9 : +e.key - 1);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (onKnob || !STATE.samples.length) return;
      e.preventDefault();
      const i = STATE.samples.findIndex(s => s.id === STATE.selectedId), j = clamp(i + (e.key === 'ArrowDown' ? 1 : -1), 0, STATE.samples.length - 1);
      selectSample(STATE.samples[j].id);
    }
  });
  window.addEventListener('keyup', e => { if (STATE.tab === 'ko2') HOME.keyUp(e); });
  window.addEventListener('keyup', e => { if (STATE.tab === 'play' && PLAY.st.mode === 'keys' && KEY_CODES[e.code] != null) PLAY.noteOff('k' + e.code); });
  window.addEventListener('blur', () => { PLAY.allOff(); releaseActiveKnob(); });
  // Samples sind seit Runde 10 im Browser gespeichert → nur warnen, solange etwas noch nicht gesichert ist
  window.addEventListener('beforeunload', e => { if (PERSIST.unsaved()) { void PERSIST.save(); e.preventDefault(); e.returnValue = ''; } });
}
