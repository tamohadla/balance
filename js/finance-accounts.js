import { cairoDay, formatMoney as money } from './core/format.js';
import { readAllRows } from './core/pagination.js';
import { receiptNumber } from './finance-account.js';
import {
  accountBalances,
  accountStatement,
  accountTree,
  cashEntryNumber,
} from './finance-ledger-model.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { canManage, canManagePage, explicitPages } from './permissions.js';
import { escapeHtml as esc } from './shared.js';

const { member } = await requireAccess();
const canManageAccounts = explicitPages(member)
  ? canManagePage(member, 'finance-invoices.html')
  : canManage(member, 'finance_invoices');
const content = document.getElementById('finance-content');
const status = document.getElementById('finance-status');
const today = cairoDay();
const kinds = {
  asset: 'أصول',
  liability: 'خصوم',
  equity: 'حقوق ملكية',
  revenue: 'إيرادات',
  expense: 'مصاريف',
};
const sources = {
  opening: 'رصيد افتتاحي',
  invoice: 'فاتورة بيع',
  return: 'مرتجع مبيعات',
  receipt: 'سند قبض',
  expense: 'مصروف',
  income: 'إيراد آخر',
  transfer: 'تحويل',
};
const errors = {
  ACCOUNT_INVALID: 'تحقق من اسم الحساب. الحسابات الأساسية لا تُغلق.',
  ACCOUNT_EXISTS: 'يوجد حساب بهذا الاسم تحت نفس المجموعة.',
  FINANCE_FORBIDDEN: 'لا تملك صلاحية تعديل الحسابات.',
};

let accounts = [];
let lines = [];
let names = new Map();
let selected = null;

const centsMoney = (value) => {
  const positive = value < 0n ? -value : value;
  return money(`${positive / 100n}.${String(positive % 100n).padStart(2, '0')}`);
};
const side = (value) =>
  value === 0n ? centsMoney(0n) : `${centsMoney(value)} ${value > 0n ? 'مدين' : 'دائن'}`;

