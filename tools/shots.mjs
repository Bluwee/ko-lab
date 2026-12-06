// Bildschirm-Matrix & Screenshot-Test (Runde 9.7)
// Nutzung:  npm run dev   (zweites Terminal)   →   node tools/shots.mjs [label] [baseUrl]
//   label   = Unterordner in shots/ (Standard: "now"), z. B. "before" / "after"
//   baseUrl = Standard http://localhost:5173/
// Läuft nur gegen den Simulator (`?ko2sim`): fake requestMIDIAccess, echtes WebMIDI wird nie angefasst.
// Braucht `playwright-core` (devDependency) und ein installiertes Chrome bzw. Edge – kein Browser-Download.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';

const label = process.argv[2] || 'now';
const base = (process.argv[3] || 'http://localhost:5173/').replace(/\/?$/, '/');
const outDir = `shots/${label}`;
mkdirSync(outDir, { recursive: true });

const SIZES = [
  { w: 390, h: 844, touch: true },
  { w: 800, h: 1280, touch: true },
  { w: 1280, h: 800 },
  { w: 1280, h: 720 },
  { w: 1440, h: 900 },
  { w: 1920, h: 1080 },
  { w: 2560, h: 1440 },
  { w: 640, h: 360, dpr: 2, name: '1280x720@200%' },   // 1280 × 720 bei 200 % Zoom = 640 × 360 CSS-Pixel
];
const STATES = ['off', 'on', 'sel'];

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => existsSync(p));
const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });

/** Zustand herstellen – über die Module der App (Dev-Server liefert sie unverändert aus) */
async function prepare(page, state) {
  await page.waitForFunction(() => !!window.__SIM, null, { timeout: 15000 });
  // Starter-Kit abwarten (6 Samples)
  await page.waitForFunction(async () => (await import('/src/state/store.ts')).STATE.samples.length >= 6, null, { timeout: 20000, polling: 250 });
  if (state === 'off') return;
  await page.evaluate(async () => {
    // 30 Slots auf dem Simulator (6 Werks-Samples + 24)
    for (let i = 0; i < 24; i++) {
      const n = [3, 4, 5, 102, 103, 104, 202, 203, 301, 302, 401, 402, 502, 503, 601, 602, 603, 702, 703, 801, 802, 901, 902, 903][i];
      window.__SIM.slots.set(n, { name: `${String(n).padStart(3, '0')}.pcm`, data: new Uint8Array(20000 + i * 3000), meta: { name: `sim sound ${n}`, channels: 1, samplerate: 46875, format: 's16' } });
    }
    const { DEVICEUI } = await import('/src/ui/device.ts');
    await DEVICEUI.connect();
  });
  await page.waitForFunction(async () => (await import('/src/midi/ko2Device.ts')).KO2.state === 'ready', null, { timeout: 15000, polling: 250 });
  if (state === 'sel') {
    // Über echte Klicks (Modul-Importe aus dem Test können nach HMR eine zweite Instanz liefern)
    const lab = page.locator('#libView button[data-v="lab"]');
    if (await lab.count()) await lab.click();
    const rows = page.locator('#koSrc .ko-row[data-id]');
    await rows.first().waitFor({ state: 'visible', timeout: 5000 });
    await rows.nth(0).click();
    await rows.nth(4).click({ modifiers: ['Shift'] });
    await page.waitForFunction(() => document.querySelectorAll('#koSrc .ko-row.sel').length === 5, null, { timeout: 5000 });
  }
  await page.waitForTimeout(700);
}

