// Runde-10-Test (Bibliothek, Ordner, Slot-Plan, Persistenz) – nur gegen den Simulator (`?ko2sim`), nie echtes WebMIDI.
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/r10test.mjs [baseUrl]
// Frisches Browser-Profil je Lauf (IndexedDB leer), Neuladen innerhalb des Laufs prüft die Persistenz.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const base = (process.argv[2] || 'http://localhost:5173/').replace(/\/?$/, '/');
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { localStorage.setItem('kolab.onboarded', '1'); window.confirm = () => true; });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', e => errs.push(String(e.message || e)));
process.on('uncaughtException', async e => { console.error('ABBRUCH', String(e.message).split('\n')[0]); try { await page.screenshot({ path: 'shots/r10-fail.png' }); } catch { /* ok */ } process.exit(1); });
process.on('unhandledRejection', e => { throw e; });

let fails = 0;
const ok = (name, cond, info = '') => { console.log(`${cond ? 'ok  ' : 'FEHL'} ${name}${info ? ' · ' + info : ''}`); if (!cond) fails++; };
const ev = (fn, arg) => page.evaluate(fn, arg);
/** Warten, bis eine (auch asynchrone) Bedingung im Browser wahr ist – waitForFunction wertet ein Promise als wahr */
async function until(fn, arg, ms = 20000) {
  const t = Date.now();
  while (!(await page.evaluate(fn, arg))) { if (Date.now() - t > ms) throw new Error('Zeitüberschreitung: ' + fn.toString().slice(0, 80)); await page.waitForTimeout(100); }
}
const frame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const prompt = v => ev(v => { window.prompt = () => v; }, v);
/** Aktion der Leiste: sichtbare Taste oder (schmal) derselbe Punkt unter MEHR ▾ */
async function clearSel() { if (await page.locator('#selClear').isVisible()) await page.click('#selClear'); await frame(); }
async function act(id, label) {
  const b = page.locator(id);
  if (await b.isVisible()) return b.click();
  await page.click('#labMore');
  await page.locator('.menu-i', { hasText: label }).first().click();
}

async function boot() {
  await page.goto(base + '?ko2sim', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__SIM, null, { timeout: 15000 });
  await until(async () => (await import('/src/state/persist.ts')).PERSIST.loading === false);
  await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 6);
}
async function connect() {
  await ev(async () => { const { DEVICEUI } = await import('/src/ui/device.ts'); await DEVICEUI.connect(); });
  await until(async () => (await import('/src/midi/ko2Device.ts')).KO2.state === 'ready');
}
const puts = () => ev(() => window.__SIM.log.filter(x => x[0] === 'put').map(x => x[1]));
const dels = () => ev(() => window.__SIM.log.filter(x => x[0] === 'del').map(x => x[1]));
async function loadFolder(name) {
  await page.locator('#libFolders .fchip', { hasText: name.toUpperCase() }).dblclick();
  await page.locator('dialog.modal .sum').waitFor({ timeout: 10000 });
  const sum = await page.locator('dialog.modal .sum').textContent();
  await page.keyboard.press('Enter');
  await page.waitForFunction(n => document.body.innerText.includes(`„${n}“ → K.O. II`) || document.body.innerText.includes('ABGEBROCHEN'), name.toUpperCase(), { timeout: 60000 });
  await frame();
  return sum;
}

/* ---------- 1. Start, Kit, Verbinden ---------- */
await boot();
await connect();
await page.click('#libView button[data-v="lab"]');
await frame();

