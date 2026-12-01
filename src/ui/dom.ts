/* =====================================================================
   DOM- & FORMAT-HELFER
   ===================================================================== */

export function $<T extends HTMLElement = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error('KO-LAB: Element fehlt: ' + sel);
  return el;
}
export const $$ = <T extends Element = HTMLElement>(sel: string): T[] => Array.from(document.querySelectorAll<T>(sel));

export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export const fmtHz = (v: number): string => v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' KHZ' : Math.round(v) + ' HZ';
export const fmtPct = (v: number): string => Math.round(v * 100) + ' %';
export const fmtBytes = (b: number): string => b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
export const fmtSec = (s: number): string => s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : s.toFixed(2) + ' S';
export const pad2 = (n: number): string => String(n).padStart(2, '0');

export const CH_LABEL: Record<string, string> = { stereo: 'STEREO', mono: 'MONO L+R', left: 'NUR L', right: 'NUR R', bassmono: 'BASS-MONO' };

/** Segment-Schalter (.pseg) markieren */
export function markSeg(sel: string, value: string | number): void {
  $$(sel + ' button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.v === String(value)));
}

/** Canvas-Auflösung an CSS-Größe × DPR anpassen */
export function fitCanvas(cv: HTMLCanvasElement, maxDpr = 2.5): { w: number; h: number; dpr: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr), r = cv.getBoundingClientRect();
  const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  return { w, h, dpr };
}

export const MONO_FONT = 'ui-monospace, Menlo, Consolas, monospace';
