/* =====================================================================
   STARTSEITE · Klang der Pads
   KO-LAB = GERENDERTER Klang (renderSample = Export, Shared-DSP-Regel) + Wiedergabe-Parameter des Pads
   (Modus, Vol, Pitch, Attack, Release, Pan) – nicht ins Sample gerechnet. K.O. II = KO2.audition.
   ===================================================================== */
import { ENGINE } from '../../audio/engine';
import { hashOf, renderSample } from '../../audio/render';
import { dbToGain } from '../../audio/util';
import { KO2 } from '../../midi/ko2Device';
import { bus, status } from '../../state/bus';
import { STATE, padOf, type PlayMode, type Sample } from '../../state/store';
import { H, PAD_LABELS, type PadInfo } from './model';

interface LabRender { hash: string; buf: AudioBuffer }
export interface Voice { src: AudioBufferSourceNode; g: GainNode; t0: number; dur: number; rate: number; id: number; mode: PlayMode; gain: number; releasing: boolean; ended: boolean }

export const VOICES = {
  renders: new Map<number, LabRender>(),
  pending: new Map<string, Promise<LabRender | null>>(),
  voices: new Map<number, Voice>(),
  devPlay: null as { slot: number; t0: number; dur: number } | null,
  sigPre: '',
  preTimer: 0 as ReturnType<typeof setTimeout> | 0,
  /** wird nach jedem Pad-Schlag aufgerufen (Onboarding) */
  onHit: null as null | (() => void),

  hit(i: number): void {
    const p = H.pad(i);
    H.flash.set(i, performance.now() + 140);
    if (H.src === 'lab') {
      if (!p.smp) { status('LEERES PAD · SAMPLES LADEN ODER STARTER-KIT', 'err', 2000); return; }
      H.sel = { kind: 'lab', id: p.smp.id };
      H.last = `PAD ${PAD_LABELS[i]} · ${p.smp.name.toUpperCase()}`;
      void this.playLab(p.smp, i);
    } else {
      if (!p.valid) return;
      H.sel = { kind: 'dev', slot: p.slot };
      if (!p.filled) { H.last = `SLOT ${p.slot} · LEER`; bus.dirty = true; return; }
      if (KO2.state === 'busy-op') { status('K.O. II BESCHÄFTIGT · PADS GESPERRT', 'err', 1800); return; }
      H.last = `SLOT ${p.slot} · ${p.name.toUpperCase()}`;
      void this.playDev(p.slot);
    }
    this.onHit?.();
    bus.dirty = true;
  },
  /** Pad losgelassen: KEY/LEGATO blenden mit RELEASE aus, ONESHOT spielt weiter */
  release(i: number): void {
    const v = this.voices.get(i);
    if (!v || v.ended || v.mode === 'oneshot' || v.releasing || !ENGINE.ctx) return;
    const smp = STATE.samples.find(s => s.id === v.id);
    const rel = Math.max(0.005, (smp ? padOf(smp).release : 40) / 1000), t = ENGINE.ctx.currentTime;
    v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(v.g.gain.value, t); v.g.gain.linearRampToValueAtTime(0, t + rel);
    try { v.src.stop(t + rel + 0.02); } catch { /* ok */ }
    v.releasing = true;
  },

  async labRender(smp: Sample): Promise<LabRender | null> {
    const h = hashOf(smp), c = this.renders.get(smp.id);
    if (c && c.hash === h) return c;
    const key = smp.id + '|' + h, run = this.pending.get(key);
    if (run) return run;
    const p = renderSample(smp).then(r => {
      const buf = new AudioBuffer({ numberOfChannels: r.ch, length: Math.max(1, r.frames), sampleRate: r.sampleRate });
      r.channels.forEach((d, ch) => buf.getChannelData(ch).set(d));
      const out = { hash: h, buf };
      this.renders.set(smp.id, out);
      bus.dirty = true;
      return out;
    }).catch(e => { console.warn(e); return null; }).finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  },

  /** Gerenderter Klang (Rack ist drin) + Pad-Parameter → Master. Kein zweites FX-Processing. */
  async playLab(smp: Sample, pad = -1): Promise<void> {
    const ctx = ENGINE.init();
    if (ctx.state !== 'running') void ctx.resume();
    const p = padOf(smp);
    const old = this.voices.get(pad);
    // LEGATO: erneutes Drücken, während der Klang läuft → nicht neu starten, nur weiterklingen lassen
    if (p.mode === 'legato' && old && !old.ended && old.id === smp.id) {
      const t = ctx.currentTime;
      old.g.gain.cancelScheduledValues(t); old.g.gain.setValueAtTime(old.g.gain.value, t); old.g.gain.linearRampToValueAtTime(old.gain, t + 0.01);
      try { old.src.stop(old.t0 + old.dur + 0.05); } catch { /* ok */ }
      old.releasing = false;
      return;
    }
    const r = await this.labRender(smp);
    if (!r) { status('RENDER FEHLGESCHLAGEN', 'err'); return; }
    if (old && !old.ended) { const t = ctx.currentTime; old.g.gain.cancelScheduledValues(t); old.g.gain.setTargetAtTime(0, t, 0.004); try { old.src.stop(t + 0.03); } catch { /* ok */ } }
    const rate = Math.pow(2, p.pitch / 12), gain = dbToGain(p.vol);
    const src = new AudioBufferSourceNode(ctx, { buffer: r.buf, playbackRate: rate });
    const g = new GainNode(ctx, { gain: 0 }), pan = new StereoPannerNode(ctx, { pan: p.pan });
    src.connect(g); g.connect(pan); pan.connect(ENGINE.out!);
    const t0 = ctx.currentTime + 0.004, att = Math.max(0.002, p.attack / 1000);
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + att);
    src.start(t0);
    const v: Voice = { src, g, t0, dur: r.buf.duration / rate, rate, id: smp.id, mode: p.mode, gain, releasing: false, ended: false };
    this.voices.set(pad, v);
    src.onended = () => { v.ended = true; if (this.voices.get(pad) === v) this.voices.delete(pad); try { src.disconnect(); pan.disconnect(); } catch { /* ok */ } };
  },

  async playDev(slot: number): Promise<void> {
    const w = KO2.wave(slot);
    this.devPlay = w ? { slot, t0: performance.now(), dur: w.buf.duration * 1000 } : null;
    await KO2.audition(slot);
  },

  playSel(): void {
    const s = H.sel;
    if (!s) return;
    if (s.kind === 'lab') {
      const smp = STATE.samples.find(x => x.id === s.id); if (!smp) return;
      const v = this.voices.get(-1);
      if (v && !v.ended && v.id === smp.id) { try { v.src.stop(); } catch { /* ok */ } this.voices.delete(-1); return; }
      void this.playLab(smp, -1);   // Display-Wiedergabe: kein Loslassen → spielt ganz (IN/OUT hörbar)
    } else if (KO2.occupied(s.slot)) void this.playDev(s.slot);
  },

  /** Sichtbare KO-LAB-Pads + gewähltes Sample im Hintergrund rendern (entprellt, z. B. beim Drehen an IN/OUT) */
  prerender(infos: PadInfo[], sel: Sample | null): void {
    const todo = infos.map(p => p.smp).filter((s): s is Sample => !!s);
    if (sel && !todo.includes(sel)) todo.unshift(sel);
    const sig = todo.map(s => s.id + hashOf(s)).join(',');
    if (sig === this.sigPre) return;
    this.sigPre = sig;
    if (this.preTimer) clearTimeout(this.preTimer);
    this.preTimer = setTimeout(() => { void (async () => { for (const s of todo) { if (this.sigPre !== sig) return; await this.labRender(s); } })(); }, this.renders.size ? 180 : 0);
  },
  prune(): void { for (const id of [...this.renders.keys()]) if (!STATE.samples.some(s => s.id === id)) this.renders.delete(id); },
};
