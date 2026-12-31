/* ═══════════════════════════════════════════════════════════════════════════
   DAILY & WEEKLY SNAPSHOT — portal module

   Lifted out of mockup_v3.html unchanged (2026-08-23). This is the whole
   reporting domain behind the header's snapshot icon — about 1,340 lines —
   moved without a change to what any of it does.

   WHAT IS HERE
     Panel shell     openReportPanel / closeReportPanel / switchReportMode /
                     reportNavDate / renderReportPanel / rptOpenDay, the
                     Escape handler, and the _report* panel state
     Targets         RPT_BILLABLE_TYPES and the RPT_*_TARGET_H defaults that
                     Settings → Reports overrides through window.*
     Data helpers    the _rpt* layer — date/day keys, session classification,
                     metrics, travel, missing locations, formatting
     Today's work    the Snapshot Day V2 unified reminder/task list (snap*,
                     sw*, and their __snap / __sw state) rendered in the daily panel.
                     It has no other entry point: the report panel is the only
                     surface that loads it, so it belongs to this domain and
                     travels with it.
     Renderers       buildDailyReportHTML / buildWeeklyReportHTML and the
                     _rptDailyAttn /
                     _rptWeeklyAttn / _rptCard / _rptEmpty helpers

   NOT A MODULE PATTERN, DELIBERATELY
   No IIFE and no namespace object. Every function below is called by name
   from an onclick= attribute in the shell's markup, from the shell's inline
   script, or from HTML this file itself builds, so all of it stays global
   exactly as it was. Nothing is renamed, nothing is wrapped, and the file is
   not strict-mode — because the inline script it came from is not either, and
   'use strict' would be a behaviour change wearing a tidy-up's clothes.

   The top-level `var`s matter for the same reason. applyUserSettings() in the
   shell writes window.RPT_DAILY_TARGET_H / window.RPT_WEEKLY_TARGET_H and
   reads window._reportOpen; a classic script's top-level `var` is that same
   window property, so the two halves keep talking exactly as before.

   LOAD ORDER
   Loaded with defer, so it executes after every inline <script> in the shell
   has parsed and before DOMContentLoaded — the same position it held as the
   last-but-one inline block. It reaches the shell's globals at call time:
   escapeHtml(), showToast(), opIcon(), switchTab(), gotoToday(), mapsLink(),
   fmtMin(), computeDayTravelSegments(), __perthParts()/__perthDateStr(),
   window.DAY_DATES, window.__outlookEventsCache, window.APP_SETTINGS,
   window.APP_USER and window.OpalUndo. The shell's only parse-time touch of
   this domain is _applySettingsAtBoot() → applyUserSettings(), which reads
   window._reportOpen behind a `typeof … !== 'undefined'` guard and finds it
   undefined — exactly as it did when this block sat further down the file.

   WHAT STAYED IN THE SHELL
   The #report-overlay / #report-modal markup and every #report-*, .rpt-* and
   .sw-* style rule. Moving those needs a templating step this repository does
   not have, and moving the CSS would change cascade order for no gain; the
   point of the move was the logic.
   ═══════════════════════════════════════════════════════════════════════════ */

// ═══════════════════════════════════════════════════════════════
//  TASK #117 — DAILY & WEEKLY SNAPSHOT REPORT
// ═══════════════════════════════════════════════════════════════

var _reportOpen  = false;
var _reportMode  = 'daily';   // 'daily' | 'weekly'
var _reportDate  = null;      // Date object

var RPT_BILLABLE_TYPES   = new Set(['therapy','initial','assessment','mdt','report']);
var RPT_DAILY_TARGET_H   = 5.0;   // default hours/day  (overridden by settings when available)
var RPT_WEEKLY_TARGET_H  = 25.0;  // default hours/week

// ── Open / close ─────────────────────────────────────────────

/* The panel zooms out of whatever opened it and shrinks back into it on
   close, so it is obvious where it came from. `source` is the element that
   triggered it; anything without one (auto-open on sign-in, the help panel)
   anchors to the header calendar icon, which is the panel's home. */
function reportPanelAnchorTo(source) {
  var modal = document.getElementById('report-modal');
  var el = (source && source.getBoundingClientRect) ? source
         : document.querySelector('[data-help="header-report"]');
  if (!el) { modal.style.removeProperty('--rpt-ox'); modal.style.removeProperty('--rpt-oy'); return null; }
  var r = el.getBoundingClientRect();
  // At rest the modal is centred (translate(-50%,-50%)), so its untransformed
  // box sits at these coordinates regardless of the scale mid-transition.
  var left = window.innerWidth / 2 - modal.offsetWidth / 2;
  var top  = window.innerHeight / 2 - modal.offsetHeight / 2;
  modal.style.setProperty('--rpt-ox', Math.round(r.left + r.width / 2 - left) + 'px');
  modal.style.setProperty('--rpt-oy', Math.round(r.top + r.height / 2 - top) + 'px');
  return el;
}

var _reportAnchorEl = null;
var _reportGenieAnim = null;

/* Panel motion: a short, straight scale-and-fade toward the anchor
   (transform-origin is set by reportPanelAnchorTo), so it reads as "into
   the calendar icon" without any stretch or shear. Web Animations API so
   the close can be cancelled by a reopen mid-flight. `dir` is 'in'
   (opening) or 'out' (closing). Returns the Animation, or null when
   unsupported. */
function reportPanelGenie(modal, dir, onDone) {
  if (!modal.animate) return null;
  if (_reportGenieAnim) { try { _reportGenieAnim.cancel(); } catch (_) {} }
  var T = 'translate(-50%,-50%) ';
  var frames;
  if (dir === 'out') {
    frames = [
      { transform: T + 'scale(1)',    opacity: 1, offset: 0 },
      { transform: T + 'scale(0.9)',  opacity: 0.6, offset: 0.45 },
      { transform: T + 'scale(0.55)', opacity: 0, offset: 1 }
    ];
  } else {
    frames = [
      { transform: T + 'scale(0.55)', opacity: 0, offset: 0 },
      { transform: T + 'scale(0.9)',  opacity: 0.6, offset: 0.35 },
      { transform: T + 'scale(1)',    opacity: 1, offset: 1 }
    ];
  }
  modal.classList.add('genie');
  var a = modal.animate(frames, {
    duration: dir === 'out' ? 180 : 220,
    easing: dir === 'out' ? 'cubic-bezier(0.4,0,1,1)' : 'cubic-bezier(0.2,0.8,0.2,1)',
    fill: 'forwards'
  });
  _reportGenieAnim = a;
  // On finish, hand over to the caller *before* dropping the animation's
  // forwards fill: cancelling first would snap the panel back to its `.open`
  // state for a frame (the visible flash on close) and then CSS-transition
  // it out.
  var settled = false;
  var settle = function (finished) {
    if (settled) return; settled = true;
    modal.classList.remove('genie');
    if (_reportGenieAnim === a) { _reportGenieAnim = null; }
    if (finished && typeof onDone === 'function') { try { onDone(); } catch (_) {} }
    try { a.cancel(); } catch (_) {}
  };
  a.onfinish = function () { settle(true); };
  a.oncancel = function () { settle(false); };
  return a;
}
function reportPanelPulseAnchor(el) {
  if (!el) return;
  el.classList.remove('rpt-anchor-pulse');
  void el.offsetWidth; // restart the animation if it is still running
  el.classList.add('rpt-anchor-pulse');
  setTimeout(function () { el.classList.remove('rpt-anchor-pulse'); }, 450);
}

function openReportPanel(mode, source) {
  if (typeof snapLoad === 'function') snapLoad().then(function () { try { renderReportPanel(); } catch (_) {} });
  _reportMode = mode || 'daily';
  if (!_reportDate) _reportDate = new Date();
  _reportOpen = true;
  renderReportPanel();
  _reportAnchorEl = reportPanelAnchorTo(source);
  reportPanelPulseAnchor(_reportAnchorEl);
  var modal = document.getElementById('report-modal');
  document.getElementById('report-overlay').classList.add('open');
  modal.classList.add('open');
  reportPanelGenie(modal, 'in');
}

/* Auto-open on sign-in: owners, admins and therapists see the Today
   snapshot once per browser session as a reminder of the day ahead.
   Waits for the calendar's event cache so the panel is not empty on first
   paint, skips read-only accounts, honours the org "Daily & Weekly Reports"
   flag, and never re-opens on a plain reload within the same session. */
function autoOpenDailySnapshot() {
  var u = window.APP_USER;
  if (!u || ['owner', 'admin', 'therapist'].indexOf(u.role) === -1) return;
  var ff = ((window.APP_ORG_SETTINGS || {}).featureFlags) || {};
  if (ff.dailyWeeklyReports === false) return;
  var key = 'snapshot_auto_shown:' + u.id;
  try {
    // A fresh sign-in (flag set by login.html) always shows it; otherwise
    // only once per browser session, so reloads stay quiet.
    var fresh = sessionStorage.getItem('snapshot_just_signed_in');
    sessionStorage.removeItem('snapshot_just_signed_in');
    if (!fresh && sessionStorage.getItem(key)) return;
  } catch (_) { return; }
  // Give the calendar cache a brief chance to fill so the first paint is
  // not empty, but never hold the panel back: it must be up within ~3s of
  // landing. openReportPanel re-renders once the day's data has loaded.
  (function whenEventsReady(attempt) {
    var loaded = (window.__outlookEventsCache || []).length > 0;
    if (!loaded && attempt < 6) { setTimeout(function () { whenEventsReady(attempt + 1); }, 250); return; }
    if (_reportOpen) return;
    try { sessionStorage.setItem(key, '1'); } catch (_) {}
    _reportDate = new Date();
    openReportPanel('daily');
  })(0);
}

function closeReportPanel() {
  _reportOpen = false;
  var overlay = document.getElementById('report-overlay');
  var modal = document.getElementById('report-modal');
  // Fade the overlay while the panel shrinks back to its anchor; the
  // overlay stays in the DOM until the transition has finished.
  overlay.classList.remove('open');
  overlay.classList.add('closing');
  var anchor = _reportAnchorEl;
  var done = function () {
    if (_reportOpen) return; // reopened mid-flight
    modal.classList.remove('open');
    overlay.classList.remove('closing');
    reportPanelPulseAnchor(anchor); // the panel has landed — flash where it went
  };
  var anim = reportPanelGenie(modal, 'out', done);
  if (!anim) { done(); }
}

function switchReportMode(mode) {
  _reportMode = mode;
  renderReportPanel();
}

function reportNavDate(delta) {
  if (!_reportDate) _reportDate = new Date();
  var d = new Date(_reportDate);
  if (_reportMode === 'daily') {
    d.setDate(d.getDate() + delta);
  } else {
    d.setDate(d.getDate() + delta * 7);
  }
  _reportDate = d;
  renderReportPanel();
}

function renderReportPanel() {
  var role = (window.APP_USER && window.APP_USER.role) || 'therapist';
  var content = document.getElementById('report-content');
  if (!content) return;
  content.innerHTML = _reportMode === 'daily'
    ? buildDailyReportHTML(_reportDate || new Date(), role)
    : buildWeeklyReportHTML(_reportDate || new Date(), role);
  _rptUpdateHeader();
}

function _rptUpdateHeader() {
  var el = document.getElementById('report-date-label');
  if (!el || !_reportDate) return;
  var d = _reportDate;
  if (_reportMode === 'daily') {
    el.textContent = d.toLocaleDateString('en-AU', { weekday:'long', day:'numeric', month:'long', year:'numeric' });
  } else {
    var day  = d.getDay();
    var diff = day === 0 ? -6 : 1 - day;
    var mon  = new Date(d); mon.setDate(d.getDate() + diff);
    var sun  = new Date(mon); sun.setDate(mon.getDate() + 6);
    el.textContent = mon.toLocaleDateString('en-AU', { day:'numeric', month:'short' })
      + ' – ' + sun.toLocaleDateString('en-AU', { day:'numeric', month:'short', year:'numeric' });
  }
  document.querySelectorAll('.report-tab').forEach(function(t) {
    t.classList.toggle('active', t.dataset.mode === _reportMode);
  });
}

