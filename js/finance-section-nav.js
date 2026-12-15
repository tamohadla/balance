import { requireAccess } from './auth-guard.js';
import { PAGE_GROUPS } from './page-catalog.js';
import { canAccessPage } from './permissions.js';

// Order follows the RTL reading direction in the finance section.
const pages = [
  'finance-home.html',
  'finance-journal.html',
  'finance-cheques.html',
  'invoice-audit.html',
  'finance-customers.html',
  'finance-invoices.html',
  'finance-accounts.html',
];
const nav = document.getElementById('finance-section-nav');
const { member } = await requireAccess();
const currentPage = location.pathname.split('/').pop();
// The home page has no permission key of its own, so labels come from every page row.
const labels = new Map(
  PAGE_GROUPS.flatMap(([, , rows]) => rows.map(([href, label]) => [href, label])),
);

for (const href of pages) {
  if (!canAccessPage(member, href)) continue;
  const link = document.createElement('a');
  link.href = href;
  link.textContent = labels.get(href);
  if (href === currentPage) link.setAttribute('aria-current', 'page');
  nav.append(link);
}
nav.hidden = !nav.childElementCount;
// On a phone the tabs scroll sideways; keep the current one in view.
nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
