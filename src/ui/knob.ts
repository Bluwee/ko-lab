/* =====================================================================
   KNOB – SVG-Drehregler, Maus + Touch + Tastatur
   Touch-Regel: NUR der Knob-Kreis (svg) hat touch-action:none, der Rest scrollt.
   Schutz gegen hängende Drags: pointercancel + lostpointercapture + nie zwei aktive Knobs.
   ===================================================================== */
import { clamp } from '../audio/util';

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = (deg - 90) * Math.PI / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}
function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  if (a1 - a0 < 0.5) return '';
  const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
const TICKS = Array.from({ length: 11 }, (_, i) => {
  const a = -135 + 27 * i, [x0, y0] = polar(50, 50, 47, a), [x1, y1] = polar(50, 50, 51, a);
  return `<line class="k-tick" x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}"/>`;
}).join('');

export interface KnobDef {
  label: string;
  min: number;
  max: number;
  def: number;
  step?: number;
  log?: boolean;
  bipolar?: boolean;
  main?: boolean;
  path?: string;
  fmt: (v: number) => string;
  onChange: (v: number) => void;
}

/** Scroll wird nur blockiert, solange genau ein Knob aktiv gezogen wird */
let activeKnob: Knob | null = null;
export const releaseActiveKnob = (): void => { if (activeKnob) activeKnob.release(); };

export class Knob {
  readonly el: HTMLDivElement;
  value: number;
  private d: Required<Omit<KnobDef, 'path'>> & { path?: string };
  private arc: SVGPathElement;
  private ind: SVGLineElement;
  private val: HTMLDivElement;
  private lastTap = 0;
  private lastY = 0;
  private drag: { y: number; x: number; n: number; id: number } | null = null;

  constructor(def: KnobDef) {
    this.d = Object.assign({ step: 0, log: false, bipolar: false, main: false }, def) as Knob['d'];
    this.value = def.def;
    const el = this.el = document.createElement('div');
    el.className = 'knob' + (this.d.main ? ' main' : '');
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', def.label);
    el.innerHTML = `<div class="k-lbl">${def.label}</div><svg viewBox="0 0 100 100" aria-hidden="true">${TICKS}
      <path class="k-track" d="${arcPath(50, 50, 40, -135, 135)}"/><path class="k-arc"/><circle class="k-body" cx="50" cy="50" r="29"/>
      <line class="k-ind" x1="50" y1="50" x2="50" y2="27"/></svg><div class="k-val"></div>`;
    this.arc = el.querySelector('.k-arc')!;
    this.ind = el.querySelector('.k-ind')!;
    this.val = el.querySelector('.k-val')!;
    const svg = el.querySelector('svg')!;
    svg.addEventListener('pointerdown', e => this.down(e));
    svg.addEventListener('pointermove', e => this.move(e));
    svg.addEventListener('pointerup', e => this.up(e));
    svg.addEventListener('pointercancel', e => this.up(e));
    svg.addEventListener('lostpointercapture', e => this.up(e));
    // Mausrad nur, wenn der Knob fokussiert ist (angeklickt) → kein Scroll-Trap beim Überfahren des Racks
    svg.addEventListener('wheel', e => {
      if (document.activeElement !== el) return;
      e.preventDefault();
      this.setNorm(this.toNorm(this.value) - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.02));
    }, { passive: false });
    el.addEventListener('keydown', e => {
      const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
      if (d) {
        e.preventDefault(); e.stopPropagation();
        const inc = this.d.step && !this.d.log ? this.d.step / (this.d.max - this.d.min) : 0.01;
        this.setNorm(this.toNorm(this.value) + d * (e.shiftKey ? inc * 5 : inc));
      }
    });
    this.render();
  }

  get path(): string | undefined { return this.d.path; }

  toNorm(v: number): number {
    const { min, max, log } = this.d;
    return log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  }
  fromNorm(n: number): number {
    const { min, max, log, step } = this.d;
    n = clamp(n, 0, 1);
    let v = log ? min * Math.pow(max / min, n) : min + n * (max - min);
    if (step) v = Math.round(v / step) * step;
    return clamp(+v.toFixed(6), min, max);
  }
  setNorm(n: number): void { this.set(this.fromNorm(n), true); }
  set(v: number, emit = false): void {
    if (v == null || isNaN(v)) return;
    v = clamp(v, this.d.min, this.d.max);
    if (v === this.value && emit) return;
    this.value = v; this.render();
    if (emit) this.d.onChange(v);
  }
  render(): void {
    const n = clamp(this.toNorm(this.value), 0, 1), a = -135 + 270 * n;
    const a0 = this.d.bipolar ? -135 + 270 * this.toNorm(0) : -135;
    this.arc.setAttribute('d', arcPath(50, 50, 40, Math.min(a0, a), Math.max(a0, a)));
    this.ind.setAttribute('transform', `rotate(${a.toFixed(2)} 50 50)`);
    const t = this.d.fmt(this.value);
    this.val.textContent = t;
    this.el.setAttribute('aria-valuetext', t);
  }
  private down(e: PointerEvent): void {
    if (e.button > 0) return;
    if (activeKnob && activeKnob !== this) activeKnob.release(); // nie zwei hängende Drags
    e.preventDefault();
    const now = performance.now();
    if (now - this.lastTap < 320 && Math.abs(e.clientY - this.lastY) < 24) { this.lastTap = 0; this.set(this.d.def, true); return; } // Doppelklick/-tipp → Reset
    this.lastTap = now; this.lastY = e.clientY;
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* ok */ }
    this.drag = { y: e.clientY, x: e.clientX, n: clamp(this.toNorm(this.value), 0, 1), id: e.pointerId };
    activeKnob = this;
    this.el.classList.add('drag');
    this.el.focus({ preventScroll: true });
  }
  private move(e: PointerEvent): void {
    if (activeKnob !== this || !this.drag || e.pointerId !== this.drag.id) return;
    e.preventDefault();
    const d = (this.drag.y - e.clientY) + (e.clientX - this.drag.x) * 0.4;
    const sens = e.shiftKey ? 900 : (e.pointerType === 'touch' ? 260 : 210);
    this.setNorm(this.drag.n + d / sens);
  }
  private up(e: PointerEvent): void { if (this.drag && e.pointerId === this.drag.id) this.release(); }
  release(): void {
    this.drag = null;
    this.el.classList.remove('drag');
    if (activeKnob === this) activeKnob = null;
  }
}
