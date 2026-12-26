import { cairoDay, formatDate, formatMoney, formatNumber } from './core/format.js';
import {
  invoiceCards,
  invoiceWorkspace,
  matchesInvoiceStatus,
  shareButton,
  updateInvoiceSummary,
} from './finance-invoice-list.js';
import { catalogLine } from './invoice-catalog.js';
import { adjustmentTotals, cents, lineCents, quickViewDetail } from './finance-invoice-model.js';
import { renderQuickView } from './finance-invoice-quick-view.js';
import {
  customerKey,
  filterInvoices,
  linkedGroup,
  readInvoiceFilters,
  writeInvoiceFilters,
} from './finance-invoice-filters.js';
import { normalizeSearch } from './orders-model.js';
import { invoiceQuery } from './sale-reference.js';
import {
  accountantNumberError,
  prepareAccountantNumber,
  readAccountantNumber,
} from './accountant-invoice-number.js';
import {
  approvedNote,
  customerCards,
  decimalAmount,
  invoiceAmount,
  moneyCents,
  monthlySalesChart,
  quantitySummary,
  summarizeCustomer,
} from './finance-customers-view.js';
import {
  allocationForm,
  balanceLabel,
  buildStatement,
  closeSeasonForm,
  deleteSeasonForm,
  renameSeasonForm,
  salesLockForm,
  seasonOpeningForm,
  scopedLedger,
  suggestAllocations,
  receiptSeasonOptions,
  generalBalance,
  openingForm,
  receiptForm,
  receiptsTable,
  seasonForm,
  seasonOptions,
  seasonsPanel,
  statementTable,
  voidForm,
} from './finance-account.js';
import { salesBreakdown } from './finance-ledger-model.js';
import {
  OPEN_ORDER_STATES,
  pricedSaleInvoices,
  averageSalePrices,
  estimateOpenOrders,
  openOrdersPanel,
} from './finance-open-orders.js';
import { quantitiesPdf, shareFile, shareFileName } from './finance-invoice-share.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { waitForImages, downloadBlob } from './ui/image-export.js';
import { sortInventoryRows } from './inventory/model.js';
import { readAllRows } from './core/pagination.js';
import { escapeHtml as esc, getThumbnailImageUrl, unitLabel } from './shared.js';

import { canAccessPage, canManage, canManagePage, allowed, explicitPages } from './permissions.js';
import { loadGroupOrder } from './group-order.js';
// Group lists follow the order set on the item groups page.
await loadGroupOrder();

const { member } = await requireAccess();
const isAdmin = member.role === 'admin';
const writable = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html') &&
    document.body.dataset.financePage !== 'finance-customers'
  : canManage(member, 'finance_invoices');
const canApprove = writable && canManage(member, 'finance_approval');
// Receipts and opening balances are recorded by whoever manages financial invoices.
const canRecord = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html')
  : canManage(member, 'finance_invoices');

const canExport = allowed(member, 'action_export');

const content = document.getElementById('finance-content');
const status = document.getElementById('finance-status');
const dialog = document.getElementById('invoice-dialog');
const accountDialog = document.getElementById('account-dialog');
const customerPage = document.body.dataset.financePage === 'finance-customers';
const invoiceLayoutMedia = matchMedia('(max-width: 767px)');
const invoiceLayoutKey = 'balance:financial-invoice-list-layout';
const invoiceFiltersKey = 'balance:financial-invoice-filters';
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
const quantity = (value) => formatNumber(value, 6);
const money = formatMoney;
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
  invoice.party_name || (invoice.cash_customer ? 'عميل نقدي' : 'عميل غير محدد');
