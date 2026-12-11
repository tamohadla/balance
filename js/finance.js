import {
  invoiceCards,
  invoiceWorkspace,
  matchesInvoiceStatus,
  updateInvoiceSummary,
} from './finance-invoice-list.js';
import { catalogLine } from './invoice-catalog.js';
import { invoiceQuery } from './sale-reference.js';
import {
  accountantNumberError,
  prepareAccountantNumber,
  readAccountantNumber,
} from './accountant-invoice-number.js';
import {
  customerCards,
  decimalAmount,
  moneyCents,
  monthlySalesChart,
  summarizeCustomer,
} from './finance-customers-view.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabaseClient.js';
import { waitForImages, downloadBlob } from './ui/image-export.js';
import { sortInventoryRows } from './inventory/model.js';
import { readAllRows } from './core/pagination.js';
import { escapeHtml as esc, getThumbnailImageUrl, unitLabel } from './shared.js';

import { canAccessPage, canManage, canManagePage, allowed, explicitPages } from './permissions.js';

const { member } = await requireAccess();
const writable = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html') &&
    document.body.dataset.financePage !== 'finance-customers'
  : canManage(member, 'finance_invoices');
const canApprove = writable && canManage(member, 'finance_approval');

const content = document.getElementById('finance-content');
const status = document.getElementById('finance-status');
const dialog = document.getElementById('invoice-dialog');
const customerPage = document.body.dataset.financePage === 'finance-customers';
const invoiceLayoutMedia = matchMedia('(max-width: 767px)');
const invoiceLayoutKey = 'balance:financial-invoice-list-layout';
let invoiceLayoutPreference;
let invoiceListReady = false;
if (!customerPage) {
  try {
    invoiceLayoutPreference = localStorage.getItem(invoiceLayoutKey);
  } catch {
    /* Optional. */
  }
}
const invoiceLayout = () =>
  ['cards', 'table'].includes(invoiceLayoutPreference)
    ? invoiceLayoutPreference
    : invoiceLayoutMedia.matches
      ? 'cards'
      : 'table';
const params = new URLSearchParams(location.search);
const customerId = params.get('customer');
const linkedInvoice = customerPage ? null : params.get('invoice');
const formatter = new Intl.NumberFormat('ar-EG', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const quantityFormat = new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 6 });
const money = (value) => (value == null ? '—' : `${formatter.format(value)} ج.م`);
const states = {
  reprice: 'تحتاج إعادة تسعير واعتماد',
  pricing: 'تحتاج تسعيرًا أو إعادة تسعير',
  pending: 'بانتظار التسعير',
  priced: 'مسعّرة بانتظار الاعتماد',
  approved: 'معتمدة',
};
const quantityStates = {
  pending: 'بانتظار تدقيق الكميات',
  recheck: 'بانتظار إعادة تدقيق الكميات',
  correction: 'الكميات تحتاج تصحيحًا',
  approved: 'معتمدة الكميات',
};
function quantityBadge(state) {
  const label = quantityStates[state];
  return label ? `<span class="finance-invoice-state" data-state="${state}">${label}</span>` : '';
}
const serial = (id) => (id ? `#${id.slice(0, 8).toUpperCase()}` : '—');
const customerLink = (id) => `finance-customers.html?customer=${encodeURIComponent(id)}`;
const customerName = (invoice) =>
  invoice.party_name || (invoice.cash_customer ? 'زبون نقدي' : 'زبون غير محدد');
const groupName = (invoice) => (invoice.is_return ? 'مرتجع مبيعات' : 'فاتورة بيع');
const pageSize = 30;
let invoices = [];
let contacts = [];
let customerTotals = [];
let latestSales = new Map();
let directoryView = 'cards';
let opened;
let opening = false;
let saving = false;
let visibleCount = pageSize;