// ── Data helpers ─────────────────────────────────────────────

// The PERTH date (25 Nov 2026): toISOString() gave the UTC date, so before
// 8am the panel showed yesterday as "Today" and the week shifted a day.
var _rptPerthFmt = null;
function _rptDateKey(date) {
  var d = (date instanceof Date) ? date : new Date(date);
  try {
    if (!_rptPerthFmt) _rptPerthFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit' });
    return _rptPerthFmt.format(d);
  } catch (_) { return d.toISOString().slice(0, 10); }
}

// DAY_DATES is the shell's top-level const — never on window, so the
// window lookup always missed (no travel, no gaps in the snapshot).
function _rptDayDates() {
  return (typeof DAY_DATES !== 'undefined' && DAY_DATES) ? DAY_DATES : (window.DAY_DATES || null);
}
function _rptDayKey(dateStr) {
  var dd = _rptDayDates();
  if (!dd) return null;
  var found = null;
  Object.keys(dd).forEach(function(k) {
    if (dd[k] === dateStr) found = k;
  });
  return found;
}

/* ── Billable hours, as invoicing counts them (25 Nov 2026) ──────────────
   Owner: whatever we invoice is billable. The server applies the invoicing
   rules (GET /api/snapshot/billable-hours, billing/snapshot-hours.js) and
   returns per Perth day: billable work, client travel, cancellations. The
   panel never works billable hours out itself any more. Fetched a Mon–Sun
   week at a time, kept for a minute; the panel redraws when it lands. */
var _rptHours = {};          // 'YYYY-MM-DD' → day from the server
var _rptHoursAt = {};        // week start → fetched at (ms) / 'loading'
var _rptWeekHours = {};      // week start (Perth Monday) → the server's week (billable / booked / notCounted / travel)
/* Calendar saves and block-review changes make the cached weeks stale: drop them. */
function _rptHoursInvalidate() {
  _rptHoursAt = {};
  if (_reportOpen) { try { renderReportPanel(); } catch (_) {} }
}
['opal:events-loaded', 'opal:session-moved', 'opal:block-review-changed', 'opal:billing-changed'].forEach(function (n) {
  try { window.addEventListener(n, _rptHoursInvalidate); } catch (_) {}
});
function _rptWeekKeyFor(dateStr) {
  var d = new Date(dateStr + 'T00:00:00Z');
  var dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (dow === 0 ? -6 : 1 - dow));
  return d.toISOString().slice(0, 10);
}
function _rptEnsureHours(dateStr) {
  var from = _rptWeekKeyFor(dateStr);
  var at = _rptHoursAt[from];
  if (at === 'loading' || (typeof at === 'number' && Date.now() - at < 60000)) return;
  _rptHoursAt[from] = 'loading';
  // The server snaps the date to its Perth Monday and plans the week with invoicing's own code.
  fetch('/api/snapshot/billable-hours?date=' + encodeURIComponent(dateStr), { credentials: 'include' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) {
      _rptHoursAt[from] = Date.now();
      if (j && j.from) _rptWeekHours[j.from] = j;
      if (j && j.days) Object.keys(j.days).forEach(function (k) { _rptHours[k] = j.days[k]; });
      if (_reportOpen) { try { renderReportPanel(); } catch (_) {} }
    })
    .catch(function () { _rptHoursAt[from] = Date.now() - 50000; });   // retry in ~10 s
}
/* The day's hours on a metrics object: billableMin = work + client travel. */
function _rptApplyHours(metrics, dateStr) {
  var h = _rptHours[dateStr];
  _rptEnsureHours(dateStr);
  metrics.hoursLoaded = !!h;
  metrics.workMin = h ? h.workMin : 0;
  metrics.clientTravelMin = h ? h.travelMin : 0;
  metrics.cancelledMin = h ? h.cancelledMin : 0;
  metrics.cancelledCount = h ? h.cancelledCount : 0;
  metrics.bookedAheadMin = h ? (h.bookedMin || 0) : 0;   // booked, not over yet
  metrics.heldMin = h ? (h.heldMin || 0) : 0;             // held by a billing detail
  metrics.billableMin = metrics.workMin + metrics.clientTravelMin;
  // Booked calendar time (cancelled already left out) that is neither billed work,
  // still to come, nor held by a billing detail. Travel is not booked time, so it
  // never comes off this figure. A charged cancellation is in work / held
  // but not in booked time, so it is added back; a did-not-attend is still booked on
  // the calendar and already shown under Cancellations, so it comes off.
  metrics.nonBillableMin = h ? Math.max(0, Math.round(metrics.totalMin - metrics.workMin - metrics.bookedAheadMin - metrics.heldMin
    + (h.chargedCancelledMin || 0) - (h.absentMin || 0))) : 0;
  metrics.billingNotes = h ? { issues: h.issueCount || 0, shares: h.heldShares || 0, untimed: h.untimedBlocks || 0, unpriced: h.unpricedLegs || 0, dna: h.dnaCount || 0 } : null;
  return metrics;
}
/* h:mm from minutes (the line quantities are 4 dp hours; minutes are exact to 2 dp). */
function _rptHmm(min) { var m = Math.round(Number(min) || 0); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); }
/* The week as invoicing would bill it: billable, booked, not counted yet, travel compared. */
function _rptWeekBreakdown(w) {
  if (!w || !w.billable) return '';
  var b = w.billable, n = w.notCounted || {}, bk = w.booked || {}, t = w.travel || {};
  var row = function (label, hrs, min, note) {
    return '<tr><td>' + label + '</td><td title="' + hrs + ' h">' + _rptHmm(min) + '</td><td>' + (note || '') + '</td></tr>';
  };
  var html = '<div class="rpt-section"><div class="rpt-section-title">Billable this week (as invoiced)</div><table class="rpt-bill-table">';
  html += row('Sessions', b.sessions.hours, b.sessions.minutes, b.sessions.count + ' (' + b.sessions.telehealth + ' telehealth, ' + b.sessions.chargedCancellations + ' charged cancellation' + (b.sessions.chargedCancellations === 1 ? '' : 's') + ')');
  html += row('Case noting / NF2F', b.nf2f.hours, b.nf2f.minutes, b.nf2f.count + ' client share' + (b.nf2f.count === 1 ? '' : 's'));
  html += row('Reports', b.reports.hours, b.reports.minutes, String(b.reports.count));
  html += row('Travel', b.travel.hours, b.travel.minutes, b.travel.km ? b.travel.km + ' km' : '');
  html += '<tr class="rpt-bill-total"><td>Total</td><td title="' + b.total.hours + ' h">' + _rptHmm(b.total.minutes) + '</td><td>' + b.total.hours + ' h</td></tr></table>';
  var booked = (bk.sessions ? bk.sessions.minutes : 0) + (bk.blocks ? bk.blocks.minutes : 0);
  if (booked) html += '<div class="rpt-billing-notes">Booked, not yet billable: ' + _rptHmm(booked) + ' (' + ((bk.sessions || {}).count || 0) + ' sessions, ' + ((bk.blocks || {}).count || 0) + ' blocks)</div>';
  var nc = [
    ['heldForReview', 'held for block review'], ['reportsAwaitingDecision', 'reports awaiting a Bill decision'],
    ['nf2fUnresolved', 'non-face-to-face with no time entered'], ['nf2fTimerRunning', 'timers still running'],
    ['billingIssue', 'held by a billing detail (zone, rate, location)'], ['awaitingCompletion', 'awaiting completion'],
    ['cancelled', 'cancelled'], ['didNotAttend', 'did not attend'], ['notBillable', 'not billable']];
  var items = [];
  nc.forEach(function (p) { var x = n[p[0]]; if (x && x.count) items.push('<li>' + x.count + ' ' + p[1] + ' · ' + _rptHmm(x.minutes) + '</li>'); });
  var tn = n.travelNotComputable || {};
  if (tn.days || tn.deferredDays) items.push('<li>Travel not computable on ' + ((tn.days || 0) + (tn.deferredDays || 0)) + ' day(s)' + (tn.legs ? ' · ' + tn.legs + ' leg(s) failed' : '') + (tn.notLookedUpLegs ? ' · ' + tn.notLookedUpLegs + ' leg(s) not looked up yet' : '') + (tn.deferredDays ? ' · waiting on billing details for another session that day' : '') + '</li>');
  if (items.length) html += '<div class="rpt-section-sub">Not counted yet</div><ul class="rpt-bill-list">' + items.join('') + '</ul>';
  if (t.calendarMinutes || t.billedMinutes) {
    var tDiff = Math.round(Number(t.difference) || 0);
    html += '<div class="' + (tDiff ? 'rpt-billing-notes' : 'rpt-billing-info') + '">Travel: calendar shows ' + _rptHmm(t.calendarMinutes) + ', billed ' + _rptHmm(t.billedMinutes);
    if (tDiff) html += ' — ' + _rptHmm((t.explained || {}).routeRules) + ' route rules (via home billed as the lesser drive, legs that are not client travel), ' + _rptHmm((t.explained || {}).capsAndShares) + ' caps / shares';
    html += '</div>';
  }
  return html + '</div>';
}
function _rptHoursCell(metrics, min) { return metrics.hoursLoaded ? _rptFmtH(min) : '…'; }
function _rptBillingNotes(n) {
  if (!n) return '';
  var out = [];
  var held = (n.issues || 0) + (n.shares || 0);
  if (held) {
    var parts = [];
    if (n.issues) parts.push(n.issues + ' session' + (n.issues === 1 ? '' : 's'));
    if (n.shares) parts.push(n.shares + ' client-note share' + (n.shares === 1 ? '' : 's'));
    out.push(parts.join(' and ') + (held === 1 ? ' needs' : ' need') + ' billing details before invoicing');
  }
  if (n.untimed) out.push(n.untimed + ' non-face-to-face block' + (n.untimed === 1 ? '' : 's') + ' with no time entered');
  if (n.unpriced) out.push(n.unpriced + ' drive' + (n.unpriced === 1 ? '' : 's') + ' not yet priced by the calendar');
  return out.length ? '<div class="rpt-billing-notes">' + out.join(' · ') + '</div>' : '';
}

// Classify an Outlook event into a report type based on its categories array.
function _rptClassifyType(cats, eventType) {
  var lc = (cats || []).map(function(c) { return (c || '').toLowerCase(); });
  if (lc.some(function(c) { return c === 'travel'; }))                               return 'travel';
  if (lc.some(function(c) { return c.includes('client') || c.includes('appoint'); })) return 'therapy';
  if (lc.some(function(c) { return c.includes('report'); }))                          return 'report';
  // Case Management is billable work, not admin (backend sync-utils agrees).
  if (lc.some(function(c) { return c.includes('case management'); }))                 return 'report';
  if (lc.some(function(c) { return c.includes('case') || c.includes('admin'); }))     return 'admin';
  if (lc.some(function(c) { return c.includes('cpd') || c.includes(' pd'); }))        return 'cpd';
  // Only an MDT is billable; a staff "Meetings" block is not (25 Nov 2026).
  if (lc.some(function(c) { return c.includes('mdt'); }))                             return 'mdt';
  if (lc.some(function(c) { return c.includes('meeting'); }))                         return 'meeting';
  if (lc.some(function(c) { return c.includes('leave') || c.includes('sick') || c.includes('annual'); })) return 'leave';
  return eventType || 'outlook';
}

