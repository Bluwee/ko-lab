/* =====================================================================
   STARTSEITE „K.O. II“ (Runde 7–9) – Aufbau und Zustand
   Web-K.O.-II links (face.ts, soundEdit.ts, voices.ts), SAMPLES rechts (library.ts), Onboarding (onboarding.ts).
   Die Listen gehören device.ts (nicht doppelt). Projekte auf dem Gerät werden nie angefasst.
   ===================================================================== */
import { KO2, KO2_BANKS } from '../../midi/ko2Device';
import { bus } from '../../state/bus';
import { STATE, type Sample } from '../../state/store';
import { loadStarterKit } from '../actions';
import { DEVICEUI } from '../device';
import { FACE } from './face';
import { LIB } from './library';
import { H, type Sel, type Src } from './model';
import { EDIT } from './soundEdit';
import { TOUR } from './onboarding';
import { VOICES } from './voices';

export const HOME = {
  build(): void {
    try {
      H.group = Math.max(0, Math.min(3, Number(localStorage.getItem('kolab.home.group') ?? 3)));
      const d = localStorage.getItem('kolab.home.bankD');
      if (d != null && KO2_BANKS[+d]) H.setBankD(+d, false);
    } catch { /* ok */ }
    FACE.build();
    EDIT.build();
    LIB.build();
    TOUR.build();
    window.addEventListener('resize', () => { bus.dirty = true; });   // Hauptaktion wandert je nach Layout
  },

  refresh(): void {
    if (!H.live() && H.src === 'dev' && KO2.state !== 'connecting') H.src = 'lab';
    if (H.live() && !H.srcPicked && H.src === 'lab') H.src = 'dev';
    H.labPage = Math.min(H.labPage, H.pages() - 1);
    if (H.sel?.kind === 'lab' && !STATE.samples.some(s => s.id === (H.sel as { id: number }).id)) H.sel = null;
    VOICES.prune();
    if (!H.sel && STATE.samples.length && H.src === 'lab') H.sel = { kind: 'lab', id: STATE.samples[0].id };
    FACE.render();
    LIB.render();
    TOUR.place();
  },

  frame(): void { FACE.frame(); },
  key(e: KeyboardEvent): boolean { return FACE.key(e); },
  keyUp(e: KeyboardEvent): void { FACE.keyUp(e); },
  setLibView(v: Src): void { LIB.setView(v); },
  startTour(): void { TOUR.start(); },
  tiles(box: HTMLElement, after?: () => void): void { TOUR.tiles(box, false, after); },

  /** Für Tests/Diagnose */
  get sel(): Sel { return H.sel; },
  set sel(s: Sel) { H.sel = s; },
  get voices() { return VOICES.voices; },
  setTrim(which: 'in' | 'out', pct: number): void { EDIT.setTrim(which, pct); },
  editSmp(): Sample | null { return EDIT.smp(); },
  marked(): number { return DEVICEUI.src.set.size; },

  /** Startseite ohne Gerät sofort spielbar: leere Liste → Starter-Kit */
  autoKit(): void { if (!STATE.samples.length) void loadStarterKit(); },
};
