import { cairoDay, formatMoney as money } from './core/format.js';
import { readAllRows } from './core/pagination.js';
import { receiptNumber } from './finance-account.js';
import {
  chequeActions,
  chequeStatuses,
  chequeTotals,
  dueState,
  filterCheques,
  nextActions,
} from './finance-cheques-model.js';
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
const centsText = (value) => money(`${value / 100n}.${String(value % 100n).padStart(2, '0')}`);
const errors = {
  CHEQUE_STATUS: 'لا تسمح حالة الشيك الحالية بهذه الحركة. حدّث الصفحة.',
  CHEQUE_EVENT_INVALID: 'تحقق من التاريخ والحساب والمورد. لا يسبق التاريخ تاريخ آخر حركة.',
  CHEQUE_INVALID: 'الشيك غير موجود أو ملغى.',
  CHEQUE_NO_EVENTS: 'لا توجد حركة للتراجع عنها.',
  SUPPLIER_MISSING: 'اختر المورد من القائمة.',
  CUSTOMER_MISSING: 'اختر العميل من القائمة.',
  RECEIPT_INVALID: 'تحقق من العميل والتاريخ والمبلغ. لا يُقبل تاريخ في المستقبل.',
  FINANCE_INVALID_VALUES: 'اكتب المبلغ بالأرقام، بخانتين عشريتين على الأكثر.',
  FINANCE_FORBIDDEN: 'لا تملك صلاحية التسجيل في الحسابات.',
};
const errorText = (error) => {
  const code = Object.keys(errors).find((key) => String(error?.message || '').includes(key));
  return code ? errors[code] : 'تعذّر الحفظ. حاول مرة أخرى.';
};
const dueLabels = { overdue: 'تجاوز الاستحقاق', soon: 'يستحق قريبًا' };

let accounts = [];
let contacts = [];
let cheques = [];
let pendingId = crypto.randomUUID();

const contactName = (id) => contacts.find((contact) => contact.id === id)?.name || '—';
const accountName = (id) => accounts.find((account) => account.id === id)?.name || '—';
const cashAccounts = () =>
  accounts.filter((account) => account.cash && !account.is_group && account.active);
const suppliers = () => contacts.filter((contact) => contact.kind === 'suppliers');
const customers = () => contacts.filter((contact) => contact.kind !== 'suppliers');

