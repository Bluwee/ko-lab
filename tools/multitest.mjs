// Mehrfach-Upload-Test (Runde 12a): 10 Samples gemischt Mono/Stereo, 46 875 und 32 000 Hz, Upload-Modus WIE SAMPLE-TOOL.
// Simulator streng wie das Gerät: Kanäle/Rate nur beim PUT-Öffnen setzbar (metaRO). Gegenprobe: alter Weg scheitert bei Stereo.
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/multitest.mjs [baseUrl]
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
process.on('uncaughtException', async e => { console.error('ABBRUCH', String(e.message).split('\n')[0], errs.join(' | ')); try { await page.screenshot({ path: 'shots/multi-fail.png' }); } catch { /* ok */ } process.exit(1); });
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
function wav(sec, ch) {
  const n = Math.round(44100 * sec), b = Buffer.alloc(44 + n * 2 * ch);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2 * ch, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 2 * ch, 28); b.writeUInt16LE(2 * ch, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2 * ch, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) b.writeInt16LE(Math.round(Math.sin(i / (8 + c * 3)) * 8000), 44 + (i * ch + c) * 2);
  return b;
}
const upload = async (n) => {
  await ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); KO2.uploadLog.length = 0; });
  await page.click('#libView button[data-v="lab"]'); await page.locator('#koFilter button', { hasText: 'USER 1' }).click(); await frame();
  await page.click('#koAll'); await frame(); await page.click('#koUpload');
  await until(async n => { const { KO2 } = await import('/src/midi/ko2Device.ts'); return KO2.state === 'ready' && (KO2.uploadLog.length >= n || KO2.uploadLog.some(l => !l.ok)); }, n, 120000);
  await page.waitForTimeout(400);
};
const mine = () => ev(() => [...window.__SIM.slots.entries()].filter(([f, s]) => f >= 700 && f <= 799 && /^mx_/.test(s.meta.name || s.name || ''))
  .map(([f, s]) => ({ f, name: s.meta.name, node: s.name, ch: s.meta.channels, sr: s.meta.samplerate, bytes: s.data.length })));
const clear = () => ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); const S = window.__SIM;
  const fs = [...S.slots.keys()].filter(f => f >= 700 && f <= 799 && f !== 701); await KO2.remove(fs); });

await boot(); await connect();
await page.click('#libView button[data-v="lab"]');
const files = Array.from({ length: 10 }, (_, i) => { const st = i % 3 === 1; return { name: `mx_${String(i + 1).padStart(2, '0')}${st ? '_st' : ''}.wav`, mimeType: 'audio/wav', buffer: wav(st ? 1 : 0.4, st ? 2 : 1) }; });
await page.setInputFiles('#fileIn', files);
await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 16);
await ev(async () => { const { STATE } = await import('/src/state/store.ts'); for (const s of STATE.samples.filter(s => /^mx_/.test(s.name))) { s.category = 'user1'; if (/_st/.test(s.name)) s.settings.workshop.channel = 'stereo'; } (await import('/src/state/bus.ts')).bus.dirty = true; });
await ev(() => { window.__SIM.commitMs = 80; });
await frame();

// 1) WIE SAMPLE-TOOL, 46 875 Hz
ok('Standard-Modus ist WIE SAMPLE-TOOL', await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.uploadMode === 'tool'));
await upload(10);
let m = await mine();
const log1 = await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.uploadLog);
ok('10 Samples bestätigt', log1.length === 10 && log1.every(l => l.ok), JSON.stringify(log1.find(l => !l.ok) || ''));
ok('10 Slots auf dem Simulator', m.length === 10, m.map(x => `${x.f}:${x.name}:${x.ch}ch:${x.sr}`).join(' '));
ok('Kanäle stimmen (3× Stereo, 7× Mono)', m.filter(x => x.ch === 2).length === 3 && m.every(x => (x.ch === 2) === /_st/i.test(x.name)));
ok('Rate 46 875 Hz, Bytes passen zu Kanälen', m.every(x => x.sr === 46875 && x.bytes % (2 * x.ch) === 0));
ok('Stereo 1 s lang (Frames / Rate)', m.filter(x => x.ch === 2).every(x => Math.abs(x.bytes / 4 / 46875 - 1) < 0.05));
ok('Dateiname = Sample-Name (wie Sample-Tool)', m.every(x => x.node.toLowerCase() === x.name.toLowerCase()));
const opens = await ev(() => window.__SIM.log.filter(x => x[0] === 'open' && /^mx_/i.test(x[2])).map(x => x[3]));
ok('PUT trägt {"channels","samplerate"}', opens.length === 10 && opens.every(j => /"channels":[12]/.test(j) && /"samplerate":46875/.test(j)), opens[1]);
ok('keine nachträglich ignorierten Metadaten', await ev(() => !window.__SIM.log.some(x => x[0] === 'roIgnored')));
ok('keine Überlappung, keine Waisen, Daten = Metadaten', await ev(() => !window.__SIM.overlap && !window.__SIM.orphans && !window.__SIM.metaMismatch));
ok('Geräteliste zeigt Namen ohne NAMEN LADEN', await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.slots.filter(s => /^mx_/i.test(s.name)).length === 10));

// 2) 32 kHz
await clear();
await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.setUploadRate(32000));
await upload(10);
m = await mine();
ok('32 kHz: 10 Slots, Rate 32 000 in den Metadaten', m.length === 10 && m.every(x => x.sr === 32000), m.map(x => x.sr).join(','));
ok('32 kHz: Länge stimmt (Stereo 1 s)', m.filter(x => x.ch === 2).every(x => Math.abs(x.bytes / 4 / 32000 - 1) < 0.05));
await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.setUploadRate(46875));

// 3) Gegenprobe ALT: Kanäle nachträglich → K.O. II behält Mono → Prüfung stoppt
await clear();
await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.setUploadMode('legacy'));
await upload(10);
const log3 = await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.uploadLog);
const bad = log3.find(l => !l.ok);
ok('ALT: Stereo wird erkannt und gestoppt (Kanal-Prüfung)', !!bad && /Kanal/.test(bad.err || ''), bad ? bad.err : 'kein Fehler');
const pill = await page.locator('#homeStatus').textContent();
ok('ALT: Fehler in der Statuszeile', /GESTOPPT/.test(pill), pill);
await ev(async () => (await import('/src/midi/ko2Device.ts')).KO2.setUploadMode('tool'));
ok('keine JS-Fehler', !errs.length, errs.join(' | '));
await browser.close(); console.log(fails ? `${fails} FEHLER` : 'ALLES GRÜN'); process.exit(fails ? 1 : 0);
