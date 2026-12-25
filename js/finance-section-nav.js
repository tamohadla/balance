import { requireAccess } from './auth-guard.js';
import { PAGE_GROUPS } from './page-catalog.js';
import { canAccessPage } from './permissions.js';

// The same pages, labels and order as the accounts group of the main menu.
const pages = PAGE_GROUPS.find(([title]) => title === 'الحسابات')[2];
const nav = document.getElementById('finance-section-nav');
const { member } = await requireAccess();
const currentPage = location.pathname.split('/').pop();

for (const [href, label] of pages) {
  if (!canAccessPage(member, href)) continue;
  const link = document.createElement('a');
  link.href = href;
  link.textContent = label;
  if (href === currentPage) link.setAttribute('aria-current', 'page');
  nav.append(link);
}
nav.hidden = !nav.childElementCount;
// On a phone the tabs scroll sideways; keep the current one in view.
nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
