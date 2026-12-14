import { formatNumber } from './core/format.js';
import { escapeHtml as esc } from './shared.js';

const summaries = [
  ['', 'كل الفواتير'],
  ['pricing', 'تحتاج تسعير'],
  ['approved', 'معتمدة ماليًا'],
];

export function matchesInvoiceStatus(invoice, status) {
  return (
    !status ||
    invoice.status === status ||
    (status === 'reprice' && invoice.needs_reprice) ||
    (status === 'pricing' && (invoice.status === 'pending' || invoice.needs_reprice))
  );
}

export function invoiceWorkspace(states) {
  return `<section id="finance-invoice-panel" class="finance-invoice-list">
    <div class="invoice-list-summary" role="group" aria-label="ملخص حالات الفواتير">
      ${summaries.map(([key, label]) => `<button type="button" data-invoice-status="${key}" aria-pressed="false"><strong>—</strong><span>${label}</span></button>`).join('')}
    </div>
    <input type="search" name="search" aria-label="بحث في الفواتير" placeholder="رقم الفاتورة أو العميل أو المرجع">
    <div class="invoice-list-filters">
      <label>الأرشيف<select id="financeArchiveScope" name="archive">
        <option value="active">النشطة</option><option value="archived">المؤرشفة</option><option value="all">الكل</option>
      </select></label>
      <label>الحالة<select name="status"><option value="">كل الفواتير</option>
        ${Object.entries(states)
          .map(([key, value]) => `<option value="${key}">${value}</option>`)
          .join('')}
      </select></label>
    </div>
    <div class="invoice-list-tools">
      <div class="finance-view-switch" role="group" aria-label="طريقة عرض الفواتير">
        <button type="button" class="secondary" data-invoice-view="cards" aria-pressed="false">بطاقات</button>
        <button type="button" class="secondary" data-invoice-view="table" aria-pressed="false">جدول</button>
      </div>
      <span id="invoice-result-count" role="status"></span>
    </div>
    <div id="finance-results"></div>
    <div class="finance-actions"><button type="button" class="secondary" id="finance-more" hidden>إظهار المزيد</button></div>
  </section>`;
}

export function updateInvoiceSummary(content, invoices, selected, count, view) {
  for (const button of content.querySelectorAll('[data-invoice-status]')) {
    const key = button.dataset.invoiceStatus;
    button.setAttribute('aria-pressed', String(key === selected));
    button.querySelector('strong').textContent = invoices
      ? formatNumber(invoices.filter((invoice) => matchesInvoiceStatus(invoice, key)).length)
      : '—';
  }
  for (const button of content.querySelectorAll('[data-invoice-view]'))
    button.setAttribute('aria-pressed', String(button.dataset.invoiceView === view));
  content.querySelector('#invoice-result-count').textContent =
    count == null ? '' : formatNumber(count) + ' فاتورة';
}

export function invoiceCards(rows, { customerName, serial, states, money, actionLabel }) {
  if (!rows.length) return '<p class="invoice-list-empty">لا توجد فواتير مطابقة.</p>';
  return (
    '<div class="invoice-list-cards">' +
    rows
      .map((invoice) => {
        const financialState = invoice.needs_reprice ? 'reprice' : invoice.status;
        const state = financialState === 'approved' ? 'معتمدة ماليًا' : states[financialState];
        const value =
          invoice.status === 'pending'
            ? 'لم يتم التسعير بعد'
            : invoice.total == null
              ? 'القيمة غير متاحة'
              : money(invoice.total);
        const valueLabel =
          invoice.status === 'priced'
            ? 'صافي المسودة'
            : invoice.needs_reprice
              ? 'الصافي المعتمد قبل إعادة التسعير'
              : 'صافي الفاتورة';
        return `<button type="button" class="invoice-list-card" data-invoice="${esc(invoice.id)}"
        data-financial-state="${esc(financialState)}" data-return="${Boolean(invoice.is_return)}"
        aria-label="${esc(actionLabel(invoice))}: ${esc(customerName(invoice))} · ${esc(invoice.accountant_number || serial(invoice.id))}">
      <span class="invoice-card-title"><strong>${esc(customerName(invoice))}</strong>
        <bdi>${esc(invoice.accountant_number || 'بانتظار الرقم')}</bdi></span>
      <span class="invoice-card-meta"><bdi>${esc(invoice.issue_date || '—')}</bdi>
        <span>${esc(state || '—')}${invoice.is_return ? ' · مرتجع' : ''}</span></span>
      <span class="invoice-card-footer"><span>${invoice.status === 'pending' ? '' : valueLabel}</span>
        <strong><bdi>${esc(value)}</bdi></strong></span>
      <small class="invoice-card-reference"><bdi>${esc(serial(invoice.id))}</bdi></small>
    </button>`;
      })
      .join('') +
    '</div>'
  );
}
