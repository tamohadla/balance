import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterInvoices,
  invoiceFilterDefaults,
  linkedGroup,
  panelFilterCount,
} from '../js/finance-invoice-filters.js';

const rows = [
  { id: 'a', status: 'pending', quantity_review_state: 'pending', issue_date: '2026-12-04' },
  {
    id: 'b',
    status: 'priced',
    quantity_review_state: 'recheck',
    accountant_number: '9A',
    issue_date: '2026-12-03',
    net: 50,
  },
  {
    id: 'c',
    status: 'approved',
    needs_reprice: true,
    quantity_review_state: 'approved',
    accountant_number: '10A',
    issue_date: '2026-12-02',
    is_return: true,
    net: 70,
  },
  {
    id: 'd',
    status: 'approved',
    quantity_review_state: 'approved',
    accountant_number: '8A',
    issue_date: '2026-12-01',
    net: 60,
  },
];
const run = (filters = {}) =>
  filterInvoices(
    rows,
    { ...invoiceFilterDefaults, ...filters },
    { matchesSearch: () => true, amount: (row) => row.net ?? null },
  );
const ids = (filters) =>
  run(filters)
    .list.map(({ id }) => id)
    .join('');

test('invoice groups are exclusive and add up to the whole list', () => {
  assert.deepEqual(run().groups, { '': 4, pricing: 2, priced: 1, approved: 1 });
  assert.equal(ids({ status: 'pricing' }), 'ac');
  assert.equal(linkedGroup('reprice'), 'pricing');
  assert.equal(linkedGroup('toString'), undefined);
});

test('open quantities cover every state short of approved, and the count ignores itself', () => {
  assert.equal(ids({ quantity: 'open' }), 'ab');
  assert.equal(ids({ quantity: 'recheck' }), 'b');
  const priced = run({ quantity: 'open', status: 'priced' });
  assert.equal(priced.open, 1);
  assert.deepEqual(priced.groups, { '': 2, pricing: 1, priced: 1, approved: 0 });
  assert.equal(run({ quantity: 'approved' }).open, 2);
});

test('period, kind and sorting', () => {
  assert.equal(ids({ 'period-from': '2026-12-02', 'period-to': '2026-12-03' }), 'bc');
  assert.equal(ids({ kind: 'return' }), 'c');
  assert.equal(ids({ kind: 'sale' }), 'abd');
  assert.equal(ids({ sort: 'oldest' }), 'dcba');
  assert.equal(ids({ sort: 'amount' }), 'cdba');
  assert.equal(ids({ sort: 'number' }), 'cbda');
  assert.equal(rows[0].id, 'a');
  assert.equal(
    panelFilterCount({ ...invoiceFilterDefaults, quantity: 'open', archive: 'all', kind: 'sale' }),
    2,
  );
});
