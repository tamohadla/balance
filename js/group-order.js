import { supabase } from './supabase-client.js';
import { setGroupOrder } from './group-order-model.js';
export { compareMain, compareSub, compareGroupRows } from './group-order-model.js';

let pending = null;
// Loads the stored group order once per page. A failure keeps alphabetical order.
export function loadGroupOrder({ force = false } = {}) {
  if (!pending || force)
    pending = supabase
      .from('item_group_order')
      .select('level,main_category,sub_category,position')
      .limit(10000)
      .then(({ data, error }) => {
        if (!error) setGroupOrder(data || []);
        return !error;
      })
      .catch(() => false);
  return pending;
}

export async function reorderGroups(main, names) {
  const { error } = await supabase.rpc('reorder_item_groups', {
    p_main: main ?? null,
    p_names: names,
  });
  if (error) throw error;
  await loadGroupOrder({ force: true });
}