/* ---------- 2. Kritik 1: Aktionen ---------- */
await page.click('#koAll');
await act('#labDup', 'DUPLIZIEREN');                                   // 12 Samples
await frame();
const n12 = await ev(async () => (await import('/src/state/store.ts')).STATE.samples.length);
ok('DUPLIZIEREN', n12 === 12, `${n12} Samples`);
await clearSel();
const rows = page.locator('#koSrc .ko-row[data-id]');
await rows.nth(7).click(); await rows.nth(11).click({ modifiers: ['Shift'] });
await frame();
ok('Shift-Bereich', await page.locator('#koSrc .ko-row.sel').count() === 5);
await page.keyboard.press('Delete');
await frame();
ok('ENTF entfernt 5', await rows.count() === 7 && await page.locator('#undoBar').isVisible());
await page.click('#undoBtn');
await frame();
ok('RÜCKGÄNGIG', await rows.count() === 12 && await page.locator('#koSrc .ko-row.sel').count() === 5);
await prompt('Loop_##');
await act('#labRename', 'UMBENENNEN');
await frame();
const ren = await ev(async () => (await import('/src/state/store.ts')).STATE.samples.slice(7).map(s => s.name));
ok('UMBENENNEN Muster', ren.join() === 'Loop_01,Loop_02,Loop_03,Loop_04,Loop_05', ren.join());
await clearSel();
await rows.nth(0).dblclick();
await page.locator('#koSrc input.nm-in').fill('Kick_Fat');
await page.keyboard.press('Enter');
await frame();
ok('Umbenennen in der Zeile', (await rows.nth(0).locator('.nm').textContent()) === 'Kick_Fat');
// Kategorien setzen (Kontextmenü)
await rows.nth(0).click(); await rows.nth(1).click();
await rows.nth(0).click({ button: 'right' });
await page.locator('.menu-i', { hasText: 'KATEGORIE' }).click();
await page.locator('.menu-i', { hasText: /^KICK/ }).click();
await frame(); await page.locator('#koFilter button', { hasText: 'ALLE' }).click();   // KATEGORIE öffnet den Ziel-Reiter
await frame();
await ev(async () => {
  const { STATE } = await import('/src/state/store.ts');
  const c = { Snare: 'snare', Hat: 'cymb', Loop: 'loop' };
  for (const s of STATE.samples) for (const k in c) if (s.name.includes(k)) s.category = c[k];
  (await import('/src/state/bus.ts')).bus.dirty = true;
});
ok('KATEGORIE per Rechtsklick', (await rows.nth(1).locator('.ct').textContent()) === 'KICK');

/* ---------- 3. Ordner JUNGLE (8, AUTO nach Kategorie) ---------- */
await clearSel();
await rows.nth(0).click(); await rows.nth(7).click({ modifiers: ['Shift'] });
await prompt('Jungle');
await act('#labFolder', 'IN ORDNER');
await page.locator('.menu-i', { hasText: 'NEUER ORDNER' }).click();
await frame();
const jSlots = await page.locator('#koSrc input.slot').evaluateAll(a => a.map(i => i.value));
ok('AUTO nach Kategorie', jSlots.join() === '1,2,100,101,200,201,202,600', jSlots.join());
ok('Fremd-Warnung orange', await page.locator('#koSrc input.slot.warn').count() === 4);
let sum = await loadFolder('Jungle');
ok('Zusammenfassung JUNGLE', /4 NEU · 0 ERSETZT · 4 FREMD \(WERDEN GESICHERT\) · 0 UNVERÄNDERT/.test(sum), sum);
ok('PUT auf geplante Slots', (await puts()).join() === '1,2,100,101,200,201,202,600', (await puts()).join());
const bk = await ev(async () => (await import('/src/state/library.ts')).LIBRARY.folders.filter(f => f.backup).map(f => f.items.map(i => i.slot).join('/')));
ok('Werks-Samples gesichert', bk.length === 1 && bk[0] === '1/2/101/201', bk.join());
ok('Punkt „auf dem K.O. II“', await page.locator('#libFolders .fchip.live', { hasText: 'JUNGLE' }).count() === 1);
ok('Gruppe D = Ordner', (await page.locator('.k2-g[data-g="3"] small').textContent()) === 'JUNGLE');

/* ---------- 4. BOOM BAP (Teilüberschneidung) ---------- */
await page.click('#libFolders .fchip[data-f=""]');
 await frame();
await clearSel();
await page.waitForFunction(() => document.querySelectorAll('#koSrc .ko-row[data-id]').length === 16);
for (const i of [0, 3, 8, 9]) { await rows.nth(i).click(); await frame(); }
await prompt('Boom Bap');
await act('#labFolder', 'IN ORDNER');
await page.locator('.menu-i', { hasText: 'NEUER ORDNER' }).click();
await frame();
const p0 = (await puts()).length;
sum = await loadFolder('Boom Bap');
const bbPuts = (await puts()).slice(p0), bbDels = await dels();
ok('Nur Differenz übertragen', /1 NEU · 2 ERSETZT · 1 UNVERÄNDERT/.test(sum) && bbPuts.join() === '100,600,601', `${sum} · put ${bbPuts.join()}`);
ok('Reste von JUNGLE gelöscht', bbDels.join() === '2,101,200,201,202', 'del ' + bbDels.join());
ok('Fremde 501/701 unberührt', await ev(() => window.__SIM.slots.has(501) && window.__SIM.slots.has(701)));
sum = await page.locator('#libFolders .fchip.live').allTextContents();
ok('Punkt wandert zu BOOM BAP', sum.length === 1 && sum[0].startsWith('BOOM BAP'), sum.join());

