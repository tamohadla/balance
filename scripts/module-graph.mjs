// The ES module graph of an HTML page: every local module its module scripts load,
// statically or through import() with a literal path. Paths are repo-relative (js/...).
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const staticImport = /^\s*(?:import|export)\s(?:[^'"]*?\sfrom\s)?['"](\.{1,2}\/[^'"]+)['"]/gm;
const dynamicImport = /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;

const local = (from, spec) => {
  const file = resolve(dirname(from), spec.split(/[?#]/)[0]);
  return existsSync(file) ? file : null;
};

function walk(entries, graph) {
  const queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    if (graph.has(file)) continue;
    const source = readFileSync(file, 'utf8');
    const lazy = [...source.matchAll(dynamicImport)].map((m) => local(file, m[1]));
    graph.set(file, { lazy: lazy.filter(Boolean) });
    for (const m of source.matchAll(staticImport)) {
      const dep = local(file, m[1]);
      if (dep) queue.push(dep);
    }
  }
}

/** { entries, eager, lazy }: repo-relative module paths, sorted. */
export function pageModules(htmlFile) {
  const html = readFileSync(htmlFile, 'utf8');
  const entries = [];
  for (const m of html.matchAll(/<script\b[^>]*type="module"[^>]*\ssrc="([^"]+)"/g)) {
    const file = local(htmlFile, m[1].startsWith('.') ? m[1] : `./${m[1]}`);
    if (file) entries.push(file);
  }
  const inline = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)]
    .flatMap((m) => [...m[1].matchAll(staticImport)])
    .map((m) => local(htmlFile, m[1]))
    .filter(Boolean);
  const eager = new Map();
  walk([...entries, ...inline], eager);
  const lazyRoots = [...eager.values()].flatMap((v) => v.lazy).filter((f) => !eager.has(f));
  const lazy = new Map();
  walk(lazyRoots, lazy);
  for (const f of eager.keys()) lazy.delete(f);
  const rel = (files) => [...files].map((f) => relative(root, f)).sort();
  return { entries: rel(entries), eager: rel(eager.keys()), lazy: rel(lazy.keys()) };
}