async function readResult(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

async function loadReference() {
  [accounts, contacts] = await Promise.all([
    readAllRows(() => supabase.from('finance_accounts').select('*').order('code')),
    readAllRows(() =>
      supabase.rpc('finance_contact_directory').select('id,name,kind').order('name').order('id'),
    ),
  ]);
}

async function loadCheques() {
  cheques = await readAllRows(() =>
    supabase.from('finance_cheques').select('*').order('due_date').order('number'),
  );
}

function statusText(cheque) {
  const label = chequeStatuses[cheque.status] || cheque.status;
  const where =
    cheque.status === 'endorse'
      ? contactName(cheque.status_party_id)
      : cheque.status_account_id
        ? accountName(cheque.status_account_id)
        : '';
  return [label, where, cheque.status_date].filter(Boolean).join(' · ');
}

function renderTotals() {
  const totals = chequeTotals(cheques);
  const dueSoon = filterCheques(cheques, { status: 'open', due: 'soon', today });
  const dueAmount = dueSoon.reduce(
    (sum, cheque) => sum + BigInt(Math.round(Number(cheque.amount) * 100)),
    0n,
  );
  const card = (label, value, detail, tone = '') =>
    `<div${tone ? ` data-tone="${tone}"` : ''}><span>${esc(label)}</span><strong><bdi>${esc(value)}</bdi></strong><dl><div><dt>العدد</dt><dd>${esc(detail)}</dd></div></dl></div>`;
  return `<div class="finance-journal-boxes">
    ${card('في المحفظة', centsText(totals.portfolio.amount), `${totals.portfolio.count} شيك`)}
    ${card('مودعة بانتظار التحصيل', centsText(totals.deposit.amount), `${totals.deposit.count} شيك`)}
    ${card('مستحقة خلال 7 أيام أو متأخرة', centsText(dueAmount), `${dueSoon.length} شيك`)}
    ${card('مرتدة لم تُردّ', centsText(totals.bounce.amount), `${totals.bounce.count} شيك`, 'out')}
  </div>`;
}

function renderTable() {
  const form = content.querySelector('#cheque-filters');
  const search = form.search.value.trim().toLowerCase();
  const rows = filterCheques(cheques, {
    status: form.status.value,
    due: form.due.value,
    today,
  }).filter(
    (cheque) =>
      !search ||
      [contactName(cheque.party_id), cheque.reference, cheque.bank, receiptNumber(cheque.number)]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(search)),
  );
  const total = rows.reduce(
    (sum, cheque) => sum + BigInt(Math.round(Number(cheque.amount) * 100)),
    0n,
  );
  const target = content.querySelector('#cheque-list');
  if (!rows.length) {
    target.innerHTML = '<p class="entry-panel helper">لا توجد شيكات بهذه الشروط.</p>';
    return;
  }
  target.innerHTML = `<div class="finance-table" tabindex="0"><table class="finance-cheques-table">
    <thead><tr>
      <th scope="col">السند</th><th scope="col">الاستحقاق</th><th scope="col">العميل</th>
      <th scope="col">البنك والرقم</th><th scope="col">المبلغ</th><th scope="col">الحالة</th>
      <th scope="col">إجراء</th>
    </tr></thead>
    <tbody>${rows
      .map((cheque) => {
        const due = dueState(cheque, today);
        const actions = canRecord ? nextActions(cheque.status) : [];
        return `<tr data-cheque="${esc(cheque.id)}"${dueLabels[due] ? ` data-due="${due}"` : ''}>
        <td><button type="button" class="finance-link-button" data-history="${esc(cheque.id)}"><bdi>${esc(receiptNumber(cheque.number))}</bdi></button></td>
        <td><bdi>${esc(cheque.due_date || '—')}</bdi>${cheque.is_opening ? ' <span class="finance-due-label" data-opening>أول المدة</span>' : ''}${dueLabels[due] ? ` <span class="finance-due-label">${dueLabels[due]}</span>` : ''}</td>
        <td><a href="finance-customers.html?customer=${encodeURIComponent(cheque.party_id)}#receipts">${esc(contactName(cheque.party_id))}</a></td>
        <td>${esc([cheque.bank, cheque.reference].filter(Boolean).join(' · ') || '—')}</td>
        <td><bdi>${esc(amountText(cheque.amount))}</bdi></td>
        <td data-status="${esc(cheque.status)}">${esc(statusText(cheque))}</td>
        <td><div class="finance-row-actions">${actions
          .map(
            (action) =>
              `<button type="button" class="secondary" data-action="${action}" data-id="${esc(cheque.id)}">${chequeActions[action]}</button>`,
          )
          .join('')}${
          canRecord && Number(cheque.event_count) > 0
            ? `<button type="button" class="secondary" data-undo="${esc(cheque.id)}">تراجع عن آخر حركة</button>`
            : ''
        }</div></td>
      </tr>`;
      })
      .join('')}</tbody>
    <tfoot><tr><th scope="row" colspan="4">المجموع (${rows.length} شيك)</th>
      <td><bdi>${esc(centsText(total))}</bdi></td><td colspan="2"></td></tr></tfoot>
  </table></div>`;
}

function render() {
  content.querySelector('#cheque-totals').innerHTML = renderTotals();
  renderTable();
}

