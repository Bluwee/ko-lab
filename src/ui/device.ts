/* =====================================================================
   K.O. II · GERÄT – Oberfläche für den direkten USB-C-Zugriff
   Links: KO-LAB-Samples auswählen → auf Slots übertragen. Rechts: Slots auf dem Gerät
   (Mehrfachauswahl, Vorhören, Umbenennen, Zurückholen, Löschen). Echter Speicherbalken.
   ===================================================================== */
import { copyText } from './clip';
import { OUTPUT } from '../audio/output';
import { KO2, KO2_BANKS, bankOf } from '../midi/ko2Device';
import { MIDI } from '../midi/manager';
import { KO2_RATES, ko2RateLabel, type Ko2Rate, type Ko2SampleMeta, type Ko2Slot } from '../midi/ko2Sysex';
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
  sigSrc: '', sigDev: '', sigFilter: '',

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
      const one = t.closest<HTMLElement>('[data-pull1]');
      if (one) { e.stopPropagation(); void KO2.pull([+one.dataset.pull1!]); return; }
      const del = t.closest<HTMLElement>('[data-del]');
      if (del) { e.stopPropagation(); void this.deleteOne(+del.dataset.del!); return; }
      const row = t.closest<HTMLElement>('.ko-row[data-slot]'); if (!row) return;
      this.dev.click(+row.dataset.slot!, this.visibleSlots(), (e as MouseEvent).shiftKey); bus.dirty = true;
    });
    $('#koUpload').addEventListener('click', () => { void this.upload(); });
    $('#koDiag').addEventListener('toggle', () => { this.sigDiag = ''; bus.dirty = true; });
    $('#koDiagCopy').addEventListener('click', () => { void this.copyDiag(); });
    $('#koDiagBtn').addEventListener('click', () => {
      const d = $('#koDiag') as HTMLDetailsElement;
      d.open = true; this.sigDiag = ''; bus.dirty = true;
      d.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('#koAudioOut').addEventListener('click', () => { void this.toggleAudioOut(); });
    void this.autoConnect();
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

  /** VERBINDEN: Ergebnis kommt aus dem tatsächlichen Verbindungsablauf (open → GREET → LIST), kein Timeout-Raten */
  async connect(): Promise<void> {
    KO2.manual = true; KO2.pending = null;
    const st = await MIDI.connect(true);
    if (st === 'na') { KO2.manual = false; status('WEBMIDI FEHLT · BITTE CHROME ODER EDGE VERWENDEN', 'err', 6000); return; }
    if (st === 'denied') { KO2.manual = false; status('ZUGRIFF ABGELEHNT · IM BROWSER „MIDI-GERÄTE STEUERN“ ERLAUBEN (SCHLOSS-SYMBOL IN DER ADRESSLEISTE)', 'err', 8000); return; }
    const r = KO2.pending ? await KO2.pending : KO2.state;
    KO2.manual = false;
    if (r !== 'ready' && r !== 'busy-op') status(KO2.msg(r), 'err', 9000);
    bus.dirty = true;
  },

  /**
   * Auto-Connect beim Start: nur wenn schon einmal erfolgreich verbunden wurde und der Browser das SysEx-Recht
   * bereits erteilt hat (keine Abfrage ohne Knopfdruck). Danach übernimmt der Hot-Plug-Wächter.
   */
  async autoConnect(): Promise<void> {
    let flag = false;
    try { flag = localStorage.getItem('kolab.ko2auto') === '1'; } catch { /* ok */ }
    if (!flag || !MIDI.supported) return;
    const sim = import.meta.env.DEV && new URLSearchParams(location.search).has('ko2sim');
    if (!sim) {
      try {
        const p = await navigator.permissions.query({ name: 'midi', sysex: true } as unknown as PermissionDescriptor);
        if (p.state !== 'granted') return;
      } catch { return; }
    }
    KO2.log('autostart');
    await MIDI.connect(true);
    bus.dirty = true;
  },

  sigDiag: '',
  /** Diagnose-JSON (Seriennummer auf die letzten 4 Zeichen gekürzt) */
  diagnose(): Record<string, unknown> {
    const mask = (v: string) => v.length > 4 ? '…' + v.slice(-4) : v;
    const secret = (k: string) => /serial|chip/i.test(k);
    const info = KO2.info ? Object.fromEntries(Object.entries(KO2.info).map(([k, v]) => [k, secret(k) ? mask(v) : v])) : null;
    let raw = KO2.greetRaw;
    if (KO2.info) for (const [k, v] of Object.entries(KO2.info)) if (secret(k) && v) raw = raw.split(v).join(mask(v));
    return {
      app: 'KO-LAB', time: new Date().toISOString(), userAgent: navigator.userAgent,
      midiState: MIDI.state, sysexEnabled: MIDI.access ? MIDI.access.sysexEnabled : null,
      ports: MIDI.portInfo(),
      ko2: {
        state: KO2.state, lastError: KO2.lastError, greetError: KO2.greetError, portName: KO2.portName,
        greet: info, greetRaw: raw, slots: KO2.slots.length,
        busyWhy: KO2.state === 'busy' ? KO2.busyWhy : undefined,
        foreign: KO2.client ? { count: KO2.client.foreign.count, last: KO2.client.foreign.last ? new Date(KO2.client.foreign.last).toISOString().slice(11, 23) : '' } : null,
        history: KO2.history.map(h => new Date(h.t).toISOString().slice(11, 23) + ' ' + h.ev),
        frames: KO2.frames.map(f => ({ t: new Date(f.t).toISOString().slice(11, 23), dir: f.dir, len: f.len, hex: f.hex })),
      },
      midiEvents: MIDI.events.map(e => new Date(e.t).toISOString().slice(11, 23) + ' ' + e.ev),
    };
  },
  async copyDiag(): Promise<void> { await copyText(JSON.stringify(this.diagnose(), null, 2)); },
  renderDiag(): void {
    const box = $('#koDiag') as HTMLDetailsElement;
    if (!box.open) return;
    const ports = MIDI.portInfo();
    const f = KO2.info;
    const sig = JSON.stringify(ports) + KO2.state + KO2.lastError + KO2.greetError + (f ? JSON.stringify(f) : '') + MIDI.state;
    if (sig === this.sigDiag) return;
    this.sigDiag = sig;
    $('#koPorts').innerHTML = ports.length
      ? ports.map(p => `<div class="ko-port${p.driver === 'ko2' ? ' ko' : ''}"><b>${p.type === 'input' ? 'IN' : 'OUT'}</b><span class="nm">${esc(p.name || '—')}</span><span>${esc(p.manufacturer || '—')}</span><span>${esc(p.state)} / ${esc(p.connection)}</span><span>${p.driver ? esc(p.driver.toUpperCase()) : '—'}${p.partner ? ' ↔ ' + esc(p.partner) : p.type === 'input' ? ' ↔ <em>KEIN AUSGANG</em>' : ''}</span></div>`).join('')
      : `<div class="ko-empty">${MIDI.access ? 'KEINE MIDI-PORTS' : 'NOCH KEIN MIDI-ZUGRIFF · OBEN AUF „VERBINDEN“ TIPPEN'}</div>`;
    const os = f && (f.os_version || f.sw_version);
    $('#koDiagInfo').textContent = `SYSEX ${MIDI.access ? (MIDI.access.sysexEnabled ? 'JA' : 'NEIN') : '—'} · ZUSTAND ${KO2.state.toUpperCase()}`
      + (f ? ` · GREET ${(f.product || f.sku || '?').toUpperCase()}${os ? ' OS ' + os : ''}` : KO2.greetError ? ' · GREET: KEINE ANTWORT' : '')
      + (KO2.lastError ? ' · ' + KO2.lastError.toUpperCase() : '');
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

  async deleteOne(slot: number): Promise<void> {
    const s = KO2.occupied(slot); if (!s) return;
    if (!window.confirm(`Slot ${slot} „${(s.name || '').replace(/\.pcm$/i, '')}“ ENDGÜLTIG vom K.O. II löschen?

Pads in Projekten, die dieses Sample nutzen, bleiben danach stumm. Das lässt sich nicht rückgängig machen.`)) return;
    await KO2.remove([slot]);
    this.dev.prune(KO2.slots.map(x => x.slot));
    this.sigDev = ''; bus.dirty = true;
  },

  /** Länge eines Slots, sobald Metadaten oder Wellenform bekannt sind */
  slotSec(slot: number, bytes: number): number | null {
    const w = KO2.waves.get(slot);
    if (w) return w.buf.duration;
    const m = (KO2.occupied(slot) as (Ko2Slot & { meta?: Ko2SampleMeta }) | null)?.meta;
    if (m && Number(m.samplerate)) return bytes / (2 * (m.channels === 2 ? 2 : 1)) / Number(m.samplerate);
    return null;
  },

  planNow() {
    const start = Number(($('#koStart') as HTMLInputElement).value) || 1;
    const samples = STATE.samples.filter(s => this.src.set.has(s.id));
    return KO2.plan(samples, start, this.skip);
  },

  async upload(): Promise<void> {
    const plan = this.planNow();
    if (!plan.length) { status('ERST KO-LAB-SAMPLES MARKIEREN', 'err', 2500); return; }
    const repl = plan.filter(p => p.replaces);
    if (repl.length && !window.confirm(`${repl.length} belegte${repl.length > 1 ? '' : 'n'} Slot${repl.length > 1 ? 's' : ''} werden ERSETZT:\n\n${repl.slice(0, 12).map(p => `${p.slot}: ${p.replaces!.name}`).join('\n')}\n\nFortfahren?`)) return;
    if (plan.length < this.src.set.size) status(`NUR ${plan.length} VON ${this.src.set.size} PASSEN BIS SLOT 999`, 'err', 4000);
    await KO2.upload(plan);
    this.sigDev = ''; bus.dirty = true;
  },

  /** WIEDERGABE ÜBER K.O. II: Live-Kontext (Vorschau, Pads, SEQ) auf das USB-Audio-Gerät des K.O. II legen */
  async toggleAudioOut(): Promise<void> {
    if (!OUTPUT.supported) { status('AUSGABEGERÄT WÄHLEN KANN DIESER BROWSER NICHT (CHROME/EDGE AB 110)', 'err', 5000); return; }
    const on = !!OUTPUT.active && OUTPUT.active === OUTPUT.ko2()?.deviceId;
    if (on) { await OUTPUT.choose(''); bus.dirty = true; return; }
    await OUTPUT.refresh();
    if (!OUTPUT.ko2() && OUTPUT.namesHidden) await OUTPUT.unlockNames();
    const d = OUTPUT.ko2();
    if (!d) { status('K.O. II NICHT ALS AUDIO-AUSGANG GEFUNDEN · ' + this.audioHint(), 'err', 6000); bus.dirty = true; return; }
    await OUTPUT.choose(d.deviceId);
    bus.dirty = true;
  },
  audioHint(): string {
    const os = KO2.info?.os_version || KO2.info?.sw_version || '';
    const old = /^(\d+)\.(\d+)/.exec(os);
    if (old && (+old[1] < 2 || (+old[1] === 2 && +old[2] < 5))) return `USB-AUDIO AB OS 2.5 · GERÄT HAT OS ${os}`;
    return OUTPUT.namesHidden ? 'GERÄTENAMEN NOCH VERBORGEN · MIKROFON-ZUGRIFF ERLAUBEN' : 'USB-AUDIO AB OS 2.5 · KABEL PRÜFEN';
  },

  /** Wird aus UI.refresh aufgerufen, wenn der Tab sichtbar ist */
  refresh(): void {
    const st = KO2.state, busy = st === 'busy-op', live = st === 'ready' || busy;
    // Kopf: `EP-133 · OS 2.5.1 · VERBUNDEN`
    $('#koPort').textContent = KO2.headline();
    $('#koPort').classList.toggle('bad', !live && st !== 'off' && st !== 'connecting');
    $('#koConnect').classList.toggle('on', live);
    $('#koConnectLbl').textContent = live ? 'VERBUNDEN' : st === 'connecting' ? 'VERBINDE …' : 'VERBINDEN';
    ($('#koConnect') as HTMLButtonElement).disabled = st === 'connecting';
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
    const ko2Out = OUTPUT.ko2(), audioOn = !!ko2Out && OUTPUT.active === ko2Out.deviceId;
    $('#koAudioOut').classList.toggle('on', audioOn);
    $('#koAudioHint').textContent = !OUTPUT.supported ? 'BROWSER KANN KEIN AUSGABEGERÄT WÄHLEN'
      : audioOn ? `VORSCHAU, PADS, KEYS UND SEQ KLINGEN AUS DEM K.O. II · ${OUTPUT.latencyMs() ?? '—'} MS`
      : ko2Out ? 'K.O. II ALS AUDIO-AUSGANG ERKANNT' : 'K.O. II NICHT ALS AUDIO-GERÄT GEFUNDEN · ' + this.audioHint();
    ($('#koUpload') as HTMLButtonElement).textContent = plan.length ? `${plan.length} SAMPLE${plan.length > 1 ? 'S' : ''} AUF DEN K.O. II ÜBERTRAGEN` : 'AUF DEN K.O. II ÜBERTRAGEN';
    // Upload-Plan
    if (!plan.length) $('#koPlan').innerHTML = this.src.set.size ? 'KEIN FREIER SLOT AB DIESEM START-SLOT' : 'OBEN SAMPLES MARKIEREN, DANN ZIEL-BANK ODER START-SLOT WÄHLEN.';
    else {
      const repl = plan.filter(p => p.replaces).length;
      $('#koPlan').innerHTML = `<b>${plan.length}</b> → SLOTS <b>${plan.map(p => p.slot).slice(0, 8).join(', ')}${plan.length > 8 ? ' …' : ''}</b> · CA. <b>${fmtBytes(Math.max(0, planBytes))}</b> · ${ko2RateLabel(KO2.uploadRate)} / 16 BIT`
        + (repl ? ` · <span class="warn">ERSETZT ${repl} BELEGTE SLOT${repl > 1 ? 'S' : ''}</span>` : '')
        + (used + planBytes > cap ? ' · <span class="warn">PASST NICHT IN DEN SPEICHER</span>' : '');
    }
    // Filter-Leiste mit Zählern
    const counts = KO2_BANKS.map(b => KO2.slots.filter(s => s.slot >= b.from && s.slot <= b.to).length);
    const fsig = this.filter + '|' + counts.join(',') + '|' + KO2.slots.length;
    if (fsig !== this.sigFilter) {
      this.sigFilter = fsig;
      $('#koFilter').innerHTML = `<button data-v="-1" class="${this.filter < 0 ? 'on' : ''}"><b>ALLE</b><small>${KO2.slots.length}</small></button>` +
        KO2_BANKS.map((b, i) => `<button data-v="${i}" class="${this.filter === i ? 'on' : ''}"><b>${b.label}</b><small>${b.from}–${b.to} · ${counts[i]}</small></button>`).join('');
    }
    this.renderSrc();
    this.renderDev();
    this.renderDiag();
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
      ? STATE.samples.map((s, i) => `<div class="ko-row${this.src.set.has(s.id) ? ' sel' : ''}" data-id="${s.id}" draggable="true"><span class="ck"></span><span class="sn">${String(i + 1).padStart(2, '0')}</span><span class="nm">${esc(s.name)}</span><span class="sz">≈${fmtBytes(this.estBytes(s.id))}</span><span></span></div>`).join('')
      : '<div class="ko-empty">NOCH KEINE SAMPLES IN KO-LAB · UNTEN STARTER KIT ODER DATEIEN</div>';
  },

  renderDev(): void {
    const vis = new Set(this.visibleSlots());
    this.dev.prune(KO2.slots.map(s => s.slot));
    $('#koSelInfo').textContent = `${this.dev.set.size} MARKIERT`;
    const sig = KO2.state + '|' + this.filter + '|' + KO2.waves.size + '|' + KO2.slots.map(s => s.slot + s.name + s.bytes + ((s as { meta?: unknown }).meta ? 'm' : '') + (this.dev.set.has(s.slot) ? '*' : '')).join(',');
    if (sig === this.sigDev) return;
    this.sigDev = sig;
    if (!KO2.client && !KO2.slots.length) {
      $('#koSlots').innerHTML = `<div class="ko-empty">${KO2.state === 'off' ? 'K.O. II PER USB-C ANSCHLIESSEN, EINSCHALTEN UND OBEN AUF „VERBINDEN“ TIPPEN' : esc(KO2.msg())}${KO2.state === 'nooutput' || KO2.state === 'noanswer' ? '<br><br>UNTEN „PORTS · DIAGNOSE“ ÖFFNEN' : ''}</div>`;
      return;
    }
    let h = '', lastBank = '';
    for (const s of KO2.slots) {
      if (!vis.has(s.slot)) continue;
      const b = bankOf(s.slot).label;
      if (b !== lastBank) { h += `<div class="ko-row bank">${b}</div>`; lastBank = b; }
      const sec = this.slotSec(s.slot, s.bytes);
      h += `<div class="ko-row dv${this.dev.set.has(s.slot) ? ' sel' : ''}" data-slot="${s.slot}" draggable="true"><span class="ck"></span><span class="sn">${String(s.slot).padStart(3, '0')}</span><span class="nm">${esc((s.name || '—').replace(/\.pcm$/i, ''))}</span><span class="sz">${sec != null ? sec.toFixed(1) + ' S' : ''}</span><span class="sz">${fmtBytes(s.bytes)}</span><button class="pl" data-play="${s.slot}" title="Am Gerät vorhören" aria-label="Slot ${s.slot} vorhören">▶</button><button class="pl" data-pull1="${s.slot}" title="Nach KO-LAB holen" aria-label="Slot ${s.slot} zurückholen">↓</button><button class="pl x" data-del="${s.slot}" title="Vom K.O. II löschen" aria-label="Slot ${s.slot} löschen">✕</button></div>`;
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

