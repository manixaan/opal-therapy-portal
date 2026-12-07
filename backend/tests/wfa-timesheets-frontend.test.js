'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — frontend/current/timesheets.js button wiring.
 * Loads the real file into jsdom with a stubbed fetch and drives each button,
 * checking endpoint, method, payload, and success/error handling.
 * Every scenario runs 3 times (ROUNDS).
 *
 * "BUG TIMESHEETS-n" tests assert the expected behaviour and currently FAIL.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/timesheets.js'), 'utf8');
const ROUNDS = [[1], [2], [3]];
const tick = () => new Promise(r => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 15; i++) await tick(); };

const SHEET = (over = {}) => ({
  id: 'S1', userId: 'U1', userName: 'Hui', weekStart: '2026-11-02',
  days: [0, 1, 2, 3, 4, 5, 6].map(i => ({ label: 'D' + i, date: '2026-11-0' + (2 + i) })),
  status: 'draft', editable: true, ownerComment: null,
  clients: [],
  overheads: [{ id: 'L1', activity: 'Admin', source: 'manual', hours: [1, 0, 0, 0, 0, 0, 0], total: 1, edited: [false, false, false, false, false, false, false], deletable: true }],
  totals: { days: [1, 0, 0, 0, 0, 0, 0], week: 1 }, ...over,
});

function boot({ role, routes }) {
  const dom = new JSDOM('<!doctype html><body><section class="view" id="view-timesheets"><div id="ts-root"></div></section></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const calls = [];
  const toasts = [];
  w.APP_USER = { id: 'U', role };
  w.showToast = (m, err) => toasts.push({ m, err });
  w.portalConfirm = () => Promise.resolve(true);
  w.fetch = (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : undefined });
    const key = (opts.method || 'GET') + ' ' + url.split('?')[0];
    const h0 = routes[key];
    const h = typeof h0 === 'function' ? h0(opts) : h0;
    if (h === 'network') return Promise.reject(new Error('down'));
    const [status, data] = h || [404, { error: 'no route ' + key }];
    return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) });
  };
  w.eval(SRC);
  return { w, calls, toasts, root: () => w.document.getElementById('ts-root') };
}
const click = (w, sel) => { const el = w.document.querySelector(sel); expect(el).toBeTruthy(); el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };

