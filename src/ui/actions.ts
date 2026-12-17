/* =====================================================================
   AKTIONEN – Einstellungen, Sample-Verwaltung, Import, Export, Presets, Tabs
   ===================================================================== */
import { ENGINE } from '../audio/engine';
import { LIVE } from '../audio/live';
import { ANALYSIS, dropRenderCache, getRender } from '../audio/render';
import { renderStarterKit } from '../audio/starterKit';
import { downloadBlob, encodeWav, exportName } from '../audio/wav';
import { PRESETS, applyPreset } from '../presets';
import { bus, status } from '../state/bus';
import { categorize } from '../state/categorize';
import { LIBRARY } from '../state/library';
import { clone, setPath } from '../state/settings';
import { PLAN } from '../state/slotPlan';
import { STATE, addSample, current, holder, type Holder, type Sample, type Tab } from '../state/store';
import { UI } from './app';
import { CHOP } from './chop';
import { fmtBytes } from './dom';
import { MARKS } from './wave';
import { MICLAZY } from './micLoader';
import { PLAY } from './play';
import { SHELL } from './shell';

/* ---------- Einstellungen ändern ---------- */
export function onSettingChange(path: string, value: unknown, fromKnob = false): void {
  const h = holder();
  setPath(h.settings, path, value);
  if (h.preset != null) h.presetDirty = true;
  LIVE.onSetting(path, value); // Live-Bus (Pads/Keys/Slices/Melodie) folgt dem Rack
  const smp = current();
  if (smp) {
    const p = path.split('.');
    if (p[0] === 'fx') {
      if (p[2] === 'on') ENGINE.rebuildSoon(15);
      else if ((h.settings.fx as unknown as Record<string, { on: boolean }>)[p[1]].on) ENGINE.liveSet(path, value as number);
    } else ENGINE.rebuildSoon(path === 'workshop.thresholdDb' ? 150 : 15);
    ANALYSIS.run(smp);
  }
  if (!fromKnob) UI.syncControls();
  bus.dirty = true;
}

/* ---------- Samples ---------- */
export function selectSample(id: number): void {
  if (STATE.selectedId === id) return;
  const wasPlaying = ENGINE.playing;
  if (wasPlaying) ENGINE.stop();
  STATE.selectedId = id;
  UI.syncControls();
  LIVE.rebuildSoon(30);
  const smp = current();
  if (smp && STATE.tab === 'chop') CHOP.ensure(smp);
  if (smp) { ANALYSIS.run(smp, 60); if (wasPlaying) ENGINE.play(0); }
}

export function removeSample(id: number): void {
  const i = STATE.samples.findIndex(s => s.id === id);
  if (i < 0) return;
  if (ENGINE.smpId === id) ENGINE.stop();
  const wasSel = STATE.selectedId === id;
  const [removed] = STATE.samples.splice(i, 1);
  dropRenderCache(id);
  if (wasSel) {
    const nx = STATE.samples[Math.min(i, STATE.samples.length - 1)];
    STATE.selectedId = null;
    if (nx) selectSample(nx.id);
    else { // letzte Einstellungen bleiben als Vorlage für den nächsten Import erhalten
      STATE.template = { settings: clone(removed.settings), preset: removed.preset, presetDirty: removed.presetDirty };
      UI.syncControls();
    }
  }
  bus.dirty = true;
}

/** Neues Sample aus einer Aufnahme (Resampling, Mikrofon, Melodie) hinzufügen */
export function addRecorded(name: string, buffer: AudioBuffer, from: Holder): Sample {
  const smp = addSample(name, buffer, from);
  if (!current()) selectSample(smp.id);
  bus.dirty = true;
  return smp;
}

const AUDIO_EXT = /\.(wav|wave|mp3|ogg|oga|opus|flac|m4a|mp4|aac|aif|aiff|webm)$/i;
/** Ordnerpfad je Datei aus einem Verzeichnis-Drop (oberster Ordner zuerst) */
const DIRS = new WeakMap<File, string[]>();

/** Drop mit Dateien und/oder Ordnern (rekursiv). Einträge müssen synchron im Drop-Event gelesen werden. */
export function importDrop(dt: DataTransfer): Promise<void> {
  const entries = [...(dt.items || [])].map(i => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null) || null);
  if (!entries.some(e => e?.isDirectory)) return importFiles(dt.files);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry, dirs: string[]): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)).catch(() => null);
      if (f) { DIRS.set(f, dirs); out.push(f); }
      return;
    }
    const rd = (e as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => rd.readEntries(res, rej)).catch(() => []);
      if (!batch.length) break;
      for (const c of batch) await walk(c, [...dirs, e.name]);
    }
  };
  return (async () => { for (const e of entries) if (e) await walk(e, []); await importFiles(out); })();
}