const groupName = (invoice) => (invoice.is_return ? 'مرتجع مبيعات' : 'فاتورة بيع');
const pageSize = 30;
let invoices = [];
let contacts = [];
let customerSummaries = new Map();
let balances = new Map();
let ledger = [];
let receipts = [];
let seasons = [];
let invoiceSeasons = new Map();
let allocations = new Map();
// null when this account cannot read orders; { error } when loading failed.
let openOrders = null;
let seasonsReady = false;
// Approved invoice postings and the chart, for goods versus charges and discounts.
let salesLines = [];
let chart = [];
let directoryView = 'cards';
let opened;
let adjustmentTypes = [];
let adjustmentTypesLoaded = false;
let opening = false;
let saving = false;
let visibleCount = pageSize;
// Quick view: one invoice open at a time, its lines read in batches with the
// visible page of the list (id → detail | {error}), never when it is opened.
let openInvoiceId = null;
const quickViews = new Map();
const quickViewLoading = new Set();
let quickViewTimer;
const quickViewBatch = 100;
let unapprovalEnabled = null;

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
  FINANCE_INVALID_VALUES:
    'راجع الأسعار والإضافات والخصومات. يقبل المبلغ منزلتين عشريتين، ولا يكون الصافي سالبًا.',
  ADJUSTMENT_INCOMPLETE: 'اختر نوع ومبلغ كل بند إضافة أو خصم، أو احذف البند الفارغ.',
  FINANCE_QUANTITIES_NOT_APPROVED:
    'اعتماد الكميات مطلوب أولًا. أعد فتح التسعير بعد اكتمال التدقيق.',
  FINANCE_INCOMPLETE: 'أدخل رقم المحاسب، وأكمل التسعير وتأكد من ربط العميل قبل الاعتماد.',
  RECEIPT_INVALID:
    'راجع بيانات السند: المبلغ أكبر من صفر بمنزلتين عشريتين، والتاريخ ليس في المستقبل، وتاريخ الاستحقاق للشيكات فقط.',
  RECEIPT_REASON: 'اكتب سبب الإلغاء.',
  RECEIPT_ALREADY_VOIDED: 'هذا السند ملغى بالفعل. أعد تحميل الصفحة.',
  CHEQUE_HAS_EVENTS:
    'لهذا الشيك حركات (إيداع أو تحصيل أو تظهير). تراجع عنها من صفحة الشيكات أولًا.',
  OPENING_INVALID: 'راجع المبلغ والتاريخ. يقبل المبلغ منزلتين عشريتين.',
  SEASON_ADMIN_ONLY: 'هذا الإجراء متاح للمدير فقط.',
  SEASON_NAME_TAKEN: 'يوجد موسم بهذا الاسم لدى العميل. اختر اسمًا آخر.',
  SEASON_NAME_INVALID: 'أدخل اسمًا من ١ إلى ٦٠ حرفًا.',
  SEASON_NAME_STALE: 'تغير اسم الموسم أو أُقفل. حدّث الصفحة وحاول مجددًا.',
  SEASON_NOT_FOUND: 'لم يعد الموسم موجودًا لهذا العميل. حدّث الصفحة.',
  SEASON_DELETE_CLOSED: 'لا يمكن حذف موسم مقفل.',
  SEASON_DELETE_INVOICES: 'لا يمكن حذف الموسم لوجود فواتير أو مرتجعات أو مسودات مرتبطة به.',
  SEASON_DELETE_RECEIPTS: 'لا يمكن حذف الموسم لوجود دفعات موزعة عليه.',
  SEASON_DELETE_CARRY: 'لا يمكن حذف الموسم لوجود ترحيل رصيد مرتبط به.',
  SEASON_LOCKED: 'مبيعات الموسم مقفلة.',
  SEASON_CHANGED: 'تغيّر الرصيد. حدّث حساب العميل وراجع المبلغ قبل الإقفال.',
  SEASON_ALLOWANCE_INVALID: 'السماح لا يتجاوز المبلغ المستحق لنا.',
  SEASON_TRANSFER_INVALID: 'راجع المبلغ المتاح من الافتتاحي العام واتجاهه وتاريخه.',
  SEASON_DELETE_OPENING: 'يوجد رصيد افتتاحي لهذا الموسم. عدّله إلى صفر أولًا ثم احذف الموسم.',
  SEASON_TARGET: 'اختر موسمًا مفتوحًا لنقل الرصيد المتبقي إليه.',
  SEASON_INVALID: 'اكتب اسم الموسم وتاريخ بدايته.',
  SEASON_CASH_CUSTOMER: 'حساب العميل النقدي كشف واحد مستمر بلا مواسم. سجّل المقبوض بسند قبض.',
  SEASON_START: 'يجب أن يبدأ الموسم الجديد بعد بداية آخر موسم لهذا العميل.',
  SEASON_CLOSED: 'هذا الموسم مقفل، فلا تُنقل فواتيره ولا تُعدّل دفعاته.',
  SEASON_HAS_DRAFTS:
    'في الموسم فواتير غير معتمدة. اعتمدها أو انقلها لموسم آخر قبل الإقفال النهائي.',
  ALLOCATION_INVALID: 'راجع مبالغ التوزيع. يقبل المبلغ منزلتين عشريتين.',
  ALLOCATION_EXCEEDS: 'مجموع التوزيع أكبر من مبلغ السند.',
  FINANCE_UNAPPROVE_FORBIDDEN: 'فك الاعتماد المالي متاح للمدير فقط.',
  FINANCE_UNAPPROVE_DISABLED: 'فك الاعتماد المالي موقوف حاليًا.',
  FINANCE_UNAPPROVE_REASON: 'اكتب سبب فك الاعتماد (3 أحرف على الأقل).',
  FINANCE_NOT_APPROVED: 'الفاتورة لم تعد معتمدة. أعد فتحها لمراجعة حالتها الحالية.',
  FINANCE_UNAPPROVE_SOURCE_CHANGED:
    'تغيّرت مجموعة المبيعات بعد الاعتماد، فلا يمكن فك اعتمادها الآن. راجع المدير لتحديد طريقة التصحيح.',
  FINANCE_UNAPPROVE_REPRICE:
    'للفاتورة تسليم إضافي بانتظار إعادة التسعير. استخدم «إعادة التسعير» بدل فك الاعتماد.',
  FINANCE_UNAPPROVE_SEASON_CLOSED:
    'موسم هذه الفاتورة مقفل ومسوّى، فلا يمكن فك اعتمادها دون تغيير أرقام الموسم المقفل.',
  ARCHIVED_DOCUMENT_RESTORE_FIRST: 'الفاتورة مؤرشفة. استعدها من إدارة الأرشيف أولًا.',
  RECEIPT_SAVED_UNALLOCATED:
    'حُفظ السند لكن تعذّر حسابه على الموسم، فبقي في الرصيد العام. وزّعه من تبويب سندات القبض.',
};
const errorText = (error) =>
  ({
    23505: 'هذه القيمة مستخدمة من قبل. راجع رقم فاتورة المحاسب أو اسم النوع أو اسم الموسم.',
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

// The account tables arrive with their own migration; until then the page
// keeps working and only the account panels stay empty.
const missingTable = (error) => ['42P01', 'PGRST205'].includes(error?.code);

async function loadBalances() {
  try {
    return await readAllRows(() =>
      supabase.from('finance_customer_balances').select('party_id,balance').order('party_id'),
    );
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

async function loadSeasons() {
  try {
    const [summary, map, lines] = await Promise.all([
      readAllRows(() =>
        supabase
          .from('finance_season_summary')
          .select('*')
          .eq('party_id', customerId)
          .order('starts_on')
          .order('id'),
      ),
      readAllRows(() =>
        supabase
          .from('finance_invoice_season_map')
          .select('invoice_id,season_id,manual')
          .eq('party_id', customerId)
          .order('invoice_id'),
      ),
      readAllRows(() =>
        supabase
          .from('finance_receipt_allocations')
          .select('id,receipt_id,season_id,amount,finance_receipts!inner(party_id)')
          .eq('finance_receipts.party_id', customerId)
          .order('id'),
      ),
    ]);
    seasons = summary;
    invoiceSeasons = new Map(map.map((row) => [row.invoice_id, row]));
    allocations = new Map();
    for (const line of lines) {
      if (!allocations.has(line.receipt_id)) allocations.set(line.receipt_id, []);
      allocations.get(line.receipt_id).push(line);
    }
    seasonsReady = true;
  } catch (error) {
    if (!missingTable(error)) throw error;
    seasonsReady = false;
  }
}

async function loadBreakdown() {
  try {
    [salesLines, chart] = await Promise.all([
      readAllRows(() =>
        supabase
          .from('finance_journal')
          .select('entry_date,source,source_id,account_id,amount')
          .eq('party_id', customerId)
          .in('source', ['invoice', 'return'])
          .order('entry_date')
          .order('source_id')
          .order('account_id'),
      ),
      readAllRows(() =>
        supabase.from('finance_accounts').select('id,name,parent_id,system_key').order('code'),
      ),
    ]);
  } catch (error) {
    if (!missingTable(error)) throw error;
    salesLines = [];
    chart = [];
  }
}

async function loadAccount() {
  try {
    await loadSeasons();
    return await Promise.all([
      readAllRows(() =>
        supabase
          .from('finance_customer_ledger')
          .select(
            'entry_date,kind,source_id,number,description,amount,method,voided_at,recorded_at',
          )
          .eq('party_id', customerId)
          .order('entry_date')
          .order('source_id'),
      ),
      readAllRows(() =>
        supabase
          .from('finance_receipts')
          .select('*')
          .eq('party_id', customerId)
          .order('number', { ascending: false }),
      ).then((rows) => rows.filter((receipt) => !receipt.is_opening)),
    ]);
  } catch (error) {
    if (missingTable(error)) return [[], []];
    throw error;
  }
}

async function itemsFor(ids) {
  const found = new Map();
  for (let start = 0; start < ids.length; start += 150) {
    const rows = await readAllRows(() =>
      supabase
        .from('items')
        .select('id,item_name,color_code,color_name,unit_type,main_category,sub_category')
        .in('id', ids.slice(start, start + 150))
        .order('id'),
    );
    for (const row of rows) found.set(String(row.id), row);
  }
  return found;
}

// Open orders are estimated from each item's average sale price, else its sub-group's.
async function loadOpenOrders() {
  if (!canAccessPage(member, 'orders.html')) return null;
  try {
    const orders = await readAllRows(() =>
      supabase
        .from('customer_orders')
        .select('id,created_at,status,note,customer_order_lines(item_id,qty_rolls)')
        .eq('customer_id', customerId)
        .or(`status.is.null,status.in.(${OPEN_ORDER_STATES.join(',')})`)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
    );
    const ids = [
      ...new Set(
        orders.flatMap((order) =>
          (order.customer_order_lines || []).map((line) => String(line.item_id)),
        ),
      ),
    ];
    if (!ids.length) return estimateOpenOrders(orders, { items: new Map(), groups: new Map() });
    // Every priced sale is read once: sub-group averages need items the orders do not name.
    const invoices = await readAllRows(() => pricedSaleInvoices(supabase));
    const sold = invoices.flatMap((invoice) =>
      (invoice.lines || []).map((line) => String(line.item_id)),
    );
    const items = await itemsFor([...new Set([...ids, ...sold])]);
    return estimateOpenOrders(orders, averageSalePrices(invoices, items), items);
  } catch (error) {
    return { error };
  }
}

function renderOpenOrders() {
  const target = content.querySelector('#finance-open-orders');
  if (!target) return;
  const stat = content.querySelector('#finance-open-orders-stat');
  if (openOrders?.error) {
    target.innerHTML = `<p class="stock-message error">${esc(errorText(openOrders.error))}</p>`;
    stat.textContent = '—';
    return;
  }
  target.innerHTML = openOrdersPanel(openOrders, {
    money,
    number: quantity,
    formatDate: (value) => formatDate(value),
    orderLink: (id) => `orders.html?id=${encodeURIComponent(id)}`,
  });
  stat.textContent = openOrders.orders.length
    ? `${money(openOrders.estimate)} · ${formatNumber(openOrders.orders.length, 0)} طلب`
    : 'لا يوجد';
}

async function load() {
  if (customerPage && !customerId) {
    const [directory, sales] = await Promise.all([
      rowsFor('finance_contact_directory', 'id,name,brand_name', 'name', (query) =>
        query.eq('kind', 'customers'),
      ),
      rowsFor('finance_sales_register', '*', 'issue_date', (query) =>
        query.not('party_id', 'is', null),
      ),
    ]);
    contacts = directory;
    balances = new Map(
      (await loadBalances()).map((row) => [row.party_id, moneyCents(row.balance)]),
    );
    const byParty = new Map();
    for (const sale of sales) {
      if (!byParty.has(sale.party_id)) byParty.set(sale.party_id, []);
      byParty.get(sale.party_id).push(sale);
    }
    customerSummaries = new Map(
      [...byParty].map(([party, rows]) => [party, summarizeCustomer(rows)]),
    );
  } else if (customerPage) {
    let account;
    [contacts, invoices, account] = await Promise.all([
      rowsFor('finance_contact_directory', 'id,name,brand_name', 'name', (query) =>
        query.eq('kind', 'customers').eq('id', customerId),
      ),
      rowsFor('finance_sales_register', '*', 'issue_date', (query) =>
        query.eq('party_id', customerId),
      ),
      loadAccount(),
      loadBreakdown(),
      loadOpenOrders().then((result) => {
        openOrders = result;
      }),
    ]);
    [ledger, receipts] = account;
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
  content.querySelector('#finance-approved-share').innerHTML = invalid
    ? ''
    : approvedNote(summary, money);
  content.querySelector('#finance-period-quantity').textContent = invalid
    ? '—'
    : quantitySummary(summary.quantities, quantity);
  content.querySelector('#finance-last-sale').textContent = summary.latest?.issue_date || '—';
  content.querySelector('#finance-last-sale-link').hidden = !summary.latest;
  content.querySelector('#finance-last-sale-link').dataset.invoice = summary.latest?.id || '';
  content.querySelector('#finance-months').innerHTML = invalid
    ? ''
    : monthlySalesChart(summary.months, money);
  renderAccount(invalid);
}

function periodRange() {
  return {
    from: content.querySelector('[name="period-from"]')?.value || '',
    to: content.querySelector('[name="period-to"]')?.value || '',
  };
}

function renderBreakdown(invalid) {
  const target = content.querySelector('#finance-breakdown');
  if (!target) return;
  if (invalid) {
    target.innerHTML = '';
    return;
  }
  const { from, to } = periodRange();
  const sales = salesBreakdown(chart, salesLines, from, to);
  const amount = (value, sign = '') => `<bdi>${sign}${esc(money(decimalAmount(value)))}</bdi>`;
  const rows = [
    ['مبيعات البضائع', amount(sales.goods)],
    ...(sales.returns ? [['المرتجعات', amount(sales.returns, '− ')]] : []),
    [
      '<strong>صافي ثمن البضائع</strong>',
      `<strong>${amount(sales.goods - sales.returns)}</strong>`,
    ],
    ...[...sales.charges].map(([name, value]) => [esc(name), amount(value, '+ ')]),
    ...[...sales.discounts].map(([name, value]) => [esc(name), amount(value, '− ')]),
    ['<strong>صافي الفواتير</strong>', `<strong>${amount(sales.net)}</strong>`],
  ];
  target.innerHTML =
    sales.goods || sales.returns || sales.net
      ? table(['البند', 'المبلغ'], rows, '')
      : '<p class="helper">لا توجد فواتير معتمدة في هذه الفترة.</p>';
}

function selectedStatement(from, to) {
  const scope = content.querySelector('#statement-scope')?.value;
  return buildStatement(
    scopedLedger(ledger, scope, seasons, invoiceSeasons, allocations),
    from,
    to,
  );
}

function renderAccount(invalid = false) {
  renderBreakdown(invalid);
  const picker = content.querySelector('#statement-scope');
  if (picker) {
    const selected = picker.value;
    picker.innerHTML =
      '<option value="">الحساب الكامل</option><option value="general">الرصيد العام خارج المواسم</option>' +
      seasons
        .map(
          (s) =>
            `<option value="${esc(s.id)}">${esc(s.name)}${s.closed_at ? ' (مقفل)' : ''}</option>`,
        )
        .join('');
    picker.value = selected === 'general' || seasons.some((s) => s.id === selected) ? selected : '';
    picker.hidden = !seasonsReady;
  }
  const statementTarget = content.querySelector('#finance-statement');
  if (!statementTarget) return;
  const overall = buildStatement(ledger);
  const balance = content.querySelector('#finance-balance');
  balance.textContent = balanceLabel(overall.closing, money);
  balance.classList.toggle('finance-negative', overall.closing > 0n);
  const lastReceipt = receipts.find((receipt) => !receipt.voided_at);
  content.querySelector('#finance-last-receipt').textContent = lastReceipt
    ? `${lastReceipt.receipt_date} · ${money(lastReceipt.amount)}`
    : '—';
  const { from, to } = periodRange();
  statementTarget.innerHTML = invalid ? '' : statementTable(selectedStatement(from, to), money);
  content.querySelector('#finance-receipts').innerHTML = receiptsTable(
    receipts,
    money,
    canRecord,
    seasonsReady ? { seasons, allocations } : null,
  );
  const seasonTarget = content.querySelector('#finance-seasons');
  seasonTarget.innerHTML = seasonsReady
    ? seasonsPanel(seasons, generalBalance(overall.closing, seasons), money, canRecord, isAdmin)
    : '<p class="entry-panel">المواسم غير مفعّلة بعد.</p>';
  content.querySelector('[data-account-action="season"]')?.toggleAttribute('hidden', !seasonsReady);
}

function invoiceSeasonCell(row) {
  if (!seasonsReady || !invoiceSeasons.has(row.id)) return '—';
  const entry = invoiceSeasons.get(row.id);
  const current = seasons.find((season) => season.id === entry?.season_id);
  const label = current ? current.name : 'رصيد عام';
  if (
    !canRecord ||
    current?.closed_at ||
    !seasons.some((season) => !season.closed_at && !season.sales_locked)
  )
    return esc(label);
  const options = seasonOptions(
    seasons.filter((s) => !s.sales_locked || s.id === current?.id),
    entry?.manual ? entry.season_id : '',
    entry?.manual ? 'تلقائي (حسب التاريخ)' : `تلقائي (${label})`,
  );
  return `<select class="finance-season-select" data-invoice-season="${esc(row.id)}" aria-label="موسم الفاتورة ${esc(row.accountant_number || '')}">${options}</select>`;
}

function applyPeriodPreset(preset) {
  const from = content.querySelector('[name="period-from"]');
  const to = content.querySelector('[name="period-to"]');
  if (preset === 'all') {
    from.value = '';
    to.value = '';
  } else if (preset === 'current' || preset === 'previous') {
    const [year, month] = cairoDay().split('-').map(Number);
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

function statusCell(row) {
  const state = row.needs_reprice
    ? 'reprice'
    : !row.approved_at && row.priced_total != null
      ? 'priced'
      : row.status;
  return `<div class="finance-invoice-badges">${quantityBadge(row.quantity_review_state)}<span class="finance-invoice-state" data-state="${esc(state)}">${esc(states[state] || '—')}</span></div>${row.source_changed && !row.needs_reprice ? '<div class="finance-warning">تغيّر المصدر</div>' : ''}`;
}

function amountCell(row) {
  const value = invoiceAmount(row);
  if (value == null) return '<span class="helper">—</span>';
  const missing = row.approved_at ? 0 : Number(row.line_count || 0) - Number(row.priced_lines || 0);
  const note = row.approved_at
    ? ''
    : `<span class="helper">مسودة${missing > 0 ? ` · ${formatNumber(missing)} بلا سعر` : ''}</span>`;
  return `<strong><bdi>${esc(money(value))}</bdi></strong>${note}`;
}

function invoiceQuantity(row) {
  return quantitySummary({ m: row.quantity_m, kg: row.quantity_kg, rolls: row.rolls }, quantity);
}

function invoiceTable(rows) {
  if (!rows.length) return '<p class="entry-panel">لا توجد فواتير مطابقة.</p>';
  const head = ['', 'العميل', 'رقم المحاسب', 'التاريخ', 'الكمية', 'الحالة', 'الصافي', '']
    .map(
      (label) =>
        `<th scope="col">${label ? esc(label) : '<span class="finance-sr">إجراءات</span>'}</th>`,
    )
    .join('');
  const body = rows
    .map((row) => {
      const open = row.id === openInvoiceId;
      const detailId = `invoice-lines-${row.id}`;
      const customer = row.party_id
        ? `<a href="${customerLink(row.party_id)}">${esc(customerName(row))}</a>`
        : esc(customerName(row));
      return `<tr class="finance-invoice-row" data-row-invoice="${esc(row.id)}"${open ? ' data-open' : ''}>
        <td><button type="button" class="finance-row-toggle" data-toggle-invoice="${esc(row.id)}" aria-expanded="${open}" aria-controls="${esc(detailId)}" aria-label="${open ? 'إخفاء البنود' : 'عرض البنود'}"></button></td>
        <td><div class="finance-row-customer"><strong>${customer}</strong>${row.is_return ? '<span class="pill return-badge">مرتجع</span>' : ''}${row.reference ? `<span class="helper">${esc(row.reference)}</span>` : ''}</div></td>
        <td>${row.accountant_number ? `<bdi class="finance-row-number">${esc(row.accountant_number)}</bdi>` : '<span class="helper">بانتظار الرقم</span>'}</td>
        <td><bdi>${esc(row.issue_date || '—')}</bdi></td>
        <td>${esc(invoiceQuantity(row))}</td>
        <td>${statusCell(row)}</td>
        <td class="finance-row-amount">${amountCell(row)}</td>
        <td><div class="invoice-row-actions">${canExport ? shareButton(row, row.accountant_number || serial(row.id)) : ''}<button type="button" class="secondary" data-invoice="${esc(row.id)}">${invoiceActionLabel(row)}</button></div></td>
      </tr>${open ? `<tr class="finance-detail-row" id="${esc(detailId)}"><td colspan="8">${quickViewHtml(row, 'table')}</td></tr>` : ''}`;
    })
    .join('');
  return `<div class="finance-table finance-invoice-table" tabindex="0"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const quickView = {
  safe: esc,
  fmt: (value) => quantity(value),
  money,
  unitLabel,
  serial,
  itemName: (line) => line.items?.item_name || line.material || 'مادة غير متاحة',
  getThumbnailImageUrl,
  thumbnailUrl: getThumbnailImageUrl,
  getRolls: (line) => Number(line.rolls || 0),
  getMain: (line) => Number(line.quantity || 0),
  unit: (line) => line.unit,
};

function quickViewHtml(row, layout) {
  return renderQuickView(row, quickViews.get(row.id), layout, quickView);
}

// One request for every visible invoice whose lines are not in memory yet.
async function loadQuickViews(ids) {
  const wanted = [...new Set(ids)].filter((id) => !quickViews.has(id) && !quickViewLoading.has(id));
  for (let start = 0; start < wanted.length; start += quickViewBatch) {
    const batch = wanted.slice(start, start + quickViewBatch);
    batch.forEach((id) => quickViewLoading.add(id));
    try {
      const rows = await readResult(supabase.rpc('finance_invoice_quick_view', { p_ids: batch }));
      const found = new Map((rows || []).map((row) => [row.id, quickViewDetail(row)]));
      for (const id of batch)
        quickViews.set(id, found.get(id) || { error: 'الفاتورة غير متاحة. حدّث الصفحة.' });
    } catch (error) {
      // Not cached: the next page render asks again.
      for (const id of batch)
        if (id === openInvoiceId) quickViews.set(id, { error: errorText(error) });
    } finally {
      batch.forEach((id) => quickViewLoading.delete(id));
    }
    if (batch.includes(openInvoiceId)) paintQuickView(openInvoiceId);
  }
}

function scheduleQuickViews(rows) {
  clearTimeout(quickViewTimer);
  const ids = rows.map((row) => row.id).filter((id) => !quickViews.has(id));
  if (ids.length) quickViewTimer = setTimeout(() => loadQuickViews(ids), 150);
}

function quickViewTarget(id) {
  const card = content.querySelector(`[data-card-invoice="${CSS.escape(id)}"]`);
  if (card)
    return { layout: 'cards', anchor: card, panel: card.querySelector('.report-card-details') };
  const row = content.querySelector(`[data-row-invoice="${CSS.escape(id)}"]`);
  return row ? { layout: 'table', anchor: row, row } : null;
}

// Opens, closes or refreshes one invoice in place; the list is not rebuilt.
function paintQuickView(id, open = id === openInvoiceId) {
  const target = quickViewTarget(id);
  if (!target) return;
  const invoice = invoices.find((row) => row.id === id);
  const toggle = target.anchor.querySelector('[data-toggle-invoice]');
  toggle?.setAttribute('aria-expanded', String(open));
  if (target.layout === 'cards') {
    target.panel.hidden = !open;
    target.panel.innerHTML = open && invoice ? quickViewHtml(invoice, 'cards') : '';
    return;
  }
  toggle?.setAttribute('aria-label', open ? 'إخفاء البنود' : 'عرض البنود');
  target.row.toggleAttribute('data-open', open);
  const next = target.row.nextElementSibling;
  if (next?.classList.contains('finance-detail-row')) next.remove();
  if (open && invoice)
    target.row.insertAdjacentHTML(
      'afterend',
      `<tr class="finance-detail-row" id="${esc(`invoice-lines-${id}`)}"><td colspan="8">${quickViewHtml(invoice, 'table')}</td></tr>`,
    );
}

function toggleInvoice(id) {
  const anchor = quickViewTarget(id)?.anchor;
  // Keep the chosen invoice where it is on screen when another one closes above it.
  const before = anchor?.getBoundingClientRect().top;
  const previous = openInvoiceId;
  openInvoiceId = previous === id ? null : id;
  if (previous && previous !== id) paintQuickView(previous, false);
  paintQuickView(id);
  if (anchor && before != null) window.scrollBy(0, anchor.getBoundingClientRect().top - before);
  if (openInvoiceId && quickViews.get(id)?.error) quickViews.delete(id);
  if (openInvoiceId && !quickViews.has(id)) loadQuickViews([id]);
  content
    .querySelector(`[data-toggle-invoice="${CSS.escape(id)}"]`)
    ?.focus({ preventScroll: true });
}

function searchMatcher() {
  const search = normalizeSearch(invoiceQuery(content.querySelector('[name="search"]').value));
  return (row) =>
    normalizeSearch(
      [row.accountant_number, serial(row.id), customerName(row), row.reference].join(' '),
    ).includes(search);
}

function filteredInvoices() {
  if (customerPage) {
    const period = periodInvoices();
    renderPeriodTotals(period);
    const status = content.querySelector('[name="status"]').value;
    return period.filtered
      .filter(searchMatcher())
      .filter((row) => matchesInvoiceStatus(row, status));
  }
  const filters = readInvoiceFilters(content);
  if (!invoiceListReady) {
    updateInvoiceSummary(content, null, filters, invoiceLayout());
    return null;
  }
  const { invalid } = periodInvoices();
  content.querySelector('#invoice-period-error').hidden = !invalid;
  const result = filterInvoices(invoices, filters, {
    matchesSearch: searchMatcher(),
    amount: invoiceAmount,
  });
  updateInvoiceSummary(content, result, filters, invoiceLayout());
  saveInvoiceFilters(filters);
  return result.list;
}

function saveInvoiceFilters(filters) {
  try {
    sessionStorage.setItem(invoiceFiltersKey, JSON.stringify(filters));
  } catch {
    /* Optional: the filters then last until the page is reloaded. */
  }
}

// A status link opens that status alone; otherwise the tab's last filters return.
function restoreInvoiceFilters() {
  const linked = linkedGroup(params.get('status'));
  let filters = {};
  if (linked) {
    filters = { status: linked };
    params.delete('status');
    const query = params.toString();
    history.replaceState(history.state, '', location.pathname + (query && `?${query}`));
  } else {
    try {
      filters = JSON.parse(sessionStorage.getItem(invoiceFiltersKey)) || {};
    } catch {
      /* Unreadable: start with the defaults. */
    }
  }
  fillInvoiceCustomers(filters.customer);
  writeInvoiceFilters(content, filters);
  // «This month» follows the calendar, not the dates saved with it.
  if (filters['period-preset'] !== 'custom') applyPeriodPreset(filters['period-preset'] || 'all');
}

// Customers of the loaded invoices; `kept` stays selected even before they load.
function fillInvoiceCustomers(kept) {
  const select = content.querySelector('[name="customer"]');
  const wanted = kept ?? select.value;
  const customers = new Map(invoices.map((row) => [customerKey(row), customerName(row)]));
  if (wanted && !invoiceListReady) customers.set(wanted, '…');
  select.innerHTML = `<option value="">كل الزبائن</option>${[...customers]
    .sort(([, a], [, b]) => a.localeCompare(b, 'ar'))
    .map(([key, name]) => `<option value="${esc(key)}">${esc(name)}</option>`)
    .join('')}`;
  select.value = customers.has(wanted) ? wanted : '';
}

function renderInvoiceList() {
  const results = content.querySelector('#finance-results');
  const more = content.querySelector('#finance-more');
  const list = filteredInvoices();
  if (!list) {
    results.replaceChildren();
    more.hidden = true;
    return;
  }
  if (!customerPage) {
    if (invoiceLayout() === 'cards') {
      const visible = list.slice(0, visibleCount);
      results.innerHTML = invoiceCards(visible, {
        customerName,
        serial,
        states,
        money,
        actionLabel: invoiceActionLabel,
        amount: invoiceAmount,
        openId: openInvoiceId,
        canShare: canExport,
        // A pending review already shows as a missing number.
        quantityNote: (row) =>
          ['recheck', 'correction'].includes(row.quantity_review_state)
            ? quantityStates[row.quantity_review_state]
            : '',
        detail: (row) => quickViewHtml(row, 'cards'),
      });
      more.hidden = list.length <= visibleCount;
      scheduleQuickViews(visible);
      return;
    }
  }
  if (customerPage) {
    content.querySelector('#finance-results').innerHTML = table(
      ['رقم فاتورة المحاسب', 'التاريخ', 'الحالة', 'الصافي', 'الموسم', ''],
      list
        .slice(0, visibleCount)
        .map((row) => [
          `<bdi>${esc(row.accountant_number || '—')}</bdi>${row.is_return ? ' <span class="pill return-badge">مرتجع</span>' : ''}`,
          esc(row.issue_date),
          statusCell(row),
          amountCell(row),
          invoiceSeasonCell(row),
          `<button type="button" class="secondary" data-invoice="${esc(row.id)}">${invoiceActionLabel(row)}</button>`,
        ]),
      'لا توجد فواتير مطابقة.',
    );
  } else {
    const visible = list.slice(0, visibleCount);
    content.querySelector('#finance-results').innerHTML = invoiceTable(visible);
    scheduleQuickViews(visible);
  }
  content.querySelector('#finance-more').hidden = list.length <= visibleCount;
}

function renderCustomerList() {
  const search = invoiceQuery(content.querySelector('[name="search"]').value).trim().toLowerCase();
  const order = content.querySelector('[name="customer-sort"]').value;
  const empty = summarizeCustomer([]);
  const list = contacts
    .filter((contact) =>
      `${contact.name} ${contact.brand_name || ''}`.toLowerCase().includes(search),
    )
    .map((contact) => {
      const summary = customerSummaries.get(contact.id) || empty;
      return {
        contact,
        summary,
        latest: summary.latest,
        balance: balances.get(contact.id) ?? 0n,
      };
    });
  list.sort((a, b) => {
    const byName = () => a.contact.name.localeCompare(b.contact.name, 'ar');
    if (order === 'recent')
      return (b.latest?.issue_date || '').localeCompare(a.latest?.issue_date || '') || byName();
    if (order === 'net' || order === 'balance') {
      const difference = order === 'net' ? b.summary.net - a.summary.net : b.balance - a.balance;
      return (difference === 0n ? 0 : difference > 0n ? 1 : -1) || byName();
    }
    return byName();
  });
  const visible = list.slice(0, visibleCount);
  const emptyMessage = 'لا يوجد عملاء مطابقون.';
  content.querySelector('#finance-results').innerHTML =
    directoryView === 'cards' && visible.length
      ? customerCards(visible, customerLink, money, quantity)
      : table(
          ['العميل', 'كمية الاستجرار', 'إجمالي الاستجرار', 'الرصيد المستحق', 'آخر فاتورة بيع'],
          visible.map(({ contact, summary, latest, balance }) => [
            `<a href="${customerLink(contact.id)}">${esc(contact.name)}</a><div class="helper">${esc(contact.brand_name || '')}</div>`,
            esc(quantitySummary(summary.quantities, quantity)),
            `<strong>${esc(money(decimalAmount(summary.net)))}</strong>${approvedNote(summary, money)}`,
            esc(balanceLabel(balance, money)),
            `<bdi>${esc(latest?.issue_date || '—')}</bdi>`,
          ]),
          emptyMessage,
        );
  content.querySelector('#finance-more').hidden = list.length <= visibleCount;
}

function render() {
  if (!customerPage) {
    content.innerHTML = invoiceWorkspace(quantityStates);
    restoreInvoiceFilters();
    refreshList();
    return;
  }
  const directory = customerPage && !customerId;
  const contact = contacts[0];
  if (customerPage && customerId && !contact) {
    content.innerHTML = '<p>العميل غير موجود. <a href="finance-customers.html">كل العملاء</a></p>';
    return;
  }
  const profile = customerPage && customerId;
  content.innerHTML = `
    ${
      profile
        ? `<div class="finance-profile-heading">
      <div class="finance-profile-name">
        <h2>${esc(contact.name)}</h2>
        ${contact.brand_name ? `<span class="helper">${esc(contact.brand_name)}</span>` : ''}
      </div>
      <div class="finance-actions">
        ${
          canRecord
            ? `<button type="button" data-account-action="receipt">سند قبض</button>
        <button type="button" class="secondary" data-account-action="opening">الرصيد الافتتاحي</button>`
            : ''
        }
        <a href="finance-customers.html" class="button secondary">كل العملاء</a>
      </div>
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
    <nav class="stock-tabs finance-profile-tabs" aria-label="ملف العميل">
      <button type="button" class="secondary" data-profile-tab="overview" aria-controls="finance-overview" aria-pressed="true">نظرة عامة</button>
      <button type="button" class="secondary" data-profile-tab="invoices" aria-controls="finance-invoice-panel" aria-pressed="false">الفواتير</button>
      <button type="button" class="secondary" data-profile-tab="statement" aria-controls="finance-statement-panel" aria-pressed="false">كشف الحساب</button>
      <button type="button" class="secondary" data-profile-tab="receipts" aria-controls="finance-receipts-panel" aria-pressed="false">سندات القبض</button>
      <button type="button" class="secondary" data-profile-tab="seasons" aria-controls="finance-seasons-panel" aria-pressed="false">المواسم</button>
      ${openOrders ? '<button type="button" class="secondary" data-profile-tab="orders" aria-controls="finance-orders-panel" aria-pressed="false">طلبات قيد التنفيذ</button>' : ''}
    </nav>
    <div id="finance-overview" data-profile-panel="overview">
      <div class="review-stats finance-profile-stats">
        <div><span class="helper">الرصيد المستحق</span><strong id="finance-balance"></strong>
          <span class="helper">من الفواتير المعتمدة فقط</span></div>
        <div><span class="helper">آخر دفعة</span><strong id="finance-last-receipt"></strong></div>
        <div><span class="helper">إجمالي الاستجرار</span><strong data-period-total="net"></strong>
          <span id="finance-approved-share"></span></div>
        <div><span class="helper">كمية الاستجرار</span><strong id="finance-period-quantity"></strong></div>
        <div><span class="helper">المرتجعات</span><strong data-period-total="returns"></strong></div>
        <div><span class="helper">آخر فاتورة بيع</span><strong id="finance-last-sale" dir="ltr"></strong>
          <button type="button" class="secondary" id="finance-last-sale-link" hidden>عرض آخر فاتورة</button></div>
        ${
          openOrders
            ? `<div><span class="helper">طلبات قيد التنفيذ (تقديري)</span><strong id="finance-open-orders-stat"></strong>
          <button type="button" class="secondary" data-profile-tab-link="orders">عرض الطلبات</button></div>`
            : ''
        }
      </div>
      <section class="entry-panel">
        <h2>تفصيل المبيعات</h2>
        <p class="helper">من الفواتير المعتمدة في الفترة المختارة: ثمن البضائع وحده، ثم كل إضافة وخصم حسب نوعه.</p>
        <div id="finance-breakdown"></div>
      </section>
      <section class="entry-panel">
        <h2>الاستجرار والمرتجعات شهريًا</h2>
        <div id="finance-months"></div>
      </section>
    </div>
    <section class="entry-panel" id="finance-statement-panel" data-profile-panel="statement" hidden>
      <div class="finance-panel-heading">
        <h2>كشف حساب العميل</h2>
        <select id="statement-scope" aria-label="نطاق كشف الحساب"></select>
        ${allowed(member, 'action_export') ? '<button type="button" class="secondary" data-statement-pdf>تنزيل PDF</button>' : ''}
        <button type="button" class="secondary" data-print-statement>طباعة الكشف</button>
      </div>
      <p class="helper">يتبع الفترة المختارة في الأعلى. الفواتير غير المعتمدة لا تدخل الكشف.</p>
      <div id="finance-statement"></div>
    </section>
    <section class="entry-panel" id="finance-receipts-panel" data-profile-panel="receipts" hidden>
      <h2>سندات القبض</h2>
      <div id="finance-receipts"></div>
    </section>
    <section class="entry-panel" id="finance-seasons-panel" data-profile-panel="seasons" hidden>
      <div class="finance-panel-heading">
        <h2>مواسم العميل</h2>
        ${canRecord ? '<button type="button" class="secondary" data-account-action="season">بدء موسم جديد</button>' : ''}
      </div>
      <div id="finance-seasons"></div>
    </section>
    ${
      openOrders
        ? `<section class="entry-panel" id="finance-orders-panel" data-profile-panel="orders" hidden>
      <h2>طلبات قيد التنفيذ</h2>
      <p class="helper">طلبات العميل في قسم الطلبات التي لم تُنفَّذ بعد (مسودة، مؤكد، بانتظار تسجيل المبيعات). لا تتبع الفترة المختارة.</p>
      <div id="finance-open-orders"></div>
    </section>`
        : ''
    }`
        : ''
    }
    <section class="entry-panel" id="finance-invoice-panel" data-profile-panel="invoices" ${profile ? 'hidden' : ''}>
      <div class="finance-filters">
        <label>بحث<input type="search" name="search" placeholder="${directory ? 'اسم العميل أو المصنع' : 'رقم الفاتورة أو العميل أو المرجع'}"></label>
        ${
          directory
            ? `
          <label>ترتيب العملاء<select name="customer-sort">
            <option value="name">اسم العميل</option>
            <option value="net">الأعلى إجمالي استجرار</option>
            <option value="balance">الأعلى رصيدًا مستحقًا</option>
            <option value="recent">أحدث فاتورة بيع</option>
          </select></label>
          <div class="finance-view-switch" role="group" aria-label="طريقة عرض العملاء">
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
  if (openOrders) renderOpenOrders();
  refreshList();
}

function refreshList() {
  if (customerPage && !customerId) renderCustomerList();
  else renderInvoiceList();
}

// After a save, approval or unapproval: re-read that invoice only, with its
// quick view, and keep the rest of the list, its details and filters in memory.
async function refreshInvoice(id) {
  quickViews.delete(id);
  if (customerPage) {
    await load();
    refreshList();
    return;
  }
  const row = await readResult(
    supabase.from('finance_sales_register').select('*').eq('id', id).maybeSingle(),
  );
  const index = invoices.findIndex((invoice) => invoice.id === id);
  if (row && index >= 0) invoices[index] = row;
  else if (index >= 0) invoices.splice(index, 1);
  else if (row) invoices.unshift(row);
  refreshList();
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

function priceInputs() {
  return [...dialog.querySelectorAll('[data-price]')];
}

// Adjustment lines from the dialog: [{type, amount, note, kind}], skipping empty rows.
function readAdjustments() {
  return [...dialog.querySelectorAll('[data-adjustment]')].flatMap((row) => {
    const select = row.querySelector('[name="adjustment-type"]');
    const amount = decimal(row.querySelector('[name="adjustment-amount"]').value);
    const note = row.querySelector('[name="adjustment-note"]').value.trim();
    if (!select.value && amount == null && !note) return [];
    if (!select.value || !amount) throw new Error('ADJUSTMENT_INCOMPLETE');
    const kind = select.selectedOptions[0]?.dataset.kind;
    return [{ type: select.value, amount, note: note || null, kind }];
  });
}

function preview() {
  if (!priceInputs().length) return;
  const total = dialog.querySelector('#invoice-total');
  const grossCard = dialog.querySelector('#invoice-gross');
  const chargesCard = dialog.querySelector('#invoice-charges');
  const discountCard = dialog.querySelector('#invoice-discount');
  try {
    let gross = 0n;
    for (const field of priceInputs()) {
      const price = decimal(field.value);
      const value = lineCents(field.dataset.quantity, price);
      gross += value;
      field.closest('tr').querySelector('[data-line-total]').textContent = money(
        price == null ? null : Number(value) / 100,
      );
    }
    const discount = cents(decimal(dialog.querySelector('[name="discount"]').value) ?? 0);
    const { charges, discounts } = adjustmentTotals(readAdjustments());
    const net = gross + charges - discounts - discount;
    grossCard.textContent = money(Number(gross) / 100);
    chargesCard.textContent = money(Number(charges) / 100);
    discountCard.textContent = money(Number(discounts + discount) / 100);
    total.textContent = money((Number(net) / 100) * (opened.is_return ? -1 : 1));
    total.classList.toggle('finance-negative', net < 0n);
  } catch {
    grossCard.textContent =
      chargesCard.textContent =
      discountCard.textContent =
      total.textContent =
        '—';
  }
}

function adjustmentOptions(selected) {
  return adjustmentTypes
    .filter((type) => type.active || type.id === selected)
    .map(
      (type) =>
        `<option value="${esc(type.id)}" data-kind="${esc(type.kind)}"${type.id === selected ? ' selected' : ''}>${esc(type.name)} · ${type.kind === 'charge' ? 'إضافة' : 'خصم'}</option>`,
    )
    .join('');
}

function adjustmentRow(adjustment = {}) {
  return `<div class="finance-adjustment" data-adjustment>
    <label>النوع<select name="adjustment-type"><option value="">اختر النوع</option>${adjustmentOptions(adjustment.type)}</select></label>
    <label>المبلغ<input name="adjustment-amount" inputmode="decimal" dir="ltr" autocomplete="off" value="${esc(adjustment.amount ?? '')}"></label>
    <label>ملاحظة<input name="adjustment-note" maxlength="120" autocomplete="off" value="${esc(adjustment.note ?? '')}"></label>
    <button type="button" class="secondary" data-remove-adjustment>حذف</button>
  </div>`;
}

function adjustmentSection(locked, adjustments) {
  if (locked) {
    if (!adjustments.length) return '';
    return `<section class="finance-adjustments" aria-label="الإضافات والخصومات">
      <p class="finance-adjustments-title">الإضافات والخصومات</p>
      <ul class="finance-adjustment-list">${adjustments
        .map(
          (adjustment) =>
            `<li><span>${esc(adjustment.name)}${adjustment.note ? ` <span class="helper">${esc(adjustment.note)}</span>` : ''}</span><strong><bdi>${adjustment.kind === 'charge' ? '+' : '−'} ${esc(money(adjustment.amount))}</bdi></strong></li>`,
        )
        .join('')}</ul>
    </section>`;
  }
  return `<section class="finance-adjustments" aria-label="الإضافات والخصومات" data-screen-only>
    <p class="finance-adjustments-title">الإضافات والخصومات</p>
    <p class="helper">مثل الشبلونة والمصاريف، أو خصم الشبلونة وخصم المواسير.</p>
    <div data-adjustment-rows>${adjustments.map((adjustment) => adjustmentRow(adjustment)).join('')}</div>
    <div class="finance-actions">
      <button type="button" class="secondary" data-add-adjustment>إضافة بند</button>
      <button type="button" class="secondary" data-new-type aria-expanded="false" aria-controls="finance-new-type">نوع جديد</button>
    </div>
    <div class="finance-new-type" id="finance-new-type" hidden>
      <label>اسم النوع<input name="new-type-name" maxlength="60" autocomplete="off"></label>
      <label>يُحسب<select name="new-type-kind"><option value="charge">إضافة على الفاتورة</option><option value="discount">خصم من الفاتورة</option></select></label>
      <button type="button" data-save-type>حفظ النوع</button>
    </div>
  </section>`;
}

// Taking an approval back is for administrators during the trial period; the
// database enforces both, the button only follows them.
const canUnapprove = (invoice) =>
  isAdmin && writable && unapprovalEnabled === true && !invoice.is_archived;

function unapprovePanel() {
  return `<section class="finance-unapprove" id="finance-unapprove" data-screen-only hidden>
      <p class="finance-unapprove-title">فك الاعتماد المالي</p>
      <p class="finance-warning">ستعود الفاتورة إلى مسودة تسعير قابلة للتعديل، وتخرج قيمتها من رصيد العميل والموسم وكشف الحساب ودفتر اليومية والتقارير المالية إلى أن تُعتمد من جديد.</p>
      <p class="helper">يبقى رقم الفاتورة والأسعار والإضافات والخصومات وارتباطها بالعميل والموسم ومجموعة المبيعات. لا تتغير حركة المخزون ولا تدقيق الكميات ولا الدفعات أو المرتجعات، ولا يُعاد الاعتماد تلقائيًا بعد الحفظ.</p>
      <label>سبب فك الاعتماد (يُحفظ في سجل التدقيق)<textarea name="unapprove-reason" rows="2" maxlength="300" autocomplete="off"></textarea></label>
      <div class="finance-actions">
        <button type="button" class="secondary" data-unapprove-cancel>تراجع</button>
        <button type="button" class="danger" data-unapprove-confirm>تأكيد فك الاعتماد</button>
      </div>
    </section>`;
}

async function loadUnapprovalSetting() {
  if (!isAdmin || unapprovalEnabled !== null) return;
  const { data, error } = await supabase
    .from('finance_settings')
    .select('enabled')
    .eq('key', 'invoice_unapproval')
    .maybeSingle();
  // Before the migration, or on a read error, the button stays hidden.
  unapprovalEnabled = !error && data?.enabled === true;
  if (error) unapprovalEnabled = null;
}

async function unapproveInvoice(button) {
  const form = button.form;
  const feedback = form.querySelector('#invoice-status');
  const reason = form.elements['unapprove-reason'].value.trim();
  if (reason.length < 3) {
    showStatus(errorMessages.FINANCE_UNAPPROVE_REASON, true, feedback);
    form.elements['unapprove-reason'].focus();
    return;
  }
  if (saving) return;
  saving = true;
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach((control) => {
    control.disabled = true;
  });
  showStatus('جارٍ فك الاعتماد…', false, feedback);
  const id = opened.id;
  try {
    await readResult(
      supabase.rpc('unapprove_finance_sales_invoice', {
        p_invoice: id,
        p_version: opened.version,
        p_reason: reason,
      }),
    );
  } catch (error) {
    showStatus(errorMessages[error.message] || errorText(error), true, feedback);
    saving = false;
    buttons.forEach((control) => {
      control.disabled = false;
    });
    return;
  }
  saving = false;
  dialog.close();
  try {
    await refreshInvoice(id);
    showStatus('تم فك الاعتماد المالي. الفاتورة الآن مسودة تسعير بانتظار إعادة الاعتماد.');
    await openInvoice(id);
  } catch {
    showStatus('تم فك الاعتماد. أعد تحميل الصفحة لتحديث القائمة.', true);
  }
}

function invoiceForm(invoice, saved, lines) {
  const locked = Boolean(saved?.approved_at) && !invoice.repricing;
  const savedAdjustments = saved?.adjustments || [];
  const savedTotals = adjustmentTotals(savedAdjustments);
  const quantitiesApproved = invoice.quantity_review_state === 'approved';
  const prices = new Map(
    (saved && (saved.source_revision === invoice.revision || invoice.paper_date)
      ? saved.lines
      : []
    ).map((line) => [line.id, line.price]),
  );
  return `<form id="finance-invoice-form">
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
    ${!locked && !invoice.party_id && !invoice.cash_customer ? '<p class="finance-warning" data-screen-only>اربط العميل من تعديل المجموعة في سجل المبيعات قبل الاعتماد.</p>' : ''}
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
      !locked && (invoice.groups.length || lines.some((line) => line.suggested_price != null))
        ? `<div class="finance-fields finance-pricing-tools">
      ${
        invoice.groups.length
          ? `<label>المجموعة الفرعية<select name="pricing-group">
        ${invoice.groups.map((group, index) => `<option value="${index}">${esc(group.label)}</option>`).join('')}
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
          `${quantity(line.quantity)} ${esc(unitLabel(line.unit))}`,
          quantity(line.rolls),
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
    ${adjustmentSection(locked, savedAdjustments)}
    <div class="review-stats finance-totals">
      <div><span class="helper">إجمالي البنود</span><strong id="invoice-gross">${esc(money(locked ? lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100 : null))}</strong></div>
      <div><span class="helper">الإضافات</span><strong id="invoice-charges">${esc(money(Number(savedTotals.charges) / 100))}</strong></div>
      <div><span class="helper">الخصومات</span><strong id="invoice-discount">${esc(money(Number(savedTotals.discounts + cents(saved?.discount)) / 100))}</strong></div>
      <div><span class="helper">صافي الفاتورة</span><strong id="invoice-total">${esc(money(saved?.total))}</strong></div>
    </div>
    <div class="finance-actions finance-source-links" data-screen-only>
      ${invoice.orderId ? `<a class="secondary" data-screen-only href="orders.html?id=${encodeURIComponent(invoice.orderId)}">فتح الطلب المرتبط</a>` : ''}
      <a class="secondary" href="sales-review.html?group=${encodeURIComponent(invoice.id)}" target="_blank" rel="noopener">عرض الفاتورة في سجل المبيعات</a>
      ${invoice.is_return && invoice.original_group_id ? `<a class="secondary" href="sales-review.html?group=${encodeURIComponent(invoice.original_group_id)}" target="_blank" rel="noopener">عرض فاتورة البيع الأصلية</a>` : ''}
    </div>
    ${!locked && canApprove && !quantitiesApproved ? '<p class="finance-warning" data-screen-only>اعتماد الكميات مطلوب قبل الاعتماد المالي. يمكنك حفظ التسعير كمسودة.</p>' : ''}
    ${locked && canUnapprove(invoice) ? unapprovePanel() : ''}
    <p data-screen-only id="invoice-status" class="stock-message" role="status"></p>
    <footer class="finance-actions finance-invoice-footer" data-screen-only>
      <button type="button" class="secondary" data-close>إغلاق</button>
      ${
        locked
          ? (canUnapprove(invoice)
              ? '<button type="button" class="danger" data-unapprove aria-expanded="false" aria-controls="finance-unapprove">فك الاعتماد المالي</button>'
              : '') +
            '<button type="button" data-download-pdf>تنزيل PDF</button><button type="button" class="secondary" data-print>طباعة الفاتورة</button>'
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
}

function prepareInvoiceForm(invoice, saved) {
  const locked = Boolean(saved?.approved_at) && !invoice.repricing;
  prepareAccountantNumber(dialog.querySelector('[name="number"]'));
  if (!locked) preview();
  if (!writable || invoice.is_archived)
    dialog
      .querySelectorAll(
        'input, select, button[type=submit], [data-apply-group], [data-fill-last], [data-suggestion], [data-copy-price], [data-add-adjustment], [data-remove-adjustment], [data-new-type], [data-save-type]',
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

async function loadAdjustmentTypes() {
  if (adjustmentTypesLoaded) return;
  const { data, error } = await supabase
    .from('finance_adjustment_types')
    .select('id,name,kind,active')
    .order('name');
  // Invoices stay usable without the list; saved lines still show their own names.
  if (error) return;
  adjustmentTypes = data || [];
  adjustmentTypesLoaded = true;
}

async function saveAdjustmentType(button) {
  const form = button.form;
  const feedback = form.querySelector('#invoice-status');
  const name = form.elements['new-type-name'].value.trim();
  const kind = form.elements['new-type-kind'].value;
  if (!name) {
    showStatus('اكتب اسم النوع.', true, feedback);
    return;
  }
  button.disabled = true;
  try {
    const type = await readResult(
      supabase
        .from('finance_adjustment_types')
        .insert({ name, kind })
        .select('id,name,kind,active')
        .single(),
    );
    adjustmentTypes = [...adjustmentTypes, type].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    for (const select of form.querySelectorAll('[name="adjustment-type"]')) {
      const value = select.value;
      select.innerHTML = `<option value="">اختر النوع</option>${adjustmentOptions(value)}`;
    }
    const rows = form.querySelector('[data-adjustment-rows]');
    rows.insertAdjacentHTML('beforeend', adjustmentRow({ type: type.id }));
    rows.lastElementChild.querySelector('[name="adjustment-amount"]').focus();
    form.elements['new-type-name'].value = '';
    form.querySelector('#finance-new-type').hidden = true;
    form.querySelector('[data-new-type]').setAttribute('aria-expanded', 'false');
    showStatus(`أُضيف النوع «${type.name}».`, false, feedback);
  } catch (error) {
    showStatus(errorText(error), true, feedback);
  } finally {
    button.disabled = false;
  }
}

// Reads one invoice as it is saved now. While `repricing`, its lines are the current
// inventory lines instead of the approved snapshot.
async function loadInvoice(id, isRepricing) {
  const invoice = customerPage
    ? invoices.find((item) => item.id === id)
    : await readResult(
        supabase.from('finance_sales_register').select('*').eq('id', id).maybeSingle(),
      );
  if (!invoice) return null;
  const saved = await readResult(
    supabase
      .from('finance_sales_invoices')
      .select(
        'source_revision,version,accountant_number,approved_at,discount,total,lines,adjustments',
      )
      .eq('id', id)
      .maybeSingle(),
  );
  const repricing = Boolean(invoice.needs_reprice && isRepricing);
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
  const record = {
    ...invoice,
    // The row just read, not the list, decides which version a save or unapproval expects.
    version: saved?.version ?? invoice.version,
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
  return { invoice: record, saved, lines, items };
}

async function openInvoice(id) {
  await Promise.all([loadAdjustmentTypes(), loadUnapprovalSetting()]);
  const loaded = await loadInvoice(id, !customerPage && writable && canApprove);
  if (!loaded) return;
  const { invoice, saved, lines, items } = loaded;
  // Only the pricing form needs pending draft prices. Sharing uses current quantities.
  if (invoice.repricing && saved?.approved_at) {
    const pending = await readResult(supabase.rpc('pending_delivery_prices', { p_group: id }));
    if (!pending) throw new Error('FINANCE_DRAFT_CHANGED');
    saved.lines = [...saved.lines, ...pending.lines];
    saved.discount = pending.discount;
    saved.adjustments = pending.adjustments;
  }
  opened = invoice;
  dialog.innerHTML = invoiceForm(opened, saved, lines);
  prepareInvoiceForm(opened, saved);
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
  if (target.name === 'archive' || target.dataset.invoiceSeason || target.id === 'statement-scope')
    return;
  if (target.name === 'period-preset') applyPeriodPreset(target.value);
  if (target.name === 'period-from' || target.name === 'period-to') {
    content.querySelector('[name="period-preset"]').value = 'custom';
  }
  visibleCount = pageSize;
  refreshList();
});
content.addEventListener('change', async ({ target }) => {
  if (target.id === 'statement-scope') {
    refreshList();
    return;
  }
  if (!target.dataset.invoiceSeason) return;
  target.disabled = true;
  try {
    await readResult(
      supabase.rpc('set_finance_invoice_season', {
        p_invoice: target.dataset.invoiceSeason,
        p_season: target.value || null,
      }),
    );
    await refreshAccount();
    showStatus('تم نقل الفاتورة.');
  } catch (error) {
    showStatus(errorMessages[error.message] || errorText(error), true);
  } finally {
    refreshList();
  }
});
// A missing photo in an opened card shows the report placeholder instead.
content.addEventListener(
  'error',
  (event) => {
    if (!event.target.matches?.('.report-card-photo img')) return;
    const placeholder = document.createElement('span');
    placeholder.className = 'report-photo-placeholder';
    placeholder.textContent = 'بدون صورة';
    event.target.replaceWith(placeholder);
  },
  true,
);
content.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  const row = event.target.closest('[data-row-invoice]');
  if (row && !event.target.closest('a, button')) {
    toggleInvoice(row.dataset.rowInvoice);
    return;
  }
  if (!button) return;
  if (button.dataset.toggleInvoice) {
    toggleInvoice(button.dataset.toggleInvoice);
    return;
  }
  if (button.hasAttribute('data-invoice-status')) {
    content.querySelector('[name="status"]').value = button.dataset.invoiceStatus;
    visibleCount = pageSize;
    refreshList();
    return;
  }
  if (button.hasAttribute('data-filter-panel')) {
    const panel = content.querySelector('#invoice-list-filters');
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    return;
  }
  if (button.hasAttribute('data-filter-clear')) {
    const reload = content.querySelector('[name="archive"]').value !== 'active';
    writeInvoiceFilters(content, {});
    visibleCount = pageSize;
    if (reload) await loadInvoiceScope();
    else refreshList();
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
  if (button.dataset.profileTabLink) {
    content
      .querySelector(`[data-profile-tab="${CSS.escape(button.dataset.profileTabLink)}"]`)
      ?.click();
    return;
  }
  if (button.dataset.profileTab) {
    for (const choice of content.querySelectorAll('[data-profile-tab]')) {
      choice.setAttribute('aria-pressed', String(choice === button));
    }
    for (const panel of content.querySelectorAll('[data-profile-panel]')) {
      panel.hidden = panel.dataset.profilePanel !== button.dataset.profileTab;
    }
    return;
  }
  if (button.dataset.accountAction) {
    openAccountForm(button.dataset.accountAction);
    return;
  }
  if (button.dataset.allocateReceipt) {
    const receipt = receipts.find(({ id }) => id === button.dataset.allocateReceipt);
    if (receipt) openAccountForm('allocate', receipt);
    return;
  }
  if (button.dataset.viewReceipt) {
    content.querySelector('[data-profile-tab="receipts"]').click();
    const receiptRow = content.querySelector(
      `[data-receipt-row="${CSS.escape(button.dataset.viewReceipt)}"]`,
    );
    receiptRow?.focus();
    receiptRow?.scrollIntoView({ block: 'center' });
    return;
  }
  if (button.dataset.seasonStatement) {
    content.querySelector('#statement-scope').value = button.dataset.seasonStatement;
    content.querySelector('[data-profile-tab="statement"]').click();
    refreshList();
    return;
  }
  if (button.dataset.lockSales && isAdmin) {
    const season = seasons.find((s) => s.id === button.dataset.lockSales);
    if (season) openAccountForm('lock-sales', season);
    return;
  }
  if (button.dataset.seasonOpening && isAdmin) {
    const season = seasons.find(({ id }) => id === button.dataset.seasonOpening);
    if (season && !season.closed_at) openAccountForm('season-opening', season);
    return;
  }
  if (button.dataset.renameSeason && isAdmin) {
    const season = seasons.find(({ id }) => id === button.dataset.renameSeason);
    if (season && !season.closed_at) openAccountForm('rename-season', season);
    return;
  }
  if (button.dataset.deleteSeason && isAdmin) {
    const season = seasons.find(({ id }) => id === button.dataset.deleteSeason);
    if (season && !season.closed_at) openAccountForm('delete-season', season);
    return;
  }
  if (button.dataset.closeSeason) {
    const season = seasons.find(({ id }) => id === button.dataset.closeSeason);
    if (season) openAccountForm('close-season', season);
    return;
  }
  if (button.dataset.voidReceipt) {
    const receipt = receipts.find(({ id }) => id === button.dataset.voidReceipt);
    if (receipt) openAccountForm('void', receipt);
    return;
  }
  if (button.hasAttribute('data-print-statement') || button.hasAttribute('data-statement-pdf')) {
    await printStatement(button.hasAttribute('data-statement-pdf'));
    return;
  }
  if (button.id === 'finance-more') {
    visibleCount += pageSize;
    refreshList();
  }
  if (button.dataset.shareInvoice) {
    if (canExport) await shareInvoice(button);
    return;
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
  const totals = [...quantities].map(([unit, value]) => `${quantity(value)} ${unitLabel(unit)}`);
  summary.textContent = `إجمالي الكمية: ${totals.join(' · ')} · ${quantity(rolls)} توب`;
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

// An approved invoice is shared with its prices; until then (or while a delivery
// waits for repricing) the customer gets the quantities only.
async function invoiceShareFile(id) {
  const loaded = await loadInvoice(id, true);
  if (!loaded) throw new Error('Invoice is not available.');
  const { invoice, saved, lines, items } = loaded;
  const customer = customerName(invoice);
  const name = shareFileName({
    number: invoice.accountant_number,
    customer,
    day: invoice.issue_date,
  });
  let blob;
  if (saved?.approved_at && !invoice.repricing) {
    // The same rule as printing: no document while current item data is missing.
    if (lines.some((line) => !items.has(line.item_id))) throw new Error('Items are missing.');
    const holder = document.createElement('div');
    holder.innerHTML = invoiceForm(invoice, saved, lines);
    holder.querySelector('.finance-invoice-badges')?.remove();
    const sheet = await invoiceDocument(holder.firstElementChild, invoice);
    const { exportInvoicePdf } = await import('./finance-invoice-pdf.js');
    blob = await exportInvoicePdf(sheet, name.replace(/\.pdf$/, ''));
  } else {
    const notes = await lineNotes(lines);
    ({ blob } = await quantitiesPdf({
      title: groupName(invoice),
      number: invoice.accountant_number,
      customer,
      day: invoice.issue_date,
      isReturn: invoice.is_return,
      lines: lines.map((line) => ({
        ...line,
        items: items.get(line.item_id) || { ...line, item_name: line.material },
        note: notes.get(line.id),
      })),
    }));
  }
  return new File([blob], name, { type: 'application/pdf' });
}

async function lineNotes(lines) {
  const notes = new Map();
  for (let start = 0; start < lines.length; start += 100) {
    const ids = lines.slice(start, start + 100).map(({ id }) => id);
    for (const { id, note } of await readResult(
      supabase.from('stock_moves').select('id,note').in('id', ids),
    ))
      notes.set(id, note);
  }
  return notes;
}

// Prepared files wait on their button when the browser asks for another tap.
const readyShares = new WeakMap();
let sharing = false;

async function shareInvoice(button) {
  if (sharing) return;
  const ready = readyShares.get(button);
  if (ready === 'whatsapp') {
    window.open('https://wa.me/', '_blank', 'noopener');
    readyShares.delete(button);
    button.textContent = 'واتساب';
    return;
  }
  sharing = true;
  button.disabled = true;
  button.textContent = 'جارٍ التجهيز…';
  let label = 'واتساب';
  try {
    const file = ready || (await invoiceShareFile(button.dataset.shareInvoice));
    readyShares.delete(button);
    const result = await shareFile(file);
    showStatus('');
    if (result === 'blocked') {
      readyShares.set(button, file);
      label = 'إرسال الملف';
    } else if (result === 'downloaded') {
      readyShares.set(button, 'whatsapp');
      label = 'فتح واتساب';
      showStatus(`نُزّل الملف ${file.name}. افتح واتساب وأرفقه في المحادثة.`);
    }
  } catch {
    label = 'إعادة المحاولة';
    showStatus('تعذّر تجهيز ملف الفاتورة للمشاركة. حاول مرة أخرى.', true);
  } finally {
    sharing = false;
    button.disabled = false;
    button.textContent = label;
  }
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
  if (button.hasAttribute('data-add-adjustment')) {
    const rows = dialog.querySelector('[data-adjustment-rows]');
    rows.insertAdjacentHTML('beforeend', adjustmentRow());
    rows.lastElementChild.querySelector('select').focus();
  }
  if (button.hasAttribute('data-remove-adjustment')) {
    button.closest('[data-adjustment]').remove();
    preview();
  }
  if (button.hasAttribute('data-new-type')) {
    const panel = dialog.querySelector('#finance-new-type');
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) panel.querySelector('input').focus();
  }
  if (button.hasAttribute('data-save-type')) saveAdjustmentType(button);
  if (button.hasAttribute('data-unapprove') || button.hasAttribute('data-unapprove-cancel')) {
    const panel = dialog.querySelector('#finance-unapprove');
    panel.hidden = button.hasAttribute('data-unapprove-cancel');
    dialog.querySelector('[data-unapprove]')?.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) panel.querySelector('textarea').focus();
  }
  if (button.hasAttribute('data-unapprove-confirm') && isAdmin) unapproveInvoice(button);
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
        p_adjustments: readAdjustments().map(({ type, amount, note }) => ({ type, amount, note })),
        p_approve: approve,
      }),
    );
    dialog.close();
    try {
      await refreshInvoice(opened.id);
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

let accountSaving = false;
let pendingReceipt = null;

function openAccountForm(kind, record) {
  if (accountDialog.open) return;
  const today = cairoDay();
  const opening = ledger.find((entry) => entry.kind === 'opening');
  const open = seasons.filter((season) => !season.closed_at);
  const forms = {
    receipt: () => receiptForm(today, open.length ? receiptSeasonOptions(seasons) : ''),
    opening: () => openingForm(opening, today),
    void: () => voidForm(record, money),
    season: () => seasonForm(today, seasons.at(-1)?.starts_on, isAdmin, opening, money),
    'lock-sales': () => salesLockForm(record),
    'rename-season': () => renameSeasonForm(record),
    'delete-season': () => deleteSeasonForm(record),
    'season-opening': () => seasonOpeningForm(record, opening, today, money),
    'close-season': () => closeSeasonForm(record, open, money),
    allocate: () => allocationForm(record, seasons, allocations.get(record.id) || [], money),
  };
  accountDialog.innerHTML = forms[kind]();
  if (kind === 'allocate') updateAllocationRest();
  // A new form is a new receipt; a retry of the same form reuses its id.
  pendingReceipt = kind === 'receipt' ? crypto.randomUUID() : null;
  accountDialog.showModal();
  updateSeasonPreview(accountDialog.querySelector('form'));
  accountDialog.querySelector('input:not([type="date"]), input')?.focus();
}

async function refreshAccount() {
  [ledger, receipts] = await loadAccount();
  refreshList();
}

accountDialog?.addEventListener('click', (event) => {
  if (event.target.closest('[data-close-account]')) accountDialog.close();
  if (event.target.closest('[data-waive-all]')) {
    const form = event.target.closest('form');
    form.elements.allowance.value = form.dataset.expected;
    updateSeasonPreview(form);
  }
});
function allocationTotal(form) {
  let total = 0n;
  for (const input of form.querySelectorAll('[data-allocation]')) {
    const value = decimal(input.value);
    if (value) total += BigInt(Math.round(value * 100));
  }
  return total;
}

function updateAllocationRest() {
  const form = accountDialog.querySelector('[data-account-form="allocate"]');
  if (!form) return;
  let text;
  try {
    const rest = moneyCents(form.dataset.amount) - allocationTotal(form);
    text = rest < 0n ? 'المجموع أكبر من مبلغ السند' : money(decimalAmount(rest));
  } catch {
    text = '—';
  }
  form.querySelector('[data-allocation-rest]').textContent = text;
}

function updateSeasonPreview(form) {
  const split = form.querySelector('[data-split-preview]');
  const settlement = form.querySelector('[data-settlement]');
  if (split) {
    split.hidden = form.elements.season.value !== 'auto';
    if (split.hidden) return;
    try {
      const amount = decimal(form.elements.amount.value) || 0;
      const lines = suggestAllocations(seasons, amount);
      const rest = lines.reduce((left, line) => left - moneyCents(line.amount), moneyCents(amount));
      const parts = lines.map(
        (line) => seasons.find((s) => s.id === line.season).name + ' ' + money(line.amount),
      );
      if (rest) parts.push('الرصيد العام ' + money(decimalAmount(rest)));
      split.textContent = parts.join(' · ');
    } catch {
      split.textContent = 'راجع مبلغ السند.';
    }
  }
  if (settlement) {
    try {
      const waiver = decimal(form.elements.allowance?.value || '') || 0;
      const rest = moneyCents(form.dataset.expected) - moneyCents(waiver);
      form.elements.carry.disabled = !rest;
      settlement.textContent =
        waiver && rest < 0n
          ? errorMessages.SEASON_ALLOWANCE_INVALID
          : 'المتبقي للتدوير: ' + balanceLabel(rest, money);
    } catch {
      settlement.textContent = errorMessages.SEASON_ALLOWANCE_INVALID;
    }
  }
}

accountDialog?.addEventListener('input', ({ target }) => {
  if (target.dataset.allocation) updateAllocationRest();
  if (target.form) updateSeasonPreview(target.form);
});
accountDialog?.addEventListener('change', ({ target }) => {
  if (target.name === 'source') {
    const opening = ledger.find((row) => row.kind === 'opening');
    const fields = target.form.elements;
    const transfer = target.value === 'transfer';
    fields.asOf.disabled = fields.side.disabled = transfer;
    fields.asOf.value = transfer ? opening.entry_date : cairoDay();
    fields.side.value = transfer && Number(opening.amount) < 0 ? 'credit' : 'debit';
  }
  if (target.name !== 'method') return;
  for (const field of accountDialog.querySelectorAll('[data-cheque-only]')) {
    field.hidden = target.value !== 'cheque';
    if (field.hidden) field.querySelector('input').value = '';
  }
});
accountDialog?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const feedback = form.querySelector('[data-account-feedback]');
  if (accountSaving) return;
  const field = (name) => form.elements[name]?.value.trim() || '';
  let run;
  const kind = form.dataset.accountForm;
  try {
    if (kind === 'receipt') {
      const amount = decimal(field('amount'));
      if (!amount || !field('date')) throw new Error('RECEIPT_INVALID');
      const id = pendingReceipt;
      const season = field('season');
      const distribution =
        season === 'auto'
          ? suggestAllocations(seasons, amount)
          : season
            ? [{ season, amount }]
            : [];
      if (distribution.length > 20) throw new Error('ALLOCATION_INVALID');
      const create = supabase.rpc('create_finance_receipt', {
        p_id: id,
        p_party: customerId,
        p_date: field('date'),
        p_method: field('method'),
        p_amount: amount,
        p_reference: field('reference') || null,
        p_bank: field('bank') || null,
        p_due_date: field('due') || null,
        p_note: field('note') || null,
      });
      run = async () => {
        await readResult(create);
        if (!distribution.length) return;
        try {
          await readResult(
            supabase.rpc('set_finance_receipt_allocations', {
              p_receipt: id,
              p_allocations: distribution,
            }),
          );
        } catch {
          throw new Error('RECEIPT_SAVED_UNALLOCATED');
        }
      };
    } else if (kind === 'opening') {
      const amount = decimal(field('amount')) || 0;
      if (amount && !field('date')) throw new Error('OPENING_INVALID');
      run = () =>
        readResult(
          supabase.rpc('set_finance_opening_balance', {
            p_party: customerId,
            p_as_of: field('date') || null,
            p_amount: field('side') === 'credit' ? -amount : amount,
            p_note: field('note') || null,
          }),
        );
    } else if (kind === 'season') {
      if (!field('name') || !field('date')) throw new Error('SEASON_INVALID');
      const value = decimal(field('amount')) || 0;
      if (value && (!field('asOf') || (form.elements.source && !field('source'))))
        throw new Error('SEASON_TRANSFER_INVALID');
      run = () =>
        readResult(
          supabase.rpc('start_customer_season', {
            p_opening: field('side') === 'credit' ? -value : value,
            p_locked: !!form.elements.locked?.checked,
            p_transfer: field('source') === 'transfer',
            p_as_of: value ? field('asOf') : null,
            p_party: customerId,
            p_name: field('name'),
            p_starts_on: field('date'),
            p_note: field('note') || null,
          }),
        );
    } else if (kind === 'rename-season') {
      if (!isAdmin) throw new Error('SEASON_ADMIN_ONLY');
      if (!field('name')) throw new Error('SEASON_NAME_INVALID');
      run = () =>
        readResult(
          supabase.rpc('rename_finance_season', {
            p_party: customerId,
            p_season: form.dataset.season,
            p_expected: form.dataset.expected,
            p_name: field('name'),
          }),
        );
    } else if (kind === 'delete-season') {
      if (!isAdmin) throw new Error('SEASON_ADMIN_ONLY');
      run = () =>
        readResult(
          supabase.rpc('delete_finance_season', {
            p_party: customerId,
            p_season: form.dataset.season,
          }),
        );
    } else if (kind === 'season-opening') {
      if (!isAdmin) throw new Error('SEASON_ADMIN_ONLY');
      const value = decimal(field('amount')) || 0;
      if (value && !field('asOf')) throw new Error('OPENING_INVALID');
      run = () =>
        readResult(
          supabase.rpc('set_season_opening', {
            p_season: form.dataset.season,
            p_opening: field('side') === 'credit' ? -value : value,
            p_as_of: value ? field('asOf') : null,
            p_general: !!form.elements.general?.checked,
          }),
        );
    } else if (kind === 'lock-sales') {
      run = () =>
        readResult(
          supabase.rpc('set_season_sales_lock', {
            p_season: form.dataset.season,
            p_locked: form.dataset.locked === 'true',
          }),
        );
    } else if (kind === 'close-season') {
      const allowance = decimal(field('allowance')) || 0;
      const expected = Number(form.dataset.expected);
      if (allowance > Math.max(0, expected)) throw new Error('SEASON_ALLOWANCE_INVALID');
      if (allowance !== expected && !field('carry')) throw new Error('SEASON_TARGET');
      run = () =>
        readResult(
          supabase.rpc('settle_customer_season', {
            p_expected: expected,
            p_allowance: allowance,
            p_season: form.dataset.season,
            p_carry_to: allowance === expected ? null : field('carry'),
          }),
        );
    } else if (kind === 'allocate') {
      const lines = [];
      for (const input of form.querySelectorAll('[data-allocation]')) {
        let value;
        try {
          value = decimal(input.value);
        } catch {
          throw new Error('ALLOCATION_INVALID');
        }
        if (value) lines.push({ season: input.dataset.allocation, amount: value });
      }
      if (allocationTotal(form) > moneyCents(form.dataset.amount))
        throw new Error('ALLOCATION_EXCEEDS');
      run = () =>
        readResult(
          supabase.rpc('set_finance_receipt_allocations', {
            p_receipt: form.dataset.receipt,
            p_allocations: lines,
          }),
        );
    } else {
      if (!field('reason')) throw new Error('RECEIPT_REASON');
      run = () =>
        readResult(
          supabase.rpc('void_finance_receipt', {
            p_id: form.dataset.receipt,
            p_reason: field('reason'),
          }),
        );
    }
  } catch (error) {
    showStatus(
      errorMessages[
        error.message === 'FINANCE_INVALID_VALUES'
          ? kind === 'allocate'
            ? 'ALLOCATION_INVALID'
            : 'RECEIPT_INVALID'
          : error.message
      ] || errorText(error),
      true,
      feedback,
    );
    return;
  }
  accountSaving = true;
  const buttons = form.querySelectorAll('button');
  buttons.forEach((button) => {
    button.disabled = true;
  });
  showStatus('جارٍ الحفظ…', false, feedback);
  try {
    await run();
    accountDialog.close();
    showStatus('تم الحفظ.');
    try {
      await refreshAccount();
    } catch {
      showStatus('تم الحفظ. أعد تحميل الصفحة لتحديث الكشف.', true);
    }
  } catch (error) {
    if (error.message === 'RECEIPT_SAVED_UNALLOCATED') {
      accountDialog.close();
      showStatus(errorMessages.RECEIPT_SAVED_UNALLOCATED, true);
      await refreshAccount().catch(() => {});
      return;
    }
    showStatus(errorText(error), true, feedback);
  } finally {
    accountSaving = false;
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
});

async function printStatement(download) {
  const scope =
    content.querySelector('#statement-scope')?.selectedOptions[0]?.textContent || 'الحساب الكامل';
  const { from, to } = periodRange();
  const contact = contacts[0];
  const statement = selectedStatement(from, to);
  const sheet = document.createElement('div');
  sheet.className = 'finance-print-sheet finance-document';
  sheet.dir = 'rtl';
  sheet.innerHTML = `<div class="finance-invoice-heading">
      <div><h2>كشف حساب · ${esc(scope)}</h2><p><strong>${esc(contact.name)}</strong>${contact.brand_name ? ` · ${esc(contact.brand_name)}` : ''}</p></div>
      <p>الفترة: <bdi>${esc(from || 'من البداية')}</bdi> إلى <bdi>${esc(to || cairoDay())}</bdi></p>
    </div>
    ${statementTable(statement, money, { invoiceButtons: false })}`;
  const title = `كشف حساب ${contact.name} - ${scope}`;
  if (download) {
    if (!allowed(member, 'action_export')) return;
    try {
      const { exportInvoicePdf } = await import('./finance-invoice-pdf.js');
      const table = sheet.querySelector('table');
      table.tBodies[0].append(...table.tFoot.rows);
      table.tFoot.remove();
      downloadBlob(await exportInvoicePdf(sheet, title), title + '.pdf');
    } catch {
      showStatus('تعذّر تنزيل كشف الحساب.', true);
    }
    return;
  }
  document.querySelector('.finance-print-sheet')?.remove();
  document.body.append(sheet);
  const originalTitle = document.title;
  document.title = title;
  const cleanup = () => {
    sheet.remove();
    document.title = originalTitle;
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  try {
    window.print();
  } catch {
    window.removeEventListener('afterprint', cleanup);
    cleanup();
    showStatus('تعذّر فتح الطباعة. حاول مرة أخرى.', true);
  }
}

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
    fillInvoiceCustomers();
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
    // Links from the finance home page open a tab directly, e.g. #receipts.
    if (customerId && location.hash)
      content.querySelector(`[data-profile-tab="${CSS.escape(location.hash.slice(1))}"]`)?.click();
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
