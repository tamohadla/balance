import { cairoDay, formatMoney as money } from './core/format.js';
import { readAllRows } from './core/pagination.js';
import {
  receiptMethods,
  receiptNumber,
  defaultReceiptSeason,
  seasonOptions,
} from './finance-account.js';
import { cashEntryKinds, cashEntryNumber, cents } from './finance-ledger-model.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { canManage, canManagePage, explicitPages } from './permissions.js';
import { escapeHtml as esc } from './shared.js';

const { member } = await requireAccess();
const canRecord = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html')
  : canManage(member, 'finance_invoices');
const content = document.getElementById('finance-content');
const status = document.getElementById('finance-status');
const today = cairoDay();
const amountText = (value) => money((Number(value) || 0).toFixed(2));
const centsText = (value) => {
  const negative = value < 0n;
  const positive = negative ? -value : value;
  return money(
    `${negative ? '-' : ''}${positive / 100n}.${String(positive % 100n).padStart(2, '0')}`,
  );
};
const errors = {
  RECEIPT_INVALID: 'تحقق من العميل والتاريخ والمبلغ. لا يُقبل تاريخ في المستقبل.',
  CASH_ENTRY_INVALID: 'تحقق من الحساب والصندوق والتاريخ والمبلغ.',
  CASH_ENTRY_REASON: 'اكتب سبب الإلغاء.',
  CASH_ENTRY_ALREADY_VOIDED: 'الحركة ملغاة من قبل.',
  RECEIPT_REASON: 'اكتب سبب الإلغاء.',
  RECEIPT_ALREADY_VOIDED: 'السند ملغى من قبل.',
  RECEIPT_SAVED_UNALLOCATED: 'حُفظ السند، لكن لم يُربط بالموسم. اربطه من صفحة العميل.',
  FINANCE_INVALID_VALUES: 'اكتب المبلغ بالأرقام، بخانتين عشريتين على الأكثر.',
  CUSTOMER_MISSING: 'اختر العميل من القائمة.',
  FINANCE_FORBIDDEN: 'لا تملك صلاحية التسجيل في الحسابات.',
};
const errorText = (error) => {
  const code = Object.keys(errors).find((key) => String(error?.message || '').includes(key));
  return code ? errors[code] : 'تعذّر الحفظ. حاول مرة أخرى.';
};

let accounts = [];
let customers = [];
let seasons = [];
let receipts = [];
let entries = [];
let lines = [];
let pendingId = crypto.randomUUID();
let saving = false;

const accountName = (id) => accounts.find((account) => account.id === id)?.name || '—';
const customerName = (id) => customers.find((customer) => customer.id === id)?.name || 'عميل';
const cashAccounts = () => accounts.filter((account) => account.cash && !account.is_group);
const leafAccounts = (test) =>
  accounts.filter((account) => !account.is_group && account.active && test(account));
const systemAccount = (key) => accounts.find((account) => account.system_key === key);
const receiptAccount = (receipt) =>
  receipt.account_id ||
  systemAccount(
    receipt.method === 'transfer' ? 'bank' : receipt.method === 'cheque' ? 'cheques' : 'cash',
  )?.id;
const adjustmentGroups = () =>
  new Set(
    ['invoice_charges', 'invoice_discounts'].map((key) => systemAccount(key)?.id).filter(Boolean),
  );

async function readResult(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

function decimal(value) {
  const normalized = String(value || '')
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776))
    .replace('٫', '.')
    .replace(/,/g, '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized) || Number(normalized) <= 0)
    throw new Error('FINANCE_INVALID_VALUES');
  return Number(normalized);
}

const period = () => {
  const from = content.querySelector('[name="from"]').value || today;
  const to = content.querySelector('[name="to"]').value || from;
  return from <= to ? [from, to] : [to, from];
};

async function loadReference() {
  [accounts, customers, seasons] = await Promise.all([
    readAllRows(() => supabase.from('finance_accounts').select('*').order('code')),
    readAllRows(() =>
      supabase
        .rpc('finance_contact_directory')
        .select('id,name,brand_name')
        .eq('kind', 'customers')
        .order('name')
        .order('id'),
    ),
    readAllRows(() =>
      supabase
        .from('finance_season_summary')
        .select('id,party_id,name,starts_on,closed_at,balance')
        .is('closed_at', null)
        .order('starts_on')
        .order('id'),
    ),
  ]);
}