function table(columns, rows, empty) {
  if (!rows.length) return `<p class="entry-panel">${esc(empty)}</p>`;
  return `<div class="finance-table" tabindex="0"><table><thead><tr>${columns
    .map((column) => `<th scope="col">${esc(column)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

function showStatus(message, error = false, target = status) {
  target.textContent = message;
  target.classList.toggle('error', error);
}

const errorMessages = {
  REVIEW_NUMBER: accountantNumberError,
  FINANCE_FORBIDDEN: 'هذا الحساب لا يملك صلاحية الحسابات.',
  REVIEW_NUMBER_LOCKED: 'رقم المحاسب مثبت في تدقيق الكميات. راجع المدير لتغييره.',
  FINANCE_SOURCE_CHANGED: 'تغيّرت مجموعة المبيعات. أعد فتح الفاتورة لمراجعة البنود.',
  FINANCE_DRAFT_CHANGED: 'عُدلت المسودة في جلسة أخرى. أعد فتحها.',
  FINANCE_ALREADY_APPROVED: 'هذه الفاتورة معتمدة بالفعل.',
  FINANCE_INVALID_VALUES: 'راجع الأسعار والخصم. يقبل السعر منزلتين عشريتين.',
  FINANCE_QUANTITIES_NOT_APPROVED:
    'اعتماد الكميات مطلوب أولًا. أعد فتح التسعير بعد اكتمال التدقيق.',
  FINANCE_INCOMPLETE: 'أدخل رقم المحاسب، وأكمل التسعير وتأكد من ربط الزبون قبل الاعتماد.',
};
const errorText = (error) =>
  ({
    23505: 'رقم فاتورة المحاسب مستخدم في فاتورة أخرى.',
    22003: 'المبلغ أكبر من القيمة المسموح بها.',
    42501: 'هذا الحساب لا يملك صلاحية الحسابات.',
    '42P01': 'جداول الحسابات غير مفعّلة بعد.',
    PGRST205: 'جداول الحسابات غير مفعّلة بعد.',
  })[error.code] ||
  errorMessages[error.message] ||
  'تعذر تنفيذ العملية. تحقق من الاتصال وأعد المحاولة.';

async function rowsFor(resource, columns, order, filter) {
  return readAllRows(() => {
    const source =
      resource === 'finance_contact_directory'
        ? supabase.rpc(resource)
        : resource === 'archive_finance_register'
          ? supabase.rpc(resource, {
              p_scope: document.getElementById('financeArchiveScope')?.value || 'active',
            })
          : supabase.from(resource);
    const query = source
      .select(columns)
      .order(order)
      .order(resource === 'finance_customer_sales' ? 'party_id' : 'id');
    return filter ? filter(query) : query;
  });
}

async function load() {
  if (customerPage && !customerId) {
    const [directory, totals, sales] = await Promise.all([
      rowsFor('finance_contact_directory', 'id,name,brand_name', 'name', (query) =>
        query.eq('kind', 'customers'),
      ),
      rowsFor('finance_customer_sales', '*', 'net'),
      rowsFor('finance_sales_register', 'id,party_id,issue_date', 'issue_date', (query) =>
        query.eq('is_return', false).not('party_id', 'is', null),
      ),
    ]);
    contacts = directory;
    customerTotals = totals;
    latestSales = new Map();
    for (const sale of sales) {
      if (!sale.issue_date) continue;
      const previous = latestSales.get(sale.party_id);
      if (!previous || sale.issue_date >= previous.issue_date) latestSales.set(sale.party_id, sale);
    }
  } else if (customerPage) {
    [contacts, invoices] = await Promise.all([
      rowsFor('finance_contact_directory', 'id,name,brand_name', 'name', (query) =>
        query.eq('kind', 'customers').eq('id', customerId),
      ),
      rowsFor('finance_sales_register', '*', 'issue_date', (query) =>
        query.eq('party_id', customerId),
      ),
    ]);
  } else {
    invoices = await rowsFor('archive_finance_register', '*', 'issue_date');
  }
  invoices.reverse();
}

function periodInvoices() {
  const from = content.querySelector('[name="period-from"]')?.value || '';
  const to = content.querySelector('[name="period-to"]')?.value || '';
  const invalid = Boolean(from && to && from > to);
  const filtered = invalid
    ? []
    : invoices.filter(({ issue_date: date }) => (!from || date >= from) && (!to || date <= to));
  return { filtered, invalid };
}

function renderPeriodTotals({ filtered, invalid }) {
  const message = content.querySelector('#finance-period-error');
  if (!message) return;
  message.hidden = !invalid;
  const summary = summarizeCustomer(filtered);
  for (const target of content.querySelectorAll('[data-period-total]')) {
    target.textContent = money(invalid ? null : decimalAmount(summary[target.dataset.periodTotal]));
  }
  content.querySelector('#finance-last-sale').textContent = summary.latest?.issue_date || '—';
  content.querySelector('#finance-last-sale-link').hidden = !summary.latest;
  content.querySelector('#finance-last-sale-link').dataset.invoice = summary.latest?.id || '';
  content.querySelector('#finance-months').innerHTML = invalid
    ? ''
    : monthlySalesChart(summary.months, money);
}

function applyPeriodPreset(preset) {
  const from = content.querySelector('[name="period-from"]');
  const to = content.querySelector('[name="period-to"]');
  if (preset === 'all') {
    from.value = '';
    to.value = '';
  } else if (preset === 'current' || preset === 'previous') {
    const [year, month] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' })
      .format(new Date())
      .split('-')
      .map(Number);
    const index = month - (preset === 'current' ? 1 : 2);
    from.value = new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
    to.value = new Date(Date.UTC(year, index + 1, 0)).toISOString().slice(0, 10);
  }
}

function invoiceActionLabel(row) {
  return row.needs_reprice && !customerPage && writable && canApprove
    ? 'إعادة التسعير'
    : row.approved_at
      ? 'عرض الفاتورة'
      : 'فتح التسعير';
}

function renderInvoiceList() {
  const search = invoiceQuery(content.querySelector('[name="search"]').value).trim().toLowerCase();
  const filter = content.querySelector('[name="status"]').value;
  const results = content.querySelector('#finance-results');
  const more = content.querySelector('#finance-more');
  if (!customerPage && !invoiceListReady) {
    updateInvoiceSummary(content, null, filter, null, invoiceLayout());
    results.replaceChildren();
    more.hidden = true;
    return;
  }
  const period = periodInvoices();
  renderPeriodTotals(period);
  const searched = period.filtered.filter((row) =>
    [row.accountant_number, serial(row.id), customerName(row), row.reference]
      .join(' ')
      .toLowerCase()
      .includes(search),
  );
  const list = searched.filter((row) => matchesInvoiceStatus(row, filter));
  if (!customerPage) {
    updateInvoiceSummary(content, searched, filter, list.length, invoiceLayout());
    if (invoiceLayout() === 'cards') {
      results.innerHTML = invoiceCards(list.slice(0, visibleCount), {
        customerName,
        serial,
        states,
        money,
        actionLabel: invoiceActionLabel,
      });
      more.hidden = list.length <= visibleCount;
      return;
    }
  }
  content.querySelector('#finance-results').innerHTML = table(
    ['مرجع الجرد', 'رقم فاتورة المحاسب', 'التاريخ', 'الزبون', 'الحالة', 'الصافي', ''],
    list.slice(0, visibleCount).map((row) => [
      `<bdi>${esc(serial(row.id))}</bdi>${row.is_return ? ' <span class="pill return-badge">مرتجع</span>' : ''}
        ${row.reference ? `<div class="helper">${esc(row.reference)}</div>` : ''}`,
      `<bdi>${esc(row.accountant_number || '—')}</bdi>`,
      esc(row.issue_date),
      row.party_id
        ? `<a href="${customerLink(row.party_id)}">${esc(customerName(row))}</a>`
        : esc(customerName(row)),
      `<div class="finance-invoice-badges"><span>${row.needs_reprice ? states.reprice : states[row.status]}</span>${quantityBadge(row.quantity_review_state)}</div>${row.source_changed && !row.needs_reprice ? '<div class="finance-warning">تغيّر المصدر</div>' : ''}`,
      esc(row.status === 'pending' ? '—' : money(row.total)),
      `<button type="button" class="secondary" data-invoice="${esc(row.id)}">${invoiceActionLabel(row)}</button>`,
    ]),
    'لا توجد فواتير مطابقة.',
  );
  content.querySelector('#finance-more').hidden = list.length <= visibleCount;
}

function renderCustomerList() {
  const search = invoiceQuery(content.querySelector('[name="search"]').value).trim().toLowerCase();
  const order = content.querySelector('[name="customer-sort"]').value;
  const totals = new Map(customerTotals.map((row) => [row.party_id, row]));
  const list = contacts
    .filter((contact) =>
      `${contact.name} ${contact.brand_name || ''}`.toLowerCase().includes(search),
    )
    .map((contact) => ({
      contact,
      totals: totals.get(contact.id) || {},
      latest: latestSales.get(contact.id),
    }));
  list.sort((a, b) => {
    const byName = () => a.contact.name.localeCompare(b.contact.name, 'ar');
    if (order === 'recent')
      return (b.latest?.issue_date || '').localeCompare(a.latest?.issue_date || '') || byName();
    if (order === 'net') {
      const difference = moneyCents(b.totals.net) - moneyCents(a.totals.net);
      return (difference === 0n ? 0 : difference > 0n ? 1 : -1) || byName();
    }
    return byName();
  });
  const visible = list.slice(0, visibleCount);
  const emptyMessage = 'لا يوجد زبائن مطابقون.';
  content.querySelector('#finance-results').innerHTML =
    directoryView === 'cards' && visible.length
      ? customerCards(visible, customerLink, money)
      : table(
          ['الزبون', 'الاستجرار المعتمد', 'المرتجعات', 'صافي الاستجرار', 'آخر فاتورة بيع'],
          visible.map(({ contact, totals, latest }) => [
            `<a href="${customerLink(contact.id)}">${esc(contact.name)}</a><div class="helper">${esc(contact.brand_name || '')}</div>`,
            ...['sales', 'returns', 'net'].map((key) => esc(money(totals[key] ?? 0))),
            `<bdi>${esc(latest?.issue_date || '—')}</bdi>`,
          ]),
          emptyMessage,
        );
  content.querySelector('#finance-more').hidden = list.length <= visibleCount;
}

function render() {
  if (!customerPage) {
    content.innerHTML = invoiceWorkspace(states);
    if (params.get('status') === 'pricing')
      content.querySelector('[name="status"]').value = 'pricing';
    refreshList();
    return;
  }
  const directory = customerPage && !customerId;
  const contact = contacts[0];
  if (customerPage && customerId && !contact) {
    content.innerHTML = '<p>الزبون غير موجود. <a href="finance-customers.html">كل الزبائن</a></p>';
    return;
  }
  if (contact && customerId) document.getElementById('page-title').textContent = contact.name;
  const profile = customerPage && customerId;
  content.innerHTML = `
    ${
      profile
        ? `<div class="finance-profile-heading">
      ${contact.brand_name ? `<span class="helper">${esc(contact.brand_name)}</span>` : ''}
      <a href="finance-customers.html" class="secondary">كل الزبائن</a>
    </div>
    <section class="entry-panel finance-profile-period">
      <div class="finance-filters">
        <label>الفترة<select name="period-preset">
          <option value="all">كل الفترات</option><option value="current">هذا الشهر</option>
          <option value="previous">الشهر الماضي</option><option value="custom">موسم / فترة مخصصة</option>
        </select></label>
        <label>من تاريخ<input type="date" name="period-from"></label>
        <label>إلى تاريخ<input type="date" name="period-to"></label>
      </div>
      <p id="finance-period-error" class="stock-message error" role="status" hidden>تاريخ البداية يجب أن يسبق أو يساوي تاريخ النهاية.</p>
    </section>
    <nav class="stock-tabs finance-profile-tabs" aria-label="ملف الزبون">
      <button type="button" class="secondary" data-profile-tab="overview" aria-controls="finance-overview" aria-pressed="true">نظرة عامة</button>
      <button type="button" class="secondary" data-profile-tab="invoices" aria-controls="finance-invoice-panel" aria-pressed="false">الفواتير</button>
    </nav>
    <div id="finance-overview">
      <div class="review-stats finance-profile-stats">
        <div><span class="helper">الاستجرار المعتمد</span><strong data-period-total="sales"></strong></div>
        <div><span class="helper">المرتجعات</span><strong data-period-total="returns"></strong></div>
        <div><span class="helper">صافي الاستجرار</span><strong data-period-total="net"></strong></div>
        <div><span class="helper">آخر فاتورة بيع</span><strong id="finance-last-sale" dir="ltr"></strong>
          <button type="button" class="secondary" id="finance-last-sale-link" hidden>عرض آخر فاتورة</button></div>
      </div>
      <section class="entry-panel">
        <h2>الاستجرار والمرتجعات شهريًا</h2>
        <div id="finance-months"></div>
      </section>
    </div>`
        : ''
    }
    <section class="entry-panel" id="finance-invoice-panel" ${profile ? 'hidden' : ''}>
      <div class="finance-filters">
        <label>بحث<input type="search" name="search" placeholder="${directory ? 'اسم الزبون أو المصنع' : 'رقم الفاتورة أو الزبون أو المرجع'}"></label>
        ${
          directory
            ? `
          <label>ترتيب الزبائن<select name="customer-sort">
            <option value="name">اسم الزبون</option>
            <option value="net">الأعلى صافي استجرار</option>
            <option value="recent">أحدث فاتورة بيع</option>
          </select></label>
          <div class="finance-view-switch" role="group" aria-label="طريقة عرض الزبائن">
            <button type="button" class="secondary" data-customer-view="cards" aria-pressed="true">بطاقات</button>
            <button type="button" class="secondary" data-customer-view="table" aria-pressed="false">جدول</button>
          </div>`
            : `<label>الحالة<select name="status"><option value="">كل الفواتير</option>
            ${Object.entries(states)
              .map(([key, value]) => `<option value="${key}">${value}</option>`)
              .join('')}
          </select></label>`
        }
      </div>
      <div id="finance-results"></div>
      <div class="finance-actions"><button type="button" class="secondary" id="finance-more">إظهار المزيد</button></div>
    </section>`;
  refreshList();
}

function refreshList() {
  if (customerPage && !customerId) renderCustomerList();
  else renderInvoiceList();
}

async function readResult(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

function decimal(value) {
  const normalized = value
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776))
    .replace('٫', '.');
  if (!normalized) return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized)) throw new Error('FINANCE_INVALID_VALUES');
  return Number(normalized);
}

