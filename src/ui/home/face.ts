/* =====================================================================
   STARTSEITE · Web-K.O.-II – eigene, schematische Darstellung im KO-LAB-Designsystem (kein Nachbau, kein Logo).
   Anordnung wie am Gerät: Display, Gruppentasten A–D, 12 Pads (7 8 9 / 4 5 6 / 1 2 3 / . 0 ENTER).
   Display: Status im Klartext → (nicht verbunden) Hauptaktion → Wellenform → Infozeile mit Blättern.
   Pads sind echte <button>; `touch-action: none` nur auf den Pads, Canvas bleibt pan-y (Tap-Erkennung).
   ===================================================================== */
import { effectiveTrim } from '../../audio/prepare';
import { ENGINE } from '../../audio/engine';
import { hashOf } from '../../audio/render';
import { OUTPUT } from '../../audio/output';
import { KO2 } from '../../midi/ko2Device';
import { bus, status } from '../../state/bus';
import { STATE, padOf } from '../../state/store';
import { setKind, setLabel } from '../components';
import { DEVICEUI } from '../device';
import { $, fmtBytes, pad2 } from '../dom';
import { MiniWave } from '../miniWave';
import { LIB } from './library';
import { FACE_GROUPS, H, MODE_LBL, PAD_LABELS, de, padForKey, padForNote, shortName, wrapName } from './model';
import { EDIT } from './soundEdit';
import { VOICES } from './voices';

