import { formatDate } from '../core/format.js';
import { supabase } from '../supabaseClient.js';

export function bindOriginalPicker(container, type, getParty, choose) {
  const input = container.querySelector('input');
  const results = container.querySelector('[data-results]');
  const status = container.querySelector('[role=status]');
  let version = 0;
  function clear() {
    version++;
    input.value = '';
    status.textContent = '';
    results.replaceChildren();
  }
  container.querySelector('button').onclick = async () => {
    const party = getParty();
    const query = input.value.trim();
    const attempt = ++version;
    results.replaceChildren();
    if (!query || !party) {
      status.textContent = 'اختر الطرف وأدخل رقم الفاتورة أو مرجعها للبحث.';
      return;
    }
    status.textContent = 'جارٍ البحث…';
    const { data, error } = await supabase.rpc(
      type === 'sale' ? 'find_original_sale' : 'search_return_original',
      {
        ...(type === 'sale' ? {} : { p_type: type }),
        p_party: party.id ?? null,
        p_cash: Boolean(party.cash),
        p_query: query,
      },
    );
    if (attempt !== version) return;
    status.textContent = error ? 'تعذر البحث.' : data.length ? '' : 'لا توجد فواتير مطابقة.';
    for (const row of data || []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = [
        row.sale_document?.number || row.id.slice(0, 8),
        row.note,
        row.sale_document?.day || formatDate(row.created_at),
      ]
        .filter(Boolean)
        .join(' · ');
      button.onclick = () => choose(row.id);
      results.append(button);
    }
  };
  input.oninput = () => {
    version++;
    results.replaceChildren();
    status.textContent = '';
  };
  return clear;
}
