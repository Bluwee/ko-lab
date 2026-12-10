// Upload-Test: 21 Samples seriell + bestätigt, verwaiste Dateien – nur gegen den Simulator (`?ko2sim`), nie echtes WebMIDI.
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/uptest.mjs [baseUrl]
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
process.on('uncaughtException', async e => { console.error('ABBRUCH', String(e.message).split('\n')[0], errs.join(' | ')); try { await page.screenshot({ path: 'shots/up-fail.png' }); } catch { /* ok */ } process.exit(1); });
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

function wav(sec) {
  const n = Math.round(44100 * sec), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 8000 * (1 - i / n)), 44 + i * 2);
  return b;
}

await boot(); await connect();
await ev(() => { window.__SIM.commitMs = 120; });   // Slot erst kurz nach EOF sichtbar → META muss warten
await page.click('#libView button[data-v="lab"]');
await page.setInputFiles('#fileIn', Array.from({ length: 21 }, (_, i) => ({ name: `vox_take_${String(i + 1).padStart(2, '0')}.wav`, mimeType: 'audio/wav', buffer: wav(0.25) })));
await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 27);
await frame();
// alle 21 nach USER 1
await page.locator('#koFilter button', { hasText: 'UNSORTIERT' }).click(); await frame();
await page.click('#koAll'); await frame();
await page.click('#labCat'); await page.locator('.menu-i', { hasText: 'USER 1' }).first().click(); await frame();
await page.click('#koAll'); await frame();
await page.click('#koUpload');
await until(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); return KO2.state === 'ready' && KO2.uploadLog.length >= 21; }, null, 120000);
await page.waitForTimeout(500);
const r = await ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); const S = window.__SIM;
  const mine = [...S.slots.entries()].filter(([f, s]) => f >= 700 && f <= 799 && /^vox_take/.test(s.meta.name || ''));
  return { n: mine.length, slots: mine.map(x => x[0]), listed: KO2.slots.filter(s => s.slot >= 700 && s.slot <= 799).length, overlap: !!S.overlap, orphans: S.orphans, ok: KO2.uploadLog.every(l => l.ok) }; });
ok('21 Slots mit Namen auf dem Simulator', r.n === 21, r.slots.join(','));
ok('Geräteliste neu gelesen (USER 1 zeigt sie)', r.listed >= 22, `${r.listed} in USER 1`);
ok('keine parallelen Anfragen', !r.overlap);
ok('keine verwaisten Dateien', r.orphans === 0);
ok('Upload-Protokoll vollständig', r.ok);
// Gegenprobe Simulator: PUT ohne INIT → Datei ohne Eintrag
await ev(() => { window.__SIM.orphan(3); });
await page.evaluate(() => { document.querySelector('#koOrphans').click(); });
await page.locator('dialog.modal').waitFor({ timeout: 20000 });
const txt = await page.locator('dialog.modal').textContent();
ok('Waisen-Suche findet 3', /3 Dateien/.test(txt), txt.slice(0, 120));
await page.keyboard.press('Enter');
await until(() => window.__SIM.log.filter(x => x[0] === 'del').length >= 3);
ok('Waisen gelöscht, Samples bleiben', await ev(() => ![...window.__SIM.slots.keys()].some(f => f >= 1100) && window.__SIM.slots.has(700)));
ok('keine JS-Fehler', !errs.length, errs.join(' | '));
await browser.close(); console.log(fails ? `${fails} FEHLER` : 'ALLES GRÜN'); process.exit(fails ? 1 : 0);
