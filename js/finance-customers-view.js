import { DATE_LOCALE } from './core/format.js';
import { escapeHtml as esc } from './shared.js';

const monthLabel = new Intl.DateTimeFormat(DATE_LOCALE, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function moneyCents(value) {
  const [whole, fraction = ''] = String(value ?? 0)
    .replace(/^-/, '')
    .split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return String(value).startsWith('-') ? -cents : cents;
}

export function decimalAmount(cents) {
  const positive = cents < 0n ? -cents : cents;
  return `${cents < 0n ? '-' : ''}${positive / 100n}.${String(positive % 100n).padStart(2, '0')}`;
}

// Saved prices count before approval: an approved total, else the current draft's priced lines.
export function invoiceAmount(invoice) {
  if (invoice.approved_at) return invoice.total ?? null;
  return invoice.priced_total ?? invoice.total ?? null;
}

export function summarizeCustomer(invoices) {
  let sales = 0n;
  let returns = 0n;
  let approved = 0n;
  let latest = null;
  const quantities = { m: 0, kg: 0, rolls: 0 };
  const months = new Map();
  for (const invoice of invoices) {
    const date = invoice.issue_date;
    if (!date) continue;
    if (!invoice.is_return && (!latest || date > latest.issue_date)) latest = invoice;
    const sign = invoice.is_return ? -1 : 1;
    quantities.m += sign * Number(invoice.quantity_m || 0);
    quantities.kg += sign * Number(invoice.quantity_kg || 0);
    quantities.rolls += sign * Number(invoice.rolls || 0);
    const value = invoiceAmount(invoice);
    if (value == null) continue;
    const month = date.slice(0, 7);
    const point = months.get(month) || { sales: 0n, returns: 0n };
    const amount = moneyCents(value);
    if (invoice.approved_at) approved += amount;
    if (invoice.is_return) {
      returns -= amount;
      point.returns -= amount;
    } else {
      sales += amount;
      point.sales += amount;
    }
    months.set(month, point);
  }
  const net = sales - returns;
  return { sales, returns, net, approved, drafts: net - approved, latest, months, quantities };
}

/** "1,240 م · 95 كغ · 48 توب"; units without movement are left out. */
export function quantitySummary({ m = 0, kg = 0, rolls = 0 } = {}, format) {
  const parts = [
    [m, 'م'],
    [kg, 'كغ'],
    [rolls, 'توب'],
  ]
    .filter(([value]) => Number(value))
    .map(([value, unit]) => `${format(value)} ${unit}`);
  return parts.length ? parts.join(' · ') : '—';
}

export function customerCards(records, customerLink, money, format) {
  return `<div class="finance-customer-grid">${records
    .map(
      ({ contact, summary, latest, balance }) => `<article class="finance-customer-card">
      <a class="finance-card-name" href="${customerLink(contact.id)}">${esc(contact.name)}</a>
      ${contact.brand_name ? `<div class="helper">${esc(contact.brand_name)}</div>` : ''}
      <dl>
        <div><dt>إجمالي الاستجرار</dt><dd>${esc(money(decimalAmount(summary.net)))}${approvedNote(summary, money)}</dd></div>
        ${balance == null ? '' : `<div><dt>الرصيد المستحق</dt><dd>${esc(balanceLabel(balance, money))}</dd></div>`}
        <div><dt>كمية الاستجرار</dt><dd>${esc(quantitySummary(summary.quantities, format))}</dd></div>
        <div><dt>آخر فاتورة بيع</dt><dd><bdi>${esc(latest?.issue_date || '—')}</bdi></dd></div>
      </dl>
    </article>`,
    )
    .join('')}</div>`;
}

/** Positive balances are owed by the customer ("عليه"), negative ones are credits ("له"). */
export function balanceLabel(cents, money) {
  if (cents === 0n) return money('0.00');
  const text = money(decimalAmount(cents < 0n ? -cents : cents));
  return cents > 0n ? `${text} عليه` : `${text} له`;
}

export function approvedNote(summary, money) {
  if (summary.drafts === 0n) return '';
  return `<span class="helper finance-approved-note">منها معتمد ${esc(money(decimalAmount(summary.approved)))}</span>`;
}

export function monthlySalesChart(months, money) {
  const points = [...months.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (!points.length) return '<p class="helper">لا توجد فواتير معتمدة في الفترة المختارة.</p>';
  const maximum = points.reduce((max, [, point]) => {
    const groupMax = point.sales > point.returns ? point.sales : point.returns;
    return groupMax > max ? groupMax : max;
  }, 1n);
  function bar(value, kind, label) {
    return `<div class="finance-chart-series"><span>${label}</span>
      <meter class="finance-chart-meter ${kind}" min="0" max="${maximum}" value="${value}" aria-label="${label}"></meter>
      <strong>${esc(money(decimalAmount(value)))}</strong></div>`;
  }
  return `<div class="finance-monthly-chart">${points
    .map(
      ([month, point]) =>
        `<article class="finance-month">
      <h3>${esc(monthLabel.format(new Date(`${month}-01T00:00:00Z`)))}</h3>
      ${bar(point.sales, 'sales', 'المبيعات')}
      ${bar(point.returns, 'returns', 'المرتجعات')}
      <div class="finance-month-net"><span>الصافي</span><strong>${esc(money(decimalAmount(point.sales - point.returns)))}</strong></div>
    </article>`,
    )
    .join('')}</div>`;
}