function renderShell() {
  content.innerHTML = `<section class="finance-cheques" aria-label="الشيكات">
    <p class="helper">كل شيك يُسجَّل كسند قبض من العميل يظهر هنا. تابِع إيداعه وتحصيله أو تظهيره لمورد أو ارتداده، وتُرحَّل القيود إلى الحسابات تلقائيًا.</p>
    <div id="cheque-totals"></div>
    ${canRecord ? '<div class="finance-actions"><button type="button" class="secondary" data-opening-cheque>إضافة شيك أول المدة</button></div>' : ''}
    <section class="entry-panel" aria-labelledby="cheque-list-title">
      <h2 id="cheque-list-title">قائمة الشيكات</h2>
      <form id="cheque-filters" class="finance-home-toolbar" role="search">
        <label>الحالة<select name="status">
          <option value="open">المفتوحة (محفظة ومودعة)</option>
          ${Object.entries(chequeStatuses)
            .map(([key, label]) => `<option value="${key}">${label}</option>`)
            .join('')}
          <option value="all">الكل</option>
        </select></label>
        <label>الاستحقاق<select name="due">
          <option value="">أي تاريخ</option>
          <option value="overdue">تجاوزت الاستحقاق</option>
          <option value="soon">خلال 7 أيام</option>
          <option value="month">خلال 30 يومًا</option>
        </select></label>
        <label>بحث<input type="search" name="search" placeholder="العميل أو رقم الشيك أو البنك"></label>
      </form>
      <p id="cheque-feedback" class="stock-message" role="status"></p>
      <div id="cheque-list"></div>
    </section>
  </section>
  <dialog id="cheque-action" class="entry-dialog finance-dialog" aria-labelledby="cheque-action-title">
    <form method="dialog" novalidate>
      <h2 id="cheque-action-title"></h2>
      <p class="helper" data-summary></p>
      <label>التاريخ<input type="date" name="date" required></label>
      <label data-field="account">الحساب<select name="account"></select></label>
      <label data-field="supplier">المورد<input type="text" name="supplier" list="cheque-suppliers" autocomplete="off"></label>
      <datalist id="cheque-suppliers"></datalist>
      <label>ملاحظة<input type="text" name="note" maxlength="300"></label>
      <p class="stock-message error" role="status" hidden></p>
      <div class="finance-actions">
        <button type="submit" value="confirm">حفظ</button>
        <button type="submit" value="cancel" class="secondary" formnovalidate>رجوع</button>
      </div>
    </form>
  </dialog>
  <dialog id="cheque-opening" class="entry-dialog finance-dialog" aria-labelledby="cheque-opening-title">
    <form method="dialog" novalidate>
      <h2 id="cheque-opening-title">شيك أول المدة</h2>
      <p class="helper">شيك استلمته قبل بدء التسجيل في النظام وما زال في يدك. يدخل حساب الشيكات مقابل أرصدة افتتاحية، ولا يغيّر رصيد العميل. إن ارتد لاحقًا يعود المبلغ على العميل.</p>
      <div class="finance-form-grid">
        <label>العميل<input type="text" name="customer" list="cheque-customers" autocomplete="off" required></label>
        <label>المبلغ<input type="text" name="amount" inputmode="decimal" autocomplete="off" required></label>
        <label>تاريخ البدء<input type="date" name="date" max="${today}" required></label>
        <label>تاريخ الاستحقاق<input type="date" name="due"></label>
        <label>رقم الشيك<input type="text" name="reference" maxlength="80"></label>
        <label>البنك<input type="text" name="bank" maxlength="80"></label>
        <label class="finance-form-wide">ملاحظة<input type="text" name="note" maxlength="300"></label>
      </div>
      <datalist id="cheque-customers"></datalist>
      <p class="stock-message" role="status"></p>
      <div class="finance-actions">
        <button type="submit" value="confirm">حفظ والتالي</button>
        <button type="submit" value="cancel" class="secondary" formnovalidate>إغلاق</button>
      </div>
    </form>
  </dialog>
  <dialog id="cheque-history" class="entry-dialog finance-dialog" aria-labelledby="cheque-history-title">
    <form method="dialog">
      <h2 id="cheque-history-title">سجل الشيك</h2>
      <div data-history-list></div>
      <div class="finance-actions"><button type="submit" class="secondary">إغلاق</button></div>
    </form>
  </dialog>`;
}

async function refresh() {
  await loadCheques();
  render();
}

const postings = {
  deposit: 'لا قيد. يبقى الشيك في حساب الشيكات حتى التحصيل.',
  collect: 'قيد: من حـ/ الحساب المختار إلى حـ/ شيكات تحت التحصيل.',
  endorse: 'قيد: من حـ/ ذمم الموردين (المورد) إلى حـ/ شيكات تحت التحصيل.',
  bounce:
    'قيد: من حـ/ ذمم العملاء (العميل) إلى حـ/ الشيكات، أو إلى حـ/ المورد إن كان مظهّرًا. يعود المبلغ على العميل وموسمه.',
  returned: 'لا قيد. يُسجَّل تسليم الشيك المرتد للعميل.',
};