function lineCents(quantity, price) {
  if (price == null) return 0n;
  const [integer, fraction = ''] = String(quantity).split('.');
  const scale = 10n ** BigInt(fraction.length);
  const units = BigInt(integer + fraction);
  const priceCents = BigInt(Math.round(price * 100));
  return (units * priceCents + scale / 2n) / scale;
}

function priceInputs() {
  return [...dialog.querySelectorAll('[data-price]')];
}

function preview() {
  if (!priceInputs().length) return;
  const total = dialog.querySelector('#invoice-total');
  const grossCard = dialog.querySelector('#invoice-gross');
  const discountCard = dialog.querySelector('#invoice-discount');
  try {
    let gross = 0n;
    for (const field of priceInputs()) {
      const price = decimal(field.value);
      const cents = lineCents(field.dataset.quantity, price);
      gross += cents;
      field.closest('tr').querySelector('[data-line-total]').textContent = money(
        price == null ? null : Number(cents) / 100,
      );
    }
    const discount = decimal(dialog.querySelector('[name="discount"]').value) ?? 0;
    grossCard.textContent = money(Number(gross) / 100);
    discountCard.textContent = money(discount);
    total.textContent = money((Number(gross) / 100 - discount) * (opened.is_return ? -1 : 1));
  } catch {
    grossCard.textContent = discountCard.textContent = total.textContent = '—';
  }
}

