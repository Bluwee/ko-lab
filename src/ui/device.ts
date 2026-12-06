/* =====================================================================
   K.O. II · GERÄT – Oberfläche für den direkten USB-C-Zugriff
   Links: KO-LAB-Samples auswählen → auf Slots übertragen. Rechts: Slots auf dem Gerät
   (Mehrfachauswahl, Vorhören, Umbenennen, Zurückholen, Löschen). Echter Speicherbalken.
   ===================================================================== */
import { KO2, KO2_BANKS, bankOf } from '../midi/ko2Device';
import { MIDI } from '../midi/manager';
import { KO2_RATES, ko2RateLabel, type Ko2Rate } from '../midi/ko2Sysex';
import { bus, status } from '../state/bus';
import { STATE } from '../state/store';
import { estimateExport } from './app';
import { $, esc, fmtBytes } from './dom';

const MB = 1048576;

/** Mehrfachauswahl mit Anker für Shift-Bereiche */
class Selection<T> {
  set = new Set<T>();
  anchor: T | null = null;
  click(item: T, order: T[], shift: boolean): void {
    if (shift && this.anchor !== null && order.includes(this.anchor)) {
      const a = order.indexOf(this.anchor), b = order.indexOf(item);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.set.add(order[i]);
    } else if (this.set.has(item)) this.set.delete(item);
    else this.set.add(item);
    this.anchor = item;
  }
  all(order: T[]): void { order.forEach(x => this.set.add(x)); }
  clear(): void { this.set.clear(); this.anchor = null; }
  prune(valid: T[]): void { const v = new Set(valid); for (const x of [...this.set]) if (!v.has(x)) this.set.delete(x); }
}

