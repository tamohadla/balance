import test from 'node:test';
import assert from 'node:assert/strict';
import { cartFromLines, linesFromCart, sameLines, releaseOwnLines } from '../js/preorders-model.js';

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('order lines round-trip through the cart in item order', () => {
  const cart = cartFromLines([
    { item_id: b, qty_rolls: 3 },
    { item_id: a, qty_rolls: 5 },
  ]);
  assert.deepEqual(cart, { [b]: 3, [a]: 5 });
  assert.deepEqual(linesFromCart(cart), [
    { item_id: a, qty_rolls: 5 },
    { item_id: b, qty_rolls: 3 },
  ]);
});

test('line comparison ignores order but sees quantity, added and removed items', () => {
  const lines = [
    { item_id: a, qty_rolls: 5 },
    { item_id: b, qty_rolls: 3 },
  ];
  assert.equal(sameLines(lines, [...lines].reverse()), true);
  assert.equal(sameLines(lines, [{ item_id: a, qty_rolls: 5 }]), false);
  assert.equal(sameLines(lines, [lines[0], { item_id: b, qty_rolls: 4 }]), false);
  assert.equal(sameLines([], []), true);
});

test('the edited order no longer reserves its own rolls', () => {
  const items = new Map([
    [a, { pending_rolls: 7 }],
    [b, { pending_rolls: 1 }],
  ]);
  releaseOwnLines(items, [
    { item_id: a, qty_rolls: 5 },
    { item_id: b, qty_rolls: 3 },
    { item_id: 'missing', qty_rolls: 2 },
  ]);
  assert.equal(items.get(a).pending_rolls, 2);
  assert.equal(items.get(b).pending_rolls, 0);
});