function renderInvoice(invoice, saved, lines) {
  const locked = Boolean(saved?.approved_at) && !invoice.repricing;
  const quantitiesApproved = invoice.quantity_review_state === 'approved';
  const prices = new Map(
    (saved && (saved.source_revision === invoice.revision || invoice.paper_date)
      ? saved.lines
      : []
    ).map((line) => [line.id, line.price]),
  );
  dialog.innerHTML = `<form id="finance-invoice-form">
    <header class="finance-invoice-heading">
      <div>
    <h2 id="invoice-title">${groupName(invoice)} <bdi>${esc(serial(invoice.id))}</bdi></h2>
    <p class="finance-invoice-meta"><strong>${esc(customerName(invoice))}</strong> <bdi>${esc(invoice.issue_date)}</bdi></p>
      </div>
      <div class="finance-invoice-badges">
        <span class="finance-invoice-state" data-state="${locked ? 'approved' : invoice.status}">${invoice.needs_reprice ? states.reprice : states[invoice.status]}</span>
        ${quantityBadge(invoice.quantity_review_state)}
      </div>
    </header>
    ${invoice.reference ? `<p class="helper">${esc(invoice.reference)}</p>` : ''}
    ${invoice.is_return && invoice.original_group_id ? `<p class="helper">مرجع البيع الأصلي ${esc(invoice.originalNumber || 'بانتظار رقم المحاسب')}</p>` : ''}
    ${invoice.needs_reprice ? `<p class="finance-warning" data-screen-only>الصافي المعتمد حاليًا ${esc(money(saved.total))}. ${invoice.repricing ? 'راجع كل الأسعار والخصم. يحلّ الصافي الجديد محل السابق عند الاعتماد.' : 'تُعرض النسخة المعتمدة السابقة لحين اعتماد التسليم الإضافي.'}</p>` : invoice.source_changed ? '<p class="finance-warning" data-screen-only>تغيّرت بيانات الجرد بعد الاعتماد. تُعرض النسخة المعتمدة.</p>' : ''}
    ${!locked && !invoice.repricing && saved && saved.source_revision !== invoice.revision ? '<p class="finance-warning" data-screen-only>تغيّرت بيانات الجرد منذ المسودة. أعد تسعير البنود.</p>' : ''}
    ${!locked && !invoice.party_id && !invoice.cash_customer ? '<p class="finance-warning" data-screen-only>اربط الزبون من تعديل المجموعة في سجل المبيعات قبل الاعتماد.</p>' : ''}
    <div class="finance-fields">
      <label>رقم فاتورة المحاسب ${
        locked
          ? `<strong><bdi>${esc(saved.accountant_number)}</bdi></strong>`
          : `<input name="number" ${invoice.paper_date ? 'readonly' : ''} type="text" dir="ltr" autocomplete="off" spellcheck="false" autocapitalize="characters"
            value="${esc(invoice.accountant_number || '')}">`
      }</label>
      <label ${locked ? 'data-screen-only' : ''}>خصم الفاتورة ${
        locked
          ? `<strong>${esc(money(saved.discount))}</strong>`
          : `<input name="discount" inputmode="decimal" dir="ltr" value="${esc(saved?.discount ?? 0)}">`
      }</label>
    </div>
    ${
      !locked && (opened.groups.length || lines.some((line) => line.suggested_price != null))
        ? `<div class="finance-fields finance-pricing-tools">
      ${
        opened.groups.length
          ? `<label>المجموعة الفرعية<select name="pricing-group">
        ${opened.groups.map((group, index) => `<option value="${index}">${esc(group.label)}</option>`).join('')}
      </select></label>
      <label>سعر المجموعة<input name="group-price" inputmode="decimal" dir="ltr"></label>
      <button type="button" class="secondary" data-apply-group>تطبيق على المجموعة</button>`
          : ''
      }
      ${lines.some((line) => line.suggested_price != null) ? '<button type="button" class="secondary" data-fill-last>تعبئة آخر الأسعار للحقول الفارغة</button>' : ''}
    </div>`
        : ''
    }
    ${table(
      ['الخامة واللون', 'الكمية', 'الأتواب', 'سعر الوحدة', 'قيمة البند'],
      lines.map((line, index) => {
        const url = line.image_path && getThumbnailImageUrl(line.image_path);
        const price = locked ? line.price : prices.get(line.id);
        return [
          `<div class="finance-line-item">${url ? `<img src="${esc(url)}" width="48" height="48" alt="" loading="lazy">` : ''}<div><strong>${esc(line.material)}</strong><span class="helper">${esc([line.color_code, line.color_name].filter(Boolean).join(' · '))}</span></div></div>`,
          `${quantityFormat.format(line.quantity)} ${esc(unitLabel(line.unit))}`,
          quantityFormat.format(line.rolls),
          locked
            ? esc(money(price))
            : `<input data-price data-id="${esc(line.id)}" data-index="${index}" data-quantity="${esc(line.quantity)}"
          aria-label="سعر البند ${index + 1}" inputmode="decimal" dir="ltr" value="${esc(price ?? '')}">
          ${line.suggested_price == null ? '' : `<button type="button" class="secondary" data-suggestion="${esc(line.suggested_price)}">آخر سعر ${esc(money(line.suggested_price))}</button>`}
          <button type="button" class="secondary" data-copy-price="${index}" title="طبّق على كل ألوان الخامة في الفاتورة">لكل الألوان</button>`,
          `<span data-line-total>${locked ? esc(money(line.amount)) : '—'}</span>`,
        ];
      }),
      'لا توجد بنود في هذه الفاتورة.',
    )}
    <div class="review-stats finance-totals">
      <div><span class="helper">إجمالي البنود</span><strong id="invoice-gross">${esc(money(locked ? lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100 : null))}</strong></div>
      <div><span class="helper">الخصم</span><strong id="invoice-discount">${esc(money(saved?.discount ?? 0))}</strong></div>
      <div><span class="helper">صافي الفاتورة</span><strong id="invoice-total">${esc(money(saved?.total))}</strong></div>
    </div>
    <div class="finance-actions finance-source-links" data-screen-only>
      ${invoice.orderId ? `<a class="secondary" data-screen-only href="orders.html?id=${encodeURIComponent(invoice.orderId)}">فتح الطلب المرتبط</a>` : ''}
      <a class="secondary" href="sales-review.html?group=${encodeURIComponent(invoice.id)}" target="_blank" rel="noopener">عرض الفاتورة في سجل المبيعات</a>
      ${invoice.is_return && invoice.original_group_id ? `<a class="secondary" href="sales-review.html?group=${encodeURIComponent(invoice.original_group_id)}" target="_blank" rel="noopener">عرض فاتورة البيع الأصلية</a>` : ''}
    </div>
    ${!locked && canApprove && !quantitiesApproved ? '<p class="finance-warning" data-screen-only>اعتماد الكميات مطلوب قبل الاعتماد المالي. يمكنك حفظ التسعير كمسودة.</p>' : ''}
    <p data-screen-only id="invoice-status" class="stock-message" role="status"></p>
    <footer class="finance-actions finance-invoice-footer" data-screen-only>
      <button type="button" class="secondary" data-close>إغلاق</button>
      ${
        locked
          ? '<button type="button" data-download-pdf>تنزيل PDF</button><button type="button" class="secondary" data-print>طباعة الفاتورة</button>'
          : writable
            ? (invoice.repricing
                ? ''
                : '<button type="submit" class="secondary" value="draft">حفظ مسودة</button>') +
              (canApprove && quantitiesApproved
                ? '<button type="submit" value="approve">اعتماد مالي</button>'
                : '')
            : ''
      }
    </footer>
  </form>`;
  prepareAccountantNumber(dialog.querySelector('[name="number"]'));
  if (!locked) preview();
  if (!writable || invoice.is_archived)
    dialog
      .querySelectorAll(
        'input, select, button[type=submit], [data-apply-group], [data-fill-last], [data-suggestion], [data-copy-price]',
      )
      .forEach((control) => (control.disabled = true));
}

