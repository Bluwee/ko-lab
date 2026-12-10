/* =====================================================================
   STARTSEITE · ORDNER-LEISTE + ORDNER LADEN (Runde 10.2)
   ALLE · Ordner (Name, Anzahl, Punkt = liegt gerade so auf dem K.O. II) · + ORDNER
   Klick = öffnen/filtern · Doppelklick/Doppeltipp = auf den K.O. II laden (Zusammenfassung, ENTER bestätigt) ·
   Samples auf einen Ordner ziehen = hinzufügen · Ordner ziehen = Reihenfolge (Maus).
   ===================================================================== */
import { SYNC, type SyncPlan } from '../../midi/folderSync';
import { KO2 } from '../../midi/ko2Device';
import { bus, status } from '../../state/bus';
import { LIBRARY, type Folder } from '../../state/library';
import { STATE } from '../../state/store';
import { menu, modal } from '../components';
import { DEVICEUI } from '../device';
import { $, esc } from '../dom';
import { H, MIME_SMP } from './model';

const MIME_FOLDER = 'application/x-kolab-folder';
const DBL_MS = 420;

export const FOLDERS = {
  sig: '',
  last: { id: '', t: 0 },

  build(): void {
    const bar = $('#libFolders');
    bar.addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      if (b.dataset.new !== undefined) { this.create(); return; }
      const id = b.dataset.f || null;
      const now = performance.now(), dbl = !!id && this.last.id === id && now - this.last.t < DBL_MS;
      this.last = { id: id || '', t: dbl ? 0 : now };
      if (LIBRARY.openId !== id) { LIBRARY.setOpen(id); DEVICEUI.src.clear(); }
      if (dbl && id) void this.load(id);
    });
    // Samples auf einen Ordner ziehen = hinzufügen; Ordner auf Ordner = Reihenfolge
    bar.addEventListener('dragstart', e => {
      const b = (e.target as Element).closest<HTMLElement>('button[data-f]'); if (!b || !b.dataset.f || !e.dataTransfer) return;
      e.dataTransfer.setData(MIME_FOLDER, b.dataset.f); e.dataTransfer.effectAllowed = 'move';
    });
    bar.addEventListener('dragover', e => {
      const b = (e.target as Element).closest<HTMLElement>('button[data-f]'), t = e.dataTransfer ? [...e.dataTransfer.types] : [];
      if (!b || !b.dataset.f || !(t.includes(MIME_SMP) || t.includes(MIME_FOLDER))) return;
      e.preventDefault(); bar.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); b.classList.add('drop');
    });
    bar.addEventListener('dragleave', e => { if (!bar.contains(e.relatedTarget as Node)) bar.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); });
    bar.addEventListener('drop', e => {
      bar.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
      const b = (e.target as Element).closest<HTMLElement>('button[data-f]'); if (!b || !b.dataset.f || !e.dataTransfer) return;
      const f = LIBRARY.get(b.dataset.f); if (!f) return;
      const raw = e.dataTransfer.getData(MIME_SMP), fid = e.dataTransfer.getData(MIME_FOLDER);
      e.preventDefault(); e.stopPropagation();
      if (raw) { const k = LIBRARY.add(f.id, JSON.parse(raw) as number[]); status(k ? `${k} IN ORDNER „${f.name.toUpperCase()}“` : 'SCHON IM ORDNER', 'ok', 3000); }
      else if (fid && fid !== f.id) LIBRARY.move(fid, LIBRARY.sorted().findIndex(x => x.id === f.id));
    });
    // Kopf des geöffneten Ordners
    $('#foldHead').addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); const f = LIBRARY.open(); if (!b || !f) return;
      const a = b.dataset.a;
      if (a === 'load') void this.load(f.id);
      else if (a === 'auto') this.autoMenu(b, f);
      else if (a === 'ren') { const n = window.prompt('Ordner umbenennen:', f.name); if (n && n.trim()) LIBRARY.rename(f.id, n.trim()); }
      else if (a === 'del') {
        if (window.confirm(`Ordner „${f.name}“ löschen?\nDie ${f.items.length} Samples bleiben in KO-LAB, auf dem K.O. II ändert sich nichts.`)) { LIBRARY.remove(f.id); status('ORDNER GELÖSCHT · SAMPLES BLEIBEN', 'ok', 3000); }
      }
    });
    $('#koAbort').addEventListener('click', () => { if (SYNC.running) { SYNC.abort = true; status('WIRD NACH DEM AKTUELLEN SAMPLE ABGEBROCHEN …', 'busy', 3000); } });
  },

  create(): void {
    const ids = STATE.samples.filter(s => DEVICEUI.src.set.has(s.id)).map(s => s.id);
    const name = window.prompt(ids.length ? `Neuer Ordner aus ${ids.length} markierten Samples – Name:` : 'Name des neuen Ordners:', 'Neuer Ordner');
    if (!name || !name.trim()) return;
    const f = LIBRARY.create(name.trim(), ids);
    LIBRARY.setOpen(f.id); DEVICEUI.src.clear();
    status(`ORDNER „${f.name.toUpperCase()}“ ANGELEGT${ids.length ? ` · ${ids.length} SAMPLES` : ' · SAMPLES HIERHER ZIEHEN ODER „IN ORDNER“'}`, 'ok', 4000);
  },

  autoMenu(at: HTMLElement, f: Folder): void {
    menu(at, [
      { label: 'NACH KATEGORIE', hint: 'SLOT-PLAN', on: f.autoMode === 'cat', onClick: () => LIBRARY.setAuto(f.id, 'cat') },
      {
        label: 'FORTLAUFEND AB SLOT …', hint: f.autoMode === 'seq' ? String(f.startSlot) : '', on: f.autoMode === 'seq',
        onClick: () => { const v = Number(window.prompt('Fortlaufend ab Slot (1–999):', String(f.startSlot))); if (v >= 1 && v <= 999) LIBRARY.setAuto(f.id, 'seq', v); },
      },
    ], 'AUTO · ALLE SLOTS NEU VERTEILEN');
  },

  render(): void {
    const v = $('#homeLib').dataset.view, list = LIBRARY.sorted(), open = LIBRARY.open();
    const dev = list.map(f => SYNC.onDevice(f));
    const sig = v + '|' + LIBRARY.openId + '|' + STATE.samples.length + '|' + list.map((f, i) => f.id + f.name + f.items.length + dev[i] + f.autoMode + f.startSlot).join(',') + '|' + (open ? LIBRARY.slots(open).map(r => r.slot).join(',') : '') + KO2.state;
    if (sig === this.sig) return;
    this.sig = sig;
    $('#libFolders').innerHTML = `<button class="fchip${open ? '' : ' on'}" data-f="" title="Alle Samples in KO-LAB">ALLE<small>${STATE.samples.length}</small></button>` +
      list.map((f, i) => `<button class="fchip${f.id === LIBRARY.openId ? ' on' : ''}${dev[i] ? ' live' : ''}${f.backup ? ' bk' : ''}" data-f="${f.id}" draggable="true" title="${esc(f.name)} · ${f.items.length} Samples${dev[i] ? ' · liegt so auf dem K.O. II' : ''} · Doppelklick = auf den K.O. II laden"><i class="dot"></i>${esc(f.name.toUpperCase())}<small>${f.items.length}</small></button>`).join('') +
      `<button class="fchip add" data-new title="Neuer Ordner (aus der Markierung, falls vorhanden)">+ ORDNER</button>`;
    const head = $('#foldHead');
    head.hidden = !open;
    if (open) {
      const rows = LIBRARY.slots(open), sl = rows.map(r => r.slot).filter((x): x is number => x != null);
      const range = sl.length ? `SLOTS ${Math.min(...sl)}–${Math.max(...sl)}` : 'KEINE SLOTS';
      head.innerHTML = `<b>${esc(open.name.toUpperCase())}</b><span class="fh-i">${rows.length} SAMPLES · ${range}</span>` +
        `<button class="key sm" data-a="auto" title="Ziel-Slots automatisch verteilen">${open.autoMode === 'cat' ? 'AUTO: KATEGORIE' : 'AUTO: AB ' + open.startSlot} ▾</button>` +
        `<button class="key sm" data-a="load" title="Ordner auf den K.O. II laden (Doppelklick auf den Ordner)">▶ LADEN</button>` +
        `<button class="icon-btn" data-a="ren" title="Ordner umbenennen" aria-label="Ordner umbenennen">✎</button>` +
        `<button class="icon-btn" data-a="del" title="Ordner löschen (Samples bleiben)" aria-label="Ordner löschen">✕</button>`;
    }
    $('#koAbort').hidden = !SYNC.running;
  },

  /** Doppelklick / ▶ LADEN: Zusammenfassung → bestätigen → laden */
  async load(id: string): Promise<void> {
    const f = LIBRARY.get(id); if (!f) return;
    if (SYNC.running) { status('ES WIRD SCHON EIN ORDNER GELADEN', 'err', 2500); return; }
    if (!H.live()) { await DEVICEUI.connect(); if (!H.live()) return; }
    if (KO2.state !== 'ready') { status(KO2.state === 'busy-op' ? 'K.O. II BESCHÄFTIGT' : KO2.msg(), 'err', 3500); return; }
    const p = await SYNC.plan(f);
    if (p.errors.length) { LIBRARY.setOpen(f.id); status(`ORDNER „${f.name.toUpperCase()}“: ${p.errors.join(' · ')}`, 'err', 6000); return; }
    const todo = p.count.new + p.count.replace + p.count.foreign;
    if (!todo && !p.rest.length) { status(`„${f.name.toUpperCase()}“ LIEGT SCHON UNVERÄNDERT AUF DEM K.O. II`, 'ok', 3500); return; }
    let cleanup = p.rest.length > 0;
    const body = this.summary(p, () => cleanup, v => { cleanup = v; });
    if (!(await modal({ title: 'ORDNER AUF DEN K.O. II LADEN', body, ok: 'LADEN' }))) return;
    const r = await SYNC.run(p, cleanup);
    const parts = [`${r.uploaded} GELADEN`];
    if (r.saved) parts.push(`${r.saved} GESICHERT`);
    if (r.deleted) parts.push(`${r.deleted} GELÖSCHT`);
    if (p.count.same) parts.push(`${p.count.same} UNVERÄNDERT`);
    if (r.aborted) status(`ABGEBROCHEN · ${parts.join(' · ')} · DER REST BLIEB UNVERÄNDERT`, 'err', 7000);
    else if (!r.failed) {
      status(`„${f.name.toUpperCase()}“ → K.O. II · ${parts.join(' · ')}`, 'ok', 7000);
      const sl = p.items.map(x => x.slot);
      if (sl.length) H.setFolderD(f.name, Math.min(...sl), Math.max(...sl));
    }
    DEVICEUI.sigDev = ''; bus.dirty = true;
  },

  /** Zusammenfassung: `JUNGLE → K.O. II · 12 NEU · 8 ERSETZT · 3 FREMD (WERDEN GESICHERT) · 5 UNVERÄNDERT · CA. 40 S` */
  summary(p: SyncPlan, get: () => boolean, set: (v: boolean) => void): HTMLElement {
    const box = document.createElement('div');
    const line = document.createElement('p'); line.className = 'sum';
    const c = p.count;
    const upd = () => {
      const parts = [`${c.new} NEU`, `${c.replace} ERSETZT`];
      if (c.foreign) parts.push(`${c.foreign} FREMD (WERDEN GESICHERT)`);
      parts.push(`${c.same} UNVERÄNDERT`);
      if (get() && p.rest.length) parts.push(`${p.rest.length} REST GELÖSCHT`);
      line.textContent = `${p.folder.name.toUpperCase()} → K.O. II · ${parts.join(' · ')} · CA. ${SYNC.seconds(p, get())} S`;
    };
    upd(); box.appendChild(line);
    if (c.foreign) {
      const fl = p.items.filter(x => x.kind === 'foreign');
      const t = document.createElement('p'); t.className = 'txt';
      t.textContent = `Werden vorher in KO-LAB gesichert (Ordner „Gesichert vom K.O. II“): ${fl.slice(0, 6).map(x => `${x.slot} ${(x.prev?.name || '').replace(/\.pcm$/i, '')}`).join(', ')}${fl.length > 6 ? ' …' : ''}`;
      box.appendChild(t);
    }
    if (p.rest.length) {
      const tg = document.createElement('button'); tg.className = 'tg on'; tg.type = 'button';
      tg.innerHTML = `<span class="led"></span>REST DES VORHERIGEN ORDNERS LÖSCHEN (${p.rest.length})`;
      tg.title = `Slots ${p.rest.slice(0, 10).join(', ')}${p.rest.length > 10 ? ' …' : ''} – nur von KO-LAB für andere Ordner geschrieben`;
      tg.addEventListener('click', () => { set(!get()); tg.classList.toggle('on', get()); upd(); });
      box.appendChild(tg);
    }
    let once = false;
    try { once = localStorage.getItem('kolab.hint.projects') === '1'; localStorage.setItem('kolab.hint.projects', '1'); } catch { /* ok */ }
    if (!once) {
      const h = document.createElement('p'); h.className = 'txt';
      h.textContent = 'Hinweis: Projekte am K.O. II zeigen auf Slot-Nummern. Ein anderer Ordner in denselben Slots ändert den Klang dieser Projekte – gewollt für den Kit-Wechsel. Projekte selbst werden nie verändert.';
      box.appendChild(h);
    }
    return box;
  },
};
