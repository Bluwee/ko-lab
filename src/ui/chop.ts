/* =====================================================================
   CHOP – Sample-Slicer: Auto-Transienten · Grid · Lazy-Chop (Tap), Zero-Crossing-Snap
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { LIVE, type LiveVoice } from '../audio/live';
import { effectiveTrim, getRegionBuffer, liveGain, zeroCross } from '../audio/prepare';
import { clamp } from '../audio/util';
import { bus, status } from '../state/bus';
import { clone } from '../state/settings';
import { STATE, current, holder, type ChopMode, type ChopState, type Sample } from '../state/store';
import { $, $$, fmtPct, pad2 } from './dom';
import { Knob } from './knob';

export const CHOP = {
  playing: null as { s: number; e: number; t0: number; rate: number; smpId: number; i: number; v: LiveVoice } | null,
  sensKnob: null as unknown as Knob,
  regenTimer: 0 as ReturnType<typeof setTimeout> | 0,
  sliceSig: '',

  ensure(smp: Sample): ChopState {
    if (!smp.chop) smp.chop = { mode: 'auto', sens: 0.5, grid: 8, markers: null, snap: true, sel: 0 };
    if (smp.chop.markers == null) this.generate(smp);
    return smp.chop;
  },
  minGap(smp: Sample): number { return Math.round(smp.buffer.sampleRate * 0.015); },
  markers(smp: Sample): number[] {
    const c = this.ensure(smp), tr = effectiveTrim(smp), m = this.minGap(smp);
    return c.markers!.filter(f => f > tr.s + m && f < tr.e - m).sort((a, b) => a - b);
  },
  bounds(smp: Sample): number[] { const tr = effectiveTrim(smp); return [tr.s, ...this.markers(smp), tr.e]; },
  sel(smp: Sample): number { const c = this.ensure(smp); return clamp(c.sel, 0, this.bounds(smp).length - 2); },
  snap(smp: Sample, f: number): number { return smp.chop && smp.chop.snap ? zeroCross(smp.buffer, f) : f; },
  generate(smp: Sample): void {
    const c = smp.chop!;
    if (c.mode === 'auto') c.markers = this.detect(smp, c.sens);
    else if (c.mode === 'grid') c.markers = this.grid(smp, c.grid);
    else c.markers = c.markers || [];
    c.sel = 0;
  },
  grid(smp: Sample, n: number): number[] {
    const tr = effectiveTrim(smp), L = tr.e - tr.s, out: number[] = [];
    for (let k = 1; k < n; k++) out.push(this.snap(smp, Math.round(tr.s + k * L / n)));
    return out;
  },
  /** Transienten-Erkennung: Energie-Sprung (Log-Ratio) eines hochpassbetonten Signals, Peak-Picking mit Mindestabstand */
  detect(smp: Sample, sens: number): number[] {
    const b = smp.buffer, sr = b.sampleRate, tr = effectiveTrim(smp), hop = 256, win = 512, len = tr.e - tr.s;
    const nF = Math.floor((len - win) / hop);
    if (nF < 4) return [];
    const d0 = b.getChannelData(0), d1 = b.numberOfChannels > 1 ? b.getChannelData(1) : null;
    const h = new Float32Array(len);
    let prev = 0;
    for (let i = 0; i < len; i++) { const x = d1 ? (d0[tr.s + i] + d1[tr.s + i]) * 0.5 : d0[tr.s + i]; h[i] = (x - prev) + x * 0.35; prev = x; }
    const E = new Float32Array(nF);
    let maxE = 0;
    for (let k = 0; k < nF; k++) { let a = 0; for (let i = k * hop; i < k * hop + win; i++) a += h[i] * h[i]; E[k] = a / win; if (E[k] > maxE) maxE = E[k]; }
    const thr = 3.2 - sens * 2.8, gap = Math.max(2, Math.round((0.22 - sens * 0.16) * sr / hop)), floorE = maxE * Math.pow(10, -(3 + sens * 2.5));
    const out: number[] = [];
    let last = -1e9;
    for (let k = 3; k < nF; k++) {
      const ref = (E[k - 1] + E[k - 2] + E[k - 3]) / 3, r = Math.log((E[k] + 1e-12) / (ref + 1e-12));
      if (r > thr && E[k] > floorE && k - last >= gap) {
        let mx = 0;
        for (let i = k * hop; i < k * hop + win; i++) mx = Math.max(mx, Math.abs(h[i]));
        let p = k * hop;
        for (let i = k * hop; i < k * hop + win; i++) if (Math.abs(h[i]) > mx * 0.25) { p = i; break; }
        const f = tr.s + Math.max(0, p - Math.round(sr * 0.001));
        if (f - tr.s > sr * 0.03) out.push(this.snap(smp, f));
        last = k;
      }
    }
    return out;
  },
  setMode(mode: ChopMode): void {
    const smp = current(); if (!smp) return;
    const c = this.ensure(smp);
    if (ENGINE.playing && c.mode === 'lazy' && mode !== 'lazy') ENGINE.stop();
    c.mode = mode;
    if (mode !== 'lazy') this.generate(smp); else c.markers = c.markers || [];
    this.changed();
  },
  setGrid(n: number): void {
    const smp = current(); if (!smp) return;
    const c = this.ensure(smp); c.grid = n;
    if (c.mode === 'grid') { this.generate(smp); this.changed(); } else this.setMode('grid');
  },
  setSens(v: number): void {
    const smp = current(); if (!smp) return;
    const c = this.ensure(smp); c.sens = v;
    if (this.regenTimer) clearTimeout(this.regenTimer);
    this.regenTimer = setTimeout(() => { if (c.mode === 'auto') { this.generate(smp); this.changed(); } }, 120);
  },
  changed(): void { bus.waveDirty = true; bus.dirty = true; },
  addMarker(f: number): boolean {
    const smp = current(); if (!smp) return false;
    const c = this.ensure(smp), tr = effectiveTrim(smp), m = this.minGap(smp);
    f = this.snap(smp, f);
    if (f <= tr.s + m || f >= tr.e - m || c.markers!.some(x => Math.abs(x - f) < m)) return false;
    c.markers!.push(f); c.markers!.sort((a, b) => a - b);
    this.changed();
    return true;
  },
  moveMarker(smp: Sample, i: number | null, f: number, snap: boolean): void {
    const list = this.markers(smp), c = smp.chop!, tr = effectiveTrim(smp), m = this.minGap(smp);
    if (i == null || i < 0 || i >= list.length) return;
    const lo = (i > 0 ? list[i - 1] : tr.s) + m, hi = (i < list.length - 1 ? list[i + 1] : tr.e) - m;
    let nf = clamp(f, lo, hi);
    if (snap) nf = clamp(this.snap(smp, nf), lo, hi);
    const idx = c.markers!.indexOf(list[i]);
    if (idx >= 0) c.markers![idx] = nf;
  },
  removeMarkerAt(smp: Sample, i: number | null): void {
    const list = this.markers(smp), c = smp.chop!;
    if (i == null || i < 0 || i >= list.length) return;
    c.markers!.splice(c.markers!.indexOf(list[i]), 1);
    c.sel = Math.max(0, Math.min(c.sel, list.length - 1));
    this.changed(); status('MARKER GELÖSCHT', 'ok', 1400);
  },
  delSelected(): void {
    const smp = current(); if (!smp) return;
    const s = this.sel(smp), n = this.markers(smp).length; if (!n) return;
    this.removeMarkerAt(smp, s > 0 ? s - 1 : 0);
  },
  clear(): void { const smp = current(); if (!smp) return; this.ensure(smp).markers = []; smp.chop!.sel = 0; this.changed(); },
  previewAt(f: number): void {
    const smp = current(); if (!smp) return;
    const b = this.bounds(smp);
    for (let i = 0; i < b.length - 1; i++) if (f >= b[i] && f < b[i + 1]) { this.preview(i); return; }
  },
  /** Slice vorhören – durch den Live-Bus mit aktivem FX-Rack */
  preview(i: number): void {
    const smp = current(); if (!smp) return;
    const b = this.bounds(smp); if (i < 0 || i >= b.length - 1) return;
    smp.chop!.sel = i;
    LIVE.choke(v => v.group === 'slice');
    LIVE.ensure();
    const rate = LIVE.rate();
    const v = LIVE.playBuffer(getRegionBuffer(smp, b[i], b[i + 1], holder().settings, LIVE.wk()), { rate, gain: liveGain(smp), group: 'slice' });
    const p = this.playing = { s: b[i], e: b[i + 1], t0: v.t0, rate, smpId: smp.id, i, v };
    v.onEnd = () => { if (this.playing === p) { this.playing = null; this.changed(); } };
    this.changed();
  },
  lazyStart(): void {
    const smp = current(); if (!smp) return;
    const c = this.ensure(smp); c.mode = 'lazy'; c.markers = []; c.sel = 0;
    ENGINE.setLoop(false); bus.onTransport();
    ENGINE.playOrig(effectiveTrim(smp).s / smp.buffer.sampleRate);
    this.changed(); status('LAZY CHOP · IM TAKT TAP / LEERTASTE', 'busy', 2500);
  },
  tap(): void {
    const smp = current(); if (!smp) return;
    if (!ENGINE.playing || ENGINE.smpId !== smp.id || !ENGINE.ctx) { this.lazyStart(); return; }
    const ctx = ENGINE.ctx, lat = ctx.outputLatency || ctx.baseLatency || 0;
    const f = Math.round((ENGINE.origPosition() - lat * ENGINE.rate) * smp.buffer.sampleRate);
    this.addMarker(f);
    const btn = $('#btnTap'); btn.classList.add('flash'); setTimeout(() => btn.classList.remove('flash'), 90);
  },
  /** Slices als durchnummerierte Samples in die Liste übernehmen */
  commit(): void {
    const smp = current(); if (!smp) return;
    const b = this.bounds(smp);
    if (b.length < 3) { status('ERST MARKER SETZEN (MIND. 2 SLICES)', 'err'); return; }
    const src = smp.buffer, idx = STATE.samples.indexOf(smp), made: Sample[] = [];
    for (let i = 0; i < b.length - 1; i++) {
      const len = b[i + 1] - b[i], buf = new AudioBuffer({ numberOfChannels: src.numberOfChannels, length: len, sampleRate: src.sampleRate });
      for (let c = 0; c < src.numberOfChannels; c++) buf.copyToChannel(src.getChannelData(c).subarray(b[i], b[i + 1]), c);
      made.push({ id: STATE.nextId++, name: `${smp.name}_${pad2(i + 1)}`, buffer: buf, settings: clone(smp.settings), preset: smp.preset, presetDirty: smp.presetDirty, manualTrim: null, analysis: null });
    }
    STATE.samples.splice(idx + 1, 0, ...made);
    status(`${made.length} SLICES IN DIE LISTE ÜBERNOMMEN (${smp.name}_01 …)`, 'ok', 5000);
    bus.dirty = true;
  },
  buildUI(): void {
    this.sensKnob = new Knob({ label: 'EMPFINDLICHKEIT', min: 0, max: 1, step: 0.01, def: 0.5, main: true, fmt: fmtPct, onChange: v => this.setSens(v) });
    $('#knSens').appendChild(this.sensKnob.el);
    $('#chopModes').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) this.setMode(b.dataset.v as ChopMode); });
    $('#chopGrid').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) this.setGrid(+b.dataset.v!); });
    $('#chopSnap').addEventListener('click', () => {
      const smp = current(); if (!smp) return;
      const c = this.ensure(smp); c.snap = !c.snap;
      if (c.snap) c.markers = c.markers!.map(f => zeroCross(smp.buffer, f));
      this.changed();
    });
    $('#btnLazyStart').addEventListener('click', () => this.lazyStart());
    $('#btnTap').addEventListener('pointerdown', e => { e.preventDefault(); this.tap(); });
    $('#btnDelMarker').addEventListener('click', () => this.delSelected());
    $('#btnClearMarkers').addEventListener('click', () => this.clear());
    $('#btnCommit').addEventListener('click', () => this.commit());
    $('#slices').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('.slice'); if (b) this.preview(+b.dataset.i!); });
  },
  refreshUI(): void {
    const smp = current();
    $('#chopName').textContent = smp ? smp.name : 'KEIN SAMPLE – LINKS IMPORTIEREN ODER DEMO';
    ['btnDelMarker', 'btnClearMarkers', 'btnCommit', 'btnLazyStart', 'btnTap'].forEach(id => { ($('#' + id) as HTMLButtonElement).disabled = !smp; });
    if (!smp) { $('#slices').innerHTML = ''; this.sliceSig = ''; return; }
    const c = this.ensure(smp), b = this.bounds(smp), sel = this.sel(smp), sr = smp.buffer.sampleRate;
    $$('#chopModes button').forEach(x => x.classList.toggle('on', x.dataset.v === c.mode));
    $$('#chopGrid button').forEach(x => x.classList.toggle('on', +x.dataset.v! === c.grid));
    $$('#chopModeBox .cm').forEach(x => { x.style.display = x.dataset.cm === c.mode ? '' : 'none'; });
    $('#chopSnap').classList.toggle('on', c.snap);
    this.sensKnob.set(c.sens);
    $('#btnCommit').textContent = `SLICES IN LISTE ÜBERNEHMEN (${b.length - 1})`;
    const hit = this.playing && this.playing.smpId === smp.id ? this.playing.i : -1;
    const sig = smp.id + '|' + b.join(',');
    if (sig !== this.sliceSig) { // nur bei geänderten Markern neu bauen (kein DOM-Austausch mitten im Tippen)
      this.sliceSig = sig;
      let h = '';
      for (let i = 0; i < b.length - 1; i++) h += `<button class="slice" data-i="${i}"><b>${pad2(i + 1)}</b><small>${((b[i + 1] - b[i]) / sr).toFixed(2)} S</small></button>`;
      $('#slices').innerHTML = h;
    }
    $('#slices').querySelectorAll('.slice').forEach((el, i) => { el.classList.toggle('sel', i === sel); el.classList.toggle('hit', i === hit); });
  },
};