async function invoiceItems(lines) {
  const itemIds = [...new Set(lines.map(({ item_id }) => item_id).filter(Boolean))];
  const categories = new Map();
  for (let start = 0; start < itemIds.length; start += 100) {
    const items = await readResult(
      supabase
        .from('items')
        .select('id,main_category,sub_category,item_name,color_code,color_name,image_path')
        .in('id', itemIds.slice(start, start + 100)),
    );
    for (const item of items) categories.set(item.id, item);
  }
  return categories;
}

function pricingGroups(lines, items) {
  const groups = new Map();
  for (const line of lines) {
    const item = items.get(line.item_id);
    if (!item?.sub_category) continue;
    const key = JSON.stringify([item.main_category, item.sub_category, line.unit]);
    if (!groups.has(key)) {
      groups.set(key, {
        label: [item.main_category, item.sub_category, unitLabel(line.unit)]
          .filter(Boolean)
          .join(' · '),
        items: new Set(),
      });
    }
    groups.get(key).items.add(line.id);
  }
  return [...groups.values()];
}

async function openInvoice(id) {
  const invoice = customerPage
    ? invoices.find((item) => item.id === id)
    : await readResult(
        supabase.from('finance_sales_register').select('*').eq('id', id).maybeSingle(),
      );
  if (!invoice) return;
  const saved = await readResult(
    supabase
      .from('finance_sales_invoices')
      .select('source_revision,version,accountant_number,approved_at,discount,total,lines')
      .eq('id', id)
      .maybeSingle(),
  );
  const repricing = Boolean(invoice.needs_reprice && !customerPage && writable && canApprove);
  const sourceLines =
    saved?.approved_at && !repricing
      ? saved.lines
      : await readResult(supabase.rpc('finance_invoice_lines', { p_group: id }));
  const items = await invoiceItems(sourceLines).catch((error) => {
    // An approved snapshot remains readable if the inventory lookup is unavailable.
    if (!saved?.approved_at || repricing) throw error;
    return new Map();
  });
  const lines = sortInventoryRows(
    [...sourceLines]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((line) => ({
        item_name: line.material,
        color_code: line.color_code,
        ...items.get(line.item_id),
        line: catalogLine(line, items.get(line.item_id)),
      })),
    'default',
  ).map(({ line }) => line);
  const source = await readResult(
    supabase
      .from('stock_entry_groups')
      .select(
        'sale_document,archive_status' +
          (canAccessPage(member, 'orders.html') ? ',customer_orders!sales_group_id(id)' : ''),
      )
      .eq('id', id)
      .maybeSingle(),
  );
  opened = {
    ...invoice,
    is_archived: source?.archive_status,
    repricing,
    issue_date: repricing ? invoice.paper_date : invoice.issue_date,
    originalNumber: source?.sale_document?.original,
    orderId: source?.customer_orders?.[0]?.id || source?.customer_orders?.id,
    accountant_number:
      saved?.accountant_number ??
      invoice.accountant_number ??
      (customerPage
        ? null
        : (await supabase.rpc('reviewed_accountant_number', { p_group: id })).data),
    lines,
    groups: saved?.approved_at && !repricing ? [] : pricingGroups(lines, items),
  };
  renderInvoice(opened, saved, lines);
  if (opened.is_archived)
    showStatus(
      'فاتورة مؤرشفة — استعدها من إدارة الأرشيف قبل تعديلها.',
      false,
      dialog.querySelector('#invoice-status'),
    );
  if (saved?.approved_at && lines.some((line) => !items.has(line.item_id))) {
    const warning = document.createElement('p');
    warning.className = 'finance-warning';
    warning.textContent = 'تعذر تحميل بيانات بعض الأصناف الحالية. أعد فتح الفاتورة قبل الطباعة.';
    dialog.querySelector('form')?.prepend(warning);
    dialog.querySelectorAll('[data-print],[data-download-pdf]').forEach((button) => {
      button.disabled = true;
    });
  }
  dialog.showModal();
}

