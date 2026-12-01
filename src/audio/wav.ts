/* =====================================================================
   WAV-ENCODER (16-Bit PCM, TPDF-Dither) + Download-Helfer
   ===================================================================== */
import type { Sample } from '../state/store';
import { clamp, mulberry32 } from './util';

export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const nCh = channels.length, len = channels[0].length, dataBytes = len * nCh * 2;
  const buf = new ArrayBuffer(44 + dataBytes), v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nCh, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nCh * 2, true); v.setUint16(32, nCh * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataBytes, true);
  const rng = mulberry32(0xC0FFEE);
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      const x = channels[c][i] * 32767 + (rng() - rng()); // TPDF-Dither (±1 LSB)
      v.setInt16(o, clamp(Math.round(x), -32768, 32767), true); o += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

export const safeName = (s: string, max = 40): string =>
  s.replace(/[^A-Za-z0-9 _\-]+/g, '_').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, max);

export function exportName(smp: Sample, used?: Set<string>): string {
  const w = smp.settings.workshop;
  let base = safeName(smp.name) || 'SAMPLE';
  base += (w.speedHack ? '_2X' : '') + (w.rate === 44100 ? '_44K' : '');
  let name = base + '.wav', n = 2;
  if (used) { while (used.has(name.toLowerCase())) name = `${base}_${n++}.wav`; used.add(name.toLowerCase()); }
  return name;
}
