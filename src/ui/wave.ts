/* =====================================================================
   WAVEFORM-DISPLAY + MARKER-OVERLAY + MASTER-PEGELMETER
   Canvas behält touch-action:pan-y → vertikales Wischen scrollt die Seite,
   Tippen spielt/hört vor. Nur die Marker-Griffe blockieren Gesten (touch-action:none).
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { effectiveTrim } from '../audio/prepare';
import { ANALYSIS } from '../audio/render';
import { clamp, dbToGain, gainToDb } from '../audio/util';
import { bus, status } from '../state/bus';
import { STATE, current, type Sample } from '../state/store';
import { CHOP } from './chop';
import { $, MONO_FONT, fmtSec, pad2 } from './dom';

export const WAVE = {
  cv: null as unknown as HTMLCanvasElement,
  g: null as unknown as CanvasRenderingContext2D,
  mcv: null as unknown as HTMLCanvasElement,
  mg: null as unknown as CanvasRenderingContext2D,
  w: 0, h: 0, dpr: 1,
  peaks: null as { id: number; w: number; d: Float32Array } | null,
  tap: null as { x: number; y: number; id: number } | null,
  lastTap: { t: 0, x: 0 },
  /** Externe Pegelquelle (z. B. Mikrofon im MIC-Tab) */
  levelSource: null as (() => [number, number]) | null,

  init(): void {
    this.cv = $<HTMLCanvasElement>('#wave'); this.g = this.cv.getContext('2d')!;
    this.mcv = $<HTMLCanvasElement>('#meter'); this.mg = this.mcv.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(this.cv);
    new ResizeObserver(() => this.resize()).observe(this.mcv);
    this.cv.addEventListener('pointerdown', e => this.down(e));
    this.cv.addEventListener('pointerup', e => this.up(e));
    this.cv.addEventListener('pointercancel', () => { this.tap = null; });
    this.cv.addEventListener('lostpointercapture', () => { this.tap = null; });
    MARKS.init();
    this.resize();
  },
  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const r = this.cv.getBoundingClientRect(), m = this.mcv.getBoundingClientRect();
    this.w = Math.max(10, Math.round(r.width * this.dpr)); this.h = Math.max(10, Math.round(r.height * this.dpr));
    this.cv.width = this.w; this.cv.height = this.h;
    this.mcv.width = Math.max(4, Math.round(m.width * this.dpr)); this.mcv.height = Math.max(4, Math.round(m.height * this.dpr));
    this.peaks = null; bus.waveDirty = true;
  },
  getPeaks(smp: Sample): Float32Array {
    if (this.peaks && this.peaks.id === smp.id && this.peaks.w === this.w) return this.peaks.d;
    const b = smp.buffer, n = b.length, W = this.w, d = new Float32Array(W * 2), chs: Float32Array[] = [];
    for (let c = 0; c < b.numberOfChannels; c++) chs.push(b.getChannelData(c));
    for (let x = 0; x < W; x++) {
      const s = Math.floor(x * n / W), e = Math.max(s + 1, Math.floor((x + 1) * n / W));
      let mn = 0, mx = 0;
      const stride = Math.max(1, Math.floor((e - s) / 400));
      for (const ch of chs) for (let i = s; i < e; i += stride) { const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      d[x * 2] = mn; d[x * 2 + 1] = mx;
    }
    this.peaks = { id: smp.id, w: W, d };
    return d;
  },
  xToFrame(clientX: number, smp: Sample): number {
    const r = this.cv.getBoundingClientRect();
    return clamp(Math.round((clientX - r.left) / r.width * smp.buffer.length), 0, smp.buffer.length);
  },
  down(e: PointerEvent): void { if (e.button > 0) return; this.tap = { x: e.clientX, y: e.clientY, id: e.pointerId }; },
  up(e: PointerEvent): void {
    const t = this.tap; this.tap = null;
    if (!t || t.id !== e.pointerId || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 12) return; // war eine Scroll-/Wischgeste
    const smp = current();
    if (!smp) { $<HTMLInputElement>('#fileIn').click(); return; }
    const f = this.xToFrame(e.clientX, smp), now = performance.now();
    const dbl = now - this.lastTap.t < 340 && Math.abs(e.clientX - this.lastTap.x) < 30;
    this.lastTap = { t: dbl ? 0 : now, x: e.clientX };
    if (STATE.tab === 'chop') { if (dbl) CHOP.addMarker(f); else CHOP.previewAt(f); }
    else ENGINE.playOrig(f / smp.buffer.sampleRate); // Tippen = ab dieser Stelle abspielen
  },

  draw(): void {
    const g = this.g, W = this.w, H = this.h, dpr = this.dpr, smp = current(), mid = H / 2;
    g.fillStyle = '#111111'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#1D1D1D'; g.lineWidth = 1;
    for (let i = 1; i < 16; i++) { const x = Math.round(i * W / 16) + 0.5; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    g.strokeStyle = '#2C2C2C'; g.beginPath(); g.moveTo(0, Math.round(mid) + 0.5); g.lineTo(W, Math.round(mid) + 0.5); g.stroke();
    g.font = `${Math.round(10 * dpr)}px ${MONO_FONT}`; g.textBaseline = 'top';
    if (!smp) {
      g.fillStyle = '#FF4D00'; g.textAlign = 'center';
      g.font = `700 ${Math.round(14 * dpr)}px ${MONO_FONT}`;
      const y0 = Math.min(mid - 18 * dpr, H * 0.2); // Platz für die Starter-Kit-Tasten im unteren Display-Bereich
      g.fillText('NOCH KEINE SAMPLES · 1 KLICK ZUM ERSTEN BEAT', W / 2, y0);
      g.fillStyle = '#7A7A74'; g.font = `${Math.round(10.5 * dpr)}px ${MONO_FONT}`;
      g.fillText('STARTER KIT LADEN · DATEIEN ABLEGEN · „DEMO“ · ODER IM MIC-TAB AUFNEHMEN', W / 2, y0 + 24 * dpr);
      g.textAlign = 'left';
      MARKS.render();
      return;
    }
    const pk = this.getPeaks(smp), n = smp.buffer.length, tr = effectiveTrim(smp), w = smp.settings.workshop, sr = smp.buffer.sampleRate;
    const xs = tr.s / n * W, xe = tr.e / n * W, amp = mid * 0.92, chop = STATE.tab === 'chop';
    let bounds: number[] = [], sel = -1;
    if (chop) { // Slice-Flächen unter der Waveform
      bounds = CHOP.bounds(smp); sel = CHOP.sel(smp);
      for (let i = 0; i < bounds.length - 1; i++) {
        const x0 = bounds[i] / n * W, x1 = bounds[i + 1] / n * W;
        if (i === sel) { g.fillStyle = 'rgba(255,77,0,0.17)'; g.fillRect(x0, 0, x1 - x0, H); }
        else if (i % 2) { g.fillStyle = 'rgba(255,255,255,0.045)'; g.fillRect(x0, 0, x1 - x0, H); }
      }
    }
    for (let x = 0; x < W; x++) {
      const inside = x >= xs && x <= xe;
      g.fillStyle = inside ? '#EDEDE6' : '#3C3C3A';
      const y0 = mid - pk[x * 2 + 1] * amp, y1 = mid - pk[x * 2] * amp;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
    g.fillStyle = 'rgba(0,0,0,0.42)'; g.fillRect(0, 0, xs, H); g.fillRect(xe, 0, W - xe, H);
    if (chop) {
      for (let i = 0; i < bounds.length - 1; i++) {
        g.fillStyle = i === sel ? '#FF4D00' : '#8A8A84';
        g.fillText(pad2(i + 1), bounds[i] / n * W + 5 * dpr, H - 15 * dpr);
      }
      g.fillStyle = '#FF4D00';
      const c = smp.chop!;
      g.fillText(`CHOP · ${bounds.length - 1} SLICES · ${c.mode === 'auto' ? 'AUTO' : c.mode === 'grid' ? 'GRID ' + c.grid : 'LAZY'}${c.snap ? ' · ZERO-X' : ''}`, 6 * dpr, 24 * dpr);
      // Slice-Playhead
      const p = CHOP.playing;
      if (p && p.smpId === smp.id && ENGINE.ctx) {
        const f = p.s + Math.max(0, ENGINE.ctx.currentTime - p.t0) * p.rate * sr;
        if (f < p.e) { g.fillStyle = '#FFFFFF'; g.fillRect(Math.round(f / n * W), 0, Math.max(1, Math.round(dpr * 1.5)), H); }
      }
    } else if (w.autoTrim) {
      const t = dbToGain(w.thresholdDb) * amp;
      g.strokeStyle = 'rgba(255,77,0,0.55)'; g.setLineDash([4 * dpr, 4 * dpr]);
      g.beginPath(); g.moveTo(0, mid - t); g.lineTo(W, mid - t); g.moveTo(0, mid + t); g.lineTo(W, mid + t); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#FF4D00'; g.fillText(`THR ${w.thresholdDb} DB`, 6 * dpr, 6 * dpr);
    } else { g.fillStyle = '#FF4D00'; g.fillText('MANUELLER TRIM', 6 * dpr, 6 * dpr); }
    // Zeitleiste
    g.fillStyle = '#7A7A74'; g.textAlign = 'right';
    g.fillText(`${fmtSec(tr.s / sr)} → ${fmtSec(tr.e / sr)}  /  ${fmtSec(smp.buffer.duration)}`, W - 6 * dpr, (chop ? 24 : 6) * dpr);
    g.textAlign = 'left';
    // Playhead (Vorschau-Engine)
    if (ENGINE.playing && ENGINE.smpId === smp.id) {
      const x = ENGINE.origPosition() / smp.buffer.duration * W;
      g.fillStyle = STATE.ab === 'A' ? '#FF4D00' : '#FFFFFF'; g.fillRect(Math.round(x), 0, Math.max(1, Math.round(dpr * 1.5)), H);
    }
    MARKS.render();
  },

  meter: { l: 0, r: 0, hl: 0, hr: 0, ht: [0, 0] },
  /** Größe des zuletzt gezeichneten, komplett dunklen Pegels (0 = muss neu gezeichnet werden) */
  meterIdleW: 0,
  drawMeter(): void {
    const g = this.mg, W = this.mcv.width, H = this.mcv.height, m = this.meter, dpr = this.dpr;
    const [pl, pr] = this.levelSource ? this.levelSource() : ENGINE.ctx ? ENGINE.levels() : [0, 0];
    // Stille + abgeklungen + schon dunkel gezeichnet → nichts zu tun (spart auf Tablets Akku)
    if (pl < 1e-4 && pr < 1e-4 && m.l <= 0 && m.r <= 0 && m.hl <= 0.02 && m.hr <= 0.02 && this.meterIdleW === W * 10000 + H) return;
    this.meterIdleW = 0;
    const now = performance.now();
    const toN = (v: number) => clamp((gainToDb(v) + 60) / 60, 0, 1);
    m.l = Math.max(toN(pl), m.l - 0.025); m.r = Math.max(toN(pr), m.r - 0.025);
    if (m.l >= m.hl || now - m.ht[0] > 1200) { m.hl = m.l; m.ht[0] = now; }
    if (m.r >= m.hr || now - m.ht[1] > 1200) { m.hr = m.r; m.ht[1] = now; }
    g.fillStyle = '#111111'; g.fillRect(0, 0, W, H);
    const segs = 26, gap = Math.max(1, Math.round(dpr)), pad = 4 * dpr, bw = (W - pad * 3) / 2, sh = (H - pad * 2 - gap * (segs - 1)) / segs;
    ([[m.l, m.hl], [m.r, m.hr]] as const).forEach(([lv, hold], c) => {
      const x = pad + c * (bw + pad);
      for (let i = 0; i < segs; i++) {
        const y = H - pad - (i + 1) * sh - i * gap, th = (i + 1) / segs, db = -60 + th * 60;
        const lit = lv >= th - 0.001, isHold = Math.abs(hold - th) < 1 / segs && hold > 0.02;
        g.fillStyle = lit || isHold ? (db > -6 ? '#FF4D00' : '#EDEDE6') : '#232323';
        g.fillRect(x, y, bw, sh);
      }
    });
    if (m.l <= 0 && m.r <= 0 && m.hl <= 0.02 && m.hr <= 0.02) this.meterIdleW = W * 10000 + H;
  },
};

/* ---------- Marker-Overlay (DOM-Griffe mit touch-action:none, nur die Griffe blockieren Gesten) ---------- */
interface Mark { kind: 's' | 'e' | 'sl'; f: number; label: string; i?: number }

export const MARKS = {
  box: null as unknown as HTMLElement,
  els: [] as HTMLDivElement[],
  sig: '',
  drag: null as { el: HTMLDivElement; id: number; kind: string; i: number | null } | null,
  lastTap: { t: 0, el: null as HTMLDivElement | null },

  init(): void { this.box = $('#marks'); },
  list(smp: Sample | null): Mark[] {
    if (!smp) return [];
    if (STATE.tab === 'chop') return CHOP.markers(smp).map((f, i) => ({ kind: 'sl' as const, f, label: pad2(i + 2), i }));
    if (STATE.tab === 'prep') { const t = effectiveTrim(smp); return [{ kind: 's', f: t.s, label: 'S' }, { kind: 'e', f: t.e, label: 'E' }]; }
    return [];
  },
  render(force = false): void {
    const smp = current(), L = this.list(smp), n = smp ? smp.buffer.length : 1;
    const sig = STATE.tab + '|' + (smp ? smp.id : 0) + '|' + L.map(m => m.kind + m.f).join(',') + '|' + (this.drag ? this.drag.i : '');
    if (!force && sig === this.sig) return;
    this.sig = sig;
    while (this.els.length < L.length) {
      const el = document.createElement('div');
      el.innerHTML = '<i></i><b></b>';
      el.addEventListener('pointerdown', e => this.down(e, el));
      el.addEventListener('pointermove', e => this.move(e));
      (['pointerup', 'pointercancel', 'lostpointercapture'] as const).forEach(t => el.addEventListener(t, e => this.up(e)));
      this.box.appendChild(el); this.els.push(el);
    }
    this.els.forEach((el, k) => {
      const m = L[k];
      if (!m) { el.style.display = 'none'; return; }
      el.style.display = '';
      el.className = 'mk ' + m.kind + (this.drag && this.drag.el === el ? ' drag' : '');
      el.style.left = (m.f / n * 100) + '%';
      el.dataset.kind = m.kind; el.dataset.i = m.i != null ? String(m.i) : '';
      el.querySelector('b')!.textContent = m.label;
    });
  },
  down(e: PointerEvent, el: HTMLDivElement): void {
    if (e.button > 0) return;
    e.preventDefault(); e.stopPropagation();
    const smp = current(); if (!smp) return;
    const kind = el.dataset.kind!, i = el.dataset.i === '' ? null : +el.dataset.i!, now = performance.now();
    if (kind === 'sl' && this.lastTap.el === el && now - this.lastTap.t < 340) { // Doppeltipp → Marker löschen
      this.lastTap = { t: 0, el: null }; CHOP.removeMarkerAt(smp, i); return;
    }
    this.lastTap = { t: now, el };
    try { el.setPointerCapture(e.pointerId); } catch { /* ok */ }
    this.drag = { el, id: e.pointerId, kind, i };
    this.render(true);
  },
  move(e: PointerEvent): void {
    const d = this.drag; if (!d || e.pointerId !== d.id) return;
    e.preventDefault();
    const smp = current(); if (!smp) return;
    const f = WAVE.xToFrame(e.clientX, smp);
    if (d.kind === 'sl') CHOP.moveMarker(smp, d.i, f, false);
    else {
      const w = smp.settings.workshop, tr = Object.assign({}, effectiveTrim(smp)), minLen = Math.round(smp.buffer.sampleRate * 0.01);
      if (d.kind === 's') tr.s = clamp(f, 0, tr.e - minLen); else tr.e = clamp(f, tr.s + minLen, smp.buffer.length);
      smp.manualTrim = { s: tr.s, e: tr.e };
      if (w.autoTrim) { w.autoTrim = false; bus.syncControls(); status('MANUELLER TRIM · AUTO-TRIM AUS', 'ok'); }
      if (smp.preset != null) smp.presetDirty = true;
      ENGINE.rebuildSoon(120); ANALYSIS.run(smp);
    }
    bus.dirty = true; bus.waveDirty = true;
  },
  up(e: PointerEvent): void {
    const d = this.drag; if (!d || e.pointerId !== d.id) return;
    this.drag = null; // Drag-State garantiert zurücksetzen
    const smp = current();
    if (smp && d.kind === 'sl' && d.i != null) CHOP.moveMarker(smp, d.i, CHOP.markers(smp)[d.i], true); // Zero-Crossing-Snap beim Loslassen
    this.render(true); bus.waveDirty = true; bus.dirty = true;
  },
};