// Return sessions for a given date string (YYYY-MM-DD, Perth time).
// Reads directly from __outlookEventsCache (all synced events regardless of
// which week is displayed in the calendar), then adds any SESSIONS entries
// that are not yet in the cache. This fixes the "no appointments" bug that
// occurred when the snapshot date was not the currently displayed week.
function _rptSessionsForDate(dateStr) {
  var events = [];
  var seen   = new Set();

  // Primary: live event cache — all events from /api/events
  (window.__outlookEventsCache || []).forEach(function(e) {
    if (!e || !e.start_time || e.is_deleted) return;
    // Use Perth-aware date comparison
    var eDateStr = (typeof __perthDateStr === 'function')
      ? __perthDateStr(new Date(e.start_time))
      : e.start_time.slice(0, 10);
    if (eDateStr !== dateStr) return;
    if (seen.has(e.id)) return;
    seen.add(e.id);
    var startD = new Date(e.start_time);
    var endD   = new Date(e.end_time || e.start_time);
    var sp = (typeof __perthParts === 'function') ? __perthParts(startD) : { hour: String(startD.getHours()), minute: String(startD.getMinutes()) };
    var ep = (typeof __perthParts === 'function') ? __perthParts(endD)   : { hour: String(endD.getHours()),   minute: String(endD.getMinutes()) };
    var cats = Array.isArray(e.categories) ? e.categories : [];
    events.push({
      id:           e.id,
      title:        e.title || '(No title)',
      type:         _rptClassifyType(cats, e.event_type),
      startH:       parseInt(sp.hour, 10),
      startM:       parseInt(sp.minute, 10),
      endH:         parseInt(ep.hour, 10),
      endM:         parseInt(ep.minute, 10),
      patient:      e.client_name || e.patient_name || null,
      clientKey:    e.client_id || e.client_name || null,
      location:     e.location || e.address || null,
      address:      e.address  || e.location || null,
      suburb:       null,
      categories:   cats,
      cancelled:    String(e.status || '').toLowerCase() === 'cancelled',
      cancelCharged: !!(e.custom_metadata && e.custom_metadata.cancellation && e.custom_metadata.cancellation.charge === true),
      source:       e.source || 'outlook',
      dbId:         e.id,
      booking:      (e.custom_metadata && e.custom_metadata.booking) || null,
      outlookSynced: true,
    });
  });

  // Secondary: SESSIONS registry — app-created events not yet synced to cache
  var dayKey = _rptDayKey(dateStr);
  if (dayKey) {
    Object.values(window.SESSIONS || {}).forEach(function(s) {
      if (!s || s.day !== dayKey || s.cancelled || s.outlookSynced) return;
      if (seen.has(s.id)) return;
      seen.add(s.id);
      events.push(s);
    });
  }

  events.sort(function(a, b) {
    return (a.startH * 60 + (a.startM || 0)) - (b.startH * 60 + (b.startM || 0));
  });

  console.debug('[Snapshot] ' + dateStr + ': ' + events.length + ' events' +
    ' (cache=' + (window.__outlookEventsCache ? window.__outlookEventsCache.length : 0) +
    ' total, dayKey=' + (dayKey || 'none') + ')');
  return events;
}

/* A no-show is charged (31 Dec 2026), so it stays billable; any other mark is not. */
function _rptBills(mark) { return !mark || mark === 'no_show_charged'; }

/* 'no_show_charged' | 'did_not_attend' | 'cancelled' for a session marked so on its billing row, which the
   calendar event does not carry; null otherwise, or before the hours load. */
function _rptMark(s, dateStr) {
  var h = _rptHours[dateStr];
  return (h && h.marks && s.dbId != null && h.marks[s.dbId]) || null;
}

function _rptMetrics(sessions) {
  var billableMin = 0, nonBillableMin = 0, totalMin = 0;
  var clients = new Set(), appts = 0;
  sessions.forEach(function(s) {
    if (s.type === 'travel' || s.type === 'leave' || s.cancelled) return;
    var dur = ((s.endH || s.startH) - s.startH) * 60 + ((s.endM || 0) - (s.startM || 0));
    if (dur <= 0) dur = 60;
    totalMin += dur;
    appts++;
    if (RPT_BILLABLE_TYPES.has(s.type)) {
      billableMin += dur;
    } else {
      nonBillableMin += dur;
    }
    // A client is a person the event names (Splose id, else name) — never an event title.
    var ck = s.clientKey || s.patient;
    if (ck) clients.add(String(ck).trim().toLowerCase());
  });
  return { billableMin: billableMin, nonBillableMin: nonBillableMin, totalMin: totalMin,
           appts: appts, uniqueClients: clients.size, clientKeys: clients };
}

function _rptTravel(dayKey) {
  if (!dayKey || typeof computeDayTravelSegments !== 'function') return { travelMin: 0, legs: [] };
  var segs = computeDayTravelSegments(dayKey);
  var travelMin = 0, legs = [];
  segs.forEach(function(seg) {
    if (seg.kind !== 'gap') { travelMin += (seg.travelMin || 0); legs.push(seg); }
  });
  return { travelMin: travelMin, legs: legs };
}

/* Missing an address, by the calendar's own rule (sessionNeedsFullAddress):
   the snapshot never flags what the calendar tile does not — a portal
   booking with no address means "where I already am". An address saved in
   the calendar but not yet back in the event cache counts as fixed. */
function _rptMissingLocs(sessions) {
  return sessions.filter(function(s) {
    if (s.type === 'travel' || s.type === 'leave' || s.cancelled) return false;
    if (s.location || s.address || s.suburb) return false;
    if (s.dbId != null) {
      try { if (localStorage.getItem('manual_addr_db_' + s.dbId)) return false; } catch (_) { /* storage blocked */ }
    }
    return typeof sessionNeedsFullAddress === 'function' ? sessionNeedsFullAddress(s) : true;
  });
}

function _rptFmtH(min) {
  // The server's minutes come from 4 dp hour quantities: round to whole minutes before display.
  min = Math.max(0, Math.round(Number(min) || 0));
  var h = Math.floor(min / 60), m = min % 60;
  return m === 0 ? h + 'h' : h + 'h ' + m + 'm';
}

function _rptFmtTime(h, m) {
  // U-11: the shell's fmtTime is the one display format.
  if (typeof fmtTime === 'function') return fmtTime(h, m || 0);
  if ((window.APP_SETTINGS || {}).timeFormat === '24') {
    return String(h).padStart(2,'0') + ':' + String(m || 0).padStart(2,'0');
  }
  var ap = h < 12 ? 'am' : 'pm';
  return (h % 12 || 12) + ':' + String(m || 0).padStart(2, '0') + ap;
}

/* The Monday of the date's week, by calendar date (the server snaps the same
   date to its Australia/Perth Monday), never by the browser's clock offset. */
function _rptWeekStart(date) {
  var mon = _rptWeekKeyFor(_rptDateKey(new Date(date))).split('-').map(Number);
  return new Date(mon[0], mon[1] - 1, mon[2]);
}

// ── Daily report ─────────────────────────────────────────────

/* ── Snapshot Day V2 (2026-08-09): ONE unified To-Do-style list over the
   /api/snapshot backend, rendered inside the daily panel. Reminders and
   tasks present as a single list — a reminder is simply a row whose due
   time shows on the right. Presentation is unified; architecture is not:
   every row keeps its origin (kind 'reminder' | 'task') and calls the
   matching endpoints. Personal scope only (backend enforces user_id). */
var __snapReminders = [], __snapTasks = [];
// ── UI state (frontend-only; empty composers never hit the API) ──
var __swFocus = null;         // truthy → refocus the composer after re-render
var __swVal = '';             // composer text survives re-renders/failures
var __swErr = null;           // composer save error (typed text is never discarded)
var __swEditingKey = null;    // 'kind:id' of the row in inline title edit
var __swSelectedKey = null;   // 'kind:id' of the selected row (reveals quick actions)
var __swPop = null;           // open popover: { key, type: 'menu' | 'remind' | 'date' }
var __swPendingDone = {};     // 'kind:id' → timer for the ~800ms completion animation

async function snapLoad() {
  try {
    const [r, t] = await Promise.all([
      fetch('/api/snapshot/reminders', { credentials: 'include' }).then(x => x.ok ? x.json() : { reminders: [] }),
      fetch('/api/snapshot/tasks', { credentials: 'include' }).then(x => x.ok ? x.json() : { tasks: [] }),
    ]);
    __snapReminders = r.reminders || [];
    __snapTasks = t.tasks || [];
  } catch (_) { __snapReminders = []; __snapTasks = []; }
}

// Surgical re-render: only the Today's-work section, then restore focus so
// composing feels continuous (a full panel re-render would eat the caret).
function snapRenderWork() {
  var host = document.getElementById('snap-work');
  if (!host) { if (typeof renderReportPanel === 'function') renderReportPanel(); return; }
  var tmp = document.createElement('div');
  tmp.innerHTML = buildSnapshotWorkHTML();
  host.replaceWith(tmp.firstElementChild);
  snapAfterRender();
}
function snapAfterRender() {
  if (__swEditingKey) {
    var ed = document.getElementById('sw-edit-' + __swEditingKey.replace(':', '-'));
    if (ed) { ed.focus(); ed.setSelectionRange(ed.value.length, ed.value.length); }
    return;
  }
  if (__swFocus) {
    var inp = document.getElementById('sw-composer-input');
    if (inp) { inp.value = __swVal || ''; inp.focus(); }
  }
}
function snapRefresh() { snapLoad().then(snapRenderWork); }

// ── Unified row model (presentation only — origin preserved) ─────
function swKey(kind, id) { return kind + ':' + id; }
function swFind(kind, id) {
  var list = kind === 'task' ? __snapTasks : __snapReminders;
  return list.find(function (x) { return x.id === id; });
}
// Date-only due dates (Today / Tomorrow / Pick a date…) are stored as the
// end-of-day sentinel 23:59 so they rank after timed rows and never read
// as overdue mid-day; timed reminders keep their real times.
function swIsDateOnly(d) { return d.getHours() === 23 && d.getMinutes() === 59; }
function swModel() {
  var todayKey = new Date().toDateString();
  var items = [];
  __snapReminders.forEach(function (r) {
    if (r.state === 'dismissed') return; // dismiss lives on the notification surface, not here
    if (r.state === 'completed' && new Date(r.due_at).toDateString() !== todayKey) return;
    items.push({ kind: 'reminder', id: r.id, title: r.title, when: r.due_at || null,
                 done: r.state === 'completed', saving: !!r._saving, raw: r });
  });
  __snapTasks.forEach(function (t) {
    items.push({ kind: 'task', id: t.id, title: t.title, when: t.due_time || null,
                 done: !!t.completed, saving: !!t._saving, raw: t });
  });
  var active = items.filter(function (it) { return !it.done; });
  var done = items.filter(function (it) { return it.done; });
  active.sort(swCompare); // stable sort: ties keep API order; renders only on discrete actions
  done.sort(function (a, b) {
    return new Date(b.raw.completed_at || 0) - new Date(a.raw.completed_at || 0);
  });
  return { active: active, done: done };
}
// Sort: overdue first, then due-today by time, then today-without-time
// (date-only sentinel), then dated later, then undated.
function swGroupOf(it) {
  if (!it.when) return 4;
  var d = new Date(it.when), now = new Date();
  if (d < now) return 0;
  if (d.toDateString() === now.toDateString()) return swIsDateOnly(d) ? 2 : 1;
  return 3;
}
function swCompare(a, b) {
  var ga = swGroupOf(a), gb = swGroupOf(b);
  if (ga !== gb) return ga - gb;
  if (ga === 4) return 0; // undated: keep the API's sort_order
  return new Date(a.when) - new Date(b.when);
}
// Right-side label: time-only if today, 'Tomorrow', else 'D Mmm';
// overdue ('Yesterday' / an earlier time / a past date) in muted terracotta.
function swWhenLabel(it) {
  if (!it.when) return null;
  var d = new Date(it.when), now = new Date();
  var startOf = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
  var dayDiff = Math.round((startOf(d) - startOf(now)) / 86400000);
  var dateOnly = swIsDateOnly(d);
  var overdue = !it.done && d < now;
  var text;
  if (dayDiff === 0) text = dateOnly ? 'Today' : d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  else if (dayDiff === 1) text = 'Tomorrow';
  else if (dayDiff === -1) text = 'Yesterday';
  else text = d.getDate() + ' ' + d.toLocaleDateString('en-AU', { month: 'short' });
  return { text: text, overdue: overdue };
}
function swAbsorb(kind, row) {
  if (!row) return;
  var list = kind === 'task' ? __snapTasks : __snapReminders;
  var i = list.findIndex(function (x) { return x.id === row.id; });
  if (i >= 0) list[i] = row;
}

