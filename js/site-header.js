import { canAccessPage, homePage, ROLE_LABELS } from './permissions.js';
import { PAGE_GROUPS } from './page-catalog.js';
const sections = [
  ['المخزون والمواد', 'stock', ['المواد', 'المخزون', 'التسويات']],
  ['العمليات التجارية', 'trade', ['المبيعات', 'المشتريات', 'الطلبات', 'العملاء والموردون']],
  ['إدارة الحسابات', 'wallet', ['الحسابات']],
  ['التقارير والأرشفة', 'chart', ['التقارير', 'الإدارة']],
  ['إدارة النظام', 'settings', ['أدوات واستيراد']],
];
const iconPaths = {
  home: 'M3 10l9-7 9 7v10H3z M9 20v-7h6v7',
  stock:
    'M12 2l5 3v6l-5 3-5-3V5z M7 5l5 3 5-3 M12 8v6 M7 10l-5 3v6l5 3 5-3 5 3 5-3v-6l-5-3 M2 13l5 3 5-3 5 3 5-3 M7 16v6 M17 16v6',
  chart: 'M3 17l6-6 4 2 8-9 M4 21v-2 M9 21v-6 M14 21v-4 M19 21V11',
  orders: 'M8 5H5v16h14V5h-3 M8 3h8v5H8z M8 12h8 M8 16h8',
  wallet: 'M21 9V5H5a2 2 0 000 4h16v12H5a2 2 0 01-2-2V7 M21 13h-6v4h6',
  trade: 'M3 7h18 M7 3L3 7l4 4 M21 17H3 M17 13l4 4-4 4',
  settings:
    'M10 3h4l1 3 3 1 3 3-2 2v3l-2 3-3 1-2 2-2-2-3-1-2-3v-3l-2-2 3-3 3-1z M15 12a3 3 0 11-6 0 3 3 0 016 0',
  profile: 'M20 21v-2a6 6 0 00-6-6h-4a6 6 0 00-6 6v2 M16 7a4 4 0 11-8 0 4 4 0 018 0',
  menu: 'M4 8h16 M4 15h10',
  close: 'M6 6l12 12 M18 6L6 18',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'site-nav__icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', iconPaths[name]);
  svg.append(path);
  return svg;
}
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
  top.dir = 'ltr';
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
  const toggle = el('button', 'site-action site-menu-toggle');
  toggle.append(icon('menu'));
  toggle.setAttribute('aria-label', 'الأقسام');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'site-navigation');
  const profile = el('button', 'site-action site-profile-toggle');
  profile.append(icon('profile'));
  profile.setAttribute('title', 'حساب المستخدم');
  profile.type = 'button';
  profile.setAttribute('aria-label', 'حسابي');
  profile.setAttribute('aria-expanded', 'false');
  actions.id = 'site-account-menu';
  actions.dir = 'rtl';
  profile.setAttribute('aria-controls', actions.id);
  actions.hidden = true;
  profile.addEventListener('click', () => {
    actions.hidden = !actions.hidden;
    if (!actions.hidden) {
      setNavigationOpen(false);
    }
    profile.setAttribute('aria-expanded', String(!actions.hidden));
  });
  const sidebarUser = user.cloneNode(true);
  sidebarUser.classList.add('sidebar-user');
  profile.append(sidebarUser);
  const fold = el('button', 'site-action sidebar-toggle');
  fold.type = 'button';
  fold.append(icon('menu'));
  fold.setAttribute('aria-controls', 'site-navigation');
  const setCompact = (compact) => {
    header.classList.toggle('is-compact', compact);
    fold.title = compact ? 'توسيع القائمة' : 'طي القائمة';
    fold.setAttribute('aria-label', fold.title);
    fold.setAttribute('aria-expanded', String(!compact));
  };
  const compactKey = 'balance.desktop.sidebar.compact';
  try {
    setCompact(sessionStorage.getItem(compactKey) === '1');
  } catch {
    setCompact(false);
  }
  fold.addEventListener('click', () => {
    closeMenus();
    const compact = !header.classList.contains('is-compact');
    setCompact(compact);
    try {
      sessionStorage.setItem(compactKey, compact ? '1' : '0');
    } catch {
      // Folding still works on this page when storage is unavailable.
    }
  });
  top.append(brand, toggle, fold, profile, actions);
  const wrap = el('div', 'site-header__nav-wrap'),
    nav = el('nav', 'site-nav');
  wrap.id = 'site-navigation';
  nav.setAttribute('aria-label', 'التنقل الرئيسي');
  const setNavigationOpen = (open) => {
    if (wrap.classList.contains('is-open') === open) return;
    wrap.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.replaceChildren(icon(open ? 'close' : 'menu'));
  };
  toggle.addEventListener('click', () => {
    setNavigationOpen(!wrap.classList.contains('is-open'));
    actions.hidden = true;
    profile.setAttribute('aria-expanded', 'false');
  });
  nav.append(el('h2', 'site-nav__title', 'أقسام النظام'));
  for (const [title, symbol, categories] of sections) {
    const links = categories
      .flatMap((category) => PAGE_GROUPS.find(([name]) => name === category)[2])
      .filter(
        ([href, , , , inMenu]) =>
          canAccessPage(access.member, href) &&
          (inMenu || ['sales-report.html', 'purchases-report.html'].includes(href)),
      );
    if (!links.length) continue;
    const details = el('details');
    const summary = el('summary'),
      menu = el('div', 'site-nav__menu');
    summary.append(icon(symbol), el('span', '', title));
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
  // Same condition as the sidebar layout in css/layout.css and the pages' desktop.css link.
  const sidebarLayout = matchMedia('screen and (min-width: 1200px)');
  const closeMenus = ({ keepSidebarGroups = false } = {}) => {
    if (!actions.hidden) {
      actions.hidden = true;
      profile.setAttribute('aria-expanded', 'false');
    }
    setNavigationOpen(false);
    if (keepSidebarGroups && sidebarLayout.matches) return;
    header.querySelectorAll('details[open]').forEach((details) => {
      details.open = false;
    });
  };
  header.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const opener = actions.hidden ? (fold.offsetWidth ? fold : toggle) : profile;
      closeMenus();
      opener.focus();
    }
  });
  // A click in the page closes the account menu and the mobile menu. The desktop
  // sidebar is always visible, so its open groups stay as the user left them.
  document.addEventListener('click', (event) => {
    if (!event.composedPath().includes(header)) closeMenus({ keepSidebarGroups: true });
  });
  const quick = el('nav', 'site-quick-nav');
  quick.setAttribute('aria-label', 'اختصارات التنقل');
  const firstAllowed = (routes) => routes.find((href) => canAccessPage(access.member, href));
  const shortcuts = [
    [canAccessPage(access.member, 'index.html') ? 'index.html' : null, 'الرئيسية', 'home'],
    ['inventory.html', 'المخزون', 'stock'],
    [reportHome, 'التقارير', 'chart'],
    [firstAllowed(['orders.html', 'preorders.html']), 'الطلبات', 'orders'],
    [
      firstAllowed([
        'finance-home.html',
        'finance-invoices.html',
        'invoice-audit.html',
        'finance-customers.html',
      ]),
      'الحسابات',
      'wallet',
    ],
  ];
  for (const [href, label, symbol] of shortcuts) {
    if (!href || !canAccessPage(access.member, href)) continue;
    const a = link(href, '', 'site-nav__link');
    a.append(icon(symbol), el('span', '', label));
    if (
      (label === 'التقارير' && ['sales-report.html', 'purchases-report.html'].includes(page)) ||
      (label === 'الطلبات' && ['orders.html', 'preorders.html'].includes(page)) ||
      (label === 'الحسابات' &&
        [
          'finance-home.html',
          'finance-invoices.html',
          'invoice-audit.html',
          'finance-customers.html',
          'finance-journal.html',
          'finance-cheques.html',
          'finance-accounts.html',
        ].includes(page))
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
    .site-header .site-menu-toggle {display:inline-flex;grid-column:3;grid-row:1;width:44px;height:44px}
    .site-header .site-profile-toggle {grid-column:1;grid-row:1;width:44px;height:44px;border-radius:50%;background:#eef5f5}
    .site-header .site-header__account {position:absolute;top:100%;left:12px;width:min(280px,90vw);padding:12px;background:white;border:1px solid var(--ui-line);border-radius:12px;box-shadow:0 8px 24px #18344022;z-index:5;display:grid}
    .site-header .site-header__account[hidden] {display:none}
    .site-header .site-quick-nav {display:flex;max-width:1400px;margin:auto;border-top:1px solid #eef2f4}
    .site-header .site-quick-nav a {flex:1;min-width:0;flex-direction:column;gap:4px;padding:8px 2px;border-radius:0;font-size:12px;border-bottom:3px solid transparent}
    .site-header .site-quick-nav a[aria-current=page] {border-bottom-color:var(--ui-accent)}
    .site-header .site-header__nav-wrap {display:none;position:absolute;inset-inline:0;top:100%;max-height:65vh;overflow:auto;box-shadow:0 12px 24px #18344022}
    .site-header .site-header__nav-wrap.is-open {display:block}
    .site-header .site-nav {display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:16px}
    .site-header .site-nav__title {grid-column:1/-1;margin:0 0 4px;font-size:16px}
    .site-header svg.site-nav__icon {width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
    .site-header .site-action svg {width:22px;height:22px}
    .site-header .site-nav__menu .site-nav__link {white-space:normal}
    .site-header .site-nav__menu {position:static;box-shadow:none;min-width:0;border:0}
    .site-header .site-nav summary {display:flex;background:#eff4f3;color:var(--ui-ink);white-space:normal}
    .site-header .site-nav summary::after {margin-inline-start:auto}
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