async function loadPeriod() {
  const [from, to] = period();
  const cashIds = [...cashAccounts().map(({ id }) => id), systemAccount('cheques')?.id].filter(
    Boolean,
  );
  [receipts, entries, lines] = await Promise.all([
    readAllRows(() =>
      supabase
        .from('finance_receipts')
        .select('*')
        .gte('receipt_date', from)
        .lte('receipt_date', to)
        .order('receipt_date')
        .order('number'),
    ),
    readAllRows(() =>
      supabase
        .from('finance_cash_entries')
        .select('*')
        .gte('entry_date', from)
        .lte('entry_date', to)
        .order('entry_date')
        .order('number'),
    ),
    readAllRows(() =>
      supabase
        .from('finance_journal')
        .select('entry_date,source,source_id,account_id,amount')
        .in('account_id', cashIds)
        .lte('entry_date', to)
        .order('entry_date')
        .order('source_id')
        .order('account_id'),
    ),
  ]);
}

function boxSummary() {
  const [from, to] = period();
  const boxes = [...cashAccounts(), systemAccount('cheques')].filter(Boolean);
  return boxes.map((box) => {
    const row = { box, opening: 0n, incoming: 0n, outgoing: 0n };
    for (const line of lines) {
      if (line.account_id !== box.id || line.entry_date > to) continue;
      const amount = cents(line.amount);
      if (line.entry_date < from) row.opening += amount;
      else if (amount > 0n) row.incoming += amount;
      else row.outgoing -= amount;
    }
    row.closing = row.opening + row.incoming - row.outgoing;
    return row;
  });
}

/** Receipts and cash entries of the period as one list of movements. */
function movements() {
  const rows = [
    ...receipts.map((receipt) => ({
      source: 'receipt',
      id: receipt.id,
      date: receipt.receipt_date,
      number: receiptNumber(receipt.number),
      order: receipt.created_at,
      type: `قبض · ${receiptMethods[receipt.method] || receipt.method}`,
      party: `<a href="finance-customers.html?customer=${encodeURIComponent(receipt.party_id)}#receipts">${esc(customerName(receipt.party_id))}</a>`,
      box: receiptAccount(receipt),
      incoming: receipt.amount,
      outgoing: null,
      note: [
        receipt.reference,
        receipt.bank,
        receipt.due_date && `استحقاق ${receipt.due_date}`,
        receipt.note,
      ]
        .filter(Boolean)
        .join(' · '),
      voided: receipt.voided_at,
      voidReason: receipt.void_reason,
      reviewed: receipt.reviewed_at,
      kind: 'receipt',
    })),
    ...entries.map((entry) => ({
      source: 'cash',
      id: entry.id,
      date: entry.entry_date,
      number: cashEntryNumber(entry),
      order: entry.created_at,
      type: cashEntryKinds[entry.kind],
      party: esc(
        entry.kind === 'transfer'
          ? `إلى ${accountName(entry.account_id)}`
          : accountName(entry.account_id),
      ),
      box: entry.cash_account_id,
      incoming: entry.kind === 'income' ? entry.amount : null,
      outgoing: entry.kind === 'income' ? null : entry.amount,
      note: [entry.reference, entry.note].filter(Boolean).join(' · '),
      voided: entry.voided_at,
      voidReason: entry.void_reason,
      reviewed: entry.reviewed_at,
      kind: entry.kind,
    })),
  ];
  return rows.sort(
    (a, b) => b.date.localeCompare(a.date) || String(b.order).localeCompare(String(a.order)),
  );
}

const options = (list, selected) =>
  list
    .map(
      (account) =>
        `<option value="${esc(account.id)}"${account.id === selected ? ' selected' : ''}>${esc(account.code)} · ${esc(account.name)}</option>`,
    )
    .join('');

