/* =====================================================================
   MIC-STUDIO LAZY (Runde 12a): Tab AUFNEHMEN samt Pitch-/Hum-/Melodie-Code wird erst beim ersten Öffnen geladen.
   ===================================================================== */
import { bus } from '../state/bus';
import type { MICUI as MicUi } from './mic';

let ui: typeof MicUi | null = null;
let loading: Promise<typeof MicUi> | null = null;

export const MICLAZY = {
  /** null = noch nicht geladen */
  get ui(): typeof MicUi | null { return ui; },
  load(): Promise<typeof MicUi> {
    loading ??= import('./mic').then(m => { ui = m.MICUI; ui.build(); bus.dirty = true; return ui; });
    return loading;
  },
};
