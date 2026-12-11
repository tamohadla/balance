import { canAccessPage, homePage, ROLE_LABELS } from './permissions.js';
import { PAGE_GROUPS } from './page-catalog.js';
const mainLinks = PAGE_GROUPS.filter(([, type]) => type === 'main').flatMap(([, , pages]) =>
  pages.filter(([, , , , nav]) => nav).map(([href, text, , , , , icon]) => [href, text, icon]),
);
const groups = PAGE_GROUPS.filter(([, type]) => type === 'group').map(([title, , pages]) => [
  title,
  pages.filter(([, , , , nav]) => nav).map(([href, text]) => [href, text]),
]);
export function buildHeader(access, logout) {
  const page = location.pathname.split('/').pop() || 'index.html';
  const current =
    new URLSearchParams(location.search).get('return') === '1' ? page + '?return=1' : page;
  // Put the unified reports entry immediately after Home. Reuse existing
  // section permissions, and support staff with only one report type.
  const reportHome = canAccessPage(access.member, 'sales-report.html')
    ? 'sales-report.html'
    : canAccessPage(access.member, 'purchases-report.html')
      ? 'purchases-report.html'
      : null;
  const visibleMainLinks = [
    mainLinks[0],
    ...(reportHome ? [[reportHome, 'التقارير', '▥']] : []),
    ...mainLinks.slice(1),
  ];

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const link = (href, text, cls) => {
    const a = el('a', cls, text);
    a.href = href;
    if (current === href) a.setAttribute('aria-current', 'page');
    return a;
  };
  const header = el('header', 'site-header');
  const top = el('div', 'site-header__top');
  const brand = link(homePage(access.member), '', 'site-brand');
  brand.setAttribute('aria-label', 'Balance — الرئيسية');
  brand.append(el('span', 'site-brand__mark', 'B'));
  const title = el('span');
  title.append(el('strong', '', 'BALANCE'), el('small', '', 'ADLATEX ERP'));
  brand.append(title);
  const actions = el('div', 'site-header__account');
  const user = el('span', 'site-user', access.member.display_name || access.user.email || 'حسابي');
  user.append(el('small', '', ROLE_LABELS[access.member.role]));
  actions.append(user, link('account.html', 'حسابي', 'site-action'));
  if (access.member.role === 'admin')
    actions.append(link('users.html', 'إدارة الحسابات', 'site-action'));
  logout.className = 'site-action site-action--logout';
  actions.append(logout);
  const toggle = el('button', 'site-action site-menu-toggle', '☰ الأقسام');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'site-navigation');
  const profile = el('button', 'site-action site-profile-toggle', '👤');
  profile.setAttribute('title', 'حساب المستخدم');
  profile.type = 'button';
  profile.setAttribute('aria-label', 'حسابي');
  profile.setAttribute('aria-expanded', 'false');
  actions.id = 'site-account-menu';
  profile.setAttribute('aria-controls', actions.id);
  actions.hidden = true;
  profile.addEventListener('click', () => {
    actions.hidden = !actions.hidden;
    if (!actions.hidden) {
      wrap.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    }
    profile.setAttribute('aria-expanded', String(!actions.hidden));
  });
  top.append(brand, toggle, profile, actions);
  const wrap = el('div', 'site-header__nav-wrap'),
    nav = el('nav', 'site-nav');
  wrap.id = 'site-navigation';
  nav.setAttribute('aria-label', 'التنقل الرئيسي');
  toggle.addEventListener('click', () => {
    const open = wrap.classList.toggle('is-open');
    actions.hidden = true;
    profile.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-expanded', String(open));
  });
  for (const [href, text, icon] of visibleMainLinks) {
    if (!canAccessPage(access.member, href)) continue;
    const a = link(href, '', 'site-nav__link');
    if (reportHome === href && ['sales-report.html', 'purchases-report.html'].includes(current)) {
      a.setAttribute('aria-current', 'page');
    }
    const i = el('span', 'site-nav__icon', icon);
    i.setAttribute('aria-hidden', 'true');
    a.append(i, el('span', '', text));
    nav.append(a);
  }
  for (const [title, allLinks] of groups) {
    const links = allLinks.filter(([href]) => canAccessPage(access.member, href));
    if (!links.length) continue;
    const details = el('details');
    const summary = el('summary', '', title),
      menu = el('div', 'site-nav__menu');
    for (const [href, text] of links) {
      menu.append(link(href, text, 'site-nav__link'));
      if (current === href) details.classList.add('has-current');
    }
    details.append(summary, menu);
    details.addEventListener('toggle', () => {
      if (details.open)
        nav.querySelectorAll('details').forEach((d) => {
          if (d !== details) d.open = false;
        });
    });
    nav.append(details);
  }
  const closeMenus = () => {
    actions.hidden = true;
    profile.setAttribute('aria-expanded', 'false');
    wrap.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    header.querySelectorAll('details[open]').forEach((details) => {
      details.open = false;
    });
  };
  header.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMenus();
      toggle.focus();
    }
  });
  document.addEventListener('click', (event) => {
    if (!header.contains(event.target)) closeMenus();
  });
  const quick = el('nav', 'site-quick-nav');
  quick.setAttribute('aria-label', 'اختصارات التنقل');
  const firstAllowed = (routes) => routes.find((href) => canAccessPage(access.member, href));
  const shortcuts = [
    [canAccessPage(access.member, 'index.html') ? 'index.html' : null, 'الرئيسية', '⌂'],
    ['inventory.html', 'المخزون', '▤'],
    [reportHome, 'التقارير', '▥'],
    [firstAllowed(['orders.html', 'preorders.html']), 'الطلبات', '☷'],
    [
      firstAllowed(['finance-invoices.html', 'invoice-audit.html', 'finance-customers.html']),
      'الحسابات',
      '▣',
    ],
  ];
  for (const [href, label, icon] of shortcuts) {
    if (!href || !canAccessPage(access.member, href)) continue;
    const a = link(href, '', 'site-nav__link');
    const symbol = el('span', 'site-nav__icon', icon);
    symbol.setAttribute('aria-hidden', 'true');
    a.append(symbol, el('span', '', label));
    if (
      (label === 'التقارير' && ['sales-report.html', 'purchases-report.html'].includes(page)) ||
      (label === 'الطلبات' && ['orders.html', 'preorders.html'].includes(page)) ||
      (label === 'الحسابات' &&
        ['finance-invoices.html', 'invoice-audit.html', 'finance-customers.html'].includes(page))
    )
      a.setAttribute('aria-current', 'page');
    quick.append(a);
  }
  wrap.append(nav);
  const style = el('style');
  style.textContent = `
    @media screen {html, body {overflow-x:clip}}
    .site-header {position:sticky;top:0}
    .site-header .site-header__top {position:relative;display:grid;grid-template-columns:44px 1fr 44px;align-items:center;gap:8px;padding:8px 14px}
    .site-header .site-brand {grid-column:2;grid-row:1;justify-self:center;gap:8px}
    .site-header .site-menu-toggle {display:inline-flex;grid-column:3;grid-row:1;font-size:0;width:44px;height:44px}
    .site-header .site-menu-toggle::before {content:'☰';font-size:22px}
    .site-header .site-profile-toggle {grid-column:1;grid-row:1;width:44px;height:44px;font-size:24px}
    .site-header .site-header__account {position:absolute;top:100%;inset-inline-start:12px;width:min(280px,90vw);padding:12px;background:white;border:1px solid var(--ui-line);border-radius:12px;box-shadow:0 8px 24px #18344022;z-index:5;display:grid}
    .site-header .site-header__account[hidden] {display:none}
    .site-header .site-quick-nav {display:flex;max-width:1400px;margin:auto;border-top:1px solid #eef2f4}
    .site-header .site-quick-nav a {flex:1;min-width:0;flex-direction:column;gap:4px;padding:8px 2px;border-radius:0;font-size:12px;border-bottom:3px solid transparent}
    .site-header .site-quick-nav a[aria-current=page] {border-bottom-color:var(--ui-accent)}
    .site-header .site-header__nav-wrap {display:none;position:absolute;inset-inline:0;top:100%;max-height:65vh;overflow:auto;box-shadow:0 12px 24px #18344022}
    .site-header .site-header__nav-wrap.is-open {display:block}
    .site-header .site-nav {display:grid;grid-template-columns:1fr;gap:4px}
    .site-header .site-nav__menu {position:static;box-shadow:none;min-width:0}
    .site-header .site-nav summary {display:flex}
    @media(min-width:761px){.site-header .site-nav {grid-template-columns:repeat(3,minmax(0,1fr));align-items:start}}
    @media(max-width:760px){.site-header .site-brand small{font-size:10px}.site-header .site-quick-nav a{font-size:11px}}
  `;
  header.append(style);
  const error = el('p', 'site-header__error');
  error.setAttribute('role', 'status');
  header.append(top, quick, wrap, error);
  document.body.prepend(header);
  document.querySelectorAll('nav.page-nav').forEach((n) => n.remove());
  return error;
}
