import { canAccessPage, homePage } from './permissions.js';
import { recordAuthEvent } from './auth-storage.js';
import { supabase, watchSharedSession } from './supabase-raw.js';
import { checkAccess, safeNext } from './auth-core.js';
import { createCheckLimiter } from './check-limiter.js';

let initialCheck;
// Pages are separate documents, so every navigation used to wait for a network
// membership query before showing anything. Within one tab, reuse the last
// verified membership for the same signed-in user to show the page at once, then
// verify it again in the background. This only affects what the page shows:
// database RLS still checks every query, and a revoked or changed membership is
// caught by the background check, which signs out or reloads the page.
const memberKey = 'balance.auth.member';
const memberMaxAge = 8 * 60 * 60 * 1000;
function rememberMember(user, member) {
  try {
    sessionStorage.setItem(memberKey, JSON.stringify({ userId: user.id, member, at: Date.now() }));
  } catch {
    // Without storage, every page simply waits for the full check.
  }
}
function forgetMember() {
  try {
    sessionStorage.removeItem(memberKey);
  } catch {
    // Nothing to forget.
  }
}
async function rememberedAccess() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(memberKey));
    if (!saved?.member || !(Date.now() - saved.at < memberMaxAge)) return null;
    // Reads the stored session; the network is used only when the token must be refreshed.
    const { data, error } = await supabase.auth.getSession();
    const user = data?.session?.user;
    if (error || !user || user.is_anonymous || user.id !== saved.userId) return null;
    return { ok: true, user, member: saved.member };
  } catch {
    return null;
  }
}
const currentPage = () => (location.pathname.split('/').pop() || 'index.html') + location.search;
function connectionUnavailable() {
  recordAuthEvent('unavailable');
  document.documentElement.setAttribute('data-auth-pending', '');
  const gate = document.getElementById('authGate');
  if (!gate) return;
  gate.replaceChildren(
    document.createTextNode('تعذر التحقق بسبب مشكلة في الاتصال. لم تُحذف جلسة دخولك. '),
  );
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'إعادة المحاولة';
  retry.addEventListener('click', () => {
    retry.disabled = true;
    location.reload();
  });
  gate.append(retry);
}

function leave(reason) {
  forgetMember();
  recordAuthEvent(reason);
  document.documentElement.setAttribute('data-auth-pending', '');
  const login = new URL('login.html', location.href);
  login.searchParams.set('next', safeNext(location.href, location.href));
  login.searchParams.set('reason', reason);
  location.replace(login.href);
}

export function requireAccess() {
  if (!initialCheck)
    initialCheck = (async () => {
      let access = await rememberedAccess();
      if (access) {
        if (!canAccessPage(access.member, currentPage())) access = null;
        else {
          document.documentElement.removeAttribute('data-auth-pending');
          // Verify on every page without blocking it, so a changed role or
          // permission is applied (by reload) as soon as the new page opens.
          setTimeout(recheck, 0);
          return access;
        }
      }
      try {
        access = await checkAccess(supabase, { localSession: true });
      } catch {
        access = { ok: false, reason: 'unavailable' };
      }
      if (!access.ok) {
        if (access.reason === 'unavailable') connectionUnavailable();
        else leave(access.reason);
        throw new Error('Access denied'); // Stop every importing page module.
      }
      if (!canAccessPage(access.member, currentPage())) {
        location.replace(new URL(homePage(access.member), location.href).href);
        throw new Error('Page access denied');
      }
      rememberMember(access.user, access.member);
      document.documentElement.removeAttribute('data-auth-pending');
      limiter.markChecked();
      return access;
    })();
  return initialCheck;
}

const limiter = createCheckLimiter(async () => {
  try {
    const access = await checkAccess(supabase, { localSession: true });
    if (!access.ok) {
      if (access.reason === 'unavailable') connectionUnavailable();
      else leave(access.reason);
    } else if (!canAccessPage(access.member, currentPage())) {
      location.replace(new URL(homePage(access.member), location.href).href);
    } else {
      rememberMember(access.user, access.member);
      if (JSON.stringify((await initialCheck).member) !== JSON.stringify(access.member)) {
        location.reload();
        return;
      }
      document.documentElement.removeAttribute('data-auth-pending');
    }
  } catch {
    connectionUnavailable();
  }
});
async function recheck() {
  if (document.hidden || navigator.onLine === false) return;
  // Never start a second check while initial module authorization is pending.
  if (!initialCheck) return;
  try {
    await initialCheck;
  } catch {
    return;
  }
  await limiter.run();
}

supabase.auth.onAuthStateChange((event) => {
  // Never await another Auth method while the SDK's auth lock is held.
  if (event === 'SIGNED_OUT') leave('signed-out');
  else if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') setTimeout(recheck, 0);
});
window.addEventListener('focus', recheck);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) recheck();
});
document.addEventListener('visibilitychange', recheck);

watchSharedSession(() => {
  document.documentElement.setAttribute('data-auth-pending', '');
  location.reload();
});
