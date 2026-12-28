/* ═══════════════════════════════════════════════════════════════════════════
   OPAL — SPLOSE DRAFT-AND-PUBLISH SYNC (frontend)

   The calendar is where a client appointment is created, moved or cancelled.
   Those changes queue up on the server (splose_sync_queue) and nothing goes to
   Splose until the user presses "Sync Splose". This module:

     • puts the Sync Splose button (with a pending count) in the calendar bar
     • draws the review panel: every queued change, a service/case/reason
       chooser where one is needed, Publish, and live progress
     • marks unsynced tiles on the calendar grid
     • never prompts about waiting changes: the server's auto-sync writes
       them, and Sync Splose stays the manual way (6 Oct 2026)
     • follows a saved drag / resize / time-edit (the calendar's commitMove
       PATCHes it; the backend queues it for Splose) with the pending count
     • polls for "changed inside Splose" alerts and shows each one, asking
       whether the change was valid
     • match, link or ignore (080): each queued new appointment shows whether
       Splose already holds it; Link adopts that appointment (no write),
       Ignore drops the booking from Splose sync for good (Owner/Admin can
       undo), Send creates it — Send needs ENABLE_SPLOSE_WRITE, the others don't

     • the Sync popup (19 Nov 2026): one popup, three tabs — Outlook, Splose,
       Portal. This module owns the shell and the Splose tab (the queue above,
       plus "in the portal, not in Splose" from SyncSettings); the Outlook and
       Portal tabs are painted by sync-settings.js (SyncSettings.review).

   Globals on window (window.SploseSync), no modules — the house pattern.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function (global) {
  var doc = global.document;
  if (!doc) return;

  var S = {
    enabled: false,
    writeEnabled: false,
    autoSync: false,        // server writes the queue itself after a quiet period
    watching: false,
    pending: [],            // rows from /api/splose-sync/pending
    pendingByEvent: {},     // eventId → row
    services: null, reasons: null, cases: {},
    panelOpen: false,
    publishing: null,       // status object while a run is active
    alertQueue: [], alertShowing: false,
    pollTimer: null,
    lastRunShown: null,
    // Match, link or ignore (080)
    match: null,            // { state: 'loading'|'ready'|'error', byRow: { queueId: [candidates] }, error }
    ignored: [], ignoredCanUndo: false, showIgnored: false,
    picked: {},             // queueId → ticked (survives re-renders)
    svcChoice: {},          // queueId → chosen service id
    tab: 'splose',          // Sync popup tab: 'outlook' | 'splose' | 'portal' | 'review'
  };
  // 'review' (21 Nov 2026): bookings made straight in Outlook or Splose, to be
  // checked before they bill or route. It was its own Calendar button and
  // modal (block-review.js); now one Sync button holds everything.
  var TABS = [{ key: 'outlook', label: 'Outlook' }, { key: 'splose', label: 'Splose' }, { key: 'portal', label: 'Portal' }, { key: 'review', label: 'To check' }];
  function review() { return global.SyncSettings && global.SyncSettings.review; }
  function blocks() { return global.BlockReview && typeof global.BlockReview.renderInto === 'function' ? global.BlockReview : null; }
  function reviewCount() { var br = blocks(); return (br ? br.count() : 0) + nioCount(); }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fetchJson(url, opts) {
    opts = opts || {};
    opts.credentials = 'include';
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      opts.body = JSON.stringify(opts.body);
    }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, json: j }; });
    });
  }
  function toast(msg, isError) {
    if (typeof global.showToast === 'function') global.showToast(msg, isError);
  }
  function confirmDialog(msg, opts) {
    if (typeof global.portalConfirm === 'function') return global.portalConfirm(msg, opts);
    return Promise.resolve(global.confirm(msg));
  }
  function fmtPerth(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    } catch (e) { return iso; }
  }
  function fmtTimeOnly(iso) {
    try { return new Date(iso).toLocaleTimeString('en-AU', { timeZone: 'Australia/Perth', hour: 'numeric', minute: '2-digit' }); } catch (e) { return iso; }
  }
  function isCalendarActive() {
    var el = doc.querySelector('.tab.active[data-tab]');
    return !!(el && el.dataset.tab === 'calendar');
  }
  function canUse() {
    var u = global.APP_USER;
    return S.enabled && u && u.role !== 'read_only' && u.role !== 'pre_employee';
  }
  /** The Sync popup itself (Outlook / Portal tabs) needs only a working account. */
  function canOpen() {
    var u = global.APP_USER;
    return !!(u && u.role !== 'read_only' && u.role !== 'pre_employee');
  }

  // ── Server state ──────────────────────────────────────────────────────────

  function refreshPending() {
    if (!canUse()) return Promise.resolve();
    return fetchJson('/api/splose-sync/pending').then(function (r) {
      if (!r.ok) { if (r.status === 403 && r.json.code === 'feature_disabled') { S.enabled = false; renderButton(); } return; }
      S.pending = r.json.changes || [];
      S.pendingByEvent = {};
      S.pending.forEach(function (c) { S.pendingByEvent[c.eventId] = c; });
      renderButton();
      decorateTiles();
      if (S.panelOpen) renderPanel();
    }).catch(function () {});
  }

  // ── No sync popups (6 Oct 2026, owner's call) ─────────────────────────────
  // Waiting changes are written by the server's auto-sync after a quiet
  // period; anything it cannot write alone (a new booking without a service,
  // a failed row) waits under Sync Splose. Nothing prompts — no idle nudge, no
  // "Sync Splose?" on leaving the calendar, no browser "Leave site?".

  function refreshStatus() {
    if (!canUse()) return Promise.resolve(null);
    return fetchJson('/api/splose-sync/status').then(function (r) {
      if (!r.ok) return null;
      S.writeEnabled = r.json.writeEnabled === true;
      S.autoSync = r.json.autoSyncEnabled === true;
      S.publishing = r.json.running || null;
      if (!S.publishing && r.json.lastRun && S.lastRunShown !== r.json.lastRun.finishedAt) {
        S.lastRunShown = r.json.lastRun.finishedAt;
        S.lastRun = r.json.lastRun;
      }
      return r.json;
    }).catch(function () { return null; });
  }

  function loadReference() {
    var jobs = [];
    // The proxy maps Splose's `name` to `title`; keep only live appointment
    // services (support-activity and archived ones cannot be booked).
    if (!S.services) jobs.push(fetchJson('/api/splose/services').then(function (r) {
      S.services = (r.ok ? (r.json.data || []) : [])
        .filter(function (s) { return !s.archived && (!s.for || /appointment/i.test(String(s.for))); })
        .map(function (s) {
          var name = s.title || s.name || ('Service ' + s.id);
          return { id: s.id, name: name, ei: /early\s*intervention|under\s*9/i.test(name) || /_0118_/.test(String(s.code || '')) };
        });
    }));
    if (!S.reasons) jobs.push(fetchJson('/api/splose/cancellation-reasons').then(function (r) { S.reasons = r.ok ? (r.json.data || []) : []; }));
    return Promise.all(jobs);
  }

  function casesFor(patientId) {
    if (!patientId) return Promise.resolve([]);
    if (S.cases[patientId]) return Promise.resolve(S.cases[patientId]);
    return fetchJson('/api/splose/cases?patientId=' + encodeURIComponent(patientId)).then(function (r) {
      var list = r.ok ? (r.json.data || []) : [];
      S.cases[patientId] = list;
      return list;
    });
  }

  // Session type → the Splose service the practice actually uses for it.
  var SERVICE_HINT = {
    initial: /initial/i, therapy: /^therapy session/i, assessment: /^assessment session/i, mdt: /mdt/i,
  };
  // Report / non-face-to-face kind → its Splose service, first pattern that
  // matches any (backend splose-activity-sync.js agrees).
  var ACTIVITY_HINT = {
    'fca': [/\bfca\b|functional capacity/i], 'at-report': [/assistive tech|\bat\b/i],
    'progress-report': [/progress report/i], 'support-letter': [/support letter/i],
    'case-management': [/case management/i], 'resource-prep': [/resource/i],
    'emails': [/non[- ]?face|\bnf2f\b/i, /case management/i], 'phone-calls': [/non[- ]?face|\bnf2f\b/i, /case management/i],
  };
  function activityServices(change) {
    var hints = ACTIVITY_HINT[change.payload.bookingKind] || [];
    for (var i = 0; i < hints.length; i++) {
      var hits = (S.services || []).filter(function (s) { return hints[i].test(s.name || ''); });
      if (!hits.length) continue;
      var ei = change.payload.earlyIntervention;
      var own = ei === true || ei === false ? hits.filter(function (s) { return s.ei === ei; }) : hits;
      return own.length ? own : hits;
    }
    return [];
  }
  function isActivity(change) { return !!(change && change.payload && change.payload.target === 'activity'); }
  function defaultServiceId(change) {
    if (change.payload.serviceId) return change.payload.serviceId;
    if (isActivity(change)) {
      var hits = activityServices(change);
      return hits.length === 1 ? hits[0].id : null;
    }
    var hint = SERVICE_HINT[change.payload.sessionType];
    if (!hint || !S.services) return null;
    var hit = S.services.find(function (s) { return hint.test(s.name || ''); });
    return hit ? hit.id : null;
  }

  // ── Button in the calendar bar ────────────────────────────────────────────

  function ensureButton() {
    var bar = doc.querySelector('#view-calendar .cal-topbar');
    if (!bar || doc.getElementById('splose-sync-btn')) return;
    var btn = doc.createElement('button');
    btn.id = 'splose-sync-btn';
    btn.className = 'splose-sync-btn';
    btn.type = 'button';
    btn.title = 'Sync Outlook, Splose and the portal';
    btn.setAttribute('data-help', 'cal-splose-sync');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span class="lbl">Sync</span><span class="cnt" hidden>0</span>';
    btn.addEventListener('click', function () { openPanel(); });
    var legend = doc.getElementById('cal-legend-wrap');
    if (legend && legend.parentElement === bar) bar.insertBefore(btn, legend); else bar.appendChild(btn);
  }

  function renderButton() {
    ensureButton();
    var btn = doc.getElementById('splose-sync-btn');
    if (!btn) return;
    btn.hidden = !canOpen();
    var waiting = canUse() ? S.pending.filter(function (c) { return c.status !== 'publishing'; }).length : 0;
    var toCheck = reviewCount();
    var n = waiting + toCheck;
    var cnt = btn.querySelector('.cnt');
    if (cnt.textContent !== String(n)) cnt.textContent = String(n);
    cnt.hidden = n === 0;
    btn.classList.toggle('has-pending', n > 0);
    btn.classList.toggle('publishing', !!S.publishing);
    var lbl = S.publishing ? 'Syncing…' : 'Sync';
    if (btn.querySelector('.lbl').textContent !== lbl) btn.querySelector('.lbl').textContent = lbl;
    var parts = [];
    if (waiting) parts.push(waiting + ' change' + (waiting === 1 ? '' : 's') + ' waiting to be written to Splose');
    if (toCheck - nioCount() > 0) parts.push((toCheck - nioCount()) + ' booking' + (toCheck - nioCount() === 1 ? '' : 's') + ' made in Outlook or Splose to check');
    if (nioCount()) parts.push(nioCount() + ' portal booking' + (nioCount() === 1 ? '' : 's') + ' not in Outlook yet');
    cnt.title = parts.join(' · ');
  }

  // ── Tile decoration ───────────────────────────────────────────────────────

  function decorateTiles() {
    var sessions = global.SESSIONS || {};
    Object.keys(sessions).forEach(function (k) {
      var s = sessions[k];
      if (!s || !s.element) return;
      var row = s.dbId ? S.pendingByEvent[s.dbId] : null;
      s.element.classList.toggle('splose-unsynced', !!row);
      var chip = s.element.querySelector('.splose-chip');
      if (row && !chip) {
        chip = doc.createElement('span');
        chip.className = 'splose-chip';
        s.element.appendChild(chip);
      }
      if (chip) {
        if (!row) { chip.remove(); return; }
        // Write only on change (10 Oct 2026). A same-text textContent write
        // still replaces the text node, a childList mutation in #cal-grid, and
        // the grid observer in boot() answers every one with another pass here:
        // a permanent ~8 Hz redecorate loop while any tile had a pending row.
        var glyph = row.status === 'failed' ? '!' : '↑';
        if (chip.textContent !== glyph) chip.textContent = glyph;
        var tip = row.status === 'failed' ? ('Splose sync failed: ' + (row.error || ''))
          : (S.autoSync && !needsReview(row)) ? ('Writing to Splose shortly — ' + row.action)
          : ('Not yet in Splose — ' + row.action);
        if (chip.title !== tip) chip.title = tip;
        chip.classList.toggle('failed', row.status === 'failed');
      }
    });
  }

  // ── Review panel ──────────────────────────────────────────────────────────

  function ensurePanel() {
    var p = doc.getElementById('splose-sync-panel');
    if (p) return p;
    p = doc.createElement('div');
    p.id = 'splose-sync-panel';
    p.className = 'splose-sync-panel';
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-labelledby', 'splose-sync-title');
    p.hidden = true;
    p.innerHTML =
      '<div class="ssp-backdrop"></div>' +
      '<div class="ssp-card">' +
        '<header class="ssp-head"><div><div class="ssp-eyebrow">Sync</div><h2 id="splose-sync-title">What each calendar is missing</h2></div>' +
        '<button type="button" class="ssp-close" aria-label="Close">×</button></header>' +
        '<nav class="ssp-tabs" role="tablist" aria-label="Calendars">' + TABS.map(function (t) {
          return '<button type="button" role="tab" class="ssp-tab" id="ssp-tab-' + t.key + '" data-tab="' + t.key + '" aria-controls="ssp-tabpanel">' +
            esc(t.label) + '<span class="n" hidden></span></button>';
        }).join('') + '</nav>' +
        '<div class="ssp-body" id="ssp-tabpanel" role="tabpanel"></div>' +
        '<footer class="ssp-foot"></footer>' +
      '</div>';
    doc.body.appendChild(p);
    p.querySelector('.ssp-close').addEventListener('click', closePanel);
    p.querySelector('.ssp-backdrop').addEventListener('click', closePanel);
    p.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        // Block review's client list / Google address list close on Escape first.
        if (e.defaultPrevented || e.__brPacOpen) return;
        closePanel(); return;
      }
      if (e.target.classList && e.target.classList.contains('ssp-tab') && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        var keys = TABS.map(function (t) { return t.key; });
        var i = keys.indexOf(S.tab) + (e.key === 'ArrowRight' ? 1 : -1);
        switchTab(keys[(i + keys.length) % keys.length], true);
        e.preventDefault();
      }
    });
    p.querySelector('.ssp-tabs').addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.ssp-tab');
      if (b) switchTab(b.getAttribute('data-tab'), true);
    });
    return p;
  }

  function switchTab(key, focus) {
    if (S.tab === 'review' && key !== 'review' && blocks()) blocks().detach();
    S.tab = key;
    renderPanel();
    if (focus) { var b = doc.getElementById('ssp-tab-' + key); if (b) b.focus(); }
  }

  function paintTabs() {
    var p = doc.getElementById('splose-sync-panel');
    if (!p) return;
    var counts = { splose: canUse() ? S.pending.filter(function (c) { return c.status !== 'publishing'; }).length : null };
    var rv = review();
    if (rv) {
      counts.outlook = rv.count('outlook'); counts.portal = rv.count('portal');
      // The Splose tab also lists portal bookings that never reached Splose.
      var plan = rv.count('splose');
      if (typeof plan === 'number' && counts.splose != null) counts.splose += plan;
    }
    counts.review = (blocks() || nioCount()) ? reviewCount() : null;
    TABS.forEach(function (t) {
      var b = doc.getElementById('ssp-tab-' + t.key);
      if (!b) return;
      var on = t.key === S.tab;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
      var n = b.querySelector('.n'), v = counts[t.key];
      n.hidden = v == null; n.textContent = v == null ? '' : String(v);
      n.classList.toggle('has', typeof v === 'number' && v > 0);
      n.classList.toggle('err', v === '!');
      n.title = v === '!' ? 'Could not be read' : v === '–' ? 'Switched off' : '';
    });
  }

  function openPanel(tab) {
    if (!canOpen()) return;
    S.panelOpen = true;
    var p = ensurePanel();
    p.hidden = false;
    var waiting = canUse() && S.pending.some(function (c) { return c.status !== 'publishing'; });
    S.tab = (typeof tab === 'string' && TABS.some(function (t) { return t.key === tab; })) ? tab
      : waiting ? 'splose' : reviewCount() ? 'review' : 'outlook';
    // The placeholder goes in first: load() can repaint the tab synchronously.
    p.querySelector('.ssp-body').innerHTML = '<div class="ssp-empty">Loading…</div>';
    if (review()) review().load({ fresh: true }); // fresh plans (and no old results) every time the popup opens
    paintTabs();
    var jobs = canUse() ? [refreshPending(), refreshStatus(), loadReference(), loadIgnored()] : [];
    Promise.all(jobs).then(function () {
      renderPanel();
      var first = doc.getElementById('ssp-tab-' + S.tab);
      // A tile chip opens "To check" on its own card — keep focus there.
      if (first && !p.querySelector('.ssp-body').contains(doc.activeElement)) first.focus();
      if (canUse()) loadMatches();
    });
  }
  function closePanel() {
    S.panelOpen = false;
    if (blocks()) blocks().detach();
    var p = doc.getElementById('splose-sync-panel');
    if (p) p.hidden = true;
  }

  var ACTION_LABEL = { byhand: 'Change in Splose by hand', create: 'New appointment', update: 'Moved', cancel: 'Cancelled', held: 'Held — not sent to Splose' };
  var WRITE_OFF_REASON = 'Splose writing is switched off in this environment';

  // ── Match, link or ignore (080) ───────────────────────────────────────────
  // For every queued new appointment the server looks in the practitioner's
  // Splose diary for one that is already there (same client, same day, start
  // within ±30 min). Link adopts it (no write), Ignore drops the booking from
  // Splose sync for good, Send creates it. Link and Ignore work with writing off.

  function loadMatches() {
    var creates = S.pending.filter(function (c) { return c.action === 'create'; });
    if (!creates.length) { S.match = { state: 'ready', byRow: {} }; return Promise.resolve(); }
    S.match = { state: 'loading', byRow: (S.match && S.match.byRow) || {} };
    if (S.panelOpen) renderPanel();
    return fetchJson('/api/splose-sync/matches').then(function (r) {
      if (!r.ok) S.match = { state: 'error', error: r.json.error || 'Could not check Splose', byRow: {} };
      else S.match = { state: 'ready', byRow: r.json.matches || {}, windowMinutes: r.json.windowMinutes };
    }).catch(function () {
      S.match = { state: 'error', error: 'Could not reach the portal to check Splose', byRow: {} };
    }).then(function () { if (S.panelOpen && !S.publishing) renderPanel(); });
  }

  function loadIgnored() {
    return fetchJson('/api/splose-sync/ignored').then(function (r) {
      if (!r.ok) return;
      S.ignored = r.json.events || [];
      S.ignoredCanUndo = r.json.canUndo === true;
    }).catch(function () {});
  }

  function matchesFor(id) {
    return (S.match && S.match.state === 'ready' && S.match.byRow[id]) || null;
  }
  function exactSingles() {
    return S.pending.filter(function (c) {
      var m = c.action === 'create' ? matchesFor(c.id) : null;
      return m && m.length === 1 && m[0].confidence === 'exact';
    });
  }
  // A create that looks like it is already in Splose starts unticked: sending
  // it would make a duplicate.
  function isPicked(c) {
    if (Object.prototype.hasOwnProperty.call(S.picked, c.id)) return S.picked[c.id];
    var m = c.action === 'create' ? matchesFor(c.id) : null;
    return !(m && m.length);
  }
  function describeMatch(m) {
    var bits = [fmtTimeOnly(m.start)];
    if (m.serviceName) bits.push(m.serviceName);
    var s = bits.join(' ') + (m.patientName ? ' with ' + m.patientName : '');
    if (m.locationName) s += ' · ' + m.locationName;
    return s;
  }

  function renderMatch(c) {
    var st = S.match ? S.match.state : 'idle';
    if (st === 'loading' || st === 'idle') return '<div class="ssp-match checking">Checking Splose for this appointment…</div>';
    if (st === 'error') return '<div class="ssp-match err">Could not check Splose: ' + esc(S.match.error) + '</div>';
    var list = matchesFor(c.id) || [];
    if (!list.length) return '<div class="ssp-match none">No match found in Splose</div>';
    return '<div class="ssp-match found"><ul class="ssp-cands">' + list.map(function (m) {
      return '<li><span class="ssp-conf ' + esc(m.confidence) + '">' + (m.confidence === 'exact' ? 'Already in Splose' : 'Possibly in Splose') + '</span> ' +
        '<span class="ssp-cand-text">' + esc(describeMatch(m)) + (m.confidence === 'likely' && m.minutesApart ? ' <span class="ssp-hint">(' + esc(m.minutesApart) + ' min apart)</span>' : '') + '</span> ' +
        '<button type="button" class="btn small" data-link="' + esc(c.id) + '" data-appt="' + esc(m.sploseAppointmentId) + '">Link</button></li>';
    }).join('') + '</ul></div>';
  }

  function renderIgnored() {
    var list = S.ignored || [];
    if (!list.length) return '';
    return '<details class="ssp-ignored"' + (S.showIgnored ? ' open' : '') + '><summary>Ignored <span class="n">' + list.length + '</span></summary>' +
      '<p class="ssp-hint">These bookings stay in the portal and are never sent to Splose or asked about again.' +
      (S.ignoredCanUndo ? '' : ' Only an Owner or Admin can undo an ignore.') + '</p>' +
      '<ul class="ssp-list">' + list.map(function (e) {
        return '<li class="ssp-row ign"><span></span><div class="ssp-main"><div class="ssp-title">' + esc(e.title || 'Appointment') +
          (e.clientName ? ' <span class="who">' + esc(e.clientName) + '</span>' : '') + '</div>' +
          '<div class="ssp-when">' + esc(fmtPerth(e.start)) + '</div></div>' +
          (S.ignoredCanUndo ? '<button type="button" class="ssp-discard" data-unignore="' + esc(e.eventId) + '">Undo ignore</button>' : '<span></span>') +
          '</li>';
      }).join('') + '</ul></details>';
  }

  function wireIgnored(body) {
    var det = body.querySelector('.ssp-ignored');
    if (det) det.addEventListener('toggle', function () { S.showIgnored = det.open; });
    body.querySelectorAll('[data-unignore]').forEach(function (b) {
      b.addEventListener('click', function () {
        b.disabled = true;
        fetchJson('/api/splose-sync/ignored/' + encodeURIComponent(b.getAttribute('data-unignore')) + '/undo', { method: 'POST', body: {} }).then(function (r) {
          if (!r.ok) { b.disabled = false; toast(r.json.error || 'Could not undo the ignore', true); return; }
          toast(r.json.queued ? 'Ignore undone — the booking is waiting for Splose again' : 'Ignore undone');
          return Promise.all([refreshPending(), loadIgnored()]).then(function () { renderPanel(); loadMatches(); });
        });
      });
    });
  }

  function afterResolve(msg) {
    toast(msg);
    return Promise.all([refreshPending(), loadIgnored()]).then(function () {
      if (S.panelOpen) renderPanel();
      if (typeof global.loadOutlookEventsToCalendar === 'function') { try { global.loadOutlookEventsToCalendar(); } catch (e) {} }
    });
  }

  function linkOne(queueId, apptId, btn) {
    if (btn) btn.disabled = true;
    return fetchJson('/api/splose-sync/pending/' + encodeURIComponent(queueId) + '/link', { method: 'POST', body: { sploseAppointmentId: apptId } }).then(function (r) {
      if (!r.ok) { if (btn) btn.disabled = false; toast(r.json.error || 'Could not link', true); return; }
      delete S.picked[queueId];
      return afterResolve('Linked to the Splose appointment — nothing was written to Splose');
    });
  }

  function linkAllExact() {
    var n = exactSingles().length;
    if (!n) return Promise.resolve();
    return confirmDialog('Link ' + n + ' booking' + (n === 1 ? '' : 's') + ' to the matching appointment' + (n === 1 ? '' : 's') + ' already in Splose? Nothing is written to Splose; later changes in the portal will update those appointments.', { title: 'Link exact matches', ok: 'Link ' + n })
      .then(function (yes) {
        if (!yes) return;
        return fetchJson('/api/splose-sync/link-matches', { method: 'POST', body: {} }).then(function (r) {
          if (!r.ok) { toast(r.json.error || 'Could not link', true); return; }
          var k = (r.json.linked || []).length, s = (r.json.skipped || []).length;
          return afterResolve(k + ' linked' + (s ? ' · ' + s + ' left for review (Splose changed since the check)' : '')).then(loadMatches);
        });
      });
  }

  function ignoreIds(ids) {
    if (!ids.length) { toast('Tick the new appointments to ignore first'); return Promise.resolve(); }
    var n = ids.length;
    return confirmDialog('Ignore ' + n + ' booking' + (n === 1 ? '' : 's') + ' permanently? ' + (n === 1 ? 'It stays' : 'They stay') + ' in the portal but will never be sent to Splose or asked about again. An Owner or Admin can undo this.', { title: 'Ignore permanently', ok: 'Ignore', danger: true })
      .then(function (yes) {
        if (!yes) return;
        var req = n === 1
          ? fetchJson('/api/splose-sync/pending/' + encodeURIComponent(ids[0]) + '/ignore', { method: 'POST', body: {} }).then(function (r) { return r.ok ? { ok: true, json: { ignored: [ids[0]], skipped: [] } } : r; })
          : fetchJson('/api/splose-sync/ignore', { method: 'POST', body: { queueIds: ids } });
        return req.then(function (r) {
          if (!r.ok) { toast(r.json.error || 'Could not ignore', true); return; }
          ids.forEach(function (id) { delete S.picked[id]; });
          var k = (r.json.ignored || []).length, s = (r.json.skipped || []).length;
          return afterResolve(k + ' ignored' + (s ? ' · ' + s + ' could not be (refresh and check)' : ''));
        });
      });
  }

  function pickedIds(body, action) {
    var ids = [];
    body.querySelectorAll('input[data-pick]:checked').forEach(function (i) {
      var c = S.pending.find(function (x) { return x.id === i.getAttribute('data-pick'); });
      if (c && (!action || c.action === action)) ids.push(c.id);
    });
    return ids;
  }

  /** Paint the active tab. Outlook / Portal come from SyncSettings.review. */
  function renderPanel() {
    var p = ensurePanel();
    var body = p.querySelector('.ssp-body');
    var foot = p.querySelector('.ssp-foot');
    paintTabs();
    body.onchange = null; body.onclick = null; foot.onchange = null; foot.onclick = null;
    if (S.tab === 'review') {
      if (blocks()) blocks().renderInto(body, foot);
      else if (!nioCount()) { body.innerHTML = '<div class="ssp-empty">Still loading — try again in a moment.</div>'; foot.innerHTML = ''; }
      else { body.innerHTML = ''; foot.innerHTML = ''; }
      renderNio(body);
      return;
    }
    if (S.tab !== 'splose') {
      if (review()) review().renderTab(S.tab, body, foot);
      else { body.innerHTML = '<div class="ssp-empty">Sync is still loading — try again in a moment.</div>'; foot.innerHTML = ''; }
      return;
    }
    if (!canUse()) {
      body.innerHTML = '<div class="ssp-warn">Splose sync is switched off on this server, or your account cannot use it.</div>';
      foot.innerHTML = '<button type="button" class="btn" data-act="close">Close</button>';
      foot.querySelector('[data-act=close]').addEventListener('click', closePanel);
      return;
    }
    renderSploseTab(body, foot);
    // Below the queue: portal bookings that never reached Splose at all.
    if (!S.publishing && review()) {
      var host = doc.createElement('div');
      host.className = 'ssp-plan-host';
      body.appendChild(host);
      review().renderSplosePlan(host);
    }
  }

  function renderSploseTab(body, foot) {
    var rows = S.pending;

    if (S.publishing) {
      var st = S.publishing;
      var pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
      body.innerHTML =
        '<div class="ssp-progress"><div class="ssp-bar"><div class="ssp-bar-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="ssp-progress-text">' + st.done + ' of ' + st.total + ' written' + (st.failed ? ' · ' + st.failed + ' failed' : '') +
        (st.current ? ' · now: ' + esc(ACTION_LABEL[st.current.action] || st.current.action) + ' — ' + esc(st.current.title || '') : '') + '</div>' +
        '<p class="ssp-note">Splose allows 60 calls a minute across the whole practice. Changes are sent one at a time with a short gap so the calendar watchers keep working. A full week for one therapist takes about a minute.</p></div>';
      foot.innerHTML = '<button type="button" class="btn" data-act="close">Keep working</button>';
      foot.querySelector('[data-act=close]').addEventListener('click', closePanel);
      return;
    }

    var html = '';
    if (S.lastRun && S.lastRun.results && S.lastRun.results.length) {
      var lr = S.lastRun;
      var failed = lr.results.filter(function (r) { return !r.ok; });
      html += '<div class="ssp-lastrun ' + (failed.length ? 'has-fail' : 'all-ok') + '">' +
        '<b>Last sync:</b> ' + (lr.total - lr.failed) + ' written' + (lr.failed ? ', ' + lr.failed + ' failed — still listed below' : '') +
        '</div>';
    }
    if (!S.writeEnabled) {
      html += '<div class="ssp-warn">' + esc(WRITE_OFF_REASON) + '. You can still link bookings to appointments already in Splose, or ignore them — neither writes to Splose. Sending is unavailable until the practice owner turns writing on.</div>';
    }
    if (!rows.length) {
      html += '<div class="ssp-empty">Nothing waiting. Every client appointment on your calendar is in Splose, linked or ignored.</div>';
      html += renderIgnored();
      body.innerHTML = html;
      wireIgnored(body);
      foot.innerHTML = '<button type="button" class="btn" data-act="close">Close</button>';
      foot.querySelector('[data-act=close]').addEventListener('click', closePanel);
      return;
    }

    var groups = { byhand: [], held: [], cancel: [], update: [], create: [] };
    rows.forEach(function (r) { (r.byHand ? groups.byhand : r.held ? groups.held : (groups[r.action] || groups.create)).push(r); });
    html += '<p class="ssp-intro">Tick what should go to Splose now. Cancellations are sent first so their slots are free, then moves, then new appointments.</p>';
    ['byhand', 'cancel', 'update', 'create', 'held'].forEach(function (act) {
      var list = groups[act];
      if (!list.length) return;
      html += '<h3 class="ssp-group">' + esc(ACTION_LABEL[act]) + ' <span class="n">' + list.length + '</span></h3>';
      if (act === 'byhand') html += '<p class="ssp-intro">These support activities are already in Splose, and Splose cannot move or remove one for us. Change each one in Splose yourself, then press Done in Splose. Nothing here is sent.</p>';
      if (act === 'held') html += '<p class="ssp-intro">Reports and non-face-to-face work are kept here and not sent: sending them is switched off until the practice owner has settled the client messages and cancellation charges Splose would apply. Nothing is lost.</p>';
      if (act === 'create') html += renderCreateSummary(list);
      html += '<ul class="ssp-list">';
      list.forEach(function (c) {
        // An activity shows its own times (a non-face-to-face block's timed minutes).
        var cs = isActivity(c) && c.payload.start ? c.payload.start : c.start;
        var ce = isActivity(c) && c.payload.end ? c.payload.end : c.end;
        var when = fmtPerth(cs) + (ce ? ' – ' + fmtTimeOnly(ce) : '') + (isActivity(c) ? (c.payload.group === 'nf2f' ? ' · non-face-to-face' : ' · report') : '');
        // A by-hand item says where the activity is in Splose now, so it can be found
        // there, and what to do with it (G4-4) — not a zero-length "8:00 am – 8:00 am".
        if (c.byHand && c.inSplose && c.inSplose.start) {
          var held = fmtPerth(c.inSplose.start) + (c.inSplose.end ? ' – ' + fmtTimeOnly(c.inSplose.end) : '');
          when = 'In Splose: ' + held + ' · support activity' + (c.action === 'cancel' ? ' → delete it' : ' → move it to ' + fmtPerth(cs) + (ce ? ' – ' + fmtTimeOnly(ce) : ''));
        } else if (isActivity(c) && c.action === 'cancel' && c.inSplose) {
          // A copy to cancel shows the time Splose has it at, not a zero-length one.
          when = fmtPerth(c.inSplose.start) + (c.inSplose.end ? ' – ' + fmtTimeOnly(c.inSplose.end) : '');
        } else if (c.byHand && c.action === 'cancel') {
          when = fmtPerth(cs) + ' · support activity → delete it';
        }
        var who = c.clientName ? esc(c.clientName) : (c.payload.patientId ? 'Client #' + esc(c.payload.patientId) : '');
        var create = c.action === 'create' && !c.held;
        if (c.held) when += ' · ' + (c.action === 'cancel' ? 'to cancel' : c.action === 'update' ? 'to move' : 'new');
        html += '<li class="ssp-row ' + (c.byHand ? 'byhand' : c.status === 'failed' ? 'failed' : '') + '" data-id="' + esc(c.id) + '">' +
          (c.byHand || c.held ? '<span class="ssp-check"></span>'
            : '<label class="ssp-check"><input type="checkbox"' + (isPicked(c) ? ' checked' : '') + ' data-pick="' + esc(c.id) + '" aria-label="Select ' + esc(c.title || 'appointment') + '"></label>') +
          '<div class="ssp-main"><div class="ssp-title">' + esc(c.title || 'Appointment') + (who ? ' <span class="who">' + who + '</span>' : '') + '</div>' +
          '<div class="ssp-when">' + esc(when) + '</div>' +
          (c.status === 'failed' ? '<div class="ssp-err">' + esc(c.error || 'Failed last time') + '</div>' : '') +
          (create && !isActivity(c) ? renderMatch(c) : '') +
          renderRowControls(c) +
          (c.byHand ? '<div class="ssp-actions"><button type="button" class="btn small" data-byhand="' + esc(c.id) + '">Done in Splose</button></div>' : '') +
          (create ? '<div class="ssp-actions">' +
            '<button type="button" class="btn small" data-send="' + esc(c.id) + '"' + (S.writeEnabled ? '' : ' disabled title="' + esc(WRITE_OFF_REASON) + '"') + '>Send to Splose</button>' +
            '<button type="button" class="btn small" data-ignore="' + esc(c.id) + '">Ignore permanently</button>' +
          '</div>' : '') +
          '</div>' +
          (create ? '<span></span>' : '<button type="button" class="ssp-discard" data-discard="' + esc(c.id) + '" title="Drop this change from the queue (the calendar keeps it)">Discard</button>') +
          '</li>';
      });
      html += '</ul>';
    });
    html += renderIgnored();
    body.innerHTML = html;

    // Keep ticks and chosen services across re-renders (the match check re-renders).
    body.querySelectorAll('input[data-pick]').forEach(function (i) {
      i.addEventListener('change', function () { S.picked[i.getAttribute('data-pick')] = i.checked; });
    });
    body.querySelectorAll('select[data-service]').forEach(function (sel) {
      var id = sel.getAttribute('data-service');
      if (S.svcChoice[id]) sel.value = S.svcChoice[id];
      sel.addEventListener('change', function () { S.svcChoice[id] = sel.value; });
    });
    body.querySelectorAll('[data-discard]').forEach(function (b) {
      b.addEventListener('click', function () { discardChange(b.getAttribute('data-discard')); });
    });
    body.querySelectorAll('[data-byhand]').forEach(function (b) {
      b.addEventListener('click', function () { doneByHand(b.getAttribute('data-byhand'), b); });
    });
    body.querySelectorAll('[data-link]').forEach(function (b) {
      b.addEventListener('click', function () { linkOne(b.getAttribute('data-link'), b.getAttribute('data-appt'), b); });
    });
    body.querySelectorAll('[data-ignore]').forEach(function (b) {
      b.addEventListener('click', function () { ignoreIds([b.getAttribute('data-ignore')]); });
    });
    body.querySelectorAll('[data-send]').forEach(function (b) {
      b.addEventListener('click', function () { publishSelected({ ids: [b.getAttribute('data-send')] }); });
    });
    var bl = body.querySelector('[data-bulk=link]');
    if (bl) bl.addEventListener('click', function () { linkAllExact(); });
    var bi = body.querySelector('[data-bulk=ignore]');
    if (bi) bi.addEventListener('click', function () { ignoreIds(pickedIds(body, 'create')); });
    var br = body.querySelector('[data-bulk=retry]');
    if (br) br.addEventListener('click', function () { loadMatches(); });
    wireIgnored(body);
    // Case chooser for creates that have none yet
    rows.filter(function (c) { return c.action === 'create' && !c.held && !c.payload.caseId && c.payload.patientId; }).forEach(function (c) {
      casesFor(c.payload.patientId).then(function (list) {
        var sel = body.querySelector('select[data-case="' + c.id + '"]');
        if (!sel) return;
        var live = list.filter(function (k) { return !k.archived; });
        if (live.length <= 1) { sel.closest('.ssp-field').hidden = true; return; }
        sel.innerHTML = '<option value="">Choose a case…</option>' + live.map(function (k) {
          // Splose's case number (e.g. 0108) is what people see in Splose; the id is internal.
          var label = k.caseNumber ? 'Case ' + k.caseNumber : (k.name || k.title || 'Case (no number)');
          var bits = [];
          if (k.isOpen === false) bits.push('closed');
          if (k.trackType) bits.push(k.trackType);
          if (k.expiryDate) bits.push('expires ' + String(k.expiryDate).slice(0, 10));
          return '<option value="' + esc(k.id) + '">' + esc(label + (bits.length ? ' · ' + bits.join(' · ') : '')) + '</option>';
        }).join('');
        sel.closest('.ssp-field').hidden = false;
      });
    });

    foot.innerHTML =
      '<label class="sys-selectall sys-everything"><input type="checkbox" data-act="pick-all"> Select all</label>' +
      '<button type="button" class="btn" data-act="close">Not now</button>' +
      '<span class="spacer"></span>' +
      (S.writeEnabled ? '' : '<span class="ssp-hint ssp-off">' + esc(WRITE_OFF_REASON) + '</span>') +
      '<button type="button" class="btn primary" data-act="publish"' + (S.writeEnabled ? '' : ' disabled title="' + esc(WRITE_OFF_REASON) + '"') + '>Send selected to Splose</button>';
    foot.querySelector('[data-act=close]').addEventListener('click', closePanel);
    foot.querySelector('[data-act=publish]').addEventListener('click', function () { publishSelected(); });
    // Select all for the queue (19 Nov 2026), kept in step with the row ticks.
    var all = foot.querySelector('[data-act=pick-all]');
    var boxes = function () { return Array.prototype.slice.call(body.querySelectorAll('input[data-pick]:not(:disabled)')); };
    var sync = function () { var b = boxes(), n = b.filter(function (i) { return i.checked; }).length; all.checked = !!b.length && n === b.length; all.indeterminate = n > 0 && n < b.length; all.disabled = !b.length; };
    all.addEventListener('change', function () {
      boxes().forEach(function (i) { i.checked = all.checked; S.picked[i.getAttribute('data-pick')] = all.checked; });
    });
    body.querySelectorAll('input[data-pick]').forEach(function (i) { i.addEventListener('change', sync); });
    sync();
  }

  function renderCreateSummary(list) {
    var st = S.match ? S.match.state : 'idle';
    var counts = '';
    if (st === 'ready') {
      var exact = 0, likely = 0, none = 0;
      list.forEach(function (c) {
        var m = matchesFor(c.id) || [];
        if (!m.length) none++; else if (m[0].confidence === 'exact') exact++; else likely++;
      });
      counts = '<div class="ssp-counts">' + exact + ' already in Splose · ' + likely + ' possible match' + (likely === 1 ? '' : 'es') + ' · ' + none + ' not found</div>';
    } else if (st === 'error') {
      counts = '<div class="ssp-counts err">Could not check Splose: ' + esc(S.match.error) + ' <button type="button" class="btn small" data-bulk="retry">Try again</button></div>';
    } else {
      counts = '<div class="ssp-counts checking" role="status">Checking Splose for appointments that already exist…</div>';
    }
    var n = st === 'ready' ? exactSingles().length : 0;
    return counts + '<div class="ssp-bulk">' +
      '<button type="button" class="btn small" data-bulk="link"' + (n ? '' : ' disabled') + '>Link all exact matches (' + n + ')</button>' +
      '<button type="button" class="btn small" data-bulk="ignore">Ignore selected</button>' +
      '</div>';
  }

  function renderRowControls(c) {
    if (c.held) return '';   // not sendable yet, so nothing to choose
    if (c.action === 'create') {
      var svc = S.services || [];
      var chosen = defaultServiceId(c);
      var html = '<div class="ssp-field"><label>Service <select data-service="' + esc(c.id) + '">' +
        '<option value="">Choose a service…</option>' +
        svc.map(function (s) { return '<option value="' + esc(s.id) + '"' + (String(s.id) === String(chosen) ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') +
        '</select></label>' + (isActivity(c) && !chosen && c.payload.earlyIntervention === null
          ? '<span class="ssp-hint">No date of birth on file, so choose the standard or the early intervention service.</span>' : '') + '</div>';
      if (!c.payload.caseId) html += '<div class="ssp-field" hidden><label>Case <select data-case="' + esc(c.id) + '"></select></label></div>';
      return html;
    }
    if (c.byHand) return '';   // an old support activity: Splose's API cannot move or remove it, the row's error says what to do
    if (c.action === 'cancel') {
      var rs = S.reasons || [];
      var def = c.payload.reasonId || (rs.find(function (r) { return /^other$/i.test(r.reason); }) || {}).id;
      return '<div class="ssp-field"><label>Reason <select data-reason="' + esc(c.id) + '">' +
        rs.map(function (r) { return '<option value="' + esc(r.id) + '"' + (String(r.id) === String(def) ? ' selected' : '') + '>' + esc(r.reason) + '</option>'; }).join('') +
        '</select></label><span class="ssp-hint">The reason drives short-notice charging in Splose.</span></div>';
    }
    return '';
  }

  // An old support activity changed in Splose by hand (its API cannot move or
  // remove one): record it, no Splose call.
  function doneByHand(id, btn) {
    if (btn) btn.disabled = true;
    return fetchJson('/api/splose-sync/pending/' + encodeURIComponent(id) + '/done-by-hand', { method: 'POST' }).then(function (r) {
      if (!r.ok) { if (btn) btn.disabled = false; toast(r.json.error || 'Could not record that', true); return; }
      toast('Recorded — changed in Splose by hand');
      return refreshPending();
    });
  }

  function discardChange(id) {
    var c = S.pending.find(function (x) { return x.id === id; });
    confirmDialog(c && c.maybeInSplose && c.action === 'cancel'
      ? 'This booking was sent to Splose once and the answer was lost, so Splose may still hold it. If you discard the cancellation, look in Splose and cancel it there if it should not stand.'
      : c && c.maybeInSplose
      ? 'This was sent to Splose once and the answer was lost, so the appointment may already be there. Sending it again checks first and does not book it twice. If you discard it, look in Splose and remove it there if it should not stand.'
      : 'Drop this change from the Splose queue? The calendar keeps what you did; Splose simply will not hear about it.', { title: 'Discard change', ok: 'Discard', danger: true })
      .then(function (yes) {
        if (!yes) return;
        return fetchJson('/api/splose-sync/pending/' + encodeURIComponent(id), { method: 'DELETE' }).then(function (r) {
          if (!r.ok) { toast(r.json.error || 'Could not discard', true); return; }
          return refreshPending();
        });
      });
  }

  function collectOverrides(body, ids) {
    var overrides = {};
    ids.forEach(function (id) {
      var o = {};
      var s = body.querySelector('select[data-service="' + id + '"]'); if (s && s.value) o.serviceId = s.value;
      var k = body.querySelector('select[data-case="' + id + '"]');    if (k && k.value) o.caseId = k.value;
      var r = body.querySelector('select[data-reason="' + id + '"]');  if (r && r.value) o.reasonId = r.value;
      overrides[id] = o;
    });
    return overrides;
  }

  function publishSelected(opts) {
    opts = opts || {};
    var p = ensurePanel();
    var body = p.querySelector('.ssp-body');
    if (!S.writeEnabled) { toast(WRITE_OFF_REASON, true); return Promise.resolve(); }
    var ids = [];
    body.querySelectorAll('input[data-pick]:checked').forEach(function (i) { ids.push(i.getAttribute('data-pick')); });
    if (opts.all) ids = S.pending.map(function (c) { return c.id; });
    if (opts.ids) ids = opts.ids.slice();
    // A by-hand support-activity item is never sent (Splose's API cannot do it), nor a held copy.
    ids = ids.filter(function (id) { var c = S.pending.find(function (x) { return x.id === id; }); return !(c && (c.byHand || c.held)); });
    if (!ids.length) { toast('Nothing ticked'); return Promise.resolve(); }
    var overrides = collectOverrides(body, ids);
    // A new appointment cannot go without a service.
    var missing = ids.filter(function (id) {
      var c = S.pendingByEvent[(S.pending.find(function (x) { return x.id === id; }) || {}).eventId];
      return c && c.action === 'create' && !(overrides[id] && overrides[id].serviceId) && !defaultServiceId(c);
    });
    if (missing.length) { toast('Choose a service for every new appointment first', true); return Promise.resolve(); }
    // Fill defaults for creates we could infer.
    ids.forEach(function (id) {
      var c = S.pending.find(function (x) { return x.id === id; });
      if (c && c.action === 'create' && !overrides[id].serviceId) overrides[id].serviceId = defaultServiceId(c);
    });
    var cancels = ids.filter(function (id) { var c = S.pending.find(function (x) { return x.id === id; }); return c && c.action === 'cancel'; });
    var go = cancels.length
      ? confirmDialog(cancels.length + ' cancellation' + (cancels.length === 1 ? '' : 's') + ' will be sent to Splose. Cancelling there may trigger a short-notice charge and a client message. Continue?', { title: 'Confirm cancellations', ok: 'Send', danger: true })
      : Promise.resolve(true);
    // Sending a booking Splose already holds makes a duplicate: say so first.
    var dupes = ids.filter(function (id) { var m = matchesFor(id); return m && m.length; });
    if (dupes.length) {
      go = go.then(function (yes) {
        if (!yes) return false;
        return confirmDialog(dupes.length + ' of these look' + (dupes.length === 1 ? 's' : '') + ' already in Splose. Sending creates a second appointment there — use Link instead unless you are sure. Send anyway?', { title: 'Possible duplicates', ok: 'Send anyway', danger: true });
      });
    }
    return go.then(function (yes) {
      if (!yes) return;
      return fetchJson('/api/splose-sync/publish', { method: 'POST', body: { queueIds: ids, overrides: overrides } }).then(function (r) {
        if (!r.ok) { toast(r.json.error || 'Could not start the sync', true); return; }
        S.publishing = { total: ids.length, done: 0, failed: 0, current: null };
        renderButton(); if (S.panelOpen) renderPanel();
        return watchPublish();
      });
    });
  }

  function watchPublish() {
    if (S.watching) return Promise.resolve();
    S.watching = true;
    return new Promise(function (resolve) {
      var tick = function () {
        refreshStatus().then(function (st) {
          if (st && st.running) { if (S.panelOpen) renderPanel(); renderButton(); setTimeout(tick, 1200); return; }
          S.publishing = null;
          refreshPending().then(function () {
            renderButton();
            if (S.panelOpen) renderPanel();
            if (S.lastRun) {
              var ok = S.lastRun.total - S.lastRun.failed;
              toast(ok + ' change' + (ok === 1 ? '' : 's') + ' written to Splose' + (S.lastRun.failed ? ' · ' + S.lastRun.failed + ' failed' : ''), S.lastRun.failed > 0);
            }
            if (typeof global.loadOutlookEventsToCalendar === 'function') { try { global.loadOutlookEventsToCalendar(); } catch (e) {} }
            S.watching = false;
            resolve();
          });
        });
      };
      setTimeout(tick, 800);
    });
  }

  // A queued row the server will not write on its own: it failed once, or it
  // is a new booking that still needs a service chosen in the review list.
  function needsReview(row) {
    if (!row) return false;
    if (row.status === 'failed') return true;
    if (row.action === 'create') {
      var p = row.payload || {};
      return !(p.patientId && p.serviceId);
    }
    return false;
  }

  // ── Instant count ─────────────────────────────────────────────────────────
  // Every booking, cancellation or Splose-side answer ends by reloading the
  // calendar. Refresh the queue right after, so the Sync Splose count and the
  // tile markers change with the calendar instead of on the next 60 s poll.
  // The shell's loader fires 'opal:events-loaded' after every load, ok or
  // not (P-08: this used to wrap window.loadOutlookEventsToCalendar).
  function installReloadHook() {
    if (global.__sploseSyncReloadHook) return;
    global.__sploseSyncReloadHook = true;
    global.addEventListener('opal:events-loaded', function () { refreshPending(); });
  }

  // ── Making a move real ────────────────────────────────────────────────────

  /* The calendar's own commitMove saves every drag, resize and time edit
     (21 Nov 2026 — it used to be this wrapper, so a move was only real while
     draft sync was on). Splose's part is what follows a saved move: the
     pending count, and the tail on the "Moved" line (SploseSync.moveTail). */
  function installMovePersist() {
    if (global.__sploseSyncMovePersist) return;
    global.__sploseSyncMovePersist = true;
    global.addEventListener('opal:session-moved', function () { refreshPending(); });
  }

  // ── Changes made inside Splose ────────────────────────────────────────────

  var KIND_TEXT = {
    cancelled: 'was cancelled in Splose',
    moved: 'was moved in Splose',
    deleted: 'was deleted in Splose',
    created: 'was booked directly in Splose',
    unlinked: 'is in the portal but was never written to Splose',
  };

  var ALERT_ACK_TIMEOUT_MS = 45000;
  function pollAlerts() {
    if (!canUse() || doc.hidden) return Promise.resolve();
    return fetchJson('/api/splose-sync/alerts').then(function (r) {
      if (!r.ok) return;
      var seen = {};
      S.alertQueue.forEach(function (a) { seen[a.id] = true; });
      if (S.alertCurrentId) seen[S.alertCurrentId] = true; // the one on screen is still open on the server until answered
      (r.json.alerts || []).forEach(function (a) { if (!seen[a.id]) S.alertQueue.push(a); });
      showNextAlert();
    }).catch(function () {});
  }

  function ensureAlertBox() {
    var b = doc.getElementById('splose-alert-box');
    if (b) return b;
    b = doc.createElement('div');
    b.id = 'splose-alert-box';
    b.className = 'splose-alert';
    b.setAttribute('role', 'alertdialog');
    b.setAttribute('aria-labelledby', 'splose-alert-title');
    b.hidden = true;
    doc.body.appendChild(b);
    return b;
  }

  function showNextAlert() {
    if (S.alertShowing || !S.alertQueue.length) return;
    var a = S.alertQueue.shift();
    S.alertShowing = true;
    S.alertCurrentId = a.id;
    var b = ensureAlertBox();
    var d = a.details || {};
    var when = a.kind === 'moved'
      ? 'From ' + fmtPerth(d.from && d.from.start) + ' to <b>' + esc(fmtPerth(d.to && d.to.start)) + '</b>'
      : fmtPerth(d.start || (d.from && d.from.start));
    var unlinked = a.kind === 'unlinked';
    var twice = a.kind === 'created' && !!d.duplicateOf;       // booked twice: only the extra one can go
    var gone = a.kind === 'created' && !twice && !!d.cancelledHere;   // sent from here, then cancelled here
    b.innerHTML =
      '<div class="sa-backdrop"></div><div class="sa-card">' +
      '<div class="sa-eyebrow">' + (unlinked || twice || gone ? 'Out of step with Splose' : 'Change made in Splose') + '</div>' +
      '<h2 id="splose-alert-title">' + esc(a.title || 'A client appointment') + ' ' + esc(twice ? 'is in Splose twice' : gone ? 'is still in Splose' : KIND_TEXT[a.kind] || 'changed in Splose') + '</h2>' +
      '<div class="sa-when">' + when + (d.reason ? ' · reason: ' + esc(d.reason) : '') + '</div>' +
      (unlinked
        ? '<p class="sa-rule">This booking exists only in the portal: nothing is queued for it and Splose has no appointment. Should it be written to Splose?</p>'
        : twice ? '<p class="sa-rule">' + (d.likely ? 'Splose holds two appointments for this client at this time.' : 'Two sends of this booking reached Splose.') + ' The portal is linked to appointment ' + esc(d.duplicateOf) + '; appointment ' + esc(a.sploseAppointmentId) + ' is the extra one. Please cancel the extra one in Splose.</p>'
        : gone ? '<p class="sa-rule">A booking for this client at this time was cancelled in the portal after being sent to Splose. Appointment ' + esc(a.sploseAppointmentId) + ' looks like that one. Please check it in Splose, and cancel it there if it is.</p>'
        : '<p class="sa-rule">Bookings are made and changed in the portal, not in Splose. The portal only found this out by checking. Was this change meant to happen?</p>') +
      '<div class="sa-actions">' +
        '<button type="button" class="btn" data-verdict="invalid">' + (unlinked ? 'Leave it portal-only' : twice ? 'Got it — I will cancel the extra one' : gone ? 'Got it — I will check it in Splose' : 'No — it was a mistake') + '</button>' +
        (twice || gone ? '' : '<button type="button" class="btn primary" data-verdict="valid">' + (unlinked ? 'Queue it for Splose' : 'Yes — apply it to the calendar') + '</button>') +
      '</div>' +
      '<div class="sa-foot">' + (unlinked
        ? 'Queue: it joins the changes waiting to be written and syncs like any booking (a service may need choosing). Leave: it stays a portal-only block and is not asked about again.'
        : twice ? 'The extra one is not brought into the calendar, so it is not billed here. If it really is a second session, book it in the portal.'
        : gone ? 'It is not brought back into the calendar, so it is not billed here.'
        : 'Yes: the portal and Outlook are updated to match Splose. No: the portal keeps its own copy, the owner is told, and the correction is made in Splose.') + '</div>' +
      '</div>';
    b.hidden = false;
    var buttons = b.querySelectorAll('[data-verdict]');
    function finish() {
      b.hidden = true;
      S.alertShowing = false;
      S.alertCurrentId = null;
      showNextAlert();
    }
    buttons.forEach(function (btn) {
      var label = btn.textContent;
      btn.addEventListener('click', function () {
        // One answer at a time: both buttons wait, and the pressed one says so.
        // Applying can take a while because it also updates Outlook.
        buttons.forEach(function (x) { x.disabled = true; });
        btn.textContent = 'Working on it…';
        // Never wait for ever: a request the network lost would leave the dialog stuck.
        var ctrl = global.AbortController ? new AbortController() : null;
        var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ALERT_ACK_TIMEOUT_MS) : null;
        fetchJson('/api/splose-sync/alerts/' + encodeURIComponent(a.id) + '/ack', { method: 'POST', signal: ctrl ? ctrl.signal : undefined, body: { verdict: btn.getAttribute('data-verdict') } })
          .then(function (r) {
            if (r.ok) {
              if (r.json.verdict === 'valid') {
                toast('Calendar updated to match Splose');
                if (typeof global.loadOutlookEventsToCalendar === 'function') { try { global.loadOutlookEventsToCalendar(); } catch (e) {} }
              } else toast('Noted. Please correct it in Splose so the systems agree.');
              return finish();
            }
            // Already answered (an earlier attempt got through, or another window): nothing left to ask.
            if (r.status === 404) {
              if (typeof global.loadOutlookEventsToCalendar === 'function') { try { global.loadOutlookEventsToCalendar(); } catch (e) {} }
              return finish();
            }
            throw new Error(r.json.error || 'Could not record your answer');
          })
          .catch(function (err) {
            // Keep the question on screen so it can be answered again.
            toast(err && err.name !== 'AbortError' && err.message && err.message !== 'Failed to fetch' ? err.message : 'That did not go through. Please check your connection and try again.', true);
            buttons.forEach(function (x) { x.disabled = false; });
            btn.textContent = label;
          })
          .then(function () { if (timer) clearTimeout(timer); });
      });
    });
    var first = b.querySelector('[data-verdict=valid]') || b.querySelector('[data-verdict]');
    if (first) first.focus();
  }

  // ── Boot ──────────────────────────────────────────────────────────────────

  function boot() {
    var u = global.APP_USER;
    if (!u) { setTimeout(boot, 400); return; }
    if (u.role === 'read_only' || u.role === 'pre_employee') return;
    fetchJson('/api/splose/sync-status').then(function (r) {
      S.enabled = !!(r.ok && r.json.draftSyncEnabled === true);
      if (!S.enabled) return;
      installMovePersist();
      installReloadHook();
      ensureButton();
      refreshStatus().then(function (st) { if (st && st.running) watchPublish(); });
      refreshPending();
      pollAlerts();
      // Modest polling, paused while hidden: pending every 60 s, alerts every 2 min.
      // The status poll also catches an automatic run the server started on
      // its own, so the tiles and the count update when it finishes.
      S.pollTimer = setInterval(function () {
        if (doc.hidden) return;
        refreshPending();
        refreshStatus().then(function (st) { if (st && st.running) watchPublish(); });
      }, 60000);
      setInterval(function () { pollAlerts(); }, 120000);
      doc.addEventListener('visibilitychange', function () { if (!doc.hidden) { refreshPending(); pollAlerts(); } });
      // Re-decorate whenever the grid is repainted.
      var grid = doc.getElementById('cal-grid');
      if (grid && global.MutationObserver) {
        var pendingDecor = null;
        new MutationObserver(function () {
          if (pendingDecor) return;
          pendingDecor = setTimeout(function () { pendingDecor = null; decorateTiles(); }, 120);
        }).observe(grid, { childList: true, subtree: true });
      }
    });
  }


  // ── Not in Outlook (migration 100) ─────────────────────────────────────────
  // Portal bookings whose Outlook copy has not been made (or a portal edit not
  // yet sent). The server's push sweep retries them on its own; "Retry now"
  // runs it for me straight away. Tiles get a small marker, patched in place.
  var NIO = { enabled: false, items: [], busy: false, msg: '' };
  function nioCount() { return NIO.enabled ? NIO.items.length : 0; }
  function loadNio() {
    return fetch('/api/sync-settings/outlook/pending', { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j) return;
        var before = JSON.stringify(NIO.items.map(function (x) { return x.id; })) + NIO.enabled;
        NIO.enabled = !!j.enabled; NIO.items = j.items || [];
        if (before !== JSON.stringify(NIO.items.map(function (x) { return x.id; })) + NIO.enabled) {
          renderButton(); paintTabs(); decorateNio();
          if (S.panelOpen && S.tab === 'review') renderNio(doc.querySelector('#splose-sync-panel .ssp-body'));
        }
      }).catch(function () {});
  }
  function nioWhen(x) {
    try { return new Date(x.start).toLocaleString('en-AU', { timeZone: 'Australia/Perth', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return ''; }
  }
  function renderNio(body) {
    if (!body) return;
    var host = body.querySelector('#ssp-nio');
    if (!nioCount()) { if (host) host.remove(); return; }
    if (!host) { host = doc.createElement('section'); host.id = 'ssp-nio'; host.className = 'ssp-nio'; body.insertBefore(host, body.firstChild); }
    var n = NIO.items.length;
    var html = '<div class="ssp-nio-head"><strong>' + n + ' portal booking' + (n === 1 ? '' : 's') + ' not in Outlook yet</strong>' +
      '<button type="button" class="btn" data-nio="retry"' + (NIO.busy ? ' disabled' : '') + '>' + (NIO.busy ? 'Retrying…' : 'Retry now') + '</button></div>' +
      (NIO.msg ? '<div class="ssp-nio-msg">' + esc(NIO.msg) + '</div>' : '') +
      '<ul class="ssp-nio-list">' + NIO.items.map(function (x) {
        return '<li><span class="t">' + esc(x.title || 'Untitled') + '</span> <span class="w">' + esc(nioWhen(x)) + '</span>' +
          (x.kind === 'update' ? ' <span class="k">change not sent</span>' : '') +
          (x.attempts ? ' <span class="k">' + x.attempts + ' tr' + (x.attempts === 1 ? 'y' : 'ies') + '</span>' : '') + '</li>';
      }).join('') + '</ul>';
    if (host.innerHTML !== html) host.innerHTML = html;
    var b = host.querySelector('[data-nio=retry]');
    if (b) b.onclick = retryNio;
  }
  function retryNio(e) {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    if (NIO.busy) return;
    NIO.busy = true; NIO.msg = '';
    renderNio(doc.querySelector('#splose-sync-panel .ssp-body'));
    fetch('/api/sync-settings/outlook/retry', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j) { NIO.msg = 'Could not retry right now.'; return; }
        var r = j.result || {};
        var done = (r.created || 0) + (r.linked || 0) + (r.updated || 0);
        NIO.items = j.items || [];
        NIO.msg = j.skipped === 'locked' || j.skipped === 'running' ? 'A retry is already running — check again in a minute.'
          : j.skipped === 'token' || j.skipped === 'auth' ? 'Outlook is not connected — reconnect it in Settings.'
          : j.skipped === 'throttled' ? 'Outlook asked us to slow down — it will retry shortly.'
          : done ? done + ' sent to Outlook.' + (NIO.items.length ? ' ' + NIO.items.length + ' still waiting.' : '')
          : NIO.items.length ? 'Still not in Outlook — it will keep retrying.' : '';
      })
      .catch(function () { NIO.msg = 'Could not retry right now.'; })
      .then(function () {
        NIO.busy = false;
        renderButton(); paintTabs(); decorateNio();
        renderNio(doc.querySelector('#splose-sync-panel .ssp-body'));
      });
  }
  var nioDecorating = false;
  function decorateNio() {
    if (nioDecorating) return;
    nioDecorating = true;
    try {
      // No "Not in Outlook" stamp on calendar tiles (owner, 4 Dec 2026): it
      // covered the tile. Those events stay listed in Sync › To check, and
      // their push still retries by itself. Any old stamp is cleared.
      doc.querySelectorAll('.nio-tile-mark').forEach(function (m) { m.remove(); });
    } finally { nioDecorating = false; }
  }
  function watchNio() {
    var grid = doc.getElementById('cal-grid') || doc.querySelector('#view-calendar');
    if (grid && !grid.__nioWatched && typeof MutationObserver === 'function') {
      grid.__nioWatched = true;
      var t = null;
      new MutationObserver(function () {
        if (nioDecorating || !nioCount()) return;
        clearTimeout(t); t = setTimeout(decorateNio, 150);
      }).observe(grid, { childList: true, subtree: true });
    }
  }
  function bootNio() {
    loadNio().then(function () { watchNio(); decorateNio(); });
    setInterval(function () { if (!doc.hidden) loadNio(); }, 60000);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', bootNio); else setTimeout(bootNio, 0);

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();

  global.SploseSync = {
    open: openPanel, close: closePanel, refresh: refreshPending, publishAll: function () { return openPanel('splose'); },
    rerender: function () { if (S.panelOpen) renderPanel(); },
    /** Repaint the Sync button's count and the tab badges (block review calls this). */
    paint: function () { renderButton(); paintTabs(); },
    isReviewOpen: function () { return S.panelOpen && S.tab === 'review'; },
    /** The words a saved move ends with while draft sync is on. */
    moveTail: function () { return S.enabled ? (S.autoSync ? 'Splose will follow shortly.' : 'Sync Splose when the week is right.') : ''; },
    _state: S,
  };
})(window);