function entryForm() {
  if (!canRecord) return '';
  return `<form id="journal-entry" class="entry-panel finance-journal-entry" novalidate>
    <h2>تسجيل حركة</h2>
    <div class="finance-form-grid">
      <label>النوع<select name="kind">
        <option value="receipt">قبض من عميل</option>
        ${Object.entries(cashEntryKinds)
          .map(([value, label]) => `<option value="${value}">${label}</option>`)
          .join('')}
      </select></label>
      <label>التاريخ<input type="date" name="date" value="${today}" max="${today}" required></label>
      <label data-for="receipt">العميل<input type="text" name="customer" list="journal-customers" autocomplete="off" placeholder="ابحث بالاسم"></label>
      <datalist id="journal-customers">${customers
        .map((customer) => `<option value="${esc(customerLabel(customer))}"></option>`)
        .join('')}</datalist>
      <label data-for="receipt">طريقة الدفع<select name="method">${Object.entries(receiptMethods)
        .map(([value, label]) => `<option value="${value}">${label}</option>`)
        .join('')}</select></label>
      <label data-for="receipt">تُحسب على موسم<select name="season"><option value="">الرصيد العام (بدون موسم)</option></select></label>
      <label data-for="expense income transfer" hidden><span data-account-label>الحساب</span><select name="account"></select></label>
      <label><span data-box-label>الصندوق</span><select name="box"></select></label>
      <label>المبلغ<input type="text" name="amount" inputmode="decimal" autocomplete="off" required></label>
      <label>المرجع<input type="text" name="reference" maxlength="80" placeholder="رقم الشيك أو الإيصال"></label>
      <label data-cheque-only hidden>البنك<input type="text" name="bank" maxlength="80"></label>
      <label data-cheque-only hidden>تاريخ الاستحقاق<input type="date" name="due"></label>
      <label class="finance-form-wide">البيان<input type="text" name="note" maxlength="300"></label>
    </div>
    <p id="journal-feedback" class="stock-message" role="status"></p>
    <div class="finance-actions"><button type="submit">حفظ والتالي</button></div>
  </form>`;
}

function syncForm() {
  const form = content.querySelector('#journal-entry');
  if (!form) return;
  const kind = form.kind.value;
  const method = form.method.value;
  for (const field of form.querySelectorAll('[data-for]'))
    field.hidden = !field.dataset.for.split(' ').includes(kind);
  for (const field of form.querySelectorAll('[data-cheque-only]'))
    field.hidden = kind !== 'receipt' || method !== 'cheque';
  const accountLabel = form.querySelector('[data-account-label]');
  const boxLabel = form.querySelector('[data-box-label]');
  const groups = adjustmentGroups();
  const previousAccount = form.account.value;
  if (kind === 'expense') {
    accountLabel.textContent = 'حساب المصروف';
    form.account.innerHTML = options(
      leafAccounts((account) => account.kind === 'expense'),
      previousAccount,
    );
  } else if (kind === 'income') {
    accountLabel.textContent = 'حساب الإيراد';
    form.account.innerHTML = options(
      leafAccounts(
        (account) =>
          account.kind === 'revenue' && !account.system_key && !groups.has(account.parent_id),
      ).concat(leafAccounts((account) => account.system_key === 'other_income')),
      previousAccount,
    );
  } else if (kind === 'transfer') {
    accountLabel.textContent = 'إلى';
    form.account.innerHTML = options(
      leafAccounts((account) => account.cash && account.id !== form.box.value),
      previousAccount,
    );
  }
  boxLabel.textContent = kind === 'transfer' ? 'من' : kind === 'receipt' ? 'يُقبض في' : 'الصندوق';
  const boxes =
    kind === 'receipt'
      ? leafAccounts((account) => account.cash || account.system_key === 'cheques')
      : leafAccounts((account) => account.cash);
  const preferred =
    kind === 'receipt'
      ? systemAccount(method === 'transfer' ? 'bank' : method === 'cheque' ? 'cheques' : 'cash')?.id
      : form.box.value || systemAccount('cash')?.id;
  form.box.innerHTML = options(boxes, form.box.dataset.touched ? form.box.value : preferred);
}