content.addEventListener('input', ({ target }) => {
  if (target.name === 'archive') return;
  if (target.name === 'period-preset') applyPeriodPreset(target.value);
  if (target.name === 'period-from' || target.name === 'period-to') {
    content.querySelector('[name="period-preset"]').value = 'custom';
  }
  visibleCount = pageSize;
  refreshList();
});
content.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-invoice-status')) {
    content.querySelector('[name="status"]').value = button.dataset.invoiceStatus;
    visibleCount = pageSize;
    refreshList();
    return;
  }
  if (button.dataset.invoiceView) {
    invoiceLayoutPreference = button.dataset.invoiceView;
    try {
      localStorage.setItem(invoiceLayoutKey, invoiceLayoutPreference);
    } catch {
      /* Keep the preference for this visit. */
    }
    refreshList();
    return;
  }
  if (button.dataset.customerView) {
    directoryView = button.dataset.customerView;
    for (const choice of content.querySelectorAll('[data-customer-view]')) {
      choice.setAttribute('aria-pressed', String(choice === button));
    }
    renderCustomerList();
    return;
  }
  if (button.dataset.profileTab) {
    const overview = button.dataset.profileTab === 'overview';
    for (const choice of content.querySelectorAll('[data-profile-tab]')) {
      choice.setAttribute('aria-pressed', String(choice === button));
    }
    content.querySelector('#finance-overview').hidden = !overview;
    content.querySelector('#finance-invoice-panel').hidden = overview;
    return;
  }
  if (button.id === 'finance-more') {
    visibleCount += pageSize;
    refreshList();
  }
  if (!button.dataset.invoice || opening || dialog.open) return;
  opening = true;
  button.disabled = true;
  try {
    await openInvoice(button.dataset.invoice);
  } catch (error) {
    showStatus(errorText(error), true);
  } finally {
    opening = false;
    button.disabled = false;
  }
});

