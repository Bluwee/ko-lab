/* =====================================================================
   WORKLET-LOADER – lädt die Prozessoren in jeden (Offline-)AudioContext.
   Fallback: schlägt addModule fehl (alter Browser, file://, restriktive Policy),
   nutzt der DSP-Graph automatisch die nativen Knoten (WaveShaper/S&H-Puffer/Crackle-Puffer).
   Testen des Fallbacks: URL-Parameter `?worklets=off`.
   ===================================================================== */
import crusherUrl from './crusher.worklet.ts?worker&url';
import tapeUrl from './tape.worklet.ts?worker&url';
import recorderUrl from './recorder.worklet.ts?worker&url';

const pending = new WeakMap<BaseAudioContext, Promise<boolean>>();
const ready = new WeakSet<BaseAudioContext>();

const forcedOff = (() => {
  try { return new URLSearchParams(location.search).get('worklets') === 'off'; } catch { return false; }
})();

/** Wird true, sobald ein Kontext die Worklets nicht laden konnte → alle weiteren Kontexte nutzen den Fallback */
let disabled = forcedOff;

export const WORKLET_URLS = { crusher: crusherUrl, tape: tapeUrl, recorder: recorderUrl };

export function loadWorklets(ctx: BaseAudioContext): Promise<boolean> {
  const hit = pending.get(ctx);
  if (hit) return hit;
  const p = (async () => {
    if (disabled || !ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    try {
      await Promise.all([crusherUrl, tapeUrl, recorderUrl].map(u => ctx.audioWorklet.addModule(u)));
      ready.add(ctx);
      return true;
    } catch (e) {
      console.info('[KO-LAB] AudioWorklets nicht verfügbar → native Fallback-Knoten', e);
      disabled = true;
      return false;
    }
  })();
  pending.set(ctx, p);
  return p;
}

/** Synchron: sind die Prozessoren in diesem Kontext registriert? */
export const workletsReady = (ctx: BaseAudioContext): boolean => !disabled && ready.has(ctx);

/** Werden Worklets (voraussichtlich) genutzt? Für Cache-Keys & Status-Anzeige */
export const workletsEnabled = (): boolean => !disabled;