function askAction(action, id) {
  const cheque = cheques.find((item) => item.id === id);
  if (!cheque) return;
  const dialog = content.querySelector('#cheque-action');
  const form = dialog.querySelector('form');
  const message = form.querySelector('.stock-message');
  const needsAccount = action === 'deposit' || action === 'collect';
  const needsSupplier = action === 'endorse';
  form.querySelector('h2').textContent =
    `${chequeActions[action]} · ${receiptNumber(cheque.number)}`;
  form.querySelector('[data-summary]').textContent =
    `${contactName(cheque.party_id)} · ${amountText(cheque.amount)} · ${postings[action]}`;
  form.date.value = today;
  form.date.min = cheque.status_date || cheque.receipt_date;
  form.note.value = '';
  form.supplier.value = '';
  form.querySelector('[data-field="account"]').hidden = !needsAccount;
  form.querySelector('[data-field="supplier"]').hidden = !needsSupplier;
  const bank = accounts.find((account) => account.system_key === 'bank')?.id;
  const selected = (action === 'collect' && cheque.status_account_id) || bank;
  form.account.innerHTML = cashAccounts()
    .map(
      (account) =>
        `<option value="${esc(account.id)}"${account.id === selected ? ' selected' : ''}>${esc(account.code)} · ${esc(account.name)}</option>`,
    )
    .join('');
  content.querySelector('#cheque-suppliers').innerHTML = suppliers()
    .map((supplier) => `<option value="${esc(supplier.name)}"></option>`)
    .join('');
  message.hidden = true;
  pendingId = crypto.randomUUID();
  dialog.returnValue = '';
  dialog.showModal();
  // eslint-disable-next-line no-restricted-syntax -- each action replaces the previous cheque handler
  form.onsubmit = async (event) => {
    if (event.submitter?.value !== 'confirm') return;
    event.preventDefault();
    try {
      let party = null;
      if (needsSupplier) {
        const name = form.supplier.value.trim();
        party = suppliers().find((supplier) => supplier.name === name)?.id;
        if (!party) throw new Error('SUPPLIER_MISSING');
      }
      await readResult(
        supabase.rpc('record_finance_cheque_event', {
          p_id: pendingId,
          p_receipt: cheque.id,
          p_kind: action,
          p_date: form.date.value,
          p_account: needsAccount ? form.account.value : null,
          p_party: party,
          p_note: form.note.value.trim() || null,
        }),
      );
      dialog.close();
      feedback(`تم: ${chequeActions[action]} ${receiptNumber(cheque.number)}.`);
      await refresh();
    } catch (error) {
      message.textContent = errorText(error);
      message.hidden = false;
    }
  };
}

function feedback(text, error = false) {
  const target = content.querySelector('#cheque-feedback');
  target.textContent = text;
  target.classList.toggle('error', error);
}

async function undo(id) {
  const cheque = cheques.find((item) => item.id === id);
  try {
    await readResult(supabase.rpc('undo_finance_cheque_event', { p_receipt: id }));
    feedback(`أُلغيت آخر حركة على ${receiptNumber(cheque.number)}.`);
    await refresh();
  } catch (error) {
    feedback(errorText(error), true);
  }
}

