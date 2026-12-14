import { applyPermissionUI } from './permission-ui.js';
import './image-viewer.js';
import './image-cache.js';
import './ui/latin-digits.js';
import { supabase } from './supabase-client.js';
import { requireAccess } from './auth-guard.js';
import { recordAuthEvent } from './auth-storage.js';
import { buildHeader } from './site-header.js';

const access = await requireAccess();
const logout = document.createElement('button');
logout.type = 'button';
logout.className = 'secondary';
logout.textContent = 'تسجيل الخروج';
logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) throw error;
    recordAuthEvent('logout');
    localStorage.removeItem('sales_prefill_from_order');
    location.replace(new URL('login.html?reason=signed-out', location.href).href);
  } catch {
    errorMessage.textContent = 'تعذر تسجيل الخروج. تحقق من الاتصال وأعد المحاولة.';
    logout.disabled = false;
  }
});
const errorMessage = buildHeader(access, logout);

applyPermissionUI(access.member);