async function readResult(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

async function load() {
  [accounts, lines, names] = await Promise.all([
    readAllRows(() => supabase.from('finance_accounts').select('*').order('code')),
    readAllRows(() =>
      supabase
        .from('finance_journal')
        .select('entry_date,source,source_id,number,party_id,description,account_id,amount')
        .order('entry_date')
        .order('source_id')
        .order('account_id'),
    ),
    readAllRows(() =>
      supabase.rpc('finance_contact_directory').select('id,name').order('name').order('id'),
    ).then((rows) => new Map(rows.map((row) => [row.id, row.name]))),
  ]);
}

const period = () => {
  const from = content.querySelector('[name="from"]').value;
  const to = content.querySelector('[name="to"]').value;
  return from && to && from > to ? [to, from] : [from, to];
};

function documentNumber(line) {
  if (line.number == null) return '—';
  if (line.source === 'receipt') return receiptNumber(line.number);
  if (['expense', 'income', 'transfer'].includes(line.source))
    return cashEntryNumber({ kind: line.source, number: line.number });
  return line.number;
}

function documentLink(line) {
  const number = `<bdi>${esc(documentNumber(line))}</bdi>`;
  if (line.source === 'invoice' || line.source === 'return')
    return `<a href="finance-invoices.html?invoice=${encodeURIComponent(line.source_id)}">${number}</a>`;
  if (line.party_id && (line.source === 'receipt' || line.source === 'opening'))
    return `<a href="finance-customers.html?customer=${encodeURIComponent(line.party_id)}#statement">${number}</a>`;
  return number;
}

function renderTree() {
  const [from, to] = period();
  const totals = accountBalances(accounts, lines, from, to);
  const showEmpty = content.querySelector('[name="show-empty"]').checked;
  const rows = accountTree(accounts).filter((account) => {
    const row = totals.get(account.id);
    return (
      showEmpty || account.depth < 2 || account.is_group || row.opening || row.debit || row.credit
    );
  });
  let debit = 0n;
  let credit = 0n;
  for (const account of accounts) {
    if (account.parent_id) continue;
    debit += totals.get(account.id).debit;
    credit += totals.get(account.id).credit;
  }
  content.querySelector('#accounts-tree').innerHTML = `<div class="finance-table" tabindex="0">
    <table class="finance-accounts-table">
      <thead><tr>
        <th scope="col">الرمز</th><th scope="col">الحساب</th><th scope="col">رصيد أول الفترة</th>
        <th scope="col">مدين</th><th scope="col">دائن</th><th scope="col">الرصيد</th>
        ${canManageAccounts ? '<th scope="col">إجراء</th>' : ''}
      </tr></thead>
      <tbody>${rows
        .map((account) => {
          const row = totals.get(account.id);
          return `<tr data-depth="${account.depth}"${account.is_group ? ' data-group' : ''}${account.active ? '' : ' data-inactive'}${account.id === selected ? ' aria-current="true"' : ''}>
            <td><bdi>${esc(account.code)}</bdi></td>
            <td><button type="button" class="finance-link-button" data-account="${esc(account.id)}">${esc(account.name)}</button>${account.active ? '' : ' <span class="helper">(موقوف)</span>'}</td>
            <td><bdi>${esc(side(row.opening))}</bdi></td>
            <td><bdi>${esc(centsMoney(row.debit))}</bdi></td>
            <td><bdi>${esc(centsMoney(row.credit))}</bdi></td>
            <td><bdi>${esc(side(row.closing))}</bdi></td>
            ${
              canManageAccounts
                ? `<td><div class="finance-row-actions">${
                    account.is_group && account.active
                      ? `<button type="button" class="secondary" data-add="${esc(account.id)}">حساب فرعي</button>`
                      : ''
                  }${
                    account.parent_id
                      ? `<button type="button" class="secondary" data-edit="${esc(account.id)}">تعديل</button>`
                      : ''
                  }</div></td>`
                : ''
            }
          </tr>`;
        })
        .join('')}</tbody>
      <tfoot><tr><th scope="row" colspan="3">مجموع الحركة</th>
        <td><bdi>${esc(centsMoney(debit))}</bdi></td><td><bdi>${esc(centsMoney(credit))}</bdi></td>
        <td>${debit === credit ? 'متوازن' : '<span class="error">غير متوازن</span>'}</td>
        ${canManageAccounts ? '<td></td>' : ''}</tr></tfoot>
    </table></div>`;
}

function renderStatement() {
  const target = content.querySelector('#accounts-statement');
  const account = accounts.find(({ id }) => id === selected);
  if (!account) {
    target.innerHTML = '<p class="helper">اختر حسابًا من الدليل لعرض حركته وتفاصيله.</p>';
    return;
  }
  const [from, to] = period();
  const statement = accountStatement(accounts, lines, account.id, from, to);
  const parent = account.is_group;
  target.innerHTML = `<h2 id="accounts-statement-title">${esc(account.code)} · ${esc(account.name)}</h2>
    <p class="helper">${esc(kinds[account.kind])}${parent ? ' · مجموعة تشمل حساباتها الفرعية' : ''}</p>
    <dl class="finance-account-summary">
      <div><dt>رصيد أول الفترة</dt><dd><bdi>${esc(side(statement.opening))}</bdi></dd></div>
      <div><dt>عدد الحركات</dt><dd>${statement.rows.length}</dd></div>
      <div><dt>الرصيد</dt><dd><bdi>${esc(side(statement.closing))}</bdi></dd></div>
    </dl>
    ${
      statement.rows.length
        ? `<div class="finance-table" tabindex="0"><table>
      <thead><tr><th scope="col">التاريخ</th><th scope="col">المستند</th><th scope="col">النوع</th>
        ${parent ? '<th scope="col">الحساب</th>' : ''}<th scope="col">العميل أو البيان</th>
        <th scope="col">مدين</th><th scope="col">دائن</th><th scope="col">الرصيد</th></tr></thead>
      <tbody>${statement.rows
        .map(
          (row) => `<tr>
          <td><bdi>${esc(row.entry_date)}</bdi></td>
          <td>${documentLink(row)}</td>
          <td>${esc(sources[row.source] || row.source)}</td>
          ${parent ? `<td>${esc(accounts.find(({ id }) => id === row.account_id)?.name || '')}</td>` : ''}
          <td>${esc([row.party_id && names.get(row.party_id), row.description].filter(Boolean).join(' · ') || '—')}</td>
          <td>${row.cents > 0n ? `<bdi>${esc(centsMoney(row.cents))}</bdi>` : ''}</td>
          <td>${row.cents < 0n ? `<bdi>${esc(centsMoney(-row.cents))}</bdi>` : ''}</td>
          <td><bdi>${esc(side(row.balance))}</bdi></td>
        </tr>`,
        )
        .join('')}</tbody></table></div>`
        : '<p class="helper">لا توجد حركات على هذا الحساب في الفترة.</p>'
    }`;
}

function render() {
  renderTree();
  renderStatement();
}

function renderShell() {
  content.innerHTML = `<section class="finance-accounts" aria-label="دليل الحسابات">
    <div class="finance-home-toolbar">
      <label>من<input type="date" name="from" value="${today.slice(0, 4)}-01-01"></label>
      <label>إلى<input type="date" name="to" value="${today}"></label>
      <label class="finance-inline-check"><input type="checkbox" name="show-empty"> إظهار الحسابات بلا حركة</label>
      <p class="helper">القيود تُنشأ تلقائيًا من الفواتير المعتمدة وسندات القبض وحركات اليومية. كل نوع إضافة أو خصم على الفواتير له حساب فرعي خاص به.</p>
    </div>
    <div id="accounts-tree"></div>
    <section id="accounts-statement" class="entry-panel" aria-live="polite"></section>
  </section>
  <dialog id="account-edit" class="entry-dialog finance-dialog" aria-labelledby="account-edit-title">
    <form method="dialog" novalidate>
      <h2 id="account-edit-title"></h2>
      <label>اسم الحساب<input type="text" name="name" maxlength="80" required></label>
      <label class="finance-inline-check" data-active><input type="checkbox" name="active"> الحساب فعّال</label>
      <p class="stock-message error" role="status" hidden></p>
      <div class="finance-actions">
        <button type="submit" value="confirm">حفظ</button>
        <button type="submit" value="cancel" class="secondary" formnovalidate>رجوع</button>
      </div>
    </form>
  </dialog>`;
}

function openEditor(mode, account) {
  const dialog = content.querySelector('#account-edit');
  const form = dialog.querySelector('form');
  const message = form.querySelector('.stock-message');
  dialog.querySelector('#account-edit-title').textContent =
    mode === 'add' ? `حساب فرعي تحت ${account.name}` : `تعديل ${account.name}`;
  form.name.value = mode === 'add' ? '' : account.name;
  form.active.checked = mode === 'add' || account.active;
  form.querySelector('[data-active]').hidden = mode === 'add' || Boolean(account.system_key);
  message.hidden = true;
  dialog.showModal();
  // eslint-disable-next-line no-restricted-syntax -- each opened account replaces the previous handler
  form.onsubmit = async (event) => {
    if (event.submitter?.value !== 'confirm') return;
    event.preventDefault();
    try {
      const name = form.name.value.trim();
      if (!name) throw new Error('ACCOUNT_INVALID');
      const id = await readResult(
        mode === 'add'
          ? supabase.rpc('create_finance_account', { p_parent: account.id, p_name: name })
          : supabase.rpc('update_finance_account', {
              p_id: account.id,
              p_name: name,
              p_active: form.active.checked,
            }),
      );
      dialog.close();
      if (mode === 'add' && id) selected = id;
      await load();
      render();
    } catch (error) {
      const code = Object.keys(errors).find((key) => String(error?.message).includes(key));
      message.textContent = code ? errors[code] : 'تعذّر الحفظ. حاول مرة أخرى.';
      message.hidden = false;
    }
  };
}

try {
  await load();
  renderShell();
  status.hidden = true;
  selected = new URLSearchParams(location.search).get('account');
  render();
} catch (error) {
  console.error(error);
  status.textContent = 'تعذّر تحميل دليل الحسابات.';
  status.classList.add('error');
}

content.addEventListener('change', (event) => {
  if (['from', 'to', 'show-empty'].includes(event.target.name)) render();
});
content.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const account = (id) => accounts.find((item) => item.id === id);
  if (button.dataset.account) {
    selected = button.dataset.account;
    render();
    content.querySelector('#accounts-statement').scrollIntoView({ block: 'start' });
  } else if (button.dataset.add) openEditor('add', account(button.dataset.add));
  else if (button.dataset.edit) openEditor('edit', account(button.dataset.edit));
});
