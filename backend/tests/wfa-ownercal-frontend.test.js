'use strict';

/**
 * WORKFLOW AUDIT — OWNERCAL-7 (owner decision 7 Dec 2026).
 *
 * Clicking another therapist's block in the Master Scheduler used to do
 * nothing: openBlockDetail only knew the viewer's own SESSIONS, so the id was
 * parked as a "pending deep link" and the click was silent. It now loads the
 * event by id (GET /api/calendar/events/:id) and opens the normal side panel
 * "off grid":
 *   - owner/admin: actions go to that event by its id (so they land on the
 *     therapist's calendar), never through this calendar's grid, and nothing
 *     that would book on the viewer's own calendar is offered;
 *   - read_only: view-only, no action buttons;
 *   - a failed load shows an error toast.
 *
 * The shell functions are lifted out of mockup_v3.html and run in JSDOM with
 * a stubbed fetch (house style). Nothing here reaches a server.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'current');
const HTML = fs.readFileSync(path.join(FRONT, 'mockup_v3.html'), 'utf8');
const SCHED_JS = fs.readFileSync(path.join(FRONT, 'scheduler.js'), 'utf8');

const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

function fnSrc(name) {
  let i = HTML.indexOf('\nfunction ' + name + '(');
  let start = i + 1;
  if (i < 0) { i = HTML.indexOf('\nasync function ' + name + '('); start = i + 1; }
  if (i < 0) throw new Error('missing ' + name);
  return HTML.slice(start, HTML.indexOf('\n}\n', start) + 2);
}
function declSrc(re) {
  const m = HTML.match(re);
  if (!m) throw new Error('missing ' + re);
  return m[0];
}

const DRAWER = `
  <div id="detail-backdrop"></div>
  <aside id="detail-drawer">
    <div id="bd-swatch"></div><div id="bd-title"></div><div id="bd-subtitle"></div>
    <div id="bd-body"></div>
    <button class="notes-fmt-btn">B</button>
    <div id="notes-editor" contenteditable="true"></div>
    <span id="notes-save-status"></span>
    <footer id="bd-footer"></footer>
  </aside>
  <div id="modal-del-event"><div id="del-event-title"></div><div id="del-event-msg"></div>
    <div id="del-event-cascade"></div><button id="del-event-cancel"></button><button id="del-event-confirm"></button></div>`;

const SRC = [
  declSrc(/const DAY_FULL  = \{.*\};/),
  declSrc(/const MOVABLE_TYPES = new Set\(.*\);/),
  'var SESSIONS = {}; var __perthPartsMemo = new Map(); var DAY_DATES = {}; var DAY_LABEL = {}; var __delEventConfirmFn = null; var __delEventOpener = null; var pendingMove = null;',
  'function fmtTime(h, m) { return String(h).padStart(2, "0") + ":" + String(m || 0).padStart(2, "0"); }',
  'function fmtClockTime(h, m) { return fmtTime(h, m); }',
  'function durMin(s) { return (s.endH - s.startH) * 60 + ((s.endM||0) - (s.startM||0)); }',
  'function escapeHtml(v) { return String(v == null ? "" : v).replace(/[&<>"\']/g, c => "&#" + c.charCodeAt(0) + ";"); }',
  'function opIcon() { return ""; }',
  'function sessionDrawerTitle(s) { return s.title || "Session"; }',
  'function sessionKindLabel(s) { return s.type; }',
  'function bdCanSwapType() { return true; }',
  'function bdLoadEi() {}',
  'function isValidRoutingLocation(a) { return !!a && a.length > 10; }',
  'function sessionNeedsFullAddress() { return false; }',
  'function isFullLocation() { return true; }',
  'function notesLoadForSession(id) { window.__notesLoaded = id; }',
  'function notesFlush() {}',
  'function validateTimeRange(a, b) { return b > a ? null : "bad"; }',
  'function evaluateMove() { window.__gridMoveCalled = true; return { verdict: "ok" }; }',
  'function commitMove() { window.__gridMoveCalled = true; }',
  'function openMoveImpact() { window.__gridMoveCalled = true; }',
  'function deleteEventFlow() { window.__gridDeleteCalled = true; }',
  'function closeDeleteEventModal() { document.getElementById("modal-del-event").classList.remove("show"); }',
  'function __delEventEscape() {}',
  'function loadOutlookEventsToCalendar() { window.__ownReload = (window.__ownReload || 0) + 1; }',
  ...['groupEventsByDay', 'eventDurationMinutes', 'calculateDuration', 'sessionIdForEvent', 'resolveSessionId',
    '__offGridSessionFromEvent', '__dropOffGridSession', 'openOffGridEventDetail', '__bdPatchOffGridTimes',
    '__offGridWhose', 'bdApplyOffGridTime', 'bdDeleteOffGrid', 'openBlockDetail', 'row', 'isVirtualLocation',
    '__bdLocationRows', 'sessionDateLabel', 'closeBlockDetail', 'bdDeleteEvent', 'bdPerthDate', '_bdDayKeyFor',
    'bdApplyDay', 'bdApplyEdit', 'openDeleteEventModal'].map(fnSrc),
].join('\n');

const EV_ID = '11111111-2222-4333-8444-555555555555';
// Wed 9 Dec 2026, 10:00–11:00 Perth.
const EVENT = {
  id: EV_ID, title: 'Client Appointment — Jo Bloggs', start_time: '2026-12-09T02:00:00.000Z',
  end_time: '2026-12-09T03:00:00.000Z', location: '12 Example Street, Willetton WA 6155',
  event_type: 'therapy', outlook_id: null, categories: [], client_name: 'Jo Bloggs', client_id: '101',
  custom_metadata: {}, status: 'confirmed', series_id: null, series_index: null,
};
const res = (status, body) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });

function boot(fetchImpl) {
  const dom = new JSDOM('<!doctype html><body>' + DRAWER + '</body>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.showToast = jest.fn();
  w.fetch = jest.fn(fetchImpl);
  w.SessionCancel = { canCancel: () => true, open: jest.fn(), reinstate: jest.fn() };
  w.OpalScheduler = { refresh: jest.fn() };
  w.__calendarMode = 'master';
  w.eval(SRC);
  return w;
}
const footerText = (w) => w.document.getElementById('bd-footer').textContent.replace(/\s+/g, ' ').trim();

describe('OWNERCAL-7 Master Scheduler opens another therapist\'s event', () => {
  test('the scheduler passes fromScheduler and a throw is a toast, not silence', () => {
    expect(SCHED_JS).toContain("global.openBlockDetail(id, { fromScheduler: true })");
    expect(SCHED_JS).toMatch(/catch \(err\) \{ if \(typeof global\.showToast === 'function'\) global\.showToast\('Could not open this appointment'/);
    expect(HTML).toContain('<script src="/scheduler.js?v=p12" defer></script>');
  });

  test.each([1, 2, 3])('owner/admin: loaded by id, panel names the calendar, actions target the event not this grid (run %i)', async () => {
    const w = boot((url, opts) => {
      if (url === '/api/calendar/events/' + EV_ID) {
        return res(200, { event: EVENT, calendar: { isOwn: false, displayName: 'Hui Hui', userId: 'u-hui', colour: '#123456' }, canEdit: true });
      }
      if (String(url).startsWith('/api/outlook/events/' + EV_ID)) return res(200, { ok: true, dryRun: /dryRun/.test(url), travelBlocksDeleted: 0 });
      return res(404, {});
    });
    w.openBlockDetail(EV_ID, { fromScheduler: true });
    await flush();
    expect(w.fetch).toHaveBeenCalledWith('/api/calendar/events/' + EV_ID, expect.objectContaining({ credentials: 'include' }));
    const key = w.__offGridSessionId;
    expect(key).toBe('X-' + EV_ID);
    const s = w.SESSIONS[key];
    expect(s).toMatchObject({ offGrid: true, viewOnly: false, dbId: EV_ID, dayKey: 'wed', startH: 10, startM: 0, endH: 11 });
    // Never one of this calendar's day columns: travel / conflicts / case-note checks skip it.
    expect(s.day).toBe('offgrid');
    expect(w.document.getElementById('detail-drawer').classList.contains('show')).toBe(true);
    const body = w.document.getElementById('bd-body').textContent;
    expect(body).toContain("Hui Hui's calendar");
    expect(body).not.toContain('view only');
    expect(w.document.getElementById('bd-subtitle').textContent).toContain('Wednesday');
    // Owner can act: reschedule / time edit / delete / cancel are there ...
    const f = footerText(w);
    expect(f).toMatch(/Reschedule/);
    expect(f).toMatch(/Delete/);
    expect(f).toMatch(/Cancel session/);
    expect(w.document.getElementById('bd-start')).not.toBeNull();
    // ... but nothing that books on the viewer's own calendar.
    expect(f).not.toMatch(/Book follow-up/);
    expect(w.document.getElementById('bd-swap-btn')).toBeNull();
    expect(w.document.getElementById('notes-editor').contentEditable).not.toBe('false');

    // Time change: PATCH on the event by id; this grid's move pipeline never runs.
    w.document.getElementById('bd-start').value = '10:30';
    w.document.getElementById('bd-end').value = '11:30';
    w.bdApplyEdit(key);
    await flush();
    expect(w.__gridMoveCalled).toBeUndefined();
    const patch = w.fetch.mock.calls.find(c => c[1] && c[1].method === 'PATCH');
    expect(patch[0]).toBe('/api/outlook/events/' + EV_ID);
    expect(JSON.parse(patch[1].body)).toEqual({ startTime: '2026-12-09T10:30:00+08:00', endTime: '2026-12-09T11:30:00+08:00' });
    expect(w.showToast).toHaveBeenCalledWith('Session updated', expect.stringContaining("on Hui Hui's calendar"));
    // Closing drops the off-grid entry and redraws the scheduler.
    expect(w.SESSIONS[key]).toBeUndefined();
    expect(w.__offGridSessionId).toBeNull();
    expect(w.OpalScheduler.refresh).toHaveBeenCalled();
    expect(w.__ownReload).toBeUndefined();
  });

  test.each([1, 2, 3])('owner/admin: another date and delete go to the event by id (run %i)', async () => {
    const w = boot((url) => {
      if (url === '/api/calendar/events/' + EV_ID) {
        return res(200, { event: EVENT, calendar: { isOwn: false, displayName: 'Hui Hui', userId: 'u-hui' }, canEdit: true });
      }
      if (String(url).startsWith('/api/outlook/events/' + EV_ID)) return res(200, { ok: true, dryRun: /dryRun/.test(url), travelBlocksDeleted: 1 });
      return res(404, {});
    });
    // Even when the target date is a day of the week on screen, an off-grid
    // move never goes through this grid.
    w.eval('DAY_DATES = { wed: "2026-12-09", thu: "2026-12-10" };');
    await w.openOffGridEventDetail(EV_ID);
    const key = w.__offGridSessionId;
    const inp = w.document.getElementById('bd-day-input');
    expect(inp).not.toBeNull();
    inp.value = '2026-12-10';
    await w.bdApplyDay(key);
    expect(w.__gridMoveCalled).toBeUndefined();
    const patch = w.fetch.mock.calls.find(c => c[1] && c[1].method === 'PATCH');
    expect(JSON.parse(patch[1].body)).toEqual({ startTime: '2026-12-10T10:00:00+08:00', endTime: '2026-12-10T11:00:00+08:00' });
    expect(w.__ownReload).toBeUndefined();

    await w.openOffGridEventDetail(EV_ID);
    const key2 = w.__offGridSessionId;
    w.bdDeleteEvent(key2);
    await flush();
    expect(w.__gridDeleteCalled).toBeUndefined();
    expect(w.document.getElementById('del-event-cascade').textContent).toMatch(/1 linked travel block/);
    w.document.getElementById('del-event-confirm').onclick();
    await flush();
    const del = w.fetch.mock.calls.filter(c => c[1] && c[1].method === 'DELETE').map(c => c[0]);
    expect(del).toEqual(['/api/outlook/events/' + EV_ID + '?dryRun=1', '/api/outlook/events/' + EV_ID]);
    expect(w.showToast).toHaveBeenCalledWith('Event deleted', expect.stringContaining("Hui Hui's calendar"));
    expect(w.SESSIONS[key2]).toBeUndefined();
  });

  test.each([1, 2, 3])('a failed save keeps the panel open and says so (run %i)', async () => {
    const w = boot((url, opts) => {
      if (url === '/api/calendar/events/' + EV_ID) return res(200, { event: EVENT, calendar: { displayName: 'Hui Hui' }, canEdit: true });
      if (opts && opts.method === 'PATCH') return res(404, { error: 'Event not found' });
      return res(404, {});
    });
    await w.openOffGridEventDetail(EV_ID);
    const key = w.__offGridSessionId;
    expect(await w.bdApplyOffGridTime(key, 630, 690)).toBe(false);
    expect(w.showToast).toHaveBeenCalledWith('Not saved', 'Event not found', 'warn');
    expect(w.SESSIONS[key]).toBeDefined();
    expect(w.document.getElementById('detail-drawer').classList.contains('show')).toBe(true);
  });

  test.each([1, 2, 3])('read_only: the panel is view-only with no action buttons (run %i)', async () => {
    const w = boot((url) => url === '/api/calendar/events/' + EV_ID
      ? res(200, { event: EVENT, calendar: { isOwn: false, displayName: 'Hui Hui' }, canEdit: false })
      : res(404, {}));
    w.openBlockDetail(EV_ID, { fromScheduler: true });
    await flush();
    const key = w.__offGridSessionId;
    expect(w.SESSIONS[key].viewOnly).toBe(true);
    const doc = w.document;
    expect(doc.getElementById('bd-body').textContent).toMatch(/Hui Hui's calendar\s*· view only/);
    // No editors and no buttons in the body; only Close in the footer.
    expect(doc.querySelectorAll('#bd-body button, #bd-body input').length).toBe(0);
    const btns = [...doc.querySelectorAll('#bd-footer button, #bd-footer a')].map(b => b.textContent.trim());
    expect(btns).toEqual(['Close']);
    expect(doc.getElementById('notes-editor').contentEditable).toBe('false');
    expect(doc.getElementById('notes-save-status').textContent).toBe('View only');
    expect(doc.querySelector('.notes-fmt-btn').hidden).toBe(true);
    // The write helpers refuse a view-only entry outright.
    expect(await w.bdApplyOffGridTime(key, 630, 690)).toBe(false);
    await w.bdDeleteOffGrid(key);
    expect(w.fetch.mock.calls.filter(c => c[1] && c[1].method)).toEqual([]);
    // Opening an own event afterwards restores the formatting buttons.
    w.closeBlockDetail();
    expect(w.OpalScheduler.refresh).toHaveBeenCalled();
  });

  test.each([1, 2, 3])('a failed load is an error toast, not silence (run %i)', async () => {
    for (const impl of [() => res(404, { error: 'Event not found' }), () => res(500, { error: 'Could not load that appointment' }), () => Promise.reject(new TypeError('Failed to fetch'))]) {
      const w = boot(impl);
      w.openBlockDetail(EV_ID, { fromScheduler: true });
      await flush();
      expect(w.showToast).toHaveBeenCalledWith('Could not open this appointment', expect.any(String), 'warn');
      expect(w.document.getElementById('detail-drawer').classList.contains('show')).toBe(false);
      expect(Object.keys(w.SESSIONS)).toEqual([]);
      // Not parked as a pending deep link either.
      expect(w.__pendingEventDetailId).toBeUndefined();
    }
  });

  test('an own event already on this calendar still opens on the grid path, no fetch', () => {
    const w = boot(() => res(500, {}));
    w.eval(`SESSIONS['E-${EV_ID}'] = { id: 'E-${EV_ID}', dbId: '${EV_ID}', day: 'wed', type: 'therapy', startH: 10, startM: 0, endH: 11, endM: 0, title: 'Mine', patientId: 7, element: null };`);
    w.openBlockDetail(EV_ID, { fromScheduler: true });
    expect(w.fetch).not.toHaveBeenCalled();
    expect(w.document.getElementById('bd-body').textContent).not.toContain('calendar');
    expect(footerText(w)).toMatch(/Book follow-up/);
    expect(w.document.getElementById('bd-swap-btn')).not.toBeNull();
  });
});
