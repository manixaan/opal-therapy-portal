/* Calendar → Finalize. A therapist picks a date or range, checks their billable
 * hours by client, and submits that summary to the practice owner (Invoicing →
 * Finalized hours). Every figure and the "new / changed / removed" of a later
 * round come from /api/finalisation/*; nothing is worked out here and no invoice
 * is made. Submitting sends the review's token, so only what was on screen can
 * be submitted. The server enforces finalise_own_sessions — hiding is convenience. */
(function () {
  'use strict';
  var API = '/api/finalisation';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var KIND = { SESSION: 'Session', NF2F: 'Non-face-to-face', REPORT: 'Report' };
  var CHANGE = { NEW: 'New', CHANGED: 'Changed', REMOVED: 'Removed' };
  var HELD = { EVENT_NO_CLIENT: 'no client chosen', EVENT_NO_SERVICE_TYPE: 'no session type', EVENT_NO_LOCATION: 'no location',
    AWAITING_COMPLETION: 'not marked completed', BLOCK_AWAITING_REVIEW: 'waiting in Blocks to review', LIKELY_DUPLICATE: 'may be the same work twice', NF2F_UNTIMED: 'no time entered', NF2F_TIMER_RUNNING: 'timer still running' };
  var overdue = [], view = null, seq = 0, statusAt = 0, returnTo = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function add(ymd, n) { return new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
  function dayText(ymd) { var d = new Date(ymd + 'T00:00:00Z'); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }
  function rangeText(a, b) { return a === b ? dayText(a) : dayText(a) + ' – ' + dayText(b); }
  function hrs(sec) { return (sec / 3600).toFixed(2); }
  function perthToday() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
  function weekOf(ymd) { var m = add(ymd, -((new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7)); return { from: m, to: add(m, 6) }; }
  function allowed() { return typeof window.currentUserCan === 'function' && window.currentUserCan('finalise_own_sessions'); }

  async function call(path, body) {
    var opt = { credentials: 'include' };
    if (body) { opt.method = 'POST'; opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body); }
    var r;
    try { r = await fetch(API + path, opt); } catch (_) { throw new Error('Could not reach the server. Check the connection and try again.'); }
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) { var e = new Error(j.error || 'Something went wrong. Try again.'); e.code = j.code; e.status = r.status; throw e; }
    return j;
  }

  // ── The overdue notice ───────────────────────────────────────────────────
  async function refreshStatus(force) {
    if (!allowed() || (!force && Date.now() - statusAt < 300000)) return;
    statusAt = Date.now();
    try { overdue = (await call('/status')).weeks || []; } catch (_) { return; }   // keep whatever is shown
    var el = $('cal-finalise-warn');
    if (!el) return;
    el.hidden = !overdue.length;
    if (overdue.length) {
      el.innerHTML = '<div><strong>Your sessions have not yet been finalized.</strong> Please do so before continuing. <span class="weeks">' +
        esc(overdue.slice(0, 3).map(function (w) { return rangeText(w.from, w.to); }).join(', ') + (overdue.length > 3 ? ' and ' + (overdue.length - 3) + ' more' : '')) +
        '</span></div><button type="button" class="btn primary" data-fin="open-overdue">Finalize now</button>';
    }
  }

  // ── The dialog ───────────────────────────────────────────────────────────
  /** The week on screen; for a month, the week of today. */
  function shownWeek() {
    var d = typeof DAY_DATES !== 'undefined' && DAY_DATES ? Object.keys(DAY_DATES).map(function (k) { return DAY_DATES[k]; }).filter(Boolean).sort() : [];
    return weekOf(d[0] && document.querySelector('.view-tab[data-view="month"].active') == null ? d[0] : perthToday());
  }
  function open(range) {
    close();
    returnTo = document.activeElement;
    var r = range || shownWeek();
    view = { from: r.from, to: r.to, data: null, busy: false };
    var bd = document.createElement('div');
    bd.className = 'fin-backdrop'; bd.id = 'fin-backdrop';
    bd.innerHTML = '<div class="fin-modal" role="dialog" aria-modal="true" aria-labelledby="fin-title"><header><h3 id="fin-title">Finalize your sessions</h3>' +
      '<button type="button" class="fin-x" data-fin="close" aria-label="Close">×</button></header><div class="body" id="fin-body"></div><footer id="fin-foot"></footer></div>';
    document.body.appendChild(bd);
    review();
  }
  function close() {
    var m = $('fin-backdrop');
    if (!m || (view && view.busy)) return;
    m.remove(); view = null; seq++;
    if (returnTo && returnTo.isConnected) returnTo.focus();
  }
  function rangeHtml() {
    var tw = weekOf(perthToday()), lw = { from: add(tw.from, -7), to: add(tw.from, -1) };
    function preset(label, w) { return '<button type="button" class="btn' + (view.from === w.from && view.to === w.to ? ' on' : '') + '" data-fin="range" data-from="' + w.from + '" data-to="' + w.to + '">' + label + '</button>'; }
    return '<div class="fin-range">' + preset('This week', tw) + preset('Last week', lw) +
      '<label>From<input type="date" id="fin-from" value="' + esc(view.from) + '"></label><label>To<input type="date" id="fin-to" value="' + esc(view.to) + '"></label></div>';
  }
  async function review(message) {
    var mine = ++seq;
    view.data = null;
    $('fin-body').innerHTML = rangeHtml() + '<div class="fin-empty" role="status">Checking your calendar…</div>';
    foot(false);
    try {
      var d = await call('/preview?from=' + encodeURIComponent(view.from) + '&to=' + encodeURIComponent(view.to));
      if (mine !== seq || !view) return;                 // a newer range was chosen, or the dialog closed
      view.data = d;
      $('fin-body').innerHTML = rangeHtml() + (message ? '<div class="fin-note bad" role="alert" style="margin:0 0 12px">' + esc(message) + '</div>' : '') + summaryHtml(d);
      foot(d.items.length > 0);
    } catch (e) {
      if (mine !== seq || !view) return;
      $('fin-body').innerHTML = rangeHtml() + '<div class="fin-note bad" role="alert">' + esc(e.message) + '</div>';
    }
  }
  function foot(canSubmit) {
    $('fin-foot').innerHTML = '<button type="button" class="btn" data-fin="history" style="margin-right:auto">Past submissions</button>' +
      '<button type="button" class="btn" data-fin="close">Cancel</button>' +
      '<button type="button" class="btn primary" data-fin="submit"' + (canSubmit ? '' : ' disabled') + '>Submit to owner</button>';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
  function counts(t) {
    return [t.new && t.new + ' new', t.changed && t.changed + ' changed', t.removed && t.removed + ' removed'].filter(Boolean).join(' · ');
  }
  function clientTable(d) {
    return '<table class="fin-table"><thead><tr><th>Client</th><th>Work</th><th class="num">Billable hours</th></tr></thead><tbody>' + d.clients.map(function (c) {
      return '<tr><td>' + esc(c.clientName || 'Client') + '</td><td class="fin-dim">' + esc(counts(c)) + '</td><td class="num">' + esc(c.hours) +
        (c.corrections ? '<div class="fin-dim">' + (c.correctionSeconds > 0 ? '+' : '') + esc(c.correctionHours) + ' correction</div>' : '') + '</td></tr>';
    }).join('') + '</tbody><tfoot><tr><td>Total</td><td></td><td class="num">' + esc(d.total.hours) + '</td></tr></tfoot></table>';
  }
  function summaryHtml(d) {
    var h = '';
    if (!d.items.length) h += '<div class="fin-empty">Nothing to finalize for ' + esc(rangeText(d.from, d.to)) + '.' + (d.unchanged ? '<br>' + plural(d.unchanged, 'item') + ' already finalized and unchanged.' : '') + '</div>';
    else {
      h += '<p style="margin:0 0 8px">Check your billable work for <strong>' + esc(rangeText(d.from, d.to)) + '</strong>, then submit it to the practice owner for invoicing.</p>' + clientTable(d);
      if (d.items.some(function (i) { return i.change !== 'NEW'; })) h += '<div class="fin-note">Hours for changed and removed work are the difference from what you finalized before.</div>';
      if (d.total.corrections) h += '<div class="fin-note warn">' + plural(d.total.corrections, 'item') + ' changed after being invoiced. The owner will see ' + (d.total.corrections === 1 ? 'it' : 'them') + ' as a correction, not as new hours.</div>';
      h += '<details open><summary>' + plural(d.items.length, 'item') + ' to check</summary><table class="fin-table"><tbody>' + d.items.map(function (i) {
        var was = i.change === 'CHANGED' ? 'was ' + (i.previousSeconds !== i.seconds ? hrs(i.previousSeconds) + ' h' : '') + (i.previousDate !== i.date ? (i.previousSeconds !== i.seconds ? ', ' : '') + dayText(i.previousDate) : '')
          : i.change === 'REMOVED' ? 'was ' + hrs(i.previousSeconds) + ' h' : '';
        return '<tr><td>' + esc(dayText(i.date)) + '</td><td>' + esc(i.clientName || 'Client') + '<div class="fin-dim">' + esc(KIND[i.kind]) + '</div></td><td><span class="fin-tag ' + i.change + '">' + CHANGE[i.change] + '</span>' +
          (i.alreadyInvoiced ? ' <span class="fin-tag inv">Already invoiced</span>' : '') + '</td><td class="num">' + hrs(i.seconds) + ' h' + (was ? '<div class="fin-dim">' + esc(was) + '</div>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></details>';
    }
    if (d.held.length) h += '<div class="fin-note warn">' + plural(d.held.length, 'item is', 'items are') + ' not ready and will not be sent. Fix on the calendar, then finalize again:<ul>' + d.held.map(function (x) {
      return '<li>' + esc(dayText(x.date) + (x.clientName ? ' · ' + x.clientName : '') + ' — ' + (HELD[x.reason] || 'needs checking')) + '</li>'; }).join('') + '</ul></div>';
    var notes = [];
    if (d.items.length && d.unchanged) notes.push(plural(d.unchanged, 'item') + ' already finalized and unchanged — not sent again.');
    if (d.alreadyInvoiced) notes.push(plural(d.alreadyInvoiced, 'item') + ' already invoiced — not sent.');
    if (d.notOver) notes.push(plural(d.notOver, 'booking') + ' not over yet — finalize after ' + (d.notOver === 1 ? 'it has' : 'they have') + ' happened.');
    if (d.startsFrom) notes.push('Work before ' + dayText(d.startsFrom) + ' is not invoiced here.');
    notes.push('Travel is not included; the owner’s invoicing works it out from the calendar.');
    return h + '<div class="fin-note">' + notes.map(esc).join('<br>') + '</div>';
  }
  async function submit(btn) {
    if (!view || !view.data || view.busy) return;
    view.busy = true; btn.disabled = true; btn.textContent = 'Submitting…';
    try {
      var r = await call('/submit', { from: view.from, to: view.to, token: view.data.token });
      view.busy = false; view.data = null;
      $('fin-body').innerHTML = '<div class="fin-empty" role="status"><strong>Submitted to the practice owner</strong><br>' + esc(rangeText(r.from, r.to)) + ' · ' + esc(r.total.hours) + ' billable hours' +
        (r.total.corrections ? ' · ' + plural(r.total.corrections, 'correction') : '') + '</div>' + clientTable(r) + '<div class="fin-note">If you change this work later, finalize again: only the changes are sent.</div>';
      $('fin-foot').innerHTML = '<button type="button" class="btn primary" data-fin="close">Done</button>';
      $('fin-foot').querySelector('button').focus();
      refreshStatus(true);
    } catch (e) {
      view.busy = false;
      if (e.code) { review(e.message); return; }          // the calendar moved on: show what it is now
      btn.disabled = false; btn.textContent = 'Submit to owner';
      var n = document.createElement('div');
      n.className = 'fin-note bad'; n.setAttribute('role', 'alert'); n.textContent = e.message;
      $('fin-body').prepend(n);
    }
  }
  async function history() {
    var mine = ++seq;
    view.data = null;
    $('fin-body').innerHTML = '<div class="fin-empty">Loading…</div>';
    $('fin-foot').innerHTML = '<button type="button" class="btn" data-fin="back">Back</button>';
    var h;
    try {
      var rows = (await call('/history')).finalisations;
      h = rows.length ? '<table class="fin-table"><thead><tr><th>Submitted</th><th>Dates</th><th>Work</th><th class="num">Billable hours</th></tr></thead><tbody>' + rows.map(function (f) {
        return '<tr><td>' + esc(new Date(f.submittedAt).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' })) + '</td><td>' + esc(rangeText(f.from, f.to)) + '</td><td class="fin-dim">' + esc(counts(f.total)) + '</td><td class="num">' + esc(f.total.hours) + '</td></tr>';
      }).join('') + '</tbody></table>' : '<div class="fin-empty">You have not finalized anything yet.</div>';
    } catch (e) { h = '<div class="fin-note bad" role="alert">' + esc(e.message) + '</div>'; }
    if (mine === seq && view) $('fin-body').innerHTML = h;
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-fin]');
    if (!b) { if (e.target.id === 'fin-backdrop') close(); return; }
    if (view && view.busy) return;                         // a submission is on its way
    switch (b.dataset.fin) {
      case 'open': open(); break;
      case 'open-overdue': open(overdue[0]); break;
      case 'close': close(); break;
      case 'range': view.from = b.dataset.from; view.to = b.dataset.to; review(); break;
      case 'submit': submit(b); break;
      case 'history': history(); break;
      case 'back': review(); break;
    }
  });
  document.addEventListener('change', function (e) {
    if (!view || view.busy || (e.target.id !== 'fin-from' && e.target.id !== 'fin-to') || !e.target.value) return;
    if (e.target.id === 'fin-from') { view.from = e.target.value; if (view.to < view.from) view.to = view.from; }
    else { view.to = e.target.value; if (view.from > view.to) view.from = view.to; }
    review();
  });
  document.addEventListener('keydown', function (e) {
    var m = $('fin-backdrop');
    if (!m) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;                          // keep the focus in the dialog
    var f = Array.prototype.filter.call(m.querySelectorAll('button, input, summary'), function (x) { return !x.disabled; });
    var i = f.indexOf(document.activeElement);
    if (e.shiftKey ? i <= 0 : i === f.length - 1 || i < 0) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); }
  }, true);

  var tries = 0;
  (function start() {
    if (!window.APP_USER || typeof window.currentUserCan !== 'function') { if (tries++ < 120) setTimeout(start, 500); return; }
    if (!allowed()) return;
    var b = $('cal-finalise');
    if (b) b.hidden = false;
    refreshStatus(true);
    window.addEventListener('opal:events-loaded', function () { refreshStatus(false); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshStatus(false); });
  })();
  window.CalendarFinalise = { open: open, refreshStatus: function () { return refreshStatus(true); } };
})();