export const DEVICEUI = {
  src: new Selection<number>(),     // KO-LAB-Sample-IDs
  dev: new Selection<number>(),     // Slot-Nummern auf dem Gerät
  filter: -1 as number,             // -1 = alle Bänke, sonst Index in KO2_BANKS
  skip: true,
  sigSrc: '', sigDev: '',

  build(): void {
    $('#koTargetBank').innerHTML = KO2_BANKS.map((b, i) => `<button data-v="${i}">${b.label}<small>${b.from}–${b.to}</small></button>`).join('');
    $('#koConnect').addEventListener('click', () => { void this.connect(); });
    $('#koRefresh').addEventListener('click', () => { void KO2.refresh(); });
    $('#koCap').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) KO2.setCapacity(b.dataset.v === '64' ? 64 : 128); });
    $('#koSrcAll').addEventListener('click', () => { this.src.all(STATE.samples.map(s => s.id)); bus.dirty = true; });
    $('#koSrcNone').addEventListener('click', () => { this.src.clear(); bus.dirty = true; });
    $('#koAll').addEventListener('click', () => this.selectAll());
    $('#koNone').addEventListener('click', () => { this.dev.clear(); bus.dirty = true; });
    $('#koRate').innerHTML = KO2_RATES.map(r => `<button data-v="${r}">${ko2RateLabel(r)}<small>${r === 46875 ? 'STANDARD' : 'AB OS 2.5'}</small></button>`).join('');
    $('#koRate').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) KO2.setUploadRate(Number(b.dataset.v) as Ko2Rate); });
    $('#koSkip').addEventListener('click', () => { this.skip = !this.skip; bus.dirty = true; });
    $('#koStart').addEventListener('input', () => { bus.dirty = true; });
    $('#koTargetBank').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const bank = KO2_BANKS[+b.dataset.v!];
      let s: number = bank.from;
      if (this.skip) while (s <= bank.to && KO2.occupied(s)) s++;
      ($('#koStart') as HTMLInputElement).value = String(Math.min(s, 999));
      bus.dirty = true;
    });
    $('#koFilter').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) { this.filter = +b.dataset.v!; bus.dirty = true; } });
    $('#koSrc').addEventListener('click', e => {
      const row = (e.target as Element).closest<HTMLElement>('.ko-row[data-id]'); if (!row) return;
      this.src.click(+row.dataset.id!, STATE.samples.map(s => s.id), (e as MouseEvent).shiftKey); bus.dirty = true;
    });
    $('#koSlots').addEventListener('click', e => {
      const t = e.target as Element;
      const play = t.closest<HTMLElement>('[data-play]');
      if (play) { e.stopPropagation(); void KO2.audition(+play.dataset.play!); return; }
      const row = t.closest<HTMLElement>('.ko-row[data-slot]'); if (!row) return;
      this.dev.click(+row.dataset.slot!, this.visibleSlots(), (e as MouseEvent).shiftKey); bus.dirty = true;
    });
    $('#koUpload').addEventListener('click', () => { void this.upload(); });
    $('#koDelete').addEventListener('click', () => { void this.deleteSel(); });
    $('#koPull').addEventListener('click', () => { const s = [...this.dev.set].sort((a, b) => a - b); if (s.length) void KO2.pull(s); });
    $('#koNames').addEventListener('click', () => {
      const s = this.dev.set.size ? [...this.dev.set] : this.visibleSlots();
      if (s.length) void KO2.loadNames(s.sort((a, b) => a - b)).then(() => { this.sigDev = ''; bus.dirty = true; });
    });
    $('#koRename').addEventListener('click', () => {
      if (this.dev.set.size !== 1) { status('ZUM UMBENENNEN GENAU EINEN SLOT MARKIEREN', 'err', 2500); return; }
      const slot = [...this.dev.set][0], cur = KO2.occupied(slot)?.name || '';
      const name = window.prompt(`Neuer Name für Slot ${slot} (max. 20 Zeichen):`, cur.replace(/\.pcm$/i, ''));
      if (name && name.trim()) void KO2.rename(slot, name).then(() => { const s = KO2.occupied(slot); if (s) s.name = name.trim().slice(0, 20); this.sigDev = ''; bus.dirty = true; });
    });
  },

  async connect(): Promise<void> {
    const st = await MIDI.connect(true);
    if (st === 'na') { status('WEBMIDI FEHLT · BITTE CHROME ODER EDGE VERWENDEN', 'err', 6000); return; }
    if (st === 'denied') { status('ZUGRIFF ABGELEHNT · IM BROWSER „MIDI-GERÄTE STEUERN“ ERLAUBEN (SCHLOSS-SYMBOL IN DER ADRESSLEISTE)', 'err', 8000); return; }
    setTimeout(() => {
      if (!KO2.client && KO2.state !== 'nosysex') status('K.O. II NICHT GEFUNDEN · USB-C-KABEL PRÜFEN, GERÄT EINSCHALTEN, SAMPLE-TOOL SCHLIESSEN', 'err', 7000);
      bus.dirty = true;
    }, 400);
    bus.dirty = true;
  },

  visibleSlots(): number[] {
    const b = this.filter >= 0 ? KO2_BANKS[this.filter] : null;
    return KO2.slots.filter(s => !b || (s.slot >= b.from && s.slot <= b.to)).map(s => s.slot);
  },
  selectAll(): void { this.dev.all(this.visibleSlots()); bus.dirty = true; },

  async deleteSel(): Promise<void> {
    const slots = [...this.dev.set].sort((a, b) => a - b);
    if (!slots.length) { status('ERST SLOTS MARKIEREN', 'err', 2000); return; }
    const preview = slots.slice(0, 12).map(s => `${String(s).padStart(3, '0')} ${KO2.occupied(s)?.name || ''}`).join('\n') + (slots.length > 12 ? `\n… und ${slots.length - 12} weitere` : '');
    const ok = window.confirm(`${slots.length} Sample${slots.length > 1 ? 's' : ''} ENDGÜLTIG vom K.O. II löschen?\n\n${preview}\n\nPads in Projekten, die diese Samples nutzen, bleiben danach stumm. Das lässt sich nicht rückgängig machen.`);
    if (!ok) return;
    await KO2.remove(slots);
    this.dev.prune(KO2.slots.map(s => s.slot));
    this.sigDev = ''; bus.dirty = true;
  },

  planNow() {
    const start = Number(($('#koStart') as HTMLInputElement).value) || 1;
    const samples = STATE.samples.filter(s => this.src.set.has(s.id));
    return KO2.plan(samples, start, this.skip);
  },

  async upload(): Promise<void> {
    const plan = this.planNow();
    if (!plan.length) { status('LINKS ERST KO-LAB-SAMPLES MARKIEREN', 'err', 2500); return; }
    const repl = plan.filter(p => p.replaces);
    if (repl.length && !window.confirm(`${repl.length} belegte${repl.length > 1 ? '' : 'n'} Slot${repl.length > 1 ? 's' : ''} werden ERSETZT:\n\n${repl.slice(0, 12).map(p => `${p.slot}: ${p.replaces!.name}`).join('\n')}\n\nFortfahren?`)) return;
    if (plan.length < this.src.set.size) status(`NUR ${plan.length} VON ${this.src.set.size} PASSEN BIS SLOT 999`, 'err', 4000);
    await KO2.upload(plan);
    this.sigDev = ''; bus.dirty = true;
  },

  /** Wird aus UI.refresh aufgerufen, wenn der Tab sichtbar ist */
  refresh(): void {
    const st = KO2.state, busy = st === 'busy';
    // Kopf
    const labels: Record<string, string> = { off: 'NICHT VERBUNDEN', search: 'SUCHE K.O. II …', nosysex: 'SYSEX NICHT ERLAUBT · NEU VERBINDEN', ready: 'VERBUNDEN', busy: 'ARBEITET …', wedged: 'FEHLERZUSTAND · GERÄT AUS/EIN' };
    $('#koPort').textContent = (KO2.portName ? KO2.portName.toUpperCase() + ' · ' : '') + labels[st];
    $('#koConnect').classList.toggle('on', st === 'ready' || st === 'busy');
    $('#koConnectLbl').textContent = KO2.client ? 'VERBUNDEN' : 'VERBINDEN';
    // Speicher
    const cap = KO2.capacityMb * MB, used = KO2.usedBytes();
    const plan = KO2.client ? this.planNow() : [];
    const planBytes = plan.reduce((a, p) => a + this.estBytes(p.smp.id) - (p.replaces ? p.replaces.bytes : 0), 0);
    const bar = $('#koBar');
    (bar.querySelector('.used') as HTMLElement).style.width = Math.min(100, used / cap * 100) + '%';
    const pl = bar.querySelector('.plan') as HTMLElement;
    pl.style.left = Math.min(100, used / cap * 100) + '%';
    pl.style.width = Math.max(0, Math.min(100 - used / cap * 100, planBytes / cap * 100)) + '%';
    bar.classList.toggle('over', used + planBytes > cap);
    $('#koMemTxt').textContent = KO2.client || KO2.slots.length
      ? `${(used / MB).toFixed(1)} / ${KO2.capacityMb} MB · ${KO2.slots.length} SAMPLES · FREI ${Math.max(0, (cap - used) / MB).toFixed(1)} MB`
      : `— / ${KO2.capacityMb} MB`;
    document.querySelectorAll('#koCap button').forEach(b => b.classList.toggle('on', Number((b as HTMLElement).dataset.v) === KO2.capacityMb));
    // Fortschritt
    $('#koProg').classList.toggle('on', busy && !!KO2.progress.label);
    ($('#koProgI') as HTMLElement).style.width = Math.round(KO2.progress.frac * 100) + '%';
    $('#koProgT').textContent = KO2.progress.label;
    // Buttons
    const can = st === 'ready';
    ($('#koRefresh') as HTMLButtonElement).disabled = !can;
    ($('#koUpload') as HTMLButtonElement).disabled = !can || !plan.length;
    ['#koDelete', '#koPull', '#koNames'].forEach(id => { ($(id) as HTMLButtonElement).disabled = !can || (id !== '#koNames' && !this.dev.set.size); });
    ($('#koRename') as HTMLButtonElement).disabled = !can || this.dev.set.size !== 1;
    $('#koSkip').classList.toggle('on', this.skip);
    document.querySelectorAll('#koRate button').forEach(b => b.classList.toggle('on', Number((b as HTMLElement).dataset.v) === KO2.uploadRate));
    $('#koRateHint').textContent = KO2.uploadRate === 46875
      ? 'NATIVE RATE DES K.O. II · VOLLE BANDBREITE'
      : `${ko2RateLabel(KO2.uploadRate)} · CA. ${Math.round((1 - KO2.uploadRate / 46875) * 100)} % WENIGER SPEICHER · BRAUCHT OS 2.5 · BANDBREITE BIS ${(KO2.uploadRate / 2000).toFixed(1)} KHZ`;
    ($('#koUpload') as HTMLButtonElement).textContent = plan.length ? `${plan.length} SAMPLE${plan.length > 1 ? 'S' : ''} AUF DEN K.O. II ÜBERTRAGEN` : 'AUF DEN K.O. II ÜBERTRAGEN';
    // Upload-Plan
    if (!plan.length) $('#koPlan').innerHTML = this.src.set.size ? 'KEIN FREIER SLOT AB DIESEM START-SLOT' : 'LINKS SAMPLES MARKIEREN, DANN ZIEL-BANK ODER START-SLOT WÄHLEN.';
    else {
      const repl = plan.filter(p => p.replaces).length;
      $('#koPlan').innerHTML = `<b>${plan.length}</b> → SLOTS <b>${plan.map(p => p.slot).slice(0, 8).join(', ')}${plan.length > 8 ? ' …' : ''}</b> · CA. <b>${fmtBytes(Math.max(0, planBytes))}</b> · ${ko2RateLabel(KO2.uploadRate)} / 16 BIT`
        + (repl ? ` · <span class="warn">ERSETZT ${repl} BELEGTE SLOT${repl > 1 ? 'S' : ''}</span>` : '')
        + (used + planBytes > cap ? ' · <span class="warn">PASST NICHT IN DEN SPEICHER</span>' : '');
    }
    // Filter-Leiste mit Zählern
    const counts = KO2_BANKS.map(b => KO2.slots.filter(s => s.slot >= b.from && s.slot <= b.to).length);
    $('#koFilter').innerHTML = `<button data-v="-1" class="${this.filter < 0 ? 'on' : ''}">ALLE<small>${KO2.slots.length}</small></button>` +
      KO2_BANKS.map((b, i) => `<button data-v="${i}" class="${this.filter === i ? 'on' : ''}">${b.label}<small>${counts[i]}</small></button>`).join('');
    this.renderSrc();
    this.renderDev();
  },

  estBytes(id: number): number {
    const s = STATE.samples.find(x => x.id === id); if (!s) return 0;
    return Math.round(estimateExport(s).bytes * KO2.uploadRate / s.settings.workshop.rate);
  },

  renderSrc(): void {
    this.src.prune(STATE.samples.map(s => s.id));
    const sig = STATE.samples.map(s => s.id + ':' + s.name + ':' + (this.src.set.has(s.id) ? 1 : 0) + ':' + this.estBytes(s.id)).join('|');
    $('#koSrcInfo').textContent = `${this.src.set.size} / ${STATE.samples.length} MARKIERT`;
    if (sig === this.sigSrc) return;
    this.sigSrc = sig;
    $('#koSrc').innerHTML = STATE.samples.length
      ? STATE.samples.map((s, i) => `<div class="ko-row${this.src.set.has(s.id) ? ' sel' : ''}" data-id="${s.id}"><span class="ck"></span><span class="sn">${String(i + 1).padStart(2, '0')}</span><span class="nm">${esc(s.name)}</span><span class="sz">≈${fmtBytes(this.estBytes(s.id))}</span><span></span></div>`).join('')
      : '<div class="ko-empty">NOCH KEINE SAMPLES IN KO-LAB · LINKS IMPORTIEREN ODER STARTER KIT LADEN</div>';
  },

  renderDev(): void {
    const vis = new Set(this.visibleSlots());
    this.dev.prune(KO2.slots.map(s => s.slot));
    $('#koSelInfo').textContent = `${this.dev.set.size} MARKIERT`;
    const sig = KO2.state + '|' + this.filter + '|' + KO2.slots.map(s => s.slot + s.name + s.bytes + (this.dev.set.has(s.slot) ? '*' : '')).join(',');
    if (sig === this.sigDev) return;
    this.sigDev = sig;
    if (!KO2.client && !KO2.slots.length) {
      $('#koSlots').innerHTML = `<div class="ko-empty">${KO2.state === 'nosysex' ? 'DER BROWSER HAT DEN SYSEX-ZUGRIFF NICHT ERLAUBT · AUF „VERBINDEN“ TIPPEN UND „MIDI-GERÄTE STEUERN UND NEU PROGRAMMIEREN“ ZULASSEN' : 'K.O. II PER USB-C ANSCHLIESSEN, EINSCHALTEN UND OBEN AUF „VERBINDEN“ TIPPEN'}</div>`;
      return;
    }
    let h = '', lastBank = '';
    for (const s of KO2.slots) {
      if (!vis.has(s.slot)) continue;
      const b = bankOf(s.slot).label;
      if (b !== lastBank) { h += `<div class="ko-row bank">${b}</div>`; lastBank = b; }
      h += `<div class="ko-row${this.dev.set.has(s.slot) ? ' sel' : ''}" data-slot="${s.slot}"><span class="ck"></span><span class="sn">${String(s.slot).padStart(3, '0')}</span><span class="nm">${esc(s.name || '—')}</span><span class="sz">${fmtBytes(s.bytes)}</span><button class="pl" data-play="${s.slot}" title="Am Gerät vorhören" aria-label="Slot ${s.slot} vorhören">▶</button></div>`;
    }
    $('#koSlots').innerHTML = h || '<div class="ko-empty">IN DIESER BANK IST NICHTS BELEGT</div>';
  },

  /** Tastatur (nur im K.O.-II-Tab): Strg+A, Entf, Esc. true = verarbeitet */
  key(e: KeyboardEvent): boolean {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); this.selectAll(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); void this.deleteSel(); return true; }
    if (e.key === 'Escape') { this.dev.clear(); this.src.clear(); bus.dirty = true; return true; }
    return false;
  },
};

