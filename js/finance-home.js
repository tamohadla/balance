import { cairoDay, formatMoney as money } from './core/format.js';
import { readAllRows } from './core/pagination.js';
import { balanceLabel, decimalAmount, moneyCents } from './finance-customers-view.js';
import { receiptMethods, receiptNumber } from './finance-account.js';
import {
  AGING_BUCKETS,
  agingByCustomer,
  agingTotals,
  chequeSummary,
  openSeasons,
  receiptsSummary,
  salesSummary,
} from './finance-home-model.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { canAccessPage, canManage, canManagePage, explicitPages } from './permissions.js';
import { escapeHtml as esc } from './shared.js';

const { member } = await requireAccess();
const canRecord = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html')
  : canManage(member, 'finance_invoices');
const canSeeInvoices = canAccessPage(member, 'finance-invoices.html');
const content = document.getElementById('finance-content');
const status = document.getElementById('finance-status');
const today = cairoDay();
const cents = (value) => money(decimalAmount(value));
const customerLink = (id, tab) =>
  `finance-customers.html?customer=${encodeURIComponent(id)}${tab ? `#${tab}` : ''}`;
const missingTable = (error) => ['42P01', 'PGRST205'].includes(error?.code);

let data;

// Every read is fully paged, so each source needs a stable order.
async function rows(name, columns, order, filter) {
  try {
    return await readAllRows(() => {
      // Archived invoices are left out, as on the financial invoices page.
      const source =
        name === 'finance_contact_directory'
          ? supabase.rpc(name)
          : name === 'archive_finance_register'
            ? supabase.rpc(name, { p_scope: 'active' })
            : supabase.from(name);
      const query = order.reduce((result, column) => result.order(column), source.select(columns));
      return filter ? filter(query) : query;
    });
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

async function load() {
  const [contacts, register, receipts, balances, ledger, seasons, cheques] = await Promise.all([
    rows('finance_contact_directory', 'id,name,brand_name', ['name', 'id'], (query) =>
      query.eq('kind', 'customers'),
    ),
    rows(
      'archive_finance_register',
      'id,party_id,issue_date,is_return,status,approved_at,total,priced_total,needs_reprice',
      ['issue_date', 'id'],
    ),
    rows('finance_receipts', '*', ['receipt_date', 'id']),
    rows('finance_customer_balances', 'party_id,balance,last_receipt', ['party_id']),
    rows(
      'finance_customer_ledger',
      'party_id,entry_date,amount',
      ['party_id', 'entry_date', 'kind', 'source_id'],
      (query) => query.is('voided_at', null),
    ),
    rows('finance_season_summary', '*', ['starts_on', 'id']),
    rows('finance_cheques', 'id,party_id,number,amount,reference,bank,due_date,voided_at,status', [
      'due_date',
      'id',
    ]),
  ]);
  return {
    names: new Map(contacts.map((contact) => [contact.id, contact.name])),
    register,
    // Opening cheques were received before the system started.
    receipts: receipts.filter((receipt) => !receipt.is_opening),
    balances,
    ledger,
    seasons,
    // Before the cheques module is installed, cheque receipts stand in as open cheques.
    cheques: cheques.length ? cheques : receipts,
  };
}

function monthStart(offset = 0) {
  const [year, month] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return date.toISOString().slice(0, 10);
}

function periodRange(kind) {
  if (kind === 'last-month') {
    const end = new Date(Date.parse(`${monthStart()}T00:00:00Z`) - 86_400_000);
    return [monthStart(-1), end.toISOString().slice(0, 10)];
  }
  if (kind === 'year') return [`${today.slice(0, 4)}-01-01`, today];
  if (kind === 'all') return ['', ''];
  return [monthStart(), today];
}

const nameOf = (id) => data.names.get(id) || 'عميل غير معروف';

function table(columns, body, empty) {
  if (!body.length) return `<p class="entry-panel helper">${esc(empty)}</p>`;
  return `<div class="finance-table" tabindex="0"><table><thead><tr>${columns
    .map((column) => `<th scope="col">${esc(column)}</th>`)
    .join('')}</tr></thead><tbody>${body
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}

const stat = (label, value, note = '', tone = '') =>
  `<div${tone ? ` data-tone="${tone}"` : ''}><span>${esc(label)}</span><strong><bdi>${esc(value)}</bdi></strong>${
    note ? `<small class="helper">${note}</small>` : ''
  }</div>`;

function alerts(sales, cheques) {
  const items = [];
  const invoiceLink = (state, text) =>
    canSeeInvoices ? `<a href="finance-invoices.html?status=${state}">${text}</a>` : text;
  if (sales.pricing)
    items.push(invoiceLink('pricing', `${sales.pricing} فاتورة بانتظار التسعير أو إعادة التسعير`));
  if (sales.approving)
    items.push(invoiceLink('priced', `${sales.approving} فاتورة مسعّرة بانتظار الاعتماد`));
  if (cheques.overdue.length)
    items.push(
      `<a href="finance-cheques.html?due=overdue">${cheques.overdue.length} شيك تجاوز تاريخ استحقاقه</a>`,
    );
  if (cheques.bounced.length)
    items.push(
      `<a href="finance-cheques.html?status=bounce">${cheques.bounced.length} شيك مرتد لم يُسوَّ</a>`,
    );
  if (!items.length) return '';
  return `<ul class="finance-home-alerts" aria-label="تنبيهات">${items
    .map((item) => `<li>${item}</li>`)
    .join('')}</ul>`;
}

function agingSection(aging, totals) {
  const balances = new Map(data.balances.map((row) => [row.party_id, row]));
  const debtors = [...aging]
    .filter(([, row]) => row.total > 0n)
    .sort(([, a], [, b]) => (b.total > a.total ? 1 : b.total < a.total ? -1 : 0));
  const top = debtors.slice(0, 15);
  const share = (value) =>
    totals.total ? Math.round(Number((value * 1000n) / totals.total) / 10) : 0;
  return `<section class="entry-panel finance-home-section" aria-labelledby="home-aging-title">
    <h2 id="home-aging-title">المستحقات وأعمار الديون</h2>
    <p class="helper">تُسدَّد الدفعات والمرتجعات من أقدم الفواتير أولًا، ويُحسب عمر ما بقي من تاريخ الفاتورة.</p>
    <div class="finance-aging-buckets">
      ${AGING_BUCKETS.map(
        ([key, label]) =>
          `<div data-bucket="${key}"><span>${esc(label)}</span><strong><bdi>${esc(cents(totals[key]))}</bdi></strong><small class="helper">${share(totals[key])}%</small></div>`,
      ).join('')}
    </div>
    ${table(
      ['العميل', 'الرصيد', ...AGING_BUCKETS.map(([, label]) => label), 'آخر دفعة'],
      top.map(([party, row]) => [
        `<a href="${customerLink(party)}">${esc(nameOf(party))}</a>`,
        `<bdi>${esc(cents(row.total))}</bdi>`,
        ...AGING_BUCKETS.map(([key]) => (row[key] ? `<bdi>${esc(cents(row[key]))}</bdi>` : '—')),
        `<bdi>${esc(balances.get(party)?.last_receipt || '—')}</bdi>`,
      ]),
      'لا توجد مستحقات على العملاء.',
    )}
    ${debtors.length > top.length ? `<p class="helper">يظهر أكبر ${top.length} عميلًا من ${debtors.length}. <a href="finance-customers.html">كل العملاء</a></p>` : ''}
  </section>`;
}

const seasonState = (season) =>
  season.sales_locked ? 'المبيعات مقفلة' : season.selling ? 'مبيعات جارية' : 'المبيعات مفتوحة';

function seasonsSection(seasons) {
  const open = openSeasons(seasons).filter(
    (season) => moneyCents(season.balance) !== 0n || season.selling,
  );
  return `<section class="entry-panel finance-home-section" aria-labelledby="home-seasons-title">
    <h2 id="home-seasons-title">المواسم المفتوحة</h2>
    ${table(
      ['العميل', 'الموسم', 'الحالة', 'المبيعات', 'المدفوع', 'الرصيد', 'مسودات'],
      open.map((season) => [
        `<a href="${customerLink(season.party_id, 'seasons')}">${esc(nameOf(season.party_id))}</a>`,
        esc(season.name),
        `<span class="finance-season-state" data-selling="${season.selling}">${seasonState(season)}</span>`,
        `<bdi>${esc(money(season.sales))}</bdi>`,
        `<bdi>${esc(money(season.paid))}</bdi>`,
        `<bdi>${esc(balanceLabel(moneyCents(season.balance), money))}</bdi>`,
        season.draft_count
          ? `${season.draft_count} <small class="helper">تقديرًا <bdi>${esc(money(season.estimate))}</bdi></small>`
          : '—',
      ]),
      'لا توجد مواسم مفتوحة.',
    )}
  </section>`;
}

function receiptsSection(summary, from, to) {
  const recent = data.receipts
    .filter(
      (row) =>
        !row.voided_at && (!from || row.receipt_date >= from) && (!to || row.receipt_date <= to),
    )
    .sort((a, b) => b.receipt_date.localeCompare(a.receipt_date) || b.number - a.number)
    .slice(0, 10);
  return `<section class="entry-panel finance-home-section" aria-labelledby="home-receipts-title">
    <h2 id="home-receipts-title">الدفعات المستلمة</h2>
    <ul class="finance-home-methods">${Object.entries(receiptMethods)
      .map(
        ([key, label]) =>
          `<li><span>${esc(label)}</span><strong><bdi>${esc(cents(summary.methods.get(key) || 0n))}</bdi></strong></li>`,
      )
      .join('')}</ul>
    ${table(
      ['السند', 'التاريخ', 'العميل', 'الطريقة', 'المبلغ'],
      recent.map((row) => [
        `<bdi>${esc(receiptNumber(row.number))}</bdi>`,
        `<bdi>${esc(row.receipt_date)}</bdi>`,
        `<a href="${customerLink(row.party_id, 'receipts')}">${esc(nameOf(row.party_id))}</a>`,
        esc(receiptMethods[row.method] || row.method),
        `<bdi>${esc(money(row.amount))}</bdi>`,
      ]),
      'لا توجد دفعات في هذه الفترة.',
    )}
  </section>`;
}

function chequesSection(cheques) {
  const row = (cheque) => [
    `<bdi>${esc(cheque.due_date)}</bdi>`,
    `<a href="${customerLink(cheque.party_id, 'receipts')}">${esc(nameOf(cheque.party_id))}</a>`,
    esc([cheque.bank, cheque.reference].filter(Boolean).join(' · ') || '—'),
    `<bdi>${esc(money(cheque.amount))}</bdi>`,
  ];
  const columns = ['الاستحقاق', 'العميل', 'البنك والرقم', 'المبلغ'];
  return `<section id="home-cheques" class="entry-panel finance-home-section" aria-labelledby="home-cheques-title">
    <h2 id="home-cheques-title">الشيكات</h2>
    <p class="helper">الشيكات المفتوحة في المحفظة أو المودعة في البنك. <a href="finance-cheques.html">إدارة الشيكات</a></p>
    <h3>تستحق خلال 7 أيام</h3>
    ${table(columns, cheques.dueSoon.map(row), 'لا توجد شيكات تستحق خلال الأيام السبعة القادمة.')}
    ${cheques.overdue.length ? `<h3>تجاوزت تاريخ الاستحقاق</h3>${table(columns, cheques.overdue.map(row), '')}` : ''}
    ${cheques.bounced.length ? `<h3>مرتدة لم تُسوَّ</h3>${table(columns, cheques.bounced.map(row), '')}` : ''}
  </section>`;
}

function render() {
  const kind = content.querySelector('[name="home-period"]')?.value || 'month';
  let [from, to] = periodRange(kind);
  if (kind === 'custom') {
    from = content.querySelector('[name="home-from"]').value;
    to = content.querySelector('[name="home-to"]').value;
  }
  const invalid = Boolean(from && to && from > to);
  const sales = salesSummary(data.register, from, to);
  const received = receiptsSummary(data.receipts, from, to, today);
  const cheques = chequeSummary(data.cheques, today);
  const aging = agingByCustomer(data.ledger, today);
  const totals = agingTotals(aging);
  const results = content.querySelector('#home-results');
  if (invalid) {
    results.innerHTML =
      '<p class="stock-message error" role="status">تاريخ البداية يجب أن يسبق أو يساوي تاريخ النهاية.</p>';
    return;
  }
  const net = sales.sales - sales.returns;
  results.innerHTML = `
    ${alerts(sales, cheques)}
    <div class="review-stats finance-home-stats">
      ${stat('صافي المبيعات المعتمدة', cents(net), `${sales.approvedCount} فاتورة ومرتجع · المرتجعات <bdi>${esc(cents(sales.returns))}</bdi>`)}
      ${stat('مبيعات غير معتمدة', cents(sales.estimate), `${sales.draftCount} فاتورة بأسعار محفوظة، تقديرًا`)}
      ${stat('الدفعات المستلمة', cents(received.total), `${received.count} سند · اليوم <bdi>${esc(cents(received.today))}</bdi>`, 'good')}
      ${stat('المستحق على العملاء', cents(totals.total), `منها أكثر من 90 يومًا <bdi>${esc(cents(totals.older))}</bdi>`, totals.older ? 'warn' : '')}
      ${stat('أرصدة دائنة للعملاء', cents(totals.credit), 'دفعات تزيد على فواتيرهم')}
      ${stat('شيكات لم تستحق', cents(cheques.upcoming), `${cheques.upcomingCount} شيك`)}
    </div>
    <div class="finance-home-grid">
      ${agingSection(aging, totals)}
      ${seasonsSection(data.seasons)}
      ${receiptsSection(received, from, to)}
      ${chequesSection(cheques)}
    </div>`;
}

function renderShell() {
  content.innerHTML = `<section class="finance-home" aria-label="ملخص الحسابات">
    <div class="finance-home-toolbar">
      <label>الفترة<select name="home-period">
        <option value="month">هذا الشهر</option>
        <option value="last-month">الشهر الماضي</option>
        <option value="year">هذه السنة</option>
        <option value="all">كل الفترات</option>
        <option value="custom">فترة محددة</option>
      </select></label>
      <label data-custom hidden>من<input type="date" name="home-from"></label>
      <label data-custom hidden>إلى<input type="date" name="home-to"></label>
      <p class="helper">المبيعات والدفعات تتبع الفترة. المستحقات والمواسم والشيكات حتى اليوم.</p>
      ${canRecord ? '<a class="button secondary" href="finance-customers.html">تسجيل دفعة من صفحة العميل</a>' : ''}
    </div>
    <div id="home-results"></div>
  </section>`;
  const [from, to] = periodRange('month');
  content.querySelector('[name="home-from"]').value = from;
  content.querySelector('[name="home-to"]').value = to;
  content.addEventListener('change', (event) => {
    if (event.target.name === 'home-period')
      for (const field of content.querySelectorAll('[data-custom]'))
        field.hidden = event.target.value !== 'custom';
    if (['home-period', 'home-from', 'home-to'].includes(event.target.name)) render();
  });
}

try {
  data = await load();
  status.hidden = true;
  renderShell();
  render();
} catch (error) {
  console.error(error);
  status.textContent = 'تعذّر تحميل ملخص الحسابات.';
  status.classList.add('error');
}
