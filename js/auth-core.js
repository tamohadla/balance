// Shared, testable access checks. Database RLS remains the authority.
export const APP_PAGES = new Set([
  'index.html',
  'items.html',
  'item-groups.html',
  'image-preview.html',
  'inventory.html',
  'stock-sticker.html',
  'purchases.html',
  'sales.html',
  'purchases-review.html',
  'purchases-report.html',
  'purchases-report-preview.html',
  'purchases-report-test.html',
  'sales-review.html',
  'finance-home.html',
  'finance-journal.html',
  'finance-cheques.html',
  'finance-accounts.html',
  'finance-invoices.html',
  'invoice-audit.html',
  'finance-customers.html',
  'sales-report.html',
  'sales-report-preview.html',
  'sales-report-test.html',
  'preorders.html',
  'orders.html',
  'order-preview.html',
  'reconciliation.html',
  'adjustments.html',
  'color-names.html',
  'import-batches.html',
  'import-batch-details.html',
  'purchases-import-review.html',
  'sales-import-review.html',
  'users.html',
  'account.html',
  'operation-history.html',
  'archive.html',
  'customers.html',
  'customer-entry.html',
  'suppliers.html',
]);

export function safeNext(value, currentUrl) {
  const base = new URL('./', currentUrl);
  const fallback = new URL('index.html', base).href;
  try {
    const next = new URL(value || 'index.html', base);
    const name = next.pathname.slice(base.pathname.length);
    if (
      next.origin !== base.origin ||
      next.username ||
      next.password ||
      !next.pathname.startsWith(base.pathname) ||
      !APP_PAGES.has(name)
    )
      return fallback;
    next.hash = '';
    return next.href;
  } catch {
    return fallback;
  }
}

export async function checkAccess(client, { localSession = false } = {}) {
  // Local session is only a navigation hint. The membership query below is always
  // authenticated by Supabase and constrained by RLS; no role is trusted locally.
  const { data, error } = localSession
    ? await client.auth.getSession()
    : await client.auth.getUser();
  const user = localSession ? data?.session?.user : data?.user;
  if (error) {
    const expired =
      error.name === 'AuthSessionMissingError' ||
      [
        'session_not_found',
        'session_expired',
        'refresh_token_not_found',
        'refresh_token_already_used',
        'user_not_found',
        'user_banned',
        'bad_jwt',
      ].includes(error.code);
    return { ok: false, reason: expired ? 'expired' : 'unavailable' };
  }
  if (!user || user.is_anonymous) return { ok: false, reason: 'signin' };
  const result = await client
    .from('app_members')
    .select('user_id, display_name, role, is_active, permissions')
    .eq('user_id', user.id)
    .maybeSingle();
  if (result.error) return { ok: false, reason: 'unavailable' };
  const member = result.data;
  if (!member?.is_active || !['admin', 'viewer', 'assistant'].includes(member.role)) {
    return { ok: false, reason: 'access' };
  }
  return { ok: true, user, member };
}