function syncSeasons() {
  const form = content.querySelector('#journal-entry');
  const customer = findCustomer(form.customer.value);
  const own = customer ? seasons.filter((season) => season.party_id === customer.id) : [];
  form.season.innerHTML = seasonOptions(own, defaultReceiptSeason(own));
}

// Names can repeat, so the brand tells same-named customers apart.
function customerLabel(customer) {
  const twins = customers.filter((other) => other.name === customer.name).length > 1;
  return twins && customer.brand_name ? `${customer.name} · ${customer.brand_name}` : customer.name;
}

function findCustomer(name) {
  const text = String(name || '').trim();
  return customers.find((customer) => customerLabel(customer) === text);
}

function renderBoxes() {
  return `<div class="finance-journal-boxes">${boxSummary()
    .map(
      (row) => `<div>
        <span>${esc(row.box.name)}</span>
        <strong><bdi>${esc(centsText(row.closing))}</bdi></strong>
        <dl>
          <div><dt>أول الفترة</dt><dd><bdi>${esc(centsText(row.opening))}</bdi></dd></div>
          <div><dt>داخل</dt><dd data-tone="in"><bdi>${esc(centsText(row.incoming))}</bdi></dd></div>
          <div><dt>خارج</dt><dd data-tone="out"><bdi>${esc(centsText(row.outgoing))}</bdi></dd></div>
        </dl>
      </div>`,
    )
    .join('')}</div>`;
}

function renderMovements() {
  const box = content.querySelector('[name="filter-box"]').value;
  const review = content.querySelector('[name="filter-review"]').value;
  const rows = movements().filter(
    (row) =>
      (!box || row.box === box) &&
      (!review || (review === 'pending' ? !row.reviewed && !row.voided : Boolean(row.reviewed))),
  );
  let incoming = 0n;
  let outgoing = 0n;
  for (const row of rows) {
    if (row.voided) continue;
    if (row.incoming != null) incoming += cents(row.incoming);
    if (row.outgoing != null) outgoing += cents(row.outgoing);
  }
  const target = content.querySelector('#journal-movements');
  if (!rows.length) {
    target.innerHTML = '<p class="entry-panel helper">لا توجد حركات في هذه الفترة.</p>';
    return;
  }
  target.innerHTML = `<div class="finance-table" tabindex="0"><table class="finance-journal-table">
    <thead><tr>
      <th scope="col">السند</th><th scope="col">التاريخ</th><th scope="col">النوع</th>
      <th scope="col">العميل أو الحساب</th><th scope="col">الصندوق</th>
      <th scope="col">داخل</th><th scope="col">خارج</th><th scope="col">البيان</th>
      <th scope="col">مراجعة</th>${canRecord ? '<th scope="col">إجراء</th>' : ''}
    </tr></thead>
    <tbody>${rows
      .map(
        (row) => `<tr${row.voided ? ' data-voided' : ''}>
        <td><bdi>${esc(row.number)}</bdi></td>
        <td><bdi>${esc(row.date)}</bdi></td>
        <td>${esc(row.type)}${row.voided ? ` <span class="finance-void-label">ملغى: ${esc(row.voidReason || '')}</span>` : ''}</td>
        <td>${row.party}</td>
        <td>${esc(accountName(row.box))}</td>
        <td>${row.incoming != null ? `<bdi>${esc(amountText(row.incoming))}</bdi>` : ''}</td>
        <td>${row.outgoing != null ? `<bdi>${esc(amountText(row.outgoing))}</bdi>` : ''}</td>
        <td>${esc(row.note || '')}</td>
        <td>${
          row.voided
            ? ''
            : `<input type="checkbox" aria-label="تمت مراجعة ${esc(row.number)}" data-review="${row.source}:${esc(row.id)}"${row.reviewed ? ' checked' : ''}${canRecord ? '' : ' disabled'}>`
        }</td>
        ${
          canRecord
            ? `<td>${row.voided ? '' : `<button type="button" class="secondary" data-void="${row.source}:${esc(row.id)}">إلغاء</button>`}</td>`
            : ''
        }
      </tr>`,
      )
      .join('')}</tbody>
    <tfoot><tr><th scope="row" colspan="5">المجموع</th>
      <td><bdi>${esc(centsText(incoming))}</bdi></td><td><bdi>${esc(centsText(outgoing))}</bdi></td>
      <td colspan="${canRecord ? 3 : 2}"></td></tr></tfoot>
  </table></div>`;
}

