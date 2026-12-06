/* =====================================================================
   STARTSEITE „K.O. II“ (Runde 7)
   Links KO-LAB-Bibliothek · Mitte Web-K.O.-II · Rechts Gerät (beides aus device.ts, nicht doppelt)
   Fuß: Wellenform + Infozeile des ausgewählten Samples (KO-LAB oder Geräteslot).
   Pad-Quelle KO-LAB spielt den GERENDERTEN Klang (renderSample = exakt der Export, Shared-DSP-Regel),
   Pad-Quelle GERÄT spielt per KO2.audition am K.O. II. Projekte werden nie angefasst.
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { hashOf, renderSample } from '../audio/render';
import { KO2 } from '../midi/ko2Device';
import { bus, status } from '../state/bus';
import { STATE, type Sample } from '../state/store';
import { importFiles, loadStarterKit, removeSample, setTab } from './actions';
import { DEVICEUI } from './device';
import { $, fmtBytes, pad2 } from './dom';
import { FACE_GROUPS, PAD_LABELS, faceMarkup, padForKey, padForNote } from './ko2Face';
import { MiniWave } from './miniWave';
import { PLAY } from './play';

type Src = 'lab' | 'dev';
type Sel = { kind: 'lab'; id: number } | { kind: 'dev'; slot: number } | null;
interface LabRender { hash: string; buf: AudioBuffer }
interface PadInfo { slot: number; smp: Sample | null; filled: boolean; num: string; name: string; valid: boolean }

const MIME_SMP = 'application/x-kolab-samples';
const MIME_SLOT = 'application/x-kolab-slots';
const MB = 1048576;
const de = (n: number, d: number) => n.toFixed(d).replace('.', ',');
const shortName = (n: string) => n.replace(/\.pcm$/i, '');

export const HOME = {
  src: 'lab' as Src,
  srcPicked: false,
  group: 3,
  page: 0,
  labPage: 0,
  sel: null as Sel,
  renders: new Map<number, LabRender>(),
  pending: new Map<string, Promise<LabRender | null>>(),
  voices: new Map<number, { src: AudioBufferSourceNode; t0: number; dur: number; id: number }>(),
  devPlay: null as { slot: number; t0: number; dur: number } | null,
  flash: new Map<number, number>(),
  last: '',
  wave: null as unknown as MiniWave,
  padEls: [] as HTMLButtonElement[],
  sigPads: '',
  sigPre: '',
  tap: null as { x: number; y: number; id: number } | null,

  build(): void {
    $('#k2Face').innerHTML = faceMarkup();
    this.padEls = [...document.querySelectorAll<HTMLButtonElement>('#k2Pads .k2-pad')];
    this.wave = new MiniWave($<HTMLCanvasElement>('#homeWave'));
    try { this.group = Math.max(0, Math.min(3, Number(localStorage.getItem('kolab.home.group') ?? 3))); } catch { /* ok */ }

    // Pads: Spielen sofort beim Drücken; Laden (markierte Samples → Slot) per Klick mit Rückfrage
    this.padEls.forEach((el, i) => {
      el.addEventListener('pointerdown', e => {
        if (e.button > 0 || this.loadMode()) return;
        e.preventDefault(); el.classList.add('down'); this.hit(i);
      });
      (['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const).forEach(t => el.addEventListener(t, () => el.classList.remove('down')));
      el.addEventListener('click', e => {
        if (this.loadMode()) { void this.touchLoad(i); return; }
        if (e.detail === 0) this.hit(i);      // Tastatur (Enter/Leertaste auf dem fokussierten Pad)
      });
      el.addEventListener('contextmenu', e => e.preventDefault());
      el.addEventListener('dragover', e => { if (this.dropOk(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; el.classList.add('drop'); } });
      el.addEventListener('dragleave', () => el.classList.remove('drop'));
      el.addEventListener('drop', e => { el.classList.remove('drop'); if (!this.dropOk(e)) return; e.preventDefault(); e.stopPropagation(); void this.onPadDrop(i, e.dataTransfer!); });
    });
    $('#k2Groups').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-g]'); if (!b) return;
      this.group = +b.dataset.g!; this.page = 0;
      try { localStorage.setItem('kolab.home.group', String(this.group)); } catch { /* ok */ }
      if (this.src !== 'dev') {
        if (this.live()) { this.src = 'dev'; this.srcPicked = true; }
        else status('GRUPPEN A–D = SLOT-BÄNKE AUF DEM GERÄT · ERST VERBINDEN', 'err', 3500);
      }
      bus.dirty = true;
    });
    $('#k2Disp').addEventListener('click', () => {
      if (KO2.state === 'ready' || KO2.state === 'busy-op' || KO2.state === 'connecting') return;
      void DEVICEUI.connect();
    });
    $('#homeSrc').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const v = b.dataset.v as Src;
      if (v === 'dev' && !this.live()) { status('PADS: GERÄT BRAUCHT EINE VERBINDUNG · DISPLAY ANTIPPEN = VERBINDEN', 'err', 3500); return; }
      this.src = v; this.srcPicked = true; bus.dirty = true;
    });
    $('#homeKit').addEventListener('click', () => { void loadStarterKit(); });
    $('#homeImport').addEventListener('click', () => $<HTMLInputElement>('#fileIn').click());
    $('#homePrev').addEventListener('click', () => this.turn(-1));
    $('#homeNext').addEventListener('click', () => this.turn(1));

    // Fuß: Wellenform + Aktionen
    const cv = this.wave.cv;
    cv.addEventListener('pointerdown', e => { if (e.button > 0) return; this.tap = { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    cv.addEventListener('pointerup', e => {
      const t = this.tap; this.tap = null;
      if (t && t.id === e.pointerId && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 12) this.playSel();
    });
    cv.addEventListener('pointercancel', () => { this.tap = null; });
    $('#hwPlay').addEventListener('click', () => this.playSel());
    $('#hwLoad').addEventListener('click', () => { void this.loadWave(); });
    $('#hwRename').addEventListener('click', () => { void this.renameSel(); });
    $('#hwPull').addEventListener('click', () => { if (this.sel?.kind === 'dev') void KO2.pull([this.sel.slot]); });
    $('#hwDelete').addEventListener('click', () => { void this.deleteSel(); });

    // Auswahl aus den Listen links/rechts → Fuß; Doppelklick auf Geräteslot = umbenennen (wie im Sample-Tool)
    $('#koSrc').addEventListener('click', e => { const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-id]'); if (r) { this.sel = { kind: 'lab', id: +r.dataset.id! }; bus.dirty = true; } });
    $('#koSlots').addEventListener('click', e => {
      if ((e.target as Element).closest('[data-play]')) return;
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (r) { this.sel = { kind: 'dev', slot: +r.dataset.slot! }; bus.dirty = true; }
    });
    $('#koSlots').addEventListener('dblclick', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (!r) return;
      this.sel = { kind: 'dev', slot: +r.dataset.slot! }; void this.renameSel();
    });

    // Drag & Drop: Bibliothek → Pad (Upload), Geräteslot → Bibliothek (Zurückholen)
    $('#koSrc').addEventListener('dragstart', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-id]'); if (!r || !e.dataTransfer) return;
      const id = +r.dataset.id!, ids = DEVICEUI.src.set.has(id) ? STATE.samples.filter(s => DEVICEUI.src.set.has(s.id)).map(s => s.id) : [id];
      e.dataTransfer.setData(MIME_SMP, JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'copy';
    });
    $('#koSlots').addEventListener('dragstart', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (!r || !e.dataTransfer) return;
      const slot = +r.dataset.slot!, slots = DEVICEUI.dev.set.has(slot) ? [...DEVICEUI.dev.set].sort((a, b) => a - b) : [slot];
      e.dataTransfer.setData(MIME_SLOT, JSON.stringify(slots)); e.dataTransfer.effectAllowed = 'copy';
    });
    const lib = $('#homeLib');
    lib.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes(MIME_SLOT)) { e.preventDefault(); lib.classList.add('drop'); } });
    lib.addEventListener('dragleave', e => { if (!lib.contains(e.relatedTarget as Node)) lib.classList.remove('drop'); });
    lib.addEventListener('drop', e => {
      lib.classList.remove('drop');
      const raw = e.dataTransfer?.getData(MIME_SLOT); if (!raw) return;
      e.preventDefault(); e.stopPropagation();
      const slots = (JSON.parse(raw) as number[]).filter(s => KO2.occupied(s));
      if (slots.length) void KO2.pull(slots);
    });

    // Echte Pad-Drücke am Gerät: nur aufleuchten lassen, nie auslösen
    KO2.padNote = (_ch, note) => { const i = padForNote(note); if (i >= 0 && this.src === 'dev') this.flash.set(i, performance.now() + 160); };

    // 7.4 „Kennst du – und noch viel mehr“
    let introOn = true;
    try { introOn = localStorage.getItem('kolab.home.intro') !== '0'; } catch { /* ok */ }
    this.setIntro(introOn);
    $('#homeIntroX').addEventListener('click', () => this.setIntro(false));
    $('#homeInfoBtn').addEventListener('click', () => this.setIntro(!$('#homeIntro').classList.contains('on')));
    $('#homeIntro').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-go]'); if (b) this.go(b.dataset.go!);
    });
  },

  setIntro(on: boolean): void {
    $('#homeIntro').classList.toggle('on', on);
    $('#homeInfoBtn').classList.toggle('on', on);
    try { localStorage.setItem('kolab.home.intro', on ? '1' : '0'); } catch { /* ok */ }
  },

  go(where: string): void {
    const spot: Record<string, string> = { multi: '#koSrc', free: '#koTargetBank', rate: '#koRate' };
    switch (where) {
      case 'prep': case 'chop': case 'mic': setTab(where); window.scrollTo({ top: 0, behavior: 'smooth' }); break;
      case 'pads': case 'keys': case 'seq': PLAY.st.mode = where; PLAY.save(); setTab('play'); PLAY.refresh(); window.scrollTo({ top: 0, behavior: 'smooth' }); break;
      case 'kit': void loadStarterKit(); break;
      default: if (spot[where]) $(spot[where]).scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  },

  live(): boolean { return !!KO2.client && (KO2.state === 'ready' || KO2.state === 'busy-op'); },
  /** Touch-Ersatz für Drag & Drop: Samples links markiert + Pads auf GERÄT → Pad antippen lädt */
  loadMode(): boolean { return this.src === 'dev' && this.live() && DEVICEUI.src.set.size > 0; },

  grp() { return FACE_GROUPS[this.group]; },
  pages(): number { return this.src === 'lab' ? Math.max(1, Math.ceil(STATE.samples.length / 12)) : Math.ceil((this.grp().to - this.grp().from + 1) / 12); },
  turn(d: number): void {
    if (this.src === 'lab') this.labPage = Math.max(0, Math.min(this.pages() - 1, this.labPage + d));
    else this.page = Math.max(0, Math.min(this.pages() - 1, this.page + d));
    bus.dirty = true;
  },

  pad(i: number): PadInfo {
    if (this.src === 'lab') {
      const n = this.labPage * 12 + i, smp = STATE.samples[n] || null;
      return { slot: 0, smp, filled: !!smp, num: smp ? '#' + pad2(n + 1) : '', name: smp ? smp.name : '', valid: true };
    }
    const g = this.grp(), slot = g.from + this.page * 12 + i, valid = slot <= g.to && slot <= 999;
    const occ = valid ? KO2.occupied(slot) : null;
    return { slot, smp: null, filled: !!occ, num: valid ? String(slot).padStart(3, '0') : '', name: occ ? shortName(occ.name || '') : '', valid };
  },

  /* ------------------------------------------------------------------ SPIELEN */
  hit(i: number): void {
    const p = this.pad(i);
    this.flash.set(i, performance.now() + 140);
    if (this.src === 'lab') {
      if (!p.smp) { status('LEERES PAD · LINKS SAMPLES LADEN ODER STARTER KIT', 'err', 2000); return; }
      this.sel = { kind: 'lab', id: p.smp.id };
      this.last = `PAD ${PAD_LABELS[i]} · ${p.smp.name.toUpperCase()}`;
      void this.playLab(p.smp, i);
    } else {
      if (!p.valid) return;
      this.sel = { kind: 'dev', slot: p.slot };
      if (!p.filled) { this.last = `SLOT ${p.slot} · LEER`; bus.dirty = true; return; }
      if (KO2.state === 'busy-op') { status('K.O. II BESCHÄFTIGT · PADS GESPERRT', 'err', 1800); return; }
      this.last = `SLOT ${p.slot} · ${p.name.toUpperCase()}`;
      void this.playDev(p.slot);
    }
    bus.dirty = true;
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

  /** Gerenderten Klang direkt ausgeben (enthält das Rack bereits → kein zweites Processing) */
  async playLab(smp: Sample, pad = -1): Promise<void> {
    const ctx = ENGINE.init();
    if (ctx.state !== 'running') void ctx.resume();
    const r = await this.labRender(smp);
    if (!r) { status('RENDER FEHLGESCHLAGEN', 'err'); return; }
    const old = this.voices.get(pad);
    if (old) { try { old.src.stop(); } catch { /* ok */ } }
    const src = new AudioBufferSourceNode(ctx, { buffer: r.buf });
    src.connect(ENGINE.out!);
    const t0 = ctx.currentTime + 0.004;
    src.start(t0);
    const v = { src, t0, dur: r.buf.duration, id: smp.id };
    this.voices.set(pad, v);
    src.onended = () => { if (this.voices.get(pad) === v) this.voices.delete(pad); try { src.disconnect(); } catch { /* ok */ } };
  },

  async playDev(slot: number): Promise<void> {
    const w = KO2.wave(slot);
    this.devPlay = w ? { slot, t0: performance.now(), dur: w.buf.duration * 1000 } : null;
    await KO2.audition(slot);
  },

  playSel(): void {
    const s = this.sel;
    if (!s) return;
    if (s.kind === 'lab') {
      const smp = STATE.samples.find(x => x.id === s.id); if (!smp) return;
      const v = this.voices.get(-1);
      if (v && v.id === smp.id) { try { v.src.stop(); } catch { /* ok */ } this.voices.delete(-1); return; }
      void this.playLab(smp, -1);
    } else if (KO2.occupied(s.slot)) void this.playDev(s.slot);
  },

  /* ------------------------------------------------------------------ LADEN (Drag & Drop / Touch) */
  dropOk(e: DragEvent): boolean {
    const t = e.dataTransfer ? [...e.dataTransfer.types] : [];
    return t.includes(MIME_SMP) || t.includes('Files');
  },

  async onPadDrop(i: number, dt: DataTransfer): Promise<void> {
    if (this.src !== 'dev') {
      if (this.live()) { this.src = 'dev'; this.srcPicked = true; bus.dirty = true; status('PADS STEHEN JETZT AUF „GERÄT“ · BITTE NOCHMAL AUF DAS ZIEL-PAD ZIEHEN', 'err', 4500); }
      else if (dt.files && dt.files.length) await importFiles(dt.files);
      else status('ZUM HOCHLADEN ERST DEN K.O. II VERBINDEN (DISPLAY ANTIPPEN)', 'err', 4000);
      return;
    }
    const p = this.pad(i);
    if (!p.valid) return;
    let samples: Sample[] = [];
    const raw = dt.getData(MIME_SMP);
    if (raw) { const ids = JSON.parse(raw) as number[]; samples = ids.map(id => STATE.samples.find(s => s.id === id)).filter((s): s is Sample => !!s); }
    else if (dt.files && dt.files.length) {
      const before = STATE.nextId;
      await importFiles(dt.files);
      samples = STATE.samples.filter(s => s.id >= before);
    }
    if (samples.length) await this.uploadTo(p.slot, samples, false);
  },

  async touchLoad(i: number): Promise<void> {
    const p = this.pad(i);
    if (!p.valid) return;
    const samples = STATE.samples.filter(s => DEVICEUI.src.set.has(s.id));
    if (!samples.length) return;
    if (await this.uploadTo(p.slot, samples, true)) { DEVICEUI.src.clear(); bus.dirty = true; }
  },

  /** Ein Sample → genau dieser Slot (Rückfrage, wenn belegt); mehrere → ab diesem Slot, belegte überspringen */
  async uploadTo(slot: number, samples: Sample[], ask: boolean): Promise<boolean> {
    if (KO2.state !== 'ready') { status(KO2.state === 'busy-op' ? 'K.O. II BESCHÄFTIGT' : KO2.msg(), 'err', 3500); return false; }
    const plan = KO2.plan(samples, slot, samples.length > 1);
    if (!plan.length) { status('AB DIESEM SLOT IST NICHTS MEHR FREI', 'err', 3000); return false; }
    const repl = plan.filter(x => x.replaces);
    const head = samples.length === 1 ? `IN SLOT ${slot} LADEN?` : `${plan.length} SAMPLES AB SLOT ${slot} LADEN? (BELEGTE WERDEN ÜBERSPRUNGEN → ${plan.map(x => x.slot).slice(0, 8).join(', ')}${plan.length > 8 ? ' …' : ''})`;
    const warn = repl.length ? `\n\nSLOT ${repl[0].slot} IST BELEGT („${shortName(repl[0].replaces!.name)}“) UND WIRD ERSETZT.` : '';
    if ((ask || repl.length) && !window.confirm(head + warn)) return false;
    const n = await KO2.upload(plan);
    if (n) { this.sel = { kind: 'dev', slot: plan[0].slot }; this.last = `SLOT ${plan[0].slot} · ${plan[0].smp.name.toUpperCase()} GELADEN`; }
    DEVICEUI.sigDev = ''; bus.dirty = true;
    return n > 0;
  },

  /* ------------------------------------------------------------------ FUSS-AKTIONEN */
  async loadWave(): Promise<void> {
    const s = this.sel;
    if (!s || s.kind !== 'dev' || !KO2.occupied(s.slot)) return;
    await KO2.readWave(s.slot);
    bus.dirty = true;
  },

  async renameSel(): Promise<void> {
    const s = this.sel; if (!s) return;
    if (s.kind === 'lab') {
      const smp = STATE.samples.find(x => x.id === s.id); if (!smp) return;
      const n = window.prompt('Neuer Name:', smp.name);
      if (n && n.trim()) { smp.name = n.trim(); bus.dirty = true; }
      return;
    }
    const occ = KO2.occupied(s.slot); if (!occ) return;
    if (KO2.state !== 'ready') { status(KO2.msg(), 'err', 3000); return; }
    const n = window.prompt(`Neuer Name für Slot ${s.slot} (max. 20 Zeichen):`, shortName(occ.name || ''));
    if (n && n.trim()) { await KO2.rename(s.slot, n); const o = KO2.occupied(s.slot); if (o) o.name = n.trim().slice(0, 20); DEVICEUI.sigDev = ''; bus.dirty = true; }
  },

  async deleteSel(): Promise<void> {
    const s = this.sel; if (!s) return;
    if (s.kind === 'lab') {
      const smp = STATE.samples.find(x => x.id === s.id); if (!smp) return;
      if (!window.confirm(`„${smp.name}“ aus der KO-LAB-Liste entfernen?\n(Auf dem K.O. II ändert sich nichts.)`)) return;
      removeSample(smp.id); this.renders.delete(smp.id); this.sel = null; return;
    }
    const occ = KO2.occupied(s.slot); if (!occ) return;
    if (!window.confirm(`Slot ${s.slot} „${shortName(occ.name || '')}“ ENDGÜLTIG vom K.O. II löschen?\n\nPads in Projekten, die dieses Sample nutzen, bleiben danach stumm. Das lässt sich nicht rückgängig machen.`)) return;
    await KO2.remove([s.slot]);
    DEVICEUI.sigDev = ''; bus.dirty = true;
  },

  /** Tastatur im Tab K.O. II: 1–9, 0, „.“/„,“, Enter spielen die gleichnamigen Pads */
  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') { const a = document.activeElement; if (a && a !== document.body && a.closest('button,summary,a')) return false; }
    const i = padForKey(e.key);
    if (i < 0) return false;
    e.preventDefault();
    if (!e.repeat) this.hit(i);
    return true;
  },

  /* ------------------------------------------------------------------ ANZEIGE */
  refresh(): void {
    // Pad-Quelle automatisch: verbunden → GERÄT (bis der Nutzer selbst wählt), getrennt → KO-LAB
    if (!this.live() && this.src === 'dev' && KO2.state !== 'connecting') this.src = 'lab';
    if (this.live() && !this.srcPicked && this.src === 'lab') this.src = 'dev';
    this.labPage = Math.min(this.labPage, this.pages() - 1);
    if (this.sel?.kind === 'lab' && !STATE.samples.some(s => s.id === (this.sel as { id: number }).id)) this.sel = null;
    for (const id of [...this.renders.keys()]) if (!STATE.samples.some(s => s.id === id)) this.renders.delete(id);
    if (!this.sel && STATE.samples.length && this.src === 'lab') this.sel = { kind: 'lab', id: STATE.samples[0].id };

    // Display
    const st = KO2.state, busy = st === 'busy-op';
    $('#k2L1').textContent = this.live() ? (busy ? 'BESCHÄFTIGT · ' + (KO2.progress.label || '…') : KO2.headline())
      : st === 'connecting' ? 'VERBINDE …' : 'NICHT VERBUNDEN · TIPPEN = VERBINDEN';
    $('#k2Disp').classList.toggle('off', !this.live());
    const ln = KO2.lastNote && Date.now() - KO2.lastNote.t < 4000 ? KO2.lastNote : null;
    $('#k2L2').textContent = ln ? `PAD AM GERÄT · NOTE ${ln.note} · KANAL ${ln.ch}` : this.last || (this.src === 'lab' ? 'PADS: KO-LAB · OHNE GERÄT SPIELBAR' : 'PADS: GERÄT · KLANG AUS DEM K.O. II');
    const cap = KO2.capacityMb * MB, used = KO2.usedBytes();
    ($('#k2Mem') as HTMLElement).style.width = (KO2.slots.length ? Math.min(100, used / cap * 100) : 0) + '%';

    // Quelle, Gruppen, Seite
    document.querySelectorAll('#homeSrc button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.v === this.src));
    ($('#homeSrc [data-v="dev"]') as HTMLButtonElement).disabled = !this.live();
    document.querySelectorAll<HTMLElement>('#k2Groups .k2-g').forEach(b => b.classList.toggle('on', this.src === 'dev' && +b.dataset.g! === this.group));
    $('#k2Groups').classList.toggle('dim', this.src !== 'dev');
    const pg = this.src === 'lab' ? this.labPage : this.page;
    if (this.src === 'lab') {
      const a = this.labPage * 12 + 1, b = Math.min(STATE.samples.length, a + 11);
      $('#homePage').textContent = STATE.samples.length ? `KO-LAB ${pad2(a)}–${pad2(b)}` : 'KO-LAB · LEER';
    } else {
      const g = this.grp(), a = g.from + this.page * 12, b = Math.min(g.to, a + 11);
      $('#homePage').textContent = `${g.key} · SLOTS ${a}–${b}`;
    }
    ($('#homePrev') as HTMLButtonElement).disabled = pg <= 0;
    ($('#homeNext') as HTMLButtonElement).disabled = pg >= this.pages() - 1;

    // Pads
    const lm = this.loadMode();
    const infos = this.padEls.map((_, i) => this.pad(i));
    const sig = this.src + '|' + lm + '|' + (busy ? 1 : 0) + '|' + infos.map(p => p.num + p.name + p.filled + p.valid).join(',') + '|' + JSON.stringify(this.sel);
    if (sig !== this.sigPads) {
      this.sigPads = sig;
      infos.forEach((p, i) => {
        const el = this.padEls[i];
        el.classList.toggle('filled', p.filled);
        el.classList.toggle('empty', !p.filled);
        el.classList.toggle('na', !p.valid);
        el.classList.toggle('load', lm && p.valid);
        el.classList.toggle('sel', !!this.sel && (this.sel.kind === 'lab' ? !!p.smp && p.smp.id === this.sel.id : this.src === 'dev' && p.slot === this.sel.slot));
        el.disabled = !p.valid || (this.src === 'dev' && busy);
        (el.querySelector('.k2-ps') as HTMLElement).textContent = p.num;
        (el.querySelector('.k2-pn') as HTMLElement).textContent = p.name ? p.name.toUpperCase().slice(0, 14) : p.valid ? '—' : '';
        el.title = p.filled ? `${p.num} · ${p.name}` : this.src === 'dev' && p.valid ? `SLOT ${p.slot} · LEER · SAMPLE HIERHER ZIEHEN` : '';
      });
      $('#homeLoadHint').textContent = lm ? `${DEVICEUI.src.set.size} MARKIERT · PAD ANTIPPEN = IN DIESEN SLOT LADEN` : '';
    }
    if (this.src === 'lab') this.prerender(infos);
    this.renderFoot();
  },

  /** Sichtbare KO-LAB-Pads im Hintergrund rendern → erster Anschlag ohne Wartezeit */
  prerender(infos: PadInfo[]): void {
    const todo = infos.map(p => p.smp).filter((s): s is Sample => !!s);
    const sig = todo.map(s => s.id + hashOf(s)).join(',');
    if (sig === this.sigPre) return;
    this.sigPre = sig;
    void (async () => { for (const s of todo) { if (this.sigPre !== sig) return; await this.labRender(s); } })();
  },

  renderFoot(): void {
    const s = this.sel;
    const btn = (id: string, on: boolean) => { ($(id) as HTMLButtonElement).disabled = !on; };
    const can = KO2.state === 'ready';
    if (!s) {
      $('#homeInfo').textContent = 'KEIN SAMPLE AUSGEWÄHLT · PAD ANTIPPEN ODER IN EINER LISTE WÄHLEN';
      this.wave.set('none', null);
      ['#hwPlay', '#hwLoad', '#hwRename', '#hwPull', '#hwDelete'].forEach(id => btn(id, false));
      $('#hwLoad').style.display = 'none';
      return;
    }
    if (s.kind === 'lab') {
      const i = STATE.samples.findIndex(x => x.id === s.id), smp = STATE.samples[i];
      const r = this.renders.get(s.id), fresh = !!r && r.hash === hashOf(smp);
      if (!fresh) void this.labRender(smp);
      const b = r?.buf;
      $('#homeInfo').textContent = `#${pad2(i + 1)} · ${smp.name.toUpperCase()}` + (b
        ? ` · ${de(b.duration, 2)} S · ${de(b.sampleRate / 1000, 1)} KHZ · ${b.numberOfChannels === 2 ? 'STEREO' : 'MONO'} · ${fmtBytes(b.length * b.numberOfChannels * 2 + 44)}`
        : ' · RENDER …') + ' · KO-LAB (MIT FX)';
      this.wave.set('lab' + s.id + (r ? r.hash : ''), b ? Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)) : null, 'RENDER …');
      btn('#hwPlay', true); btn('#hwRename', true); btn('#hwDelete', true); btn('#hwPull', false);
      $('#hwLoad').style.display = 'none';
      $('#hwPull').style.display = 'none';
      return;
    }
    const occ = KO2.occupied(s.slot), w = KO2.wave(s.slot);
    $('#hwPull').style.display = '';
    if (!occ) {
      $('#homeInfo').textContent = `SLOT ${s.slot} · LEER`;
      this.wave.set('dev-empty' + s.slot, null, 'SLOT LEER · SAMPLE AUF EIN PAD ZIEHEN');
      ['#hwPlay', '#hwLoad', '#hwRename', '#hwPull', '#hwDelete'].forEach(id => btn(id, false));
      $('#hwLoad').style.display = 'none';
      return;
    }
    const m = w?.meta, b = w?.buf;
    $('#homeInfo').textContent = `SLOT ${s.slot} · ${shortName(occ.name || '—').toUpperCase()}` + (b
      ? ` · ${de(b.duration, 2)} S · ${de((Number(m?.samplerate) || b.sampleRate) / 1000, 1)} KHZ · ${b.numberOfChannels === 2 ? 'STEREO' : 'MONO'}`
      : '') + ` · ${fmtBytes(occ.bytes)} · K.O. II`;
    this.wave.set('dev' + s.slot + ':' + occ.bytes + ':' + (b ? 1 : 0), b ? Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)) : null,
      KO2.state === 'busy-op' && /WELLENFORM/.test(KO2.progress.label) ? `LESE … ${Math.round(KO2.progress.frac * 100)} %` : 'WELLENFORM NOCH NICHT GELADEN · „WELLENFORM LADEN“');
    $('#hwLoad').style.display = b ? 'none' : '';
    btn('#hwLoad', can); btn('#hwPlay', can); btn('#hwRename', can); btn('#hwPull', can); btn('#hwDelete', can);
  },

  /** Jeder Frame im Tab K.O. II: Wellenform + Abspielposition, Pad-Blitzen */
  frame(): void {
    const now = performance.now();
    let pos: number | null = null;
    const s = this.sel;
    if (s?.kind === 'lab' && ENGINE.ctx) {
      for (const v of this.voices.values()) if (v.id === s.id) { const p = (ENGINE.ctx.currentTime - v.t0) / v.dur; if (p >= 0 && p <= 1) pos = p; }
    } else if (s?.kind === 'dev' && this.devPlay && this.devPlay.slot === s.slot) {
      const p = (now - this.devPlay.t0) / this.devPlay.dur;
      if (p <= 1) pos = Math.max(0, p); else this.devPlay = null;
    }
    this.wave.draw(pos);
    this.padEls.forEach((el, i) => {
      const f = this.flash.get(i), on = !!f && f > now;
      if (f && !on) this.flash.delete(i);
      if (el.classList.contains('hit') !== on) el.classList.toggle('hit', on);
    });
    if (KO2.lastNote && Date.now() - KO2.lastNote.t > 4000 && $('#k2L2').textContent!.startsWith('PAD AM GERÄT')) bus.dirty = true;
  },

  /** Startseite ohne Gerät sofort spielbar: leere Liste → Starter-Kit */
  autoKit(): void { if (!STATE.samples.length) void loadStarterKit(); },
};

