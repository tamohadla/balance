import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sortReportInvoiceLines } from '../js/report-line-order.js';

const make = (id, itemName, colorCode, main = 'مستورد صيفي', sub = 'ريبون لين مطبوع') => ({
  id,
  items: {
    main_category: main,
    sub_category: sub,
    item_name: itemName,
    color_code: colorCode,
  },
  qty_main_out: 10,
});

test('report invoice details follow the same stock ordering for design and color', () => {
  const lines = [
    make('d05', 'ريبون لين مطبوع D#05', 'C#3'),
    make('d01', 'ريبون لين مطبوع D#01', 'C#1'),
    make('d10c3', 'ريبون لين مطبوع D#10', 'C#3'),
    make('d06c3', 'ريبون لين مطبوع D#06', 'C#3'),
    make('d06c1', 'ريبون لين مطبوع D#06', 'C#1'),
    make('d10c2', 'ريبون لين مطبوع D#10', 'C#2'),
    make('d06c2', 'ريبون لين مطبوع D#06', 'C#2'),
  ];
  const originalIds = lines.map((x) => x.id);
  const arranged = sortReportInvoiceLines(lines);
  assert.deepEqual(
    arranged.map((x) => x.id),
    ['d01', 'd05', 'd06c1', 'd06c2', 'd06c3', 'd10c2', 'd10c3'],
  );
  assert.deepEqual(
    lines.map((x) => x.id),
    originalIds,
  );
  assert.equal(
    arranged.reduce((s, l) => s + l.qty_main_out, 0),
    70,
  );
});

test('grouped invoice UI and CSV use the same line ordering helper', () => {
  const source = readFileSync(new URL('../js/reports-preview.js', import.meta.url), 'utf8');
  assert.match(source, /function groupDetail\(lines\)[\s\S]*?sortReportInvoiceLines\(lines\)/);
  assert.ok(source.includes('sortReportInvoiceLines(filteredGroupMoves.get(g.id) || [])'));
});