function render() {
  content.querySelector('#journal-boxes').innerHTML = renderBoxes();
  const filter = content.querySelector('[name="filter-box"]');
  const selected = filter.value;
  filter.innerHTML = `<option value="">كل الصناديق</option>${options(
    [...cashAccounts(), systemAccount('cheques')].filter(Boolean),
    selected,
  )}`;
  renderMovements();
}

function renderShell() {
  content.innerHTML = `<section class="finance-journal" aria-label="اليومية">
    <div class="finance-home-toolbar">
      <label>من<input type="date" name="from" value="${today}"></label>
      <label>إلى<input type="date" name="to" value="${today}"></label>
      <div class="finance-row-actions">
        <button type="button" class="secondary" data-day="-1">اليوم السابق</button>
        <button type="button" class="secondary" data-day="0">اليوم</button>
        <button type="button" class="secondary" data-day="1">اليوم التالي</button>
      </div>
    </div>
    <div id="journal-boxes"></div>
    ${entryForm()}
    <section class="entry-panel" aria-labelledby="journal-movements-title">
      <h2 id="journal-movements-title">الحركات</h2>
      <div class="finance-home-toolbar">
        <label>الصندوق<select name="filter-box"></select></label>
        <label>المراجعة<select name="filter-review">
          <option value="">الكل</option>
          <option value="pending">لم تُراجع</option>
          <option value="done">تمت مراجعتها</option>
        </select></label>
      </div>
      <div id="journal-movements"></div>
    </section>
  </section>
  <dialog id="journal-void" class="entry-dialog finance-dialog" aria-labelledby="journal-void-title">
    <form method="dialog" novalidate>
      <h2 id="journal-void-title">إلغاء الحركة</h2>
      <p class="helper">لا تُحذف الحركة. تبقى ظاهرة ملغاة مع السبب، ولا تدخل في الأرصدة.</p>
      <label>السبب<input type="text" name="reason" maxlength="200" required></label>
      <p class="stock-message error" role="status" hidden></p>
      <div class="finance-actions">
        <button type="submit" value="confirm">تأكيد الإلغاء</button>
        <button type="submit" value="cancel" class="secondary" formnovalidate>رجوع</button>
      </div>
    </form>
  </dialog>`;
  syncForm();
}

async function refresh() {
  try {
    await loadPeriod();
    render();
  } catch (error) {
    console.error(error);
    status.hidden = false;
    status.textContent = 'تعذّر تحميل الحركات.';
    status.classList.add('error');
  }
}