function addPrintDetails(copy, lines) {
  const table = copy.querySelector('table');
  if (!table) return;
  const dateHeading = document.createElement('th');
  dateHeading.scope = 'col';
  dateHeading.textContent = 'تاريخ الحركة';
  table.tHead.rows[0].children[0].after(dateHeading);

  const quantities = new Map();
  let rolls = 0;
  for (const [index, row] of [...table.tBodies[0].rows].entries()) {
    const line = lines[index];
    const date = row.insertCell(1);
    date.dir = 'ltr';
    date.textContent = line.move_date || '—';
    quantities.set(line.unit, (quantities.get(line.unit) || 0) + Number(line.quantity));
    rolls += Number(line.rolls);
  }

  const summary = document.createElement('p');
  summary.className = 'finance-print-quantities';
  const totals = [...quantities].map(
    ([unit, value]) => `${quantityFormat.format(value)} ${unitLabel(unit)}`,
  );
  summary.textContent = `إجمالي الكمية: ${totals.join(' · ')} · ${quantityFormat.format(rolls)} توب`;
  table.parentElement.after(summary);
}

async function invoiceDocument(form, invoice) {
  const copy = form.cloneNode(true);
  const title = copy.querySelector('#invoice-title');
  const number = document.createElement('bdi');
  number.textContent = invoice.accountant_number || '—';
  title.replaceChildren(`${groupName(invoice)} : `, number);
  copy.querySelector('.finance-fields')?.remove();
  copy.querySelectorAll('[data-screen-only]').forEach((node) => node.remove());
  copy.querySelectorAll('[id], [tabindex]').forEach((node) => {
    node.removeAttribute('id');
    node.removeAttribute('tabindex');
  });
  addPrintDetails(copy, invoice.lines);

  for (const img of copy.querySelectorAll('img')) img.loading = 'eager';
  const images = await waitForImages(copy, { timeoutMs: 3000 });
  for (const img of images) if (!img.naturalWidth) img.remove();

  const sheet = document.createElement('article');
  sheet.className = 'finance-document';
  sheet.append(...copy.childNodes);
  return sheet;
}