describe.each(ROUNDS)('round %i — contractor buttons', () => {
  test('FE-1 cell change → PUT /lines/:line/days/:day { hours }, totals update; a failed save restores the old value with an error toast', async () => {
    let fail = false;
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', activities: ['Admin'], overheadActivities: ['Admin'], timesheets: [] }],
      'GET /api/timesheets/me/week': [200, { timesheet: SHEET() }],
      'PUT /api/timesheets/S1/lines/L1/days/2': () => fail ? [409, { error: 'This timesheet cannot be changed now' }] : [200, { timesheet: SHEET({ overheads: [{ ...SHEET().overheads[0], hours: [1, 0, 2.5, 0, 0, 0, 0] }] }) }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    const inp = app.w.document.querySelector('input.ts-cell[data-line="L1"][data-day="2"]');
    inp.value = '2.5'; inp.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    const put = app.calls.find(c => c.method === 'PUT');
    expect(put).toMatchObject({ url: '/api/timesheets/S1/lines/L1/days/2', body: { hours: 2.5 } });
    expect(app.w.document.querySelector('[data-ts-week]').textContent).toBe('3.50');
    fail = true;
    const inp2 = app.w.document.querySelector('input.ts-cell[data-line="L1"][data-day="2"]');
    inp2.value = '4'; inp2.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    expect(inp2.value).toBe('2.50');
    expect(app.toasts.pop()).toEqual({ m: 'This timesheet cannot be changed now', err: true });
    expect(app.w.document.querySelector('[data-ts-week]').textContent).toBe('3.50');
    // Invalid text never reaches the server.
    const before = app.calls.length;
    inp2.value = 'abc'; inp2.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    expect(app.calls.length).toBe(before);
    expect(inp2.value).toBe('2.50');
  });

  test('FE-2 Add / Remove / Submit / Revoke call the right endpoints; errors are toasted', async () => {
    let status = 'draft';
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', activities: ['Admin'], overheadActivities: ['Admin'], timesheets: [] }],
      'GET /api/timesheets/me/week': () => [200, { timesheet: SHEET({ status, editable: status !== 'pending' }) }],
      'POST /api/timesheets/S1/lines': [400, { error: 'That activity belongs under a client' }],
      'DELETE /api/timesheets/S1/lines/L1': [200, { ok: true }],
      'POST /api/timesheets/S1/submit': () => { status = 'pending'; return [200, { timesheet: SHEET({ status: 'pending', editable: false }) }]; },
      'POST /api/timesheets/S1/revoke': () => { status = 'revoked'; return [200, { timesheet: SHEET({ status: 'revoked' }) }]; },
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    app.w.document.querySelector('select[data-add-client=""]').value = 'Admin';
    click(app.w, 'button[data-ts="add"]'); await flush();
    expect(app.calls.find(c => c.method === 'POST' && c.url.endsWith('/lines'))).toMatchObject({ body: { clientId: null, activity: 'Admin' } });
    expect(app.toasts.pop()).toEqual({ m: 'That activity belongs under a client', err: true });
    expect(app.w.document.querySelector('button[data-ts="add"]').disabled).toBe(false);
    click(app.w, 'button[data-ts="del"]'); await flush();
    expect(app.calls.some(c => c.method === 'DELETE' && c.url === '/api/timesheets/S1/lines/L1')).toBe(true);
    click(app.w, 'button[data-ts="submit"]'); await flush();
    expect(app.calls.some(c => c.method === 'POST' && c.url === '/api/timesheets/S1/submit')).toBe(true);
    expect(app.root().textContent).toMatch(/Pending/);
    expect(app.root().querySelector('button[data-ts="submit"]')).toBeNull();
    click(app.w, 'button[data-ts="revoke"]'); await flush();
    expect(app.calls.some(c => c.method === 'POST' && c.url === '/api/timesheets/S1/revoke')).toBe(true);
    expect(app.root().querySelector('button[data-ts="submit"]').textContent).toBe('Resubmit');
  });

  test('FE-3 a rejected sheet shows the owner comment and a Resubmit button', async () => {
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', activities: [], overheadActivities: [], timesheets: [] }],
      'GET /api/timesheets/me/week': [200, { timesheet: SHEET({ status: 'rejected', ownerComment: 'Fix <b>Tue</b>' }) }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    expect(app.root().querySelector('.ts-comment').textContent).toContain('Fix <b>Tue</b>'); // escaped, not HTML
    expect(app.root().querySelector('.ts-comment b')).toBeNull();
    expect(app.root().querySelector('button[data-ts="submit"]').textContent).toBe('Resubmit');
  });

  test('DECISION TIMESHEETS-3 (7 Dec) a 0.00 h sheet: Submit is disabled and says why; entering hours enables it', async () => {
    const empty = SHEET({ overheads: [{ ...SHEET().overheads[0], hours: [0, 0, 0, 0, 0, 0, 0], total: 0 }], totals: { days: [0, 0, 0, 0, 0, 0, 0], week: 0 } });
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', activities: ['Admin'], overheadActivities: ['Admin'], timesheets: [] }],
      'GET /api/timesheets/me/week': [200, { timesheet: empty }],
      'PUT /api/timesheets/S1/lines/L1/days/1': [200, { timesheet: SHEET({ overheads: [{ ...SHEET().overheads[0], hours: [0, 2, 0, 0, 0, 0, 0] }] }) }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    const btn = () => app.root().querySelector('button[data-ts="submit"]');
    const why = () => app.root().querySelector('[data-ts-why]');
    expect(btn().disabled).toBe(true);
    expect(btn().getAttribute('aria-describedby')).toBe('ts-submit-why');
    expect(why().hidden).toBe(false);
    expect(why().textContent).toBe('This timesheet has 0.00 hours — enter your hours before submitting');
    const inp = app.w.document.querySelector('input.ts-cell[data-line="L1"][data-day="1"]');
    inp.value = '2'; inp.dispatchEvent(new app.w.Event('input', { bubbles: true })); await flush();
    expect(btn().disabled).toBe(false);
    expect(why().hidden).toBe(true);
    inp.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    expect(btn().disabled).toBe(false);
    expect(app.calls.some(c => c.url.endsWith('/submit'))).toBe(false);
  });

  test('DECISION TIMESHEETS-3 the pure rule matches the server message', () => {
    const FRONT = require('../../frontend/current/timesheets.js');
    expect(FRONT.submitProblem({ clients: [], overheads: [] })).toBe('This timesheet has 0.00 hours — enter your hours before submitting');
    expect(FRONT.submitProblem(SHEET())).toBeNull();
  });

  test('DECISION TIMESHEETS-4 (7 Dec) the practice week from the server bounds the week picker: no Next past this week, This week = the server\'s Monday', async () => {
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', currentWeekStart: '2026-11-09', activities: ['Admin'], overheadActivities: ['Admin'], timesheets: [] }],
      'GET /api/timesheets/me/week': (o) => [200, { timesheet: SHEET() }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    // Opens on the practice's week, whatever the browser's clock says.
    expect(app.calls.filter(c => c.url.startsWith('/api/timesheets/me/week')).pop().url).toBe('/api/timesheets/me/week?date=2026-11-09');
    const next = () => app.root().querySelector('button[data-ts="next"]');
    expect(next().disabled).toBe(true);
    const before = app.calls.length;
    next().disabled = false; click(app.w, 'button[data-ts="next"]'); await flush();
    expect(app.calls.slice(before).some(c => c.url.includes('date=2026-11-16'))).toBe(false);
    click(app.w, 'button[data-ts="prev"]'); await flush();
    expect(app.calls.filter(c => c.url.startsWith('/api/timesheets/me/week')).pop().url).toBe('/api/timesheets/me/week?date=2026-11-02');
    expect(next().disabled).toBe(false);
    click(app.w, 'button[data-ts="today"]'); await flush();
    expect(app.calls.filter(c => c.url.startsWith('/api/timesheets/me/week')).pop().url).toBe('/api/timesheets/me/week?date=2026-11-09');
  });

  test('DECISION TIMESHEETS-4 a future sheet: Submit is disabled and names the week', async () => {
    const FRONT = require('../../frontend/current/timesheets.js');
    const msg = 'Only this week and past weeks can be submitted — the week of 16 Nov 2026 has not started yet';
    expect(FRONT.submitProblem(SHEET({ weekStart: '2026-11-16' }), '2026-11-09')).toBe(msg);
    expect(FRONT.submitProblem(SHEET({ weekStart: '2026-11-16', future: true }))).toBe(msg);
    expect(FRONT.submitProblem(SHEET({ weekStart: '2026-11-09' }), '2026-11-09')).toBeNull();
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', currentWeekStart: '2026-11-09', activities: [], overheadActivities: [], timesheets: [] }],
      'GET /api/timesheets/me/week': [200, { timesheet: SHEET({ weekStart: '2026-11-16', future: true, status: 'rejected' }) }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    expect(app.root().querySelector('button[data-ts="submit"]').disabled).toBe(true);
    expect(app.root().querySelector('[data-ts-why]').textContent).toBe(msg);
  });

  test('DECISION TIMESHEETS-5 (7 Dec) a cell that takes its day over 24 h is refused before saving, naming the day; lowering an over-full day is sent', async () => {
    const two = SHEET({ overheads: [
      { ...SHEET().overheads[0], hours: [20, 0, 0, 0, 0, 0, 0], total: 20 },
      { id: 'L2', activity: 'Supervision', source: 'manual', hours: [3, 0, 0, 0, 0, 0, 0], total: 3, edited: [false, false, false, false, false, false, false], deletable: true }],
      totals: { days: [23, 0, 0, 0, 0, 0, 0], week: 23 } });
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'full', activities: ['Admin'], overheadActivities: ['Admin'], timesheets: [] }],
      'GET /api/timesheets/me/week': [200, { timesheet: two }],
      'PUT /api/timesheets/S1/lines/L2/days/0': [200, { timesheet: two }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    const inp = app.w.document.querySelector('input.ts-cell[data-line="L2"][data-day="0"]');
    inp.value = '5'; inp.dispatchEvent(new app.w.Event('input', { bubbles: true })); await flush();
    // While typing, Submit already explains the problem.
    expect(app.root().querySelector('button[data-ts="submit"]').disabled).toBe(true);
    expect(app.root().querySelector('[data-ts-why]').textContent).toBe('Monday 2 Nov 2026 totals 25.00 h — a day cannot be more than 24 hours');
    inp.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    expect(app.calls.some(c => c.method === 'PUT')).toBe(false);
    expect(inp.value).toBe('3.00');
    expect(app.toasts.pop()).toEqual({ m: 'Monday 2 Nov 2026 would total 25.00 h — a day cannot be more than 24 hours — the previous value was kept.', err: true });
    expect(app.root().querySelector('button[data-ts="submit"]').disabled).toBe(false);
    // Exactly 24 h is allowed and saved.
    inp.value = '4'; inp.dispatchEvent(new app.w.Event('change', { bubbles: true })); await flush();
    expect(app.calls.filter(c => c.method === 'PUT')).toEqual([expect.objectContaining({ url: '/api/timesheets/S1/lines/L2/days/0', body: { hours: 4 } })]);
  });

  test('DECISION TIMESHEETS-5 pure rules: cellProblem lets an over-full day come down, submitProblem names the first day over 24 h', () => {
    const FRONT = require('../../frontend/current/timesheets.js');
    const over = SHEET({ overheads: [{ id: 'A', hours: [0, 0, 0, 0, 0, 20, 0] }, { id: 'B', hours: [0, 0, 0, 0, 0, 6, 0] }] });
    expect(FRONT.submitProblem(over)).toBe('Saturday 7 Nov 2026 totals 26.00 h — a day cannot be more than 24 hours');
    expect(FRONT.cellProblem(over, 'B', 5, 5, 6)).toBeNull();          // lowering: allowed
    expect(FRONT.cellProblem(over, 'B', 5, 7, 6)).toBe('Saturday 7 Nov 2026 would total 27.00 h — a day cannot be more than 24 hours');
    expect(FRONT.cellProblem(over, 'B', 4, 24, 0)).toBeNull();         // another day
  });

  test('FIXED TIMESHEETS-1 full time (pending-only): the tab opens her rejected sheet, shows the reason and offers Resubmit', async () => {
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': [200, { access: 'pending-only', activities: [], overheadActivities: [], timesheets: [
        { id: 'S1', weekStart: '2026-11-02', status: 'rejected', ownerComment: 'Fix Monday', weekTotal: 1 }] }],
      'GET /api/timesheets/me/week': [200, { timesheet: SHEET({ status: 'rejected', ownerComment: 'Fix Monday' }) }],
    } });
    await flush();
    await app.w.Timesheets.open(); await flush();
    expect(app.w.TIMESHEET_ACCESS).toBe(true);
    expect(app.calls.find(c => c.url.startsWith('/api/timesheets/me/week')).url).toBe('/api/timesheets/me/week?date=2026-11-02');
    expect(app.root().querySelector('.ts-comment').textContent).toContain('Fix Monday');
    expect(app.root().querySelector('button[data-ts="submit"]').textContent).toBe('Resubmit');
    expect(app.root().querySelector('button[data-ts="prev"]')).toBeNull(); // no other weeks while full time
  });

  test('BUG TIMESHEETS-8 a failed GET /api/timesheets/me (server error / offline) is reported as an error, not as "not available for your account"', async () => {
    let me = [200, { access: 'full', activities: [], overheadActivities: [], timesheets: [] }];
    let navCalls = 0;
    const app = boot({ role: 'therapist', routes: {
      'GET /api/timesheets/me': () => me,
      'GET /api/timesheets/me/week': [200, { timesheet: SHEET() }],
    } });
    app.w.applyNavRoleVisibility = () => { navCalls++; };
    await flush();
    expect(app.w.TIMESHEET_ACCESS).toBe(true);
    const navBefore = navCalls;
    for (const fail of [[500, { error: 'Could not load the timesheet' }], 'network']) {
      me = fail;
      await app.w.Timesheets.open(); await flush();
      expect(app.root().textContent).not.toMatch(/not available for your account/);
      expect(app.root().querySelector('.ts-error').textContent).toMatch(fail === 'network' ? /Could not reach the portal/ : /Could not load the timesheet/);
      expect(app.root().querySelector('button[data-ts="retry"]')).toBeTruthy();
      expect(app.w.TIMESHEET_ACCESS).toBe(true); // tab access unchanged
      expect(navCalls).toBe(navBefore);          // nav not re-applied (tab not hidden)
    }
    // Try again recovers once the server answers.
    me = [200, { access: 'full', activities: [], overheadActivities: [], timesheets: [] }];
    click(app.w, 'button[data-ts="retry"]'); await flush();
    expect(app.root().querySelector('.ts-error')).toBeNull();
    expect(app.root().querySelector('button[data-ts="submit"]')).toBeTruthy();
    // A real "none" answer still hides it.
    me = [200, { access: 'none', activities: [], overheadActivities: [], timesheets: [] }];
    await app.w.Timesheets.open(); await flush();
    expect(app.w.TIMESHEET_ACCESS).toBe(false);
    expect(app.root().textContent).toMatch(/not available for your account/);
  });
});

