// Pure figures for the finance home page. Amounts are added in cents (BigInt).
// Kept free of page imports so it runs in node tests. Draft estimates can carry
// more than two decimals, so amounts are rounded to cents first.
export function moneyCents(value) {
  const [whole, fraction] = Number(value ?? 0)
    .toFixed(2)
    .replace('-', '')
    .split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction);
  return Number(value) < 0 ? -cents : cents;
}

export const AGING_BUCKETS = [
  ['current', 'حتى 30 يومًا', 30],
  ['days60', '31–60 يومًا', 60],
  ['days90', '61–90 يومًا', 90],
  ['older', 'أكثر من 90 يومًا', Infinity],
];

const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

function emptyAging() {
  return { total: 0n, credit: 0n, current: 0n, days60: 0n, days90: 0n, older: 0n };
}

/**
 * Ages each customer's balance the usual way: credits (receipts, returns)
 * settle the oldest debits first, and what stays open is aged by its date.
 * A customer in credit has nothing to age and shows the credit instead.
 */
export function agingByCustomer(ledger, today) {
  const byParty = new Map();
  for (const entry of ledger) {
    if (!byParty.has(entry.party_id)) byParty.set(entry.party_id, []);
    byParty.get(entry.party_id).push(entry);
  }
  const result = new Map();
  for (const [party, entries] of byParty) {
    const debits = [];
    let credits = 0n;
    for (const entry of entries) {
      const cents = moneyCents(entry.amount);
      if (cents > 0n) debits.push({ date: entry.entry_date, open: cents });
      else credits -= cents;
    }
    debits.sort((a, b) => a.date.localeCompare(b.date));
    for (const debit of debits) {
      const used = credits < debit.open ? credits : debit.open;
      debit.open -= used;
      credits -= used;
    }
    const aging = emptyAging();
    aging.credit = credits;
    for (const debit of debits) {
      if (!debit.open) continue;
      const age = dayNumber(today) - dayNumber(debit.date);
      const [bucket] = AGING_BUCKETS.find(([, , limit]) => age <= limit);
      aging[bucket] += debit.open;
      aging.total += debit.open;
    }
    result.set(party, aging);
  }
  return result;
}

export function agingTotals(aging) {
  const totals = emptyAging();
  for (const row of aging.values()) for (const key of Object.keys(totals)) totals[key] += row[key];
  return totals;
}

const inPeriod = (date, from, to) =>
  Boolean(date) && (!from || date >= from) && (!to || date <= to);

/** Approved sales and returns, plus the estimate from saved draft prices. */
export function salesSummary(register, from, to) {
  const summary = {
    sales: 0n,
    returns: 0n,
    estimate: 0n,
    approvedCount: 0,
    draftCount: 0,
    pricing: 0,
    approving: 0,
  };
  for (const row of register) {
    if (row.status === 'pending' || row.needs_reprice) summary.pricing += 1;
    else if (row.status === 'priced') summary.approving += 1;
    if (!inPeriod(row.issue_date, from, to)) continue;
    if (row.approved_at) {
      const amount = moneyCents(row.total ?? 0);
      if (row.is_return) summary.returns -= amount;
      else summary.sales += amount;
      summary.approvedCount += 1;
    } else if (row.priced_total != null) {
      summary.estimate += moneyCents(row.priced_total);
      summary.draftCount += 1;
    }
  }
  return summary;
}

export function receiptsSummary(receipts, from, to, today) {
  const summary = { total: 0n, today: 0n, count: 0, methods: new Map() };
  for (const receipt of receipts) {
    if (receipt.voided_at) continue;
    const amount = moneyCents(receipt.amount);
    if (receipt.receipt_date === today) summary.today += amount;
    if (!inPeriod(receipt.receipt_date, from, to)) continue;
    summary.total += amount;
    summary.count += 1;
    summary.methods.set(receipt.method, (summary.methods.get(receipt.method) || 0n) + amount);
  }
  return summary;
}

/**
 * Open cheques (in the portfolio or deposited) by due date, and bounced
 * cheques not yet handed back. Rows without a status are treated as open.
 */
export function chequeSummary(receipts, today, days = 7) {
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const summary = { upcoming: 0n, upcomingCount: 0, dueSoon: [], overdue: [], bounced: [] };
  for (const receipt of receipts) {
    if (receipt.voided_at || (receipt.method && receipt.method !== 'cheque')) continue;
    const state = receipt.status || 'portfolio';
    if (state === 'bounce') summary.bounced.push(receipt);
    if (!['portfolio', 'deposit'].includes(state) || !receipt.due_date) continue;
    if (receipt.due_date < today) summary.overdue.push(receipt);
    else {
      summary.upcoming += moneyCents(receipt.amount);
      summary.upcomingCount += 1;
      if (receipt.due_date <= soon) summary.dueSoon.push(receipt);
    }
  }
  const byDue = (a, b) => a.due_date.localeCompare(b.due_date);
  summary.dueSoon.sort(byDue);
  summary.overdue.sort(byDue);
  return summary;
}

/** Highlight the newest unlocked season for each customer. */
export function openSeasons(seasons) {
  const newest = new Map();
  for (const season of seasons) {
    if (season.sales_locked || season.closed_at) continue;
    const current = newest.get(season.party_id);
    if (!current || season.starts_on > current.starts_on) newest.set(season.party_id, season);
  }
  return seasons
    .filter((season) => !season.closed_at)
    .map((season) => ({ ...season, selling: newest.get(season.party_id) === season }))
    .sort((a, b) => {
      const difference = moneyCents(b.balance) - moneyCents(a.balance);
      return difference === 0n ? 0 : difference > 0n ? 1 : -1;
    });
}
