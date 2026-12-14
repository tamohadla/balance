// Give every local stylesheet, script and import-map module in the HTML pages
// the same cache version, so one deploy refreshes them together:
//   node scripts/asset-version.mjs 2026-12-14
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const version = process.argv[2];
if (!/^[\w.-]+$/.test(version || '')) {
  console.error('Usage: node scripts/asset-version.mjs <version>  (letters, digits, . _ -)');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..');
// Local .css/.js references only; any existing ?v= value is replaced.
const pattern =
  /((?:href|src)=["'])((?!(?:[a-z]+:)?\/\/)[^"'?#]+\.(?:css|js))(?:\?[^"'#]*)?(["'])/g;
let changed = 0;
for (const name of (await readdir(root)).filter((n) => n.endsWith('.html'))) {
  const file = resolve(root, name);
  const source = await readFile(file, 'utf8');
  const result = source
    .replace(pattern, `$1$2?v=${version}$3`)
    // Import map targets must match the entry URLs, or a module loads twice.
    .replace(/("\.\/js\/[^"?]+\.js"\s*:\s*"\.\/js\/[^"?]+\.js)\?v=[^"]*"/g, `$1?v=${version}"`);
  if (result !== source) {
    await writeFile(file, result);
    changed++;
  }
}
console.log(`Set asset version ${version} in ${changed} pages.`);
