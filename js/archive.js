import { formatNumber } from './core/format.js';
import { requireAccess } from './auth-guard.js';
import { supabase } from './supabase-client.js';
import { escapeHtml as esc } from './shared.js';
const { member } = await requireAccess();
if (member.role !== 'admin') throw new Error('غير مسموح');
const $ = (id) => document.getElementById(id),
  form = $('archiveFilters');
const reasons = {
  eligible: 'مؤهلة',
  already_archived: 'مؤرشفة',
  invalid_date: 'تاريخ غير صالح — مراجعة يدوية',
  mixed_document: 'تسويات أو حركات مختلطة',
  return_link: 'مرتبطة بمرتجع',
  delivery_link: 'مرتبطة بتسليمات مضمومة',
  financial_or_review_link: 'اعتماد مالي أو تدقيق أو رقم محاسب',
  order_link: 'مرتبطة بطلب',
  pending_import: 'استيراد غير مكتمل',
};
const selected = new Set();
let filters = {},
  action = 'archive',
  offset = 0,
  historyOffset = 0,
  all = false,
  proof = null,
  version = 0,
  busy = false;
const fmt = (n) => formatNumber(n);
const summary = (s) =>
  `${s.groups} فاتورة كاملة · ${s.lines} بند · ${fmt(s.kg)} كغ · ${fmt(s.metres)} متر · ${fmt(s.rolls)} توب`;
