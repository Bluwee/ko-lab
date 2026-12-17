// Fake EP-133 nach Spezifikation (eigene Implementierung, nur für Tests)
// Dev-Hook: `npm run dev` → http://localhost:5173/?ko2sim (nur DEV, nie im Production-Build).
// Konfiguration per window.__SIMCFG oder URL: ?ko2sim&outName=MIDIOUT2%20(EP-133)&busy=1&noGreet=1&noFile=1
// Laufzeit-Flags am window.__SIM: busy, noGreet, noFile, wedgeOnDelete · __SIM.unplug() / __SIM.plug() = Kabel ab/an
// Streng wie das Gerät: Anfrage während eine Antwort aussteht → overlap + Fehler · PUT ohne vorheriges FILE INIT bzw. mit
// parent ≠ 1000 → Daten belegen Speicher, aber Datei ohne Slot-Eintrag (fid ab 1100, ohne Namen) · commitMs = Slot erst so
// lange nach EOF sichtbar (META davor → invalid id) · __SIM.orphan(n) = n verwaiste Dateien anlegen · __SIM.orphans = Zähler
// rejectStereoMeta = Stereo ablehnen (PUT mit channels 2 bzw. META mit channels 2) · metaMismatch = Metadaten passten nicht zur Datenlänge
// Kanäle/Rate/Format sind wie am Gerät (Spezifikation: „read-only, set at upload“) nur beim PUT-Öffnen setzbar: JSON hinter dem
// Dateinamen (`name\0{"channels":2,"samplerate":46875}`), sonst Standard Mono/46 875 Hz/s16. metaRO = 'ignore' (Standard: META
// überschreibt sie still nicht) · 'reject' (META mit abweichendem Wert → Status 1 „read only“) · 'off' (alter, nachgiebiger Simulator)
// silent = Ein-/Ausstecken ohne statechange · bootMs = Gerät ignoriert SysEx so lange nach plug() · __SIM.foreign(n) = n Antworten auf fremde Anfragen (Sample-Tool)
(() => {
  const p7 = raw => { const o = []; for (let i = 0; i < raw.length; i += 7) { let f = 0; const l = []; for (let b = 0; b < 7 && i + b < raw.length; b++) { if (raw[i + b] & 0x80) f |= 1 << b; l.push(raw[i + b] & 0x7f); } o.push(f, ...l); } return o; };
  const u7 = e => { const r = []; let i = 0; while (i < e.length) { const f = e[i++]; for (let b = 0; b < 7 && i < e.length; b++) { let v = e[i++]; if (f & (1 << b)) v |= 0x80; r.push(v); } } return r; };
  const be16 = (p, o) => (p[o] << 8) | p[o + 1], be32 = (p, o) => ((p[o] << 24) | (p[o + 1] << 16) | (p[o + 2] << 8) | p[o + 3]) >>> 0;
  const w16 = v => [(v >> 8) & 255, v & 255], w32 = v => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const str = s => Array.from(new TextEncoder().encode(s));
  const url = Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => ['inName', 'outName', 'mf', 'busy', 'noGreet', 'noFile', 'os'].includes(k)).map(([k, v]) => [k, /^(busy|noGreet|noFile)$/.test(k) ? v !== '0' : v]));
  const SIM = window.__SIM = { metaRO: 'ignore', ...(window.__SIMCFG || {}), ...url, slots: new Map(), log: [], sessions: 0, wedgeOnDelete: 0, put: null, get: null, active: 0, pending: 0, inited: false, orphans: 0, commitMs: 0 };
  const orphanFile = bytes => { const fid = 1100 + SIM.orphans++; SIM.slots.set(fid, { name: '', data: new Uint8Array(bytes), meta: {} }); return fid; };
  SIM.orphan = (n = 1) => { for (let i = 0; i < n; i++) orphanFile(30000); };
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
    SIM.log.push(['rx', cmd, p[0]]);
    if (!SIM.connected) return;                 // Kabel ab
    if (Date.now() < (SIM.bootUntil || 0)) return; // Gerät bootet noch
    if (cmd === 0x01) {                          // GREET: Status + packed7-Text key:value;…
      if (SIM.noGreet) return;
      const t = `chip_id:0x5A17;mode:normal;os_version:${SIM.os || '2.5.1'};product:EP-133;serial:TE0123456789;sku:TE032AS001;sw_version:${SIM.os || '2.5.1'}`;
      SIM.pending++; return send([0xF0, 0, 0x20, 0x76, 0x33, 0x40, 0x20 | hi, lo, cmd, 0, ...p7(str(t)), 0xF7]);
    }
    if (SIM.noFile) return;
    SIM.active++;
    if (SIM.active > 1 || SIM.pending > 0) { SIM.overlap = true; SIM.active--; SIM.pending++; return send([0xF0, 0, 0x20, 0x76, 0x33, 0x40, 0x20 | hi, lo, cmd, 1, ...p7(str('busy')), 0xF7]); }
    SIM.pending++;
    let st = 0, out = [];
    const sub = p[0];
    try {
      if (sub === 0x01) { SIM.inited = true; out = [0, ...w32(512)]; }
      else if (sub === 0x04) { const page = be16(p, 1), node = be16(p, 3); out = w16(page);
        if (node === 1000) { const all = [...SIM.slots.entries()].sort((a, b) => a[0] - b[0]); const per = 20; for (const [n, s] of all.slice(page * per, page * per + per)) out.push(...w16(n), 0x05, ...w32(s.data.length), ...str(s.name), 0); if (out.length === 2) out = []; } }
      else if (sub === 0x07 && p[1] === 0x02) { const fid = be16(p, 2), page = be16(p, 4), s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); } else { const j = str(JSON.stringify(s.meta)); out = page === 0 ? [...w16(0), ...j, 0] : []; } }
      else if (sub === 0x07 && p[1] === 0x01) { const fid = be16(p, 2), z = p.indexOf(0, 4); const m = JSON.parse(new TextDecoder().decode(new Uint8Array(p.slice(4, z)))); const s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); }
        else if (SIM.rejectStereoMeta && m.channels === 2) { st = 1; out = str('invalid channels'); }
        else {
          const ro = ['channels', 'samplerate', 'format'].filter(k => k in m && m[k] !== s.meta[k]);
          if (ro.length && SIM.metaRO === 'reject') { st = 1; out = str('read only: ' + ro.join(',')); }
          else { if (SIM.metaRO !== 'off') for (const k of ro) { delete m[k]; SIM.log.push(['roIgnored', fid, k]); }
            const ch = m.channels ?? s.meta.channels; if (ch && s.data.length % (2 * ch)) SIM.metaMismatch = true; Object.assign(s.meta, m); } } }
      else if (sub === 0x02 && p[1] === 0x00) { const flags = p[2], fid = be16(p, 3), parent = be16(p, 5), size = be32(p, 7); const z = p.indexOf(0, 11), name = new TextDecoder().decode(new Uint8Array(p.slice(11, z < 0 ? p.length : z)));
          let om = {}; if (z >= 0 && z + 1 < p.length) { try { om = JSON.parse(new TextDecoder().decode(new Uint8Array(p.slice(z + 1)))); } catch { om = { _bad: true }; } }
          if (flags !== 5) { st = 1; out = str('can only create files'); } else if (om._bad) { st = 1; out = str('bad metadata'); } else if (SIM.rejectStereoMeta && om.channels === 2) { st = 1; out = str('invalid channels'); }
          else { SIM.put = { fid, size, buf: [], ok: SIM.inited && parent === 1000, name, om }; SIM.log.push(['open', fid, name, JSON.stringify(om)]); out = w16(fid); } }
      else if (sub === 0x02 && p[1] === 0x01) { const page = be16(p, 2), data = p.slice(4); if (!SIM.put) { st = 1; out = str('no file'); } else if (!data.length) { const P = SIM.put; SIM.inited = false;
          if (!P.ok) { SIM.log.push(['orphan', orphanFile(P.buf.length)]); }
          else { const e = { name: P.name, data: new Uint8Array(P.buf), meta: SIM.metaRO === 'off' ? {} : { channels: 1, samplerate: 46875, format: 's16', ...P.om } };
            if (e.meta.channels && e.data.length % (2 * e.meta.channels)) SIM.metaMismatch = true; if (SIM.commitMs) { SIM.slots.delete(P.fid); setTimeout(() => SIM.slots.set(P.fid, e), SIM.commitMs); } else SIM.slots.set(P.fid, e); } SIM.log.push(['put', P.fid, P.buf.length, P.size]); SIM.put = null; } else SIM.put.buf.push(...data); out = w16(page); }
      else if (sub === 0x03 && p[1] === 0x00) { const fid = be16(p, 2), s = SIM.slots.get(fid); if (!s) { st = 1; out = str('invalid id'); } else { SIM.get = s; out = [...w16(fid), 0, ...w32(s.data.length), ...str(s.name), 0]; } }
      else if (sub === 0x03 && p[1] === 0x01) { const page = be16(p, 2), s = SIM.get; const chunk = Array.from(s.data.slice(page * 324, page * 324 + 324)); if (page * 324 >= s.data.length) SIM.readPastEof = true; out = [...w16(page), ...chunk]; }
      else if (sub === 0x06) { const fid = be16(p, 1); if (p.length !== 3) { st = 1; out = str('failed to delete'); } else if (SIM.wedgeOnDelete) { SIM.active--; return send([0xF0, 0, 0x20, 0x76, 0x33, 0x33, ...str('main[331]: err lfs 6327'), 0xF7]); } else { SIM.slots.delete(fid); SIM.log.push(['del', fid]); } }
      else if (sub === 0x05 && p[1] === 0x01) { SIM.log.push(['play', be16(p, 2)]); }
      else { st = 1; out = str('unknown'); }
    } finally { SIM.active--; }
    const f = [0xF0, 0, 0x20, 0x76, 0x33, 0x40, 0x20 | hi, lo, cmd, st, ...p7(out), 0xF7];
    send(f);
  }
  function send(f) { setTimeout(() => { if (f[5] === 0x40) SIM.pending = Math.max(0, SIM.pending - 1); listener && listener({ data: new Uint8Array(f) }); }, 2); }
  SIM.connected = true; SIM.opens = 0;
  const fire = port => { if (!SIM.silent && access.onstatechange) access.onstatechange({ port }); };
  // Windows-MIDI ist exklusiv: SIM.busy → open() wirft InvalidAccessError
  const openFn = port => async () => {
    SIM.opens++;
    if (SIM.busy) throw new DOMException('Port is already in use', 'InvalidAccessError');
    if (port.connection !== 'open') { port.connection = 'open'; fire(port); }
    return port;
  };
  const input = { type: 'input', id: 'i', name: SIM.inName || 'EP-133', manufacturer: SIM.mf || 'teenage engineering', state: 'connected', connection: 'closed',
    set onmidimessage(fn) { listener = fn; if (fn && this.connection === 'closed' && !SIM.busy) this.connection = 'open'; }, get onmidimessage() { return listener; } };
  input.open = openFn(input);
  const output = { type: 'output', id: 'o', name: SIM.outName || 'EP-133', manufacturer: SIM.mf || 'teenage engineering', state: 'connected', connection: 'closed',
    send(f) { if (this.state !== 'connected') throw new DOMException('Port disconnected', 'InvalidStateError'); if (f.some((b, i) => i > 0 && i < f.length - 1 && b > 127)) SIM.badByte = true; handle(Array.from(f)); } };
  output.open = openFn(output);
  const access = { sysexEnabled: false, inputs: new Map([['i', input]]), outputs: new Map([['o', output]]), onstatechange: null };
  SIM.unplug = () => { SIM.connected = false; for (const p of [input, output]) { p.state = 'disconnected'; p.connection = 'pending'; fire(p); } };
  SIM.foreign = (n = 1) => { for (let k = 0; k < n; k++) { const id = 4000 + k; send([0xF0, 0, 0x20, 0x76, 0x33, 0x40, 0x20 | ((id >> 7) & 0x1f), id & 0x7f, 5, 0, ...p7([4, 0, 0]), 0xF7]); } };
  SIM.plug = () => { SIM.connected = true; SIM.bootUntil = Date.now() + (SIM.bootMs || 0); for (const p of [input, output]) { p.state = 'connected'; p.connection = 'closed'; fire(p); } };
  navigator.requestMIDIAccess = async (o) => { SIM.sysexAsked = !!(o && o.sysex); access.sysexEnabled = access.sysexEnabled || !!(o && o.sysex); return access; };
})();
