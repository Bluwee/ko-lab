/* =====================================================================
   K.O. II · GERÄT – Oberfläche für den direkten USB-C-Zugriff
   Links: KO-LAB-Samples auswählen → auf Slots übertragen. Rechts: Slots auf dem Gerät
   (Mehrfachauswahl, Vorhören, Umbenennen, Zurückholen, Löschen). Echter Speicherbalken.
   ===================================================================== */
import { copyText } from './clip';
import { OUTPUT } from '../audio/output';
import { KO2, bankOf } from '../midi/ko2Device';
import { MIDI } from '../midi/manager';
import { KO2_RATES, ko2RateLabel, type Ko2Rate, type Ko2SampleMeta, type Ko2Slot } from '../midi/ko2Sysex';
import { bus, status } from '../state/bus';
import { LIBRARY } from '../state/library';
import { PLAN } from '../state/slotPlan';
import { STATE, type Sample } from '../state/store';
import type { UploadPlanItem } from '../midi/ko2Device';
import { modal } from './components';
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
  /** Index in PLAN.cats (-1 = ALLE, -2 = UNSORTIERT, nur KO-LAB) – abgeleitet aus LIBRARY.cat, damit KICK in beiden Ansichten KICK bleibt */
  get filter(): number { return LIBRARY.cat === '_none' ? -2 : PLAN.cats.findIndex(c => c.id === LIBRARY.cat); },
  set filter(v: number) { LIBRARY.setCat(v >= 0 && PLAN.cats[v] ? PLAN.cats[v].id : v === -2 ? '_none' : ''); },
  skip: true,
  /** ZIEL = NACH KATEGORIE (Runde 11) statt fortlaufend ab Slot */
  auto: true,
  sigDev: '', sigFilter: '', planRev: -1,

  build(): void {
    $('#koConnect').addEventListener('click', () => { void this.connect(); });
    $('#koRefresh').addEventListener('click', () => { void KO2.refresh(); });
    $('#koCap').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) KO2.setCapacity(b.dataset.v === '64' ? 64 : 128); });
    // ALLE MARKIEREN wirkt auf die sichtbare Liste (Quelle KO-LAB oder K.O. II), AUFHEBEN auf beide
    $('#koAll').addEventListener('click', () => {
      if ($('#homeLib').dataset.view === 'lab') { this.src.all(LIBRARY.visibleSamples().map(s => s.id)); bus.dirty = true; } else this.selectAll();
    });
    $('#selClear').addEventListener('click', () => { this.src.clear(); this.dev.clear(); bus.dirty = true; });
    $('#koRate').innerHTML = KO2_RATES.map(r => `<button data-v="${r}">${ko2RateLabel(r)}<small>${r === 46875 ? 'STANDARD' : 'AB OS 2.5'}</small></button>`).join('');
    $('#koRate').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) KO2.setUploadRate(Number(b.dataset.v) as Ko2Rate); });
    $('#koSkip').addEventListener('click', () => { this.skip = !this.skip; bus.dirty = true; });
    $('#koStart').addEventListener('input', () => { this.auto = false; bus.dirty = true; });
    $('#koTargetBank').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const bank = PLAN.cats[+b.dataset.v!]; if (!bank) return;
      let s: number = bank.from;
      if (this.skip) while (s <= bank.to && KO2.occupied(s)) s++;
      ($('#koStart') as HTMLInputElement).value = String(Math.min(s, 999));
      this.auto = false; bus.dirty = true;
    });
    $('#koAutoT').addEventListener('click', () => { this.auto = !this.auto; bus.dirty = true; });
    $('#koFilter').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) { this.filter = +b.dataset.v!; bus.dirty = true; } });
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
    $('#koOrphans').addEventListener('click', () => { void this.orphans(); });
    $('#koMono').addEventListener('click', () => KO2.setMono(!KO2.monoUpload));
    $('#koUpMode').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) KO2.setUploadMode(b.dataset.v === 'legacy' ? 'legacy' : 'tool'); });
    // Fortschritt pro Datenseite: nur der Balken, kein UI-Neuaufbau
    KO2.onProgress = () => { ($('#koProgI') as HTMLElement).style.width = Math.round(KO2.progress.frac * 100) + '%'; };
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
      app: 'KO-LAB', version: __APP_VERSION__, time: new Date().toISOString(), userAgent: navigator.userAgent,
      midiState: MIDI.state, sysexEnabled: MIDI.access ? MIDI.access.sysexEnabled : null,
      ports: MIDI.portInfo(),
      ko2: {
        state: KO2.state, lastError: KO2.lastError, greetError: KO2.greetError, portName: KO2.portName,
        greet: info, greetRaw: raw, slots: KO2.slots.length,
        busyWhy: KO2.state === 'busy' ? KO2.busyWhy : undefined,
        foreign: KO2.client ? { count: KO2.client.foreign.count, last: KO2.client.foreign.last ? new Date(KO2.client.foreign.last).toISOString().slice(11, 23) : '' } : null,
        history: KO2.history.map(h => new Date(h.t).toISOString().slice(11, 23) + ' ' + h.ev),
        uploadMode: KO2.uploadMode, uploadRate: KO2.uploadRate, monoUpload: KO2.monoUpload,
        uploads: KO2.uploadLog,
        frames: KO2.frames.map(f => ({ t: new Date(f.t).toISOString().slice(11, 23), dir: f.dir, len: f.len, hex: f.hex })),
      },
      midiEvents: MIDI.events.map(e => new Date(e.t).toISOString().slice(11, 23) + ' ' + e.ev),
    };
  },
  /** ⚙ VERWAISTE DATEIEN SUCHEN: anzeigen, nach Rückfrage löschen (gibt Speicher frei) */
  async orphans(): Promise<void> {
    // Ergebnis direkt neben dem Knopf – die Statuszeile ist hinter dem ⚙-Panel nicht zu sehen
    const info = $('#koOrphInfo'), say = (t: string) => { info.textContent = t; };
    if (KO2.state !== 'ready') { say(KO2.state === 'busy-op' ? 'K.O. II ist gerade beschäftigt – gleich nochmal.' : 'Erst den K.O. II verbinden, dann suchen.'); return; }
    say('Suche läuft …');
    const r = await KO2.findOrphans();
    if (!r) { say('Suche fehlgeschlagen: ' + (KO2.lastError || KO2.msg())); return; }
    const list = r.found;
    if (!list.length) { say(`Keine verwaisten Dateien · ${r.checked} Einträge unter /sounds geprüft (${fmtBytes(r.bytes)}).`); return; }
    say(`${list.length} verwaiste Datei${list.length > 1 ? 'en' : ''} gefunden – Löschen im Dialog bestätigen.`);
    const body = document.createElement('div');
    body.innerHTML = `<p class="txt">${list.length} Datei${list.length > 1 ? 'en' : ''} · ${fmtBytes(list.reduce((a, o) => a + o.size, 0))} unter /sounds ohne gültigen Sample-Eintrag. Projekte bleiben unberührt.</p>` +
      `<ul class="sum">${list.slice(0, 40).map(o => `<li>fid ${o.fid} · ${fmtBytes(o.size)} · ${esc(o.name || '—')} · ${o.why}</li>`).join('')}${list.length > 40 ? '<li>…</li>' : ''}</ul>`;
    if (!(await modal({ title: 'VERWAISTE DATEIEN', body, ok: `${list.length} LÖSCHEN`, cancel: 'ABBRECHEN' }))) { say('Nichts gelöscht.'); return; }
    const n = await KO2.deleteOrphans(list.map(o => o.fid));
    say(`${n} von ${list.length} gelöscht · Speicher ist wieder frei.`);
    status(`${n} VERWAISTE DATEI${n === 1 ? '' : 'EN'} GELÖSCHT`, 'ok', 5000);
    this.sigDev = ''; bus.dirty = true;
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
    const b = this.filter >= 0 ? PLAN.cats[this.filter] : null;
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
    const samples = LIBRARY.visibleSamples().filter(s => this.src.set.has(s.id));
    return this.auto ? KO2.planByCat(samples, this.skip).items : KO2.plan(samples, start, this.skip);
  },
  /** Vorschau „8 PERC → 312–319 · 2 KICK → 46, 47“ */
  planText(plan: UploadPlanItem[]): string {
    const g = new Map<string, number[]>();
    for (const p of plan) { const n = PLAN.of(p.slot)?.name || '?'; g.set(n, [...(g.get(n) || []), p.slot]); }
    return [...g].map(([n, s]) => {
      const run = s.every((x, i) => !i || x === s[i - 1] + 1);
      return `<b>${s.length} ${esc(n)}</b> → ${run && s.length > 2 ? s[0] + '–' + s[s.length - 1] : s.slice(0, 6).join(', ') + (s.length > 6 ? ' …' : '')}`;
    }).join(' · ');
  },

  async upload(): Promise<void> {
    let plan = this.planNow();
    if (this.auto) {
      const samples = LIBRARY.visibleSamples().filter(s => this.src.set.has(s.id));
      const r = KO2.planByCat(samples, this.skip);
      if (r.over.length) {
        const body = document.createElement('p'); body.className = 'txt';
        body.textContent = `${r.over.length} Sample${r.over.length > 1 ? 's passen' : ' passt'} nicht mehr in ${r.over.length > 1 ? 'ihre' : 'seine'} Kategorie (${r.over.slice(0, 4).map(s => s.name).join(', ')}${r.over.length > 4 ? ' …' : ''}). Alternativ den Slot-Plan unter ⚙ ändern.`;
        const fb = PLAN.fallback();
        if (!(await modal({ title: 'KATEGORIE VOLL', body, ok: `IN ${fb.name} LADEN`, cancel: 'ABBRECHEN' }))) return;
        const used = new Set(r.items.map(p => p.slot));
        const extra = KO2.planByCat(r.over, this.skip, fb, used);
        if (extra.over.length) status(`${extra.over.length} PASSEN AUCH NICHT IN ${fb.name}`, 'err', 4000);
        plan = [...r.items, ...extra.items];
      }
    }
    if (!plan.length) { status('ERST KO-LAB-SAMPLES MARKIEREN', 'err', 2500); return; }
    const repl = plan.filter(p => p.replaces);
    if (repl.length && !window.confirm(`${repl.length} belegte${repl.length > 1 ? '' : 'n'} Slot${repl.length > 1 ? 's' : ''} werden ERSETZT:\n\n${repl.slice(0, 12).map(p => `${p.slot}: ${p.replaces!.name}`).join('\n')}\n\nFortfahren?`)) return;
    // Freier Speicher vs. Gesamtgröße (Schätzung) – vorher stoppen statt mitten im Lauf
    const need = plan.reduce((a, p) => a + this.estBytes(p.smp.id) - (p.replaces ? p.replaces.bytes : 0), 0), free = KO2.capacityMb * MB - KO2.usedBytes();
    if (need > free) { status(`PASST NICHT: BRAUCHT CA. ${fmtBytes(need)}, FREI ${fmtBytes(Math.max(0, free))} · STEREO ALS MONO ODER NIEDRIGERE UPLOAD-RATE WÄHLEN`, 'err', 9000); return; }
    if (!this.auto && plan.length < this.src.set.size) status(`NUR ${plan.length} VON ${this.src.set.size} PASSEN BIS SLOT 999`, 'err', 4000);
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
    if (old && (+old[1] < 2 || (+old[1] === 2 && +old[2] < 5))) return `USB-AUDIO AB OS 2.5 · K.O. II HAT OS ${os}`;
    return OUTPUT.namesHidden ? 'GERÄTENAMEN NOCH VERBORGEN · MIKROFON-ZUGRIFF ERLAUBEN' : 'USB-AUDIO AB OS 2.5 · KABEL PRÜFEN';
  },

  /** Wird aus UI.refresh aufgerufen, wenn der Tab sichtbar ist */
  refresh(): void {
    const st = KO2.state, busy = st === 'busy-op', live = st === 'ready' || busy;
    // Kopf: `EP-133 · OS 2.5.1 · VERBUNDEN`
    $('#koPort').textContent = KO2.headline();
    $('#koPort').classList.toggle('bad', !live && st !== 'off' && st !== 'connecting');
    $('#koConnect').classList.toggle('on', live);
    $('#koConnectLbl').textContent = live ? 'NEU VERBINDEN' : st === 'connecting' ? 'VERBINDE …' : 'VERBINDEN';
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
    const de1 = (v: number) => v.toFixed(1).replace('.', ',');
    $('#koMemTxt').textContent = `${de1(used / MB)} / ${KO2.capacityMb} MB · FREI ${de1(Math.max(0, (cap - used) / MB))} MB`;
    document.querySelectorAll('#koCap button').forEach(b => b.classList.toggle('on', Number((b as HTMLElement).dataset.v) === KO2.capacityMb));
    // Fortschritt
    $('#koProg').classList.toggle('on', busy && !!KO2.progress.label);
    ($('#koProgI') as HTMLElement).style.width = Math.round(KO2.progress.frac * 100) + '%';
    $('#koProgT').textContent = KO2.progress.label;
    // Buttons
    const can = st === 'ready';
    ($('#koRefresh') as HTMLButtonElement).disabled = !can;
    ['#koDelete', '#koPull', '#koNames'].forEach(id => { ($(id) as HTMLButtonElement).disabled = !can || (id !== '#koNames' && !this.dev.set.size); });
    ($('#koRename') as HTMLButtonElement).disabled = !can || this.dev.set.size !== 1;
    $('#koSkip').classList.toggle('on', this.skip);
    $('#koAutoT').classList.toggle('on', this.auto);
    $('#koMono').classList.toggle('on', KO2.monoUpload);
    document.querySelectorAll('#koUpMode button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.v === KO2.uploadMode));
    $('#koUpModeHint').textContent = KO2.uploadMode === 'tool'
      ? 'Kanäle und Samplerate gehen beim Anlegen der Datei mit – wie beim offiziellen Sample-Tool.'
      : 'Alter Weg: Datei als NNN.pcm, Kanäle/Rate/Name erst nach dem Upload. Nur zum Vergleich.';
    $('#koStart').classList.toggle('dim', this.auto);
    document.querySelectorAll('#koRate button').forEach(b => b.classList.toggle('on', Number((b as HTMLElement).dataset.v) === KO2.uploadRate));
    $('#koRateHint').textContent = KO2.uploadRate === 46875
      ? 'NATIVE RATE DES K.O. II · VOLLE BANDBREITE'
      : `${ko2RateLabel(KO2.uploadRate)} · CA. ${Math.round((1 - KO2.uploadRate / 46875) * 100)} % WENIGER SPEICHER · BRAUCHT OS 2.5 · BANDBREITE BIS ${(KO2.uploadRate / 2000).toFixed(1)} KHZ`;
    const ko2Out = OUTPUT.ko2(), audioOn = !!ko2Out && OUTPUT.active === ko2Out.deviceId;
    $('#koAudioOut').classList.toggle('on', audioOn);
    $('#koAudioHint').textContent = !OUTPUT.supported ? 'BROWSER KANN KEIN AUSGABEGERÄT WÄHLEN'
      : audioOn ? `VORSCHAU, PADS, KEYS UND SEQ KLINGEN AUS DEM K.O. II · ${OUTPUT.latencyMs() ?? '—'} MS`
      : ko2Out ? 'K.O. II ALS AUDIO-AUSGANG ERKANNT' : 'K.O. II NICHT ALS AUDIO-GERÄT GEFUNDEN · ' + this.audioHint();
    // Upload-Plan
    if (!plan.length) $('#koPlan').innerHTML = this.src.set.size ? 'Ab diesem Slot ist nichts mehr frei.' : '';
    else {
      const repl = plan.filter(p => p.replaces).length;
      $('#koPlan').innerHTML = (this.auto ? this.planText(plan) : `<b>${plan.length}</b> → Slot <b>${plan.map(p => p.slot).slice(0, 8).join(', ')}${plan.length > 8 ? ' …' : ''}</b>`) + ` · ca. <b>${fmtBytes(Math.max(0, planBytes))}</b> · ${ko2RateLabel(KO2.uploadRate).replace('KHZ', 'kHz')}`
        + (repl ? ` · <span class="warn">ersetzt ${repl} belegte${repl > 1 ? '' : 'n'} Slot${repl > 1 ? 's' : ''}</span>` : '')
        + (used + planBytes > cap ? ' · <span class="warn">passt nicht in den Speicher</span>' : '');
    }
    // Filter-Leiste (eigener Slot-Plan) mit Zählern und Speicher je Kategorie
    if (this.planRev !== PLAN.rev) {
      this.planRev = PLAN.rev;
      if (this.filter >= PLAN.cats.length) this.filter = -1;
      $('#koTargetBank').innerHTML = PLAN.cats.map((b, i) => `<button data-v="${i}" title="${b.name} · Slots ${b.from}–${b.to}">${b.name}<small>${b.from}–${b.to}</small></button>`).join('');
    }
    const counts = PLAN.cats.map(b => KO2.slots.filter(s => s.slot >= b.from && s.slot <= b.to));
    // Ansicht KO-LAB: dieselbe Reiter-Leiste, gezählt werden die Samples (geöffneter Ordner oder alle) + UNSORTIERT
    const lab = $('#homeLib').dataset.view === 'lab';
    if (lab) {
      const fo = LIBRARY.open();
      const base = fo ? fo.items.map(x => STATE.samples.find(s => s.id === x.sampleId)).filter((s): s is Sample => !!s) : STATE.samples;
      const lc = PLAN.cats.map(c => base.filter(s => LIBRARY.inCat(s, c.id)).length), none = base.filter(s => LIBRARY.inCat(s, '_none')).length;
      const lsig = 'lab|' + this.filter + '|' + PLAN.rev + '|' + lc.join(',') + '|' + none + '|' + base.length;
      if (lsig !== this.sigFilter) {
        this.sigFilter = lsig;
        $('#koFilter').innerHTML = `<button data-v="-1" class="${this.filter === -1 ? 'on' : ''}" title="Alle Kategorien"><b>ALLE</b><small>${base.length}</small></button>` +
          PLAN.cats.map((c, i) => `<button data-v="${i}" class="${this.filter === i ? 'on' : ''}" title="${esc(c.name)} · Samples hierher ziehen = Kategorie ändern"><b>${esc(c.name)}</b><small>${lc[i]}</small></button>`).join('') +
          (none || this.filter === -2 ? `<button data-v="-2" class="${this.filter === -2 ? 'on' : ''}" title="Ohne Kategorie"><b>UNSORTIERT</b><small>${none}</small></button>` : '');
      }
    }
    const fsig = this.filter + '|' + PLAN.rev + '|' + counts.map(c => c.length).join(',') + '|' + KO2.slots.length + '|' + live;
    if (!lab && fsig !== this.sigFilter) {
      this.sigFilter = fsig;
      const n = (c: number) => (live ? `<small>${c}</small>` : '');
      $('#koFilter').innerHTML = `<button data-v="-1" class="${this.filter < 0 ? 'on' : ''}" title="Alle Bänke"><b>ALLE</b>${n(KO2.slots.length)}</button>` +
        PLAN.cats.map((b, i) => `<button data-v="${i}" class="${this.filter === i ? 'on' : ''}" title="${b.name} · Slots ${b.from}–${b.to} · ${counts[i].length} belegt · ${fmtBytes(counts[i].reduce((a, s) => a + s.bytes, 0))}"><b>${b.name}</b>${n(counts[i].length)}</button>`).join('');
    }
    this.renderDev();
    this.renderDiag();
  },

  estBytes(id: number): number {
    const s = STATE.samples.find(x => x.id === id); if (!s) return 0;
    const st = (s.analysis?.ch ?? s.buffer.numberOfChannels) === 2 && KO2.monoUpload ? 0.5 : 1;
    return Math.round(estimateExport(s).bytes * st * KO2.uploadRate / s.settings.workshop.rate);
  },

  renderDev(): void {
    const vis = new Set(this.visibleSlots());
    this.dev.prune(KO2.slots.map(s => s.slot));
    const sig = KO2.state + '|' + this.filter + '|' + KO2.waves.size + '|' + KO2.slots.map(s => s.slot + s.name + s.bytes + ((s as { meta?: unknown }).meta ? 'm' : '') + (this.dev.set.has(s.slot) ? '*' : '')).join(',');
    if (sig === this.sigDev) return;
    this.sigDev = sig;
    if (!KO2.client && !KO2.slots.length) { $('#koSlots').innerHTML = ''; return; }   // leerer Zustand: home/library.ts
    let h = '', lastBank = '';
    for (const s of KO2.slots) {
      if (!vis.has(s.slot)) continue;
      const b = bankOf(s.slot).label;
      if (b !== lastBank) { h += `<div class="ko-row bank">${b}</div>`; lastBank = b; }
      const sec = this.slotSec(s.slot, s.bytes);
      h += `<div class="ko-row dv${this.dev.set.has(s.slot) ? ' sel' : ''}" data-slot="${s.slot}" draggable="true"><span class="ck"></span><span class="sn">${String(s.slot).padStart(3, '0')}</span><span class="nm">${esc((s.name || '—').replace(/\.pcm$/i, ''))}</span><span class="sz">${sec != null ? sec.toFixed(1) + ' S' : ''}</span><span class="sz">${fmtBytes(s.bytes)}</span><button class="pl" data-play="${s.slot}" title="Am K.O. II vorhören" aria-label="Slot ${s.slot} vorhören">▶</button><button class="pl" data-pull1="${s.slot}" title="Nach KO-LAB holen" aria-label="Slot ${s.slot} zurückholen">↓</button><button class="pl x" data-del="${s.slot}" title="Vom K.O. II löschen" aria-label="Slot ${s.slot} löschen">✕</button></div>`;
    }
    $('#koSlots').innerHTML = h || '<div class="ko-empty">IN DIESER BANK IST NICHTS BELEGT</div>';
  },

  /** Tastatur (nur im K.O.-II-Tab, Ansicht K.O. II – KO-LAB: home/library.ts): Strg+A, Entf, Esc. true = verarbeitet */
  key(e: KeyboardEvent): boolean {
    if ($('#homeLib').dataset.view === 'lab') return false;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); this.selectAll(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); void this.deleteSel(); return true; }
    if (e.key === 'Escape') { this.dev.clear(); this.src.clear(); bus.dirty = true; return true; }
    return false;
  },
};

