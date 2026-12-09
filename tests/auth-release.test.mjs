import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

test('every module page uses the same auth release, including explicit entry scripts', async () => {
  const root = new URL('../', import.meta.url);
  const pages = (await readdir(root)).filter((name) => name.endsWith('.html'));
  let checked = 0;
  for (const name of pages) {
    const source = await readFile(new URL(name, root), 'utf8');
    if (!source.includes('type="module"')) continue;
    const map = source.match(/<script type="importmap">([\s\S]*?)<\/script>/);
    assert.ok(map, `${name} needs the auth import map`);
    assert.ok(map.index < source.indexOf('type="module"'), `${name}: map must precede modules`);
    const { imports } = JSON.parse(map[1]);
    for (const module of [
      'auth-core',
      'auth-guard',
      'auth-storage',
      'supabaseRaw',
      'supabaseClient',
      'session-ui',
      'check-limiter',
    ])
      assert.equal(
        imports[`./js/${module}.js`],
        `./js/${module}.js?v=auth-session-archive-1`,
        name,
      );
    for (const entry of source.matchAll(/src="[^" ]*js\/(session-ui|login)\.js([^" ]*)"/g))
      assert.equal(entry[2], '?v=auth-session-archive-1', name);
    checked++;
  }
  assert.ok(checked > 30, 'cover the protected application pages');
});
