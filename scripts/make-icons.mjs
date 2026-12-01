/* =====================================================================
   KO-LAB App-Icons erzeugen (SVG + PNG) – K.O.-II-inspiriert:
   graues Gehäuse, schwarzes Display mit Waveform, 3×4-Pad-Matrix, ein Signal-Orange-Pad.
   Ausführen: `npm run icons` → schreibt nach public/
   Reiner Node-Code (zlib) – keine Abhängigkeiten.
   ===================================================================== */
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const C = { body: '#E8E8E3', edge: '#C9C9C2', disp: '#111111', lcd: '#EDEDE6', orange: '#FF4D00', mid: '#C8C8C2', dark: '#2B2B2B' };

/** Formen im 100×100-Raum */
function shapes() {
  const s = [];
  s.push({ x: 14, y: 13, w: 72, h: 26, r: 5, c: C.disp });
  // Waveform im Display
  const bars = [3, 6, 10, 7, 13, 9, 5, 11, 15, 8, 12, 6, 9, 4, 7, 10, 5, 3];
  const bw = 2.2, gap = 1.25, x0 = 20.5;
  bars.forEach((h, i) => s.push({ x: x0 + i * (bw + gap), y: 26 - h / 2, w: bw, h, r: 0.6, c: i === 8 ? C.orange : C.lcd }));
  // 3×4 Pads
  const gx = 14, gy = 45, cw = (72 - 2 * 4) / 3, ch = (42 - 3 * 3.2) / 4;
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const col = r === 0 && c === 2 ? C.orange : (r === 3 && c === 0) || (r === 3 && c === 2) ? C.dark : C.mid;
    s.push({ x: gx + c * (cw + 4), y: gy + r * (ch + 3.2), w: cw, h: ch, r: 2.2, c: col });
  }
  return s;
}

function svg(maskable) {
  const k = maskable ? 0.74 : 1, off = 50 - 50 * k;
  const bg = maskable
    ? `<rect width="100" height="100" fill="${C.body}"/>`
    : `<rect x="4" y="4" width="92" height="92" rx="20" fill="${C.body}" stroke="${C.edge}" stroke-width="1.5"/>`;
  const body = shapes().map(q => `<rect x="${q.x.toFixed(2)}" y="${q.y.toFixed(2)}" width="${q.w.toFixed(2)}" height="${q.h.toFixed(2)}" rx="${q.r}" fill="${q.c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${bg}<g transform="translate(${off} ${off}) scale(${k})">${body}</g></svg>\n`;
}

const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function inRR(px, py, q) {
  if (px < q.x || py < q.y || px > q.x + q.w || py > q.y + q.h) return false;
  const r = Math.min(q.r, q.w / 2, q.h / 2);
  const cx = Math.min(Math.max(px, q.x + r), q.x + q.w - r), cy = Math.min(Math.max(py, q.y + r), q.y + q.h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

function raster(size, maskable, opaque) {
  const k = maskable ? 0.74 : 1, off = 50 - 50 * k, SS = 4;
  const layers = [];
  if (maskable || opaque) layers.push({ x: 0, y: 0, w: 100, h: 100, r: 0, c: C.body });
  else { layers.push({ x: 4, y: 4, w: 92, h: 92, r: 20, c: C.edge }); layers.push({ x: 4.75, y: 4.75, w: 90.5, h: 90.5, r: 19.3, c: C.body }); }
  const inner = shapes().map(q => ({ x: off + q.x * k, y: off + q.y * k, w: q.w * k, h: q.h * k, r: q.r * k, c: q.c }));
  const all = [...layers, ...inner].map(q => ({ ...q, rgb: hex(q.c) }));
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let R = 0, G = 0, B = 0, A = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const u = (x + (sx + 0.5) / SS) / size * 100, v = (y + (sy + 0.5) / SS) / size * 100;
      let col = null;
      for (const q of all) if (inRR(u, v, q)) col = q.rgb;
      if (col) { R += col[0]; G += col[1]; B += col[2]; A++; }
    }
    const i = (y * size + x) * 4, n = SS * SS;
    if (A) { px[i] = R / A; px[i + 1] = G / A; px[i + 2] = B / A; }
    px[i + 3] = Math.round(A / n * 255);
  }
  return png(size, size, px);
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync('public', { recursive: true });
writeFileSync('public/icon.svg', svg(false));
writeFileSync('public/icon-maskable.svg', svg(true));
writeFileSync('public/icon-192.png', raster(192, false, false));
writeFileSync('public/icon-512.png', raster(512, false, false));
writeFileSync('public/icon-maskable-512.png', raster(512, true, true));
writeFileSync('public/apple-touch-icon.png', raster(180, false, true));
console.log('Icons geschrieben → public/');