// ── Composer: the permanent last active row; Enter creates, never on empty ──
function swFocusComposer() {
  __swFocus = true;
  var inp = document.getElementById('sw-composer-input');
  if (inp) { inp.scrollIntoView({ block: 'nearest' }); inp.focus(); }
}
function swComposerKey(ev) {
  if (ev.key === 'Enter') {
    ev.preventDefault();
    var text = ev.target.value.trim();
    if (!text) { ev.target.blur(); __swFocus = null; return; }
    swCreateTask(text);
  } else if (ev.key === 'Escape') {
    ev.target.value = ''; __swVal = ''; __swErr = null;
    ev.target.blur(); __swFocus = null; snapRenderWork();
  }
}
async function swCreateTask(title) {
  var tempId = 'tmp-' + Date.now();
  __snapTasks.push({ id: tempId, title: title, completed: false, _saving: true });
  __swVal = ''; __swErr = null; __swFocus = true;
  snapRenderWork(); // fresh empty composer, immediately refocused
  try {
    var r = await fetch('/api/snapshot/tasks', { method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: title }) });
    if (!r.ok) throw new Error('save failed');
    var j = await r.json();
    var i = __snapTasks.findIndex(t => t.id === tempId);
    if (i >= 0) __snapTasks[i] = j.task;
    // Cmd+Z undo: the inverse of composer-create is the existing DELETE.
    if (j.task && j.task.id && window.OpalUndo) {
      (function (createdId) {
        OpalUndo.register({ label: 'Task created', undo: async function () {
          var dr = await fetch('/api/snapshot/tasks/' + createdId, { method: 'DELETE', credentials: 'include' });
          if (!dr.ok) throw new Error('delete failed');
          __snapTasks = __snapTasks.filter(function (t) { return t.id !== createdId; });
          snapRenderWork();
        } });
      })(j.task.id);
    }
  } catch (_) {
    __snapTasks = __snapTasks.filter(t => t.id !== tempId);
    __swVal = title; __swErr = 'Could not save — press Enter to retry.';
  }
  snapRenderWork();
}

// ── Selection: click a row → quick actions; click the selected title → edit ──
function swRowClick(ev, kind, id) {
  if (ev.target.closest('.sw-circle, .sw-actions, .sw-pop, input')) return;
  var key = swKey(kind, id);
  if (__swSelectedKey === key) return;
  __swSelectedKey = key; __swPop = null;
  snapRenderWork();
}
function swTitleClick(ev, kind, id) {
  ev.stopPropagation();
  var key = swKey(kind, id);
  if (__swSelectedKey === key) { swEditStart(kind, id); return; }
  __swSelectedKey = key; __swPop = null;
  snapRenderWork();
}
// One document-level binding: outside click / Escape closes popovers and
// clears the selection (never while an inline edit is in progress).
(function () {
  if (window.__swDocBound) return; window.__swDocBound = true;
  document.addEventListener('click', function (ev) {
    if (!__swSelectedKey && !__swPop) return;
    if (ev.target.closest && (ev.target.closest('.sw-row') || ev.target.closest('.sw-pop'))) return;
    __swSelectedKey = null; __swPop = null; snapRenderWork();
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && (__swSelectedKey || __swPop) && !__swEditingKey) {
      __swSelectedKey = null; __swPop = null; snapRenderWork();
    }
  });
})();

// ── Completion circle: fill + strike, then the row moves after ~800ms.
// A second click during the animation cancels it (easy accidental-click
// reversal); clicking a completed row's check reopens it.
function swCircle(kind, id) {
  if (String(id).indexOf('tmp-') === 0) return;
  var it = swFind(kind, id); if (!it) return;
  var key = swKey(kind, id);
  if (__swPendingDone[key]) {
    clearTimeout(__swPendingDone[key]); delete __swPendingDone[key];
    snapRenderWork(); return;
  }
  var isDone = kind === 'task' ? !!it.completed : it.state === 'completed';
  if (isDone) { swSetDone(kind, id, false); return; }
  var row = document.getElementById('sw-row-' + kind + '-' + id);
  if (row) {
    row.classList.add('sw-done-anim');
    var btn = row.querySelector('.sw-circle');
    if (btn) { btn.innerHTML = swCircleSvg(true); btn.setAttribute('aria-label', 'Reopen'); }
  }
  __swPendingDone[key] = setTimeout(function () {
    delete __swPendingDone[key];
    swSetDone(kind, id, true);
  }, 800);
}
// skipUndo: internal callers (restore, and Cmd+Z itself) must not push fresh
// undo entries — only a user-initiated completion registers one.
// Returns true on saved, false on failure (additive — for the undo wiring).
async function swSetDone(kind, id, done, skipUndo) {
  var it = swFind(kind, id); if (!it) return false;
  var revert;
  if (kind === 'task') { revert = it.completed; it.completed = done; }
  else { revert = it.state; it.state = done ? 'completed' : 'upcoming'; }
  it.completed_at = done ? new Date().toISOString() : null;
  snapRenderWork();
  try {
    var r = await fetch('/api/snapshot/' + (kind === 'task' ? 'tasks/' : 'reminders/') + id +
      '/' + (done ? 'complete' : 'reopen'), { method: 'POST', credentials: 'include' });
    if (!r.ok) throw new Error();
    var j = await r.json();
    swAbsorb(kind, j.task || j.reminder);
    snapRenderWork();
    // Cmd+Z undo for completing a task: the inverse is the existing reopen.
    if (!skipUndo && kind === 'task' && done && window.OpalUndo) {
      OpalUndo.register({ label: 'Task completed', undo: async function () {
        if (await swSetDone('task', id, false, true) === false) throw new Error('reopen failed');
      } });
    }
    return true;
  } catch (_) {
    if (kind === 'task') it.completed = revert; else it.state = revert;
    snapRenderWork();
    return false;
  }
}

// ── Inline title editing (Enter/blur saves, Escape restores) ─────
function swEditStart(kind, id) {
  if (String(id).indexOf('tmp-') === 0) return;
  var it = swFind(kind, id); if (!it) return;
  // Completed rows are not editable (the backend freezes completed reminders).
  if (kind === 'task' ? it.completed : it.state !== 'upcoming') return;
  __swEditingKey = swKey(kind, id); __swPop = null;
  snapRenderWork();
}
function swEditKey(ev, kind, id) {
  if (ev.key === 'Enter') { ev.preventDefault(); swEditCommit(kind, id, ev.target.value); }
  else if (ev.key === 'Escape') { __swEditingKey = null; snapRenderWork(); }
}
async function swEditCommit(kind, id, value) {
  if (__swEditingKey !== swKey(kind, id)) return; // Escape or a second commit already handled it
  __swEditingKey = null;
  var it = swFind(kind, id);
  var title = (value || '').trim();
  if (!it || !title || title === it.title) { snapRenderWork(); return; }
  var prev = it.title; it.title = title;
  snapRenderWork();
  try {
    var r = await fetch('/api/snapshot/' + (kind === 'task' ? 'tasks/' : 'reminders/') + id, {
      method: 'PATCH', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: title }) });
    if (!r.ok) throw new Error();
  } catch (_) {
    it.title = prev; snapRenderWork();
    if (typeof showToast === 'function') showToast('Edit not saved — check your connection and try again.', true);
  }
}

// ── Quick actions: Today / Remind / ••• (due dates + reminders) ──
function swPopToggle(ev, kind, id, type) {
  ev.stopPropagation();
  var key = swKey(kind, id);
  __swPop = (__swPop && __swPop.key === key && __swPop.type === type) ? null : { key: key, type: type };
  __swSelectedKey = key;
  snapRenderWork();
}
function swEod(offsetDays) {
  var d = new Date();
  d.setDate(d.getDate() + (offsetDays || 0));
  d.setHours(23, 59, 0, 0);
  return d;
}
function swSetWhenPreset(kind, id, preset) {
  var d;
  if (preset === 'today') d = swEod(0);
  else if (preset === 'tomorrow') d = swEod(1);
  else { // 'week' — the coming Friday (from the weekend: next week's Friday)
    d = new Date();
    d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
    d.setHours(23, 59, 0, 0);
  }
  swSetWhen(kind, id, d);
}
function swRemindPreset(kind, id, preset) {
  var d = new Date();
  if (preset === 'later') { d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 3); }
  else { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); } // tomorrow morning
  swSetWhen(kind, id, d);
}
function swRemindCustom(kind, id, hhmm) {
  if (!hhmm) return;
  var hm = hhmm.split(':').map(Number);
  var d = new Date(); d.setHours(hm[0] || 0, hm[1] || 0, 0, 0);
  if (d < new Date()) d.setDate(d.getDate() + 1); // that time has passed → tomorrow
  swSetWhen(kind, id, d);
}
function swDatePicked(kind, id, val) {
  if (!val) return;
  var p = val.split('-').map(Number);
  swSetWhen(kind, id, new Date(p[0], p[1] - 1, p[2], 23, 59, 0, 0));
}
async function swSetWhen(kind, id, dateObj) {
  var it = swFind(kind, id);
  if (!it || String(id).indexOf('tmp-') === 0) return;
  __swPop = null;
  var iso = dateObj.toISOString();
  var field = kind === 'task' ? 'due_time' : 'due_at';
  var prev = it[field]; it[field] = iso;
  snapRenderWork();
  try {
    var r = await fetch('/api/snapshot/' + (kind === 'task' ? 'tasks/' : 'reminders/') + id, {
      method: 'PATCH', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(kind === 'task' ? { dueTime: iso } : { dueAt: iso }) });
    if (!r.ok) throw new Error();
    var j = await r.json();
    swAbsorb(kind, j.task || j.reminder);
    snapRenderWork();
  } catch (_) {
    it[field] = prev; snapRenderWork();
    if (typeof showToast === 'function') showToast('Change not saved — try again.', true);
  }
}

