import { requireAccess } from './auth-guard.js';
import { pageOption } from './page-catalog.js';
import { canAccessPage } from './permissions.js';

// Order follows the RTL reading direction in the finance section.
const pages = ['invoice-audit.html', 'finance-customers.html', 'finance-invoices.html'];
const nav = document.getElementById('finance-section-nav');
const { member } = await requireAccess();
const currentPage = location.pathname.split('/').pop();

for (const href of pages) {
  if (!canAccessPage(member, href)) continue;
  const link = document.createElement('a');
  link.href = href;
  link.textContent = pageOption(href)[1];
  if (href === currentPage) link.setAttribute('aria-current', 'page');
  nav.append(link);
}
nav.hidden = !nav.childElementCount;
