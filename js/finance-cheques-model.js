/** Cheque statuses and the actions each one allows, matching record_finance_cheque_event. */
export const chequeStatuses = {
  portfolio: 'في المحفظة',
  deposit: 'مودع في البنك',
  collect: 'محصّل',
  endorse: 'مظهّر لمورد',
  bounce: 'مرتد',
  returned: 'رُدّ للعميل',
};

export const chequeActions = {
  deposit: 'إيداع',
  collect: 'تحصيل',
  endorse: 'تظهير لمورد',
  bounce: 'ارتداد',
  returned: 'ردّ للعميل',
};

const allowed = {
  portfolio: ['deposit', 'collect', 'endorse', 'bounce'],
  deposit: ['collect', 'bounce'],
  endorse: ['bounce'],
  bounce: ['returned'],
  collect: [],
  returned: [],
};

export const nextActions = (status) => allowed[status] || [];

/** Cheques still waiting on the bank or the customer. */
export const openStatuses = new Set(['portfolio', 'deposit']);

const day = (date, offset) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);

/** Where a cheque stands against its due date: overdue, soon (within days), later or none. */
export function dueState(cheque, today, days = 7) {
  if (!openStatuses.has(cheque.status || 'portfolio') || !cheque.due_date) return 'none';
  if (cheque.due_date < today) return 'overdue';
  return cheque.due_date <= day(today, days) ? 'soon' : 'later';
}

const toCents = (value) => {
  const [whole, fraction = ''] = Number(value || 0)
    .toFixed(2)
    .split('.');
  const sign = whole.startsWith('-') ? -1n : 1n;
  return sign * (BigInt(whole.replace('-', '')) * 100n + BigInt(fraction.padEnd(2, '0')));
};

/** Count and total of the live cheques in each status. */
export function chequeTotals(cheques) {
  const totals = Object.fromEntries(
    Object.keys(chequeStatuses).map((status) => [status, { count: 0, amount: 0n }]),
  );
  for (const cheque of cheques) {
    if (cheque.voided_at) continue;
    const entry = totals[cheque.status || 'portfolio'];
    if (!entry) continue;
    entry.count += 1;
    entry.amount += toCents(cheque.amount);
  }
  return totals;
}

/** Filters of the cheques page: status ('open', 'all' or one status) and due window. */
export function filterCheques(cheques, { status = 'open', due = '', today }) {
  return cheques
    .filter((cheque) => !cheque.voided_at)
    .filter((cheque) =>
      status === 'all'
        ? true
        : status === 'open'
          ? openStatuses.has(cheque.status)
          : cheque.status === status,
    )
    .filter((cheque) => {
      if (!due) return true;
      const state = dueState(cheque, today, due === 'month' ? 30 : 7);
      return due === 'overdue' ? state === 'overdue' : state === 'overdue' || state === 'soon';
    })
    .sort(
      (a, b) =>
        String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) ||
        Number(a.number) - Number(b.number),
    );
}
