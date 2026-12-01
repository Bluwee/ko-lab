/* =====================================================================
   SHARED DSP GRAPH
   Ein einziger Graph-Bauer für AudioContext (Vorschau, Live-Bus) UND
   OfflineAudioContext (Export, Analyse, Melodie-Render).
   Signalfluss: KANAL → SCULPT → CRUNCH → TAPE → SUB → PUNCH → CHORUS → SPACE → (2×) → LIMITER → NORM → FOLD
   ===================================================================== */
import { BUTTER, outChannels, type Settings } from '../state/settings';
import { getCrackle, getIR } from './procedural';
import { CURVES, chorusMod, chorusWet, crackleGain, crunchMakeup, dbToGain, punchParams, semisToRate } from './util';
import { workletsReady } from './worklets/loader';

export interface GraphOptions {
  /** Externer Eingang statt Puffer-Quelle → Live-FX-Bus für Pads/Keys/Slices/Melodien */
  input?: AudioNode;
  /** Normalisierungs-Gain (Vorschau: gemessen, Export: 1 und danach exakt nachgemessen) */
  normGain?: number;
  /** Worklets erzwingen/abschalten (Standard: automatisch, sofern im Kontext geladen) */
  worklets?: boolean;
}

export interface ProcessingGraph {
  source: AudioBufferSourceNode | null;
  output: AudioNode;
  rate: number;
  duration: number;
  /** Nutzt dieser Graph die AudioWorklet-Prozessoren? */
  worklet: boolean;
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
  dispose(): void;
  /** Parameter live setzen; false → Graph muss neu gebaut werden */
  set(path: string, value: number): boolean;
}

type Startable = AudioScheduledSourceNode;