/** Prüfungen aus 9.7 */
async function check(page, size) {
  return page.evaluate(({ big, coarse }) => {
    const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[hidden]'); };
    // Zeilen = Textzeilen der Textknoten (LED-Punkte o. Ä. zählen nicht); Zeilen überlappen sich nicht senkrecht
    const lines = el => {
      const rects = [];
      const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        if (!n.textContent.trim()) continue;
        const rg = document.createRange(); rg.selectNodeContents(n);
        for (const r of rg.getClientRects()) if (r.width > 1 && r.height > 1) rects.push(r);
      }
      rects.sort((a, b) => a.top - b.top);
      let count = 0, bottom = -Infinity;
      for (const r of rects) if (r.top >= bottom - 2) { count++; bottom = r.bottom; } else bottom = Math.max(bottom, r.bottom);
      return count;
    };
    const multi = [...document.querySelectorAll('.tab, .key, .seg button, .pseg button, .chip')].filter(vis).filter(el => el.textContent.trim() && lines(el) > 1).map(el => el.textContent.trim().slice(0, 24));
    const primaries = [...document.querySelectorAll('.primary')].filter(vis);
    const pv = primaries.filter(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    let foldOk = null;
    if (big) {
      const els = [document.querySelector('.k2-disp'), ...document.querySelectorAll('.k2-pad')].filter(Boolean);
      foldOk = els.length === 13 && els.every(el => { const r = el.getBoundingClientRect(); return vis(el) && r.top >= 0 && r.bottom <= innerHeight; });
    }
    let small = null;
    if (coarse) small = [...document.querySelectorAll('button, select, [role="tab"]')].filter(vis).filter(el => { const r = el.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5; }).map(el => (el.id || el.textContent.trim() || el.className).slice(0, 18));
    return {
      noHScroll: document.documentElement.scrollWidth <= innerWidth,
      sw: document.documentElement.scrollWidth,
      multi,
      primary: primaries.length,
      primaryInView: pv.length > 0,
      foldOk,
      small,
      pageH: document.documentElement.scrollHeight,
    };
  }, { big: size.w * (size.dpr || 1) >= 1280 && size.h * (size.dpr || 1) >= 720 && !size.dpr, coarse: !!size.touch });
}

const rows = [];
for (const size of SIZES) {
  for (const state of STATES) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, deviceScaleFactor: size.dpr || 1, hasTouch: !!size.touch, isMobile: false });
    // Onboarding-Karten für die Matrix aus (eigener Test); erster Start nur im Zustand „off“ zeigen
    if (state !== 'off') await ctx.addInitScript(() => { try { localStorage.setItem('kolab.onboarded', '1'); } catch { /* ok */ } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String(e.message || e)));
    await page.goto(base + '?ko2sim', { waitUntil: 'domcontentloaded' });
    let res;
    try {
      await prepare(page, state);
      await page.evaluate(() => scrollTo(0, 0));
      await page.waitForTimeout(300);
      res = await check(page, size);
    } catch (e) { res = { error: String(e.message || e).split('\n')[0] }; }
    const name = `${size.name || `${size.w}x${size.h}`}-${state}`;
    await page.screenshot({ path: `${outDir}/${name}.png` });
    await page.screenshot({ path: `${outDir}/${name}-full.png`, fullPage: true });
    rows.push({ name, ...res, errors: errs.length ? errs.slice(0, 2) : undefined });
    await ctx.close();
  }
}
await browser.close();

writeFileSync(`${outDir}/report.json`, JSON.stringify(rows, null, 2));
const ok = v => (v === null || v === undefined ? '–' : v ? 'ok' : 'FEHLT');
console.log(`\nshots/${label}  (${base})\n`);
console.log('Größe/Zustand'.padEnd(22), 'QUER  1ZEILE  PRIMARY  SICHTBAR  FALZ  44PX  HÖHE');
let fails = 0;
for (const r of rows) {
  if (r.error) { console.log(r.name.padEnd(22), 'FEHLER', r.error); fails++; continue; }
  const one = r.primary === 1;
  const cells = [ok(r.noHScroll), r.multi.length ? `${r.multi.length}×` : 'ok', one ? 'ok' : `${r.primary}×`, ok(r.primaryInView), ok(r.foldOk), r.small == null ? '–' : r.small.length ? `${r.small.length}×` : 'ok', String(r.pageH)];
  if (!r.noHScroll || r.multi.length || !one || !r.primaryInView || r.foldOk === false || (r.small && r.small.length) || r.errors) fails++;
  console.log(r.name.padEnd(22), cells[0].padEnd(5), cells[1].padEnd(7), cells[2].padEnd(8), cells[3].padEnd(9), cells[4].padEnd(5), cells[5].padEnd(5), cells[6], r.errors ? ' JS-FEHLER: ' + r.errors[0] : '');
}
console.log(`\n${rows.length - fails}/${rows.length} grün · Details: ${outDir}/report.json`);
process.exitCode = fails ? 1 : 0;
