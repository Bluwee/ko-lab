/* =====================================================================
   BAUSTEINE (Runde 9) – kleine DOM-Helfer statt Markup-Duplikaten. Stile in components.css.
   ===================================================================== */

export type BtnKind = 'primary' | 'secondary' | 'ghost';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Taste: primary = die EINE Hauptaktion des Zustands (orange), secondary = grau, ghost = Text-Taste */
export function button(label: string, kind: BtnKind = 'secondary', o: { id?: string; title?: string; onClick?: () => void } = {}): HTMLButtonElement {
  const b = el('button', 'key' + (kind === 'secondary' ? '' : ' ' + kind));
  const l = el('span', 'lbl', label); b.appendChild(l);
  if (o.id) b.id = o.id;
  b.title = o.title || label;
  if (o.onClick) b.addEventListener('click', o.onClick);
  return b;
}
/** Haupt-/Nebenaktion umschalten, ohne die Taste neu zu bauen */
export function setKind(b: HTMLElement, kind: BtnKind): void {
  b.classList.toggle('primary', kind === 'primary');
  b.classList.toggle('ghost', kind === 'ghost');
}
/** Beschriftung setzen (Text + title), ändert nur bei Bedarf */
export function setLabel(b: HTMLElement, label: string): void {
  const l = b.querySelector('.lbl') || b;
  if (l.textContent !== label) { l.textContent = label; b.title = label; }
}

