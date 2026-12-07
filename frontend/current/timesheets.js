'use strict';

/**
 * TIMESHEETS — contractor weekly grid + owner review (3 Dec 2026, migration 102).
 *
 * Contractor: one Monday–Sunday grid of HOURS per week. Clients are headings
 * with their activities beneath, then Overheads, then the totals row. The grid
 * fills itself in from her calendar and every cell stays editable while the
 * sheet is Not submitted, Rejected or Revoked. Submit / Revoke.
 * Owner: every submitted sheet (revoked ones greyed), Approve / Reject (with an
 * optional comment) / Unapprove, and a person's full history.
 *
 * No dollar amounts anywhere. The tab is shown only when the server says so
 * (GET /api/timesheets/me → access); hiding it is a convenience — every
 * /api/timesheets/* route enforces the same rule.
 *
 * Globals on window (no modules): window.Timesheets.
 */
(function () {
  var STATUS_LABEL = { draft: 'Not submitted', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', revoked: 'Revoked' };
  var state = { mode: null, weekStart: null, sheet: null, list: [], activities: [], overheadActivities: [], filter: 'pending', saving: 0 };

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return window.escapeHtml ? window.escapeHtml(String(s == null ? '' : s)) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var toast = function (msg, isError) { if (window.showToast) window.showToast(msg, !!isError); };
  var confirmIt = function (msg, opts) { return window.portalConfirm ? window.portalConfirm(msg, opts) : Promise.resolve(window.confirm(msg)); };
  var api = function (url, opts) {
    var o = Object.assign({ credentials: 'include' }, opts || {});
    if (o.body && typeof o.body !== 'string') { o.body = JSON.stringify(o.body); o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {}); }
    return fetch(url, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
    }).catch(function () { return { ok: false, status: 0, data: { error: 'Could not reach the portal' } }; });
  };
  function root() { return $('ts-root'); }
  function isOwner() { return !!(window.APP_USER && window.APP_USER.role === 'owner'); }

  // ── Pure helpers (exported for node tests) ────────────────────────────────
  function fmt(h) { return (Math.round((Number(h) || 0) * 100) / 100).toFixed(2); }
  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  function ymdLocal(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function mondayOf(ymd) {
    var d = ymd ? new Date(ymd + 'T00:00:00') : new Date();
    var dow = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - dow);
    return ymdLocal(d);
  }
  function addDays(ymd, n) { var d = new Date(ymd + 'T00:00:00'); d.setDate(d.getDate() + n); return ymdLocal(d); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** '2026-12-14' → '14 Dec 2026' — the same words the server uses. */
  function dateLabel(ymd) {
    var p = String(ymd).slice(0, 10).split('-').map(Number);
    return p[2] + ' ' + MONTHS[p[1] - 1] + ' ' + p[0];
  }
  var MAX_DAY_HOURS = 24;
  var DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  /** 'Monday 2 Nov 2026 totals 26.00 h — …' — the same words the server uses. */
  function dayOverMessage(sheet, i, total, would) {
    var date = sheet.days && sheet.days[i] ? sheet.days[i].date : addDays(sheet.weekStart, i);
    return DAY_NAMES[i] + ' ' + dateLabel(date) + (would ? ' would total ' : ' totals ') + fmt(total) + ' h — a day cannot be more than ' + MAX_DAY_HOURS + ' hours';
  }
  /**
   * TIMESHEETS-5 — the refusal for setting line `lineId`, day `day` to `value`, or null.
   * Lowering a cell is always allowed, so an over-full day can be brought down.
   * `prevValue` is the saved value (the grid's copy may already hold what was typed).
   */
  function cellProblem(sheet, lineId, day, value, prevValue) {
    var all = [];
    (sheet.clients || []).forEach(function (c) { all = all.concat(c.lines); });
    all = all.concat(sheet.overheads || []);
    var old = 0, others = 0;
    all.forEach(function (l) {
      var h = Number(l.hours[day]) || 0;
      if (String(l.id) === String(lineId)) old = h; else others += h;
    });
    var total = r2(r2(others) + value);
    if (prevValue != null) old = Number(prevValue) || 0;
    return total > MAX_DAY_HOURS && value > r2(old) ? dayOverMessage(sheet, day, total, true) : null;
  }
  /** This week's Monday: the practice's (from the server) when known, else this browser's. */
  function thisWeek() { return state.currentWeekStart || mondayOf(); }
  function dmy(ymd) {
    var d = new Date(String(ymd).slice(0, 10) + 'T00:00:00');
    return isNaN(d) ? '' : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  /** Text typed into a cell → hours, or null when it is not a valid value (text, negative, > 24). */
  function parseHours(v) {
    var s = String(v == null ? '' : v).trim();
    if (!/^\d{1,2}(\.\d+)?$|^\.\d+$/.test(s)) return null;
    var n = r2(Number(s));
    return n >= 0 && n <= 24 ? n : null;
  }
  /** Totals from the cells as shown (2 dp): { days[7], week }. */
  function totals(sheet) {
    var lines = [];
    (sheet.clients || []).forEach(function (c) { lines = lines.concat(c.lines); });
    lines = lines.concat(sheet.overheads || []);
    var days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return r2(lines.reduce(function (s, l) { return s + (Number(l.hours[i]) || 0); }, 0)); });
    return { days: days, week: r2(days.reduce(function (s, h) { return s + h; }, 0)) };
  }

  /**
   * Why this sheet cannot be submitted yet, or null. Mirrors the server's rules
   * (owner decisions 7 Dec 2026) so the button can explain itself; the server
   * enforces them regardless.
   *   TIMESHEETS-4  a week that has not started yet. `currentWeek` is the
   *                 practice's (Perth) Monday from the server, not this browser's.
   *   TIMESHEETS-5  a day totalling more than 24 h (the first one is named).
   *   TIMESHEETS-3  0.00 hours in total.
   */
  function submitProblem(sheet, currentWeek) {
    if (sheet.future || (currentWeek && String(sheet.weekStart) > currentWeek)) {
      return 'Only this week and past weeks can be submitted — the week of ' + dateLabel(sheet.weekStart) + ' has not started yet';
    }
    var t = totals(sheet);
    for (var i = 0; i < 7; i++) if (t.days[i] > MAX_DAY_HOURS) return dayOverMessage(sheet, i, t.days[i], false);
    if (!(t.week > 0)) return 'This timesheet has 0.00 hours — enter your hours before submitting';
    return null;
  }

  // Node (unit tests): the pure helpers only — no DOM here.
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { parseHours: parseHours, totals: totals, fmt: fmt, mondayOf: mondayOf, submitProblem: submitProblem, dateLabel: dateLabel, cellProblem: cellProblem };
    return;
  }

  // ── Access (drives the tab) ───────────────────────────────────────────────
  // Resolves null when the server answered, or an error message when it could
  // not be asked (server error, offline). Only a real answer changes access:
  // a failed request leaves the tab exactly as it was and is reported as an
  // error, never as "not available for your account".
  function refreshAccess() {
    if (!window.APP_USER) return Promise.resolve(null);
    if (isOwner()) { window.TIMESHEET_ACCESS = true; return Promise.resolve(null); }
    return api('/api/timesheets/me').then(function (r) {
      if (!r.ok || !r.data || typeof r.data.access !== 'string') {
        return (r.data && r.data.error) || 'Could not load timesheets';
      }
      var had = window.TIMESHEET_ACCESS;
      window.TIMESHEET_ACCESS = r.data.access !== 'none';
      state.list = r.data.timesheets || [];
      state.activities = r.data.activities || [];
      state.overheadActivities = r.data.overheadActivities || [];
      state.access = r.data.access;
      if (r.data.currentWeekStart) state.currentWeekStart = r.data.currentWeekStart;
      if (had !== window.TIMESHEET_ACCESS && typeof window.applyNavRoleVisibility === 'function') window.applyNavRoleVisibility();
      return null;
    });
  }

  // ── Contractor ────────────────────────────────────────────────────────────
  function openMine(weekStart) {
    state.mode = 'mine';
    state.weekStart = weekStart || state.weekStart || thisWeek();
    var el = root(); if (!el) return;
    if (!state.sheet) el.innerHTML = '<div class="ts-page"><p class="ts-sub">Loading timesheet…</p></div>';
    return refreshAccess().then(function (loadError) {
      if (loadError) {
        el.innerHTML = '<div class="ts-page"><div class="ts-error">' + esc(loadError) + ' — try again.</div>' +
          '<div class="ts-actions"><button class="btn" type="button" data-ts="retry">Try again</button></div></div>';
        return;
      }
      // TIMESHEETS-4: never ask for a week that has not started yet.
      if (state.currentWeekStart && state.weekStart > state.currentWeekStart) state.weekStart = state.currentWeekStart;
      if (!window.TIMESHEET_ACCESS) { el.innerHTML = '<div class="ts-page"><p class="ts-sub">Timesheets are not available for your account.</p></div>'; return; }
      if (state.access === 'pending-only') {
        // Full time: only open sheets (pending, or rejected/revoked to amend and resubmit).
        var pend = state.list.filter(function (t) { return t.status === 'pending' || t.status === 'rejected' || t.status === 'revoked'; });
        if (!pend.some(function (t) { return t.weekStart === state.weekStart; }) && pend.length) state.weekStart = pend[0].weekStart;
      }
      return api('/api/timesheets/me/week?date=' + encodeURIComponent(state.weekStart)).then(function (r) {
        if (!r.ok) { state.sheet = null; renderMine(r.data && r.data.error); return; }
        state.sheet = r.data.timesheet;
        renderMine();
      });
    });
  }

  function renderMine(error) {
    var el = root(); if (!el) return;
    var s = state.sheet;
    var html = '<div class="ts-page"><div class="ts-head"><div><h1>Timesheet</h1>' +
      '<div class="ts-sub">Hours for each day, filled in from your calendar. Change any value, add lines, then submit for approval.</div></div>' +
      '<div class="ts-actions"><span class="ts-weeknav">' +
      (state.access === 'full' ? '<button class="btn" type="button" data-ts="prev" aria-label="Previous week">‹</button>' : '') +
      '<span class="ts-weeklabel">Week of ' + esc(dmy(state.weekStart)) + '</span>' +
      (state.access === 'full' ? '<button class="btn" type="button" data-ts="next" aria-label="Next week"' + (state.weekStart >= thisWeek() ? ' disabled title="Future weeks open once they start"' : '') + '>›</button><button class="btn" type="button" data-ts="today">This week</button>' : '') +
      '</span></div></div>';
    if (error) html += '<div class="ts-error">' + esc(error) + '</div>';
    if (s) {
      html += '<div class="ts-actions" style="margin-bottom:12px">Status: <span class="ts-status ' + esc(s.status) + '">' + esc(STATUS_LABEL[s.status] || s.status) + '</span>';
      if (s.editable) {
        var why = submitProblem(s, state.currentWeekStart);
        html += '<button class="btn primary" type="button" data-ts="submit" aria-describedby="ts-submit-why"' + (why ? ' disabled' : '') + '>' + (s.status === 'draft' ? 'Submit for approval' : 'Resubmit') + '</button>' +
          '<span class="ts-sub" id="ts-submit-why" data-ts-why' + (why ? '' : ' hidden') + '>' + esc(why || '') + '</span>';
      }
      if (s.status === 'pending') html += '<button class="btn" type="button" data-ts="revoke">Revoke</button>';
      html += '</div>';
      if (s.status === 'pending') html += '<div class="ts-note">Waiting for approval. Revoke it if you need to change something.</div>';
      if (s.status === 'approved') html += '<div class="ts-note">Approved — this timesheet is locked.</div>';
      if (s.ownerComment && (s.status === 'rejected')) html += '<div class="ts-comment"><strong>Comment from the owner:</strong>\n' + esc(s.ownerComment) + '</div>';
      html += gridHtml(s, s.editable);
    }
    html += listHtml(state.list, false);
    html += '</div>';
    el.innerHTML = html;
  }

  // ── The grid (shared) ─────────────────────────────────────────────────────
  function gridHtml(s, editable) {
    var t = totals(s);
    var html = '<div class="ts-scroll"><table class="ts-grid"><thead><tr><th scope="col"></th>';
    s.days.forEach(function (d) {
      var dt = new Date(d.date + 'T00:00:00');
      html += '<th scope="col">' + esc(d.label) + '<small>' + dt.getDate() + '/' + (dt.getMonth() + 1) + '</small></th>';
    });
    html += '<th scope="col">Week</th></tr></thead><tbody>';
    s.clients.forEach(function (c) {
      html += '<tr class="ts-heading"><td colspan="9">' + esc(c.clientName) + '</td></tr>';
      c.lines.forEach(function (l) { html += lineHtml(l, editable); });
      if (editable) html += addRowHtml(c.clientId, state.activities);
    });
    html += '<tr class="ts-heading"><td colspan="9">Overheads</td></tr>';
    s.overheads.forEach(function (l) { html += lineHtml(l, editable); });
    if (editable) html += addRowHtml('', state.overheadActivities);
    if (!s.clients.length && !s.overheads.length && !editable) html += '<tr class="ts-line"><td colspan="9" class="ts-sub">Nothing recorded.</td></tr>';
    html += '<tr class="ts-total"><td>Total</td>' + t.days.map(function (h) { return '<td>' + fmt(h) + '</td>'; }).join('') + '<td class="ts-week" data-ts-week>' + fmt(t.week) + '</td></tr>';
    html += '</tbody></table></div>';
    return html;
  }

  function lineHtml(l, editable) {
    var html = '<tr class="ts-line" data-line="' + esc(l.id) + '"><td>' + esc(l.activity);
    if (editable && l.deletable) html += '<button class="ts-del" type="button" data-ts="del" data-line="' + esc(l.id) + '" aria-label="Remove ' + esc(l.activity) + ' line" title="Remove line">×</button>';
    html += '</td>';
    l.hours.forEach(function (h, i) {
      if (editable) {
        html += '<td><input class="ts-cell' + (l.edited[i] ? ' edited' : '') + '" type="text" inputmode="decimal" autocomplete="off" value="' + fmt(h) + '" data-line="' + esc(l.id) + '" data-day="' + i + '" data-prev="' + fmt(h) + '" aria-label="' + esc(l.activity) + ' hours, day ' + (i + 1) + '"></td>';
      } else {
        html += '<td>' + fmt(h) + '</td>';
      }
    });
    html += '<td class="ts-week">' + fmt(l.total) + '</td></tr>';
    return html;
  }

  function addRowHtml(clientId, activities) {
    if (!activities || !activities.length) return '';
    return '<tr class="ts-line"><td colspan="9"><span class="ts-add"><select data-add-client="' + esc(clientId) + '" aria-label="Activity for a new line">' +
      '<option value="">Add a line…</option>' + activities.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('') +
      '</select><button class="btn" type="button" data-ts="add" data-client="' + esc(clientId) + '">Add</button></span></td></tr>';
  }

  /** Recalculate the totals straight away from what is in the inputs. */
  function recalcLocal() {
    var s = state.sheet; if (!s) return;
    document.querySelectorAll('#ts-root input.ts-cell').forEach(function (inp) {
      var v = parseHours(inp.value);
      if (v == null) return;
      var line = findLine(s, inp.getAttribute('data-line'));
      if (line) line.hours[Number(inp.getAttribute('data-day'))] = v;
    });
    var t = totals(s);
    updateSubmitState();
    var row = document.querySelector('#ts-root tr.ts-total');
    if (row) {
      var cells = row.querySelectorAll('td');
      t.days.forEach(function (h, i) { cells[i + 1].textContent = fmt(h); });
      cells[8].textContent = fmt(t.week);
    }
    document.querySelectorAll('#ts-root tr.ts-line[data-line]').forEach(function (tr) {
      var line = findLine(s, tr.getAttribute('data-line'));
      if (line) tr.lastElementChild.textContent = fmt(line.hours.reduce(function (a, b) { return a + (Number(b) || 0); }, 0));
    });
  }
  /** Enable or disable Submit, with the reason beside it, from the grid as it stands. */
  function updateSubmitState() {
    var s = state.sheet; if (!s) return;
    var btn = document.querySelector('#ts-root [data-ts="submit"]');
    var why = document.querySelector('#ts-root [data-ts-why]');
    if (!btn) return;
    var problem = submitProblem(s, state.currentWeekStart);
    btn.disabled = !!problem;
    if (why) { why.textContent = problem || ''; why.hidden = !problem; }
  }
  function findLine(s, id) {
    var all = [];
    s.clients.forEach(function (c) { all = all.concat(c.lines); });
    all = all.concat(s.overheads);
    return all.find(function (l) { return String(l.id) === String(id); });
  }

  function saveCell(inp) {
    var prev = inp.getAttribute('data-prev');
    var v = parseHours(inp.value);
    if (v == null) {
      inp.value = prev; inp.classList.add('bad');
      setTimeout(function () { inp.classList.remove('bad'); }, 1200);
      toast('Hours must be a number from 0 to 24 — the previous value was kept.', true);
      recalcLocal();
      return;
    }
    inp.value = fmt(v);
    if (fmt(v) === prev) return;
    // TIMESHEETS-5: a day's total is capped at 24 h — refused here before it reaches the server.
    var over = cellProblem(state.sheet, inp.getAttribute('data-line'), Number(inp.getAttribute('data-day')), v, prev);
    if (over) {
      inp.value = prev; inp.classList.add('bad');
      setTimeout(function () { inp.classList.remove('bad'); }, 1200);
      toast(over + ' — the previous value was kept.', true);
      recalcLocal();
      return;
    }
    recalcLocal();
    state.saving++;
    api('/api/timesheets/' + state.sheet.id + '/lines/' + inp.getAttribute('data-line') + '/days/' + inp.getAttribute('data-day'), { method: 'PUT', body: { hours: v } })
      .then(function (r) {
        state.saving--;
        if (!r.ok) { inp.value = prev; recalcLocal(); toast((r.data && r.data.error) || 'Could not save', true); return; }
        inp.setAttribute('data-prev', fmt(v));
        inp.classList.add('edited');
        state.sheet = r.data.timesheet;
        recalcLocal();
      });
  }

  function afterChange(r, okMsg) {
    if (!r.ok) { toast((r.data && r.data.error) || 'Could not save', true); return; }
    if (okMsg) toast(okMsg);
    if (r.data && r.data.timesheet) state.sheet = r.data.timesheet;
    return state.mode === 'mine' ? openMine(state.weekStart) : openReviewSheet(state.sheet.id);
  }

  // ── Owner ─────────────────────────────────────────────────────────────────
  function openReview() {
    state.mode = 'review'; state.sheet = null;
    var el = root(); if (!el) return;
    el.innerHTML = '<div class="ts-page"><p class="ts-sub">Loading timesheets…</p></div>';
    return api('/api/timesheets/review').then(function (r) {
      if (!r.ok) { el.innerHTML = '<div class="ts-page"><div class="ts-error">' + esc((r.data && r.data.error) || 'Could not load timesheets') + '</div></div>'; return; }
      state.list = r.data.timesheets || [];
      renderReview();
    });
  }

  function renderReview() {
    var el = root(); if (!el) return;
    var counts = {};
    state.list.forEach(function (t) { counts[t.status] = (counts[t.status] || 0) + 1; });
    var filters = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['revoked', 'Revoked'], ['all', 'All']];
    var rows = state.filter === 'all' ? state.list : state.list.filter(function (t) { return t.status === state.filter; });
    var html = '<div class="ts-page"><div class="ts-head"><div><h1>Timesheets</h1><div class="ts-sub">Contractors’ weekly hours. Approve, reject with a comment, or unapprove.</div></div></div>';
    html += '<div class="ts-filters" role="tablist">' + filters.map(function (f) {
      return '<button type="button" role="tab" aria-selected="' + (state.filter === f[0]) + '" class="' + (state.filter === f[0] ? 'active' : '') + '" data-ts="filter" data-filter="' + f[0] + '">' + f[1] + (f[0] !== 'all' && counts[f[0]] ? ' (' + counts[f[0]] + ')' : '') + '</button>';
    }).join('') + '</div>';
    html += listHtml(rows, true);
    html += '</div>';
    el.innerHTML = html;
  }

  function listHtml(rows, withName) {
    var html = '<div class="ts-list"><h3>' + (withName ? 'Submitted timesheets' : 'Your timesheets') + '</h3>';
    if (!rows.length) return html + '<div class="ts-empty">No timesheets here.</div></div>';
    rows.forEach(function (t) {
      html += '<button type="button" class="ts-row' + (t.status === 'revoked' ? ' revoked' : '') + '" data-ts="open" data-id="' + esc(t.id) + '" data-week="' + esc(t.weekStart) + '">' +
        '<span>' + (withName ? '<strong>' + esc(t.userName || '') + '</strong><br>' : '') + 'Week of ' + esc(dmy(t.weekStart)) + '</span>' +
        '<span class="ts-hide-sm">' + (t.submittedAt ? 'Submitted ' + esc(dmy(t.submittedAt)) : '') + '</span>' +
        '<span class="num ts-hide-sm">' + fmt(t.weekTotal) + ' h</span>' +
        '<span><span class="ts-status ' + esc(t.status) + '">' + esc(STATUS_LABEL[t.status] || t.status) + '</span></span></button>';
    });
    return html + '</div>';
  }

  function openReviewSheet(id) {
    state.mode = 'review-sheet';
    var el = root(); if (!el) return;
    return api('/api/timesheets/' + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'Could not open the timesheet', true); return openReview(); }
      state.sheet = r.data.timesheet;
      var s = state.sheet;
      var html = '<div class="ts-page' + (s.status === 'revoked' ? '' : '') + '"><div class="ts-head"><div><h1>' + esc(s.userName || 'Timesheet') + '</h1>' +
        '<div class="ts-sub">Week of ' + esc(dmy(s.weekStart)) + '</div></div>' +
        '<div class="ts-actions"><button class="btn" type="button" data-ts="back">‹ All timesheets</button>' +
        '<button class="btn" type="button" data-ts="history" data-user="' + esc(s.userId) + '">Their history</button></div></div>';
      html += '<div class="ts-actions" style="margin-bottom:12px">Status: <span class="ts-status ' + esc(s.status) + '">' + esc(STATUS_LABEL[s.status] || s.status) + '</span></div>';
      if (s.status === 'revoked') html += '<div class="ts-note">Revoked by ' + esc(s.userName || 'the therapist') + (s.revokedAt ? ' on ' + esc(dmy(s.revokedAt)) : '') + '. Kept here for the record.</div>';
      if (s.ownerComment) html += '<div class="ts-note"><strong>Your comment:</strong> ' + esc(s.ownerComment) + '</div>';
      html += '<div class="' + (s.status === 'revoked' ? 'ts-greyed' : '') + '">' + gridHtml(s, false) + '</div>';
      if (s.status === 'pending') {
        html += '<div class="ts-decide"><label for="ts-comment"><strong>Comment</strong> <span class="ts-sub">(optional — shown to them if you reject)</span></label>' +
          '<textarea id="ts-comment" maxlength="2000"></textarea>' +
          '<div class="ts-actions"><button class="btn primary" type="button" data-ts="approve">Approve</button><button class="btn" type="button" data-ts="reject">Reject</button></div></div>';
      }
      if (s.status === 'approved') html += '<div class="ts-decide"><div class="ts-actions"><button class="btn" type="button" data-ts="unapprove">Unapprove</button><span class="ts-sub">Unlocks it and returns it to Pending.</span></div></div>';
      html += '</div>';
      el.innerHTML = html;
    });
  }

  function openHistory(userId) {
    state.mode = 'history';
    return api('/api/timesheets/user/' + encodeURIComponent(userId)).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || 'Could not load history', true); return; }
      var el = root(); if (!el) return;
      el.innerHTML = '<div class="ts-page"><div class="ts-head"><div><h1>' + esc(r.data.user.name) + '</h1><div class="ts-sub">Every timesheet, before and after any change to ' +
        (r.data.user.employmentType === 'contractor' ? 'Contractor' : 'Full time') + '.</div></div>' +
        '<div class="ts-actions"><button class="btn" type="button" data-ts="back">‹ All timesheets</button></div></div>' +
        listHtml((r.data.timesheets || []).filter(function (t) { return t.status !== 'draft'; }), false) + '</div>';
    });
  }

  // ── Events ────────────────────────────────────────────────────────────────
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#ts-root [data-ts]');
    if (!b) return;
    var a = b.getAttribute('data-ts');
    var s = state.sheet;
    if (a === 'prev') return openMine(addDays(state.weekStart, -7));
    if (a === 'next') { if (state.weekStart >= thisWeek()) return; return openMine(addDays(state.weekStart, 7)); }
    if (a === 'today') return openMine(thisWeek());
    if (a === 'retry') return openMine(state.weekStart);
    if (a === 'filter') { state.filter = b.getAttribute('data-filter'); return renderReview(); }
    if (a === 'back') return openReview();
    if (a === 'history') return openHistory(b.getAttribute('data-user'));
    if (a === 'open') return isOwner() ? openReviewSheet(b.getAttribute('data-id')) : openMine(b.getAttribute('data-week'));
    if (!s) return;
    if (a === 'add') {
      var cid = b.getAttribute('data-client');
      var sel = b.parentNode.querySelector('select');
      if (!sel || !sel.value) { toast('Choose an activity first', true); return; }
      b.disabled = true;
      return api('/api/timesheets/' + s.id + '/lines', { method: 'POST', body: { clientId: cid || null, activity: sel.value } }).then(function (r) { b.disabled = false; return afterChange(r); });
    }
    if (a === 'del') {
      return confirmIt('Remove this line?').then(function (yes) {
        if (!yes) return;
        return api('/api/timesheets/' + s.id + '/lines/' + b.getAttribute('data-line'), { method: 'DELETE' }).then(function (r) { return afterChange(r); });
      });
    }
    if (a === 'submit') {
      if (state.saving) { toast('Still saving — try again in a moment', true); return; }
      var problem = submitProblem(s, state.currentWeekStart);
      if (problem) { toast(problem, true); return; }
      return confirmIt('Submit ' + fmt(totals(s).week) + ' hours for the week of ' + dmy(s.weekStart) + ' for approval?').then(function (yes) {
        if (!yes) return;
        return api('/api/timesheets/' + s.id + '/submit', { method: 'POST' }).then(function (r) { return afterChange(r, 'Timesheet submitted'); });
      });
    }
    if (a === 'revoke') {
      return confirmIt('Revoke this timesheet? It goes back to you to edit and resubmit.').then(function (yes) {
        if (!yes) return;
        return api('/api/timesheets/' + s.id + '/revoke', { method: 'POST' }).then(function (r) { return afterChange(r, 'Timesheet revoked'); });
      });
    }
    if (a === 'approve' || a === 'reject' || a === 'unapprove') {
      var comment = ($('ts-comment') && $('ts-comment').value) || '';
      var msg = a === 'approve' ? 'Approve this timesheet? It will be locked.' : a === 'reject' ? 'Reject this timesheet?' + (comment.trim() ? '' : ' (no comment)') : 'Unapprove this timesheet? It returns to Pending.';
      return confirmIt(msg).then(function (yes) {
        if (!yes) return;
        b.disabled = true;
        return api('/api/timesheets/' + s.id + '/' + a, { method: 'POST', body: a === 'reject' ? { comment: comment } : {} })
          .then(function (r) { b.disabled = false; return afterChange(r, a === 'approve' ? 'Approved' : a === 'reject' ? 'Rejected' : 'Unapproved'); });
      });
    }
  });
  document.addEventListener('change', function (e) {
    if (e.target.matches && e.target.matches('#ts-root input.ts-cell')) saveCell(e.target);
  });
  document.addEventListener('input', function (e) {
    if (e.target.matches && e.target.matches('#ts-root input.ts-cell')) recalcLocal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.matches && e.target.matches('#ts-root input.ts-cell')) { e.preventDefault(); e.target.blur(); }
  });

  // ── Boot ──────────────────────────────────────────────────────────────────
  function open() {
    if (isOwner()) return openReview();
    return openMine();
  }
  window.Timesheets = { open: open, refreshAccess: refreshAccess };

  var tries = 0;
  (function waitForUser() {
    if (window.APP_USER) { refreshAccess(); return; }
    if (tries++ < 60) setTimeout(waitForUser, 500);
  })();
  (function watchView() {
    var view = $('view-timesheets');
    if (!view || typeof MutationObserver !== 'function') return;
    var last = 0;
    new MutationObserver(function () {
      if (view.classList.contains('active') && Date.now() - last > 400) { last = Date.now(); open(); }
    }).observe(view, { attributes: true, attributeFilter: ['class'] });
  })();

})();
