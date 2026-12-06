/* =====================================================================
   STARTSEITE · Onboarding beim ersten Start (kein Modal)
   Drei Hinweis-Karten nacheinander direkt am Element (Pfeil zeigt hin), danach einmalig die vier
   Ablauf-Kacheln unter dem Gerät. `?` startet die Tour erneut. Merker: kolab.onboarded, kolab.tiles.
   ===================================================================== */
import { setTab } from '../actions';
import { $ } from '../dom';
import { PLAY } from '../play';
import { LIB } from './library';
import { VOICES } from './voices';

interface Step { target: () => HTMLElement; text: string; autoOnHit?: boolean }
const STEPS: Step[] = [
  { target: () => $('#k2Pads'), text: 'Tipp die Pads – das ist dein Starter-Kit.', autoOnHit: true },
  { target: () => $('#homeLib'), text: 'Zieh eigene Sounds hierher oder nimm sie unter AUFNEHMEN auf.' },
  { target: () => $('#statusPill'), text: 'Schließ deinen K.O. II an und lade Sounds direkt in seine Slots.' },
];
const TILES = [
  { go: 'prep', t: 'VORBEREITEN', d: 'Trim, FX-Rack, Chopper' },
  { go: 'play', t: 'SPIELEN', d: 'Pads, Keys, 16-Step-Sequencer' },
  { go: 'mic', t: 'AUFNEHMEN', d: 'Mikrofon, Hum → Melodie, Resample' },
  { go: 'lib', t: 'ÜBERTRAGEN', d: 'Freie Slots, Mehrfachauswahl, 32/26,25 kHz · Kits bald' },
];
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ok */ } };

export const TOUR = {
  step: -1,
  card: null as HTMLDivElement | null,

  build(): void {
    this.tiles($('#homeTiles'), true);
    this.renderTiles();
    VOICES.onHit = () => { if (this.step === 0) setTimeout(() => this.next(), 250); };
    window.addEventListener('resize', () => this.place());
    if (get('kolab.onboarded') !== '1') setTimeout(() => this.start(), 600);
  },

  /** Vier Ablauf-Kacheln (Startseite und Hilfe); `closable` = mit Satz darüber und ✕ */
  tiles(box: HTMLElement, closable = false, after?: () => void): void {
    box.innerHTML = (closable ? '<div class="tiles-h"><p class="txt"><b>Alles aus dem Sample-Tool – plus eine komplette Werkstatt.</b></p><button class="icon-btn" data-x title="Ausblenden" aria-label="Ausblenden">✕</button></div>' : '')
      + `<div class="tiles">${TILES.map(x => `<button class="tile" data-go="${x.go}"><b>${x.t}</b><span>${x.d}</span></button>`).join('')}</div>`;
    box.addEventListener('click', e => {
      const t = e.target as Element;
      if (t.closest('[data-x]')) { set('kolab.tiles', '0'); this.renderTiles(); return; }
      const b = t.closest<HTMLElement>('[data-go]'); if (!b) return;
      after?.();
      this.go(b.dataset.go!);
    });
  },
  renderTiles(): void { $('#homeTiles').hidden = !(get('kolab.onboarded') === '1' && get('kolab.tiles') !== '0'); },
  go(where: string): void {
    if (where === 'lib') { setTab('ko2'); LIB.setView('lab'); setTimeout(() => $('#homeLib').scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); return; }
    if (where === 'play') { PLAY.st.mode = 'pads'; PLAY.save(); setTab('play'); PLAY.refresh(); }
    else setTab(where as 'prep' | 'mic');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  start(): void { setTab('ko2'); this.show(0); },
  next(): void { if (this.step < 0) return; if (this.step + 1 < STEPS.length) this.show(this.step + 1); else this.finish(); },
  finish(): void {
    this.step = -1; this.card?.remove(); this.card = null;
    if (get('kolab.onboarded') !== '1') { set('kolab.onboarded', '1'); set('kolab.tiles', '1'); }
    this.renderTiles();
  },

  show(i: number): void {
    this.step = i;
    this.card?.remove();
    const c = this.card = document.createElement('div');
    c.className = 'coach'; c.setAttribute('role', 'status');
    c.innerHTML = `<div class="step">${i + 1} / ${STEPS.length}</div><p>${STEPS[i].text}</p><div class="acts"><button class="key ghost" data-skip>ÜBERSPRINGEN</button><button class="key" data-next>${i + 1 < STEPS.length ? 'WEITER' : 'FERTIG'}</button></div>`;
    c.querySelector('[data-skip]')!.addEventListener('click', () => this.finish());
    c.querySelector('[data-next]')!.addEventListener('click', () => this.next());
    document.body.appendChild(c);
    this.place();
  },

  /** Karte neben das Ziel setzen: rechts, wenn Platz ist, sonst darunter, sonst darüber (Seitenkoordinaten) */
  place(): void {
    const c = this.card; if (!c || this.step < 0) return;
    const r = STEPS[this.step].target().getBoundingClientRect(), cw = c.offsetWidth, ch = c.offsetHeight, vw = document.documentElement.clientWidth;
    const sx = window.scrollX, sy = window.scrollY, gap = 12;
    let side: string, x: number, y: number;
    if (r.right + gap + cw <= vw - 8 && r.width < vw * 0.6) { side = 'right'; x = r.right + gap; y = r.top + Math.min(24, r.height / 2 - 20); }
    else if (r.top - ch - gap > 8 && r.bottom > window.innerHeight * 0.7) { side = 'above'; x = r.left; y = r.top - ch - gap; }
    else { side = 'below'; x = r.left + Math.min(40, r.width / 2) - 24; y = r.bottom + gap; }
    x = Math.max(8, Math.min(vw - cw - 8, x));
    c.dataset.side = side;
    c.style.left = (x + sx) + 'px'; c.style.top = (y + sy) + 'px';
    c.style.setProperty('--ax', Math.max(12, Math.min(cw - 24, r.left + Math.min(r.width / 2, 40) - x)) + 'px');
    c.style.setProperty('--ay', Math.max(12, Math.min(ch - 24, r.top + Math.min(r.height / 2, 30) - y)) + 'px');
  },
};
