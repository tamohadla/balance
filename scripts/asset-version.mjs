// Give every local stylesheet, script and module in the HTML pages the same cache
// version, so one deploy refreshes them together:
//   node scripts/asset-version.mjs 2026-12-14
// Each page's import map lists every module the page can load, so modules imported
// by relative path are versioned too, and <link rel="modulepreload"> lets the browser
// fetch the whole static graph at once instead of one import level at a time.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { format, resolveConfig } from 'prettier';
import { pageModules } from './module-graph.mjs';

const version = process.argv[2];
if (!/^[\w.-]+$/.test(version || '')) {
  console.error('Usage: node scripts/asset-version.mjs <version>  (letters, digits, . _ -)');
  process.exit(1);
}
const root = resolve(import.meta.dirname, '..');
// Plex faces preloaded for the desktop layout (see fontTags).
const fonts = ['arabic-400', 'arabic-600', 'arabic-700', 'latin-400', 'latin-600', 'latin-700'];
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
  const generated = fontTags(moduleTags(file, result));
  // Generated tags are formatted like the rest of the page, so reruns change nothing.
  const withModules = await format(generated, { ...(await resolveConfig(file)), filepath: file });
  if (withModules !== source) {
    await writeFile(file, withModules);
    changed++;
  }
}
// The desktop layout (css/desktop.css, linked for wide screens) uses
// the bundled Plex faces. Preloading them avoids discovering the files only after
// two stylesheet hops; phones skip them because they render with system fonts.
function fontTags(html) {
  html = html.replace(/\n[ \t]*<!-- font-preload:start -->[\s\S]*?<!-- font-preload:end -->/, '');
  const common = /\n([ \t]*)<link rel="stylesheet" href="[^"]*css\/common\.css[^"]*" \/>/.exec(
    html,
  );
  if (!common) return html;
  const indent = common[1];
  const links = fonts.map(
    (face) =>
      `${indent}<link rel="preload" href="./vendor/plex/${face}.woff2" as="font" type="font/woff2" crossorigin media="screen and (min-width: 1200px)" />`,
  );
  const block = `\n${indent}<!-- font-preload:start -->\n${links.join('\n')}\n${indent}<!-- font-preload:end -->`;
  return html.replace(common[0], `${common[0]}${block}`);
}
function moduleTags(file, html) {
  const map = /(<script type="importmap">\s*)([\s\S]*?)(\s*<\/script>)/.exec(html);
  if (!map) return html;
  const { entries, eager, lazy } = pageModules(file);
  const imports = { ...JSON.parse(map[2]).imports };
  for (const path of [...eager, ...lazy]) imports[`./${path}`] = `./${path}?v=${version}`;
  const sorted = Object.fromEntries(Object.entries(imports).sort(([a], [b]) => a.localeCompare(b)));
  const indent = /\n([ \t]*)<script type="importmap">/.exec(html)?.[1] ?? '    ';
  const json = JSON.stringify({ imports: sorted }, null, 2).replace(/\n/g, `\n${indent}  `);
  const preload = eager
    .filter((path) => !entries.includes(path))
    .map((path) => `${indent}<link rel="modulepreload" href="./${path}?v=${version}" />`)
    .join('\n');
  const block = `\n${indent}<!-- module-preload:start -->\n${preload}\n${indent}<!-- module-preload:end -->`;
  return html
    .replace(/\n[ \t]*<!-- module-preload:start -->[\s\S]*?<!-- module-preload:end -->/, '')
    .replace(map[0], `${map[1]}${json}${map[3]}${block}`);
}
console.log(`Set asset version ${version} in ${changed} pages.`);
