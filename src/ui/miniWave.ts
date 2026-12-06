/* =====================================================================
   MINI-WELLENFORM – schlanke Canvas-Anzeige für die Startseite (KO-LAB-Sample oder Geräteslot).
   Peaks (min/max je Pixelspalte) werden nur bei Daten- oder Größenwechsel neu berechnet,
   die Abspielposition ist eine Linie darüber. Canvas bleibt `pan-y` (Seite scrollt immer).
   ===================================================================== */

export class MiniWave {
  private g: CanvasRenderingContext2D;
  private data: Float32Array[] | null = null;
  private key = '';
  private peaks: Float32Array | null = null;   // [min0, max0, min1, max1, …] je Spalte
  private w = 0; private h = 0; private dpr = 1;
  private drawnSig = '';
  /** Text, wenn keine Daten da sind (z. B. „WELLENFORM LADEN“) */
  empty = '';
  /** IN/OUT-Marker (0…1) wie im SOUND EDIT am Gerät, null = keine */
  marks: { a: number; b: number } | null = null;

  constructor(readonly cv: HTMLCanvasElement) { this.g = cv.getContext('2d')!; }

  /** Neue Daten (gleicher Schlüssel = nichts tun) */
  set(key: string, data: Float32Array[] | null, empty = ''): void {
    if (key === this.key && empty === this.empty) return;
    this.key = key; this.data = data; this.empty = empty; this.peaks = null; this.drawnSig = '';
  }

  private fit(): boolean {
    const r = this.cv.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (w === this.w && h === this.h && dpr === this.dpr) return false;
    this.w = w; this.h = h; this.dpr = dpr; this.cv.width = w; this.cv.height = h; this.peaks = null;
    return true;
  }

  private computePeaks(): void {
    const d = this.data, cols = this.w;
    if (!d || !d.length || !d[0].length) { this.peaks = null; return; }
    const n = d[0].length, p = new Float32Array(cols * 2), per = n / cols;
    for (let x = 0; x < cols; x++) {
      const a = Math.floor(x * per), b = Math.max(a + 1, Math.min(n, Math.floor((x + 1) * per)));
      let mn = 1, mx = -1;
      for (const ch of d) for (let i = a; i < b; i++) { const v = ch[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      p[x * 2] = mn; p[x * 2 + 1] = mx;
    }
    this.peaks = p;
  }

  /** Zeichnen; `pos` = Abspielposition 0…1 oder null. Zeichnet nur bei Änderung. */
  draw(pos: number | null): void {
    if (!this.cv.isConnected || !this.cv.offsetParent) return;
    const resized = this.fit();
    if (resized || !this.peaks) this.computePeaks();
    const mk = this.marks ? `${Math.round(this.marks.a * this.w)}-${Math.round(this.marks.b * this.w)}` : '';
    const sig = `${this.key}|${this.w}x${this.h}|${this.empty}|${mk}|${pos == null ? '-' : Math.round(pos * this.w)}`;
    if (sig === this.drawnSig) return;
    this.drawnSig = sig;
    const { g, w, h, dpr } = this, mid = h / 2;
    g.fillStyle = '#111111'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#262626'; g.fillRect(0, Math.round(mid), w, Math.max(1, dpr));
    if (!this.peaks) {
      g.fillStyle = '#7A7A74'; g.font = `${11 * dpr}px ui-monospace, Menlo, Consolas, monospace`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(this.empty || 'KEIN SAMPLE AUSGEWÄHLT', w / 2, mid);
      return;
    }
    const p = this.peaks, amp = mid * 0.92;
    g.fillStyle = '#EDEDE6';
    for (let x = 0; x < w; x++) {
      const y0 = mid - p[x * 2 + 1] * amp, y1 = mid - p[x * 2] * amp;
      g.fillRect(x, y0, 1, Math.max(dpr, y1 - y0));
    }
    if (this.marks) {
      const xa = Math.round(this.marks.a * (w - 1)), xb = Math.round(this.marks.b * (w - 1));
      g.fillStyle = 'rgba(17,17,17,.66)'; g.fillRect(0, 0, xa, h); g.fillRect(xb, 0, w - xb, h);
      g.fillStyle = '#FF4D00';
      const lw = Math.max(1, Math.round(1.5 * dpr)), fs = 9 * dpr;
      g.fillRect(xa, 0, lw, h); g.fillRect(xb - lw, 0, lw, h);
      g.font = `700 ${fs}px ui-monospace, Menlo, Consolas, monospace`; g.textBaseline = 'top';
      g.fillRect(xa, 0, 22 * dpr, fs + 4 * dpr); g.fillRect(xb - 28 * dpr, 0, 28 * dpr, fs + 4 * dpr);
      g.fillStyle = '#111111'; g.textAlign = 'left'; g.fillText('IN', xa + 4 * dpr, 2 * dpr); g.fillText('OUT', xb - 25 * dpr, 2 * dpr);
    }
    if (pos != null && pos >= 0 && pos <= 1) {
      g.fillStyle = '#FF4D00'; g.fillRect(Math.round(pos * (w - 1)), 0, Math.max(1, Math.round(1.5 * dpr)), h);
    }
  }
}
