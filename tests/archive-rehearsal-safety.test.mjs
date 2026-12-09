import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
const run = promisify(execFile);
const root = resolve(import.meta.dirname, '..');

for (const variant of ['direct', 'directory-symlink', 'double-dot-filename']) {
  const viaSymlink = variant === 'directory-symlink';
  test(`private replay output cannot target the checkout (${variant})`, async () => {
    const temporary = await mkdtemp(join(tmpdir(), 'archive-rehearsal-guard-'));
    const filename = `${variant === 'double-dot-filename' ? '..archive-private-' : '.archive-private-'}${randomUUID()}.json`;
    const target = join(root, filename);
    try {
      // No production fixtures, driver installation or database are needed: the
      // privacy boundary must reject this path before opening any connection.
      await writeFile(join(temporary, 'data.json'), '{}');
      await writeFile(join(temporary, 'schema.json'), '{}');
      let output = target;
      if (viaSymlink) {
        await symlink(root, join(temporary, 'checkout'));
        output = join(temporary, 'checkout', filename);
      }
      await assert.rejects(
        run(process.execPath, [
          join(root, 'tests/native/archive-rehearsal.mjs'),
          join(temporary, 'data.json'),
          join(temporary, 'schema.json'),
          output,
        ]),
        (error) => error.code === 1 && /data must stay outside the repository/.test(error.stderr),
      );
      await assert.rejects(access(target), { code: 'ENOENT' });
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  });
}
