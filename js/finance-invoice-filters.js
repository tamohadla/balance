// Filters of the financial invoice list. Pure except for reading and writing the
// filter fields; every count and result covers all loaded invoices, not a page.

export const invoiceFilterDefaults = {
  search: '',
  status: '',
  quantity: '',
  unnumbered: '',
  'period-preset': 'all',
  'period-from': '',
  'period-to': '',
  customer: '',
  kind: '',
  archive: 'active',
  sort: 'newest',
};
const names = Object.keys(invoiceFilterDefaults);

/** One group per invoice, so the groups always add up to the whole list. */
export const invoiceGroup = (row) =>
  row.needs_reprice || row.status === 'pending' || !row.status ? 'pricing' : row.status;

/** Status links from other pages may still name the older, narrower states. */
const linkedGroups = new Map([
  ['pricing', 'pricing'],
  ['pending', 'pricing'],
  ['reprice', 'pricing'],
  ['priced', 'priced'],
  ['approved', 'approved'],
]);
export const linkedGroup = (status) => linkedGroups.get(status);

export const customerKey = (row) => row.party_id || `name:${row.party_name || ''}`;

const field = (root, name) => root.querySelector(`[name="${name}"]`);

export const readInvoiceFilters = (root) =>
  Object.fromEntries(names.map((name) => [name, field(root, name).value]));

export function writeInvoiceFilters(root, values) {
  for (const name of names) {
    const control = field(root, name);
    control.value = values[name] ?? invoiceFilterDefaults[name];
    // A saved choice that no longer exists falls back to the default.
    if (control.selectedIndex === -1) control.value = invoiceFilterDefaults[name];
  }
}

/** Active filters inside the panel; the two shortcuts show their own state. */
export function panelFilterCount(filters) {
  return [
    filters['period-from'] || filters['period-to'],
    filters.customer,
    filters.kind,
    filters.quantity && filters.quantity !== 'open',
    filters.archive !== 'active',
    filters.sort !== 'newest',
  ].filter(Boolean).length;
}

export const hasInvoiceFilters = (filters) =>
  names.some((name) => name !== 'period-preset' && filters[name] !== invoiceFilterDefaults[name]);

const tests = {
  status: (row, value) => invoiceGroup(row) === value,
  // «open» is every quantity state short of an approved review.
  quantity: (row, value) =>
    value === 'open'
      ? row.quantity_review_state !== 'approved'
      : row.quantity_review_state === value,
  unnumbered: (row) => !row.accountant_number,
  customer: (row, value) => customerKey(row) === value,
  kind: (row, value) => Boolean(row.is_return) === (value === 'return'),
  'period-from': (row, value) => row.issue_date >= value,
  'period-to': (row, value) => row.issue_date <= value,
};

const byNumber = new Intl.Collator('en', { numeric: true });
const last = (missingA, missingB) => Number(missingA) - Number(missingB);
const orders = {
  oldest: (rows) => rows.reverse(),
  amount: (rows, amount) =>
    rows.sort(
      (a, b) =>
        last(amount(a) == null, amount(b) == null) || Number(amount(b)) - Number(amount(a)) || 0,
    ),
  number: (rows) =>
    rows.sort(
      (a, b) =>
        last(!a.accountant_number, !b.accountant_number) ||
        byNumber.compare(b.accountant_number || '', a.accountant_number || ''),
    ),
};

/**
 * Applies the filters to rows ordered newest first. Each count ignores its own
 * filter only, so it says how many invoices choosing it would show.
 */
export function filterInvoices(rows, filters, { matchesSearch, amount }) {
  const active = Object.keys(tests).filter((name) => filters[name]);
  const searched = rows.filter(matchesSearch);
  const without = (skipped) =>
    searched.filter((row) =>
      active.every((name) => name === skipped || tests[name](row, filters[name])),
    );
  const groups = { '': 0, pricing: 0, priced: 0, approved: 0 };
  for (const row of without('status')) {
    groups[''] += 1;
    groups[invoiceGroup(row)] += 1;
  }
  const list = without();
  return {
    list: orders[filters.sort]?.(list, amount) || list,
    groups,
    open: without('quantity').filter((row) => tests.quantity(row, 'open')).length,
    unnumbered: without('unnumbered').filter(tests.unnumbered).length,
  };
}
