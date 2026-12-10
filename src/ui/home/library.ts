/* =====================================================================
   STARTSEITE · SAMPLES (rechts bzw. unter dem Gerät)
   Quelle KO-LAB | K.O. II, leere Zustände, Aktionsleiste erst bei Markierung, Laden per Drag & Drop/Touch.
   Die Listen selbst rendert device.ts (keine zweite Liste).
   ===================================================================== */
import { KO2 } from '../../midi/ko2Device';
import { bus, status } from '../../state/bus';
import { LIBRARY } from '../../state/library';
import { PLAN } from '../../state/slotPlan';
import { PERSIST } from '../../state/persist';
import { STATE, type Sample } from '../../state/store';
import { importFiles, loadStarterKit, removeSample } from '../actions';
import { button, emptyState, setKind, setLabel } from '../components';
import { DEVICEUI } from '../device';
import { $ } from '../dom';
import { LABACT } from './labActions';
import { LABLIST } from './labList';
import { H, MIME_SLOT, MIME_SMP, shortName, type Src } from './model';
import { VOICES } from './voices';

export const LIB = {
  emptyDev: null as unknown as HTMLDivElement,
  emptyLab: null as unknown as HTMLDivElement,
  sig: '',
  /** ZIEL-Raster (Bank, Start-Slot, belegte überspringen) nur auf Wunsch – Standard: Kategorie der Samples */
  ltOpen: false,

  build(): void {
    try { const v = localStorage.getItem('kolab.home.lib'); if (v === 'lab' || v === 'dev') $('#homeLib').dataset.view = v; } catch { /* ok */ }
    $('#libView').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (b) this.setView(b.dataset.v as Src);
    });
    // Bank-Reiter: filtern (device.ts) + Gruppe D des Web-Geräts auf diese Bank legen
    $('#koFilter').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const i = +b.dataset.v!;
      if (i >= 0 && this.view() === 'dev') H.setBankD(i, true);
    });
    // Samples auf einen Reiter ziehen = Kategorie ändern (Runde 11)
    const tabs = $('#koFilter');
    tabs.addEventListener('dragover', e => {
      if (this.view() !== 'lab' || !e.dataTransfer || ![...e.dataTransfer.types].includes(MIME_SMP)) return;
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b || b.dataset.v === '-1') return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    });
    tabs.addEventListener('drop', e => {
      const raw = e.dataTransfer?.getData(MIME_SMP), b = (e.target as Element).closest<HTMLElement>('button');
      if (!raw || !b) return;
      e.preventDefault(); e.stopPropagation();
      this.setCat(JSON.parse(raw) as number[], +b.dataset.v!);
    });
    $('#labSearch').addEventListener('input', e => { LIBRARY.query = (e.target as HTMLInputElement).value; bus.dirty = true; });
    $('#labSearch').addEventListener('keydown', e => { if (e.key === 'Escape') { (e.target as HTMLInputElement).value = ''; LIBRARY.query = ''; (e.target as HTMLElement).blur(); bus.dirty = true; } });
    $('#labSort').addEventListener('change', e => { LIBRARY.sort = (e.target as HTMLSelectElement).value as typeof LIBRARY.sort; bus.dirty = true; });
    $('#ltEdit').addEventListener('click', () => { this.ltOpen = !this.ltOpen; bus.dirty = true; });
    $('#homeDir').addEventListener('click', () => $<HTMLInputElement>('#dirIn').click());
    // Leere Zustände
    this.emptyDev = emptyState({ title: 'K.O. II NICHT VERBUNDEN', text: 'Verbinde deinen K.O. II, um seine Samples zu sehen.', actions: [
      button('K.O. II VERBINDEN', 'secondary', { onClick: () => { void DEVICEUI.connect(); } }),
      button('oder deine KO-LAB-Samples ansehen', 'ghost', { onClick: () => this.setView('lab') }),
    ] });
    this.emptyLab = emptyState({ title: 'NOCH KEINE SAMPLES', text: 'Zieh Audiodateien hierher oder nimm sie unter AUFNEHMEN auf.', actions: [
      button('DATEIEN WÄHLEN', 'secondary', { onClick: () => $<HTMLInputElement>('#fileIn').click() }),
      button('STARTER-KIT LADEN', 'secondary', { onClick: () => { void loadStarterKit(); } }),
    ] });
    $('#libEmpty').append(this.emptyDev, this.emptyLab);
    $('#homeKit').addEventListener('click', () => { void loadStarterKit(); });
    $('#homeImport').addEventListener('click', () => $<HTMLInputElement>('#fileIn').click());

    // Auswahl aus den Listen → Display (KO-LAB-Liste: labList.ts); Doppelklick auf Slot = umbenennen (wie im Sample-Tool)
    $('#koSlots').addEventListener('click', e => {
      if ((e.target as Element).closest('[data-play],[data-pull1],[data-del]')) return;
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (r) { H.sel = { kind: 'dev', slot: +r.dataset.slot! }; bus.dirty = true; }
    });
    $('#koSlots').addEventListener('dblclick', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (!r) return;
      H.sel = { kind: 'dev', slot: +r.dataset.slot! }; void this.renameSel();
    });

    // Drag & Drop: KO-LAB-Sample → Pad (Upload), Slot → KO-LAB (Zurückholen)
    $('#koSrc').addEventListener('dragstart', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-id]'); if (!r || !e.dataTransfer) return;
      const id = +r.dataset.id!, ids = DEVICEUI.src.set.has(id) ? LABLIST.ids().filter(x => DEVICEUI.src.set.has(x)) : [id];
      e.dataTransfer.setData(MIME_SMP, JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'copy';
    });
    $('#koSlots').addEventListener('dragstart', e => {
      const r = (e.target as Element).closest<HTMLElement>('.ko-row[data-slot]'); if (!r || !e.dataTransfer) return;
      const slot = +r.dataset.slot!, slots = DEVICEUI.dev.set.has(slot) ? [...DEVICEUI.dev.set].sort((a, b) => a - b) : [slot];
      e.dataTransfer.setData(MIME_SLOT, JSON.stringify(slots)); e.dataTransfer.effectAllowed = 'copy';
    });
    const pullDrop = (el: HTMLElement) => {
      el.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes(MIME_SLOT)) { e.preventDefault(); el.classList.add('drop'); } });
      el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget as Node)) el.classList.remove('drop'); });
      el.addEventListener('drop', e => {
        el.classList.remove('drop');
        const raw = e.dataTransfer?.getData(MIME_SLOT); if (!raw) return;
        e.preventDefault(); e.stopPropagation();
        const slots = (JSON.parse(raw) as number[]).filter(s => KO2.occupied(s));
        if (slots.length) void KO2.pull(slots).then(n => { if (n) this.setView('lab'); });
      });
    };
    pullDrop($('#libView [data-v="lab"]'));
    pullDrop($('#koSrc'));
  },

  /** Kategorie für Samples setzen (i = Index in PLAN.cats, -2 = UNSORTIERT) */
  setCat(ids: number[], i: number): void {
    const c = i >= 0 ? PLAN.cats[i] : null; if (i >= 0 && !c) return;
    LABACT.applyCat(ids, c ? c.id : null);
  },
  view(): Src { return $('#homeLib').dataset.view as Src; },
  setView(v: Src): void {
    $('#homeLib').dataset.view = v;
    try { localStorage.setItem('kolab.home.lib', v); } catch { /* ok */ }
    bus.dirty = true;
  },
  /** Hauptaktion „Samples auf K.O. II laden“ ohne Markierung: KO-LAB-Liste zeigen */
  startLoad(): void {
    this.setView('lab');
    status('SAMPLES IN DER LISTE MARKIEREN, DANN „AUF K.O. II LADEN“', 'ok', 4000);
    const lib = $('#homeLib');
    if (lib.getBoundingClientRect().top > window.innerHeight * 0.6) lib.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  render(): void {
    const v = this.view(), live = H.live(), connected = !!KO2.client || KO2.slots.length > 0;
    document.querySelectorAll<HTMLElement>('#libView button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    const emptyDev = v === 'dev' && !connected, emptyLab = v === 'lab' && !STATE.samples.length && !LIBRARY.folders.length;
    if (emptyLab) {
      const t = this.emptyLab.querySelector('h3')!, msg = PERSIST.loading ? 'BIBLIOTHEK WIRD GELADEN …' : 'NOCH KEINE SAMPLES';
      if (t.textContent !== msg) t.textContent = msg;
    }
    this.emptyDev.hidden = !emptyDev; this.emptyLab.hidden = !emptyLab;
    if (emptyDev) {
      const t = this.emptyDev.querySelector('.txt')!, msg = KO2.state === 'off' ? 'Verbinde deinen K.O. II, um seine Samples zu sehen.' : KO2.msg();
      if (t.textContent !== msg) t.textContent = msg;
    }
    $('#libEmpty').hidden = !emptyDev && !emptyLab;
    $('#homeLib').classList.toggle('is-empty', emptyDev || emptyLab);
    $('#libMem').hidden = v !== 'dev' || !connected;
    $('#koRefresh').hidden = v !== 'dev' || !connected;
    $('#koFilter').hidden = v === 'dev' ? !connected : !STATE.samples.length;
    $('#koNames').hidden = v !== 'dev';
    $('#libCount').textContent = v === 'dev' ? (connected ? String(KO2.slots.length) : '') : String(STATE.samples.length);
    const fo = LIBRARY.open();
    $('#libInfo').textContent = v === 'dev' ? `${DEVICEUI.visibleSlots().length} SLOTS` : fo ? `${LABLIST.ids().length} IM ORDNER` : `${STATE.samples.length} IN KO-LAB`;

    // Aktionsleiste: erscheint erst bei Markierung
    const n = v === 'dev' ? DEVICEUI.dev.set.size : DEVICEUI.src.set.size;
    const bar = $('#selBar');
    bar.hidden = n === 0;
    $('#selN').textContent = `${n} MARKIERT`;
    const up = $<HTMLButtonElement>('#koUpload'), plan = v === 'lab' && n ? DEVICEUI.planNow() : [];
    up.hidden = v !== 'lab';
    setKind(up, v === 'lab' && live && plan.length && !H.stacked() ? 'primary' : 'secondary');   // schmal: Hauptaktion im Display
    setLabel(up, live ? 'AUF K.O. II LADEN' : 'ERST K.O. II VERBINDEN');
    up.disabled = !live || KO2.state !== 'ready' || !plan.length;
    ['#koPull', '#koRename', '#koDelete'].forEach(id => { $(id).hidden = v !== 'dev'; });
    document.querySelectorAll<HTMLElement>('#selBar .lab-act').forEach(b => { b.hidden = v !== 'lab'; });
    setLabel($('#labRemove'), fo ? 'AUS ORDNER NEHMEN' : 'ENTFERNEN');
    $('#libTarget').hidden = !(v === 'lab' && n > 0 && live);
    $('#ltMore').hidden = !this.ltOpen;
    setLabel($('#ltEdit'), this.ltOpen ? 'ZIEL ZUKLAPPEN' : 'ZIEL ÄNDERN');
  },

  /** Tastatur in der Ansicht KO-LAB: Strg+A, Entf, F2, Esc (wie in der K.O.-II-Liste). true = verarbeitet */
  key(e: KeyboardEvent): boolean {
    if (this.view() !== 'lab') return false;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); DEVICEUI.src.all(LABLIST.ids()); bus.dirty = true; return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && DEVICEUI.src.set.size) { e.preventDefault(); LABACT.remove(); return true; }
    if (e.key === 'F2' && DEVICEUI.src.set.size) { e.preventDefault(); LABACT.rename(); return true; }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $<HTMLInputElement>('#labSearch').focus(); return true; }
    // Alt+1 … Alt+0 = erste zehn Kategorien für die Markierung
    if (e.altKey && /^Digit\d$/.test(e.code) && DEVICEUI.src.set.size) {
      e.preventDefault(); const d = +e.code.slice(5); this.setCat([...DEVICEUI.src.set], d === 0 ? 9 : d - 1); return true;
    }
    if (e.key === 'Escape') { DEVICEUI.src.clear(); DEVICEUI.dev.clear(); bus.dirty = true; return true; }
    return false;
  },

  /* ------------------------------------------------------------------ LADEN (Drag & Drop / Touch) */
  dropOk(e: DragEvent): boolean {
    const t = e.dataTransfer ? [...e.dataTransfer.types] : [];
    return t.includes(MIME_SMP) || t.includes('Files');
  },

  async onPadDrop(i: number, dt: DataTransfer): Promise<void> {
    if (H.src !== 'dev') {
      if (H.live()) { H.src = 'dev'; H.srcPicked = true; bus.dirty = true; status('PADS STEHEN JETZT AUF „K.O. II“ · BITTE NOCHMAL AUF DAS ZIEL-PAD ZIEHEN', 'err', 4500); }
      else if (dt.files && dt.files.length) await importFiles(dt.files);
      else status('ZUM LADEN ERST DEN K.O. II VERBINDEN', 'err', 4000);
      return;
    }
    const p = H.pad(i);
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
    const p = H.pad(i);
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
    if (n) { H.sel = { kind: 'dev', slot: plan[0].slot }; H.last = `SLOT ${plan[0].slot} · ${plan[0].smp.name.toUpperCase()} GELADEN`; }
    DEVICEUI.sigDev = ''; bus.dirty = true;
    return n > 0;
  },

  /* ------------------------------------------------------------------ DISPLAY-AKTIONEN */
  async loadWave(): Promise<void> {
    const s = H.sel;
    if (!s || s.kind !== 'dev' || !KO2.occupied(s.slot)) return;
    await KO2.readWave(s.slot);
    DEVICEUI.sigDev = ''; bus.dirty = true;
  },

  async renameSel(): Promise<void> {
    const s = H.sel; if (!s) return;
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
    const s = H.sel; if (!s) return;
    if (s.kind === 'lab') {
      // Mehrfachauswahl: dieselbe Aktion wie ENTFERNEN in der Aktionsleiste (alle markierten, mit RÜCKGÄNGIG)
      if (DEVICEUI.src.set.size > 1 || (DEVICEUI.src.set.size === 1 && DEVICEUI.src.set.has(s.id))) { LABACT.remove(); return; }
      const smp = STATE.samples.find(x => x.id === s.id); if (!smp) return;
      if (!window.confirm(`„${smp.name}“ aus der KO-LAB-Liste entfernen?\n(Auf dem K.O. II ändert sich nichts.)`)) return;
      removeSample(smp.id); VOICES.renders.delete(smp.id); H.sel = null; return;
    }
    await DEVICEUI.deleteOne(s.slot);
  },
};
