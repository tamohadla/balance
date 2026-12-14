import { canAccessPage, homePage } from './permissions.js';
import { recordAuthEvent } from './auth-storage.js';
import { checkAccess, safeNext } from './auth-core.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const passwordMode =
  params.get('mode') === 'password' || ['recovery', 'invite'].includes(fragment.get('type'));
const next = safeNext(params.get('next'), location.href);
let busy = false;
function message(text, error = false) {
  $('authMessage').textContent = text;
  $('authMessage').toggleAttribute('data-error', error);
}
function setBusy(value) {
  busy = value;
  document.querySelectorAll('form button').forEach((button) => {
    button.disabled = value;
  });
}
function showPasswordForm() {
  $('loginForm').hidden = true;
  $('passwordForm').hidden = false;
  $('authTitle').textContent = 'تعيين كلمة المرور';
  $('authIntro').textContent = 'اختر كلمة مرور من 12 حرفًا على الأقل.';
}
function retry(reason = 'unavailable') {
  recordAuthEvent(reason);
  $('loginForm').hidden = true;
  $('retrySession').hidden = false;
  message(
    reason === 'storage'
      ? 'تعذّر حفظ الجلسة. اسمح للمتصفح بحفظ بيانات الموقع ثم أعد المحاولة.'
      : 'تعذّر التحقق من الجلسة. تحقق من الاتصال وأعد المحاولة.',
    true,
  );
}
$('retrySession').addEventListener('click', () => location.reload());
const { supabase, loginClient, finishLogin, hadSession, watchSharedSession } =
  await import('./supabase-raw.js').catch((error) => {
    retry(error.name === 'SecurityError' ? 'storage' : 'unavailable');
    throw error;
  });

async function enter(client, restore = false) {
  const access = await checkAccess(client, { localSession: restore });
  if (access.ok) {
    location.replace(
      canAccessPage(access.member, new URL(next).pathname.split('/').pop() + new URL(next).search)
        ? next
        : new URL(homePage(access.member), location.href).href,
    );
    return;
  }
  if (access.reason === 'unavailable') return retry();
  recordAuthEvent(access.reason);
  if (access.reason === 'access') {
    message('الحساب غير مفعّل للوصول إلى النظام. تواصل مع مسؤول النظام.', true);
    await client.auth.signOut({ scope: 'local' });
  } else {
    message('انتهت الجلسة أو لم تعد صالحة. سجّل الدخول مجددًا.', true);
  }
  $('loginForm').hidden = false;
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  setBusy(true);
  message('جارٍ تسجيل الدخول...');
  try {
    const remember = $('rememberMe').checked;
    const client = loginClient(remember);
    const { error } = await client.auth.signInWithPassword({
      email: $('email').value.trim(),
      password: $('password').value,
    });
    $('password').value = '';
    if (error) {
      message('تعذر تسجيل الدخول. تحقق من البريد وكلمة المرور أو حاول لاحقًا.', true);
      return;
    }
    finishLogin(remember);
    localStorage.removeItem('sales_prefill_from_order');
    $('loginForm').hidden = true;
    await enter(client);
  } catch (error) {
    $('password').value = '';
    retry(['SecurityError', 'QuotaExceededError'].includes(error.name) ? 'storage' : 'unavailable');
  } finally {
    setBusy(false);
  }
});
$('forgotPassword').addEventListener('click', async () => {
  if (busy) return;
  if (!$('email').reportValidity()) return;
  setBusy(true);
  try {
    const redirect = new URL('login.html', location.href);
    redirect.searchParams.set('mode', 'password');
    const { error } = await supabase.auth.resetPasswordForEmail($('email').value.trim(), {
      redirectTo: redirect.href,
    });
    if (error) throw error;
    message('إذا كان البريد مسجلًا، فستصلك رسالة لإعادة تعيين كلمة المرور.');
  } catch {
    message('تعذر إرسال الطلب الآن. حاول لاحقًا أو تواصل مع المسؤول.', true);
  } finally {
    setBusy(false);
  }
});
$('passwordForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const password = $('newPassword').value;
  if (password.length < 12 || password !== $('confirmPassword').value) {
    message('تأكد من تطابق كلمتي المرور وأن الطول 12 حرفًا على الأقل.', true);
    return;
  }
  setBusy(true);
  try {
    const { data, error: userError } = await supabase.auth.getUser();
    if (userError || !data?.user) {
      message('الرابط غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.', true);
      return;
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      message('تعذر حفظ كلمة المرور. استخدم كلمة أقوى أو اطلب رابطًا جديدًا.', true);
      return;
    }
    $('newPassword').value = '';
    $('confirmPassword').value = '';
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
    if (signOutError) throw signOutError;
    history.replaceState({}, '', new URL('login.html', location.href));
    $('passwordForm').hidden = true;
    $('loginForm').hidden = false;
    $('authTitle').textContent = 'تسجيل الدخول';
    $('authIntro').textContent = 'أدخل بيانات حسابك للوصول إلى المخزون.';
    message('تم حفظ كلمة المرور. يمكنك تسجيل الدخول الآن.');
  } catch {
    message('تعذر إكمال العملية. تحقق من الاتصال ثم حاول تسجيل الدخول.', true);
  } finally {
    setBusy(false);
  }
});

supabase.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') showPasswordForm();
});
const linkError = fragment.has('error') || params.has('error');
const reason = params.get('reason');
if (passwordMode) {
  showPasswordForm();
  message('');
} else if (!linkError && hadSession && reason !== 'signed-out') {
  setBusy(true);
  message('جارٍ استعادة جلسة الدخول…');
  try {
    await enter(supabase, true);
  } catch {
    retry();
  } finally {
    setBusy(false);
  }
} else {
  $('loginForm').hidden = false;
  message('');
  if (reason === 'access') message('الحساب غير مفعّل. تواصل مع مسؤول النظام.', true);
  if (reason === 'expired') message('انتهت الجلسة. سجّل الدخول مجددًا.', true);
}
if (linkError) message('الرابط غير صالح أو انتهت صلاحيته. اطلب رابطًا جديدًا.', true);
if (reason === 'signed-out') {
  const url = new URL(location.href);
  url.searchParams.delete('reason');
  history.replaceState({}, '', url);
}
if (!passwordMode && !linkError)
  watchSharedSession(() => {
    if (!busy) location.reload();
  });
