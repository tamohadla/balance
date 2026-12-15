import test from 'node:test';
import assert from 'node:assert/strict';
import {
  averageSalePrices,
  estimateOpenOrders,
  isOpenOrder,
  openOrdersPanel,
  pricedSaleInvoices,
} from '../js/finance-open-orders.js';

const invoices = [
  {
    id: 'inv-1',
    approved_at: '2026-11-01',
    is_return: false,
    lines: [
      { item_id: 'a', quantity: 50, rolls: 2, price: 10, amount: 500 },
      { item_id: 'b', quantity: 30, rolls: 0, price: 7, amount: 210 },
    ],
  },
  {
    id: 'inv-2',
    approved_at: '2026-11-10',
    is_return: false,
    lines: [{ item_id: 'a', quantity: 50, rolls: 2, price: 12, amount: 600 }],
  },
  // Returns and unpriced lines never shape the average; saved draft prices do.
  {
    id: 'ret',
    approved_at: '2026-11-12',
    is_return: true,
    lines: [{ item_id: 'a', quantity: 5, rolls: 1, price: 1, amount: 5 }],
  },
  {
    id: 'draft',
    approved_at: null,
    is_return: false,
    lines: [{ item_id: 'a', quantity: 50, rolls: 2, price: 11, amount: 550 }],
  },
  {
    id: 'bare',
    approved_at: '2026-11-12',
    is_return: false,
    lines: [{ item_id: 'a', quantity: 5, rolls: 1, price: null }],
  },
];

test('open orders are drafts, confirmed and pending sale, never executed', () => {
  assert.equal(isOpenOrder({ status: null }), true);
  assert.equal(isOpenOrder({ status: 'draft' }), true);
  assert.equal(isOpenOrder({ status: 'confirmed' }), true);
  assert.equal(isOpenOrder({ status: 'pending_sale' }), true);
  assert.equal(isOpenOrder({ status: 'executed' }), false);
});

test('average price is weighted by quantity from saved sale prices', () => {
  const averages = averageSalePrices(invoices);
  assert.equal(averages.items.get('a').price, 11);
  assert.equal(averages.items.get('a').perRoll, 25);
  assert.equal(averages.items.get('a').invoiceCount, 3);
  assert.equal(averages.items.get('b').price, 7);
  assert.equal(averages.items.get('b').perRoll, null);
});

test('estimates each order from rolls, roll size and average price', () => {
  const items = new Map([['a', { id: 'a', item_name: 'قطن', color_code: '101', unit_type: 'm' }]]);
  const summary = estimateOpenOrders(
    [
      {
        id: 'order-1',
        status: 'confirmed',
        customer_order_lines: [
          { item_id: 'a', qty_rolls: 3 },
          { item_id: 'b', qty_rolls: 1 },
          { item_id: 'c', qty_rolls: 2 },
        ],
      },
      { id: 'done', status: 'executed', customer_order_lines: [{ item_id: 'a', qty_rolls: 9 }] },
    ],
    averageSalePrices(invoices),
    items,
  );
  assert.deepEqual(
    summary.orders.map((order) => order.id),
    ['order-1'],
  );
  const [order] = summary.orders;
  assert.equal(order.lines[0].quantity, 75);
  assert.equal(order.lines[0].estimate, 825);
  assert.equal(order.lines[1].price, 7);
  assert.equal(order.lines[1].estimate, null);
  assert.equal(order.lines[2].price, null);
  assert.equal(order.estimate, 825);
  assert.equal(order.unpriced, 2);
  assert.equal(summary.rolls, 6);
  assert.equal(summary.estimate, 825);

  const html = openOrdersPanel(summary, {
    money: (value) => `${value.toFixed(2)} ج.م`,
    number: String,
    formatDate: String,
    orderLink: (id) => `orders.html?id=${id}`,
  });
  assert.match(html, /825\.00 ج\.م/);
  assert.match(html, /11\.00 ج\.م \/ متر/);
  assert.match(html, /orders\.html\?id=order-1/);
  assert.match(html, /لا يوجد سعر بيع سابق/);
});

test('an empty order list says so', () => {
  const html = openOrdersPanel(estimateOpenOrders([], { items: new Map(), groups: new Map() }), {});
  assert.match(html, /لا توجد طلبات قيد التنفيذ/);
});

test('an item never sold takes its sub-group average until it has its own price', () => {
  const items = new Map(
    Object.entries({
      sold: { id: 'sold', main_category: 'أقمشة', sub_category: 'قطن', unit_type: 'kg' },
      twin: { id: 'twin', main_category: 'أقمشة', sub_category: 'قطن', unit_type: 'kg' },
      fresh: { id: 'fresh', main_category: 'أقمشة', sub_category: 'قطن', unit_type: 'kg' },
      metres: { id: 'metres', main_category: 'أقمشة', sub_category: 'قطن', unit_type: 'm' },
      other: { id: 'other', main_category: 'أقمشة', sub_category: 'حرير', unit_type: 'kg' },
      loose: { id: 'loose', main_category: 'أقمشة', sub_category: null, unit_type: 'kg' },
    }),
  );
  const prices = averageSalePrices(
    [
      {
        id: 'inv',
        is_return: false,
        lines: [
          { item_id: 'sold', quantity: 40, rolls: 2, price: 10, amount: 400 },
          { item_id: 'twin', quantity: 60, rolls: 2, price: 20, amount: 1200 },
          { item_id: 'metres', quantity: 100, rolls: 1, price: 99, amount: 9900 },
        ],
      },
    ],
    items,
  );
  const [order] = estimateOpenOrders(
    [
      {
        id: 'o',
        status: 'draft',
        customer_order_lines: ['sold', 'fresh', 'other', 'loose'].map((item_id) => ({
          item_id,
          qty_rolls: 2,
        })),
      },
    ],
    prices,
    items,
  ).orders;
  const [sold, fresh, other, loose] = order.lines;
  assert.equal(sold.priceSource, 'item');
  assert.equal(sold.price, 10);
  // Kg cotton average: (400 + 1200) / 100 = 16, 25 kg per roll; metres stay out.
  assert.equal(fresh.priceSource, 'subgroup');
  assert.equal(fresh.price, 16);
  assert.equal(fresh.estimate, 2 * 25 * 16);
  assert.equal(other.price, null);
  assert.equal(loose.price, null);
  const html = openOrdersPanel(
    { orders: [order], rolls: order.rolls, estimate: order.estimate, unpriced: order.unpriced },
    { money: String, number: String, formatDate: String, orderLink: String },
  );
  assert.match(html, /وسط المجموعة الفرعية \(قطن\)/);
});

test('sale prices are read from non-return invoices', async () => {
  const { PostgrestClient } = await import('@supabase/postgrest-js');
  let requested;
  const client = new PostgrestClient('https://example.invalid/rest/v1', {
    fetch: async (url) => {
      requested = new URL(url);
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  await pricedSaleInvoices(client);
  assert.equal(requested.pathname, '/rest/v1/finance_sales_invoices');
  assert.equal(requested.searchParams.get('is_return'), 'eq.false');
  assert.equal(requested.searchParams.get('select'), 'id,is_return,lines');
});