describe.each(ROUNDS)('round %i — owner buttons', () => {
  const routes = (status, extra = {}) => ({
    'GET /api/timesheets/review': [200, { timesheets: [{ id: 'S1', userId: 'U1', userName: 'Hui', weekStart: '2026-11-02', status, weekTotal: 1, submittedAt: '2026-11-09' }] }],
    'GET /api/timesheets/S1': [200, { timesheet: SHEET({ status, editable: false }) }],
    'GET /api/timesheets/user/U1': [200, { user: { name: 'Hui', employmentType: 'contractor' }, timesheets: [{ id: 'S1', weekStart: '2026-11-02', status, weekTotal: 1 }, { id: 'S0', weekStart: '2026-10-26', status: 'draft', weekTotal: 0 }] }],
    ...extra,
  });

  test('FE-4 review list → open → Approve posts {} ; Reject posts the typed comment; failures toast and re-enable', async () => {
    const app = boot({ role: 'owner', routes: routes('pending', {
      'POST /api/timesheets/S1/approve': [200, { timesheet: SHEET({ status: 'approved', editable: false }) }],
      'POST /api/timesheets/S1/reject': [409, { error: 'A revoked timesheet cannot be rejected' }],
    }) });
    await flush();
    await app.w.Timesheets.open(); await flush();
    expect(app.root().textContent).toMatch(/Pending \(1\)/);
    click(app.w, 'button[data-ts="open"][data-id="S1"]'); await flush();
    app.w.document.getElementById('ts-comment').value = 'Tuesday short';
    click(app.w, 'button[data-ts="reject"]'); await flush();
    expect(app.calls.find(c => c.url.endsWith('/reject'))).toMatchObject({ method: 'POST', body: { comment: 'Tuesday short' } });
    expect(app.toasts.pop()).toEqual({ m: 'A revoked timesheet cannot be rejected', err: true });
    expect(app.w.document.querySelector('button[data-ts="reject"]').disabled).toBe(false);
    click(app.w, 'button[data-ts="approve"]'); await flush();
    expect(app.calls.find(c => c.url.endsWith('/approve'))).toMatchObject({ method: 'POST', body: {} });
  });

  test('FE-5 approved sheet offers Unapprove only; history hides drafts', async () => {
    const app = boot({ role: 'owner', routes: routes('approved', {
      'POST /api/timesheets/S1/unapprove': [200, { timesheet: SHEET({ status: 'pending', editable: false }) }],
    }) });
    await flush();
    await app.w.Timesheets.open(); await flush();
    click(app.w, 'button[data-ts="filter"][data-filter="approved"]'); await flush();
    click(app.w, 'button[data-ts="open"][data-id="S1"]'); await flush();
    expect(app.root().querySelector('button[data-ts="approve"]')).toBeNull();
    click(app.w, 'button[data-ts="unapprove"]'); await flush();
    expect(app.calls.some(c => c.method === 'POST' && c.url === '/api/timesheets/S1/unapprove')).toBe(true);
    click(app.w, 'button[data-ts="history"]'); await flush();
    expect(app.root().querySelectorAll('button[data-ts="open"]').length).toBe(1);
  });
});
