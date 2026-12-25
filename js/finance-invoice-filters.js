// Filters of the financial invoice list. Pure except for reading and writing the
// filter fields; every count and result covers all loaded invoices, not a page.

export const invoiceFilterDefaults = {
  search: '',
  status: '',
  quantity: '',
  'period-preset': 'all',
  'period-from': '',
  'period-to': '',
  customer: '',
  kind: '',
  archive: 'active',
  sort: 'newest',
};
const names = Object.keys(invoiceFilterDefaults);

/** The financial state of an invoice; each one has exactly one. */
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

/** Active filters inside the panel; the status buttons show their own state. */
export function panelFilterCount(filters) {
  return [
    filters['period-from'] || filters['period-to'],
    filters.customer,
    filters.kind,
    filters.status === 'priced',
    filters.quantity,
    filters.archive !== 'active',
    filters.sort !== 'newest',
  ].filter(Boolean).length;
}

export const hasInvoiceFilters = (filters) =>
  names.some((name) => name !== 'period-preset' && filters[name] !== invoiceFilterDefaults[name]);

const tests = {
  // «reviewed» follows the quantity review, whatever the financial state is.
  status: (row, value) =>
    value === 'reviewed' ? row.quantity_review_state === 'approved' : invoiceGroup(row) === value,
  // «open» is every quantity state short of an approved review. The accountant number
  // is given in that review, so these are also the invoices still without a number.
  quantity: (row, value) =>
    value === 'open'
      ? row.quantity_review_state !== 'approved'
      : row.quantity_review_state === value,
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
 * Applies the filters to rows ordered newest first. The counts ignore the
 * status filter only, so each says how many invoices choosing it would show.
 */
export function filterInvoices(rows, filters, { matchesSearch, amount }) {
  const active = Object.keys(tests).filter((name) => filters[name]);
  const searched = rows.filter(matchesSearch);
  const anyStatus = searched.filter((row) =>
    active.every((name) => name === 'status' || tests[name](row, filters[name])),
  );
  const count = (value) => anyStatus.filter((row) => tests.status(row, value)).length;
  const groups = {
    '': anyStatus.length,
    reviewed: count('reviewed'),
    pricing: count('pricing'),
    approved: count('approved'),
  };
  const list = anyStatus.filter((row) => !filters.status || tests.status(row, filters.status));
  return {
    list: orders[filters.sort]?.(list, amount) || list,
    groups,
  };
}