function amountValue(value) {
  const text = String(value || '')
    .trim()
    .replace(/,/g, '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text) || Number(text) <= 0)
    throw new Error('FINANCE_INVALID_VALUES');
  return Number(text);
}

function askOpeningCheque() {
  const dialog = content.querySelector('#cheque-opening');
  const form = dialog.querySelector('form');
  const message = form.querySelector('.stock-message');
  content.querySelector('#cheque-customers').innerHTML = customers()
    .map((customer) => `<option value="${esc(customer.name)}"></option>`)
    .join('');
  if (!form.date.value)
    form.date.value = cheques.find((cheque) => cheque.is_opening)?.receipt_date || today;
  message.textContent = '';
  message.classList.remove('error');
  pendingId = crypto.randomUUID();
  dialog.returnValue = '';
  dialog.showModal();
  // eslint-disable-next-line no-restricted-syntax -- the dialog keeps one handler for a run of cheques
  form.onsubmit = async (event) => {
    if (event.submitter?.value !== 'confirm') return;
    event.preventDefault();
    try {
      const name = form.customer.value.trim();
      const party = customers().find((customer) => customer.name === name)?.id;
      if (!party) throw new Error('CUSTOMER_MISSING');
      const number = await readResult(
        supabase.rpc('create_finance_opening_cheque', {
          p_id: pendingId,
          p_party: party,
          p_date: form.date.value,
          p_amount: amountValue(form.amount.value),
          p_reference: form.reference.value.trim() || null,
          p_bank: form.bank.value.trim() || null,
          p_due_date: form.due.value || null,
          p_note: form.note.value.trim() || null,
        }),
      );
      pendingId = crypto.randomUUID();
      message.textContent = `حُفظ الشيك ${receiptNumber(number)}. أدخل التالي.`;
      message.classList.remove('error');
      for (const field of ['customer', 'amount', 'due', 'reference', 'note'])
        form[field].value = '';
      form.customer.focus();
      await refresh();
    } catch (error) {
      message.textContent = errorText(error);
      message.classList.add('error');
    }
  };
}

async function showHistory(id) {
  const cheque = cheques.find((item) => item.id === id);
  const dialog = content.querySelector('#cheque-history');
  const list = dialog.querySelector('[data-history-list]');
  list.innerHTML = '<p class="helper">جارٍ التحميل…</p>';
  dialog.showModal();
  try {
    const events = await readAllRows(() =>
      supabase
        .from('finance_cheque_events')
        .select('id,seq,event_date,kind,account_id,party_id,note,voided_at')
        .eq('receipt_id', id)
        .order('seq'),
    );
    const rows = [
      `<li><bdi>${esc(cheque.receipt_date)}</bdi> · ${cheque.is_opening ? 'شيك أول المدة من' : 'استلام من'} ${esc(contactName(cheque.party_id))}</li>`,
      ...events.map(
        (event) =>
          `<li${event.voided_at ? ' data-voided' : ''}><bdi>${esc(event.event_date)}</bdi> · ${esc(
            [
              chequeActions[event.kind] || event.kind,
              event.account_id && accountName(event.account_id),
              event.party_id && contactName(event.party_id),
              event.note,
              event.voided_at && '(تم التراجع)',
            ]
              .filter(Boolean)
              .join(' · '),
          )}</li>`,
      ),
    ];
    list.innerHTML = `<ol class="finance-cheque-history">${rows.join('')}</ol>`;
  } catch (error) {
    console.error(error);
    list.innerHTML = '<p class="stock-message error">تعذّر تحميل السجل.</p>';
  }
}

try {
  await loadReference();
  renderShell();
  const params = new URLSearchParams(location.search);
  const filters = content.querySelector('#cheque-filters');
  if (params.get('status') && filters.status.querySelector(`[value="${params.get('status')}"]`))
    filters.status.value = params.get('status');
  if (params.get('due') && filters.due.querySelector(`[value="${params.get('due')}"]`))
    filters.due.value = params.get('due');
  await loadCheques();
  status.hidden = true;
  render();
} catch (error) {
  console.error(error);
  status.textContent = 'تعذّر تحميل الشيكات.';
  status.classList.add('error');
}

content.addEventListener('change', (event) => {
  if (event.target.closest('#cheque-filters')) renderTable();
});
content.addEventListener('input', (event) => {
  if (event.target.name === 'search') renderTable();
});
content.addEventListener('submit', (event) => {
  if (event.target.id === 'cheque-filters') event.preventDefault();
});
content.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.action) askAction(button.dataset.action, button.dataset.id);
  else if (button.dataset.undo) undo(button.dataset.undo);
  else if (button.dataset.history) showHistory(button.dataset.history);
  else if (button.hasAttribute('data-opening-cheque')) askOpeningCheque();
});
