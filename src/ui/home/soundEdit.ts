/* =====================================================================
   STARTSEITE · SOUND EDIT (Runde 8, eingeklappt ab Runde 9)
   Wiedergabe-Parameter der KO-LAB-Pads (Sample.pad) + IN/OUT = Sample-Trim (geht in Export und Upload).
   Für Slots auf dem K.O. II ausgegraut: deren Pad-Parameter liegen im Projekt (spätere Runde).
   ===================================================================== */
import { effectiveTrim } from '../../audio/prepare';
import { bus } from '../../state/bus';
import { STATE, padOf, type PadParams, type PlayMode, type Sample } from '../../state/store';
import { $ } from '../dom';
import { Knob } from '../knob';
import { H } from './model';

type KnobKey = 'vol' | 'pitch' | 'attack' | 'release' | 'pan' | 'in' | 'out';
const PREF = 'kolab.home.edit';

export const EDIT = {
  knobs: {} as Record<KnobKey, Knob>,
  sig: '',
  open: false,

  markup(): string {
    return `<div class="k2-edit" id="k2Edit">
      <div class="k2-edit-h"><div class="pseg" id="k2Mode"><button data-v="oneshot">ONESHOT</button><button data-v="key">KEY</button><button data-v="legato">LEGATO</button></div>
        <p class="txt" id="k2EditHint"></p></div>
      <div class="k2-knobs" id="k2Knobs"></div>
    </div>`;
  },

  build(): void {
    const box = $('#k2Knobs');
    const mk = (key: KnobKey, def: ConstructorParameters<typeof Knob>[0]) => { const k = new Knob(def); this.knobs[key] = k; box.appendChild(k.el); };
    const setP = (f: (p: PadParams) => void) => { const s = this.smp(); if (s) { f(padOf(s)); bus.dirty = true; } };
    const sgn = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '±');
    mk('vol', { label: 'VOL', min: -24, max: 6, step: 0.5, def: 0, main: true, fmt: v => sgn(v) + Math.abs(v).toFixed(1) + ' DB', onChange: v => setP(p => { p.vol = v; }) });
    mk('pitch', { label: 'PITCH', min: -12, max: 12, step: 1, def: 0, bipolar: true, fmt: v => sgn(v) + Math.abs(v) + ' HT', onChange: v => setP(p => { p.pitch = v; }) });
    mk('attack', { label: 'ATTACK', min: 0, max: 1000, step: 1, def: 0, fmt: v => Math.round(v) + ' MS', onChange: v => setP(p => { p.attack = v; }) });
    mk('release', { label: 'RELEASE', min: 0, max: 2000, step: 1, def: 40, fmt: v => Math.round(v) + ' MS', onChange: v => setP(p => { p.release = v; }) });
    mk('pan', { label: 'PAN', min: -1, max: 1, step: 0.02, def: 0, bipolar: true, fmt: v => Math.abs(v) < 0.01 ? 'MITTE' : (v < 0 ? 'L ' : 'R ') + Math.round(Math.abs(v) * 100), onChange: v => setP(p => { p.pan = v; }) });
    mk('in', { label: 'IN', min: 0, max: 100, step: 0.1, def: 0, fmt: v => v.toFixed(1) + ' %', onChange: v => this.setTrim('in', v) });
    mk('out', { label: 'OUT', min: 0, max: 100, step: 0.1, def: 100, fmt: v => v.toFixed(1) + ' %', onChange: v => this.setTrim('out', v) });
    $('#k2Mode').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const s = this.smp(); if (!s) return;
      padOf(s).mode = b.dataset.v as PlayMode; bus.dirty = true;
    });
    $('#k2EditTgl').addEventListener('click', () => this.setOpen(!this.open, true));
    // Standard: eingeklappt; offen, wenn die Startseite breit (≥ 1100 px) und hoch genug ist – gemerkte Wahl gewinnt
    let pref: string | null = null;
    try { pref = localStorage.getItem(PREF); } catch { /* ok */ }
    const wide = ($('#home').getBoundingClientRect().width || window.innerWidth) >= 1100 && window.innerHeight >= 860;
    this.setOpen(pref != null ? pref === '1' : wide, false);
  },

  setOpen(on: boolean, save: boolean): void {
    this.open = on;
    $('#k2Edit').hidden = !on;
    $('.k2').classList.toggle('edit-open', on);
    const t = $('#k2EditTgl'); t.classList.toggle('on', on); t.setAttribute('aria-expanded', String(on));
    t.querySelector('.lbl')!.textContent = on ? 'SOUND EDIT ▴' : 'SOUND EDIT ▾';
    if (save) try { localStorage.setItem(PREF, on ? '1' : '0'); } catch { /* ok */ }
    bus.dirty = true;   // Pad-Höhe neu anpassen
  },

  smp(): Sample | null { const s = H.sel; return s && s.kind === 'lab' ? STATE.samples.find(x => x.id === s.id) || null : null; },

  /** IN/OUT = Sample-Trim (wie SOUND EDIT am Gerät): schaltet Auto-Trim für dieses Sample ab, fließt in Export/Upload */
  setTrim(which: 'in' | 'out', pct: number): void {
    const smp = this.smp(); if (!smp) return;
    const n = smp.buffer.length, cur = effectiveTrim(smp), minLen = Math.round(smp.buffer.sampleRate * 0.005);
    let s = cur.s, e = cur.e;
    if (which === 'in') s = Math.max(0, Math.min(e - minLen, Math.round(pct / 100 * n)));
    else e = Math.min(n, Math.max(s + minLen, Math.round(pct / 100 * n)));
    smp.settings.workshop.autoTrim = false;
    smp.manualTrim = { s, e };
    bus.dirty = true; bus.waveDirty = true;
  },

  sync(): void {
    const smp = this.smp();
    const t = smp ? effectiveTrim(smp) : null;
    const p = smp ? padOf(smp) : null;
    const sig = smp && t ? `${smp.id}|${JSON.stringify(p)}|${t.s}|${t.e}` : 'none' + (H.sel?.kind || '');
    if (sig === this.sig) return;
    this.sig = sig;
    $('#k2Edit').classList.toggle('off', !smp);
    document.querySelectorAll<HTMLElement>('#k2Mode button').forEach(b => b.classList.toggle('on', !!p && b.dataset.v === p.mode));
    $('#k2EditHint').textContent = smp
      ? 'Gilt für die KO-LAB-Pads. IN/OUT wird beim Laden auf den K.O. II mitgenommen.'
      : H.sel?.kind === 'dev' ? 'Sounds auf dem K.O. II stellst du direkt am K.O. II ein (folgt hier später).' : 'Pad antippen, um seinen Sound einzustellen.';
    if (!p || !t || !smp) return;
    this.knobs.vol.set(p.vol); this.knobs.pitch.set(p.pitch); this.knobs.attack.set(p.attack);
    this.knobs.release.set(p.release); this.knobs.pan.set(p.pan);
    this.knobs.in.set(t.s / smp.buffer.length * 100); this.knobs.out.set(t.e / smp.buffer.length * 100);
  },
};
