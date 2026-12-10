/* =====================================================================
   STARTSEITE · KO-LAB-LISTE (#koSrc, Runde 10)
   ALLE: Nummer · Name · Kategorie · Größe. ORDNER geöffnet: Ziel-Slot je Sample (direkt editierbar, Tab = nächster),
   Prüfung live: doppelt/außerhalb 1–999 rot, „belegt durch fremdes Sample“ orange mit Name.
   Markieren wie in der K.O.-II-Liste (Klick, Shift-Bereich, Strg+A); Doppelklick/F2 = Name direkt in der Zeile.
   Rechtsklick/langes Drücken = Aktionsmenü (labActions.ts).
   ===================================================================== */
import { KO2 } from '../../midi/ko2Device';
import { DEVMAP } from '../../midi/deviceMap';
import { bus } from '../../state/bus';
import { LIBRARY, type FolderSlot } from '../../state/library';
import { PLAN } from '../../state/slotPlan';
import { STATE } from '../../state/store';
import { DEVICEUI } from '../device';
import { $, esc, fmtBytes } from '../dom';
import { LABACT } from './labActions';
import { H } from './model';

const ISSUE_TXT: Record<string, string> = { dup: 'Slot doppelt belegt', range: 'Slot außerhalb 1–999', full: 'Kategorie voll – kein freier Slot' };

