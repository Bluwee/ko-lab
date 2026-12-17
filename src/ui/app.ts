/* =====================================================================
   UI-KERN – Aufbau, Sync, Refresh, Statuszeile, Transport-Anzeige
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { effectiveTrim } from '../audio/prepare';
import { hashOf } from '../audio/render';
import { gainToDb, semisToRate } from '../audio/util';
import { workletsEnabled, workletsReady } from '../audio/worklets/loader';
import { PRESETS } from '../presets';
import { bus, type StatusKind } from '../state/bus';
import { INIT_SETTINGS, getPath, outChannels, tailSeconds } from '../state/settings';
import { STATE, current, holder, type Sample } from '../state/store';
import { onSettingChange } from './actions';
import { CHOP } from './chop';
import { $, $$, CH_LABEL, esc, fmtBytes, fmtSec } from './dom';
import { Knob } from './knob';
import { PLAY } from './play';
import { RACK } from './rack';
import { SEQUI } from './seq';
import { DEVICEUI } from './device';
import { KO2 } from '../midi/ko2Device';
import { OUTPUT, isKo2Audio } from '../audio/output';
import { HOME } from './home';
import { SHELL } from './shell';

export const KNOBS = new Map<string, Knob>();

/** Während UI.refresh ändern sich keine Einstellungen → Schätzung (inkl. JSON-Hash) je Sample nur einmal pro Durchlauf */
let estPass = 0;
const estMemo = new WeakMap<Sample, { pass: number; v: { bytes: number; sec: number; exact: boolean } }>();
export function estimateExport(smp: Sample): { bytes: number; sec: number; exact: boolean } {
  if (!estPass) return estimateRaw(smp);
  const m = estMemo.get(smp);
  if (m && m.pass === estPass) return m.v;
  const v = estimateRaw(smp);
  estMemo.set(smp, { pass: estPass, v });
  return v;
}
let estCounter = 0;
function estimateRaw(smp: Sample): { bytes: number; sec: number; exact: boolean } {
  if (smp.analysis && smp.analysis.hash === hashOf(smp)) return { bytes: smp.analysis.bytes, sec: smp.analysis.sec * (smp.settings.workshop.speedHack ? 2 : 1), exact: true };
  const s = smp.settings, w = s.workshop, tr = effectiveTrim(smp), sr = smp.buffer.sampleRate;
  const rate = s.fx.pitch.on ? semisToRate(s.fx.pitch.semis) : 1;
  const sec = (tr.e - tr.s) / sr / rate + (s.fx.space.on ? (tailSeconds(s) - 0.06) * 0.6 : 0);
  let frames = Math.ceil(sec * w.rate);
  if (w.speedHack) frames = Math.ceil(frames / 2);
  return { bytes: frames * outChannels(s) * 2 + 44, sec, exact: false };
}

