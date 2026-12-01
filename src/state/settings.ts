/* =====================================================================
   SETTINGS – Datenmodell für Werkstatt + FX-Rack (pro Sample)
   ===================================================================== */

export const KO = {
  MEMORY_BYTES: 64 * 1024 * 1024,
  NORM_TARGET_DB: -0.3,
  FADE_MS: 3,
} as const;

/** Web-Audio-LP/HP-Q wird in dB angegeben → −3.01 dB = Butterworth */
export const BUTTER = -3.0103;

export type Channel = 'stereo' | 'mono' | 'left' | 'right' | 'bassmono';

export interface WorkshopSettings {
  autoTrim: boolean;
  thresholdDb: number;
  fades: boolean;
  channel: Channel;
  normalize: boolean;
  limiter: boolean;
  speedHack: boolean;
  rate: number;
}

export interface FxSettings {
  pitch: { on: boolean; semis: number };
  sculpt: { on: boolean; hp: number; lp: number };
  punch: { on: boolean; punch: number; mix: number };
  crunch: { on: boolean; drive: number; bits: number; rate: number };
  tape: { on: boolean; warmth: number; wobble: number; crackle: number };
  sub: { on: boolean; amount: number; clip: number };
  chorus: { on: boolean; depth: number; rate: number };
  space: { on: boolean; size: number; mix: number; delay: number };
}
export type FxId = keyof FxSettings;

export interface Settings {
  workshop: WorkshopSettings;
  fx: FxSettings;
}

/** Rekursiv-optionales Patch-Objekt (Presets) */
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export const INIT_SETTINGS: Settings = {
  workshop: { autoTrim: true, thresholdDb: -48, fades: true, channel: 'stereo', normalize: true, limiter: false, speedHack: false, rate: 46875 },
  fx: {
    pitch: { on: false, semis: 0 },
    sculpt: { on: false, hp: 20, lp: 20000 },
    punch: { on: false, punch: 0.5, mix: 0.6 },
    crunch: { on: false, drive: 0.25, bits: 12, rate: 32000 },
    tape: { on: false, warmth: 0.4, wobble: 0.2, crackle: 0.15 },
    sub: { on: false, amount: 0.5, clip: 0.3 },
    chorus: { on: false, depth: 0.5, rate: 0.5 },
    space: { on: false, size: 1.4, mix: 0.2, delay: 0 },
  },
};

export const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

export const getPath = (o: unknown, p: string): Loose =>
  p.split('.').reduce<Loose>((a, k) => (a == null ? a : a[k]), o);

export function setPath(o: unknown, p: string, v: unknown): void {
  const ks = p.split('.');
  let a: Loose = o;
  for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]];
  a[ks[ks.length - 1]] = v;
}

export function deepMerge<T>(t: T, s: unknown): T {
  const src = (s || {}) as Record<string, unknown>;
  const tgt = t as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      tgt[k] = tgt[k] && typeof tgt[k] === 'object' ? tgt[k] : {};
      deepMerge(tgt[k], v);
    } else tgt[k] = v;
  }
  return t;
}

export const outChannels = (s: Settings): number => (['mono', 'left', 'right'].includes(s.workshop.channel) ? 1 : 2);

export function tailSeconds(s: Settings): number {
  let t = 0.06;
  if (s.fx.space.on) t += s.fx.space.size + 0.15 + (s.fx.space.delay > 0.005 ? 1.6 : 0);
  return t;
}
