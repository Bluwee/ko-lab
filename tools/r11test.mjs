// Runde-11-Test (Kategorien in KO-LAB, Import-Regeln, Laden nach Kategorie) – nur gegen den Simulator (`?ko2sim`), nie echtes WebMIDI.
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/r11test.mjs [baseUrl]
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
process.on('uncaughtException', async e => { console.error('ABBRUCH', String(e.message).split('\n')[0], errs.join(' | ')); try { await page.screenshot({ path: 'shots/r11-fail.png' }); } catch { /* ok */ } process.exit(1); });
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

/** kurze WAV-Datei (16 Bit Mono, 44,1 kHz) */
function wav(sec) {
  const n = Math.round(44100 * sec), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 8000 * (1 - i / n)), 44 + i * 2);
  return b;
}
const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
const { join } = await import('node:path');
const tmp = mkdtempSync(join((await import('node:os')).tmpdir(), 'r11-'));
const names = { 'BD_hard.wav': 'kick', 'Kick_909.wav': 'kick', 'snr_tight.wav': 'snare', 'HH_closed.wav': 'cymb', 'shaker2.wav': 'perc',
  'Bass_808.wav': 'bass', 'rhodesChord.wav': 'melod', 'amen_break.wav': 'loop', 'riser_fx.wav': 'sfx', 'kick_snare_loop.wav': null, 'thing.wav': null };
const files = Object.keys(names).map(n => ({ name: n, mimeType: 'audio/wav', buffer: wav(0.3) }));
const catOf = n => ev(async n => (await import('/src/state/store.ts')).STATE.samples.find(s => s.name === n)?.category ?? null, n);

await boot();
ok('Starter-Kit einsortiert', JSON.stringify(await ev(async () => (await import('/src/state/store.ts')).STATE.samples.map(s => s.category))) === JSON.stringify(['kick', 'snare', 'cymb', 'cymb', 'melod', 'bass']));
await page.click('#libView button[data-v="lab"]');
await page.setInputFiles('#fileIn', files);
await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 17);
let bad = [];
for (const [n, c] of Object.entries(names)) { const got = await catOf(n.replace(/\.wav$/, '')); if (got !== c) bad.push(`${n}=${got}`); }
ok('Kategorie aus Dateinamen, Gleichstand → UNSORTIERT', !bad.length, bad.join(' '));
// PC-Ordner mit Unterordner Perc/
mkdirSync(join(tmp, 'Pack', 'Perc'), { recursive: true });
writeFileSync(join(tmp, 'Pack', 'Perc', 'hit_01.wav'), wav(0.2)); writeFileSync(join(tmp, 'Pack', 'Perc', 'kick_like.wav'), wav(0.2));
await page.setInputFiles('#dirIn', join(tmp, 'Pack'));
await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 19);
ok('Ordnername gewinnt', (await catOf('hit_01')) === 'perc' && (await catOf('kick_like')) === 'perc');
// Reiter
await frame();
await page.locator('#koFilter button', { hasText: 'PERC' }).click(); await frame();
const percRows = await page.locator('#koSrc .ko-row[data-id]').count();
ok('Reiter PERC zeigt nur Percs', percRows === 3, `${percRows} Zeilen`);
await page.fill('#labSearch', 'hit'); await frame();
ok('Suche filtert im Reiter', (await page.locator('#koSrc .ko-row[data-id]').count()) === 1);
await page.fill('#labSearch', ''); await frame();
await page.locator('#koFilter button', { hasText: 'UNSORTIERT' }).click(); await frame();
ok('Reiter UNSORTIERT', (await page.locator('#koSrc .ko-row[data-id]').count()) === 2);
// Ziehen auf Reiter KICK
const id = await page.locator('#koSrc .ko-row[data-id]').first().getAttribute('data-id');
await ev(id => { const dt = new DataTransfer(); dt.setData('application/x-kolab-samples', JSON.stringify([+id]));
  const b = [...document.querySelectorAll('#koFilter button')].find(x => x.textContent.startsWith('KICK')); b.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, id);
ok('Ziehen auf KICK ändert Kategorie', await ev(async id => (await import('/src/state/store.ts')).STATE.samples.find(s => s.id === +id).category === 'kick', id));
// Laden aus gemischter Auswahl: ALLE, Starter-Kit + Percs markieren
await page.locator('#koFilter button', { hasText: 'ALLE' }).click(); await frame();
await connect(); await frame();
for (const t of ['KICK', 'PERC']) { await page.locator('#koFilter button', { hasText: t }).first().click(); await frame(); await page.click('#koAll'); await frame(); }
await page.locator('#koFilter button', { hasText: 'ALLE' }).click(); await frame(); await frame();
const want = await ev(async () => (await import('/src/state/store.ts')).STATE.samples.filter(s => ['kick', 'perc'].includes(s.category)).map(s => s.category));
const planTxt = await page.locator('#koPlan').textContent();
ok('Vorschau nach Kategorie', /KICK →/.test(planTxt) && /PERC →/.test(planTxt), planTxt);
await page.click('#koUpload');
await until(async () => (await import('/src/midi/ko2Device.ts')).KO2.state === 'ready' && window.__SIM.log.some(x => x[0] === 'put'), null, 60000);
await until(async () => (await import('/src/midi/ko2Device.ts')).KO2.state === 'ready');
await page.waitForTimeout(500);
const p = await puts();
const kicks = p.filter(s => s >= 1 && s <= 99).length, percs = p.filter(s => s >= 300 && s <= 399).length;
ok('Upload verteilt auf KICK/PERC-Bereiche', kicks === want.filter(c => c === 'kick').length && percs === want.filter(c => c === 'perc').length, p.join(','));
// Neuladen
await boot();
ok('Kategorien bleiben nach Neuladen', (await catOf('hit_01')) === 'perc' && (await catOf('rhodesChord')) === 'melod');
ok('keine JS-Fehler', !errs.length, errs.join(' | '));
await browser.close();
console.log(fails ? `${fails} FEHLER` : 'ALLES GRÜN');
process.exit(fails ? 1 : 0);