/** Segment-Schalter (.pseg) */
export function seg(options: Array<{ v: string; label: string; title?: string }>, o: { id?: string; onChange?: (v: string) => void } = {}): HTMLDivElement {
  const d = el('div', 'pseg');
  if (o.id) d.id = o.id;
  for (const x of options) { const b = el('button', '', x.label); b.dataset.v = x.v; b.title = x.title || x.label; d.appendChild(b); }
  if (o.onChange) d.addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) o.onChange!(b.dataset.v!); });
  return d;
}
export function markSegValue(d: HTMLElement, v: string): void {
  d.querySelectorAll<HTMLElement>('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
}

export function chip(text: string, cls = ''): HTMLSpanElement { return el('span', 'chip ' + cls, text); }

/** Einzeiliger Erklärsatz, normal geschrieben */
export function hint(text: string): HTMLParagraphElement { return el('p', 'txt', text); }

/** Leerer Zustand: Titel, ein Satz, Aktionen */
export function emptyState(o: { title: string; text: string; actions?: HTMLElement[] }): HTMLDivElement {
  const d = el('div', 'empty');
  d.appendChild(el('h3', '', o.title));
  d.appendChild(hint(o.text));
  if (o.actions?.length) { const a = el('div', 'acts'); o.actions.forEach(x => a.appendChild(x)); d.appendChild(a); }
  return d;
}

export interface Sheet { el: HTMLDivElement; open(): void; close(): void; toggle(): void; isOpen(): boolean; onOpen?: () => void }
const sheets: Sheet[] = [];
/** Seitenpanel (≥ 900 px) bzw. Bottom-Sheet. `body` wird hineinverschoben (Listener bleiben erhalten). */
export function sheet(o: { id: string; title: string; body: HTMLElement; trigger?: HTMLElement }): Sheet {
  const root = el('div', 'sheet'); root.id = o.id;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', o.title);
  const scrim = el('div', 'sheet-scrim');
  const panel = el('aside', 'sheet-panel');
  const head = el('div', 'sheet-head'); head.appendChild(el('b', '', o.title));
  const x = el('button', 'icon-btn', '✕'); x.title = 'Schließen'; x.setAttribute('aria-label', 'Schließen'); head.appendChild(x);
  const body = el('div', 'sheet-body'); body.appendChild(o.body); o.body.hidden = false;
  panel.append(head, body); root.append(scrim, panel);
  document.body.appendChild(root);
  const s: Sheet = {
    el: root,
    open() { sheets.forEach(t => t !== s && t.close()); root.classList.add('open'); o.trigger?.classList.add('on'); s.onOpen?.(); x.focus(); },
    close() { if (!root.classList.contains('open')) return; root.classList.remove('open'); o.trigger?.classList.remove('on'); },
    toggle() { if (s.isOpen()) s.close(); else s.open(); },
    isOpen: () => root.classList.contains('open'),
  };
  scrim.addEventListener('click', () => s.close());
  x.addEventListener('click', () => s.close());
  sheets.push(s);
  return s;
}
/** Esc schließt das offene Sheet bzw. Menü (true = war offen) */
export function closeSheets(): boolean {
  if (closeMenu()) return true;
  const open = sheets.filter(s => s.isOpen());
  open.forEach(s => s.close());
  return open.length > 0;
}

/* ---------- Menü (▾-Tasten, Rechtsklick/langes Drücken) – Runde 10 ---------- */
export interface MenuItem { label: string; onClick?: () => void; disabled?: boolean; on?: boolean; sep?: boolean; hint?: string }
let openMenu: { el: HTMLDivElement; off: () => void } | null = null;
export function closeMenu(): boolean {
  if (!openMenu) return false;
  openMenu.off(); openMenu.el.remove(); openMenu = null;
  return true;
}
/** Kleines Aufklappmenü an einer Taste oder an einer Bildschirmposition */
export function menu(at: HTMLElement | { x: number; y: number }, items: MenuItem[], title = ''): void {
  closeMenu();
  const m = el('div', 'menu'); m.setAttribute('role', 'menu');
  if (title) m.appendChild(el('div', 'menu-t', title));
  for (const it of items) {
    if (it.sep) { m.appendChild(el('div', 'menu-sep')); continue; }
    const b = el('button', 'menu-i' + (it.on ? ' on' : ''), it.label); b.setAttribute('role', 'menuitem');
    if (it.hint) b.appendChild(el('small', '', it.hint));
    b.disabled = !!it.disabled;
    b.addEventListener('click', () => { closeMenu(); it.onClick?.(); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = at instanceof HTMLElement ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const mw = m.offsetWidth, mh = m.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
  let x = r.left, y = r.bottom + 4;
  if (x + mw > vw - 8) x = Math.max(8, (at instanceof HTMLElement ? r.right : vw) - mw);
  if (y + mh > vh - 8) y = Math.max(8, r.top - mh - 4);
  m.style.left = Math.round(x + scrollX) + 'px'; m.style.top = Math.round(y + scrollY) + 'px';
  const outside = (e: Event) => { if (!m.contains(e.target as Node) && e.target !== at) closeMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
  openMenu = { el: m, off: () => document.removeEventListener('pointerdown', outside, true) };
  (m.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus({ preventScroll: true });
}

/* ---------- Dialog (Rückfragen mit mehr als Ja/Nein) – natives <dialog>, Esc = Abbrechen, Enter = Hauptaktion ---------- */
export function modal(o: { title: string; body: HTMLElement; ok: string; cancel?: string; okKind?: BtnKind }): Promise<boolean> {
  return new Promise(res => {
    const d = el('dialog', 'modal');
    d.appendChild(el('h3', '', o.title));
    const body = el('div', 'modal-b'); body.appendChild(o.body); d.appendChild(body);
    const acts = el('div', 'acts');
    const no = button(o.cancel || 'ABBRECHEN', 'ghost'), yes = button(o.ok, o.okKind || 'primary');
    acts.append(no, yes); d.appendChild(acts);
    // Direkt über die Tasten auflösen – der close-Event kommt in Hintergrund-Tabs teils verspätet
    let done = false;
    const finish = (v: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); res(v); };
    no.addEventListener('click', () => finish(false));
    yes.addEventListener('click', () => finish(true));
    d.addEventListener('cancel', e => { e.preventDefault(); finish(false); });   // Esc
    d.addEventListener('close', () => finish(false));
    document.body.appendChild(d);
    d.showModal();
    yes.focus();
  });
}