export async function importFiles(fileList: FileList | File[]): Promise<void> {
  const files = [...fileList].filter(f => AUDIO_EXT.test(f.name) || (f.type || '').startsWith('audio/'));
  if (!files.length) { status('KEINE AUDIODATEIEN ERKANNT', 'err'); return; }
  const ctx = ENGINE.init();
  const h = holder(), from: Holder = { settings: clone(h.settings), preset: h.preset, presetDirty: h.presetDirty };
  let first: Sample | null = null;
  const fails: string[] = [];
  const picked = PLAN.byId(LIBRARY.cat);   // Regel 1: Import in einen geöffneten Reiter
  const cats = new Map<string, number>();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    status(`DECODE ${i + 1}/${files.length} · ${f.name}`, 'busy', 0);
    try {
      const ab = await f.arrayBuffer();
      const buf = await ctx.decodeAudioData(ab);
      const smp = addSample(f.name.replace(/\.[^.]+$/, ''), buf, from);
      smp.source = { kind: 'file', blob: f };   // Original bleibt für die Persistenz erhalten
      const dirs = DIRS.get(f) || (f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(0, -1) : []);
      const c = picked || categorize(smp.name, buf.duration, dirs);
      smp.category = c?.id;
      cats.set(c?.name || 'UNSORTIERT', (cats.get(c?.name || 'UNSORTIERT') || 0) + 1);
      if (!first) first = smp;
      bus.dirty = true;
    } catch (e) { console.warn(e); fails.push(f.name); }
  }
  if (first && !current()) selectSample(first.id);
  else if (first) UI.syncControls();
  if (fails.length) status(`${files.length - fails.length} GELADEN · ${fails.length} FEHLER: ${fails.join(', ')}`, 'err', 7000);
  else status(`${files.length} IMPORTIERT · ${[...cats].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${k} ${n}`).join(' · ')}`, 'ok', 6000);
}

/** 1-Klick-Starter-Kit: 6 prozedurale One-Shots wie normale Uploads in die Liste (gleiche Vorlage wie Importe) */
export async function loadStarterKit(): Promise<void> {
  if (STATE.busy) return;
  const ctx = ENGINE.init();
  if (ctx.state !== 'running') void ctx.resume();
  setBusy(true); status('STARTER KIT WIRD ERZEUGT …', 'busy', 0);
  try {
    const kit = await renderStarterKit(ctx.sampleRate);
    const h = holder(), from: Holder = { settings: clone(h.settings), preset: h.preset, presetDirty: h.presetDirty };
    // Kit-Quellen sind Mono → als Mono exportieren (halber Speicher auf dem K.O. II, klanglich identisch)
    if (from.settings.workshop.channel === 'stereo') from.settings.workshop.channel = 'mono';
    const at = STATE.samples.length;
    let first: Sample | null = null;
    for (const k of kit) { const smp = addSample(k.name, k.buffer, from); smp.source = { kind: 'kit', key: k.name }; smp.category = categorize(k.name, k.buffer.duration)?.id; if (!first) first = smp; }
    if (first && !current()) selectSample(first.id); else UI.syncControls();
    status(at === 0
      ? 'STARTER KIT GELADEN · 6 SAMPLES · PLAY → SEQ FÜR DEN ERSTEN BEAT'
      : `STARTER KIT ANGEHÄNGT (PLATZ ${at + 1}–${at + kit.length}) · SEQ & PADS NUTZEN DIE ERSTEN SAMPLES DER LISTE`, 'ok', 6000);
  } catch (e) { console.error(e); status('STARTER-KIT-FEHLER: ' + ((e as Error).message || e), 'err', 7000); }
  finally { setBusy(false); }
}

/* ---------- Export ---------- */
export function setBusy(b: boolean): void { STATE.busy = b; bus.dirty = true; }

export async function exportCurrent(): Promise<void> {
  const smp = current();
  if (!smp || STATE.busy) return;
  setBusy(true); status('RENDER …', 'busy', 0);
  try {
    const r = await getRender(smp);
    const blob = encodeWav(r.channels, r.sampleRate);
    downloadBlob(blob, exportName(smp));
    status(`EXPORT OK · ${exportName(smp)} · ${fmtBytes(blob.size)}${smp.settings.workshop.speedHack ? ' · AUF K.O. II −12 PITCH' : ''}`, 'ok', 6000);
  } catch (e) { console.error(e); status('EXPORT-FEHLER: ' + ((e as Error).message || e), 'err', 8000); }
  finally { setBusy(false); }
}

export async function exportBatch(list: Sample[] = STATE.samples): Promise<void> {
  if (!list.length || STATE.busy) return;
  setBusy(true);
  const files: { name: string; blob: Blob }[] = [], used = new Set<string>(), n = list.length;
  try {
    for (let i = 0; i < n; i++) {
      const smp = list[i];
      status(`RENDER ${i + 1}/${n} · ${smp.name}`, 'busy', 0);
      const r = await getRender(smp);
      files.push({ name: exportName(smp, used), blob: encodeWav(r.channels, r.sampleRate) });
      bus.dirty = true;
      await new Promise(res => setTimeout(res, 0));
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const { default: JSZip } = await import('jszip');   // ~95 KB, nur beim ZIP-Export
    const zip = new JSZip(), folder = zip.folder('KO-LAB')!;
    files.forEach(f => folder.file(f.name, f.blob));
    const z = await zip.generateAsync({ type: 'blob', compression: 'STORE' }, m => status(`ZIP ${m.percent.toFixed(0)} %`, 'busy', 0));
    downloadBlob(z, `KO-LAB_${n}-SAMPLES_${stamp}.zip`);
    status(`BATCH OK · ${n} WAVS · ${fmtBytes(z.size)}`, 'ok', 6000);
  } catch (e) { console.error(e); status('BATCH-FEHLER: ' + ((e as Error).message || e), 'err', 8000); }
  finally { setBusy(false); }
}

/** EXPORTIEREN (Runde 10.1): 1 Sample → WAV, mehrere → ZIP */
export async function exportSamples(list: Sample[]): Promise<void> {
  if (list.length > 1) return exportBatch(list);
  const smp = list[0];
  if (!smp || STATE.busy) return;
  setBusy(true); status('RENDER …', 'busy', 0);
  try {
    const r = await getRender(smp);
    const blob = encodeWav(r.channels, r.sampleRate);
    downloadBlob(blob, exportName(smp));
    status(`EXPORT OK · ${exportName(smp)} · ${fmtBytes(blob.size)}`, 'ok', 5000);
  } catch (e) { console.error(e); status('EXPORT-FEHLER: ' + ((e as Error).message || e), 'err', 8000); }
  finally { setBusy(false); }
}

export function applyToAll(): void {
  const smp = current();
  if (!smp || STATE.samples.length < 2) return;
  for (const s of STATE.samples) if (s !== smp) { s.settings = clone(smp.settings); s.preset = smp.preset; s.presetDirty = smp.presetDirty; }
  status(`EINSTELLUNGEN AUF ${STATE.samples.length - 1} WEITERE SAMPLES ANGEWENDET`, 'ok');
  bus.dirty = true;
}

/* ---------- Presets ---------- */
export function selectPreset(i: number): void {
  if (!PRESETS[i]) return;
  const h = holder();
  applyPreset(h, i);
  UI.syncControls();
  LIVE.rebuildSoon(20);
  const smp = current();
  if (smp) { ENGINE.rebuildSoon(10); ANALYSIS.run(smp, 120); }
  status(`PRESET ${String(i + 1).padStart(2, '0')} · ${PRESETS[i].name.toUpperCase()}`, 'ok', 2200);
}

/* ---------- Tabs ---------- */
export function setTab(t: Tab): void {
  if (STATE.tab === t) return;
  if (STATE.tab === 'play') PLAY.allOff();
  if (STATE.tab === 'mic') MICLAZY.ui?.leave();
  STATE.tab = t;
  document.body.classList.remove('tab-prep', 'tab-chop', 'tab-play', 'tab-mic', 'tab-ko2');
  document.body.classList.add('tab-' + t);
  SHELL.onTab(t);
  const smp = current();
  if (t === 'chop' && smp) CHOP.ensure(smp);
  if (t === 'mic') void MICLAZY.load().then(m => { if (STATE.tab === 'mic') m.enter(); });
  MARKS.sig = ''; bus.waveDirty = true; bus.dirty = true;
}
