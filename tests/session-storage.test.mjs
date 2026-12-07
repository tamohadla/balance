import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionStorage } from '../js/auth-storage.js';
import { checkAccess } from '../js/auth-core.js';
function memory() {
  const values = new Map();
  return {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
}
test('stale tab preferences cannot move a remembered token on refresh', () => {
  const local = memory(),
    tab = memory();
  local.setItem('key', 'legacy');
  tab.setItem('balance.auth.persistence', 'tab');
  const old = createSessionStorage(local, tab, 'key');
  assert.equal(old.storage.getItem(old.storageKey), 'legacy');
  old.storage.setItem(old.storageKey, 'rotated');
  const reopened = createSessionStorage(local, memory(), 'key');
  assert.equal(reopened.storage.getItem(reopened.storageKey), 'rotated');
  reopened.storage.removeItem(reopened.storageKey);
  assert.equal(old.storage.getItem(old.storageKey), null);
});
test('temporary sessions keep legacy keys but isolate writes, logout and auth broadcasts', () => {
  const local = memory(),
    tab = memory();
  const temp = createSessionStorage(local, tab, 'key', true);
  temp.storage.setItem(temp.storageKey, 'private');
  assert.equal(tab.getItem('key'), 'private');
  assert.equal(local.getItem('key'), null);
  local.setItem('key', 'other');
  const again = createSessionStorage(local, tab, 'key');
  assert.equal(again.storageKey, temp.storageKey);
  assert.notEqual(again.storageKey, 'key');
  assert.notEqual(again.storageKey, createSessionStorage(local, memory(), 'key', true).storageKey);
  again.storage.removeItem(again.storageKey);
  assert.equal(temp.storage.getItem(temp.storageKey), null);
  assert.equal(local.getItem('key'), 'other');
});
test('only confirmed auth failures require signing in again', async () => {
  for (const localSession of [true, false]) {
    for (const [error, reason] of [
      [{ name: 'AuthRetryableFetchError', status: 0 }, 'unavailable'],
      [{ status: 503 }, 'unavailable'],
      [{ status: 429 }, 'unavailable'],
      [{ code: 'refresh_token_not_found' }, 'expired'],
    ]) {
      const fail = async () => ({ error });
      assert.deepEqual(
        await checkAccess({ auth: { getSession: fail, getUser: fail } }, { localSession }),
        { ok: false, reason },
      );
    }
  }
});
test('fast navigation still asks the database for current membership; forged local roles do not grant access', async () => {
  let queries = 0;
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'u', user_metadata: { role: 'admin' } } } },
      }),
      getUser: () => {
        throw Error('unnecessary network request');
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            queries++;
            return { data: { role: 'viewer', is_active: true } };
          },
        }),
      }),
    }),
  };
  assert.equal((await checkAccess(client, { localSession: true })).member.role, 'viewer');
  assert.equal(queries, 1);
  client.from = () => ({
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin', is_active: false } }) }),
    }),
  });
  assert.equal((await checkAccess(client, { localSession: true })).ok, false);
});
