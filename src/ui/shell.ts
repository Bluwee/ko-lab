/* =====================================================================
   KOPF & NAVIGATION (Runde 9)
   Eine Kopfzeile: Logo · 4 Tabs nach Arbeitsablauf · gewähltes Sample · Statuspille · ? · ⚙.
   Technik (Ausgabegerät, Latenz, Speichergröße, Rate, Ports, Diagnose) liegt im System-Panel.
   Schmal (< 760 px): Tabs als feste untere Leiste (CSS), Kopf = Logo · Pille · ? · ⚙.
   Interne Tab-IDs bleiben ko2/prep/chop/play/mic – BEARBEITEN = prep + chop (Unterschalter FX | CHOP).
   ===================================================================== */
import { OUTPUT } from '../audio/output';
import { KO2 } from '../midi/ko2Device';
import { bus } from '../state/bus';
import { STORAGE } from '../state/db';
import { LIBRARY } from '../state/library';
import { PERSIST } from '../state/persist';
import { STATE, current, type Tab } from '../state/store';
import { setTab } from './actions';
import { closeSheets, sheet, type Sheet } from './components';
import { DEVICEUI } from './device';
import { $ } from './dom';
import { HOME } from './home';
import { PLANUI } from './slotPlanUI';

/** Aus package.json (vite.config.ts → define) – nie hier pflegen */
export const APP_VERSION = __APP_VERSION__;

export const SHELL = {
  sys: null as unknown as Sheet,
  help: null as unknown as Sheet,
  lastEdit: 'prep' as 'prep' | 'chop',
  sig: '',

  /** Vor allen anderen build()-Aufrufen: verschiebt die Panel-Inhalte (IDs bleiben gleich) */
  build(): void {
    this.sys = sheet({ id: 'sysSheet', title: 'SYSTEM', body: $('#sysBody'), trigger: $('#btnSys') });
    this.help = sheet({ id: 'helpSheet', title: 'HILFE', body: $('#helpBody'), trigger: $('#btnHelp') });
    $('#btnSys').addEventListener('click', () => this.sys.toggle());
    $('#btnHelp').addEventListener('click', () => this.help.toggle());
    this.sys.onOpen = () => {
      void OUTPUT.refresh().then(() => { bus.dirty = true; });
      void STORAGE.estimate().then(() => { this.sig = ''; bus.dirty = true; });
      PLANUI.onOpen();
      bus.dirty = true;
    };
    $('#helpTour').addEventListener('click', () => { this.help.close(); window.scrollTo({ top: 0 }); HOME.startTour(); });
    $('#statusPill').addEventListener('click', () => {
      const live = KO2.state === 'ready' || KO2.state === 'busy-op';
      if (live || KO2.state === 'connecting') this.sys.open(); else void DEVICEUI.connect();
    });
    $('#curChip').addEventListener('click', () => setTab(this.lastEdit));
    $('#editSub').addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) setTab(b.dataset.v as Tab); });
    $('#sysMicNames').addEventListener('click', () => { void OUTPUT.unlockNames().then(() => { bus.dirty = true; }); });
    $('#sysReset').addEventListener('click', () => {
      if (!window.confirm('Gespeicherte KO-LAB-Einstellungen in diesem Browser zurücksetzen und neu laden?\n(Samples auf dem K.O. II bleiben unberührt.)')) return;
      try { Object.keys(localStorage).filter(k => k.startsWith('kolab.')).forEach(k => localStorage.removeItem(k)); } catch { /* ok */ }
      location.reload();
    });
    $('#sysVersion').textContent = 'KO-LAB ' + APP_VERSION;
    window.addEventListener('online', () => { bus.dirty = true; });
    window.addEventListener('offline', () => { bus.dirty = true; });
  },

  /** Tab-Klick: BEARBEITEN öffnet die zuletzt benutzte Unteransicht */
  pick(t: Tab): void { setTab(t === 'prep' ? this.lastEdit : t); },
  /** von setTab aufgerufen */
  onTab(t: Tab): void {
    if (t === 'prep' || t === 'chop') this.lastEdit = t;
    document.querySelectorAll<HTMLElement>('#tabs .tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t || (b.dataset.tab === 'prep' && t === 'chop')));
    document.querySelectorAll<HTMLElement>('#editSub button').forEach(b => b.classList.toggle('on', b.dataset.v === t));
  },
  /** Esc: offenes Panel schließen (true = verarbeitet) */
  escape(): boolean { return closeSheets(); },

  refresh(): void {
    const st = KO2.state, live = st === 'ready' || st === 'busy-op';
    const os = KO2.info && (KO2.info.os_version || KO2.info.sw_version);
    const long = live ? `K.O. II ${st === 'busy-op' ? 'ARBEITET' : 'VERBUNDEN'}${os ? ' · OS ' + os.toUpperCase() : ''}`
      : st === 'connecting' ? 'K.O. II · VERBINDE …' : st === 'off' ? 'K.O. II NICHT VERBUNDEN' : 'K.O. II · ' + KO2.msg(st).split(' · ')[0];
    const short = live ? (os ? 'OS ' + os.toUpperCase() : 'VERBUNDEN') : st === 'connecting' ? 'VERBINDE …' : 'VERBINDEN';
    const smp = current();
    const store = PERSIST.failed ? 'NICHT VERFÜGBAR · NUR DIESE SITZUNG'
      : `${STATE.samples.length} SAMPLES · ${LIBRARY.folders.length} ORDNER${STORAGE.usage ? ` · ${(STORAGE.usage / 1048576).toFixed(1).replace('.', ',')} MB` : ''}${STORAGE.persisted ? ' · DAUERHAFT' : ''}`;
    const sig = long + short + (smp ? smp.id + smp.name : '') + navigator.onLine + STATE.tab + store;
    if (sig === this.sig) return;
    this.sig = sig;
    const pill = $('#statusPill');
    pill.classList.toggle('on', live);
    pill.classList.toggle('bad', !live && st !== 'off' && st !== 'connecting');
    $('#pillLong').textContent = long; $('#pillShort').textContent = short;
    pill.title = live ? 'K.O. II verbunden · antippen = System' : 'Antippen = K.O. II verbinden';
    const chip = $('#curChip');
    chip.hidden = !smp;
    if (smp) { chip.textContent = '▶ ' + smp.name.toUpperCase(); chip.title = 'Ausgewähltes Sample: ' + smp.name + ' · antippen = bearbeiten'; }
    $('#sysOffline').textContent = navigator.onLine ? 'ONLINE · LÄUFT AUCH OFFLINE' : 'OFFLINE · ALLES LOKAL';
    $('#sysStore').textContent = store;
  },
};
