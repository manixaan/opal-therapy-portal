'use strict';

/**
 * The top menu (1 Jan 2027): tabs are grouped into Clients, Team, Money and
 * More. Regrouping must not change WHO sees a tab, and every listed tab must be
 * reachable. Runs the shell's own nav code in jsdom.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const HTML = fs.readFileSync(path.join(__dirname, '../../frontend/current/mockup_v3.html'), 'utf8');

const cut = (from, to) => HTML.slice(HTML.indexOf(from), HTML.indexOf(to, HTML.indexOf(from)));
const NAV = cut('<nav class="tabs"', '</nav>') + '</nav>';
const CODE = cut('var ROLE_NAV = {', '/* Admin purchasing queue') + cut('/* Open or close the nav menus.', '// ── Hook Scheduler mode into');

/** What each role could open before the regrouping, holding every delegated permission. */
const SEES = {
  owner: ['profile', 'calendar', 'casenotes', 'resources', 'waitlist', 'contacts', 'activity', 'billing', 'ndis', 'dormant', 'onboarding', 'employees',
    'timesheets', 'interviews', 'referrals', 'travel', 'logbook', 'finance', 'invoicing', 'accounting', 'settings', 'support'],
  admin: ['profile', 'calendar', 'resources', 'onboarding', 'employees', 'timesheets', 'interviews', 'referrals', 'travel', 'logbook', 'waitlist', 'purchases', 'support'],
  therapist: ['profile', 'calendar', 'casenotes', 'logbook', 'resources', 'onboarding', 'timesheets'],
  read_only: ['profile', 'calendar', 'resources', 'onboarding'],
  pre_employee: ['onboarding'],
};

function shell(role, can = () => true, timesheets = true) {
  const w = new JSDOM(`<body>${NAV}</body>`, { runScripts: 'outside-only', url: 'http://localhost/' }).window;
  w.APP_USER = { role, permissions: [] }; w.currentUserCan = can; w.TIMESHEET_ACCESS = timesheets;
  w.toggleAccountMenu = () => {};
  w.eval(`window.switchTab = function (n) { document.querySelectorAll('.tab[data-tab]').forEach(function (t) { t.classList.toggle('active', t.dataset.tab === n); }); };` + CODE +
    `;window.applyNavRoleVisibility = applyNavRoleVisibility; window.toggleNavMoreMenu = toggleNavMoreMenu;`);
  w.applyNavRoleVisibility(role);
  const all = (sel) => Array.from(w.document.querySelectorAll(sel));
  return { w, all, shown: () => all('.tab[data-tab]').filter((t) => t.style.display !== 'none').map((t) => t.dataset.tab),
    menus: () => all('.nav-more-wrap').map((m) => [m.querySelector('.nav-menu-btn').textContent.trim(), Array.from(m.querySelectorAll('[data-tab]')).map((t) => t.dataset.tab)]) };
}

test.each(Object.keys(SEES))('%s sees exactly the same tabs as before', (role) => {
  const s = shell(role);
  expect(s.shown().sort()).toEqual(SEES[role].slice().sort());
  expect(Array.from(s.w.NAV_ALLOWED_TABS).sort()).toEqual(SEES[role].slice().sort());
});

test('a tab needing a permission the person lacks stays hidden, in a menu or on the bar', () => {
  expect(shell('admin', () => false, false).shown()).not.toEqual(expect.arrayContaining(['interviews']));
  const s = shell('owner', () => false);
  for (const t of ['interviews', 'invoicing', 'referrals']) expect(s.shown()).not.toContain(t);
});

test('owner: everyday tabs on the bar, the rest grouped; rebuilding the bar keeps the same menus', () => {
  const s = shell('owner');
  const bar = () => s.all('nav.tabs > .tab').filter((t) => t.style.display !== 'none').map((t) => t.dataset.tab || t.id);
  const want = [['profile', 'calendar', 'casenotes', 'invoicing', 'resources', 'tab-support-pop'], ['Clients', 'Team', 'Money', 'More']];
  expect([bar(), s.menus().map((m) => m[0])]).toEqual(want);
  const before = s.menus();
  s.w.applyNavRoleVisibility('owner');
  expect([bar(), s.menus().map((m) => m[0])]).toEqual(want);
  expect(s.menus()).toEqual(before);
});

test('one menu is open at a time; Escape and an outside click close it; the open tab marks its menu', () => {
  const s = shell('owner'), [clients, team] = s.all('.nav-menu-btn');
  const open = () => s.all('.nav-more-menu.open').map((m) => m.getAttribute('aria-label'));
  clients.click(); expect(open()).toEqual(['Clients']);
  team.click(); expect(open()).toEqual(['Team']); expect(clients.getAttribute('aria-expanded')).toBe('false');
  team.click(); expect(open()).toEqual([]);
  team.click(); s.w.document.dispatchEvent(new s.w.KeyboardEvent('keydown', { key: 'Escape' })); expect(open()).toEqual([]);
  team.click(); s.w.document.body.click(); expect(open()).toEqual([]);
  s.w.switchTab('employees');
  expect(s.all('.nav-menu-btn.active').map((b) => b.textContent.trim())).toEqual(['Team']);
});
