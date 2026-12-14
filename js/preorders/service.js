import { readAllRows } from '../core/pagination.js';

/** Combine catalog summaries with pending quantities without mutating responses. */
export function catalogFromSummaries(materials, pendingLines) {
  const map = new Map(
    materials.map((item) => [
      item.id,
      {
        ...item,
        main_category: item.main_category?.trim() || 'غير مصنف',
        sub_category: item.sub_category?.trim() || '',
        balance_rolls: Number(item.balance_rolls || 0),
        pending_rolls: 0,
      },
    ]),
  );
  for (const line of pendingLines) {
    const item = map.get(line.item_id);
    if (item) item.pending_rolls += Number(line.qty_rolls || 0);
  }
  return map;
}

export function createCatalogService(supabase) {
  async function loadCatalog() {
    const [materials, pending] = await Promise.all([
      readAllRows(() =>
        supabase
          .from('inventory_balances')
          .select(
            'id, main_category, sub_category, item_name, color_code, color_name, image_path, is_active, balance_rolls, last_purchase_date, last_purchase_key',
          )
          .order('id'),
      ),
      readAllRows(() =>
        supabase
          .from('customer_order_lines')
          .select('id, item_id, qty_rolls, customer_orders!inner(status)')
          .in('customer_orders.status', ['draft', 'confirmed', 'pending_sale'])
          .order('id'),
      ),
    ]);
    return catalogFromSummaries(materials, pending);
  }
  /** The order being edited and its current lines; null when it does not exist. */
  async function loadOrderForEdit(id) {
    const [order, lines] = await Promise.all([
      supabase
        .from('customer_orders')
        .select('id, status, customer_name, customer_id, note')
        .eq('id', id)
        .maybeSingle(),
      supabase.from('customer_order_lines').select('item_id, qty_rolls').eq('order_id', id),
    ]);
    if (order.error) throw order.error;
    if (lines.error) throw lines.error;
    if (!order.data) return null;
    return {
      order: order.data,
      lines: lines.data.map((l) => ({ item_id: l.item_id, qty_rolls: Number(l.qty_rolls) })),
    };
  }
  /** Replaces the order's lines; the server refuses if they no longer match expected. */
  async function saveOrderLines(orderId, expected, lines) {
    const { error } = await supabase.rpc('update_order_lines', {
      p_order_id: orderId,
      p_expected: expected,
      p_lines: lines,
    });
    if (error) throw error;
  }
  return { loadCatalog, loadOrderForEdit, saveOrderLines };
}
