import { canManagePage } from './permissions.js';
import { supabase } from './supabase-client.js';
import { requireAccess } from './auth-guard.js';
import { allRows } from './stock-entries.js';
import { escapeHtml as esc } from './shared.js';
import { materialGroups, groupCounts, groupQuery } from './item-groups-model.js';
import { loadGroupOrder, reorderGroups } from './group-order.js';
const $ = (id) => document.getElementById(id),
  canWrite = canManagePage((await requireAccess()).member, 'item-groups.html');
let items = [],
  targets = [],
  moves = [],
  busy = false,
  loading = false,
  pending = null;
const mainLabel = (v) => v || 'دون مجموعة أساسية',
  subLabel = (v) => v || 'دون مجموعة فرعية';
function message(text, error = false) {
  $('groupsMsg').textContent = text;
  $('groupsMsg').dataset.error = String(error);
}
function counts(rows) {
  const c = groupCounts(rows);
  return `${c.total} صنف ولون · ${c.active} نشط · ${c.inactive} موقوف`;
}
function buttons(group, level) {
  if (!canWrite) return '';
  const id = targets.push({ ...group, level }) - 1,
    c = groupCounts(group.items);
  return `<div class="group-buttons"><button type="button" data-group="${id}" data-active="true" ${!c.inactive ? 'disabled' : ''}>تشغيل ${level === 'main' ? 'المجموعة كاملة' : 'الفرعية'}</button><button type="button" class="pause" data-group="${id}" data-active="false" ${!c.active ? 'disabled' : ''}>إيقاف ${level === 'main' ? 'المجموعة كاملة' : 'الفرعية'}</button></div>`;
}
// Up/down buttons move a group within the full (unfiltered) list of its level.
function moveButtons(names, name, main, label) {
  if (!canWrite || name === null || (main === undefined && name === '')) return '';
  const index = names.indexOf(name ?? '');
  if (index < 0) return '';
  const button = (dir, text, title, disabled) => {
    const id = moves.push({ names, index, dir, main }) - 1;
    return `<button type="button" class="move-group" data-move="${id}" title="${title}" aria-label="${title} ${esc(label)}" ${disabled ? 'disabled' : ''}>${text}</button>`;
  };
  return `<div class="move-buttons">${button(-1, '↑', 'نقل للأعلى', index === 0)}${button(1, '↓', 'نقل للأسفل', index === names.length - 1)}</div>`;
}
function render() {
  targets = [];
  moves = [];
  const all = materialGroups(items),
    mainNames = all.map((g) => g.main ?? ''),
    subNames = new Map(all.map((g) => [g.main, g.subs.map((s) => s.sub ?? '')]));
  const q = $('groupSearch').value.trim().toLowerCase(),
    state = $('groupState').value;
  const match = (rows) => {
    const c = groupCounts(rows);
    return state === 'all' || (state === 'active' ? c.active > 0 : c.inactive > 0);
  };
  const groups = all
    .map((g) => ({
      ...g,
      subs: g.subs.filter(
        (s) =>
          (!q || `${mainLabel(g.main)} ${subLabel(s.sub)}`.toLowerCase().includes(q)) &&
          match(s.items),
      ),
    }))
    .filter((g) => g.subs.length);
  $('groupsSummary').textContent =
    `${groups.length} مجموعة أساسية معروضة · إجمالي المواد: ${counts(items)}`;
  $('materialGroups').innerHTML =
    groups
      .map(
        (g) =>
          `<section class="main-group"><header>${moveButtons(mainNames, g.main, undefined, mainLabel(g.main))}<div class="group-title"><h2>${esc(mainLabel(g.main))}<span class="group-badge">أساسية</span></h2><div class="group-counts">${counts(g.items)} · الإجراء يشمل جميع فروعها</div></div>${buttons(g, 'main')}</header><div class="sub-groups">${g.subs.map((s) => `<div class="sub-group">${g.main === null ? '' : moveButtons(subNames.get(g.main), s.sub, g.main, subLabel(s.sub))}<div class="group-title"><strong>${esc(subLabel(s.sub))}</strong><div class="group-counts">${counts(s.items)}</div></div>${buttons(s, 'sub')}</div>`).join('')}</div></section>`,
      )
      .join('') || '<div class="empty-groups">لا توجد مجموعات مطابقة للبحث والفلتر.</div>';
}
async function load() {
  if (loading) return false;
  loading = true;
  $('reloadGroups').disabled = true;
  try {
    await loadGroupOrder({ force: true });
    items = await allRows(() =>
      supabase.from('items').select('id,main_category,sub_category,is_active').order('id'),
    );
    render();
    return true;
  } catch (e) {
    message('تعذر تحميل المجموعات. أعد المحاولة. ' + (e.message || ''), true);
    return false;
  } finally {
    loading = false;
    $('reloadGroups').disabled = false;
  }
}
$('materialGroups').addEventListener('click', async (e) => {
  const m = e.target.closest('[data-move]');
  if (m) {
    if (busy || !canWrite) return;
    const { names, index, dir, main } = moves[Number(m.dataset.move)],
      order = [...names];
    [order[index], order[index + dir]] = [order[index + dir], order[index]];
    busy = true;
    $('materialGroups').setAttribute('aria-busy', 'true');
    try {
      await reorderGroups(main ?? null, order);
      render();
      message('تم حفظ الترتيب الجديد.');
    } catch (error) {
      message('تعذر حفظ الترتيب. حدّث الصفحة وأعد المحاولة. ' + (error.message || ''), true);
    } finally {
      busy = false;
      $('materialGroups').removeAttribute('aria-busy');
    }
    return;
  }
  const b = e.target.closest('[data-group]');
  if (!b || busy || !canWrite) return;
  const g = targets[Number(b.dataset.group)],
    active = b.dataset.active === 'true',
    c = groupCounts(g.items);
  pending = { main: g.main, sub: g.sub, level: g.level, active };
  $('confirmTitle').textContent = active ? 'تشغيل المجموعة' : 'إيقاف المجموعة';
  $('confirmDescription').textContent =
    g.level === 'main'
      ? `المجموعة الأساسية «${mainLabel(g.main)}» بكل مجموعاتها الفرعية.`
      : `المجموعة الفرعية «${subLabel(g.sub)}» ضمن «${mainLabel(g.main)}» فقط.`;
  $('confirmCount').textContent =
    `${active ? 'سيُشغّل' : 'سيُوقف'} ${active ? c.inactive : c.active} صنف ولون من أصل ${c.total}. العدد حسب آخر تحديث؛ يشمل التنفيذ الأصناف الموجودة وقت التأكيد.`;
  $('applyGroup').textContent = active ? 'تأكيد تشغيل الجميع' : 'تأكيد الإيقاف';
  $('confirmMsg').textContent = '';
  $('groupConfirm').showModal();
});
$('confirmGroupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pending || busy || !canWrite) return;
  busy = true;
  $('applyGroup').disabled = true;
  $('cancelGroup').disabled = true;
  const target = { ...pending };
  try {
    // One SQL UPDATE through PostgREST: all matching rows succeed or roll back together.
    const { data, error } = await groupQuery(
      supabase.from('items').update({ is_active: target.active }),
      target,
    ).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('لم يتم تعديل أي مادة. تحقق من الصلاحية أو حدّث المجموعات.');
    $('groupConfirm').close();
    pending = null;
    const refreshed = await load();
    if (refreshed)
      message(
        `تم ${target.active ? 'تشغيل' : 'إيقاف'} ${target.level === 'main' ? 'المجموعة الأساسية بجميع فروعها' : 'المجموعة الفرعية'} بنجاح.`,
      );
    else message('تم التعديل، لكن تعذر تحديث الأعداد. اضغط تحديث.', true);
  } catch (error) {
    $('confirmMsg').textContent =
      'تعذر التحقق من نتيجة التعديل. يمكنك إعادة نفس العملية بأمان أو تحديث الصفحة. ' +
      (error.message || '');
  } finally {
    busy = false;
    $('applyGroup').disabled = false;
    $('cancelGroup').disabled = false;
  }
});
$('groupConfirm').addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
$('cancelGroup').addEventListener('click', () => {
  if (!busy) $('groupConfirm').close();
});
$('reloadGroups').addEventListener('click', () => {
  if (!busy) load();
});
$('groupSearch').addEventListener('input', render);
$('groupState').addEventListener('change', render);
if (!canWrite)
  message('يمكنك مراجعة المجموعات. التشغيل والإيقاف متاحان للمستخدم المخوّل بإدارة المواد فقط.');
await load();
