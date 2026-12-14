import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.1/+esm';
import { createSessionStorage, recordAuthEvent } from './auth-storage.js';

export const SUPABASE_URL = 'https://zgcwnshcafxrtucbmdck.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpnY3duc2hjYWZ4cnR1Y2JtZGNrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA4MzYyNTYsImV4cCI6MjA4NjQxMjI1Nn0.prIum7M0zHf_5093ofAl_ep3egXhM5mGr7zqvkRzn-w';

// Preserve Supabase's original key so existing sessions remain readable.
const key = 'sb-' + new URL(SUPABASE_URL).hostname.split('.')[0] + '-auth-token';
const authFlow = new URLSearchParams(location.hash.slice(1)).get('type');
const recovery =
  location.pathname.endsWith('/login.html') &&
  (new URLSearchParams(location.search).get('mode') === 'password' ||
    ['invite', 'recovery'].includes(authFlow));
// auth-js 2.102.1 treats only HTTP 502–504 as retryable. On refresh,
// other temporary server failures would erase the stored session.
async function sessionFetch(input, init) {
  const response = await fetch(input, init);
  if (
    !response.ok &&
    (input.url || String(input)) === SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token'
  ) {
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      return new Response(null, { status: 503 });
    }
    recordAuthEvent('refresh-rejected');
  }
  return response;
}

const clients = new Map();
function clientFor(mode) {
  if (!clients.has(mode)) {
    const options = createSessionStorage(
      localStorage,
      sessionStorage,
      mode === 'password' ? key + '-recovery' : key,
      mode !== 'local',
    );
    clients.set(
      mode,
      createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { fetch: sessionFetch },
        auth: {
          ...options,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: mode === 'password',
        },
      }),
    );
  }
  return clients.get(mode);
}

// A tab that selected a private session must not silently adopt another user's
// shared session after logout, expiry or revocation removes its private token.
const privateTabKey = 'balance.auth.privateTab';
const privateTab =
  sessionStorage.getItem(key) !== null || sessionStorage.getItem(privateTabKey) === '1';
if (privateTab) sessionStorage.setItem(privateTabKey, '1'); // Also migrate existing tab sessions.
export const hadSession = (privateTab ? sessionStorage : localStorage).getItem(key) !== null;
export const supabase = clientFor(recovery ? 'password' : privateTab ? 'tab' : 'local');

// Select a fixed store before signing in. A failed attempt cannot change the
// storage used by an existing client or its background refresh.
export function loginClient(remember) {
  const storage = remember ? localStorage : sessionStorage;
  const probe = 'balance.auth.probe';
  storage.setItem(probe, '1');
  storage.removeItem(probe);
  return clientFor(remember ? 'local' : 'tab');
}

export function finishLogin(remember) {
  if (remember) {
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(privateTabKey);
  } else sessionStorage.setItem(privateTabKey, '1');
  sessionStorage.removeItem('balance.auth.persistence');
}

export function watchSharedSession(onChange) {
  if (supabase !== clients.get('local')) return;
  window.addEventListener('storage', (event) => {
    if (event.storageArea !== localStorage || (event.key !== null && event.key !== key)) return;
    // Ordinary token rotation must not interrupt work on an open form.
    try {
      const before = JSON.parse(event.oldValue)?.user?.id;
      if (before && before === JSON.parse(event.newValue)?.user?.id) return;
    } catch {
      // Malformed or cleared storage also requires a fresh access check.
    }
    onChange();
  });
}

export { createClient };