// ── Delete: optimistic removal + toast undo. The backend DELETE is a
// hard delete (snapshot-routes.js), so Undo re-creates the row with the
// same fields; the restored row simply gets a fresh id from the server.
async function swDelete(kind, id) {
  __swPop = null; __swSelectedKey = null;
  var list = kind === 'task' ? __snapTasks : __snapReminders;
  var idx = list.findIndex(function (x) { return x.id === id; });
  if (idx < 0) return;
  var removed = list.splice(idx, 1)[0];
  snapRenderWork();
  try {
    var r = await fetch('/api/snapshot/' + (kind === 'task' ? 'tasks/' : 'reminders/') + id,
      { method: 'DELETE', credentials: 'include' });
    if (!r.ok) throw new Error();
    // The same restore serves both undo surfaces: the toast button and Cmd+Z.
    // Whichever runs first unregisters the Cmd+Z entry so it can't run twice.
    var undoLabel = (kind === 'task' ? 'Task' : 'Reminder') + ' deleted';
    var undoEntry = window.OpalUndo ? OpalUndo.register({ label: undoLabel, undo: async function () {
      if (await swRestore(kind, removed) === false) throw new Error('restore failed');
    } }) : null;
    swUndoToast(undoLabel, function () {
      if (undoEntry && window.OpalUndo) OpalUndo.unregister(undoEntry);
      swRestore(kind, removed);
    });
  } catch (_) {
    list.splice(Math.min(idx, list.length), 0, removed);
    snapRenderWork();
    if (typeof showToast === 'function') showToast('Delete failed — try again.', true);
  }
}
// Returns true on success, false on failure (additive — for the undo wiring).
async function swRestore(kind, row) {
  var body = kind === 'task'
    ? { title: row.title, note: row.note || undefined, dueTime: row.due_time || undefined }
    : { title: row.title, dueAt: row.due_at, note: row.note || undefined, priority: row.priority || undefined };
  try {
    var r = await fetch('/api/snapshot/' + (kind === 'task' ? 'tasks' : 'reminders'), {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error();
    var j = await r.json();
    var restored = j.task || j.reminder;
    (kind === 'task' ? __snapTasks : __snapReminders).push(restored);
    snapRenderWork();
    var wasDone = kind === 'task' ? !!row.completed : row.state === 'completed';
    if (wasDone) swSetDone(kind, restored.id, true, true); // deleted-while-completed stays completed (no fresh undo entry)
    return true;
  } catch (_) {
    if (typeof showToast === 'function') showToast('Could not restore — try again.', true);
    return false;
  }
}
// Undo toast — follows the live showToast pattern (the second, admin-toast
// definition is the one that wins at runtime; it renders plain text only,
// so the undo variant carries its own action button).
function swUndoToast(msg, onUndo) {
  var t = document.getElementById('sw-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'sw-toast';
    t.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#241f1a;color:#fff;padding:10px 14px 10px 20px;border-radius:10px;font-size:13.5px;font-weight:500;z-index:99999;box-shadow:0 4px 16px rgba(0,0,0,0.25);transition:opacity 0.3s;display:flex;align-items:center;gap:14px;';
    document.body.appendChild(t);
  }
  t.innerHTML = '';
  var span = document.createElement('span'); span.textContent = msg;
  var btn = document.createElement('button');
  btn.type = 'button'; btn.textContent = 'Undo';
  btn.style.cssText = 'border:none;background:none;color:#7fd4c6;font-weight:700;cursor:pointer;font-family:inherit;font-size:13px;padding:2px 4px;';
  btn.onclick = function () { t.style.opacity = '0'; clearTimeout(t._timer); onUndo(); };
  t.appendChild(span); t.appendChild(btn);
  t.style.opacity = '1'; t.style.pointerEvents = 'auto';
  clearTimeout(t._timer);
  t._timer = setTimeout(function () { t.style.opacity = '0'; t.style.pointerEvents = 'none'; }, 6000);
}

// ── Completed section: collapsed state persists per browser ──────
function swCompletedCollapsed() {
  try { return localStorage.getItem('sw_completed_collapsed') !== '0'; } catch (_) { return true; }
}
function swToggleCompleted() {
  try { localStorage.setItem('sw_completed_collapsed', swCompletedCollapsed() ? '0' : '1'); } catch (_) {}
  snapRenderWork();
}

// Reminder lifecycle helper — dismiss/defer stay backend-supported for the
// notification surface (they are deliberately not part of the list rows).
async function snapReminderAct(id, action, body) {
  await fetch('/api/snapshot/reminders/' + id + '/' + action, { method: 'POST', credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).catch(function () {});
  snapRefresh();
}
// Back-compat shims (older callers/tests)
function snapAddReminder() { swFocusComposer(); }
function snapAddTask() { swFocusComposer(); }
function snapTaskToggle(id, done) { return swCircle('task', id); }
function snapTaskDelete(id) { return swDelete('task', id); }

// ── Render ───────────────────────────────────────────────────────
// Icon-system circle: open ring while active; on completion the circle
// fills with the opIcon('check') mark — never a literal character.
function swCircleSvg(done) {
  if (done) return '<span class="sw-check">' + window.opIcon('check', 11) + '</span>';
  return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/></svg>';
}
function swPopHtml(it, args) {
  if (!__swPop || __swPop.key !== swKey(it.kind, it.id)) return '';
  if (__swPop.type === 'remind') {
    return '<div class="sw-pop" onclick="event.stopPropagation()">' +
      '<div class="sw-pop-label">Remind me</div>' +
      '<button type="button" class="sw-pop-item" onclick="swRemindPreset(' + args + ',\'later\')">Later today</button>' +
      '<button type="button" class="sw-pop-item" onclick="swRemindPreset(' + args + ',\'tomorrow\')">Tomorrow morning</button>' +
      '<div class="sw-pop-sep"></div>' +
      '<label class="sw-pop-item" style="cursor:default;">Custom time' +
        '<input type="time" class="sw-time" onchange="swRemindCustom(' + args + ', this.value)" aria-label="Custom reminder time"></label>' +
      '</div>';
  }
  if (__swPop.type === 'date') {
    return '<div class="sw-pop" onclick="event.stopPropagation()">' +
      '<div class="sw-pop-label">Due date</div>' +
      '<label class="sw-pop-item" style="cursor:default;">Date' +
        '<input type="date" class="sw-time" onchange="swDatePicked(' + args + ', this.value)" aria-label="Due date"></label>' +
      '</div>';
  }
  return '<div class="sw-pop" onclick="event.stopPropagation()">' +
    '<div class="sw-pop-label">Set due date</div>' +
    '<button type="button" class="sw-pop-item" onclick="swSetWhenPreset(' + args + ',\'today\')">Today</button>' +
    '<button type="button" class="sw-pop-item" onclick="swSetWhenPreset(' + args + ',\'tomorrow\')">Tomorrow</button>' +
    '<button type="button" class="sw-pop-item" onclick="swSetWhenPreset(' + args + ',\'week\')">This week</button>' +
    '<button type="button" class="sw-pop-item" onclick="swPopToggle(event,' + args + ',\'date\')">Pick a date&#8230;</button>' +
    '<div class="sw-pop-sep"></div>' +
    '<button type="button" class="sw-pop-item" onclick="swPopToggle(event,' + args + ',\'remind\')">Add reminder</button>' +
    '<button type="button" class="sw-pop-item danger" onclick="event.stopPropagation();swDelete(' + args + ')">Delete</button>' +
    '</div>';
}
function swRowHtml(it) {
  var esc = escapeHtml;
  var key = swKey(it.kind, it.id);
  var args = "'" + it.kind + "','" + it.id + "'";
  var domId = 'sw-row-' + it.kind + '-' + it.id;

  if (__swEditingKey === key) {
    return '<div class="sw-row editing" id="' + domId + '">' +
      '<span class="sw-circle ghost">' + swCircleSvg(false) + '</span>' +
      '<input id="sw-edit-' + it.kind + '-' + it.id + '" class="sw-input" type="text" value="' + esc(it.title) + '" ' +
        'onkeydown="swEditKey(event,' + args + ')" onblur="swEditCommit(' + args + ', this.value)"></div>';
  }

  var pending = !!__swPendingDone[key]; // mid completion animation
  var showDone = it.done || pending;
  var cls = 'sw-row' + (it.done ? ' done' : '') +
    (__swSelectedKey === key ? ' selected' : '') +
    (it.saving ? ' saving' : '') + (pending ? ' sw-done-anim' : '');
  var w = swWhenLabel(it);
  var h = '<div class="' + cls + '" id="' + domId + '" onclick="swRowClick(event,' + args + ')">';
  h += '<button type="button" class="sw-circle" aria-label="' + (showDone ? 'Reopen' : 'Complete') + '" ' +
    'onclick="event.stopPropagation();swCircle(' + args + ')">' + swCircleSvg(showDone) + '</button>';
  h += '<span class="sw-title" onclick="swTitleClick(event,' + args + ')">' + esc(it.title) +
    (it.saving ? ' <span class="sw-meta">saving&#8230;</span>' : '') + '</span>';
  if (w) h += '<span class="sw-when' + (w.overdue ? ' overdue' : '') + '">' + esc(w.text) + '</span>';
  if (!it.done && !it.saving) {
    h += '<span class="sw-actions">' +
      '<button type="button" class="sw-mini" onclick="event.stopPropagation();swSetWhenPreset(' + args + ',\'today\')">Today</button>' +
      '<button type="button" class="sw-mini" onclick="swPopToggle(event,' + args + ',\'remind\')">Remind</button>' +
      '<button type="button" class="sw-mini sw-more" aria-label="More actions" onclick="swPopToggle(event,' + args + ',\'menu\')">&#8226;&#8226;&#8226;</button>' +
      '</span>';
    h += swPopHtml(it, args);
  }
  h += '</div>';
  return h;
}
function buildSnapshotWorkHTML() {
  var esc = escapeHtml;
  var model = swModel();
  var collapsed = swCompletedCollapsed();

  // Quiet header: title + right-aligned remaining count, nothing else.
  var html = '<div class="rpt-section" id="snap-work">' +
    '<div class="rpt-section-title" style="display:flex;align-items:baseline;gap:8px;">Today\'s work' +
    '<span style="flex:1"></span>' +
    '<span style="font-weight:400;color:var(--muted);letter-spacing:0;text-transform:none;">' +
      model.active.length + ' remaining</span></div>';

  html += model.active.map(swRowHtml).join('');

  // Composer — the permanent last active row.
  html += '<div class="sw-row sw-composer" onclick="swFocusComposer()">' +
    '<span class="sw-circle ghost">' + swCircleSvg(false) + '</span>' +
    '<input id="sw-composer-input" class="sw-input" type="text" placeholder="Add a task&#8230;" ' +
      'value="' + esc(__swVal || '') + '" ' +
      'oninput="__swVal=this.value" onkeydown="swComposerKey(event)" onfocus="__swFocus=true" onblur="__swFocus=null"></div>';
  if (__swErr) html += '<div class="sw-error">' + esc(__swErr) + '</div>';

  if (model.done.length) {
    html += '<button type="button" class="sw-completed-toggle" onclick="swToggleCompleted()" aria-expanded="' + (!collapsed) + '">' +
      '<span class="sw-caret' + (collapsed ? '' : ' open') + '">&#9656;</span>Completed (' + model.done.length + ')</button>';
    if (!collapsed) html += model.done.map(swRowHtml).join('');
  }
  html += '</div>';
  return html;
}

function buildDailyReportHTML(date, role) {
  // ── Report preferences ──────────────────────────────────────────
  var _rptPrefs = ((window.APP_SETTINGS || {}).reportPreferences) || {};
  var _inclTravel  = _rptPrefs.includeTravel        !== false;

  var dateStr   = _rptDateKey(date);
  var dayKey    = _rptDayKey(dateStr);
  var sessions  = _rptSessionsForDate(dateStr);
  var metrics   = _rptApplyHours(_rptMetrics(sessions), dateStr);
  var travel    = _inclTravel ? _rptTravel(dayKey) : { travelMin: 0, legs: [], kmTotal: 0 };
  var missing   = _rptMissingLocs(sessions);
  _rptFixRegister('day:' + dateStr, missing.map(function(m) { return _rptFixItem(m, dateStr); }));
  var _snapHTML = (typeof buildSnapshotWorkHTML === 'function') ? buildSnapshotWorkHTML() : '';
  var targetH   = RPT_DAILY_TARGET_H;
  var billableH = metrics.billableMin / 60;
  var targetPct = Math.min(100, Math.round(billableH / targetH * 100));
  var isToday   = dateStr === _rptDateKey(new Date());
  var dayLabel  = isToday ? 'Today' : date.toLocaleDateString('en-AU', { weekday: 'long' });

  if (sessions.length === 0) {
    return _snapHTML + _rptEmpty(dayLabel + ' — no appointments', 'No sessions found for ' + dateStr + '. If you expect appointments, check that the Outlook sync has run and events have loaded into the calendar.');
  }

  var html_prefix = _snapHTML; // Snapshot Day work section leads the report
  var clientSessions = sessions.filter(function(s) { return s.type !== 'travel' && s.type !== 'leave'; });
  var live  = clientSessions.filter(function(s) { return !s.cancelled; });
  var first = live[0];
  var last  = live.reduce(function(a, s) {
    var e = (s.endH || s.startH) * 60 + (s.endM || 0);
    return !a || e > (a.endH || a.startH) * 60 + (a.endM || 0) ? s : a;
  }, null);
  var startT = first ? _rptFmtTime(first.startH, first.startM) : '—';
  var endT   = last  ? _rptFmtTime(last.endH || last.startH, last.endM || 0) : '—';

  var attn    = _rptDailyAttn({ missing: missing, travel: travel, billableH: billableH, targetH: targetH, fixKey: 'day:' + dateStr });

  var html = '';

  // Summary cards
  html += '<div class="rpt-summary-cards">';
  html += _rptCard('', metrics.appts, 'Appointments', metrics.uniqueClients + ' client' + (metrics.uniqueClients !== 1 ? 's': ''), '#3d6cae');
  html += _rptCard('', _rptHoursCell(metrics, metrics.workMin), 'Billable work', 'sessions + client notes', '#2f7d4f');
  html += _rptCard('', _rptHoursCell(metrics, metrics.clientTravelMin), 'Client travel', 'billable travel', '#b06e12');
  html += _rptCard('', _rptHoursCell(metrics, metrics.cancelledMin), 'Cancellations', metrics.cancelledCount + ' session' + (metrics.cancelledCount !== 1 ? 's' : ''), '#c2412e');
  if (attn.length >0) html += _rptCard('', attn.length, 'Attention', 'item' + (attn.length !== 1 ? 's' : '') + ' to review', '#c2412e');
  html += '</div>';

  // Overview bar
  html += '<div class="rpt-overview-bar">';
  html += '<span>Start <strong>'+ startT + '</strong></span>';
  html += '<span>Finish <strong>'+ endT + '</strong></span>';
  html += '<span>Booked <strong>'+ _rptFmtH(metrics.totalMin) + '</strong></span>';
  html += '<span>Billable <strong>'+ _rptHoursCell(metrics, metrics.billableMin) + '</strong></span>';
  if (metrics.bookedAheadMin > 0) html += '<span>Still to come <strong>'+ _rptFmtH(metrics.bookedAheadMin) + '</strong></span>';
  if (metrics.heldMin > 0) html += '<span>Held <strong>'+ _rptFmtH(metrics.heldMin) + '</strong></span>';
  if (metrics.hoursLoaded && metrics.nonBillableMin > 0) html += '<span>Not billed <strong>'+ _rptFmtH(metrics.nonBillableMin) + '</strong></span>';
  html += '</div>';
  html += _rptBillingNotes(metrics.billingNotes);

  // Visual Gantt strip — horizontal day bar
  (function() {
    var gStartH = (typeof START_H !== 'undefined') ? START_H : 7;
    var gEndH   = (typeof END_H   !== 'undefined') ? END_H   : 20;
    var dayStartMin = gStartH * 60;
    var daySpan     = (gEndH - gStartH) * 60;
    html += '<div class="rpt-gantt-wrap">';
    html += '<div class="rpt-gantt-strip">';
    // session blocks — a cancelled session takes no time on the bar
    sessions.forEach(function(s) {
      if (s.cancelled) return;
      var sMin = s.startH * 60 + (s.startM || 0);
      var eMin = (s.endH || s.startH) * 60 + (s.endM || 0);
      if (eMin <= sMin) eMin = sMin + 60;
      var left  = Math.max(0, (sMin - dayStartMin) / daySpan * 100);
      var width = Math.min(100 - left, (eMin - sMin) / daySpan * 100);
      if (width <= 0) return;
      var cls = s.type === 'travel' ? 'travel' : (RPT_BILLABLE_TYPES.has(s.type) && _rptBills(_rptMark(s, dateStr)) ? 'billable' : 'nonbillable');
      var tip = (s.patient || s.title || s.type) + ' · ' + _rptFmtTime(s.startH, s.startM);
      html += '<div class="rpt-gantt-block ' + cls + '" style="left:' + left.toFixed(1) + '%;width:' + Math.max(1.5, width).toFixed(1) + '%" title="' + _rptEsc(tip) + '"></div>';
    });
    // travel blocks (from travel.legs, avoiding double-counting — skip if already in sessions)
    travel.legs.forEach(function(seg) {
      var sMin = seg.startMin, eMin = seg.endMin;
      var left  = Math.max(0, (sMin - dayStartMin) / daySpan * 100);
      var width = Math.min(100 - left, (eMin - sMin) / daySpan * 100);
      if (width <= 0) return;
      html += '<div class="rpt-gantt-block travel" style="left:' + left.toFixed(1) + '%;width:' + Math.max(1.5, width).toFixed(1) + '%" title="Travel · ' + (seg.travelMin || '?') + ' min"></div>';
    });
    html += '</div>';
    // time ticks
    html += '<div class="rpt-gantt-ticks">';
    var _gFmt = (window.APP_SETTINGS || {}).timeFormat;
    for (var gt = gStartH; gt <= gEndH; gt += 2) {
      html += '<span>' + (_gFmt === '24'
        ? String(gt).padStart(2,'0') + ':00'
        : ((gt % 12) || 12) + (gt < 12 ? 'am' : 'pm')) + '</span>';
    }
    html += '</div></div>';
  })();

  // Billable target — SVG ring
  if (role !== 'admin') {
    var ringColor = targetPct >= 100 ? '#2f7d4f' : targetPct >= 70 ? '#b06e12' : '#c2412e';
    var r = 34, cx = 40, cy = 40, circ = 2 * Math.PI * r;
    var dash = (circ * Math.min(targetPct, 100) / 100).toFixed(1);
    html += '<div class="rpt-section"><div class="rpt-section-title">Billable Target</div>';
    html += '<div class="rpt-ring-wrap">';
    html += '<svg class="rpt-ring-svg" width="80" height="80" viewBox="0 0 80 80" aria-hidden="true">';
    html += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#e9e3d9" stroke-width="8"/>';
    html += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + ringColor + '" stroke-width="8"';
    html += ' stroke-dasharray="' + dash + ' ' + circ.toFixed(1) + '"';
    html += ' stroke-linecap="round" transform="rotate(-90 ' + cx + ' ' + cy + ')"/>';
    html += '<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" font-size="14" font-weight="700" fill="' + ringColor + '">' + targetPct + '%</text>';
    html += '<text x="' + cx + '" y="' + (cy + 12) + '" text-anchor="middle" font-size="9" fill="#a39b90">billed</text>';
    html += '</svg>';
    html += '<div class="rpt-ring-info">';
    html += '<div class="rpt-ring-headline">' + billableH.toFixed(1) + 'h <small>of ' + targetH + 'h target</small></div>';
    html += '<div class="rpt-ring-split">' + _rptHoursCell(metrics, metrics.workMin) + ' work + ' + _rptHoursCell(metrics, metrics.clientTravelMin) + ' client travel</div>';
    html += '<div class="rpt-ring-sub">'+ (targetPct >= 100 ? 'Daily target reached!': ''+ (targetH - billableH).toFixed(1) + 'h remaining to hit target') + '</div>';
    if (targetPct < 100) {
      html += '<div class="rpt-ring-bar"><div class="rpt-ring-bar-fill" style="width:' + targetPct + '%;background:' + ringColor + '"></div></div>';
    }
    html += '</div></div></div>';
  }

  // Timeline
  html += '<div class="rpt-section"><div class="rpt-section-title">Day Timeline</div><div class="rpt-timeline">';
  var timeline = [];
  sessions.forEach(function(s) {
    if (s.type !== 'travel') timeline.push({ kind: 'session', s: s, startMin: s.startH * 60 + (s.startM || 0) });
  });
  travel.legs.forEach(function(seg) { timeline.push({ kind: 'travel', seg: seg, startMin: seg.startMin }); });
  timeline.sort(function(a, b) { return a.startMin - b.startMin; });

  if (timeline.length === 0) {
    html += '<div class="rpt-empty-inline">No timeline items to show.</div>';
  } else {
    timeline.forEach(function(item) {
      if (item.kind === 'session') {
        var s = item.s;
        var mark = _rptMark(s, dateStr);
        var isBillable = !s.cancelled && _rptBills(mark) && RPT_BILLABLE_TYPES.has(s.type);
        var loc = s.location || s.suburb || s.address || '';
        var fixIdx = _rptFixIndex('day:' + dateStr, s);
        var typeLabel = ({therapy:'Client Session',initial:'Initial Session',assessment:'Assessment',mdt:'MDT Meeting',outlook:'Outlook Event',admin:'Admin',leave:'Leave'})[s.type] || s.type;
        var startT2 = _rptFmtTime(s.startH, s.startM);
        var endT2   = _rptFmtTime(s.endH || s.startH, s.endM || 0);
        html += '<div class="rpt-timeline-row' + (s.cancelled ? ' cancelled' : '') + '">';
        html += '<div class="rpt-tl-time">' + startT2 + '<br><span class="rpt-tl-end">' + endT2 + '</span></div>';
        html += '<div class="rpt-tl-dot ' + (isBillable ? 'billable' : 'nonbillable') + '"></div>';
        html += '<div class="rpt-tl-body"><div class="rpt-tl-title">' + _rptEsc(s.patient || s.title || typeLabel) + '</div>';
        html += '<div class="rpt-tl-meta">' + _rptEsc(typeLabel);
        if (loc) html += ' · ' + _rptEsc(loc);
        if (fixIdx >= 0) html += ' <button type="button" class="rpt-warn-chip rpt-fix-chip" onclick="rptFixStart(\'day:' + dateStr + '\', ' + fixIdx + ')" title="Add the address">No address · fix</button>';
        if (isBillable && !mark) html += ' <span class="rpt-badge billable">Billable</span>';
        if (s.cancelled) html += ' <span class="rpt-badge cancelled">' + (s.cancelCharged ? 'Cancelled · charged' : 'Cancelled') + '</span>';
        else if (mark) html += ' <span class="rpt-badge cancelled">' + (mark === 'no_show_charged' ? 'Did not attend · charged' : mark === 'did_not_attend' ? 'Did not attend' : 'Cancelled') + '</span>';
        html += '</div></div></div>';
      } else if (item.kind === 'travel') {
        var seg = item.seg;
        var from = (seg.fromLoc && (seg.fromLoc.suburb || seg.fromLoc.label)) || 'Base';
        var to   = (seg.toLoc   && (seg.toLoc.suburb   || seg.toLoc.label))   || 'Base';
        var tT   = typeof fmtMin === 'function' ? fmtMin(seg.startMin) : '';
        html += '<div class="rpt-timeline-row">';
        html += '<div class="rpt-tl-time">' + tT + '</div>';
        html += '<div class="rpt-tl-dot travel"></div>';
        html += '<div class="rpt-tl-body"><div class="rpt-tl-title">Travel · ' + (seg.travelMin || '?') + ' min</div>';
        html += '<div class="rpt-tl-meta">' + _rptEsc(from) + ' → ' + _rptEsc(to) + '</div></div></div>';
      }
    });
  }
  html += '</div></div>';

  // Travel summary
  if (travel.travelMin > 0 || missing.length > 0) {
    html += '<div class="rpt-section"><div class="rpt-section-title">Travel Summary</div><div class="rpt-travel-list">';
    travel.legs.forEach(function(seg) {
      var from = (seg.fromLoc && seg.fromLoc.suburb) || 'Base';
      var to   = (seg.toLoc   && seg.toLoc.suburb)   || 'Base';
      var allotted = seg.endMin - seg.startMin;
      var tight = allotted < seg.travelMin - 5;
      html += '<div class="rpt-travel-leg' + (tight ? ' tight' : '') + '">';
      html += '<div class="rpt-travel-route">' + _rptEsc(from) + ' → ' + _rptEsc(to) + '</div>';
      html += '<div class="rpt-travel-detail">~' + seg.travelMin + ' min estimated' + (tight ? '<span class="rpt-warn-chip">May be too short</span>': '') + '</div>';
      if (typeof mapsLink === 'function') {
        html += '<a class="rpt-maps-link" href="' + mapsLink(from + ' WA', to + ' WA') + '" target="_blank" rel="noopener">Open in Google Maps →</a>';
      }
      html += '</div>';
    });
    if (missing.length > 0) {
      html += '<div class="rpt-warn-box rpt-fix-note">Travel cannot be fully calculated — ' + missing.length + ' appointment' + (missing.length > 1 ? 's are' : ' is') + ' missing a location address.'
        + _rptFixButton('day:' + dateStr, 0, missing.length > 1 ? 'Fix all ' + missing.length + ' →' : 'Fix it →') + '</div>';
    }
    html += '</div></div>';
  }

  // Needs attention
  if (attn.length > 0) {
    html += '<div class="rpt-section rpt-section-warn"><div class="rpt-section-title">Needs Attention</div><div class="rpt-attention-list">';
    attn.forEach(function(item) {
      html += '<div class="rpt-attention-item"><span class="rpt-attention-icon">' + item.icon + '</span><div><div class="rpt-attention-msg">' + item.msg + '</div>' + (item.action ? '<div class="rpt-attention-action">' + item.action + '</div>' : '')
        + (item.fix && item.fix.key ? _rptFixButton(item.fix.key, item.fix.i, item.fix.label || 'Fix it →') : '') + '</div></div>';
    });
    html += '</div></div>';
  }


  return html_prefix + html;
}

// ── Weekly report ─────────────────────────────────────────────

function buildWeeklyReportHTML(date, role) {
  // ── Report preferences ──────────────────────────────────────────
  var _rptPrefsW = ((window.APP_SETTINGS || {}).reportPreferences) || {};
  var _inclTravelW = _rptPrefsW.includeTravel          !== false;

  var weekStart = _rptWeekStart(date);
  var dayNames  = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  var weekData  = [];
  var totalBillMin = 0, totalTravelMin = 0, totalAppts = 0, totalMissing = 0;
  var weekFix = [];   // every missing address this week, in day order (rptFixStart('week'))
  var totalWorkMin = 0, totalClientTravelMin = 0, totalCancelMin = 0, totalCancelCount = 0, hoursLoaded = true;
  var weekNotes = { issues: 0, shares: 0, untimed: 0, unpriced: 0, dna: 0 };
  var allClients = new Set();

  for (var i = 0; i < 7; i++) {
    var d = new Date(weekStart); d.setDate(weekStart.getDate() + i);
    var dateStr  = _rptDateKey(d);
    var dayKey   = _rptDayKey(dateStr);
    var sessions = _rptSessionsForDate(dateStr);
    var metrics  = _rptApplyHours(_rptMetrics(sessions), dateStr);
    if (!metrics.hoursLoaded) hoursLoaded = false;
    totalWorkMin += metrics.workMin; totalClientTravelMin += metrics.clientTravelMin;
    totalCancelMin += metrics.cancelledMin; totalCancelCount += metrics.cancelledCount;
    if (metrics.billingNotes) Object.keys(weekNotes).forEach(function (k) { weekNotes[k] += metrics.billingNotes[k] || 0; });
    // Travel comes from the server (invoicing's own plan), never the client-side estimate.
    var travel   = { travelMin: metrics.clientTravelMin || 0, legs: [], kmTotal: 0 };
    var missing  = _rptMissingLocs(sessions);
    weekData.push({ date: d, dateStr: dateStr, dayKey: dayKey, dayName: dayNames[i],
                    sessions: sessions, metrics: metrics, travel: travel, missing: missing });
    totalBillMin  += metrics.billableMin;
    totalTravelMin += travel.travelMin;
    totalAppts    += metrics.appts;
    totalMissing  += missing.length;
    var _dayItems = missing.map(function(m) { return _rptFixItem(m, dateStr); });
    _rptFixRegister('day:' + dateStr, _dayItems);
    weekFix = weekFix.concat(_dayItems);
    metrics.clientKeys.forEach(function(k) { allClients.add(k); });
  }

  var weekTarget  = RPT_WEEKLY_TARGET_H;
  var billableH   = totalBillMin / 60;
  var targetPct   = Math.min(100, Math.round(billableH / weekTarget * 100));

  var wk = { hoursLoaded: hoursLoaded };
  if (totalAppts === 0 && !totalWorkMin && !totalCancelMin) {
    return _rptEmpty('No appointments this week', 'No sessions found for the week of ' + _rptDateKey(weekStart) + '. If you expect appointments, check that the Outlook sync has run and events have loaded into the calendar.');
  }

  _rptFixRegister('week', weekFix);
  var attn = _rptWeeklyAttn({ weekData: weekData, billableH: billableH, weekTarget: weekTarget, totalMissing: totalMissing });

  var html = '';

  // Summary cards
  var fillColor = targetPct >= 100 ? '#2f7d4f' : targetPct >= 70 ? '#b06e12' : '#c2412e';
  html += '<div class="rpt-summary-cards">';
  html += _rptCard('', totalAppts, 'Appointments', allClients.size + ' client' + (allClients.size !== 1 ? 's' : ''), '#3d6cae');
  html += _rptCard('', _rptHoursCell(wk, totalWorkMin), 'Billable work', 'sessions + client notes', '#2f7d4f');
  html += _rptCard('', _rptHoursCell(wk, totalClientTravelMin), 'Client travel', 'billable travel', '#b06e12');
  html += _rptCard('', _rptHoursCell(wk, totalCancelMin), 'Cancellations', totalCancelCount + ' session' + (totalCancelCount !== 1 ? 's' : ''), '#c2412e');
  if (totalMissing > 0) html += _rptCard('', totalMissing, 'Missing addr', _rptFixButton('week', 0, totalMissing > 1 ? 'Fix all ' + totalMissing + ' →' : 'Fix it →'), '#c2412e');
  html += '</div>';
  html += _rptBillingNotes(hoursLoaded ? weekNotes : null);
  html += _rptWeekBreakdown(_rptWeekHours[_rptWeekKeyFor(_rptDateKey(weekStart))]);

  // Weekly target progress — SVG ring
  if (role !== 'admin') {
    var wRingColor = targetPct >= 100 ? '#2f7d4f' : targetPct >= 70 ? '#b06e12' : '#c2412e';
    var wr = 34, wcx = 40, wcy = 40, wCirc = 2 * Math.PI * wr;
    var wDash = (wCirc * Math.min(targetPct, 100) / 100).toFixed(1);
    html += '<div class="rpt-section"><div class="rpt-section-title">Weekly Billable Target</div>';
    html += '<div class="rpt-ring-wrap">';
    html += '<svg class="rpt-ring-svg" width="80" height="80" viewBox="0 0 80 80" aria-hidden="true">';
    html += '<circle cx="' + wcx + '" cy="' + wcy + '" r="' + wr + '" fill="none" stroke="#e9e3d9" stroke-width="8"/>';
    html += '<circle cx="' + wcx + '" cy="' + wcy + '" r="' + wr + '" fill="none" stroke="' + wRingColor + '" stroke-width="8"';
    html += ' stroke-dasharray="' + wDash + ' ' + wCirc.toFixed(1) + '"';
    html += ' stroke-linecap="round" transform="rotate(-90 ' + wcx + ' ' + wcy + ')"/>';
    html += '<text x="' + wcx + '" y="' + (wcy - 4) + '" text-anchor="middle" font-size="14" font-weight="700" fill="' + wRingColor + '">' + targetPct + '%</text>';
    html += '<text x="' + wcx + '" y="' + (wcy + 12) + '" text-anchor="middle" font-size="9" fill="#a39b90">billed</text>';
    html += '</svg>';
    html += '<div class="rpt-ring-info">';
    html += '<div class="rpt-ring-headline">' + billableH.toFixed(1) + 'h <small>of ' + weekTarget + 'h target</small></div>';
    html += '<div class="rpt-ring-split">' + _rptHoursCell(wk, totalWorkMin) + ' work + ' + _rptHoursCell(wk, totalClientTravelMin) + ' client travel</div>';
    html += '<div class="rpt-ring-sub">'+ (targetPct >= 100 ? 'Weekly target reached!': ''+ (weekTarget - billableH).toFixed(1) + 'h remaining') + '</div>';
    if (targetPct < 100) {
      html += '<div class="rpt-ring-bar"><div class="rpt-ring-bar-fill" style="width:' + targetPct + '%;background:' + wRingColor + '"></div></div>';
    }
    html += '</div></div></div>';
  }

  // Appointment count bar chart
  (function() {
    var todayStr = _rptDateKey(new Date());
    var maxAppts = 1;
    weekData.forEach(function(d) { if (d.metrics.appts > maxAppts) maxAppts = d.metrics.appts; });
    html += '<div class="rpt-section"><div class="rpt-section-title">Appointments per Day</div>';
    html += '<div class="rpt-appt-chart">';
    weekData.forEach(function(day) {
      var n   = day.metrics.appts;
      var pct = Math.round(n / maxAppts * 100);
      var isToday = day.dateStr === todayStr;
      html += '<div class="rpt-appt-bar-col" onclick="rptOpenDay(\'' + day.dateStr + '\')" title="' + day.dayName + ': ' + n + ' appts">';
      html += '<div class="rpt-appt-count">' + (n || '') + '</div>';
      html += '<div class="rpt-appt-bar ' + (n === 0 ? 'zero' : isToday ? 'today' : '') + '" style="height:' + Math.max(4, pct) + '%"></div>';
      html += '<div class="rpt-appt-day">' + day.dayName.slice(0,3) + '</div>';
      html += '</div>';
    });
    html += '</div></div>';
  })();

  // Daily breakdown cards
  html += '<div class="rpt-section"><div class="rpt-section-title">Daily Breakdown</div><div class="rpt-day-cards">';
  weekData.forEach(function(day) {
    var hasIssues = day.missing.length > 0;
    html += '<div class="rpt-day-card' + (hasIssues ? ' has-issues' : '') + '" onclick="rptOpenDay(\'' + day.dateStr + '\')">';
    html += '<div class="rpt-day-card-name">' + day.dayName.slice(0,3) + '<span class="rpt-day-date">' + day.date.toLocaleDateString('en-AU',{day:'numeric',month:'short'}) + '</span></div>';
    html += '<div class="rpt-day-card-metrics">';
    html += '<div class="rpt-day-stat"><strong>' + day.metrics.appts + '</strong><span>appts</span></div>';
    html += '<div class="rpt-day-stat"><strong>' + _rptHoursCell(day.metrics, day.metrics.workMin) + '</strong><span>work</span></div>';
    if (day.metrics.clientTravelMin > 0) html += '<div class="rpt-day-stat"><strong>' + _rptFmtH(day.metrics.clientTravelMin) + '</strong><span>client travel</span></div>';
    if (day.metrics.cancelledMin > 0) html += '<div class="rpt-day-stat"><strong>' + _rptFmtH(day.metrics.cancelledMin) + '</strong><span>cancelled</span></div>';
    html += '</div>';
    if (hasIssues) html += '<button type="button" class="rpt-day-card-warn rpt-fix-chip" onclick="event.stopPropagation(); rptFixStart(\'day:' + day.dateStr + '\', 0)" title="Step through and add each address">'
      + day.missing.length + ' missing address' + (day.missing.length > 1 ? 'es' : '') + ' · fix</button>';
    html += '<div class="rpt-day-card-open">View daily report →</div>';
    html += '</div>';
  });
  html += '</div></div>';

  // Workload mix bars
  html += '<div class="rpt-section"><div class="rpt-section-title">Workload Mix</div><div class="rpt-mix-bars">';
  var REF_MIN = 480; // 8h reference bar
  weekData.forEach(function(day) {
    if (day.metrics.appts === 0 && !day.metrics.billableMin && !day.metrics.cancelledMin) return;
    var bPct = Math.min(95, Math.round(day.metrics.workMin         / REF_MIN * 100));
    var nPct = Math.min(95, Math.round(day.metrics.nonBillableMin  / REF_MIN * 100));
    var tPct = Math.min(95, Math.round(day.metrics.clientTravelMin / REF_MIN * 100));
    var cPct = Math.min(95, Math.round(day.metrics.cancelledMin    / REF_MIN * 100));
    html += '<div class="rpt-mix-row">';
    html += '<div class="rpt-mix-label">' + day.dayName.slice(0,3) + '</div>';
    html += '<div class="rpt-mix-bar-track">';
    if (bPct > 0) html += '<div class="rpt-mix-fill billable"    style="width:' + bPct + '%" title="Billable work: '  + _rptFmtH(day.metrics.workMin)         + '"></div>';
    if (tPct > 0) html += '<div class="rpt-mix-fill travel"      style="width:' + tPct + '%" title="Client travel: ' + _rptFmtH(day.metrics.clientTravelMin) + '"></div>';
    if (nPct > 0) html += '<div class="rpt-mix-fill nonbillable" style="width:' + nPct + '%" title="Not billed: '     + _rptFmtH(day.metrics.nonBillableMin)  + '"></div>';
    if (cPct > 0) html += '<div class="rpt-mix-fill cancelled"   style="width:' + cPct + '%" title="Cancellations: '  + _rptFmtH(day.metrics.cancelledMin)    + '"></div>';
    html += '</div>';
    html += '<div class="rpt-mix-total">' + _rptFmtH(day.metrics.billableMin) + '</div>';
    html += '</div>';
  });
  html += '<div class="rpt-mix-legend">';
  html += '<span><span class="rpt-legend-dot billable"></span>Billable work</span>';
  html += '<span><span class="rpt-legend-dot travel"></span>Client travel</span>';
  html += '<span><span class="rpt-legend-dot nonbillable"></span>Not billed</span>';
  html += '<span><span class="rpt-legend-dot cancelled"></span>Cancellations</span>';
  html += '</div></div></div>';

  // Needs attention
  if (attn.length > 0) {
    html += '<div class="rpt-section rpt-section-warn"><div class="rpt-section-title">Needs Attention</div><div class="rpt-attention-list">';
    attn.forEach(function(item) {
      html += '<div class="rpt-attention-item"><span class="rpt-attention-icon">' + item.icon + '</span><div><div class="rpt-attention-msg">' + item.msg + '</div>' + (item.action ? '<div class="rpt-attention-action">' + item.action + '</div>' : '')
        + (item.fix && item.fix.key ? _rptFixButton(item.fix.key, item.fix.i, item.fix.label || 'Fix it →') : '') + '</div></div>';
    });
    html += '</div></div>';
  }


  return html;
}

// ── Recommendation engines ────────────────────────────────────


function _rptDailyAttn(d) {
  var items = [];
  (d.missing || []).forEach(function(s, i) {
    items.push({ icon: '', msg: _rptEsc(s.patient || s.title || 'An appointment') + ' is missing a full address — travel time cannot be calculated.',
      action: 'Add the address so the day\'s travel can be worked out.', fix: { key: d.fixKey, i: i } });
  });
  if (d.travel && d.travel.legs) {
    d.travel.legs.forEach(function(seg) {
      var allotted = seg.endMin - seg.startMin;
      if (allotted < seg.travelMin - 5) {
        var from = (seg.fromLoc && seg.fromLoc.suburb) || 'Base';
        var to   = (seg.toLoc   && seg.toLoc.suburb)   || 'Base';
        items.push({ icon: '', msg: 'Travel from ' + _rptEsc(from) + ' to ' + _rptEsc(to) + ': estimated ' + seg.travelMin + ' min, but only ' + allotted + ' min is blocked.', action: 'Allow more travel time or adjust appointment times.'});
      }
    });
  }
  if (d.billableH < d.targetH * 0.5) {
    items.push({ icon: '', msg: 'Billable hours ('+ d.billableH.toFixed(1) + 'h) are significantly below the daily target ('+ d.targetH + 'h).', action: 'Review schedule or book additional capacity.'});
  }
  return items;
}


function _rptWeeklyAttn(d) {
  var items = [];
  if (d.totalMissing > 0) {
    items.push({ icon: '', msg: d.totalMissing + ' appointment' + (d.totalMissing > 1 ? 's' : '') + ' this week missing location data.', action: 'Step through each one and add its address.',
      fix: { key: 'week', i: 0, label: d.totalMissing > 1 ? 'Fix all ' + d.totalMissing + ' →' : 'Fix it →' } });
  }
  if (d.billableH < d.weekTarget * 0.5) {
    items.push({ icon: '', msg: 'Weekly billable hours ('+ d.billableH.toFixed(1) + 'h) are significantly below target ('+ d.weekTarget + 'h).', action: 'Review available capacity and consider additional bookings.'});
  }
  d.weekData.forEach(function(day) {
    var conflicts = day.sessions.filter(function(s) { return s.element && s.element.classList.contains('conflict-tile'); });
    if (conflicts.length >= 2) {
      items.push({ icon: '', msg: day.dayName + ' has overlapping appointments.', action: 'Review and resolve scheduling conflicts on ' + day.dayName + '.'});
    }
  });
  return items;
}

// ── UI helpers ────────────────────────────────────────────────

function _rptCard(icon, value, label, sub, color) {
  return '<div class="rpt-card" style="border-top:3px solid ' + color + '">' +
    '<div class="rpt-card-icon">' + icon + '</div>' +
    '<div class="rpt-card-value">' + value + '</div>' +
    '<div class="rpt-card-label">' + label + '</div>' +
    (sub ? '<div class="rpt-card-sub">' + sub + '</div>' : '') +
    '</div>';
}

function _rptEmpty(title, msg) {
  return '<div class="rpt-empty"><div class="rpt-empty-icon"></div>'+
    '<div class="rpt-empty-title">' + title + '</div>' +
    '<div class="rpt-empty-msg">' + msg + '</div></div>';
}

/* ── Fix missing addresses: a guided step-through (26 Nov 2026) ─────────────
   Every missing-address note in the snapshot starts it. The snapshot closes,
   the calendar opens that event's panel with the address box focused, and a
   bar at the bottom counts "2 of 5" with Back / Skip / Done. Saving an
   address (a picked suggestion, or Save & recalculate) moves on to the next
   one by itself. Events in another week are reached through the calendar's
   own deep-link path (__pendingEventDetailId + gotoWeekOf). */
var _rptFixLists = {};   // 'day:YYYY-MM-DD' | 'week' → items, rebuilt on each render
var _rptFix = null;      // { items, i } while an exercise runs

function _rptEsc(v) {
  return typeof escapeHtml === 'function' ? escapeHtml(String(v)) : String(v).replace(/[&<>"']/g, function(c) { return '&#' + c.charCodeAt(0) + ';'; });
}
function _rptFixItem(s, dateStr) {
  return { key: s.dbId != null ? 'E-' + s.dbId : String(s.id), dbId: s.dbId != null ? String(s.dbId) : null, date: dateStr,
           label: s.patient || s.title || 'Appointment', time: _rptFmtTime(s.startH, s.startM) };
}
function _rptFixRegister(key, items) { _rptFixLists[key] = items || []; }
function _rptFixIndex(key, s) {
  var list = _rptFixLists[key] || [], k = s.dbId != null ? 'E-' + s.dbId : String(s.id);
  for (var i = 0; i < list.length; i++) if (list[i].key === k) return i;
  return -1;
}
function _rptFixButton(key, i, label) {
  return ' <button type="button" class="rpt-fix-btn" onclick="event.stopPropagation(); rptFixStart(\'' + key + '\', ' + (i || 0) + ')">' + _rptEsc(label) + '</button>';
}

function rptFixStart(key, startIdx) {
  var items = (_rptFixLists[key] || []).map(function(x) { return Object.assign({ fixed: false }, x); });
  if (!items.length) return;
  _rptFixHook();
  _rptFix = { items: items, i: Math.min(Math.max(0, startIdx || 0), items.length - 1) };
  if (typeof closeReportPanel === 'function') closeReportPanel();
  if (typeof switchTab === 'function') switchTab('calendar');
  _rptFixGo();
}

function _rptFixGo() {
  if (!_rptFix) return;
  var it = _rptFix.items[_rptFix.i];
  _rptFixBar();
  if (typeof resolveSessionId === 'function' && resolveSessionId(it.key)) {
    openBlockDetail(it.key);
  } else {
    // Another week: the calendar opens the event once that week has rendered.
    window.__pendingEventDetailId = it.key;
    if (typeof gotoWeekOf === 'function') gotoWeekOf(it.date);
  }
  _rptFixFocus(0);
}

/* Put the cursor in the address box once the panel is open for this event. */
function _rptFixFocus(tries) {
  if (!_rptFix) return;
  var it = _rptFix.items[_rptFix.i];
  var open = window.__bdCurrentSessionId && typeof resolveSessionId === 'function' && resolveSessionId(it.key) === window.__bdCurrentSessionId;
  var input = document.getElementById('bd-addr-input');
  if (open && input) {
    var sec = document.getElementById('bd-addr-edit-section');
    if (sec && sec.style.display === 'none') sec.style.display = 'flex';
    try { input.scrollIntoView({ block: 'center' }); } catch (_) { /* old browser */ }
    input.focus();
    return;
  }
  if (tries < 30) setTimeout(function() { _rptFixFocus(tries + 1); }, 150);
}

/* Saving an address in the panel: is it the one this step is about? */
function _rptFixHook() {
  if (window.__rptFixHooked || typeof window.bdSaveAddress !== 'function') return;
  var orig = window.bdSaveAddress;
  window.bdSaveAddress = function(id) {
    var r = orig.apply(this, arguments);
    try { _rptFixSaved(id); } catch (e) { console.warn('[Snapshot] fix step:', e.message); }
    return r;
  };
  window.__rptFixHooked = true;
}
function _rptFixSaved(id) {
  if (!_rptFix) return;
  var it = _rptFix.items[_rptFix.i];
  var s = window.SESSIONS && window.SESSIONS[id];
  if (!s || resolveSessionId(it.key) !== id) return;
  if (!(s.address || s.location) || (s.locationObj && s.locationObj.isMissing)) return;
  it.fixed = true;
  // The snapshot reads the event cache: keep it in step until the next load.
  (window.__outlookEventsCache || []).forEach(function(e) { if (e && it.dbId && String(e.id) === it.dbId) e.location = s.address || s.location; });
  _rptFixBar();
  setTimeout(function() { if (_rptFix && _rptFix.items[_rptFix.i] === it) _rptFixNext(); }, 900);
}

function _rptFixNext() {
  if (!_rptFix) return;
  var n = _rptFix.items.length;
  for (var step = 1; step <= n; step++) {
    var j = (_rptFix.i + step) % n;
    if (!_rptFix.items[j].fixed) { _rptFix.i = j; _rptFixGo(); return; }
  }
  _rptFixFinish();
}
function rptFixMove(delta) {
  if (!_rptFix) return;
  if (delta > 0) return _rptFixNext();
  if (_rptFix.i > 0) { _rptFix.i--; _rptFixGo(); }
}
function _rptFixFinish() {
  var n = _rptFix ? _rptFix.items.length : 0;
  var done = _rptFix ? _rptFix.items.filter(function(x) { return x.fixed; }).length : 0;
  rptFixEnd();
  if (n && typeof showToast === 'function') {
    showToast(done === n ? 'All addresses added' : done + ' of ' + n + ' addresses added',
      done === n ? 'Travel for ' + (n > 1 ? 'those days' : 'that day') + ' can now be worked out.' : 'Open the snapshot to pick up the rest.');
  }
}
function rptFixEnd() {
  _rptFix = null;
  var bar = document.getElementById('rpt-fixbar');
  if (bar) bar.remove();
}

function _rptFixBar() {
  if (!_rptFix) return;
  var bar = document.getElementById('rpt-fixbar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'rpt-fixbar';
    bar.className = 'rpt-fixbar';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    document.body.appendChild(bar);
  }
  var f = _rptFix, it = f.items[f.i], n = f.items.length;
  var done = f.items.filter(function(x) { return x.fixed; }).length;
  var day = it.date ? new Date(it.date + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  var dots = f.items.map(function(x, j) {
    return '<span class="rpt-fixbar-dot' + (x.fixed ? ' done' : '') + (j === f.i ? ' current' : '') + '"></span>';
  }).join('');
  bar.innerHTML =
    '<div class="rpt-fixbar-text">' +
      '<div class="rpt-fixbar-step">Missing address · ' + (f.i + 1) + ' of ' + n + (done ? ' <span class="rpt-fixbar-done">' + done + ' fixed</span>' : '') + '</div>' +
      '<div class="rpt-fixbar-what">' + (it.fixed ? '✓ ' : '') + _rptEsc(it.label) + ' · ' + _rptEsc(day) + ', ' + _rptEsc(it.time) + '</div>' +
      (n > 1 ? '<div class="rpt-fixbar-dots" aria-hidden="true">' + dots + '</div>' : '') +
    '</div>' +
    '<div class="rpt-fixbar-actions">' +
      (n > 1 ? '<button type="button" class="btn btn-xs" onclick="rptFixMove(-1)"' + (f.i === 0 ? ' disabled' : '') + '>‹ Back</button>' : '') +
      (n > 1 ? '<button type="button" class="btn btn-xs" onclick="rptFixMove(1)">' + (it.fixed ? 'Next ›' : 'Skip ›') + '</button>' : '') +
      '<button type="button" class="btn btn-xs primary" onclick="_rptFixFinish()">Done</button>' +
    '</div>';
}

function rptOpenDay(dateStr) {
  _reportDate = new Date(dateStr + 'T00:00:00');
  _reportMode = 'daily';
  renderReportPanel();
}

// Escape closes report panel
(function() {
  var _origKd = document.onkeydown;
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && _reportOpen) { e.stopPropagation(); closeReportPanel(); }
  }, true);
})();