export const UI = {
  statusTimer: 0 as ReturnType<typeof setTimeout> | 0,

  build(): void {
    // Rack
    const rack = $('#rack');
    for (const m of RACK) {
      const el = document.createElement('div');
      el.className = 'mod'; el.dataset.mod = m.id;
      el.innerHTML = `<div class="mod-head"><span class="mod-n">${m.n}</span><span class="mod-name">${m.name}</span>
        <button class="byp" data-path="fx.${m.id}.on" title="Modul an / Bypass"><span class="led"></span><span class="byp-t">BYP</span></button></div>
        <div class="mod-sub">${m.sub}</div><div class="knobs"></div>`;
      const box = el.querySelector('.knobs')!;
      for (const k of m.knobs) {
        const path = `fx.${m.id}.${k.k}`;
        const def = (INIT_SETTINGS.fx[m.id] as unknown as Record<string, number>)[k.k];
        const kn = new Knob({ ...k, def, path, onChange: v => onSettingChange(path, v, true) });
        KNOBS.set(path, kn); box.appendChild(kn.el);
      }
      rack.appendChild(el);
    }
    // Threshold-Knob
    const thr = new Knob({
      label: 'THRESHOLD', min: -80, max: -20, step: 1, def: INIT_SETTINGS.workshop.thresholdDb, main: true, fmt: v => v.toFixed(0) + ' DB',
      path: 'workshop.thresholdDb', onChange: v => onSettingChange('workshop.thresholdDb', v, true),
    });
    KNOBS.set('workshop.thresholdDb', thr); $('#knThr').appendChild(thr.el);
    // Presets (Tasten 1–9, 0 = 10)
    $('#presets').innerHTML = PRESETS.map((p, i) => {
      const key = i < 9 ? String(i + 1) : i === 9 ? '0' : '';
      return `<button class="pad" data-preset="${i}" title="${esc(p.name)}${key ? ` (Taste ${key})` : ''}"><span class="pad-n">${String(i + 1).padStart(2, '0')}</span><span class="pad-name">${esc(p.name)}</span><span class="pad-tag">${p.tag}</span></button>`;
    }).join('');
    // Speicher-Segmente (1 Segment = 1 MB)
    $('#memBar').innerHTML = '<span></span>'.repeat(64);

    // Ausgabegerät (setSinkId) – nur wenn der Browser es kann
    const outSel = $<HTMLSelectElement>('#outSel');
    if (!OUTPUT.supported) { outSel.style.display = 'none'; $('#tagLat').style.display = 'none'; }
    else {
      OUTPUT.bind();
      ENGINE.onInit.push(() => { void OUTPUT.onContext(); });
      outSel.addEventListener('change', () => {
        const v = outSel.value;
        this.sigOut = '';
        if (v === '__unlock') { void OUTPUT.unlockNames(); return; }
        void OUTPUT.choose(v);
      });
    }

    bus.status = (m, k, h) => this.status(m, k, h);
    bus.onTransport = () => this.onTransport();
    bus.syncControls = () => this.syncControls();
    bus.onAudioInit = ctx => {
      const wk = workletsReady(ctx) ? ' · WORKLET' : workletsEnabled() ? '' : ' · NATIV';
      $('#tagCtx').textContent = 'AUDIO ' + (ctx.sampleRate / 1000).toFixed(1) + ' KHZ' + wk;
    };
  },

  syncControls(): void {
    const s = holder().settings;
    for (const [p, k] of KNOBS) k.set(getPath(s, p));
    $$('[data-path]').forEach(el => {
      const p = el.dataset.path!, v = getPath(s, p);
      if (el.classList.contains('seg')) el.querySelectorAll<HTMLElement>('button').forEach(b => b.classList.toggle('on', String(v) === b.dataset.value));
      else el.classList.toggle('on', !!v);
      if (el.classList.contains('byp')) el.querySelector('.byp-t')!.textContent = v ? 'ON' : 'BYP';
    });
    $$('.mod').forEach(m => m.classList.toggle('on', !!(s.fx as unknown as Record<string, { on: boolean }>)[m.dataset.mod!].on));
    const hint = $('#hackHint');
    hint.classList.toggle('hot', s.workshop.speedHack);
    hint.textContent = s.workshop.speedHack ? '▲ AUF K.O. II −12 PITCH EINSTELLEN · VORSCHAU KLINGT WIE AUF DEM K.O. II' : 'RENDERT MIT DOPPELTER GESCHWINDIGKEIT (+12 HT) → HALBER SPEICHER.';
    $('#tagRate').textContent = (s.workshop.rate / 1000).toFixed(s.workshop.rate === 46875 ? 3 : 1) + ' KHZ';
    bus.dirty = true;
  },

  listSig: '',
  refresh(): void {
    estPass = ++estCounter;
    try { this.refreshInner(); } finally { estPass = 0; }
  },
  refreshInner(): void {
    bus.dirty = false;
    const smp = current(), h = holder();
    // Presets
    $$('.pad').forEach(p => { const i = +p.dataset.preset!; p.classList.toggle('act', h.preset === i); p.classList.toggle('dirty', h.preset === i && h.presetDirty); });
    // Liste
    $('#sCount').textContent = String(STATE.samples.length).padStart(2, '0');
    $('#dropzone').style.display = STATE.samples.length ? 'none' : '';
    $('#dispEmpty').style.display = STATE.samples.length ? 'none' : '';
    ($('#btnKit') as HTMLButtonElement).disabled = STATE.busy;
    const rows = STATE.samples.map((s, i) => {
      const est = estimateExport(s);
      return `<div class="row${s.id === STATE.selectedId ? ' sel' : ''}" data-id="${s.id}">
        <span class="row-n">${String(i + 1).padStart(2, '0')}</span>
        <div class="row-main"><div class="row-name">${esc(s.name)}</div>
        <div class="row-meta">${fmtSec(est.sec)} · ${CH_LABEL[s.settings.workshop.channel]}${s.settings.workshop.speedHack ? ' · 2×' : ''} · ${est.exact ? '' : '≈'}${fmtBytes(est.bytes)}${s.preset != null ? ' · P' + (s.preset + 1) : ''}</div></div>
        <button class="row-del" data-del="${s.id}" title="Entfernen" aria-label="Entfernen">×</button></div>`;
    }).join('');
    if (rows !== this.listSig) { this.listSig = rows; $('#list').innerHTML = rows; }
    // Speicher
    let total = 0;
    for (const s of STATE.samples) total += estimateExport(s).bytes;
    // Kapazität: 128 MB (aktuelle Hardware) oder 64 MB – im K.O.-II-Tab umschaltbar; 64 Segmente
    const capMb = KO2.capacityMb, capBytes = capMb * 1048576, segMb = capMb / 64;
    const mb = total / 1048576, over = total > capBytes;
    const bar = $('#memBar'); bar.classList.toggle('over', over);
    bar.querySelectorAll('span').forEach((el, i) => { const lit = mb > i * segMb + 0.02 * segMb; el.className = lit ? (i >= 56 ? 'warn' : 'lit') : ''; });
    const mt = $('#memTxt'); mt.classList.toggle('over', over);
    mt.textContent = `${mb.toFixed(mb < 10 ? 2 : 1)} / ${capMb} MB · ${Math.round(total / capBytes * 100)} %`;
    // Display-Kopf
    if (!smp) {
      $('#dName').innerHTML = '<span class="dim">KEIN SAMPLE GELADEN</span>';
      $('#dChips').innerHTML = this.chip('MODUS', STATE.ab === 'A' ? 'A · ORIGINAL' : 'B · BEARBEITET');
    } else {
      const w = smp.settings.workshop, tr = effectiveTrim(smp), est = estimateExport(smp), sr = smp.buffer.sampleRate, a = smp.analysis;
      $('#dName').textContent = smp.name;
      $('#dChips').innerHTML =
        this.chip('LEN', fmtSec((tr.e - tr.s) / sr), '', `ORIGINAL ${fmtSec(smp.buffer.duration)}`) +
        this.chip('OUT', fmtSec(est.sec)) +
        this.chip('CH', CH_LABEL[w.channel]) +
        this.chip('', (w.rate / 1000).toFixed(w.rate === 46875 ? 3 : 1) + ' KHZ') +
        (w.speedHack ? this.chip('', '2× → −12', 'hot') : '') +
        (a && a.hash === hashOf(smp)
          ? (a.clip ? this.chip('', 'CLIP ' + gainToDb(a.peak).toFixed(1) + ' DB', 'warn') : this.chip('PEAK', gainToDb(a.peak).toFixed(1) + ' DB'))
          : this.chip('PEAK', '…')) +
        this.chip('', STATE.ab === 'A' ? 'A · ORIGINAL' : 'B · BEARBEITET', STATE.ab === 'A' ? 'hot' : '') +
        `<span class="chip" id="posChip">POS <b>${fmtSec(ENGINE.playing ? ENGINE.position() : 0)}</b></span>`;
    }
    const busy = STATE.busy;
    ($('#btnExport') as HTMLButtonElement).disabled = !smp || busy;
    ($('#btnZip') as HTMLButtonElement).disabled = !STATE.samples.length || busy;
    ($('#btnApplyAll') as HTMLButtonElement).disabled = STATE.samples.length < 2 || busy;
    ($('#btnSaveCur') as HTMLButtonElement).disabled = !smp || busy;
    ($('#btnSaveAll') as HTMLButtonElement).disabled = !STATE.samples.length || busy;
    if (STATE.tab === 'chop') CHOP.refreshUI();
    PLAY.refreshPads();
    if (STATE.tab === 'ko2') { DEVICEUI.refresh(); HOME.refresh(); }
    SEQUI.refreshNames();
    SHELL.refresh();
    if (STATE.tab !== 'ko2' && SHELL.sys?.isOpen()) DEVICEUI.refresh();   // System-Panel zeigt K.O.-II-Werte
    this.renderOutput();
    bus.waveDirty = true;
  },

  sigOut: '',
  renderOutput(): void {
    if (!OUTPUT.supported) return;
    const sel = $<HTMLSelectElement>('#outSel');
    const want = OUTPUT.pref.deviceId, miss = OUTPUT.fallback && want && !OUTPUT.find(OUTPUT.pref);
    const sig = OUTPUT.devices.map(d => d.deviceId + d.label).join('|') + '#' + OUTPUT.active + '#' + want + '#' + miss + '#' + OUTPUT.switching;
    if (sig !== this.sigOut && document.activeElement !== sel) {
      this.sigOut = sig;
      const name = (l: string) => (isKo2Audio(l) ? 'K.O. II · ' : '') + l.toUpperCase();
      const opts = [`<option value="">OUT: STANDARD (SYSTEM)</option>`];
      OUTPUT.devices.forEach((d, i) => opts.push(`<option value="${esc(d.deviceId)}">OUT: ${esc(d.label ? name(d.label) : 'AUSGANG ' + (i + 1))}</option>`));
      if (miss) opts.push(`<option value="${esc(want)}" disabled>OUT: ${esc((OUTPUT.pref.label || 'GERÄT').toUpperCase())} · GETRENNT</option>`);
      if (OUTPUT.namesHidden) opts.push('<option value="__unlock">→ GERÄTENAMEN FREIGEBEN …</option>');
      sel.innerHTML = opts.join('');
      sel.value = OUTPUT.active && [...sel.options].some(o => o.value === OUTPUT.active) ? OUTPUT.active : '';
      sel.classList.toggle('hot', !!OUTPUT.active || !!miss);
      sel.title = 'Ausgabegerät für Vorschau, Pads, Keys, SEQ' + (OUTPUT.lastError ? ' · ' + OUTPUT.lastError : '');
    }
    const lat = OUTPUT.latencyMs();
    $('#tagLat').textContent = lat == null ? 'LATENZ —' : `${lat} MS`;
  },

  chip(k: string, v: string, cls = '', title = ''): string {
    return `<span class="chip ${cls}"${title ? ` title="${esc(title)}"` : ''}>${k ? k + ' ' : ''}<b>${esc(v)}</b></span>`;
  },

  onTransport(): void {
    const p = ENGINE.playing;
    $('#btnPlay').classList.toggle('playing', p);
    $('#playIco').textContent = p ? '■' : '▶';
    $('#playLbl').textContent = p ? 'STOP' : 'PLAY';
    $('#btnLoop').classList.toggle('on', STATE.loop);
    $('#abA').classList.toggle('act', STATE.ab === 'A'); $('#abB').classList.toggle('act', STATE.ab === 'B');
    $('#btnAB').classList.toggle('a-mode', STATE.ab === 'A');
    bus.dirty = true;
  },

  status(msg: string, kind: StatusKind = 'ok', hold = 3200): void {
    const els = [$('#dStatus'), $('#homeStatus')];   // Startseite hat kein Top-Display → eigene Statuszeile
    els.forEach(el => { el.textContent = msg; el.className = 'd-status ' + kind; });
    if (this.statusTimer) clearTimeout(this.statusTimer);
    if (hold) this.statusTimer = setTimeout(() => { els.forEach(el => { el.textContent = 'BEREIT'; el.className = 'd-status'; }); }, hold);
  },
};
