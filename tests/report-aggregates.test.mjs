import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aggregateReportLines } from '../js/report-aggregates.js';

const records = [
  {
    id: '1',
    party: 'A',
    sub: 'rib',
    main: 'summer',
    invoice: 'inv1',
    unit: 'kg',
    qty: 100,
    rolls: 6,
  },
  {
    id: '2',
    party: 'A',
    sub: 'rib',
    main: 'summer',
    invoice: 'inv1',
    unit: 'kg',
    qty: 20,
    rolls: 1,
  },
  {
    id: '3',
    party: 'A',
    sub: 'rib',
    main: 'summer',
    invoice: 'ret1',
    unit: 'kg',
    qty: -30,
    rolls: -2,
    returned: true,
  },
  {
    id: '4',
    party: 'B',
    sub: 'rib',
    main: 'winter',
    invoice: 'inv2',
    unit: 'm',
    qty: 200,
    rolls: 4,
  },
];
const describe = (line, key, name = key) => ({
  key,
  name,
  quantity: line.qty,
  rolls: line.rolls,
  unit: line.unit,
  groupId: line.invoice,
  itemId: line.id,
  isReturn: Boolean(line.returned),
  date: '2026-11-29',
});

test('customer summaries calculate signed net, positive return volume, and unique invoices', () => {
  const rows = aggregateReportLines(records, (m) => describe(m, m.party));
  assert.equal(rows.length, 2);
  const a = rows.find((r) => r.key === 'A');
  assert.equal(a.invoiceCount, 2);
  assert.equal(a.itemCount, 3);
  assert.equal(a.normal.get('kg'), 120);
  assert.equal(a.returns.get('kg'), 30);
  assert.equal(a.net.get('kg'), 90);
  assert.equal(a.rolls, 5);
  assert.equal(a.lines.length, 3);
  const b = rows.find((r) => r.key === 'B');
  assert.equal(b.net.get('m'), 200);
  assert.equal(b.normal.has('kg'), false);
});

test('subcategory summaries distinguish identical subcategories under different main groups', () => {
  const rows = aggregateReportLines(records, (m) =>
    describe(m, JSON.stringify([m.main, m.sub]), m.sub),
  );
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].key, rows[1].key);
  assert.equal(rows.find((r) => r.key.includes('summer')).net.get('kg'), 90);
  assert.equal(rows.find((r) => r.key.includes('winter')).net.get('m'), 200);
});

test('all report entry points expose the four grouping modes', () => {
  for (const type of ['sales', 'purchases']) {
    for (const suffix of ['report', 'report-preview', 'report-test']) {
      const path = `${type}-${suffix}.html`;
      const html = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
      const controls =
        suffix === 'report'
          ? html.match(/<select\b[^>]*\bid="reportMode"[^>]*>([\s\S]*?)<\/select>/)?.[1]
          : html;
      assert.ok(controls, path);
      const attribute = suffix === 'report' ? 'value' : 'data-mode';
      for (const mode of ['groups', 'items', 'parties', 'subcategories'])
        assert.ok(controls.includes(attribute + '="' + mode + '"'), path + ': ' + mode);
    }
  }
});

test('sales and purchases reports include the 90-day period with matching date logic', () => {
  const js = readFileSync(new URL('../js/reports-preview.js', import.meta.url), 'utf8');
  assert.ok(js.includes("['7', '10', '30', '90'].includes(value)"));
  for (const type of ['sales', 'purchases']) {
    for (const suffix of ['report', 'report-preview', 'report-test']) {
      const html = readFileSync(new URL(`../${type}-${suffix}.html`, import.meta.url), 'utf8');
      assert.match(html, /data-period="90"/);
      if (suffix === 'report') {
        assert.deepEqual(
          [...html.matchAll(/data-period="([^"]+)"/g)].map((match) => match[1]),
          ['today', '7', '30', '90'],
        );
        assert.match(html, /id="customDates"[^>]* hidden/);
      }
    }
  }
});