function invoiceFileName(invoice) {
  return [invoice.accountant_number, customerName(invoice), invoice.issue_date]
    .filter(Boolean)
    .map((part) => part.replace(/[<>:"/\\|?*]/g, '-').trim())
    .join(' - ');
}

async function printInvoice(button, download = false) {
  const { form } = button;
  const actions = form.querySelectorAll('[data-print], [data-download-pdf]');
  const feedback = form.querySelector('#invoice-status');
  const invoice = opened;
  for (const action of actions) action.disabled = true;
  if (download) showStatus('جارٍ تجهيز ملف PDF…', false, feedback);
  try {
    const sheet = await invoiceDocument(form, invoice);
    if (!dialog.open || !form.isConnected) return;
    const filename = invoiceFileName(invoice);
    if (download) {
      const { exportInvoicePdf } = await import('./finance-invoice-pdf.js');
      const blob = await exportInvoicePdf(sheet, filename);
      if (!dialog.open || !form.isConnected) return;
      downloadBlob(blob, `${filename}.pdf`);
      showStatus('', false, feedback);
      return;
    }
    document.querySelector('.finance-print-sheet')?.remove();
    sheet.classList.add('finance-print-sheet');
    document.body.append(sheet);
    const originalTitle = document.title;
    document.title = filename;
    const cleanup = () => {
      sheet.remove();
      document.title = originalTitle;
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    try {
      window.print();
    } catch (error) {
      window.removeEventListener('afterprint', cleanup);
      cleanup();
      throw error;
    }
  } catch {
    showStatus(
      download ? 'تعذّر تنزيل ملف PDF. حاول مرة أخرى.' : 'تعذّر فتح الطباعة. حاول مرة أخرى.',
      true,
      feedback,
    );
  } finally {
    for (const action of actions) action.disabled = false;
  }
}

dialog.addEventListener('input', preview);
dialog.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-close')) dialog.close();
  if (button.hasAttribute('data-print') && allowed(member, 'action_export')) printInvoice(button);
  if (button.hasAttribute('data-download-pdf') && allowed(member, 'action_export'))
    printInvoice(button, true);
  if (button.hasAttribute('data-suggestion')) {
    button.closest('td').querySelector('[data-price]').value = button.dataset.suggestion;
    preview();
  }
  if (button.hasAttribute('data-apply-group')) {
    const form = dialog.querySelector('form');
    const feedback = dialog.querySelector('#invoice-status');
    try {
      const price = decimal(form.elements['group-price'].value);
      if (price == null) {
        showStatus('أدخل سعر المجموعة الفرعية.', true, feedback);
        return;
      }
      const group = opened.groups[Number(form.elements['pricing-group'].value)];
      for (const field of priceInputs()) {
        if (group.items.has(field.dataset.id)) field.value = String(price);
      }
      showStatus('', false, feedback);
      preview();
    } catch (error) {
      showStatus(errorText(error), true, feedback);
    }
  }
  if (button.hasAttribute('data-fill-last')) {
    for (const field of priceInputs()) {
      const price = opened.lines[Number(field.dataset.index)].suggested_price;
      if (!field.value.trim() && price != null) field.value = String(price);
    }
    preview();
  }
  if (button.hasAttribute('data-copy-price')) {
    const index = Number(button.dataset.copyPrice);
    const fields = priceInputs();
    const source = opened.lines[index];
    for (const field of fields) {
      const line = opened.lines[Number(field.dataset.index)];
      if (line.material === source.material && line.unit === source.unit)
        field.value = fields[index].value;
    }
    preview();
  }
});

dialog.addEventListener('cancel', (event) => {
  if (saving) event.preventDefault();
});

dialog.addEventListener('submit', async (event) => {
  if (
    !writable ||
    opened?.is_archived ||
    (event.submitter?.value === 'approve' &&
      (!canApprove || opened.quantity_review_state !== 'approved'))
  ) {
    event.preventDefault();
    return;
  }
  event.preventDefault();
  if (saving) return;
  saving = true;
  const form = event.target;
  const feedback = form.querySelector('#invoice-status');
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach((button) => {
    button.disabled = true;
  });
  const approve = event.submitter?.value === 'approve';
  try {
    await readResult(
      supabase.rpc('save_finance_sales_invoice', {
        p_group: opened.id,
        p_revision: opened.revision,
        p_version: opened.version ?? 0,
        p_number: readAccountantNumber(form.elements.number),
        p_prices: Object.fromEntries(
          priceInputs().map((field) => [field.dataset.id, decimal(field.value)]),
        ),
        p_discount: decimal(form.elements.discount.value) ?? 0,
        p_approve: approve,
      }),
    );
    dialog.close();
    try {
      await load();
      refreshList();
      showStatus(approve ? 'تم اعتماد الفاتورة.' : 'تم حفظ المسودة.');
      if (approve && invoices.some(({ id, approved_at }) => id === opened.id && approved_at)) {
        await openInvoice(opened.id);
      }
    } catch {
      showStatus('تم الحفظ. أعد تحميل الصفحة لتحديث القائمة.', true);
    }
  } catch (error) {
    showStatus(errorText(error), true, feedback);
  } finally {
    saving = false;
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
});

async function loadInvoiceScope() {
  const scope = document.getElementById('financeArchiveScope');
  scope.disabled = true;
  invoiceListReady = false;
  visibleCount = pageSize;
  refreshList();
  showStatus('جارٍ التحميل…');
  try {
    await load();
    invoiceListReady = true;
    showStatus('');
  } catch (error) {
    showStatus(errorText(error), true);
  } finally {
    scope.disabled = false;
    refreshList();
  }
}

if (!customerPage) {
  render();
  document.getElementById('financeArchiveScope').addEventListener('change', loadInvoiceScope);
  invoiceLayoutMedia.addEventListener('change', refreshList);
  await loadInvoiceScope();
} else {
  try {
    await load();
    render();
    showStatus('');
  } catch (error) {
    showStatus(errorText(error), true);
  }
}

if (linkedInvoice && invoiceListReady) {
  try {
    if (invoices.some(({ id }) => id === linkedInvoice)) await openInvoice(linkedInvoice);
    else showStatus('الفاتورة المطلوبة غير متاحة في السجل المالي.', true);
  } catch (error) {
    showStatus(errorText(error), true);
  }
}
