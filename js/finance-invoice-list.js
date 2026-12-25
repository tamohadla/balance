import { formatNumber } from './core/format.js';
import { escapeHtml as esc } from './shared.js';
import { hasInvoiceFilters, panelFilterCount } from './finance-invoice-filters.js';

const summaries = [
  ['', 'كل الفواتير'],
  ['pricing', 'تحتاج تسعير'],
  ['priced', 'بانتظار الاعتماد'],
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

const options = (list) =>
  list.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');

export function invoiceWorkspace(quantityStates) {
  return `<section id="finance-invoice-panel" class="finance-invoice-list">
    <div class="invoice-list-summary" role="group" aria-label="ملخص حالات الفواتير">
      ${summaries.map(([key, label]) => `<button type="button" data-invoice-status="${key}" aria-pressed="false"><strong>—</strong><span>${label}</span></button>`).join('')}
    </div>
    <input type="hidden" name="status"><input type="hidden" name="unnumbered">
    <input type="search" name="search" aria-label="بحث في الفواتير" placeholder="رقم الفاتورة أو العميل أو المرجع">
    <div class="invoice-list-shortcuts" role="group" aria-label="فلاتر الفواتير">
      <button type="button" class="secondary" data-filter-shortcut="quantity" data-value="open" aria-pressed="false">كميات غير معتمدة <strong>—</strong></button>
      <button type="button" class="secondary" data-filter-shortcut="unnumbered" data-value="yes" aria-pressed="false">بلا رقم <strong>—</strong></button>
      <button type="button" class="secondary" data-filter-panel aria-expanded="false" aria-controls="invoice-list-filters">فلاتر<strong hidden></strong></button>
      <button type="button" class="secondary" data-filter-clear aria-label="مسح الفلاتر" hidden>مسح</button>
    </div>
    <div class="invoice-list-filters" id="invoice-list-filters" hidden>
      <label>الفترة<select name="period-preset">${options([
        ['all', 'كل الفترات'],
        ['current', 'هذا الشهر'],
        ['previous', 'الشهر الماضي'],
        ['custom', 'فترة مخصصة'],
      ])}</select></label>
      <label>الزبون<select name="customer"><option value="">كل الزبائن</option></select></label>
      <label>من تاريخ<input type="date" name="period-from"></label>
      <label>إلى تاريخ<input type="date" name="period-to"></label>
      <label>النوع<select name="kind">${options([
        ['', 'بيع ومرتجع'],
        ['sale', 'فواتير البيع'],
        ['return', 'المرتجعات'],
      ])}</select></label>
      <label>تدقيق الكميات<select name="quantity">${options([
        ['', 'الكل'],
        ['open', 'كل غير المعتمدة'],
        ...Object.entries(quantityStates),
      ])}</select></label>
      <label>الأرشيف<select id="financeArchiveScope" name="archive">${options([
        ['active', 'النشطة'],
        ['archived', 'المؤرشفة'],
        ['all', 'الكل'],
      ])}</select></label>
      <label>الترتيب<select name="sort">${options([
        ['newest', 'الأحدث أولًا'],
        ['oldest', 'الأقدم أولًا'],
        ['number', 'رقم الفاتورة'],
        ['amount', 'الأعلى قيمة'],
      ])}</select></label>
      <p id="invoice-period-error" class="stock-message error" role="status" hidden>تاريخ البداية يجب أن يسبق أو يساوي تاريخ النهاية.</p>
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

/** `result` is null while the list is loading or could not be loaded. */
export function updateInvoiceSummary(content, result, filters, view) {
  const count = (value) => (value == null ? '—' : formatNumber(value));
  for (const button of content.querySelectorAll('[data-invoice-status]')) {
    const key = button.dataset.invoiceStatus;
    button.setAttribute('aria-pressed', String(key === filters.status));
    button.querySelector('strong').textContent = count(result?.groups[key]);
  }
  for (const button of content.querySelectorAll('[data-filter-shortcut]')) {
    const { filterShortcut, value } = button.dataset;
    button.setAttribute('aria-pressed', String(filters[filterShortcut] === value));
    button.querySelector('strong').textContent = count(
      result?.[filterShortcut === 'quantity' ? 'open' : 'unnumbered'],
    );
  }
  const inPanel = panelFilterCount(filters);
  const badge = content.querySelector('[data-filter-panel] strong');
  badge.hidden = !inPanel;
  badge.textContent = inPanel ? ` ${formatNumber(inPanel)}` : '';
  content.querySelector('[data-filter-clear]').hidden = !hasInvoiceFilters(filters);
  for (const button of content.querySelectorAll('[data-invoice-view]'))
    button.setAttribute('aria-pressed', String(button.dataset.invoiceView === view));
  content.querySelector('#invoice-result-count').textContent = result
    ? formatNumber(result.list.length) + ' فاتورة'
    : '';
}

export const shareButton = (invoice, label) =>
  `<button type="button" class="secondary invoice-share" data-share-invoice="${esc(invoice.id)}" title="مشاركة ملف PDF على واتساب" aria-label="مشاركة على واتساب: ${esc(label)}">واتساب</button>`;

// Each card opens its quick view in place (the chevron, like the report cards);
// the separate button opens the pricing and approval dialog.
export function invoiceCards(
  rows,
  {
    customerName,
    serial,
    states,
    money,
    actionLabel,
    amount,
    openId,
    detail,
    canShare,
    quantityNote,
  },
) {
  if (!rows.length) return '<p class="invoice-list-empty">لا توجد فواتير مطابقة.</p>';
  return (
    '<div class="report-result-cards invoice-list-cards">' +
    rows
      .map((invoice) => {
        const financialState = invoice.needs_reprice ? 'reprice' : invoice.status;
        const state = financialState === 'approved' ? 'معتمدة ماليًا' : states[financialState];
        const net = amount(invoice);
        const value = net == null ? 'لم يتم التسعير بعد' : money(net);
        const valueLabel = invoice.needs_reprice
          ? 'الصافي المعتمد قبل إعادة التسعير'
          : invoice.approved_at
            ? 'صافي الفاتورة'
            : 'صافي المسودة';
        const open = invoice.id === openId;
        const detailId = `invoice-quick-${invoice.id}`;
        const label = `${customerName(invoice)} · ${invoice.accountant_number || serial(invoice.id)}`;
        return `<article class="report-result-card invoice-list-card" data-card-invoice="${esc(invoice.id)}"
        data-financial-state="${esc(financialState)}" data-return="${Boolean(invoice.is_return)}">
      <div class="report-card-header">
        <button type="button" class="report-card-toggle" data-toggle-invoice="${esc(invoice.id)}"
          aria-expanded="${open}" aria-controls="${esc(detailId)}" aria-label="تفاصيل الفاتورة: ${esc(label)}"></button>
        <span class="invoice-card-title"><strong>${esc(customerName(invoice))}</strong>
          <bdi>${esc(invoice.accountant_number || 'بانتظار الرقم')}</bdi></span>
        <span class="invoice-card-meta"><bdi>${esc(invoice.issue_date || '—')}</bdi>
          <span>${esc(state || '—')}${invoice.is_return ? ' · مرتجع' : ''}</span></span>
        <span class="invoice-card-footer"><span>${net == null ? '' : valueLabel}</span>
          <strong><bdi>${esc(value)}</bdi></strong></span>
        <span class="invoice-card-actions"><small class="invoice-card-reference"><bdi>${esc(serial(invoice.id))}</bdi>${quantityNote(invoice) ? `<span class="finance-warning">${esc(quantityNote(invoice))}</span>` : ''}</small>
          <span class="invoice-row-actions">${canShare ? shareButton(invoice, label) : ''}<button type="button" class="secondary" data-invoice="${esc(invoice.id)}"
            aria-label="${esc(actionLabel(invoice))}: ${esc(label)}">${esc(actionLabel(invoice))}</button></span></span>
      </div>
      <div class="report-card-details" id="${esc(detailId)}"${open ? '' : ' hidden'}>${open ? detail(invoice) : ''}</div>
    </article>`;
      })
      .join('') +
    '</div>'
  );
}
