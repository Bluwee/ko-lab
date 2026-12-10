// Stereo-Upload-Test: Metadaten = PCM, Ablehnung sichtbar, STEREO ALS MONO – nur gegen den Simulator (`?ko2sim`), nie echtes WebMIDI.
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/sttest.mjs [baseUrl]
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
process.on('uncaughtException', async e => { console.error('ABBRUCH', String(e.message).split('\n')[0], errs.join(' | ')); try { await page.screenshot({ path: 'shots/st-fail.png' }); } catch { /* ok */ } process.exit(1); });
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
  await page.click('#libView button[data-v="lab"]'); await page.locator('#koFilter button', { hasText: 'USER 1' }).click(); await frame();
  await page.click('#koAll'); await frame(); await page.click('#koUpload');
  await until(async n => { const { KO2 } = await import('/src/midi/ko2Device.ts'); return KO2.state === 'ready' && KO2.uploadLog.length >= n; }, n, 120000);
  await page.waitForTimeout(400);
};
await boot(); await connect();
await page.click('#libView button[data-v="lab"]');
await page.setInputFiles('#fileIn', [{ name: 'Vocal_Stereo_Über.wav', mimeType: 'audio/wav', buffer: wav(10, 2) },
  ...[1, 2, 3].map(i => ({ name: `vox_mono_${i}.wav`, mimeType: 'audio/wav', buffer: wav(0.5, 1) }))]);
await until(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 10);
// alle 4 → USER 1, Stereo-Sample im Kanal-Modus Stereo
await ev(async () => { const { STATE } = await import('/src/state/store.ts'); for (const s of STATE.samples.slice(6)) { s.category = 'user1'; if (/Stereo/.test(s.name)) s.settings.workshop.channel = 'stereo'; } (await import('/src/state/bus.ts')).bus.dirty = true; });
await frame();
await upload(4);
const r = await ev(() => { const S = window.__SIM; return { mism: !!S.metaMismatch, overlap: !!S.overlap,
  mine: [...S.slots.entries()].filter(([f, s]) => f >= 700 && f <= 799 && /vox|Vocal/i.test(s.meta.name || '')).map(([f, s]) => ({ f, ch: s.meta.channels, sr: s.meta.samplerate, bytes: s.data.length, name: s.meta.name })) }; });
const st = r.mine.find(x => x.ch === 2);
ok('4 Samples gelistet', r.mine.length === 4, r.mine.map(x => `${x.f}:${x.name}:${x.ch}ch:${x.bytes}`).join(' '));
ok('Stereo: channels 2, Bytes = Frames × 2 × 2 (10 s @ 46 875)', !!st && st.bytes % 4 === 0 && Math.abs(st.bytes / 4 / 46875 - 10) < 0.2 && st.sr === 46875);
ok('Name ASCII mit Ue', !!st && st.name.includes('Ueber'));
ok('Metadaten passen zur Datenlänge, keine Überlappung', !r.mism && !r.overlap);
// Gerät lehnt Stereo-Metadaten ab → Grund sichtbar, Slot wieder weg; danach STEREO ALS MONO → klappt
await ev(() => { window.__SIM.rejectStereoMeta = true; for (const f of [...window.__SIM.slots.keys()]) if (f >= 700 && f < 800 && f !== 701) window.__SIM.slots.delete(f); });
await ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); KO2.uploadLog.length = 0; await KO2.refresh(); });
await upload(1);
const fail = await ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); return KO2.uploadLog.find(l => !l.ok); });
const pill = await page.locator('#homeStatus').textContent();
ok('Ablehnung mit Code + Grund im Protokoll', !!fail && fail.code === 1 && /invalid channels/.test(fail.err), JSON.stringify(fail));
ok('Grund in der Statuszeile', /invalid channels/i.test(pill), pill);
ok('abgelehnter Slot wieder gelöscht', await ev(f => !window.__SIM.slots.has(f), fail.slot));
await page.click('#koMono');
await ev(async () => { const { KO2 } = await import('/src/midi/ko2Device.ts'); KO2.uploadLog.length = 0; });
await upload(4);
ok('STEREO ALS MONO: alle 4 da, Stereo jetzt 1 Kanal', await ev(() => { const m = [...window.__SIM.slots.entries()].filter(([f, s]) => f >= 700 && f < 800 && /vox|Vocal/i.test(s.meta.name || '')); return m.length === 4 && m.every(([, s]) => s.meta.channels === 1); }));
ok('keine JS-Fehler', !errs.length, errs.join(' | '));
await browser.close(); console.log(fails ? `${fails} FEHLER` : 'ALLES GRÜN'); process.exit(fails ? 1 : 0);