export function buildProcessingGraph(ctx: BaseAudioContext, prepared: AudioBuffer | null, settings: Settings, opts: GraphOptions = {}): ProcessingGraph {
  const fx = settings.fx, ws = settings.workshop;
  const wk = opts.worklets ?? workletsReady(ctx);
  const nyq = ctx.sampleRate / 2, fClamp = (f: number) => Math.min(f, nyq * 0.92);
  const nodes: AudioNode[] = [], startables: Startable[] = [];
  const setters: Record<string, (v: number) => boolean | void> = {};
  const add = <T extends AudioNode>(n: T): T => (nodes.push(n), n);
  const gain = (v = 1, o: AudioNodeOptions = {}) => add(new GainNode(ctx, Object.assign({ gain: v }, o)));
  const biquad = (type: BiquadFilterType, frequency: number, Q = BUTTER, g = 0) => add(new BiquadFilterNode(ctx, { type, frequency: fClamp(frequency), Q, gain: g }));
  const shaper = (curve: Float32Array, oversample: OverSampleType = 'none') => add(new WaveShaperNode(ctx, { curve, oversample }));
  const delay = (t: number, max = 0.05) => add(new DelayNode(ctx, { delayTime: t, maxDelayTime: max }));
  const glide = (p: AudioParam, v: number, tc = 0.015): void => { p.setTargetAtTime(v, ctx.currentTime, tc); };

  const rate = fx.pitch.on ? semisToRate(fx.pitch.semis) : 1;
  let source: AudioBufferSourceNode | null = null;
  let head: AudioNode;
  if (opts.input) head = opts.input;
  else {
    source = add(new AudioBufferSourceNode(ctx, { buffer: prepared, playbackRate: rate }));
    startables.push(source);
    head = source;
  }
  const chain = (input: AudioNode, output: AudioNode = input) => { head.connect(input); head = output; };

  /* --- KANAL-MODUS --- */
  const monoSrc = !opts.input && !!prepared && prepared.numberOfChannels === 1;
  switch (ws.channel) {
    case 'mono':
      chain(gain(1, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })); break;
    case 'left': case 'right': {
      const sp = add(new ChannelSplitterNode(ctx, { numberOfOutputs: 2 })), m = gain(1);
      head.connect(sp); sp.connect(m, ws.channel === 'right' && !monoSrc ? 1 : 0); head = m; break;
    }
    case 'bassmono': {
      const inS = gain(1, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      const h1 = biquad('highpass', 120), h2 = biquad('highpass', 120);
      const mono = gain(1, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      const l1 = biquad('lowpass', 120), l2 = biquad('lowpass', 120), sum = gain(1);
      head.connect(inS);
      inS.connect(h1); h1.connect(h2); h2.connect(sum);                         // > 120 Hz Stereo (LR4)
      inS.connect(mono); mono.connect(l1); l1.connect(l2); l2.connect(sum);     // < 120 Hz Mono (LR4)
      head = sum; break;
    }
    default:
      chain(gain(1, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' }));
  }

  /* --- 02 SCULPT --- */
  if (fx.sculpt.on) {
    const h1 = biquad('highpass', fx.sculpt.hp), h2 = biquad('highpass', fx.sculpt.hp);
    const l1 = biquad('lowpass', fx.sculpt.lp), l2 = biquad('lowpass', fx.sculpt.lp);
    h1.connect(h2); h2.connect(l1); l1.connect(l2); chain(h1, l2);
    setters['fx.sculpt.hp'] = v => { glide(h1.frequency, fClamp(v)); glide(h2.frequency, fClamp(v)); };
    setters['fx.sculpt.lp'] = v => { glide(l1.frequency, fClamp(v)); glide(l2.frequency, fClamp(v)); };
  }

  /* --- 04 CRUNCH (Drive/Aliasing + Bit-Reduktion + Sample-Rate-Reduktion) --- */
  if (fx.crunch.on) {
    const c = fx.crunch, pre = gain(0.5), sh = shaper(CURVES.drive(c.drive)), mk = gain(crunchMakeup(c.drive));
    pre.connect(sh); sh.connect(mk); chain(pre, mk);
    setters['fx.crunch.drive'] = v => { sh.curve = CURVES.drive(v); glide(mk.gain, crunchMakeup(v)); };
    if (wk) {
      // Worklet: Bits + Rate live im Graph (nach Pitch → wie ein echter 12-Bit-Sampler am Ausgang)
      const cr = add(new AudioWorkletNode(ctx, 'kolab-crusher', { numberOfInputs: 1, numberOfOutputs: 1 }));
      cr.parameters.get('bits')!.value = c.bits;
      cr.parameters.get('rate')!.value = c.rate;
      chain(cr);
      setters['fx.crunch.bits'] = v => { cr.parameters.get('bits')!.setValueAtTime(v, ctx.currentTime); };
      setters['fx.crunch.rate'] = v => { cr.parameters.get('rate')!.setValueAtTime(v, ctx.currentTime); };
    } else {
      // Fallback: Bit-Reduktion per WaveShaper, Rate-Crunch im Quellpuffer (Sample & Hold)
      let q: WaveShaperNode | null = null;
      if (c.bits < 16) { const p2 = gain(0.5); q = shaper(CURVES.bits(c.bits)); p2.connect(q); chain(p2, q); }
      setters['fx.crunch.bits'] = v => { if (!q || v >= 16) return false; q.curve = CURVES.bits(v); };
    }
  }

  /* --- 05 TAPE (Warmth + Wow/Flutter + Crackle) --- */
  if (fx.tape.on) {
    const t = fx.tape;
    const hs = biquad('highshelf', 6500, 0, -t.warmth * 6), ls = biquad('lowshelf', 160, 0, t.warmth * 2.5);
    const dc = biquad('highpass', 12), wob = delay(0.012), sum = gain(1);
    let setWarm: (v: number) => void, setCrackle: (v: number) => void;
    if (wk) {
      // Worklet: ADAA-Sättigung + integrierter Vinyl-Crackle-Generator
      const tp = add(new AudioWorkletNode(ctx, 'kolab-tape', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
        processorOptions: { seed: 33 },
      }));
      tp.parameters.get('warmth')!.value = t.warmth;
      tp.parameters.get('crackle')!.value = t.crackle;
      tp.connect(hs);
      head.connect(tp);
      setWarm = v => tp.parameters.get('warmth')!.setTargetAtTime(v, ctx.currentTime, 0.015);
      setCrackle = v => tp.parameters.get('crackle')!.setValueAtTime(v, ctx.currentTime);
    } else {
      const pre = gain(0.5), sh = shaper(CURVES.warm(t.warmth), '4x');
      pre.connect(sh); sh.connect(hs);
      head.connect(pre);
      const cr = add(new AudioBufferSourceNode(ctx, { buffer: getCrackle(ctx.sampleRate), loop: true }));
      const crHp = biquad('highpass', 220), crG = gain(crackleGain(t.crackle));
      cr.connect(crHp); crHp.connect(crG); crG.connect(sum);
      startables.push(cr);
      setWarm = v => { sh.curve = CURVES.warm(v); };
      setCrackle = v => glide(crG.gain, crackleGain(v));
    }
    hs.connect(ls); ls.connect(dc); dc.connect(wob); wob.connect(sum);
    head = sum;
    const wow = add(new OscillatorNode(ctx, { type: 'sine', frequency: 0.55 })), wowG = gain(t.wobble * 0.0016);
    const flt = add(new OscillatorNode(ctx, { type: 'sine', frequency: 6.3 })), fltG = gain(t.wobble * 0.00011);
    wow.connect(wowG); wowG.connect(wob.delayTime); flt.connect(fltG); fltG.connect(wob.delayTime);
    startables.push(wow, flt);
    setters['fx.tape.warmth'] = v => { setWarm(v); glide(hs.gain, -v * 6); glide(ls.gain, v * 2.5); };
    setters['fx.tape.wobble'] = v => { glide(wowG.gain, v * 0.0016, 0.05); glide(fltG.gain, v * 0.00011, 0.05); };
    setters['fx.tape.crackle'] = v => setCrackle(v);
  }

  /* --- 06 SUB (75-Hz-Fundament + Soft-Clipper) --- */
  if (fx.sub.on) {
    const pk = biquad('peaking', 75, 0.9, fx.sub.amount * 12), pre = gain(0.5), sh = shaper(CURVES.soft(fx.sub.clip), '4x');
    pk.connect(pre); pre.connect(sh); chain(pk, sh);
    setters['fx.sub.amount'] = v => glide(pk.gain, v * 12);
    setters['fx.sub.clip'] = v => { sh.curve = CURVES.soft(v); };
  }

  /* --- 03 PUNCH (SP-303-Style Pump-Kompressor, parallel) --- */
  if (fx.punch.on) {
    const p = fx.punch, pp = punchParams(p.punch);
    const inp = gain(1), out = gain(1), dly = delay(0.006), dry = gain(1 - p.mix), wet = gain(p.mix), mk = gain(pp.makeup);
    const comp = add(new DynamicsCompressorNode(ctx, { threshold: pp.threshold, knee: pp.knee, ratio: pp.ratio, attack: pp.attack, release: pp.release }));
    inp.connect(dly); dly.connect(dry); dry.connect(out);       // Dry: 6 ms Laufzeitausgleich (Kompressor-Lookahead)
    inp.connect(comp); comp.connect(mk); mk.connect(wet); wet.connect(out);
    chain(inp, out);
    setters['fx.punch.punch'] = v => {
      const q = punchParams(v);
      glide(comp.threshold, q.threshold); glide(comp.ratio, q.ratio); glide(comp.knee, q.knee);
      glide(comp.attack, q.attack); glide(comp.release, q.release); glide(mk.gain, q.makeup);
    };
    setters['fx.punch.mix'] = v => { glide(dry.gain, 1 - v); glide(wet.gain, v); };
  }

  /* --- 07 CHORUS (Juno-Style: BBD-Tiefpass, gegenphasige Dreieck-LFOs) --- */
  if (fx.chorus.on) {
    const c = fx.chorus, inp = gain(1), out = gain(1), dry = gain(1);
    const mono = gain(1, { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    const bbd = biquad('lowpass', 7500), dL = delay(0.0068), dR = delay(0.0068);
    const mrg = add(new ChannelMergerNode(ctx, { numberOfInputs: 2 })), wet = gain(chorusWet(c.depth));
    const lfo = add(new OscillatorNode(ctx, { type: 'triangle', frequency: c.rate })), mL = gain(chorusMod(c.depth)), mR = gain(-chorusMod(c.depth));
    inp.connect(dry); dry.connect(out);
    inp.connect(mono); mono.connect(bbd); bbd.connect(dL); bbd.connect(dR);
    dL.connect(mrg, 0, 0); dR.connect(mrg, 0, 1); mrg.connect(wet); wet.connect(out);
    lfo.connect(mL); lfo.connect(mR); mL.connect(dL.delayTime); mR.connect(dR.delayTime);
    startables.push(lfo); chain(inp, out);
    setters['fx.chorus.depth'] = v => { glide(mL.gain, chorusMod(v)); glide(mR.gain, -chorusMod(v)); glide(wet.gain, chorusWet(v)); };
    setters['fx.chorus.rate'] = v => glide(lfo.frequency, v);
  }

  /* --- 08 SPACE (prozeduraler Vintage-Hall + Tape-Delay) --- */
  if (fx.space.on) {
    const s = fx.space, inp = gain(1), out = gain(1);
    inp.connect(out);
    const conv = add(new ConvolverNode(ctx, { buffer: getIR(ctx.sampleRate, s.size) })), rv = gain(s.mix * 1.6);
    inp.connect(conv); conv.connect(rv); rv.connect(out);
    const send = gain(s.delay * 0.65), dl = delay(0.27, 1), fLp = biquad('lowpass', 3200), fHp = biquad('highpass', 320), fb = gain(0.42);
    inp.connect(send); send.connect(dl); dl.connect(fLp); fLp.connect(fHp); fHp.connect(fb); fb.connect(dl); fHp.connect(out);
    chain(inp, out);
    setters['fx.space.mix'] = v => glide(rv.gain, v * 1.6);
    setters['fx.space.delay'] = v => glide(send.gain, v * 0.65);
  }

  /* --- 2×-Speed-Hack: Bandbegrenzung, damit Vorschau = K.O. II bei −12 --- */
  if (ws.speedHack) {
    const f = ws.rate * 0.215, a = biquad('lowpass', f), b = biquad('lowpass', f);
    a.connect(b); chain(a, b);
  }

  /* --- Limiter --- */
  if (ws.limiter) {
    const pre = gain(dbToGain(4)), lim = add(new DynamicsCompressorNode(ctx, { threshold: -1.5, knee: 0, ratio: 20, attack: 0.001, release: 0.06 }));
    pre.connect(lim); chain(pre, lim);
  }

  /* --- Normalisierung --- */
  const norm = gain(opts.normGain != null ? opts.normGain : 1);
  chain(norm);
  setters['norm'] = v => glide(norm.gain, v, 0.04);

  /* --- Ausgangs-Faltung auf Export-Kanalzahl --- */
  const fold = gain(1, { channelCount: outChannels(settings), channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  chain(fold);

  /* --- 01 PITCH --- */
  if (source) { const src = source; setters['fx.pitch.semis'] = v => { src.playbackRate.setValueAtTime(semisToRate(v), ctx.currentTime); }; }

  return {
    source, output: fold, rate, duration: prepared ? prepared.duration : 0, worklet: wk,
    start(when = 0, offset = 0) { for (const n of startables) { if (n === source) source.start(when, offset); else n.start(when); } },
    stop(when = 0) { for (const n of startables) { try { n.stop(when); } catch { /* bereits gestoppt */ } } },
    dispose() {
      for (const n of nodes) {
        try { n.disconnect(); } catch { /* ok */ }
        if (wk && n instanceof AudioWorkletNode) n.port.postMessage('dispose');
      }
    },
    set(path, v) { const f = setters[path]; if (!f) return false; return f(v) !== false; },
  };
}