function shiftDay(offset) {
  const from = content.querySelector('[name="from"]');
  const to = content.querySelector('[name="to"]');
  const base = offset === 0 ? today : from.value || today;
  const day =
    offset === 0
      ? today
      : new Date(Date.parse(`${base}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  from.value = day;
  to.value = day;
  refresh();
}

async function save(form) {
  if (saving) return;
  const feedback = form.querySelector('#journal-feedback');
  feedback.classList.remove('error');
  saving = true;
  form.querySelector('[type="submit"]').disabled = true;
  try {
    const kind = form.kind.value;
    const amount = decimal(form.amount.value);
    const id = pendingId;
    if (kind === 'receipt') {
      const customer = findCustomer(form.customer.value);
      if (!customer) throw new Error('CUSTOMER_MISSING');
      const number = await readResult(
        supabase.rpc('record_finance_receipt', {
          p_id: id,
          p_party: customer.id,
          p_date: form.date.value,
          p_method: form.method.value,
          p_amount: amount,
          p_account: form.box.value || null,
          p_reference: form.reference.value.trim() || null,
          p_bank: form.method.value === 'cheque' ? form.bank.value.trim() || null : null,
          p_due_date: form.method.value === 'cheque' ? form.due.value || null : null,
          p_note: form.note.value.trim() || null,
        }),
      );
      if (form.season.value) {
        try {
          await readResult(
            supabase.rpc('set_finance_receipt_allocations', {
              p_receipt: id,
              p_allocations: [{ season: form.season.value, amount }],
            }),
          );
        } catch {
          throw new Error('RECEIPT_SAVED_UNALLOCATED');
        }
      }
      feedback.textContent = `حُفظ ${receiptNumber(number)} لـ ${customer.name}.`;
    } else {
      const number = await readResult(
        supabase.rpc('create_finance_cash_entry', {
          p_id: id,
          p_date: form.date.value,
          p_kind: kind,
          p_cash_account: form.box.value,
          p_account: form.account.value,
          p_amount: amount,
          p_reference: form.reference.value.trim() || null,
          p_note: form.note.value.trim() || null,
        }),
      );
      feedback.textContent = `حُفظ ${cashEntryNumber({ kind, number })}.`;
    }
    pendingId = crypto.randomUUID();
    for (const name of ['customer', 'amount', 'reference', 'bank', 'due', 'note'])
      form[name].value = '';
    syncSeasons();
    (kind === 'receipt' ? form.customer : form.amount).focus();
    await refresh();
  } catch (error) {
    if (String(error?.message).includes('RECEIPT_SAVED_UNALLOCATED')) {
      pendingId = crypto.randomUUID();
      await refresh();
    }
    feedback.textContent = errorText(error);
    feedback.classList.add('error');
  } finally {
    saving = false;
    form.querySelector('[type="submit"]').disabled = false;
  }
}

function askVoid(target) {
  const dialog = content.querySelector('#journal-void');
  const form = dialog.querySelector('form');
  const message = form.querySelector('.stock-message');
  form.reason.value = '';
  message.hidden = true;
  dialog.returnValue = '';
  dialog.showModal();
  // eslint-disable-next-line no-restricted-syntax -- each void replaces the previous movement handler
  form.onsubmit = async (event) => {
    if (event.submitter?.value !== 'confirm') return;
    event.preventDefault();
    const [source, id] = target.split(':');
    try {
      if (!form.reason.value.trim())
        throw new Error(source === 'receipt' ? 'RECEIPT_REASON' : 'CASH_ENTRY_REASON');
      await readResult(
        supabase.rpc(source === 'receipt' ? 'void_finance_receipt' : 'void_finance_cash_entry', {
          p_id: id,
          p_reason: form.reason.value.trim(),
        }),
      );
      dialog.close();
      await refresh();
    } catch (error) {
      message.textContent = errorText(error);
      message.hidden = false;
    }
  };
}

try {
  await loadReference();
  renderShell();
  await loadPeriod();
  status.hidden = true;
  render();
} catch (error) {
  console.error(error);
  status.textContent = 'تعذّر تحميل اليومية.';
  status.classList.add('error');
}

content.addEventListener('change', async (event) => {
  const { name } = event.target;
  if (['from', 'to'].includes(name)) await refresh();
  else if (['filter-box', 'filter-review'].includes(name)) renderMovements();
  else if (name === 'kind' || name === 'method') syncForm();
  else if (name === 'box') {
    event.target.dataset.touched = '1';
    if (event.target.form.kind.value === 'transfer') syncForm();
  } else if (name === 'customer') syncSeasons();
  else if (event.target.dataset.review) {
    const [source, id] = event.target.dataset.review.split(':');
    const checked = event.target.checked;
    try {
      await readResult(
        supabase.rpc('set_finance_reviewed', { p_source: source, p_id: id, p_reviewed: checked }),
      );
      const list = source === 'receipt' ? receipts : entries;
      const row = list.find((item) => item.id === id);
      if (row) row.reviewed_at = checked ? new Date().toISOString() : null;
    } catch (error) {
      event.target.checked = !checked;
      status.hidden = false;
      status.textContent = errorText(error);
      status.classList.add('error');
    }
  }
});
content.addEventListener('input', (event) => {
  if (event.target.name === 'customer') syncSeasons();
});
content.addEventListener('submit', (event) => {
  if (event.target.id !== 'journal-entry') return;
  event.preventDefault();
  save(event.target);
});
content.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.day != null) shiftDay(Number(button.dataset.day));
  else if (button.dataset.void) askVoid(button.dataset.void);
});
