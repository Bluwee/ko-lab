// Fake EP-133 nach Spezifikation (eigene Implementierung, nur für Tests)
(() => {
  const p7 = raw => { const o = []; for (let i = 0; i < raw.length; i += 7) { let f = 0; const l = []; for (let b = 0; b < 7 && i + b < raw.length; b++) { if (raw[i + b] & 0x80) f |= 1 << b; l.push(raw[i + b] & 0x7f); } o.push(f, ...l); } return o; };
  const u7 = e => { const r = []; let i = 0; while (i < e.length) { const f = e[i++]; for (let b = 0; b < 7 && i < e.length; b++) { let v = e[i++]; if (f & (1 << b)) v |= 0x80; r.push(v); } } return r; };
  const be16 = (p, o) => (p[o] << 8) | p[o + 1], be32 = (p, o) => ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0;
  const w16 = v => [(v >> 8) & 255, v & 255], w32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const str = s => Array.from(new TextEncoder().encode(s));
  const SIM = window.__SIM = { ...(window.__SIMCFG || {}), slots: new Map(), log: [], sessions: 0, wedgeOnDelete: 0, put: null, get: null, active: 0 };
  // Werks-Samples
  for (const [n, name, bytes] of [[1, 'kick 909', 42000], [2, 'kick dusty', 38000], [101, 'snare tight', 52000], [201, 'hh closed', 9000], [501, 'rhodes c', 412000], [701, 'my rec', 190000]])
    SIM.slots.set(n, { name: `${String(n).padStart(3, '0')}.pcm`, data: new Uint8Array(bytes), meta: { name, channels: 1, samplerate: 46875, format: 's16' } });
  let listener = null;
  const reply = (hdr, cmd, status, payload) => { const f = [0xF0, 0, 0x20, 0x76, 0x33, 0x40, hdr & ~0x40, 0, cmd, status, ...p7(payload), 0xF7]; return f; };
  function handle(frame) {
    const d = frame.slice(1, -1);
    if (d[0] !== 0 || d[1] !== 0x20 || d[2] !== 0x76 || d[3] !== 0x33 || d[4] !== 0x40) return;
    if (!(d[5] & 0x40)) return;
    const hi = d[5] & 0x1f, lo = d[6], cmd = d[7], p = u7(d.slice(8));
    SIM.active++;
    if (SIM.active > 1) SIM.overlap = true;
    let st = 0, out = [];
    const sub = p[0];
    try {
      if (sub === 0x01) { out = [0, ...w32(512)]; }
      else if (sub === 0x04) { const page = be16(p, 1), node = be16(p, 3); out = w16(page);
        if (node === 1000) { const all = [...SIM.slots.entries()].sort((a, b) => a[0] - b[0]); const per = 20; for (const [n, s] of all.slice(page * per, page * per + per)) out.push(...w16(n), 0x05, ...w32(s.data.length), ...str(s.name), 0); if (out.length === 2) out = []; } }
      else if (sub === 0x07 && p[1] === 0x02) { const fid = be16(p, 2), page = be16(p, 4), s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); } else { const j = str(JSON.stringify(s.meta)); out = page === 0 ? [...w16(0), ...j, 0] : []; } }
      else if (sub === 0x07 && p[1] === 0x01) { const fid = be16(p, 2), z = p.indexOf(0, 4); const m = JSON.parse(new TextDecoder().decode(new Uint8Array(p.slice(4, z)))); const s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); } else Object.assign(s.meta, m); }
      else if (sub === 0x02 && p[1] === 0x00) { const flags = p[2], fid = be16(p, 3), parent = be16(p, 5), size = be32(p, 7); if (flags !== 5) { st = 1; out = str('can only create files'); } else { SIM.put = { fid, size, buf: [], name: new TextDecoder().decode(new Uint8Array(p.slice(11, p.indexOf(0, 11)))) }; out = w16(fid); } }
      else if (sub === 0x02 && p[1] === 0x01) { const page = be16(p, 2), data = p.slice(4); if (!SIM.put) { st = 1; out = str('no file'); } else if (!data.length) { const P = SIM.put; SIM.slots.set(P.fid, { name: P.name, data: new Uint8Array(P.buf), meta: {} }); SIM.log.push(['put', P.fid, P.buf.length, P.size]); SIM.put = null; } else SIM.put.buf.push(...data); out = w16(page); }
      else if (sub === 0x03 && p[1] === 0x00) { const fid = be16(p, 2), s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); } else { SIM.get = s; out = [...w16(fid), 0, ...w32(s.data.length), ...str(s.name), 0]; } }
      else if (sub === 0x03 && p[1] === 0x01) { const page = be16(p, 2), s = SIM.get; const chunk = Array.from(s.data.slice(page * 324, page * 324 + 324)); if (page * 324 >= s.data.length) SIM.readPastEof = true; out = [...w16(page), ...chunk]; }
      else if (sub === 0x06) { const fid = be16(p, 1); if (p.length !== 3) { st = 1; out = str('failed to delete'); } else if (SIM.wedgeOnDelete) { SIM.active--; return send([0xF0, 0, 0x20, 0x76, 0x33, 0x33, ...str('main[331]: err lfs 6327'), 0xF7]); } else { SIM.slots.delete(fid); SIM.log.push(['del', fid]); } }
      else if (sub === 0x05 && p[1] === 0x01) { SIM.log.push(['play', be16(p, 2)]); }
      else { st = 1; out = str('unknown'); }
    } finally { SIM.active--; }
    const f = [0xF0, 0, 0x20, 0x76, 0x33, 0x40, 0x20 | hi, lo, cmd, st, ...p7(out), 0xF7];
    send(f);
  }
  function send(f) { setTimeout(() => listener && listener({ data: new Uint8Array(f) }), 2); }
  const input = { name: SIM.inName || 'EP-133', manufacturer: SIM.mf || 'teenage engineering', state: 'connected', set onmidimessage(fn) { listener = fn; }, get onmidimessage() { return listener; } };
  const output = { name: SIM.outName || 'EP-133', manufacturer: SIM.mf || 'teenage engineering', state: 'connected', send(f) { if (f.some((b, i) => i > 0 && i < f.length - 1 && b > 127)) SIM.badByte = true; handle(Array.from(f)); } };
  navigator.requestMIDIAccess = async (o) => { SIM.sysexAsked = !!(o && o.sysex); return { sysexEnabled: !!(o && o.sysex), inputs: new Map([['i', input]]), outputs: new Map([['o', output]]), onstatechange: null }; };
})();