export const LABLIST = {
  sig: '',
  /** Sample, dessen Name gerade in der Zeile bearbeitet wird */
  editing: null as number | null,

  build(): void {
    const box = $('#koSrc');
    box.addEventListener('click', e => {
      const t = e.target as Element;
      if (t.closest('input')) return;
      const row = t.closest<HTMLElement>('.ko-row[data-id]'); if (!row) return;
      const id = +row.dataset.id!, me = e as MouseEvent;
      if ((me.ctrlKey || me.metaKey) && !me.shiftKey) { if (DEVICEUI.src.set.has(id)) DEVICEUI.src.set.delete(id); else DEVICEUI.src.set.add(id); DEVICEUI.src.anchor = id; }
      else DEVICEUI.src.click(id, this.ids(), me.shiftKey);
      H.sel = { kind: 'lab', id };
      bus.dirty = true;
    });
    box.addEventListener('dblclick', e => {
      const t = e.target as Element;
      if (t.closest('input')) return;
      const row = t.closest<HTMLElement>('.ko-row[data-id]'); if (row) this.startEdit(+row.dataset.id!);
    });
    box.addEventListener('contextmenu', e => {
      const row = (e.target as Element).closest<HTMLElement>('.ko-row[data-id]'); if (!row || (e.target as Element).closest('input')) return;
      e.preventDefault();
      const id = +row.dataset.id!;
      if (!DEVICEUI.src.set.has(id)) { DEVICEUI.src.clear(); DEVICEUI.src.set.add(id); DEVICEUI.src.anchor = id; }
      bus.dirty = true;
      LABACT.menu({ x: e.clientX, y: e.clientY });
    });
    // Ziel-Slot: leer = wieder automatisch
    box.addEventListener('change', e => {
      const inp = (e.target as Element).closest<HTMLInputElement>('input.slot'); if (!inp) return;
      const f = LIBRARY.open(); if (!f) return;
      const v = inp.value.trim();
      LIBRARY.setSlot(f.id, +inp.dataset.for!, v === '' ? null : Math.round(Number(v)));
    });
    box.addEventListener('keydown', e => {
      const t = e.target as HTMLInputElement;
      if (t.matches('input.slot') && e.key === 'Enter') { e.preventDefault(); t.blur(); }
      if (t.matches('input.nm-in')) {
        if (e.key === 'Enter') { e.preventDefault(); this.commitEdit(t); }
        else if (e.key === 'Escape') { e.preventDefault(); this.editing = null; this.sig = ''; bus.dirty = true; }
      }
    });
    box.addEventListener('focusout', e => { const t = e.target as HTMLInputElement; if (t.matches?.('input.nm-in')) this.commitEdit(t); });
  },

  /** IDs der sichtbaren Liste in Anzeige-Reihenfolge */
  ids(): number[] { return LIBRARY.visibleSamples().map(s => s.id); },

  startEdit(id: number): void {
    if (!STATE.samples.some(s => s.id === id)) return;
    this.editing = id; this.sig = ''; bus.dirty = true;
  },
  commitEdit(inp: HTMLInputElement): void {
    const id = +inp.dataset.for!;
    if (this.editing !== id) return;
    this.editing = null;
    const smp = STATE.samples.find(s => s.id === id), v = inp.value.trim();
    if (smp && v && v !== smp.name) smp.name = v;
    this.sig = ''; bus.dirty = true;
  },

  /** Leerer Reiter / keine Suchtreffer */
  none(): string {
    if (LIBRARY.query.trim()) return 'KEINE TREFFER';
    const c = PLAN.byId(LIBRARY.cat);
    return c ? `NOCH KEINE ${esc(c.name)} · DATEIEN HIERHER ZIEHEN (LANDEN DIREKT IN ${esc(c.name)})` : 'NICHTS UNSORTIERT';
  },

  render(): void {
    const f = LIBRARY.open(), samples = LIBRARY.visibleSamples();
    DEVICEUI.src.prune(STATE.samples.map(s => s.id));
    // Nie unter den Fingern neu zeichnen: Name wird getippt bzw. Slot-Feld ist geändert, aber noch nicht übernommen
    const a0 = document.activeElement as HTMLInputElement | null;
    if (a0?.matches?.('#koSrc input.nm-in') && this.editing != null) return;
    if (a0?.matches?.('#koSrc input.slot') && a0.value !== a0.defaultValue) return;
    const vis = new Set(samples.map(s => s.id));
    const rows: FolderSlot[] | null = f ? LIBRARY.slots(f).filter(r => vis.has(r.smp.id)) : null;
    // Punkt = liegt (unverändert) auf dem K.O. II
    const onDev = new Set(Object.keys(DEVMAP.map).map(Number).filter(sl => DEVMAP.ours(sl)).map(sl => DEVMAP.map[sl].sampleId));
    const occ = KO2.slots.map(s => s.slot + ':' + s.bytes).join(',');
    const sig = (f ? f.id + f.autoMode + f.startSlot : '-') + '|' + LIBRARY.cat + '|' + [...onDev].join(',') + '|' + this.editing + '|' + PLAN.rev + '|' + occ + '|' +
      samples.map(s => s.id + ':' + s.name + ':' + (s.category || '') + ':' + (DEVICEUI.src.set.has(s.id) ? 1 : 0) + ':' + DEVICEUI.estBytes(s.id)).join('|') +
      (rows ? '|' + rows.map(r => r.slot + (r.auto ? 'a' : 'f') + r.issue).join(',') : '');
    if (sig === this.sig) return;
    this.sig = sig;
    // Fokus im Slot-Feld über das Neuzeichnen retten (Tab springt zum nächsten Feld)
    const act = document.activeElement as HTMLInputElement | null;
    const keep = act && act.matches?.('#koSrc input.slot') ? act.dataset.for : null;
    const box = $('#koSrc');
    const cat = (id: string | null | undefined) => { if (LIBRARY.cat) return ''; const c = PLAN.byId(id); return c ? `<span class="ct">${esc(c.name)}</span>` : '<span class="ct none"></span>'; };
    const nm = (id: number, name: string, extra = '') => this.editing === id
      ? `<input class="nm-in" data-for="${id}" value="${esc(name)}" maxlength="60" aria-label="Name">`
      : `<span class="nm">${onDev.has(id) ? '<i class="od" title="Liegt auf dem K.O. II"></i>' : ''}${esc(name)}${extra}</span>`;
    if (rows) {
      box.innerHTML = rows.length ? rows.map(r => {
        const id = r.smp.id, sel = DEVICEUI.src.set.has(id) ? ' sel' : '';
        let cls = r.auto ? ' auto' : '', title = r.auto ? 'Automatisch – Zahl eintippen legt den Slot fest, leer = wieder automatisch' : 'Fester Slot – leer = automatisch';
        let extra = '';
        if (r.issue) { cls += ' bad'; title = ISSUE_TXT[r.issue]; }
        else if (r.slot != null && DEVMAP.foreign(r.slot)) {
          const o = KO2.occupied(r.slot), on = (o?.name || '').replace(/\.pcm$/i, '');
          cls += ' warn'; title = `Am K.O. II belegt durch fremdes Sample „${on}“ – wird beim Laden vorher gesichert`;
          extra = `<small class="fw">belegt: ${esc(on)}</small>`;
        }
        return `<div class="ko-row lab fo${sel}" data-id="${id}" draggable="${this.editing === id ? 'false' : 'true'}"><span class="ck"></span>` +
          `<input class="slot${cls}" data-for="${id}" type="number" min="1" max="999" inputmode="numeric" value="${r.slot ?? ''}" title="${esc(title)}" aria-label="Ziel-Slot ${esc(r.smp.name)}">` +
          `${nm(id, r.smp.name, extra)}${cat(r.smp.category)}<span class="sz">≈${fmtBytes(DEVICEUI.estBytes(id))}</span></div>`;
      }).join('') : `<div class="ko-empty">${f!.items.length ? this.none() : 'ORDNER IST LEER · SAMPLES MARKIEREN → „IN ORDNER“ ODER HIERHER ZIEHEN'}</div>`;
    } else {
      box.innerHTML = samples.map((s, i) => `<div class="ko-row lab${DEVICEUI.src.set.has(s.id) ? ' sel' : ''}" data-id="${s.id}" draggable="${this.editing === s.id ? 'false' : 'true'}"><span class="ck"></span><span class="sn">${String(i + 1).padStart(2, '0')}</span>${nm(s.id, s.name)}${cat(s.category)}<span class="sz">≈${fmtBytes(DEVICEUI.estBytes(s.id))}</span></div>`).join('') || `<div class="ko-empty">${this.none()}</div>`;
    }
    if (keep) { const el = box.querySelector<HTMLInputElement>(`input.slot[data-for="${keep}"]`); el?.focus({ preventScroll: true }); }
    if (this.editing != null) {
      const el = box.querySelector<HTMLInputElement>('input.nm-in');
      if (el) { el.focus({ preventScroll: true }); el.select(); } else this.editing = null;
    }
  },
};