const MB = 1048576;
const safe = (v: string) => v.toUpperCase().replace(/[<>&"]/g, '');

export const FACE = {
  padEls: [] as HTMLButtonElement[],
  wave: null as unknown as MiniWave,
  sigPads: '',
  tap: null as { x: number; y: number; id: number } | null,

  markup(): string {
    const groups = FACE_GROUPS.map((g, i) => `<button class="k2-g" data-g="${i}"><span class="led"></span>${g.key}<small></small></button>`).join('');
    const pads = PAD_LABELS.map((l, i) => `<button class="k2-pad" data-i="${i}"><span class="k2-top"><b class="k2-pl">${l}</b><span class="k2-ps"></span></span><span class="k2-pn"></span></button>`).join('');
    return `<div class="k2" aria-label="Web-K.O. II">
      <span class="k2-model">EP-133 K.O. II</span>
      <div class="k2-disp" aria-label="Display des K.O. II">
        <div class="k2-l1" id="k2L1"></div>
        <div class="k2-cta" id="k2Cta"><button class="key primary" id="k2Primary"><span class="lbl">K.O. II VERBINDEN</span></button><p class="txt" id="k2CtaTxt"></p></div>
        <canvas id="k2Wave" aria-label="Wellenform (antippen = spielen)"></canvas>
        <div class="k2-irow"><button class="k2-nav" id="homePrev" aria-label="Vorige Seite" title="Vorige Seite">◀</button><div class="k2-info" id="k2Info"></div><button class="k2-nav" id="homeNext" aria-label="Nächste Seite" title="Nächste Seite">▶</button></div>
        <div class="k2-foot"><span class="k2-page" id="homePage"></span><span class="k2-l2" id="k2L2"></span><span class="d-status" id="homeStatus">BEREIT</span></div>
        <span class="k2-mem"><i id="k2Mem"></i></span>
      </div>
      <div class="k2-sw">
        <span class="sw"><span class="sw-l">PADS</span><span class="pseg" id="homeSrc"><button data-v="lab">KO-LAB</button><button data-v="dev">K.O. II</button></span></span>
        <span class="sw" id="homeSpkBox"><span class="sw-l">TON</span><span class="pseg" id="homeSpk" title="Wo du die KO-LAB-Pads hörst (K.O. II = USB-Audio, ab OS 2.5)"><button data-v="pc">LAUTSPRECHER</button><button data-v="ko2">K.O. II</button></span></span>
      </div>
      <div class="k2-acts">
        <button class="key sm" id="k2EditTgl" aria-expanded="false" aria-controls="k2Edit"><span class="lbl">SOUND EDIT ▾</span></button>
        <span class="sp"></span>
        <button class="key sm dark" id="hwPlay" title="Abspielen (oder Wellenform antippen)" aria-label="Abspielen">▶</button>
        <button class="key sm" id="hwLoad" title="Wellenform vom K.O. II lesen">WELLENFORM</button>
        <button class="key sm" id="hwRename">UMBENENNEN</button>
        <button class="key sm" id="hwPull" title="Vom K.O. II nach KO-LAB holen" aria-label="Zurückholen">↓</button>
        <button class="key sm" id="hwDelete" title="Löschen" aria-label="Löschen">✕</button>
      </div>
      ${EDIT.markup()}
      <div class="k2-body"><div class="k2-groups" id="k2Groups">${groups}</div><div class="k2-pads" id="k2Pads">${pads}</div></div>
    </div>`;
  },

  build(): void {
    $('#k2Face').innerHTML = this.markup();
    this.padEls = [...document.querySelectorAll<HTMLButtonElement>('#k2Pads .k2-pad')];
    this.wave = new MiniWave($<HTMLCanvasElement>('#k2Wave'));

    // Pads: Drücken = Note an, Loslassen = Note aus (KEY/LEGATO). Laden (markierte Samples → Slot) per Klick.
    this.padEls.forEach((el, i) => {
      el.addEventListener('pointerdown', e => {
        if (e.button > 0 || H.loadMode()) return;
        e.preventDefault();
        try { el.setPointerCapture(e.pointerId); } catch { /* ok */ }
        el.classList.add('down'); VOICES.hit(i);
      });
      const up = () => { if (el.classList.contains('down')) { el.classList.remove('down'); VOICES.release(i); } };
      (['pointerup', 'pointercancel', 'lostpointercapture'] as const).forEach(t => el.addEventListener(t, up));
      el.addEventListener('click', e => {
        if (H.loadMode()) { void LIB.touchLoad(i); return; }
        if (e.detail === 0) { VOICES.hit(i); setTimeout(() => VOICES.release(i), 160); }   // Tastatur-Klick auf fokussiertem Pad
      });
      el.addEventListener('contextmenu', e => e.preventDefault());
      el.addEventListener('dragover', e => { if (LIB.dropOk(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; el.classList.add('drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => { el.classList.remove('drop'); if (!LIB.dropOk(e)) return; e.preventDefault(); e.stopPropagation(); void LIB.onPadDrop(i, e.dataTransfer!); });
    });
    $('#k2Groups').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-g]'); if (!b) return;
      H.group = +b.dataset.g!; H.page = 0;
      try { localStorage.setItem('kolab.home.group', String(H.group)); } catch { /* ok */ }
      if (H.src !== 'dev') {
        if (H.live()) { H.src = 'dev'; H.srcPicked = true; }
        else status('GRUPPEN A–D = SLOT-BÄNKE AUF DEM K.O. II · ERST VERBINDEN', 'err', 3500);
      }
      bus.dirty = true;
    });
    $('#k2Primary').addEventListener('click', () => {
      if (!H.live()) { if (KO2.state !== 'connecting') void DEVICEUI.connect(); return; }
      if (DEVICEUI.src.set.size) void DEVICEUI.upload(); else LIB.startLoad();
    });
    $('#homeSrc').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const v = b.dataset.v as 'lab' | 'dev';
      if (v === 'dev' && !H.live()) { status('PADS: K.O. II BRAUCHT EINE VERBINDUNG', 'err', 3500); return; }
      H.src = v; H.srcPicked = true; bus.dirty = true;
    });
    $('#homeSpk').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      if (b.dataset.v === 'pc') void OUTPUT.choose('').then(() => { bus.dirty = true; });
      else if (!this.spkKo2()) void DEVICEUI.toggleAudioOut();
    });
    $('#homePrev').addEventListener('click', () => H.turn(-1));
    $('#homeNext').addEventListener('click', () => H.turn(1));

    // Display: Wellenform antippen = spielen (Canvas bleibt pan-y, nur Tap-Erkennung)
    const cv = this.wave.cv;
    cv.addEventListener('pointerdown', e => { if (e.button > 0) return; this.tap = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    cv.addEventListener('pointerup', e => {
      const t = this.tap; this.tap = null;
      if (t && t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 12) VOICES.playSel();
    });
    cv.addEventListener('pointercancel', () => { this.tap = null; });
    $('#hwPlay').addEventListener('click', () => VOICES.playSel());
    $('#hwLoad').addEventListener('click', () => { void LIB.loadWave(); });
    $('#hwRename').addEventListener('click', () => { void LIB.renameSel(); });
    $('#hwPull').addEventListener('click', () => { if (H.sel?.kind === 'dev') void KO2.pull([H.sel.slot]); });
    $('#hwDelete').addEventListener('click', () => { void LIB.deleteSel(); });

    // Echte Pad-Drücke am Gerät: nur aufleuchten lassen, nie auslösen
    KO2.padNote = (_ch, note) => { const i = padForNote(note); if (i >= 0 && H.src === 'dev') H.flash.set(i, performance.now() + 160); };
  },

  spkKo2(): boolean { const d = OUTPUT.ko2(); return !!d && OUTPUT.active === d.deviceId; },

  /** Hauptaktion im Display: nicht verbunden → VERBINDEN; verbunden ohne Markierung → SAMPLES LADEN; markiert → (Leiste) */
  renderCta(): void {
    const st = KO2.state, live = H.live(), marked = DEVICEUI.src.set.size > 0;
    const box = $('#k2Cta'), b = $<HTMLButtonElement>('#k2Primary'), txt = $('#k2CtaTxt');
    let label = '', text = '', dis = false;
    if (!live) {
      if (st === 'connecting') { label = 'VERBINDE …'; text = 'Einen Moment …'; dis = true; }
      else if (st === 'off') { label = 'K.O. II VERBINDEN'; text = 'USB-C-Kabel anschließen, K.O. II einschalten.'; }
      else { label = 'NEU VERBINDEN'; text = KO2.msg(); }
    } else if (!marked) { label = 'SAMPLES AUF K.O. II LADEN'; text = 'In der Liste markieren, dann in freie Slots laden.'; dis = st === 'busy-op'; }
    else if (H.stacked()) {
      const plan = DEVICEUI.planNow();
      label = `${DEVICEUI.src.set.size} AUF K.O. II LADEN`; text = plan.length ? `Ab Slot ${plan[0].slot}, belegte werden übersprungen.` : 'Ab diesem Slot ist nichts mehr frei.';
      dis = st !== 'ready' || !plan.length;
    }
    box.hidden = !label;
    setKind(b, label ? 'primary' : 'secondary');
    if (!label) return;
    setLabel(b, label); b.disabled = dis;
    if (txt.textContent !== text) txt.textContent = text;
  },

  render(): void {
    const st = KO2.state, busy = st === 'busy-op', live = H.live();
    const l1 = live ? (busy ? 'ARBEITET · ' + (KO2.progress.label || '…') : KO2.headline() + ` · ${KO2.slots.length} SAMPLES`)
      : st === 'connecting' ? 'VERBINDE …' : 'K.O. II NICHT VERBUNDEN · PADS SPIELEN KO-LAB';
    if ($('#k2L1').textContent !== l1) $('#k2L1').textContent = l1;
    this.renderCta();
    const ln = KO2.lastNote && Date.now() - KO2.lastNote.t < 4000 ? KO2.lastNote : null;
    $('#k2L2').textContent = ln ? `PAD AM K.O. II · NOTE ${ln.note} · KANAL ${ln.ch}` : H.last;
    ($('#k2Mem') as HTMLElement).style.width = (KO2.slots.length ? Math.min(100, KO2.usedBytes() / (KO2.capacityMb * MB) * 100) : 0) + '%';

    // Schalter: Pad-Quelle, Tonausgabe (nur, wenn der K.O. II als USB-Audio erkannt ist)
    document.querySelectorAll<HTMLElement>('#homeSrc button').forEach(b => b.classList.toggle('on', b.dataset.v === H.src));
    ($('#homeSrc [data-v="dev"]') as HTMLButtonElement).disabled = !live;
    const spk = this.spkKo2();
    document.querySelectorAll<HTMLElement>('#homeSpk button').forEach(b => b.classList.toggle('on', (b.dataset.v === 'ko2') === spk));
    $('#homeSpkBox').hidden = !OUTPUT.supported || !OUTPUT.ko2();

    document.querySelectorAll<HTMLElement>('#k2Groups .k2-g').forEach(b => {
      const g = FACE_GROUPS[+b.dataset.g!];
      b.classList.toggle('on', H.src === 'dev' && +b.dataset.g! === H.group);
      const sm = b.querySelector('small')!; if (sm.textContent !== g.label) sm.textContent = g.label;
      b.title = `${g.label} · SLOTS ${g.from}–${g.to}`;
    });
    $('#k2Groups').classList.toggle('dim', H.src !== 'dev');
    const pg = H.src === 'lab' ? H.labPage : H.page;
    $('#homePage').textContent = H.pageLabel();
    ($('#homePrev') as HTMLButtonElement).disabled = pg <= 0;
    ($('#homeNext') as HTMLButtonElement).disabled = pg >= H.pages() - 1;

    // Pads
    const lm = H.loadMode();
    const infos = this.padEls.map((_, i) => H.pad(i));
    const sig = H.src + '|' + lm + '|' + (busy ? 1 : 0) + '|' + infos.map(p => p.num + p.name + p.filled + p.valid + (p.smp ? padOf(p.smp).mode : '')).join(',') + '|' + JSON.stringify(H.sel);
    if (sig !== this.sigPads) {
      this.sigPads = sig;
      infos.forEach((p, i) => {
        const el = this.padEls[i];
        el.classList.toggle('empty', !p.filled);
        el.classList.toggle('na', !p.valid);
        el.classList.toggle('load', lm && p.valid);
        el.classList.toggle('sel', !!H.sel && (H.sel.kind === 'lab' ? !!p.smp && p.smp.id === H.sel.id : H.src === 'dev' && p.slot === H.sel.slot));
        el.disabled = !p.valid || (H.src === 'dev' && busy);
        const mode = p.smp ? padOf(p.smp).mode : 'oneshot';
        (el.querySelector('.k2-ps') as HTMLElement).textContent = p.num + (mode !== 'oneshot' ? ' · ' + MODE_LBL[mode] : '');
        (el.querySelector('.k2-pn') as HTMLElement).innerHTML = p.name ? wrapName(p.name) : p.valid ? '—' : '';
        el.title = p.filled ? `${p.num} · ${p.name}` : H.src === 'dev' && p.valid ? `SLOT ${p.slot} · LEER · SAMPLE HIERHER ZIEHEN` : '';
      });
      const lh = $('#homeLoadHint');
      lh.textContent = lm ? `${DEVICEUI.src.set.size} markiert – Pad antippen, um in diesen Slot zu laden.` : '';
      lh.hidden = !lm;
    }
    if (H.src === 'lab') VOICES.prerender(infos, EDIT.smp());
    EDIT.sync();
    this.renderInfo();
    this.fitPads();
  },

  /** Zwei Spalten: Pad-Höhe so wählen, dass Display + 12 Pads ohne Scrollen ins Fenster passen (50–118 px) */
  fitPads(): void {
    const k2 = document.querySelector<HTMLElement>('.k2'); if (!k2) return;
    if (H.stacked() || !k2.offsetParent) { if (H.stacked()) k2.style.removeProperty('--padh'); return; }
    const top = $('#k2Pads').getBoundingClientRect().top + window.scrollY;
    const avail = window.innerHeight - top - 22;   // Innenabstand + Unterkante des Gehäuses
    const h = Math.max(50, Math.min(118, Math.floor((avail - 3 * 8) / 4))) + 'px';
    if (k2.style.getPropertyValue('--padh') !== h) k2.style.setProperty('--padh', h);
  },

  /** Infozeile: ORT · PAD · SLOT/NR · NAME · LÄNGE · GRÖSSE · MODUS */
  renderInfo(): void {
    const s = H.sel;
    const btn = (id: string, on: boolean) => { ($(id) as HTMLButtonElement).disabled = !on; };
    const show = (id: string, on: boolean) => { ($(id) as HTMLElement).hidden = !on; };
    const can = KO2.state === 'ready';
    this.wave.marks = null;
    const pad = H.padLabelOf(s), padTxt = pad ? `<span>PAD ${pad}</span>` : '';
    if (!s) {
      $('#k2Info').innerHTML = '<span>KEIN SOUND GEWÄHLT · PAD ANTIPPEN</span>';
      this.wave.set('none', null, 'PAD ANTIPPEN ODER IN DER LISTE WÄHLEN');
      ['#hwPlay', '#hwRename', '#hwPull', '#hwDelete'].forEach(id => btn(id, false));
      show('#hwLoad', false); show('#hwPull', false);
      return;
    }
    if (s.kind === 'lab') {
      const i = STATE.samples.findIndex(x => x.id === s.id), smp = STATE.samples[i];
      const r = VOICES.renders.get(s.id), b = r?.buf, p = padOf(smp);
      if (!r || r.hash !== hashOf(smp)) VOICES.prerender([], smp);
      const t = effectiveTrim(smp), n = smp.buffer.length;
      $('#k2Info').innerHTML = `<b class="loc">KO-LAB</b>${padTxt}<span class="sl">#${pad2(i + 1)}</span><span class="nm">${safe(smp.name)}</span>`
        + (b ? `<span>${de(b.duration, 2)} S</span><span>${fmtBytes(b.length * b.numberOfChannels * 2 + 44)}</span>` : '<span>RENDER …</span>')
        + `<span class="md">${MODE_LBL[p.mode]}</span>`;
      this.wave.set('lab' + s.id, Array.from({ length: smp.buffer.numberOfChannels }, (_, c) => smp.buffer.getChannelData(c)));
      this.wave.marks = { a: t.s / n, b: t.e / n };
      btn('#hwPlay', true); btn('#hwRename', true); btn('#hwDelete', true);
      show('#hwLoad', false); show('#hwPull', false);
      return;
    }
    const occ = KO2.occupied(s.slot), w = KO2.wave(s.slot);
    show('#hwPull', true);
    if (!occ) {
      $('#k2Info').innerHTML = `<b class="loc">K.O. II</b>${padTxt}<span class="sl">SLOT ${s.slot}</span><span class="nm">LEER</span>`;
      this.wave.set('dev-empty' + s.slot, null, 'SLOT LEER · SAMPLE AUF DAS PAD ZIEHEN');
      ['#hwPlay', '#hwRename', '#hwPull', '#hwDelete'].forEach(id => btn(id, false));
      show('#hwLoad', false);
      return;
    }
    const b = w?.buf, sec = DEVICEUI.slotSec(s.slot, occ.bytes);
    $('#k2Info').innerHTML = `<b class="loc">K.O. II</b>${padTxt}<span class="sl">SLOT ${s.slot}</span><span class="nm">${safe(shortName(occ.name || '—'))}</span>`
      + (sec != null ? `<span>${de(sec, 2)} S</span>` : '') + `<span>${fmtBytes(occ.bytes)}</span>`
      + (b ? `<span>${de(b.sampleRate / 1000, 1)} KHZ · ${b.numberOfChannels === 2 ? 'STEREO' : 'MONO'}</span>` : '');
    this.wave.set('dev' + s.slot + ':' + occ.bytes + ':' + (b ? 1 : 0), b ? Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)) : null,
      KO2.state === 'busy-op' && /WELLENFORM/.test(KO2.progress.label) ? `LESE … ${Math.round(KO2.progress.frac * 100)} %` : 'WELLENFORM NOCH NICHT GELADEN');
    show('#hwLoad', !b);
    btn('#hwLoad', can); btn('#hwPlay', can); btn('#hwRename', can); btn('#hwPull', can); btn('#hwDelete', can);
  },

  /** Jeder Frame im Tab K.O. II: Wellenform + Abspielposition, Pad-Blitzen */
  frame(): void {
    const now = performance.now();
    let pos: number | null = null;
    const s = H.sel;
    if (s?.kind === 'lab' && ENGINE.ctx) {
      const smp = STATE.samples.find(x => x.id === s.id);
      if (smp) {
        const t = effectiveTrim(smp), n = smp.buffer.length, trimSec = (t.e - t.s) / smp.buffer.sampleRate;
        for (const v of VOICES.voices.values()) {
          if (v.id !== s.id || v.ended) continue;
          const el = (ENGINE.ctx.currentTime - v.t0) * v.rate;
          if (el >= 0 && el <= trimSec) pos = (t.s + el / trimSec * (t.e - t.s)) / n;
        }
      }
    } else if (s?.kind === 'dev' && VOICES.devPlay && VOICES.devPlay.slot === s.slot) {
      const p = (now - VOICES.devPlay.t0) / VOICES.devPlay.dur;
      if (p <= 1) pos = Math.max(0, p); else VOICES.devPlay = null;
    }
    this.wave.draw(pos);
    this.padEls.forEach((el, i) => {
      const f = H.flash.get(i), on = !!f && f > now;
      if (f && !on) H.flash.delete(i);
      if (el.classList.contains('hit') !== on) el.classList.toggle('hit', on);
    });
    if (KO2.lastNote && Date.now() - KO2.lastNote.t > 4000 && $('#k2L2').textContent!.startsWith('PAD AM K.O. II')) bus.dirty = true;
  },

  /** Tastatur: 1–9, 0, „.“/„,“, Enter spielen die gleichnamigen Pads (keyup = loslassen) */
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') { const a = document.activeElement; if (a && a !== document.body && a.closest('button,summary,a')) return false; }
    const i = padForKey(e.key);
    if (i < 0) return false;
    e.preventDefault();
    if (!e.repeat) { VOICES.hit(i); this.padEls[i]?.classList.add('down'); }
    return true;
  },
  keyUp(e: KeyboardEvent): void {
    const i = padForKey(e.key);
    if (i < 0) return;
    this.padEls[i]?.classList.remove('down');
    VOICES.release(i);
  },
};
