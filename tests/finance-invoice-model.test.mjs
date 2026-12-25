import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustmentTotals,
  lineCents,
  quickViewDetail,
  quickViewSummary,
} from '../js/finance-invoice-model.js';

const line = (id, unit, quantity, price, amount) => ({
  id,
  unit,
  quantity,
  rolls: 1,
  material: 'قطن',
  price,
  amount,
});

test('line amounts round like the database', () => {
  assert.equal(lineCents('10.125', 20.22), 20473n);
  assert.equal(lineCents('3', null), 0n);
});

test('adjustment totals split charges from discounts', () => {
  assert.deepEqual(
    adjustmentTotals([
      { kind: 'charge', amount: 15 },
      { kind: 'discount', amount: 5.5 },
    ]),
    { charges: 1500n, discounts: 550n },
  );
});

test('a missing price is not zero and partial totals are marked partial', () => {
  const detail = quickViewDetail({
    approved: false,
    draft: 'current',
    adjustments: [],
    lines: [line('a', 'kg', 10.5, 20, 210), line('b', 'm', 20, null, null)],
  });
  assert.equal(detail.lines[1].price, null);
  assert.equal(detail.lines[0].items.unit_type, 'kg');
  const summary = quickViewSummary({ priced_total: 210 }, detail);
  assert.equal(summary.state, 'partial');
  assert.equal(summary.missing, 1);
  assert.equal(summary.goods, 21000n);
  assert.equal(summary.net, 210);
  assert.deepEqual(
    [...summary.quantities],
    [
      ['kg', 10.5],
      ['m', 20],
    ],
  );
});

test('stale drafts and unpriced invoices show no amounts', () => {
  for (const draft of ['stale', 'none']) {
    const detail = quickViewDetail({ draft, lines: [line('a', 'kg', 1, null, null)] });
    const summary = quickViewSummary({ priced_total: 99 }, detail);
    assert.equal(summary.priceShown, false);
    assert.equal(summary.net, null);
    assert.equal(summary.state, draft === 'stale' ? 'stale' : 'unpriced');
  }
});

test('an approved invoice shows the approved total', () => {
  const detail = quickViewDetail({
    approved: true,
    discount: 2,
    adjustments: [{ kind: 'charge', amount: 15 }],
    lines: [line('a', 'kg', 10, 10, 100)],
  });
  const summary = quickViewSummary({ total: 113, priced_total: 1 }, detail);
  assert.equal(summary.state, 'approved');
  assert.equal(summary.net, 113);
  assert.equal(summary.charges, 1500n);
  assert.equal(summary.discount, 200n);
});
