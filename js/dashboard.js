import { supabase } from './supabaseClient.js';
import { requireAccess } from './auth-guard.js';
import { canAccessPage, canManage } from './permissions.js';
import { readStock } from './inventory-data.js';
import { stockMatches, stockTotals } from './inventory-model.js';

const { member } = await requireAccess();
const $ = (id) => document.getElementById(id);
const allowed = (page) => canAccessPage(member, page);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const cairo = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' });
const dateLabel = new Intl.DateTimeFormat('ar-EG', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
const reportKinds = [
  ['sale', 'المبيعات', 'sales-report.html'],
  ['purchase', 'المشتريات', 'purchases-report.html'],
].filter(([, , page]) => allowed(page));
const orderStates = [
  ['draft', 'مسودة'],
  ['confirmed', 'مؤكدة'],
  ['pending_sale', 'بانتظار المبيعات'],
];
const units = { rolls: 'ثوب', kg: 'كغ', m: 'متر' };
const stockAllowed = allowed('inventory.html');
const auditAllowed = allowed('invoice-audit.html');
const financeAllowed = allowed('finance-invoices.html');
const ordersAllowed = allowed('orders.html');
const requestsAllowed =
  allowed('customers.html') &&
  canManage(member, 'customers') &&
  canManage(member, 'customer_approval');
const failed = 'تعذر تحميل البيانات. أعد المحاولة.';
const pending = 'جارٍ التحميل…';
let days = 7;
let unit = 'rolls';
let movementVersion = 0;
let movementData;
let selectedDay;

for (const [id, visible] of Object.entries({
  stock: stockAllowed,
  movement: reportKinds.length,
  accounting: auditAllowed || financeAllowed,
  orders: ordersAllowed,
  attention: stockAllowed || auditAllowed || requestsAllowed,
}))
  $(id).hidden = !visible;
$('welcome').textContent = member.display_name ? `أهلًا، ${member.display_name}` : 'لوحة المتابعة';

const metric = (label, value, href, kind = '') =>
  `<a class="dashboard-metric ${kind}" href="${href}"><span>${label}</span><strong>${value == null ? '—' : number.format(value)}</strong>${value == null ? '<small>تعذر التحميل</small>' : ''}</a>`;
const alertRow = (label, count, href, critical = true) =>
  `<a class="dashboard-alert" href="${href}"><span>${label}</span><strong class="${critical ? 'critical' : ''}">${number.format(count)} ←</strong></a>`;

async function result(query, key = 'data') {
  const response = await query;
  if (response.error) throw response.error;
  if (response[key] == null) throw new Error('Missing summary response');
  return response[key];
}

function dayAt(today, offset) {
  const date = new Date(today + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function reportUrl(page, from, to) {
  return page + '?' + new URLSearchParams({ from, to });
}

function renderMovement() {
  if (!movementData) return;
  const { dates, series } = movementData;
  const available = series.filter(({ rows }) => rows);
  const values = (day) =>
    available.map(({ kind, label, rows }) => ({
      kind,
      label,
      amount: Number(rows.get(day)?.[unit] ?? 0),
    }));
  $('movementOverview').innerHTML = series
    .map(({ kind, label, page, rows }) =>
      metric(
        label + ' · ' + units[unit],
        rows ? dates.reduce((total, day) => total + Number(rows.get(day)?.[unit] ?? 0), 0) : null,
        reportUrl(page, dates[0], dates.at(-1)),
        kind,
      ),
    )
    .join('');
  const maximum = Math.max(
    1,
    ...dates.flatMap((day) => values(day).map(({ amount }) => Math.abs(amount))),
  );
  $('chart').innerHTML = available.length
    ? dates
        .map((day, index) => {
          const label = dateLabel.format(new Date(day));
          const daily = values(day);
          const description = daily
            .map(({ label, amount }) => label + ' ' + number.format(amount))
            .join('، ');
          return `<button type="button" data-day="${day}" aria-label="${label}، ${description}" aria-pressed="${day === selectedDay}">
      <span class="day-bars" aria-hidden="true">${daily.map(({ kind, amount }) => `<span class="${kind} ${amount < 0 ? 'negative' : ''}" style="--size:${(Math.abs(amount) / maximum) * 100}%"></span>`).join('')}</span>
      <small aria-hidden="true">${dates.length < 10 || index % 5 === 0 || index === dates.length - 1 ? Number(day.slice(-2)) : ''}</small>
    </button>`;
        })
        .join('')
    : '';
  $('dayDetail').textContent =
    selectedDay && available.length
      ? dateLabel.format(new Date(selectedDay)) +
        ' · ' +
        values(selectedDay)
          .map(({ label, amount }) => `${label} ${number.format(amount)} ${units[unit]}`)
          .join(' · ')
      : available.length
        ? 'اختر يومًا لعرض حركته'
        : '';
}

async function loadMovement() {
  const version = ++movementVersion;
  const today = cairo.format(new Date());
  const dates = Array.from({ length: days }, (_, index) => dayAt(today, index - days + 1));
  movementData = null;
  selectedDay = null;
  $('movementOverview').textContent = pending;
  $('chart').replaceChildren();
  $('dayDetail').textContent = '';
  const series = await Promise.all(
    reportKinds.map(async ([kind, label, page]) => {
      let rows;
      try {
        const data = await result(
          supabase.rpc('dashboard_daily_movements', {
            p_kind: kind,
            p_from: dates[0],
            p_to: today,
          }),
        );
        rows = new Map(data.map((row) => [row.day, row]));
      } catch {
        rows = null;
      }
      return { kind, label, page, rows };
    }),
  );
  if (version === movementVersion) {
    movementData = { dates, series };
    renderMovement();
  }
  return series.every(({ rows }) => rows);
}

function markControls() {
  for (const [id, value] of [
    ['period', days],
    ['units', unit],
  ])
    for (const button of $(id).querySelectorAll('button'))
      button.setAttribute('aria-pressed', String(button.dataset.value === String(value)));
}
$('period').onclick = (event) => {
  if (!event.target.dataset.value) return;
  days = Number(event.target.dataset.value);
  markControls();
  void loadMovement();
};
$('units').onclick = (event) => {
  if (!event.target.dataset.value) return;
  unit = event.target.dataset.value;
  markControls();
  renderMovement();
};
$('chart').onclick = (event) => {
  const button = event.target.closest('[data-day]');
  if (!button) return;
  selectedDay = button.dataset.day;
  renderMovement();
  $('chart').querySelector(`[data-day="${selectedDay}"]`)?.focus();
};
markControls();

async function loadOrders() {
  $('orderOverview').textContent = pending;
  try {
    const counts = await Promise.all(
      orderStates.map(([state]) => {
        const query = supabase.from('customer_orders').select('id', { count: 'exact', head: true });
        return result(
          state === 'draft'
            ? query.or('status.eq.draft,status.is.null')
            : query.eq('status', state),
          'count',
        );
      }),
    );
    const total = counts.reduce((sum, count) => sum + count, 0);
    const links = orderStates.map(([state, label], index) =>
      metric(label, counts[index], 'orders.html?status=' + state),
    );
    $('orderOverview').innerHTML =
      `<p class="open-orders"><strong>${number.format(total)}</strong> طلبات مفتوحة</p>
      <div class="metrics">${links.join('')}</div>
      ${
        total
          ? `<div class="orders-distribution">${orderStates
              .map(([state, label], index) =>
                counts[index]
                  ? `<a href="orders.html?status=${state}" aria-label="${label}، ${counts[index]}" class="${state}" style="flex-grow:${counts[index]}"></a>`
                  : '',
              )
              .join('')}</div>`
          : ''
      }`;
    return true;
  } catch {
    $('orderOverview').textContent = failed;
    return false;
  }
}

async function loadOverview() {
  const tasks = {
    stock: stockAllowed && readStock(),
    audit:
      auditAllowed &&
      result(
        supabase.rpc('quantity_review_archive_list', {
          p_state: null,
          p_search: null,
          p_from: null,
          p_to: null,
          p_offset: 0,
          p_scope: 'active',
          p_book: null,
        }),
      ),
    finance:
      financeAllowed &&
      result(
        supabase
          .rpc('archive_finance_register', { p_scope: 'active' }, { count: 'exact', head: true })
          .select('id')
          .or('status.eq.pending,needs_reprice.eq.true'),
        'count',
      ),
    requests:
      requestsAllowed &&
      result(
        supabase
          .from('customer_requests')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        'count',
      ),
  };
  for (const id of ['stockOverview', 'accountingOverview', 'alerts']) $(id).textContent = pending;
  const entries = Object.entries(tasks).filter(([, task]) => task);
  const responses = await Promise.allSettled(entries.map(([, task]) => task));
  const data = Object.fromEntries(entries.map(([key], index) => [key, responses[index].value]));
  const alerts = [];
  const extra = [];
  const errors = [];
  if (stockAllowed) {
    if (data.stock) {
      const active = data.stock.rows.filter((row) => row.is_active);
      const { items, rolls } = stockTotals(active);
      $('stockOverview').innerHTML =
        metric('المواد النشطة', items, 'inventory.html?scope=active') +
        metric('رصيد الأثواب', rolls, 'inventory.html?scope=active');
      for (const [filter, label, critical] of [
        ['negative', 'المواد ذات الرصيد السالب', true],
        ['shortage', 'عجز المخزون عن الطلبات', true],
        ['zero_rolls', 'نفاد الأثواب', false],
        ['low_stock', 'الرصيد المنخفض', false],
      ]) {
        const count = active.filter((row) => stockMatches(row, filter, 10)).length;
        if (count)
          (critical ? alerts : extra).push(
            alertRow(
              label,
              count,
              `inventory.html?filter=${filter}&threshold=10&scope=active`,
              critical,
            ),
          );
      }
    } else {
      $('stockOverview').textContent = failed;
      errors.push('تنبيهات المخزون');
    }
  }
  $('accountingOverview').innerHTML = [
    auditAllowed
      ? metric('تحتاج تدقيق الكميات', data.audit?.pending, 'invoice-audit.html?state=pending')
      : '',
    financeAllowed
      ? metric('تحتاج تسعيرًا', data.finance, 'finance-invoices.html?status=pricing')
      : '',
  ].join('');
  if (data.audit?.correction)
    alerts.push(
      alertRow(
        'فواتير تحتاج تصحيحًا',
        data.audit.correction,
        'invoice-audit.html?state=correction',
      ),
    );
  if (data.requests)
    alerts.push(
      alertRow(
        'طلبات إضافة الزبائن بانتظار الاعتماد',
        data.requests,
        'customers.html#requestList',
        false,
      ),
    );
  if (auditAllowed && !data.audit) errors.push('تنبيهات التدقيق');
  if (requestsAllowed && data.requests == null) errors.push('طلبات إضافة الزبائن');
  $('alerts').innerHTML =
    alerts.join('') +
    (extra.length ? `<details><summary>عرض المزيد</summary>${extra.join('')}</details>` : '') +
    (errors.length ? `<p class="critical">تعذر تحميل ${errors.join('، ')}.</p>` : '') +
    (!alerts.length && !extra.length && !errors.length ? '<p>لا توجد تنبيهات.</p>' : '');
  return responses.every(({ status }) => status === 'fulfilled');
}

async function refresh() {
  $('refreshDashboard').disabled = true;
  $('updatedAt').textContent = pending;
  const results = await Promise.all([
    loadOverview(),
    reportKinds.length ? loadMovement() : true,
    ordersAllowed ? loadOrders() : true,
  ]);
  const time = new Date().toLocaleTimeString('ar-EG', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit',
  });
  $('updatedAt').textContent = (results.every(Boolean) ? 'آخر تحديث ' : 'آخر محاولة تحديث ') + time;
  $('refreshDashboard').disabled = false;
}
$('refreshDashboard').onclick = refresh;
await refresh();
