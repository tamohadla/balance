import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pngSize = (bytes) => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];

test('the web app manifest opens the site full screen inside its own folder', async () => {
  const manifest = JSON.parse(await readFile(resolve(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './index.html');
  assert.equal(manifest.dir, 'rtl');
  for (const size of [192, 512]) {
    const icon = manifest.icons.find((entry) => entry.sizes === `${size}x${size}`);
    assert.ok(icon, `missing ${size}px icon`);
    const bytes = await readFile(resolve(root, icon.src.split('?')[0]));
    assert.deepEqual(pngSize(bytes), [size, size]);
  }
});

test('every page links the manifest and the iPhone home screen icon', async () => {
  const pages = (await readdir(root)).filter((name) => name.endsWith('.html'));
  assert.ok(pages.length > 30);
  for (const page of pages) {
    const html = await readFile(resolve(root, page), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    assert.match(head, /<link rel="manifest" href="\.\/manifest\.webmanifest" \/>/, page);
    assert.match(head, /rel="apple-touch-icon"/, page);
    assert.match(head, /name="apple-mobile-web-app-title" content="ADLATEX"/, page);
  }
});
