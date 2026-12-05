import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogLine } from '../js/invoice-catalog.js';

test('current labels replace approved labels without changing transaction facts', () => {
  const line = { item_id: 'a', material: 'old', color_name: 'old', quantity: 12, amount: 48 };
  const item = { id: 'a', item_name: 'new', color_code: '02', color_name: '', image_path: null };
  assert.deepEqual(catalogLine(line, item), {
    ...line,
    material: 'new',
    color_code: '02',
    color_name: '',
    image_path: null,
  });
  assert.equal(catalogLine(line, { ...item, id: 'b' }), line);
  assert.equal(line.material, 'old');
});
