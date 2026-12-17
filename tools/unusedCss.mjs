// Klassen/IDs aus den CSS-Dateien, die in index.html und src/ (TS) nicht vorkommen → Kandidaten zum Löschen (von Hand prüfen!)
// Nutzung: node tools/unusedCss.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const walk = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = walk('src');
const css = files.filter(f => f.endsWith('.css'));
const code = [readFileSync('index.html', 'utf8'), ...files.filter(f => f.endsWith('.ts')).map(f => readFileSync(f, 'utf8'))].join('\n');
const out = [];
for (const f of css) {
  const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const names = new Set();
  for (const m of src.matchAll(/([.#])(-?[A-Za-z_][\w-]*)/g)) if (!/^\d/.test(m[2])) names.add(m[1] + m[2]);
  for (const n of names) {
    const bare = n.slice(1);
    if (n[0] === '#' && /^[0-9A-Fa-f]{3,8}$/.test(bare)) continue;   // Farbwert, keine ID
    if (/^(on|off|sel|dim|hot|bad|warn|act|lit|over|open|dirty|ok|err|busy|drop)$/.test(bare)) continue;   // Zustands-Klassen (dynamisch)
    if (!new RegExp(`(^|[^\\w-])${bare.replace(/[-]/g, '\\-')}([^\\w-]|$)`).test(code)) out.push(`${f.replace(/\\/g, '/')}  ${n}`);
  }
}
console.log(out.length ? out.join('\n') : 'nichts gefunden');
