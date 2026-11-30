import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  REPORT_PARTY_UNASSIGNED,
  reportPartyName,
  reportPartyValue,
  reportPartyNames,
  isReportDetailOpen,
} from '../js/report-controls.js';

test('party filter deduplicates names and includes invoices without a party', () => {
  const groups = [
    { party_name: '  شركة الريان  ' },
    { party_name: 'زبون نقدي' },
    { party_name: 'شركة  الريان' },
    { party_name: '' },
    { party_name: null },
  ];
  assert.deepEqual(reportPartyNames(groups), ['زبون نقدي', 'شركة الريان']);
  assert.equal(reportPartyName(groups[2]), 'شركة الريان');
  assert.equal(reportPartyValue(groups[1]), 'name:زبون نقدي');
  assert.equal(reportPartyValue(groups[3]), REPORT_PARTY_UNASSIGNED);
  assert.equal(reportPartyValue(groups[4]), REPORT_PARTY_UNASSIGNED);
  assert.notEqual(reportPartyValue(groups[0]), reportPartyValue(groups[1]));
});

test('bulk expand and collapse preserve manual per-invoice detail toggles', () => {
  const overrides = new Set();
  assert.equal(isReportDetailOpen('g1', false, overrides), false);
  overrides.add('g1');
  assert.equal(isReportDetailOpen('g1', false, overrides), true);
  overrides.clear();
  assert.equal(isReportDetailOpen('g1', true, overrides), true);
  assert.equal(isReportDetailOpen('g2', true, overrides), true);
  overrides.add('g1');
  assert.equal(isReportDetailOpen('g1', true, overrides), false);
  assert.equal(isReportDetailOpen('g2', true, overrides), true);
  overrides.clear();
  assert.equal(isReportDetailOpen('g1', false, overrides), false);
});

test('all report links include the new controls without removing progressive viewing', () => {
  for (const type of ['sales', 'purchases']) {
    for (const suffix of ['report', 'report-preview', 'report-test']) {
      const name = `${type}-${suffix}.html`;
      const html = readFileSync(new URL('../' + name, import.meta.url), 'utf8');
      assert.ok(html.includes('id="partyFilter"'), name);
      assert.ok(html.includes('id="toggleAllDetails"'), name);
      assert.ok(html.includes('id="showAll"'), name);
      assert.ok(html.includes('id="showMore"'), name);
    }
  }
});
