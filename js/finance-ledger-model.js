// Pure ledger figures for the journal and chart of accounts pages. Journal
// rows carry a signed amount: debit positive, credit negative. Sums are in
// cents (BigInt) so long ledgers add up exactly.

export function cents(value) {
  const [whole, fraction] = Number(value ?? 0)
    .toFixed(2)
    .replace('-', '')
    .split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction);
  return Number(value) < 0 ? -result : result;
}

export const cashEntryKinds = {
  expense: 'مصروف',
  income: 'إيراد آخر',
  transfer: 'تحويل بين الصناديق',
};

/** PV for payment vouchers (expenses), JV for other cash entries. */
export const cashEntryNumber = (entry) =>
  `${entry.kind === 'expense' ? 'PV' : 'JV'}-${String(entry.number).padStart(5, '0')}`;

/** Accounts ordered as a tree: each parent followed by its sub-accounts, by code. */
export function accountTree(accounts) {
  const children = new Map();
  for (const account of accounts) {
    const key = account.parent_id || '';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(account);
  }
  for (const list of children.values()) list.sort((a, b) => a.code.localeCompare(b.code));
  const ordered = [];
  const visit = (parent, depth) => {
    for (const account of children.get(parent) || []) {
      ordered.push({ ...account, depth });
      visit(account.id, depth + 1);
    }
  };
  visit('', 0);
  return ordered;
}

/**
 * Opening balance before `from`, period debits and credits, and the closing
 * balance per account, with every group holding the sum of its sub-accounts.
 */
export function accountBalances(accounts, lines, from, to) {
  const totals = new Map(
    accounts.map((account) => [account.id, { opening: 0n, debit: 0n, credit: 0n, closing: 0n }]),
  );
  for (const line of lines) {
    if (to && line.entry_date > to) continue;
    const row = totals.get(line.account_id);
    if (!row) continue;
    const amount = cents(line.amount);
    if (from && line.entry_date < from) row.opening += amount;
    else if (amount > 0n) row.debit += amount;
    else row.credit -= amount;
  }
  const parents = new Map(accounts.map((account) => [account.id, account.parent_id]));
  const own = [...totals].map(([id, row]) => [id, { ...row }]);
  for (const [id, row] of own) {
    for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
      const target = totals.get(parent);
      if (!target) break;
      target.opening += row.opening;
      target.debit += row.debit;
      target.credit += row.credit;
    }
  }
  for (const row of totals.values()) row.closing = row.opening + row.debit - row.credit;
  return totals;
}

/** Lines of one account (and its sub-accounts) with a running balance. */
export function accountStatement(accounts, lines, accountId, from, to) {
  const ids = new Set([accountId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const account of accounts)
      if (account.parent_id && ids.has(account.parent_id) && !ids.has(account.id)) {
        ids.add(account.id);
        grew = true;
      }
  }
  const own = lines
    .filter((line) => ids.has(line.account_id) && (!to || line.entry_date <= to))
    .sort(
      (a, b) =>
        a.entry_date.localeCompare(b.entry_date) ||
        String(a.number ?? '').localeCompare(String(b.number ?? ''), 'en', { numeric: true }),
    );
  let balance = 0n;
  const rows = [];
  for (const line of own) {
    const amount = cents(line.amount);
    balance += amount;
    if (from && line.entry_date < from) continue;
    rows.push({ ...line, cents: amount, balance });
  }
  const opening = rows.length ? rows[0].balance - rows[0].cents : balance;
  return { opening, rows, closing: balance };
}
