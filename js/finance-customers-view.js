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

export function summarizeCustomer(invoices) {
  let sales = 0n;
  let returns = 0n;
  let latest = null;
  const months = new Map();
  for (const invoice of invoices) {
    const date = invoice.issue_date;
    if (!date) continue;
    if (!invoice.is_return && (!latest || date > latest.issue_date)) latest = invoice;
    if (!invoice.approved_at || invoice.total == null) continue;
    const month = date.slice(0, 7);
    const point = months.get(month) || { sales: 0n, returns: 0n };
    const amount = moneyCents(invoice.total);
    if (invoice.is_return) {
      returns -= amount;
      point.returns -= amount;
    } else {
      sales += amount;
      point.sales += amount;
    }
    months.set(month, point);
  }
  return { sales, returns, net: sales - returns, latest, months };
}

export function customerCards(records, customerLink, money) {
  return `<div class="finance-customer-grid">${records
    .map(
      ({ contact, totals, latest }) => `<article class="finance-customer-card">
      <a class="finance-card-name" href="${customerLink(contact.id)}">${esc(contact.name)}</a>
      ${contact.brand_name ? `<div class="helper">${esc(contact.brand_name)}</div>` : ''}
      <dl>
        <div><dt>صافي الاستجرار</dt><dd>${esc(money(totals.net ?? 0))}</dd></div>
        <div><dt>المرتجعات</dt><dd>${esc(money(totals.returns ?? 0))}</dd></div>
        <div><dt>آخر فاتورة بيع</dt><dd><bdi>${esc(latest?.issue_date || '—')}</bdi></dd></div>
      </dl>
    </article>`,
    )
    .join('')}</div>`;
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