async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}
function message(text) {
  $('archiveStatus').textContent = text;
}
function failure(e) {
  message(
    e.message?.includes('ARCHIVE_PREVIEW_CHANGED')
      ? 'تغيرت البيانات منذ المعاينة. أعد المعاينة قبل التنفيذ.'
      : e.message?.includes('ARCHIVE_REQUEST_CONFLICT')
        ? 'معرف الطلب مستخدم لعملية أخرى. أعد تجهيز المعاينة.'
        : 'تعذرت العملية: ' + e.message,
  );
}
function count() {
  $('selectionCount').textContent = all
    ? 'جميع الفواتير المطابقة المؤهلة محددة'
    : `${selected.size} فاتورة محددة`;
}
function readFilters() {
  return Object.fromEntries([...new FormData(form)].filter(([k, v]) => k !== 'action' && v));
}
async function list() {
  const v = ++version;
  try {
    message('جارٍ قراءة المرشحين…');
    const data = await rpc('archive_preview', {
      p_filters: filters,
      p_action: action,
      p_offset: offset,
    });
    if (v !== version) return;
    $('archiveRows').innerHTML = data.rows
      .map((row) => {
        const enabled = action === 'restore' || row.eligibility === 'eligible';
        return `<tr><td><input type="checkbox" data-group="${row.group_id}" aria-label="تحديد ${esc(row.group_id)}" ${enabled ? '' : 'disabled'} ${enabled && (all || selected.has(row.group_id)) ? 'checked' : ''}></td><td><a href="${row.kind === 'sale' ? 'sales' : 'purchases'}-review.html?group=${row.group_id}">${esc(row.party_name || row.group_id)}</a><br><small>${row.group_id}</small></td><td>${row.kind === 'sale' ? 'مبيعات' : 'مشتريات'}</td><td>${esc(row.first_day)} / ${esc(row.last_day)}</td><td>${row.line_count} بند · ${fmt(row.kg)} كغ · ${fmt(row.metres)} متر · ${fmt(row.rolls)} توب</td><td>${action === 'restore' ? 'مؤرشفة' : esc(reasons[row.eligibility] || row.eligibility)}</td></tr>`;
      })
      .join('');
    $('archivePage').textContent =
      `${offset / 50 + 1} / ${Math.max(1, Math.ceil(data.matching / 50))}`;
    $('archivePrev').disabled = offset === 0;
    $('archiveNext').disabled = offset + 50 >= data.matching;
    message(
      `المؤهل للعملية: ${summary(data.summary)}. الاستثناءات: ${
        Object.entries(data.excluded)
          .map(([k, n]) => `${reasons[k] || k}: ${n}`)
          .join('، ') || 'لا يوجد'
      }`,
    );
    count();
  } catch (e) {
    failure(e);
  }
}
async function history() {
  try {
    const data = await rpc('archive_history', {
      p_offset: historyOffset,
      p_group: $('historyGroup').value.trim() || null,
    });
    $('archiveSummary').textContent =
      `المؤرشف حاليًا: ${data.summary.sale || 0} مبيعات · ${data.summary.purchase || 0} مشتريات`;
    $('archiveBatches').innerHTML =
      '<table><thead><tr><th>الدفعة</th><th>المنفذ / التاريخ</th><th>السبب</th><th>نشط / إجمالي</th><th>استعادة</th></tr></thead><tbody>' +
      data.batches
        .map(
          (b) =>
            `<tr><td>${esc(b.label)}<br><small>${b.id}</small></td><td>${esc(b.actor_name)} / ${esc(b.created_at)}</td><td>${esc(b.reason)}</td><td>${b.active} / ${b.entries}</td><td><button class="secondary" data-batch="${b.id}" ${b.active ? '' : 'disabled'}>معاينة استعادة الدفعة</button></td></tr>`,
        )
        .join('') +
      '</tbody></table>';
    $('archiveEvents').innerHTML =
      '<table><thead><tr><th>التاريخ</th><th>المستخدم</th><th>المستند</th><th>العملية والسبب</th></tr></thead><tbody>' +
      data.events
        .map(
          (e) =>
            `<tr><td>${esc(e.created_at)}</td><td>${esc(e.actor_name)}</td><td>${esc(e.record_id)}</td><td>${e.action === 'archive' ? 'أرشفة' : 'استعادة'} · ${esc(e.after_data?.reason)}</td></tr>`,
        )
        .join('') +
      '</tbody></table>';
    $('historyPrev').disabled = historyOffset === 0;
    $('historyNext').disabled = data.events.length < 30 && data.batches.length < 30;
  } catch (e) {
    failure(e);
  }
}
form.addEventListener('submit', (e) => {
  e.preventDefault();
  filters = readFilters();
  action = form.elements.action.value;
  offset = 0;
  all = false;
  selected.clear();
  proof = null;
  list();
});
$('archiveRows').addEventListener('change', (e) => {
  const id = e.target.dataset.group;
  if (!id) return;
  if (all) {
    all = false;
    selected.clear();
    $('archiveRows')
      .querySelectorAll('input:checked')
      .forEach((x) => selected.add(x.dataset.group));
  }
  if (e.target.checked) selected.add(id);
  else selected.delete(id);
  count();
});
$('selectAll').addEventListener('click', () => {
  all = true;
  selected.clear();
  list();
});
$('clearSelection').addEventListener('click', () => {
  all = false;
  selected.clear();
  list();
});
$('archivePrev').addEventListener('click', () => {
  offset = Math.max(0, offset - 50);
  list();
});
$('archiveNext').addEventListener('click', () => {
  offset += 50;
  list();
});
$('archivePrepare').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  if (!all && !selected.size) {
    message('حدد الفواتير أولًا.');
    return;
  }
  try {
    const selection = { ...filters, ...(all ? {} : { ids: [...selected].sort() }) };
    const data = await rpc('archive_preview', {
      p_filters: selection,
      p_action: action,
      p_offset: 0,
    });
    if (!data.summary.groups) {
      message('لا يوجد مستند مؤهل.');
      return;
    }
    proof = {
      p_request: crypto.randomUUID(),
      p_filters: selection,
      p_action: action,
      p_token: data.token,
      p_label: e.target.elements.label.value.trim(),
      p_reason: e.target.elements.reason.value.trim(),
    };
    $('proofSummary').textContent =
      (action === 'archive' ? 'أرشفة: ' : 'استعادة: ') + summary(data.summary);
    $('proofExclusions').textContent =
      'الاستثناءات: ' +
      (Object.entries(data.excluded)
        .map(([k, n]) => `${reasons[k] || k}: ${n}`)
        .join('، ') || 'لا يوجد');
    $('proofReason').textContent = `${proof.p_label} · السبب: ${proof.p_reason}`;
    $('archiveConfirm').showModal();
  } catch (e2) {
    failure(e2);
  }
});
$('archiveCancel').addEventListener('click', () => $('archiveConfirm').close());
$('archiveExecute').addEventListener('click', async () => {
  if (!proof || busy) return;
  busy = true;
  $('archiveExecute').disabled = true;
  try {
    const result = await rpc('archive_apply', proof);
    $('archiveConfirm').close();
    proof = null;
    selected.clear();
    all = false;
    offset = 0;
    await list();
    await history();
    message(`تمت العملية على ${result.affected} مستند. لم تُنشأ أي حركة مخزنية.`);
  } catch (e) {
    $('archiveConfirm').close();
    failure(e);
  } finally {
    busy = false;
    $('archiveExecute').disabled = false;
  }
});
$('archiveBatches').addEventListener('click', (e) => {
  const id = e.target.closest('[data-batch]')?.dataset.batch;
  if (!id) return;
  form.reset();
  form.elements.action.value = 'restore';
  form.elements.before.value = '';
  form.elements.batch.value = id;
  filters = { batch: id };
  action = 'restore';
  all = true;
  selected.clear();
  offset = 0;
  list();
});
$('historySearch').addEventListener('click', () => {
  historyOffset = 0;
  history();
});
$('historyPrev').addEventListener('click', () => {
  historyOffset = Math.max(0, historyOffset - 30);
  history();
});
$('historyNext').addEventListener('click', () => {
  historyOffset += 30;
  history();
});
filters = readFilters();
await list();
await history();
