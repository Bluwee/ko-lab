import { defineConfig, type Plugin } from 'vite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Eine Versionsquelle: package.json → __APP_VERSION__ (System-Panel, Diagnose) */
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

/**
 * Baut beim `vite build` einen Service Worker (`sw.js`) aus `pwa/sw.template.js`
 * und trägt alle erzeugten Dateien (gehashte Assets, Worklets, Public-Dateien) als Precache-Liste ein.
 * Pfade bleiben relativ → funktioniert lokal (`vite preview`) und unter https://bluwee.github.io/ko-lab/.
 */
function kolabServiceWorker(): Plugin {
  const listPublic = (dir: string, root = dir): string[] =>
    readdirSync(dir).flatMap(f => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? listPublic(p, root) : [relative(root, p).replace(/\\/g, '/')];
    });
  const fnv = (s: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  };
  return {
    name: 'kolab-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter(f => !f.endsWith('.map'));
      const pub = listPublic('public').filter(f => f !== 'sw.js');
      const files = [...new Set(['./', 'index.html', ...built, ...pub])].sort();
      const version = fnv(files.join('|') + Object.values(bundle).map(c => ('code' in c ? c.code.length : 0)).join(','));
      const src = readFileSync('pwa/sw.template.js', 'utf8')
        .replace('__KOLAB_PRECACHE__', JSON.stringify(files))
        .replace('__KOLAB_VERSION__', JSON.stringify('kolab-' + version));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  // Relativer Base-Path: identisch lauffähig unter `/` (npm run dev) und unter dem GitHub-Pages-Subpfad `/ko-lab/`
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  server: { host: true },
  plugins: [kolabServiceWorker()],
});
