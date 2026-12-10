/* =====================================================================
   SLOT-PLAN-EDITOR (Runde 10.3) – System-Panel ⚙ → SLOT-PLAN
   Tabelle NAME · VON · BIS je Kategorie, + KATEGORIE, TEILEN, ✕, STANDARD; Prüfung live (Überlappung rot).
   Gearbeitet wird an einem Entwurf: ÜBERNEHMEN zeigt vorher, welche belegten Slots jetzt in eine andere Kategorie
   fallen („Slot 50 KICK_FAT liegt jetzt in VOX“). Nichts wird automatisch verschoben.
   ===================================================================== */
import { KO2 } from '../midi/ko2Device';
import { bus, status } from '../state/bus';
import { FACTORY_PLAN, PLAN, newCatId, type SlotCat } from '../state/slotPlan';
import { STATE } from '../state/store';
import { $, esc } from './dom';

export const PLANUI = {
  draft: [] as SlotCat[],
  base: -1,

  build(): void {
    const box = $('#planEd');
    box.addEventListener('input', e => {
      const inp = (e.target as Element).closest<HTMLInputElement>('input[data-k]'); if (!inp) return;
      const c = this.draft[+inp.closest<HTMLElement>('[data-r]')!.dataset.r!]; if (!c) return;
      if (inp.dataset.k === 'name') c.name = inp.value.toUpperCase();
      else (c as unknown as Record<string, number>)[inp.dataset.k!] = Math.round(Number(inp.value));
      this.check();
    });
    box.addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('button'); if (!b) return;
      const row = b.closest<HTMLElement>('[data-r]'), r = row ? +row.dataset.r! : -1;
      switch (b.dataset.a) {
        case 'split': {
          const c = this.draft[r]; if (!c) return;
          const at = Number(window.prompt(`${c.name} (${c.from}–${c.to}) teilen – neue Kategorie ab Slot:`, String(Math.ceil((c.from + c.to) / 2))));
          const out = PLAN.split(this.draft, r, Math.round(at));
          if (!out) { status(`TEILEN: SLOT ZWISCHEN ${c.from + 1} UND ${c.to} WÄHLEN`, 'err', 3500); return; }
          this.draft = out; this.render(); break;
        }
        case 'del': this.draft.splice(r, 1); this.render(); break;
        case 'add': this.add(); break;
        case 'factory': this.draft = FACTORY_PLAN.map(c => ({ ...c })); this.render(); break;
        case 'revert': this.reset(); break;
        case 'apply': this.apply(); break;
      }
    });
    this.reset();
  },

  /** Entwurf = aktueller Plan (beim Öffnen des Panels und nach Übernehmen/Verwerfen) */
  reset(): void { this.draft = PLAN.cats.map(c => ({ ...c })); this.base = PLAN.rev; this.render(); },
  /** Beim Öffnen des Panels: unveränderten Entwurf an den aktuellen Plan angleichen */
  onOpen(): void { if (!this.changed() || this.base !== PLAN.rev) this.reset(); else this.check(); },
  changed(): boolean { return JSON.stringify(this.draft) !== JSON.stringify(PLAN.cats); },

  /** Erste Lücke im Plan als neue Kategorie */
  add(): void {
    const used = new Set<number>();
    this.draft.forEach(c => { for (let s = c.from; s <= c.to; s++) used.add(s); });
    let a = 1; while (a <= 999 && used.has(a)) a++;
    if (a > 999) { status('KEIN FREIER BEREICH · ERST EINE KATEGORIE TEILEN', 'err', 4000); return; }
    let b = a; while (b < 999 && !used.has(b + 1)) b++;
    let name = 'NEU', k = 2; while (this.draft.some(c => c.name === name)) name = `NEU ${k++}`;
    this.draft.push({ id: newCatId(), name, from: a, to: b });
    this.draft.sort((x, y) => x.from - y.from);
    this.render();
  },

  render(): void {
    $('#planEd').innerHTML =
      `<div class="pl-head"><span>NAME</span><span>VON</span><span>BIS</span><span></span></div>` +
      this.draft.map((c, i) => `<div class="pl-row" data-r="${i}">` +
        `<input data-k="name" value="${esc(c.name)}" maxlength="12" aria-label="Name" autocomplete="off">` +
        `<input data-k="from" type="number" min="1" max="999" inputmode="numeric" value="${c.from}" aria-label="Von Slot">` +
        `<input data-k="to" type="number" min="1" max="999" inputmode="numeric" value="${c.to}" aria-label="Bis Slot">` +
        `<span class="pl-b"><button class="key sm" data-a="split" title="Kategorie an einem Slot teilen">TEILEN</button><button class="icon-btn" data-a="del" title="Kategorie entfernen" aria-label="Kategorie entfernen">✕</button></span></div>`).join('') +
      `<p class="txt pl-msg" id="planMsg"></p><div class="pl-moves" id="planMoves"></div>` +
      `<div class="row2"><button class="key sm" data-a="add">+ KATEGORIE</button><button class="key sm" data-a="factory">STANDARD WIEDERHERSTELLEN</button></div>` +
      `<div class="row2"><button class="key sm" data-a="revert" id="planRevert">VERWERFEN</button><button class="key sm dark" data-a="apply" id="planApply">ÜBERNEHMEN</button></div>`;
    this.check();
  },

  /** Prüfung live, ohne die Eingabefelder neu zu bauen */
  check(): void {
    const issues = PLAN.validate(this.draft);
    document.querySelectorAll<HTMLElement>('#planEd .pl-row').forEach(row => {
      const r = +row.dataset.r!;
      row.querySelectorAll<HTMLInputElement>('input').forEach(inp => {
        const k = inp.dataset.k, bad = issues.some(x => x.row === r && (x.field === k || (x.field === 'range' && k !== 'name')));
        inp.classList.toggle('bad', bad);
      });
    });
    const msgs = [...new Set(issues.map(x => x.msg))];
    $('#planMsg').textContent = msgs.length ? msgs.slice(0, 3).join(' · ') : this.changed() ? 'Geändert – mit ÜBERNEHMEN anwenden.' : PLAN.isFactory() ? 'Werks-Einteilung (100er-Bänke).' : 'Eigener Plan aktiv.';
    $('#planMsg').classList.toggle('err', msgs.length > 0);
    const moves = msgs.length ? [] : this.moves();
    $('#planMoves').innerHTML = moves.length
      ? `<b>BELEGTE SLOTS IN ANDERER KATEGORIE (${moves.length})</b>` + moves.slice(0, 8).map(m => `<div>${esc(m)}</div>`).join('') + (moves.length > 8 ? `<div>… und ${moves.length - 8} weitere</div>` : '') + '<div class="txt">Nichts wird verschoben – nur Anzeige und künftiges Laden ändern sich.</div>'
      : '';
    ($('#planApply') as HTMLButtonElement).disabled = msgs.length > 0 || !this.changed();
    ($('#planRevert') as HTMLButtonElement).disabled = !this.changed();
  },

  /** „Slot 50 KICK_FAT liegt jetzt in VOX“ – belegte K.O.-II-Slots, deren Kategorie sich ändert */
  moves(): string[] {
    const of = (cats: SlotCat[], s: number) => cats.find(c => s >= c.from && s <= c.to) || null;
    const out: string[] = [];
    for (const sl of KO2.slots) {
      const a = PLAN.of(sl.slot), b = of(this.draft, sl.slot);
      if ((a?.name || '') === (b?.name || '')) continue;
      out.push(`Slot ${sl.slot} ${(sl.name || '').replace(/\.pcm$/i, '')} liegt jetzt in ${b ? b.name : 'keiner Kategorie'}`);
    }
    return out;
  },

  apply(): void {
    const issues = PLAN.set(this.draft);
    if (issues.length) { this.check(); return; }
    // Samples, deren Kategorie es nicht mehr gibt, fallen auf „keine“ zurück (AUTO → USER 1)
    let lost = 0;
    for (const s of STATE.samples) if (s.category && !PLAN.byId(s.category)) { s.category = null; lost++; }
    this.reset();
    status(`SLOT-PLAN ÜBERNOMMEN · ${PLAN.cats.length} KATEGORIEN${lost ? ` · ${lost} SAMPLES OHNE KATEGORIE` : ''}`, 'ok', 4000);
    bus.dirty = true;
  },
};