/* ---------- 5. Slot-Plan KICK 1–45 / VOX 46–99 ---------- */
await page.click('#btnSys');
await page.locator('.sys-sec > summary', { hasText: 'SLOT-PLAN' }).click();
await prompt('46');
await page.locator('#planEd .pl-row[data-r="0"] [data-a="split"]').click();
await page.locator('#planEd .pl-row[data-r="1"] input[data-k="name"]').fill('VOX');
await page.locator('#planEd .pl-row[data-r="0"] input[data-k="to"]').fill('50');
ok('Überlappung rot', await page.locator('#planEd input.bad').count() > 0 && await page.locator('#planApply').isDisabled());
await page.locator('#planEd .pl-row[data-r="0"] input[data-k="to"]').fill('45');
await page.click('#planApply');
await page.keyboard.press('Escape');
await page.click('#libView button[data-v="dev"]');
await frame();
const tabs = await page.locator('#koFilter button b').allTextContents();
ok('Bank-Reiter KICK + VOX', tabs.slice(1, 3).join() === 'KICK,VOX', tabs.slice(0, 4).join());
await page.click('#libView button[data-v="lab"]');
await ev(async () => {
  const { STATE } = await import('/src/state/store.ts'), { PLAN } = await import('/src/state/slotPlan.ts'), { LIBRARY } = await import('/src/state/library.ts');
  const s = STATE.samples.find(x => x.name === 'Loop_01'); s.category = PLAN.cats.find(c => c.name === 'VOX').id;
  LIBRARY.create('Vocals', [s.id]);
});
await frame();
const vox = await ev(async () => { const { LIBRARY } = await import('/src/state/library.ts'); return LIBRARY.slots(LIBRARY.folders.find(f => f.name === 'Vocals'))[0].slot; });
ok('AUTO legt VOX-Sample auf 46', vox === 46, String(vox));

/* ---------- 6. Abbruch mitten im Laden → Geräte-Karte konsistent ---------- */
const p1 = (await puts()).length;
await page.locator('#libFolders .fchip', { hasText: 'JUNGLE' }).dblclick();
await page.locator('dialog.modal .sum').waitFor();
await page.keyboard.press('Enter');
await page.waitForFunction(n => window.__SIM.log.filter(x => x[0] === 'put').length >= n + 2, p1, { timeout: 30000 });
await page.click('#koAbort');
await page.waitForFunction(() => document.body.innerText.includes('ABGEBROCHEN'), null, { timeout: 30000 });
await until(async () => (await import('/src/midi/ko2Device.ts')).KO2.state === 'ready');
const cons = await ev(async () => {
  const { DEVMAP } = await import('/src/midi/deviceMap.ts'), sim = window.__SIM.slots;
  return Object.entries(DEVMAP.map).every(([k, v]) => sim.has(+k) && sim.get(+k).data.length === v.bytes);
});
ok('Abbruch: Geräte-Karte konsistent', cons, `${(await puts()).length - p1} übertragen`);

/* ---------- 7. Neuladen → alles da ---------- */
await ev(async () => { await (await import('/src/state/persist.ts')).PERSIST.save(); });
const snap = () => ev(async () => {
  const { STATE } = await import('/src/state/store.ts'), { LIBRARY } = await import('/src/state/library.ts'), { PLAN } = await import('/src/state/slotPlan.ts');
  return JSON.stringify({ s: STATE.samples.map(s => [s.name, s.category, s.settings.workshop.rate]), f: LIBRARY.sorted().map(f => [f.name, f.items]), p: PLAN.cats });
});
await ev(async () => { const { STATE } = await import('/src/state/store.ts'); STATE.samples[0].settings.workshop.rate = 44100; (await import('/src/state/bus.ts')).bus.dirty = true; });
await page.waitForTimeout(900);
const before = await snap();
await boot();
await until(async () => { const P = (await import('/src/state/persist.ts')).PERSIST; return P.ready || P.failed; });
console.log("     Bibliothek geladen nach " + Math.round(await ev(() => performance.now())) + " ms");
const after = await snap();
ok('Neuladen: Samples, Ordner, Slot-Plan, Bearbeitungen', before === after, before === after ? '' : `${before.slice(0, 200)}\n≠ ${after.slice(0, 200)}`);
ok('Kein zweites Starter-Kit', await ev(async () => (await import('/src/state/store.ts')).STATE.samples.filter(s => s.name === '02_Dusty_Snare').length) <= 1);

ok('Simulator: keine Überlappung/kein Lesen über Dateiende', !(await ev(() => window.__SIM.overlap || window.__SIM.readPastEof || window.__SIM.badByte)));
ok('Keine JS-Fehler', !errs.length, errs.slice(0, 2).join(' | '));
await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLES GRÜN');
process.exitCode = fails ? 1 : 0;
