/* ═══════════════════════════════════════════════════════════════════════════
   ONBOARDING JOURNEY — the Owner's surface for the three-stage workflow

     1. Letter of Offer  →  2. Onboarding Documentation  →  3. Induction & Access

   One IIFE, one global (window.OnboardingJourney), no build step. Renders
   string-built HTML into the #ob-root that onboarding.js owns: onboarding.js
   still decides WHO sees the management surface (by asking the server) and
   still draws the employee's own onboarding and the Packages editor; this
   file draws everything the Owner uses day to day — the board, Start
   Onboarding, and one record's command centre.

   THE ONE RULE OF THIS SCREEN
   ───────────────────────────
   The server projects the journey (onboarding-journey.js on the backend) and
   this file only draws it. Stage, "what happens next", the four groups and
   "overdue" are never recomputed here, so the board and the record can never
   disagree with each other or with a notification.

   Status is never carried by colour alone — every chip has a label, every
   step has a written state.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function (global) {
  var doc = global.document;
  if (!doc) return;

  // ── Utilities ─────────────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function jsq(s) { return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

  async function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', credentials: 'include', headers: {} };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    try {
      var r = await fetch(path, init);
      var data = await r.json().catch(function () { return {}; });
      if (!r.ok) {
        return { ok: false, status: r.status, code: data.code || null,
          error: data.message || data.error || ('Request failed (' + r.status + ')'), details: data };
      }
      data.ok = data.ok !== false;
      return data;
    } catch (_) {
      return { ok: false, status: 0, code: null, error: 'Network error — please try again.' };
    }
  }

  function toast(message, isError) {
    if (typeof global.showToast === 'function') global.showToast(message, !!isError);
  }

  function fmtDate(v) {
    if (!v) return '—';
    var d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmtDateTime(v) {
    if (!v) return '—';
    var d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ' '
      + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  }
  function isoDate(v) {
    if (!v) return '';
    var d = new Date(v);
    return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
  }
  function titleCase(s) {
    return String(s || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function money(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    return v.toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
  }
  function daysWord(n) {
    if (n == null) return '';
    if (n === 0) return 'starts today';
    if (n < 0) return 'started ' + Math.abs(n) + ' day' + (n === -1 ? '' : 's') + ' ago';
    return 'starts in ' + n + ' day' + (n === 1 ? '' : 's');
  }
  function spinner(text) {
    return '<div class="oj-spinner" role="status">' + esc(text || 'Loading…') + '</div>';
  }
  function empty(title, body) {
    return '<div class="oj-empty"><strong>' + esc(title) + '</strong>' + (body ? '<p>' + esc(body) + '</p>' : '') + '</div>';
  }

  /** UI convenience only — the server's guard is the real one. */
  function can(perm) {
    if (S.board && S.board.can) {
      var k = perm.replace('onboarding.', '');
      if (typeof S.board.can[k] === 'boolean') return S.board.can[k];
    }
    if (typeof global.currentUserCan === 'function') {
      try { return !!global.currentUserCan(perm); } catch (_) { /* not ready */ }
    }
    return true;
  }

  // ── State ─────────────────────────────────────────────────────────────────

  var S = {
    view: 'board',
    filter: 'all',
    board: null,
    options: null,
    record: null,       // the last GET /records/:id payload
    recordId: null,
    editingTerms: false,
    busy: false,
    draftId: null,      // the Start form being resumed / autosaved
    draftTimer: null,
    draftDirty: false,
    leaving: {},        // slots just marked not applicable, folding away
  };

  var VIEWS = [
    { key: 'board', label: 'Ongoing Onboarding' },
    { key: 'start', label: 'Start onboarding' },
    { key: 'defaults', label: 'Edit onboarding' },
  ];

  function root() { return doc.getElementById('ob-root'); }

  /** The shared sub-navigation. onboarding.js reuses it for the Packages view. */
  function subnavHtml(active) {
    return '<div class="ob-subnav oj-subnav" role="tablist">'
      + VIEWS.filter(function (v) { return v.key !== 'start' || can('onboarding.assign'); })
        .map(function (v) {
          var on = active === v.key || (active === 'record' && v.key === 'board') || (active === 'defaults' && v.key === 'defaults');
          return '<button type="button" role="tab" aria-selected="' + (on ? 'true' : 'false') + '"'
            + (on ? ' class="active"' : '') + ' onclick="OnboardingJourney.nav(\'' + v.key + '\')">'
            + esc(v.label) + '</button>';
        }).join('')
      + '</div>';
  }

  /** Navigate. Goes through Onboarding.nav so navigation.js records the address. */
  function nav(view, id) {
    if (view === 'packages') {
      if (global.Onboarding && typeof global.Onboarding.nav === 'function') global.Onboarding.nav('packages');
      return;
    }
    S.view = view;
    S.draftId = view === 'start' ? (id || null) : null;
    S.recordId = view === 'record' ? (id || S.recordId) : null;
    S.packageId = view === 'defaults' ? (id || null) : null;
    S.phaseView = null;
    S.docTab = null;
    S.editingTerms = false;
    if (global.Onboarding && typeof global.Onboarding.nav === 'function') {
      global.Onboarding.nav(view, view === 'defaults' ? S.packageId : S.recordId);
    } else {
      render(root());
    }
  }

  function openRecord(id) { nav('record', id); }

  // ── Render entry ──────────────────────────────────────────────────────────

  /**
   * Called by onboarding.js's renderManage for every management view except
   * Packages. `view` may be a retired address ('track') — it lands on the board.
   */
  async function render(host, view, id) {
    if (!host) return;
    armDropzones();
    if (view) S.view = (view === 'track' || view === 'dashboard') ? 'board' : view;
    if (S.view === 'record' && id) S.recordId = id;
    if (S.view === 'start' && id) S.draftId = id;
    if (S.view === 'defaults') S.packageId = id || S.packageId || null;
    if (S.view === 'record' && !S.recordId) S.view = 'board';
    if (S.view === 'start' && !can('onboarding.assign')) S.view = 'board';

    host.innerHTML = '<div class="ob-root oj-root">'
      + '<div class="ob-hero"><div><h1>Onboarding</h1>'
      + '</div>'
      + '<div class="ob-hero-actions" id="oj-hero-actions"></div></div>'
      + subnavHtml(S.view)
      + '<div id="oj-view">' + spinner() + '</div></div>';

    var pane = doc.getElementById('oj-view');
    var actions = doc.getElementById('oj-hero-actions');
    if (S.view === 'start') return viewStart(pane, actions);
    if (S.view === 'record') return viewRecord(pane, actions);
    if (S.view === 'defaults') return viewDefaults(pane, actions);
    return viewBoard(pane, actions);
  }

  function rerender() { return render(root()); }

  // ═══════════════════════════════════════════════════════════════════════════
  //  THE BOARD
  // ═══════════════════════════════════════════════════════════════════════════

  var FILTERS = [['all', 'In progress'], ['complete', 'Completed'], ['archived', 'Archived']];

  function matchesFilter(r, f) {
    switch (f) {
      case 'needs_you': return !r.closed && !r.complete && r.next.actor === 'admin';
      case 'employee': return !r.closed && !r.complete && r.next.actor === 'employee';
      case 'overdue': return !r.closed && !r.complete && r.counts.overdue > 0;
      case 'offer': case 'documentation': case 'induction': return r.stage.key === f;
      case 'complete': return r.complete && !r.closed;
      case 'archived': return r.closed;
      default: return !r.complete && !r.closed;
    }
  }

  async function viewBoard(pane, actions) {
    if (actions && can('onboarding.assign')) {
      actions.innerHTML = '<button type="button" class="oj-btn oj-btn-primary" onclick="OnboardingJourney.nav(\'start\')">+ Start onboarding</button>';
    }
    var both = await Promise.all([api('/api/onboarding/journey/board'), can('onboarding.assign') ? api('/api/onboarding/journey/drafts') : { ok: true, drafts: [] }]);
    var res = both[0];
    if (!res.ok) { pane.innerHTML = '<div class="ob-note is-danger" role="alert">' + esc(res.error) + '</div>'; return; }
    S.board = res;
    S.drafts = both[1].ok ? both[1].drafts : [];
    drawBoard(pane);
  }

  function drawBoard(pane) {
    var b = S.board;
    var s = b.summary;
    var tile = function (n, label, filter, cls) {
      return '<button type="button" class="oj-tile' + (cls ? ' ' + cls : '') + (S.filter === filter ? ' active' : '') + '"'
        + ' onclick="OnboardingJourney.filter(\'' + filter + '\')">'
        + '<span class="oj-tile-n">' + n + '</span><span class="oj-tile-l">' + esc(label) + '</span></button>';
    };

    var rows = b.records.filter(function (r) { return matchesFilter(r, S.filter); });

    pane.innerHTML = ''
      + draftsSection(S.drafts)
      + '<div class="oj-tiles">'
      + tile(s.live, 'In progress', 'all')
      + tile(s.complete, 'Completed', 'complete')
      + tile(s.archived || 0, 'Archived', 'archived')
      + '</div>'
      + '<div class="oj-filters" role="tablist">'
      + FILTERS.map(function (f) {
        return '<button type="button" role="tab" aria-selected="' + (S.filter === f[0]) + '"'
          + ' class="oj-filter' + (S.filter === f[0] ? ' active' : '') + '" onclick="OnboardingJourney.filter(\'' + f[0] + '\')">' + esc(f[1]) + '</button>';
      }).join('')
      + '</div>'
      + (rows.length ? '<div class="oj-list">' + rows.map(boardRow).join('') + '</div>'
        : empty(S.filter === 'all' && !b.records.length ? 'Nobody is being onboarded yet' : 'Nothing here',
          S.filter === 'all' && !b.records.length ? 'Press Start onboarding to create the first record — the letter of offer is drafted from the same details.' : ''));
  }

  function stageTrack(r) {
    return '<ol class="oj-track" aria-label="Stages">' + r.stages.map(function (st) {
      return '<li class="oj-track-step is-' + esc(st.state) + '" title="' + esc(st.label + ': ' + st.summary) + '">'
        + '<span class="oj-track-n">' + st.number + '</span><span class="oj-track-l">' + esc(st.label) + '</span>'
        + '<span class="oj-track-s">' + esc(titleCase(st.state)) + '</span></li>';
    }).join('') + '</ol>';
  }

  /**
   * The six cells: three phases across the top, then Internal setup, Payroll and
   * Attention beneath. Each cell stacks its label over its chip so the eye reads
   * column by column. `compact` (the board) drops the detail subline — the row's
   * "next" line already says it.
   */
  function summaryLines(sm, compact, manual) {
    var cls = function (st) { return st === 'complete' || st === 'approved' ? 'is-done' : st === 'blocked' || st === 'conflict' ? 'is-danger' : st === 'ready_for_review' || st === 'review' ? 'is-you' : st === 'pending' || st === 'gathering' || st === 'unknown' ? 'is-quiet' : 'is-employee'; };
    var cell = function (k, v, st, extra) {
      return '<div class="oj-sum-cell"><span class="oj-sum-k">' + esc(k) + '</span><span class="oj-chip ' + cls(st) + '">' + esc(v) + '</span>'
        + (extra && !compact ? '<span class="oj-sum-detail">' + esc(extra) + '</span>' : '') + '</div>';
    };
    var docDetail = sm.documentation.detail && sm.documentation.detail !== sm.documentation.label ? sm.documentation.detail : '';
    return '<div class="oj-summary">'
      + (manual ? '' : cell('Phase 1 · Offer', sm.offer.label, sm.offer.state))
      + cell('Phase ' + (manual ? 1 : 2) + ' · Documentation', sm.documentation.label, sm.documentation.state, docDetail)
      + cell('Phase ' + (manual ? 2 : 3) + ' · Induction', sm.induction.label, sm.induction.state)
      + cell('Internal setup', sm.setup.label, sm.setup.total && sm.setup.ready === sm.setup.total ? 'complete' : 'active')
      + cell('Payroll', sm.payroll.label, sm.payroll.state)
      + cell('Needs your attention', sm.attention ? sm.attention + ' item' + (sm.attention === 1 ? '' : 's') : 'Nothing', sm.attention ? 'review' : 'complete')
      + (sm.employee ? cell('Employee', sm.employee, 'complete') : '')
      + '</div>';
  }

  function nextLine(next) {
    var cls = next.actor === 'admin' ? 'is-you' : next.actor === 'employee' ? 'is-employee' : 'is-quiet';
    var who = next.actor === 'admin' ? 'You' : next.actor === 'employee' ? 'Employee' : next.actor === 'system' ? 'Portal' : 'Done';
    return '<div class="oj-next ' + cls + '"><span class="oj-next-who">' + esc(who) + '</span><span class="oj-next-l">' + esc(next.label) + '</span></div>';
  }

  function boardRow(r) {
    var c = r.counts;
    var bits = [];
    if (c.overdue) bits.push('<span class="oj-chip is-danger">' + c.overdue + ' overdue</span>');
    if (c.adminReview) bits.push('<span class="oj-chip is-you">' + c.adminReview + ' to review</span>');
    if (c.waitingOnEmployee) bits.push('<span class="oj-chip">' + c.waitingOnEmployee + ' with employee</span>');
    if (c.internalOpen) bits.push('<span class="oj-chip">' + c.internalOpen + ' internal</span>');
    if (r.complete) bits.push('<span class="oj-chip is-done">Complete</span>');
    if (r.closed) bits.push('<span class="oj-chip is-quiet">' + esc(titleCase(r.status)) + '</span>');

    return '<article class="oj-row oj-tile-link' + (r.next.actor === 'admin' ? ' needs-you' : '') + '" role="link" tabindex="0" onclick="OnboardingJourney.openRecord(\'' + jsq(r.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();OnboardingJourney.openRecord(\'' + jsq(r.id) + '\');}">'
      + '<div class="oj-row-main">'
      + '  <h3>' + esc(r.applicantName) + (r.entryMode === 'manual' ? ' <span class="oj-chip is-quiet">Manual</span>' : '') + '</h3>'
      + '  <p class="oj-quiet">' + esc(r.jobTitle || 'Position not set') + ' · ' + esc(titleCase(r.employmentType)) + (r.startDate ? ' · commencement ' + esc(fmtDate(r.startDate)) + ' (' + esc(daysWord(r.daysToStart)) + ')' : '') + '</p>'
      + (r.summary ? summaryLines(r.summary, true, r.entryMode === 'manual') : stageTrack(r))
      + '</div>'
      + '<div class="oj-row-side">'
      + nextLine(r.next)
      + '<div class="oj-chips">' + bits.join('') + '</div>'
      + '</div>'
      + (!r.closed && !r.complete && can('onboarding.assign')
        ? '<button type="button" class="oj-row-bin" title="Cancel this onboarding" aria-label="Cancel onboarding for ' + esc(r.applicantName) + '"'
          + ' onclick="event.stopPropagation();OnboardingJourney.cancelRecordDialog(\'' + jsq(r.id) + '\')" onkeydown="event.stopPropagation()">'
          + '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
          + '<path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5 5.5l.8 10.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L15 5.5M8.2 9v5M11.8 9v5"/></svg></button>'
        : '')
      + '</article>';
  }

  /**
   * The bin on a board row. Cancelling keeps the record and its history (the
   * backend never deletes), but stops the invitation and any account that was
   * never staff — so it asks for a reason, the same as the record page does.
   */
  function cancelRecordDialog(id) {
    if (!global.Onboarding || typeof global.Onboarding.openModal !== 'function') return;
    var r = (S.board && S.board.records || []).filter(function (x) { return x.id === id; })[0];
    if (!r) return;
    global.Onboarding.openModal({
      title: 'Cancel this onboarding',
      subtitle: r.applicantName,
      body: '<div class="ob-note is-warn">Cancelling stops this onboarding: any invitation link '
        + 'stops working immediately, and an account that never became staff is deactivated. '
        + 'Nothing is deleted — the record and its history are kept.</div>'
        + '<div id="oj-cx-error" class="ob-note is-danger" role="alert" hidden></div>',
      footer: '<div class="oj-actions oj-actions-tight">'
        + btn('Cancel onboarding', 'OnboardingJourney.confirmCancelRecord(\'' + jsq(id) + '\')', 'oj-btn-primary')
        + btn('Keep it', 'Onboarding.closeModal()')
        + '</div>',
    });
  }

  async function confirmCancelRecord(id) {
    var errEl = doc.getElementById('oj-cx-error');
    var fail = function (m) { if (errEl) { errEl.textContent = m; errEl.hidden = false; } };
    // A confirmation, not a questionnaire: the route still records a reason, and this is it.
    var res = await api('/api/onboarding/assignments/' + encodeURIComponent(id) + '/cancel', { method: 'POST', body: { reason: 'Cancelled by the practice' } });
    if (!res.ok) { fail(res.error); return; }
    global.Onboarding.closeModal();
    toast('Onboarding cancelled');
    rerender();
  }

  function setFilter(f) { S.filter = f; var pane = doc.getElementById('oj-view'); if (pane && S.board) drawBoard(pane); }

  // ═══════════════════════════════════════════════════════════════════════════
  //  EDIT ONBOARDING — the default copy each package starts from
  // ═══════════════════════════════════════════════════════════════════════════

  /** Packages whose master default can be opened from Edit onboarding. Everything else is greyed out for now. */
  var ACTIVE_DEFAULT_PACKAGES = ['PKG_OT_FULL_TIME'];

  async function viewDefaults(pane, actions) {
    if (actions) actions.innerHTML = S.packageId ? '<button type="button" class="oj-btn" onclick="OnboardingJourney.nav(\'defaults\')">← All packages</button>' : '';
    if (!S.packageId) {
      var res = await api('/api/onboarding/journey/defaults');
      if (!res.ok) { pane.innerHTML = '<div class="ob-note is-danger" role="alert">' + esc(res.error) + '</div>'; return; }
      pane.innerHTML = ''
        + '<div class="oj-list">' + res.packages.map(function (p) {
          // Only the OT full-time package is being actively developed; the rest are shown but greyed out.
          if (ACTIVE_DEFAULT_PACKAGES.indexOf(p.code) === -1) {
            return '<article class="oj-row oj-tile-off" aria-disabled="true"><div class="oj-row-main"><h3>' + esc(p.title) + '</h3>'
              + '<p class="oj-quiet">' + esc(titleCase(p.roleCategory || '')) + ' · ' + esc(titleCase(p.employmentType || '')) + ' · coming soon</p></div>'
              + '<div class="oj-row-side"><span class="oj-chip is-quiet">Not yet available</span></div></article>';
          }
          return '<article class="oj-row oj-tile-link" role="link" tabindex="0" onclick="OnboardingJourney.openDefaults(\'' + jsq(p.id) + '\')" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();OnboardingJourney.openDefaults(\'' + jsq(p.id) + '\');}"><div class="oj-row-main"><h3>' + esc(p.title) + '</h3>'
            + '<p class="oj-quiet">' + esc(titleCase(p.roleCategory || '')) + ' · ' + esc(titleCase(p.employmentType || '')) + (p.tweaks ? ' · ' + p.tweaks + ' tweak' + (p.tweaks === 1 ? '' : 's') : '') + (p.published ? '' : ' · not published') + '</p></div>'
            + '<div class="oj-row-side"><span class="oj-tile-arrow" aria-hidden="true">→</span></div></article>';
        }).join('') + '</div>';
      return;
    }
    var d = await api('/api/onboarding/journey/defaults/' + encodeURIComponent(S.packageId));
    if (!d.ok) { pane.innerHTML = '<div class="ob-note is-danger" role="alert">' + esc(d.error) + '</div>'; return; }
    S.defaults = d;
    drawDefaults(pane);
  }
  function openDefaults(id) { S.defaultsSavedAt = null; nav('defaults', id); }

  function drawDefaults(pane) {
    var d = S.defaults; var view = S.defaultsPhase || 1;
    var names = ['Letter of Offer', 'Onboarding Documentation', 'Internal Induction'];
    var stepper = '<ol class="oj-stepper">' + names.map(function (n, i) {
      var num = i + 1;
      return '<li class="oj-stepper-step is-current' + (num === view ? ' is-viewing' : '') + '"><button type="button" onclick="OnboardingJourney.viewDefaultsPhase(' + num + ')"><span class="oj-stepper-n">' + num + '</span>' + esc(n) + '</button></li>';
    }).join('') + '</ol>';
    var body;
    if (view === 1) {
      body = '<section class="oj-panel oj-stage"><header><h2><span class="oj-stage-n">1</span>Letter of Offer</h2></header>'
        + '<div class="oj-actions">' + btn('Preview the letter', 'OnboardingJourney.previewDefaultsLetter()', 'oj-btn-primary') + (can('onboarding.assign') ? btn('Edit the letter', 'OnboardingJourney.openLetterEditor()') : '') + '<a class="oj-btn" href="' + esc(d.letter.downloadUrl) + '">Download (.docx)</a>' + (d.letter.pdfUrl ? '<a class="oj-btn" href="' + esc(d.letter.pdfUrl) + '">Download (PDF)</a>' : '') + '</div>'
        + '<h3 class="oj-sub">Email 1</h3><pre class="oj-pre">' + esc(d.emails.offer.subject) + '\n\n' + esc(d.emails.offer.body) + '</pre></section>';
    } else {
      var phase = view === 2 ? 'documentation' : 'induction';
      var em = view === 2 ? d.emails.documentation : d.emails.induction;
      // The email first, then the documents that go with it — the order the employee meets them.
      body = '<section class="oj-panel"><h3 class="oj-sub">' + (view === 2 ? 'Email 2' : 'Email 3') + '</h3><pre class="oj-pre">' + esc(em.subject) + '\n\n' + esc(em.body) + '</pre></section>'
        + defaultsTable(d, phase);
    }
    pane.innerHTML = '<div class="oj-record-head"><div><h2>' + esc(d.package.title) + ' <span class="oj-chip is-warn">Master default</span></h2><p class="oj-quiet">' + esc(titleCase(d.package.roleCategory || '')) + ' · ' + esc(titleCase(d.package.employmentType || '')) + '</p></div>'
      + '<div class="oj-record-head-actions">' + btn('Done — back to packages', 'OnboardingJourney.nav(\'defaults\')', 'oj-btn-primary') + '</div></div>'
      + '<div class="ob-note is-warn oj-master-note"><strong>You are editing the master default for this package.</strong> Every onboarding you start with this package begins from what is set here — the letter wording, the documents and their files. Records already started keep their own copy. '
      + '<span id="oj-master-saved" class="oj-quiet">' + (S.defaultsSavedAt ? 'Saved ' + esc(fmtDateTime(S.defaultsSavedAt)) + '.' : 'Each change saves as you make it.') + '</span></div>'
      + stepper + '<div class="oj-stages">' + body + '</div>';
  }
  function viewDefaultsPhase(n) { S.defaultsPhase = n; var pane = doc.getElementById('oj-view'); if (pane && S.defaults) drawDefaults(pane); }
  function previewDefaultsLetter() {
    var L = S.defaults && S.defaults.letter; if (!L) return;
    if (global.DocPreview) global.DocPreview.open({ kind: 'docx', url: L.previewUrl + '&r=' + Date.now(), downloadUrl: L.downloadUrl, title: 'Letter of Offer — template', meta: 'Sample employee' });
    else global.open(L.downloadUrl, '_blank');
  }

  function defaultsTable(d, phase) {
    var items = d.phases[phase].items; var edit = d.can && d.can.edit;
    var included = items.filter(function (i) { return i.status === 'included'; }); var removed = items.filter(function (i) { return i.status !== 'included'; });
    var grouped = groupPackItems(included); var groups = grouped.groups;
    var order = sectionOrder(phase).filter(function (k) { return groups[k]; });
    var out = '<section class="oj-panel oj-stage"><header><h2><span class="oj-stage-n">' + (phase === 'induction' ? 3 : 2) + '</span>' + (phase === 'induction' ? 'Internal Induction' : 'Onboarding Documentation Pack') + '</h2></header>'
      + '<div class="oj-pack-head"><div><strong>' + included.length + ' items by default</strong></div>'
      + (edit ? '<div class="oj-actions">' + btn('Restore defaults', 'OnboardingJourney.defaultsRestore(\'' + phase + '\')', 'oj-btn-quiet') + '</div>' : '') + '</div>'
      + '<div id="oj-defaults-add" hidden></div>'
      + '<div class="oj-table-wrap"><table class="oj-pack"><thead><tr><th>Document</th><th>File</th><th></th></tr></thead><tbody>'
      + (edit ? '<tr class="oj-pack-addrow"><td colspan="3">' + btn('+ Add a document to this package', 'OnboardingJourney.defaultsAddOpen(\'' + phase + '\')', 'oj-btn-primary oj-btn-small') + '</td></tr>' : '');
    order.forEach(function (k) {
      out += '<tr class="oj-pack-section"><td colspan="3"><div class="oj-section-bar"><span>' + esc(SECTION_LABELS[k] || titleCase(k)) + '</span>'
        + (edit ? '<span class="oj-section-attach">' + btn('+ Add document', 'OnboardingJourney.defaultsAddOpen(\'' + phase + '\', \'' + jsq(k) + '\')', 'oj-btn-small oj-btn-quiet') + '</span>' : '') + '</div></td></tr>';
      groups[k].forEach(function (i) { out += defaultsRow(i); var kids = grouped.children[i.code] || []; if (kids.length) { out += subheadRow(i, 3); kids.forEach(function (c) { out += defaultsRow(c, true); }); } });
    });
    function defaultsRow(i, sub) {
      var out = '';
        var f = i.file || {};
        var fileCell = i.itemKind !== 'document' ? '<span class="oj-quiet">' + (i.itemKind === 'account' ? 'Follows the set-up task' : 'Follows the induction task') + '</span>'
          : f.previewUrl ? (/^PLACEHOLDER - /.test(f.fileName || '') ? '<span class="oj-chip is-warn">Placeholder</span> ' : '') + '<span class="oj-quiet">' + esc(f.fileName || 'Library') + '</span>' : !i.sendsDocument ? '<span class="oj-quiet">Employee supplies their own</span>'
          : f.source === 'link' && i.officialSourceUrl ? '<span class="oj-warn">No file</span> <a href="' + esc(i.officialSourceUrl) + '" target="_blank" rel="noopener" class="oj-quiet">official source ↗</a>' : '<span class="oj-warn">No file yet</span>';
        var fileActs = [];
        if (f.previewUrl) fileActs.push(btn('Preview', 'OnboardingJourney.defaultsPreview(\'' + jsq(i.code) + '\',\'' + phase + '\')', 'oj-btn-small oj-btn-quiet'));
        if (f.previewUrl) fileActs.push('<a class="oj-btn oj-btn-small oj-btn-quiet" href="' + esc(f.previewUrl) + '" download>Download</a>');
        if (edit && i.itemKind === 'document') fileActs.push('<label class="oj-btn oj-btn-small oj-file' + (f.previewUrl ? ' oj-btn-quiet' : ' oj-btn-primary') + '">' + (f.previewUrl ? 'Replace' : 'Upload file') + '<input type="file" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.defaultsUpload(\'' + jsq(i.code) + '\',\'' + phase + '\', this)"></label>');
        if (edit && f.previewUrl && f.source === 'library') fileActs.push(btn('Edit', 'OnboardingJourney.defaultsRenameFile(\'' + jsq(i.code) + '\',\'' + phase + '\',\'' + jsq(f.fileName || '') + '\')', 'oj-btn-small oj-btn-quiet'));
        var rowActs = [];
        if (edit) { rowActs.push(btn('Remove', 'OnboardingJourney.defaultsRemove(\'' + jsq(i.code) + '\',\'' + phase + '\', true)', 'oj-btn-small oj-btn-quiet')); }
        var droppable = edit && i.itemKind === 'document';
        out += '<tr class="oj-pack-row' + (sub ? ' oj-pack-sub' : '') + (i.origin === 'added' ? ' is-added' : '') + (droppable ? ' oj-droprow' : '') + '"' + (droppable ? ' data-drop="defaults:' + esc(i.code) + ':' + esc(phase) + '" title="Drop a file here to attach it"' : '') + '><td><strong>' + esc(i.title) + '</strong>' + (i.origin === 'added' ? ' <span class="oj-chip is-you">Added</span>' : i.tweaked ? ' <span class="oj-chip is-quiet">Tweaked</span>' : '') + (i.description ? '<br><span class="oj-quiet">' + esc(i.description) + '</span>' : '') + '</td>'
          + '<td class="oj-filecell"><div>' + fileCell + '</div>' + (fileActs.length ? '<div class="oj-actions oj-actions-tight oj-file-acts">' + fileActs.join('') + '</div>' : '') + '</td>'
          + '<td class="oj-rowacts"><div class="oj-actions oj-actions-tight">' + rowActs.join('') + '</div></td></tr>';
      return out;
    }
    out += '</tbody></table></div>';
    if (removed.length) out += '<details class="oj-history"><summary>Removed from this package\'s default (' + removed.length + ')</summary><ul>' + removed.map(function (i) { return '<li>' + esc(i.title) + (edit ? ' ' + btn('Restore', 'OnboardingJourney.defaultsRemove(\'' + jsq(i.code) + '\',\'' + phase + '\', false)', 'oj-btn-small oj-btn-quiet') : '') + '</li>'; }).join('') + '</ul></details>';
    out += '</section>';
    return out;
  }

  async function defaultsAct(rest, body, method, okMessage) {
    var pkg = S.packageId;
    var res = await inTurn('defaults', function () { return api('/api/onboarding/journey/defaults/' + encodeURIComponent(pkg) + rest, { method: method || 'POST', body: body || {} }); });
    if (pkg !== S.packageId) return res;
    if (!res.ok) { toast(res.error, true); return res; }
    if (res.items && S.defaults) S.defaults.phases[res.phase].items = res.items;
    S.defaultsSavedAt = new Date().toISOString();
    if (okMessage) toast(okMessage);
    var pane = doc.getElementById('oj-view'); if (pane && S.defaults) drawDefaults(pane);
    return res;
  }
  async function defaultsRename(code, phase, current) {
    var title = await portalPrompt('Document name in this package\'s default pack:', current || '');
    if (title === null) return; if (!title.trim()) return toast('Give the document a name.', true);
    return defaultsAct('/items/' + encodeURIComponent(code), { phase: phase, title: title.trim() }, 'PATCH', 'Renamed for every new onboarding of this package.');
  }
  async function defaultsRenameFile(code, phase, current) {
    var name = await portalPrompt('File name as it will appear in the pack:', current || '');
    if (name === null) return; if (!name.trim()) return toast('Give the file a name.', true);
    return defaultsAct('/items/' + encodeURIComponent(code) + '/file', { phase: phase, fileName: name.trim() }, 'PATCH', 'File renamed — it shows under this name in every pack that uses it.');
  }
  function defaultsRemove(code, phase, removed) { return defaultsAct('/items/' + encodeURIComponent(code), { phase: phase, removed: removed }, 'PATCH', removed ? 'Removed from the default.' : 'Restored to the default.'); }
  async function defaultsUpload(code, phase, input) {
    var file = fileFrom(input);
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('That file is larger than 10 MB.', true); input.value = ''; return; }
    var ext = String(file.name).split('.').pop().toLowerCase();
    var mime = MIMES[ext] || (ext === 'doc' ? 'application/msword' : file.type);
    var b64; try { b64 = await readFileAsBase64(file); } catch (_) { toast('The file could not be read.', true); return; }
    input.value = '';
    return defaultsAct('/items/' + encodeURIComponent(code) + '/file', { phase: phase, fileName: file.name, fileMime: mime, fileData: b64 }, 'POST', 'File uploaded — it now goes out in every new onboarding that includes this document.');
  }
  async function defaultsRestore(phase) { if (!await portalConfirm('Restore this package\'s default pack? Every tweak for this phase is cleared.')) return; return defaultsAct('/restore', { phase: phase }, 'POST', 'Defaults restored.'); }
  function defaultsPreview(code, phase) {
    var i = (S.defaults.phases[phase].items || []).filter(function (x) { return x.code === code; })[0];
    if (!i || !i.file || !i.file.previewUrl) return;
    if ((i.file.previewKind === 'pdf' || i.file.previewKind === 'docx') && global.DocPreview) global.DocPreview.open({ kind: i.file.previewKind, url: i.file.previewUrl, downloadUrl: i.file.previewUrl, title: i.title, meta: 'Library copy' });
    else global.open(i.file.previewUrl, '_blank', 'noopener');
  }
  /** Open the add form for the package default; a section pins the new document under that heading. */
  async function defaultsAddOpen(phase, section) {
    var host = doc.getElementById('oj-defaults-add'); if (!host) return;
    S.defaultsAddSection = section || null;
    host.hidden = false; host.innerHTML = spinner('Loading the library…');
    var lib = await api('/api/onboarding/documents?audience=employee');
    var docs = (lib.ok && (lib.documents || lib.items)) || [];
    var opts = [['', '— Choose a library document —']].concat(docs.filter(function (x) { return x.status !== 'archived'; }).map(function (x) { return [x.id, x.title]; }));
    host.innerHTML = '<div class="oj-panel oj-add"><h3>Add a document to ' + (S.defaultsAddSection ? '<em>' + esc(SECTION_LABELS[S.defaultsAddSection] || titleCase(S.defaultsAddSection)) + '</em> in ' : '') + 'this package\'s default ' + (phase === 'induction' ? 'induction' : 'documentation') + ' pack</h3>'
      + '<div class="oj-grid2">' + field('oj-da-doc', 'From the library', select('oj-da-doc', opts, '')) + field('oj-da-title', 'Name (optional when choosing from the library)', input('oj-da-title', 'text', '', 'maxlength="250"')) + '</div>'
      + '<div class="oj-check-row"><label class="oj-check"><input type="checkbox" id="oj-da-sends" checked> A file is sent in the pack</label><label class="oj-check"><input type="checkbox" id="oj-da-returns"> The employee returns it</label><label class="oj-check"><input type="checkbox" id="oj-da-verifies"> We verify it</label><label class="oj-check"><input type="checkbox" id="oj-da-required" checked> Required</label></div>'
      + '<div class="oj-actions">' + btn('Add to the default', 'OnboardingJourney.defaultsAddSubmit(\'' + phase + '\')', 'oj-btn-primary') + btn('Cancel', 'OnboardingJourney.defaultsAddClose()') + '</div></div>';
  }
  function defaultsAddClose() { var host = doc.getElementById('oj-defaults-add'); if (host) { host.hidden = true; host.innerHTML = ''; } }
  async function defaultsAddSubmit(phase) {
    var v = function (id) { var el = doc.getElementById(id); return el ? el.value.trim() : ''; };
    var ck = function (id) { var el = doc.getElementById(id); return !!(el && el.checked); };
    if (!v('oj-da-doc') && !v('oj-da-title')) return toast('Choose a library document or give the new document a name.', true);
    var res = await defaultsAct('/items', { phase: phase, documentId: v('oj-da-doc') || null, title: v('oj-da-title') || null, sendsDocument: ck('oj-da-sends'), employeeReturns: ck('oj-da-returns'), requiresVerification: ck('oj-da-verifies'), required: ck('oj-da-required'), section: S.defaultsAddSection || undefined }, 'POST', 'Added to the default.');
    if (res && res.ok) defaultsAddClose();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  START ONBOARDING
  // ═══════════════════════════════════════════════════════════════════════════

  async function viewStart(pane, actions) {
    if (actions) actions.innerHTML = '';
    if (!S.options) {
      var o = await api('/api/onboarding/journey/options');
      if (!o.ok) { pane.innerHTML = '<div class="ob-note is-danger" role="alert">' + esc(o.error) + '</div>'; return; }
      S.options = o;
    }
    var form = {};
    if (S.draftId) {
      var d = await api('/api/onboarding/journey/drafts/' + encodeURIComponent(S.draftId));
      if (d.ok) form = d.draft.form || {};
      else { S.draftId = null; toast('That draft is no longer there — starting fresh.', true); }
    }
    pane.innerHTML = startForm(S.options, form);
    var formEl = doc.getElementById('oj-start');
    if (formEl) formEl.addEventListener('input', markDraftDirty);
    if (formEl) formEl.addEventListener('change', markDraftDirty);
    if (S.draftId) syncPaySuggestions('oj-f-');
    setDraftStatus(S.draftId ? 'Draft resumed' : '');
    var first = doc.getElementById('oj-f-name');
    if (first) first.focus({ preventScroll: true });
  }

  // ── Drafts: the form is saved as it is typed, and on demand ──────────────

  var DRAFT_DELAY = 1500;

  function setDraftStatus(text, isError) {
    var el = doc.getElementById('oj-draft-status');
    if (el) { el.textContent = text; el.classList.toggle('is-error', !!isError); }
  }

  function markDraftDirty() {
    S.draftDirty = true;
    if (S.draftTimer) clearTimeout(S.draftTimer);
    S.draftTimer = setTimeout(function () { saveDraft(true); }, DRAFT_DELAY);
    setDraftStatus('Unsaved changes…');
  }

  function fmtTime(d) { return d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }); }

  /** Saves the Start form as a draft. `auto` is the typing-triggered save; a
   *  manual save also tells the person where it went. */
  async function saveDraft(auto) {
    if (S.draftTimer) { clearTimeout(S.draftTimer); S.draftTimer = null; }
    if (!doc.getElementById('oj-start')) return false;
    var form = readStartForm();
    var typedAnything = Object.keys(form).some(function (k) { return form[k] !== '' && form[k] !== null && form[k] !== false && k !== 'proposedRole' && k !== 'employmentType' && k !== 'payBasis' && k !== 'probationMonths' && k !== 'isTreatingTherapist' && k !== 'entryMode'; });
    if (!S.draftId && !typedAnything) { setDraftStatus(''); return false; }
    setDraftStatus('Saving…');
    var res = S.draftId
      ? await api('/api/onboarding/journey/drafts/' + encodeURIComponent(S.draftId), { method: 'PUT', body: { form: form } })
      : await api('/api/onboarding/journey/drafts', { method: 'POST', body: { form: form } });
    if (!res.ok) { setDraftStatus('Could not save the draft — ' + res.error, true); if (!auto) toast(res.error, true); return false; }
    S.draftId = res.draft.id;
    S.draftDirty = false;
    setDraftStatus('Draft saved ' + fmtTime(new Date()));
    if (!auto) toast('Draft saved. Find it under Drafts on the Onboarding board whenever you come back.');
    return true;
  }

  async function saveDraftAndLeave() {
    var ok = await saveDraft(false);
    if (ok || !S.draftDirty) nav('board');
  }

  async function discardDraft(id) {
    if (!await portalConfirm('Discard this draft? Nothing has been created from it, so there is nothing else to undo.', { danger: true })) return;
    var res = await api('/api/onboarding/journey/drafts/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!res.ok) { toast(res.error, true); return; }
    if (S.draftId === id) S.draftId = null;
    toast('Draft discarded.');
    if (S.view === 'start') nav('board'); else { var pane = doc.getElementById('oj-view'); if (pane) viewBoard(pane, doc.getElementById('oj-hero-actions')); }
  }

  function draftsSection(drafts) {
    if (!drafts || !drafts.length) return '';
    return '<section class="oj-drafts"><h2>Drafts <span class="oj-count">' + drafts.length + '</span></h2>'
      + '<div class="oj-list">' + drafts.map(function (d) {
        return '<article class="oj-row oj-row-draft"><div class="oj-row-main"><h3>' + esc(d.applicantName || 'Unnamed') + ' <span class="oj-chip is-quiet">Draft</span></h3>'
          + '<p class="oj-quiet">' + esc(d.positionTitle || 'Position not set') + ' · last saved ' + esc(fmtDateTime(d.updatedAt)) + '</p></div>'
          + '<div class="oj-row-side"><div class="oj-actions oj-actions-tight">'
          + '<button type="button" class="oj-btn oj-btn-primary oj-btn-small" onclick="OnboardingJourney.nav(\'start\', \'' + jsq(d.id) + '\')">Resume</button>'
          + '<button type="button" class="oj-btn oj-btn-small" onclick="OnboardingJourney.discardDraft(\'' + jsq(d.id) + '\')">Discard</button>'
          + '</div></div></article>';
      }).join('') + '</div></section>';
  }

  function field(id, label, control, hint) {
    return '<div class="oj-field"><label for="' + id + '">' + esc(label) + '</label>' + control
      + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</div>';
  }
  function input(id, type, value, attrs) {
    return '<input id="' + id + '" type="' + (type || 'text') + '" value="' + esc(value == null ? '' : value) + '" ' + (attrs || '') + '>';
  }
  /** Suggested values for a number field. The field stays free-text; the
   *  button at its edge lists every suggestion, always, filtered by nothing. */
  var SUGGEST = {
    payAnnual: [65000, 70000, 75000, 80000, 85000, 90000, 95000, 100000, 110000, 120000],
    payHourly: [35, 40, 45, 50, 55, 60, 65, 70, 75, 80],
    hours: [[38, '38 — full time'], [30.4, '30.4 — 0.8 FTE'], [22.8, '22.8 — 0.6 FTE'], [19, '19 — 0.5 FTE'], [15.2, '15.2 — 0.4 FTE'], [7.6, '7.6 — 0.2 FTE']],
    probation: [[0, 'None'], [3, '3 months'], [6, '6 months'], [12, '12 months']]
  };
  function comboItems(id, options) {
    return options.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o; var l = Array.isArray(o) ? o[1] : String(v);
      return '<button type="button" role="option" class="oj-combo-item" onclick="OnboardingJourney.comboPick(\'' + jsq(id) + '\', \'' + jsq(String(v)) + '\')">' + esc(l) + '</button>';
    }).join('');
  }
  /** A number input with a dropdown of suggestions at its right edge. */
  function combo(id, value, attrs, options) {
    return '<div class="oj-combo" id="' + id + '-combo">'
      + '<input id="' + id + '" type="number" value="' + esc(value == null ? '' : value) + '" ' + (attrs || '') + ' onkeydown="OnboardingJourney.comboKey(event, \'' + jsq(id) + '\')">'
      + '<button type="button" class="oj-combo-btn" aria-label="Show options" aria-haspopup="listbox" onclick="OnboardingJourney.comboToggle(\'' + jsq(id) + '\')">▾</button>'
      + '<div class="oj-combo-menu" id="' + id + '-menu" role="listbox" hidden>' + comboItems(id, options) + '</div>'
      + '</div>';
  }
  function comboClose() {
    var open = doc.querySelectorAll('.oj-combo-menu:not([hidden])');
    for (var i = 0; i < open.length; i++) open[i].hidden = true;
  }
  function comboToggle(id) {
    var menu = doc.getElementById(id + '-menu'); if (!menu) return;
    var wasHidden = menu.hidden;
    comboClose();
    menu.hidden = !wasHidden;
    if (!menu.hidden) {
      var input = doc.getElementById(id); if (input) input.focus({ preventScroll: true });
      setTimeout(function () { doc.addEventListener('click', function onDoc(ev) {
        if (!ev.target.closest || !ev.target.closest('#' + id + '-combo')) { menu.hidden = true; doc.removeEventListener('click', onDoc); }
      }); }, 0);
    }
  }
  function comboPick(id, value) {
    var input = doc.getElementById(id); if (!input) return;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    comboClose();
    input.focus({ preventScroll: true });
  }
  /** Arrow keys step by a whole 1 regardless of the field's decimal step. */
  function comboKey(ev, id) {
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') { if (ev.key === 'Escape') comboClose(); return; }
    ev.preventDefault();
    var input = doc.getElementById(id); if (!input) return;
    var n = parseFloat(input.value); if (isNaN(n)) n = 0;
    n = n + (ev.key === 'ArrowUp' ? 1 : -1);
    var min = parseFloat(input.min), max = parseFloat(input.max);
    if (!isNaN(min) && n < min) n = min;
    if (!isNaN(max) && n > max) n = max;
    input.value = String(Math.round(n * 100) / 100);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  /** Pay basis changed: swap the salary suggestions between annual and hourly figures. */
  function syncPaySuggestions(prefix) {
    var basis = doc.getElementById(prefix + 'payBasis'), menu = doc.getElementById(prefix + 'payRate-menu');
    if (basis && menu) menu.innerHTML = comboItems(prefix + 'payRate', basis.value === 'hourly' ? SUGGEST.payHourly : SUGGEST.payAnnual);
  }
  function select(id, options, value, attrs) {
    return '<select id="' + id + '" ' + (attrs || '') + '>' + options.map(function (o) {
      var v = Array.isArray(o) ? o[0] : o; var l = Array.isArray(o) ? o[1] : titleCase(o);
      var dis = Array.isArray(o) && o[2] ? ' disabled' : '';
      return '<option value="' + esc(v) + '"' + (String(v) === String(value == null ? '' : value) ? ' selected' : '') + dis + '>' + esc(l) + '</option>';
    }).join('') + '</select>';
  }

  /** The terms half of the form. Shared by Start Onboarding and the offer editor. */
  function termsFields(opts, t, prefix) {
    var p = prefix || 'oj-f-';
    var types = (opts.employmentTypes || []).map(function (x) { return [x, titleCase(x)]; });
    return ''
      + '<div class="oj-grid2">'
      + field(p + 'position', 'Position', input(p + 'position', 'text', t.positionTitle, 'maxlength="150" required'))
      + field(p + 'employmentType', 'Employment type', select(p + 'employmentType', types, t.employmentType || 'full_time'))
      + field(p + 'startDate', 'Commencement date', input(p + 'startDate', 'date', isoDate(t.startDate), 'required'))
      + field(p + 'endDate', 'End date (fixed-term only)', input(p + 'endDate', 'date', isoDate(t.endDate)))
      + field(p + 'payBasis', 'Pay basis', select(p + 'payBasis', [['annual', 'Annual salary'], ['hourly', 'Hourly rate']], t.payBasis || 'annual', 'onchange="OnboardingJourney.syncPay(\'' + jsq(p) + '\')"'))
      + field(p + 'payRate', 'Salary or rate (AUD, excl. super)', combo(p + 'payRate', t.payRate, 'min="0" step="any" inputmode="decimal"', t.payBasis === 'hourly' ? SUGGEST.payHourly : SUGGEST.payAnnual))
      + field(p + 'hoursPerWeek', 'Standard hours per week', combo(p + 'hoursPerWeek', t.hoursPerWeek, 'min="0" max="80" step="any" inputmode="decimal"', SUGGEST.hours))
      + field(p + 'probationMonths', 'Probation (months)', combo(p + 'probationMonths', t.probationMonths == null ? 6 : t.probationMonths, 'min="0" max="12" step="1"', SUGGEST.probation))
      + field(p + 'awardClassification', 'Award / classification', input(p + 'awardClassification', 'text', t.awardClassification, 'maxlength="150"'), 'e.g. Health Professionals and Support Services Award, Level 2')
      + field(p + 'workLocation', 'Location', input(p + 'workLocation', 'text', t.workLocation || (opts.defaults && opts.defaults.workLocation) || '', 'maxlength="150"'))
      + '</div>'
      + '<details class="oj-more"><summary>Letter particulars (defaults apply if left blank)</summary><div class="oj-grid2">'
      + field(p + 'award', 'Applicable modern award', input(p + 'award', 'text', t.award, 'maxlength="200" placeholder="Health Professionals and Support Services Award 2020 (MA000027)"'))
      + field(p + 'workPattern', 'Work pattern', input(p + 'workPattern', 'text', t.workPattern, 'maxlength="200" placeholder="worked between 8:30am and 4:30pm (flexible), Monday to Friday"'))
      + field(p + 'payCycle', 'Pay cycle', input(p + 'payCycle', 'text', t.payCycle, 'maxlength="40" placeholder="Fortnightly"'))
      + field(p + 'superannuationRate', 'Superannuation %', input(p + 'superannuationRate', 'number', t.superannuationRate, 'min="0" max="30" step="0.5" placeholder="12"'))
      + field(p + 'cpdAllowance', 'CPD allowance (AUD per year)', input(p + 'cpdAllowance', 'number', t.cpdAllowance, 'min="0" step="50"'), 'Goes into the Contract of Employment. Blank: an amount approved by the Company each year.')
      + field(p + 'offerClosingDate', 'Offer closing date', input(p + 'offerClosingDate', 'date', isoDate(t.offerClosingDate)), 'Blank: 48 hours from the day the offer email goes out — the same window the email asks for.')
      + '</div></details>';
  }

  function readTerms(prefix) {
    var p = prefix || 'oj-f-';
    var v = function (k) { var el = doc.getElementById(p + k); return el ? el.value.trim() : ''; };
    return {
      positionTitle: v('position'), employmentType: v('employmentType'), startDate: v('startDate') || null,
      endDate: v('endDate') || null, payBasis: v('payRate') ? v('payBasis') : null, payRate: v('payRate') || null,
      hoursPerWeek: v('hoursPerWeek') || null, probationMonths: v('probationMonths') || null,
      awardClassification: v('awardClassification') || null, workLocation: v('workLocation') || null,
      award: v('award') || null, workPattern: v('workPattern') || null, payCycle: v('payCycle') || null,
      superannuationRate: v('superannuationRate') || null, offerClosingDate: v('offerClosingDate') || null, cpdAllowance: v('cpdAllowance') || null,
    };
  }

  var MODE_TEXT = {
    guided: { submit: 'Create the record and draft the letter', terms: 'The offer', done: 'Onboarding started — the letter of offer is drafted and waiting for your approval.' },
    manual: { submit: 'Create the record and add their documents', terms: 'The agreed terms', done: 'Record and account created. Nothing has been sent. Add their documents next.' },
  };
  function modeOption(value, title, text, on) {
    return '<label class="oj-mode"><input type="radio" name="oj-f-entryMode" value="' + value + '"' + (on ? ' checked' : '') + ' onchange="OnboardingJourney.syncMode()"><span><strong>' + esc(title) + '</strong><small>' + esc(text) + '</small></span></label>';
  }
  function entryMode() { var el = doc.querySelector('input[name="oj-f-entryMode"]:checked'); return el && el.value === 'manual' ? 'manual' : 'guided'; }
  function syncMode() {
    var t = MODE_TEXT[entryMode()];
    var b = doc.getElementById('oj-start-submit'); if (b) b.textContent = t.submit;
    var h = doc.getElementById('oj-terms-h'); if (h) h.textContent = t.terms;
  }

  function startForm(opts, t) {
    // Any staff member can be the person the new starter reports to.
    var staff = [['', '— Not set —']].concat((opts.staff || []).map(function (u) { return [u.id, u.name + ' (' + titleCase(u.role) + ')']; }));
    var roleCats = [['', '— Choose —']].concat((opts.roleCategories || []).map(function (c) { return [c, titleCase(c)]; }));
    // Every published package can be chosen (audit B-17); blank lets the portal
    // recommend one from the role category and employment type.
    var pkgs = [['', '— Recommend from the role and employment type —']].concat((opts.packages || []).map(function (p) { return [p.id, p.title]; }));
    var pkgValue = t.packageId || '';
    var roles = (opts.portalRoles || ['therapist', 'admin', 'read_only']).map(function (r) { return [r, r === 'read_only' ? 'Read only' : titleCase(r)]; });
    // Treating clinician is the record's own fact (audit B-16): it drives the
    // registration clause in the letter, Ahpra, and the clinical rules.
    var manual = t.entryMode === 'manual';
    var treating = t.isTreatingTherapist != null ? t.isTreatingTherapist === true : (t.roleCategory || '') === 'occupational_therapist';
    return ''
      + '<form class="oj-form" id="oj-start" onsubmit="return OnboardingJourney.submitStart(event)">'
      + '<section class="oj-panel"><h2 id="oj-mode-h">How are you onboarding them?</h2>'
      + '<div class="oj-modes" role="radiogroup" aria-labelledby="oj-mode-h">'
      + modeOption('guided', 'Through the portal', 'Draft the letter of offer, then the portal invites them to complete everything online.', !manual)
      + modeOption('manual', 'I already have their documents', 'Upload what they gave you. The portal sorts it, shows what is missing and creates their account. No email is sent until you approve the invitation in Users & Roles.', manual)
      + '</div></section>'
      + '<section class="oj-panel"><h2>Who</h2>'
      + '<div class="oj-grid2">'
      + field('oj-f-name', 'Full name', input('oj-f-name', 'text', t.name, 'maxlength="200" required autocomplete="off"'))
      + field('oj-f-email', 'Personal email', input('oj-f-email', 'email', t.personalEmail, 'maxlength="255" required autocomplete="off"'))
      + field('oj-f-mobile', 'Mobile (optional)', input('oj-f-mobile', 'tel', t.mobile, 'maxlength="40"'))
      + field('oj-f-roleCategory', 'Role category', select('oj-f-roleCategory', roleCats, t.roleCategory || ''))
      + field('oj-f-proposedRole', 'Portal access role', select('oj-f-proposedRole', roles, t.proposedRole || 'therapist'))
      + field('oj-f-managerUserId', 'Reports to', select('oj-f-managerUserId', staff, t.managerUserId || ''))
      + '</div>'
      + '<div class="ob-check"><input type="checkbox" id="oj-f-treating"' + (treating ? ' checked' : '') + '><label for="oj-f-treating">Treating clinician — sees clients (Ahpra registration, NDIS Worker Screening and WWCC are required and can never be waived)</label></div>'
      + '</section>'
      + '<section class="oj-panel"><h2 id="oj-terms-h">' + (manual ? MODE_TEXT.manual.terms : MODE_TEXT.guided.terms) + '</h2>'
      + termsFields(opts, t)
      + '</section>'
      + '<section class="oj-panel"><h2>Onboarding package</h2>'
      + field('oj-f-packageId', 'Documentation package', select('oj-f-packageId', pkgs, pkgValue), 'The published document pack this hire will receive.')
      + '</section>'
      + '<div id="oj-start-error" class="ob-note is-danger" role="alert" hidden></div>'
      + '<div class="oj-actions"><button type="submit" class="oj-btn oj-btn-primary" id="oj-start-submit">' + (manual ? MODE_TEXT.manual.submit : MODE_TEXT.guided.submit) + '</button>'
      + '<button type="button" class="oj-btn" onclick="OnboardingJourney.saveDraftAndLeave()">Save and come back later</button>'
      + '<button type="button" class="oj-btn" onclick="OnboardingJourney.nav(\'board\')">Cancel</button>'
      + '<span class="oj-draft-status" id="oj-draft-status" aria-live="polite"></span></div>'
      + '</form>';
  }

  /** Every field of the Start form, as the create endpoint (and a draft) takes it. */
  function readStartForm() {
    var v = function (id) { var el = doc.getElementById(id); return el ? el.value.trim() : ''; };
    var terms = readTerms();
    return {
      name: v('oj-f-name'), personalEmail: v('oj-f-email'), mobile: v('oj-f-mobile') || null,
      roleCategory: v('oj-f-roleCategory') || null, proposedRole: v('oj-f-proposedRole'),
      managerUserId: v('oj-f-managerUserId') || null,
      isTreatingTherapist: !!(doc.getElementById('oj-f-treating') && doc.getElementById('oj-f-treating').checked),
      position: terms.positionTitle, employmentType: terms.employmentType, startDate: terms.startDate, endDate: terms.endDate,
      payBasis: terms.payBasis, payRate: terms.payRate, hoursPerWeek: terms.hoursPerWeek, probationMonths: terms.probationMonths,
      awardClassification: terms.awardClassification, workLocation: terms.workLocation, additionalTerms: terms.additionalTerms,
      award: terms.award, workPattern: terms.workPattern, payCycle: terms.payCycle,
      superannuationRate: terms.superannuationRate, offerClosingDate: terms.offerClosingDate, cpdAllowance: terms.cpdAllowance,
      packageId: v('oj-f-packageId') || null, notes: null, entryMode: entryMode(),
    };
  }

  async function submitStart(ev) {
    if (ev) ev.preventDefault();
    if (S.busy) return false;
    if (S.draftTimer) { clearTimeout(S.draftTimer); S.draftTimer = null; }
    var errEl = doc.getElementById('oj-start-error');
    var btn = doc.getElementById('oj-start-submit');
    var body = readStartForm();
    body.draftId = S.draftId || null;
    S.busy = true; if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }
    var res = await api('/api/onboarding/journey/records', { method: 'POST', body: body });
    S.busy = false; if (btn) { btn.disabled = false; btn.textContent = MODE_TEXT[body.entryMode].submit; }
    if (!res.ok) {
      if (errEl) { errEl.textContent = res.error; errEl.hidden = false; errEl.scrollIntoView({ block: 'nearest' }); }
      return false;
    }
    toast(MODE_TEXT[body.entryMode].done);
    S.draftId = null; S.draftDirty = false;
    S.record = res;
    nav('record', res.record.id);
    return false;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  ONE RECORD
  // ═══════════════════════════════════════════════════════════════════════════

  async function viewRecord(pane, actions) {
    if (actions) actions.innerHTML = '<button type="button" class="oj-btn" onclick="OnboardingJourney.nav(\'board\')">← All onboarding</button>';
    if (!S.record || !S.record.record || S.record.record.id !== S.recordId) {
      var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId));
      if (!res.ok) { pane.innerHTML = '<div class="ob-note is-danger" role="alert">' + esc(res.error) + '</div>'; return; }
      S.record = res;
    }
    if (!S.options && can('onboarding.assign')) {
      var o = await api('/api/onboarding/journey/options');
      if (o.ok) S.options = o;
    }
    drawRecord(pane);
  }

  function drawRecord(pane) {
    var d = S.record; var r = d.record; var j = d.journey;
    var stagePill = '';

    pane.innerHTML = ''
      + '<div class="oj-record-head">'
      + '  <div><h2>' + esc(r.applicantName) + ' ' + stagePill + '</h2>'
      + '  <p class="oj-quiet">' + esc(r.jobTitle || 'Position not set') + ' · ' + esc(titleCase(r.employmentType))
      + (r.startDate ? ' · commences ' + esc(fmtDate(r.startDate)) + ' (' + esc(daysWord(j.daysToStart)) + ')' : '') + '</p></div>'
      + '  <div class="oj-record-head-actions">' + recordHeadActions(d) + '</div>'
      + '</div>'
      // One phase at a time. The screen shows the phase the record is on;
      // when that phase completes, the screen moves to the next. Earlier
      // phases stay reachable through the stepper.
      + phaseStepper(d)
      // The one line that says what happens next, and who acts (audit B-25).
      + (j.closed ? '' : nextBanner(d))
      + '<div data-oj-live="attention"></div>'
      + '<div class="oj-stages">'
      + phaseBody(d)
      + '</div>'
      + emailsPanel(d);
    drawAttention();
    if ((d.returnedDocuments || []).some(function (x) { return x.reading && x.status === 'active'; })) watchReading(r.id);
  }

  /** Which phase the record is on: 1 until the signed letter is in, 2 until the documentation is done, then 3. */
  function currentPhase(d) {
    var o = d.offer; var r = d.record;
    if (!o || ['accepted', 'not_required'].indexOf(o.status) === -1) return 1;
    // The portal route (owner decision 1): Stage 3 opens when the starter's
    // documentation is verified, or the record is already activated.
    if (d.route === 'portal') {
      var p2 = d.journey && d.journey.stages && d.journey.stages[1];
      if (['ready_to_activate', 'activated', 'completed'].indexOf(r.status) !== -1) return 3;
      return p2 && p2.state === 'complete' ? 3 : 2;
    }
    var I = d.induction || {};
    if (I.sentAt || I.completedAt || r.status === 'completed' || r.status === 'activated' || r.status === 'ready_to_activate') return 3;
    var s2 = d.journey && d.journey.stages && d.journey.stages[1];
    // Stage 3 opens once the forms (contract, super choice, New Employee
    // Details) are verified, even while supporting copies are still to come.
    if (s2 && (s2.state === 'complete' || s2.formsDone)) return 3;
    return 2;
  }

  /** Stage 2 opened Stage 3 early: the returns still outstanding, or 0. */
  function docsOutstanding(d) {
    var s2 = d.journey && d.journey.stages && d.journey.stages[1];
    return s2 && s2.state !== 'complete' && s2.formsDone ? (s2.outstanding || 0) : 0;
  }

  function phaseStepper(d) {
    var cur = currentPhase(d);
    var view = Math.max(S.phaseView || cur, d.manual ? 2 : 1);
    var names = ['Letter of Offer', 'Onboarding Documentation', 'Internal Induction'];
    var outstanding = docsOutstanding(d);
    // Manual onboarding starts with the documents: there is no letter of offer step, and the steps count from there.
    var skip = d.manual ? 1 : 0;
    return '<ol class="oj-stepper">' + names.map(function (n, i) {
      if (i < skip) return '';
      var num = i + 1; var state = num < cur ? 'done' : num === cur ? 'current' : 'upcoming';
      // Stage 2 is not ticked while returns are outstanding, even though Stage 3 is open.
      if (num === 2 && state === 'done' && outstanding) state = 'attention';
      var clickable = num <= cur;
      return '<li class="oj-stepper-step is-' + state + (num === view ? ' is-viewing' : '') + '">'
        + (clickable ? '<button type="button" onclick="OnboardingJourney.viewPhase(' + num + ')">' : '<span>')
        + '<span class="oj-stepper-n">' + (state === 'done' ? '✓' : state === 'attention' ? '!' : num - skip) + '</span>' + esc(n)
        + (state === 'attention' ? '<span class="oj-stepper-note" title="' + outstanding + ' document(s) still to come back">' + outstanding + ' still to come back</span>' : '')
        + (clickable ? '</button>' : '</span>') + '</li>';
    }).join('') + '</ol>';
  }

  function phaseBody(d) {
    var cur = currentPhase(d);
    var view = Math.max(Math.min(S.phaseView || cur, cur), d.manual ? 2 : 1);
    if (view === 1) return offerPanel(d);
    if (d.route === 'portal') {
      // Manual onboarding: before approval stage 2 is the documents; after it they keep a tab of their own.
      var files = d.manual ? [['files', 'Documents on file', manualFilesPanel]] : [];
      if (d.manual && d.manual.held) return tabset(d, [['files', 'Their documents', manualPanel]].concat(PORTAL_DOC_TABS.slice(1)), 'doc', 'Onboarding documentation');
      if (view === 2) return tabset(d, PORTAL_DOC_TABS.concat(files), 'doc', 'Onboarding documentation');
      return tabset(d, PORTAL_INDUCTION_TABS.concat(files), 'induction', 'Internal setup and induction') + profilePanel(d);
    }
    if (view === 2) return tabset(d, DOC_TABS, 'doc', 'Onboarding documentation');
    var outstanding = docsOutstanding(d);
    var pending = outstanding
      ? '<div class="ob-note is-warn oj-docs-pending" role="status"><strong>Onboarding Documentation still has ' + outstanding + ' document(s) to come back.</strong> The forms are verified, so internal induction can begin; Stage 2 is ticked off once every return is in. '
        + '<button type="button" class="oj-link" onclick="OnboardingJourney.viewPhase(2)">Open Onboarding Documentation</button></div>'
      : '';
    return pending + tabset(d, INDUCTION_TABS, 'induction', 'Internal induction') + profilePanel(d);
  }

  function viewPhase(n) { S.phaseView = n; var pane = doc.getElementById('oj-view'); if (pane && S.record) drawRecord(pane); }

  // ── Stage 2 / Stage 3 tabs ────────────────────────────────────────────────
  // Each stage is three jobs that happen side by side: the email and its
  // attachments, the internal setup checklist, and payroll. Each gets a
  // browser-style tab so the page shows one job at a time.

  var DOC_TABS = [
    ['email', 'Email & attachments', function (d) { return documentationPanel(d); }],
    ['setup', 'Internal setup', function (d) { return inductionPanel(d); }],
    ['payroll', 'Payroll & Xero', function (d) { return payrollPanel(d); }],
  ];

  var INDUCTION_TABS = [
    ['email', 'Email & attachments', function (d) { return phase3Panel(d); }],
    ['setup', 'Internal setup', function (d) { return inductionPanel(d); }],
    ['payroll', 'Payroll & Xero', function (d) { return payrollPanel(d); }],
  ];

  // The portal route (owner decision 1): no emails or ZIPs — the starter
  // completes everything in the portal; the Owner releases, reviews, activates.
  var PORTAL_DOC_TABS = [
    ['docs', 'Release & documentation', function (d) { return portalDocumentationPanel(d); }],
    ['setup', 'Internal setup', function (d) { return inductionPanel(d); }],
    ['payroll', 'Payroll & Xero', function (d) { return payrollPanel(d); }],
  ];
  var PORTAL_INDUCTION_TABS = [
    ['activate', 'Induction & activation', function (d) { return portalInductionPanel(d); }],
    ['setup', 'Internal setup', function (d) { return inductionPanel(d); }],
    ['payroll', 'Payroll & Xero', function (d) { return payrollPanel(d); }],
  ];

  /** One browser-style tabset; `set` names the remembered tab (S.docTab / S.inductionTab). */
  function tabset(d, TABS, set, label) {
    var key = set + 'Tab';
    var active = S[key] || TABS[0][0];
    if (!TABS.some(function (t) { return t[0] === active; })) active = TABS[0][0];
    var tabs = '<div class="oj-tabs" role="tablist" aria-label="' + esc(label) + '">' + TABS.map(function (t) {
      var on = t[0] === active;
      return '<button type="button" role="tab" class="oj-tab' + (on ? ' is-active' : '') + '" id="oj-tab-' + t[0] + '" aria-selected="' + on + '" aria-controls="oj-tabpane-' + t[0] + '" onclick="OnboardingJourney.docTab(\'' + t[0] + '\', \'' + set + '\')">' + esc(t[1]) + '</button>';
    }).join('') + '</div>';
    var panes = TABS.map(function (t) {
      var html = t[2](d) || '<section class="oj-panel oj-stage is-pending"><p class="oj-quiet">Nothing here yet — this opens once the earlier steps are done.</p></section>';
      return '<div class="oj-tabpane" role="tabpanel" id="oj-tabpane-' + t[0] + '" aria-labelledby="oj-tab-' + t[0] + '"' + (t[0] === active ? '' : ' hidden') + '>' + html + '</div>';
    }).join('');
    return '<div class="oj-tabset">' + tabs + panes + '</div>';
  }

  /** Switch a stage's tab in place — no re-render, so nothing typed is lost. */
  function docTab(key, set) {
    S[(set || 'doc') + 'Tab'] = key;
    var set = doc.querySelector('.oj-tabset'); if (!set) return;
    set.querySelectorAll('.oj-tab').forEach(function (b) { var on = b.id === 'oj-tab-' + key; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
    set.querySelectorAll('.oj-tabpane').forEach(function (p) { p.hidden = p.id !== 'oj-tabpane-' + key; });
    drawAttention();
  }

  function recordHeadActions(d) {
    var r = d.record;
    if (d.journey.closed) return '';
    var out = '';
    if (d.can.assign && r.status !== 'activated' && r.status !== 'completed') {
      out += '<button type="button" class="oj-btn oj-btn-quiet" onclick="OnboardingJourney.cancelRecord()">Cancel onboarding</button>';
    }
    return out;
  }

  function nextBanner(d) {
    var n = d.journey.next;
    var action = '';
    if (n.actor === 'admin' && n.action) action = actionButton(n, d);
    return '<div class="oj-next-banner ' + (n.actor === 'admin' ? 'is-you' : n.actor === 'employee' ? 'is-employee' : 'is-quiet') + '">'
      + '<div><span class="oj-next-k">What happens next</span><strong>' + esc(n.label) + '</strong>'
      + '</div>'
      + (action ? '<div>' + action + '</div>' : '')
      + '</div>';
  }

  function actionButton(n, d) {
    var c = d.can;
    switch (n.action) {
      case 'edit_offer': case 'reissue_offer': return c.assign ? btn('Edit the offer details', 'OnboardingJourney.editTerms()', 'oj-btn-primary') : '';
      case 'prepare_email': return btn('Preview the letter', 'OnboardingJourney.previewLetter()', 'oj-btn-primary') + btn('Go to Email 1', 'OnboardingJourney.scrollTo(\'oj-email\')');
      case 'send_in_outlook': return (d.offer && d.offer.email && d.offer.email.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(d.offer.email.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '')
        + (c.assign ? btn('Mark as sent', 'OnboardingJourney.markSent()') : '');
      case 'verify_offer': return btn('View the signed letter', 'OnboardingJourney.previewSigned()') + (c.assign ? btn('Submit the signed letter', 'OnboardingJourney.verifyOffer()', 'oj-btn-primary') : '');
      case 'release': return c.assign ? btn('Release the onboarding', 'OnboardingJourney.release()', 'oj-btn-primary') : '';
      case 'activation_blocked': return btn('See what is outstanding', 'OnboardingJourney.scrollTo(\'oj-activation\')');
      case 'review_pack': return btn('Review the document pack', 'OnboardingJourney.scrollTo(\'oj-stage-2\')', 'oj-btn-primary');
      case 'send_pack_in_outlook': return (d.pack && d.pack.email && d.pack.email.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(d.pack.email.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '')
        + (c.assign ? btn('Mark as sent', 'OnboardingJourney.packMarkSent()') : '');
      case 'upload_returns': return c.review ? btn('Go to their documents', 'OnboardingJourney.scrollTo(\'oj-returns-documentation\')', 'oj-btn-primary') : '';
      case 'approve_invite': return approveButton(d);
      case 'review_returns': return btn('Open the document pack', 'OnboardingJourney.scrollTo(\'oj-stage-2\')', 'oj-btn-primary');
      case 'unblock_induction': return btn('See what is blocking Phase 3', 'OnboardingJourney.scrollTo(\'oj-phase3\')', 'oj-btn-primary');
      case 'prepare_induction': return btn('Review the induction pack', 'OnboardingJourney.scrollTo(\'oj-phase3\')', 'oj-btn-primary');
      case 'send_induction_in_outlook': return (d.induction && d.induction.email && d.induction.email.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(d.induction.email.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '')
        + (c.assign ? btn('Mark as sent', 'OnboardingJourney.packMarkSent(\'induction\')') : '');
      case 'review': return btn('Open the review', 'OnboardingJourney.openReview()', 'oj-btn-primary');
      case 'activate': return c.activate && (!d.activation || d.activation.ok) ? btn('Activate portal access', 'OnboardingJourney.runTask(\'portal_access\')', 'oj-btn-primary') : '';
      case 'task': return n.taskCode ? btn('Go to the task', 'OnboardingJourney.scrollTo(\'oj-task-' + jsq(n.taskCode) + '\')') : '';
      case 'open_record': return btn('Open the paper round-trip', 'OnboardingJourney.openReview()');
      default: return '';
    }
  }
  function btn(label, onclick, cls) {
    return '<button type="button" class="oj-btn ' + (cls || '') + '" onclick="' + onclick + '">' + esc(label) + '</button>';
  }

  var ATTENTION_ICONS = { conflict: '⚖', low_confidence: '?', unrecognised_document: '📄', missing_signature: '✍', missing_required_document: '⏳', expired_credential: '⌛', incorrect_document: '✕', payroll_approval: '$', account_setup_failed: '⚠', register_check: '🔍' };

  /** The list at the top, once it is known whether the documents themselves are in front of the reader. */
  function drawAttention() {
    var pane = doc.getElementById('oj-view'); var d = S.record; var box = pane && pane.querySelector('[data-oj-live="attention"]'); if (!box || !d) return;
    var list = pane.querySelector('[data-oj-live="returns"]');
    S.docList = !!list && (!!(d.manual && d.manual.held) || !list.closest('.oj-tabpane[hidden]'));
    box.innerHTML = attentionLive(d);
  }
  /** What is asked on a document's own row is not asked again at the top of the page. */
  function attentionLive(d) {
    var items = d.attention || [];
    if (S.docList) items = items.filter(function (a) { return !askedOnRow(d, a); });
    return items.length ? attentionHtml(Object.assign({}, d, { attention: items })) : '';
  }
  function packItemById(d, id) { return ((d.pack && d.pack.items) || []).filter(function (i) { return i.id === id && i.status === 'included'; })[0] || null; }
  function returnById(d, id) { return (d.returnedDocuments || []).filter(function (x) { return x.id === id && x.status === 'active'; })[0] || null; }
  function askedOnRow(d, a) {
    var act = a.action || {}; var x = act.returnedDocumentId ? returnById(d, act.returnedDocumentId) : null;
    if (a.kind === 'unrecognised_document') return !!((d.pack && d.pack.can) || d.can || {}).review;
    if (a.kind === 'conflict' || a.kind === 'low_confidence') return !!(x && x.previewKind && x.packItemId && packItemById(d, x.packItemId));
    if (['missing_signature', 'incorrect_document', 'register_check', 'missing_required_document'].indexOf(a.kind) >= 0) return !!packItemById(d, act.packItemId);
    return false;
  }

  /** Requires Your Attention — only exceptions. */
  function attentionHtml(d) {
    var items = d.attention || [];
    var stageAsks = (d.journey.adminReview || []).filter(function (i) { return !i.attentionKind; });
    var out = '<section class="oj-panel oj-attention" id="oj-attention"><header><h2>Requires Your Attention <span class="oj-count">' + (items.length + stageAsks.length) + '</span></h2></header>';
    if (!items.length && !stageAsks.length) {
      out += '<p class="oj-quiet">Nothing needs you. The portal is handling the normal items.</p></section>';
      return out;
    }
    out += '<ul class="oj-attn">';
    items.forEach(function (a, n) { out += attentionItem(a, n, d); });
    stageAsks.forEach(function (i) { out += '<li class="oj-attn-item is-normal"><span class="oj-attn-ico">→</span><div><strong>' + esc(i.label) + '</strong></div></li>'; });
    out += '</ul></section>';
    return out;
  }

  function attentionItem(a, n, d) {
    var c = d.can || {};
    var act = a.action || {};
    var body = '<strong>' + esc(a.title) + '</strong>' + (a.detail && a.kind !== 'conflict' ? '<p class="oj-quiet">' + esc(a.detail) + '</p>' : '');
    var acts = '';
    switch (act.type) {
      case 'resolve_conflict':
        body += '<div class="oj-conflict">' + (a.options || []).map(function (o, k) {
          var id = 'oj-cf-' + n + '-' + k;
          return '<label class="oj-conflict-opt" for="' + id + '"><input type="radio" name="oj-cf-' + n + '" id="' + id + '" value="' + esc(o.candidateId || '') + '" data-value="' + esc(o.display || '') + '">'
            + '<span class="oj-conflict-src">' + esc(o.sourceLabel) + '</span><span class="oj-conflict-val">' + esc(o.display || '') + '</span>'
            + (o.confidence ? '<span class="oj-quiet">' + esc(o.confidence) + ' confidence</span>' : '') + '</label>';
        }).join('') + '</div>';
        if (c.review) acts = btn('Use the selected value', 'OnboardingJourney.resolveConflict(\'' + jsq(act.fieldId) + '\',' + n + ')', 'oj-btn-primary oj-btn-small') + btn('Type a different value', 'OnboardingJourney.correctField(\'' + jsq(act.fieldId) + '\')', 'oj-btn-small') + btn('Not provided', 'OnboardingJourney.rejectField(\'' + jsq(act.fieldId) + '\')', 'oj-btn-small oj-btn-quiet');
        break;
      case 'confirm_field': {
        var src = (d.returnedDocuments || []).filter(function (x) { return x.matchStatus !== 'unrecognised' && x.previewKind; })[0];
        if (src) acts += btn('Preview', 'OnboardingJourney.previewReturn(\'' + jsq(src.id) + '\')', 'oj-btn-small');
        if (c.review) acts += btn('Confirm', 'OnboardingJourney.acceptField(\'' + jsq(act.fieldId) + '\')', 'oj-btn-primary oj-btn-small') + btn('Correct it', 'OnboardingJourney.correctField(\'' + jsq(act.fieldId) + '\')', 'oj-btn-small') + btn('Not provided', 'OnboardingJourney.rejectField(\'' + jsq(act.fieldId) + '\')', 'oj-btn-small oj-btn-quiet');
        break;
      }
      case 'assign_document': {
        var opts = ((d.pack && d.pack.items) || []).filter(function (i) { return i.status === 'included' && i.employeeReturns; }).map(function (i) { return [i.id, i.title]; });
        body += '<div class="oj-inline-row">' + select('oj-asg-' + n, [['', '— Which document is this? —']].concat(opts), '') + '</div>';
        var rd = (d.returnedDocuments || []).filter(function (x) { return x.id === act.returnedDocumentId; })[0];
        if (rd && rd.previewKind) acts += btn('View', 'OnboardingJourney.previewReturn(\'' + jsq(rd.id) + '\')', 'oj-btn-small');
        if (c.review) acts += btn('Assign', 'OnboardingJourney.assignReturn(\'' + jsq(act.returnedDocumentId) + '\',' + n + ')', 'oj-btn-primary oj-btn-small') + btn('Not one of ours', 'OnboardingJourney.archiveReturn(\'' + jsq(act.returnedDocumentId) + '\')', 'oj-btn-small oj-btn-quiet');
        break;
      }
      case 'verify_item':
        if (act.returnedDocumentId) acts += btn('Preview', 'OnboardingJourney.previewReturn(\'' + jsq(act.returnedDocumentId) + '\')', 'oj-btn-small');
        if (c.verify) acts += btn(a.kind === 'register_check' ? 'Checked on the register' : 'Verify', (a.kind === 'register_check' ? 'OnboardingJourney.registerChecked(\'' : 'OnboardingJourney.verifyItem(\'') + jsq(act.packItemId) + '\')', 'oj-btn-primary oj-btn-small');
        break;
      case 'approve_payroll':
        acts = btn('Review Payroll', 'OnboardingJourney.scrollTo(\'oj-payroll\')', 'oj-btn-primary oj-btn-small');
        break;
      case 'request_again': case 'chase':
        acts = btn('Open the pack', 'OnboardingJourney.scrollTo(\'oj-stage-2\')', 'oj-btn-small');
        break;
      case 'open_task':
        acts = btn('Go to internal setup', 'OnboardingJourney.scrollTo(\'oj-task-' + jsq(act.taskCode) + '\')', 'oj-btn-small');
        break;
      default: break;
    }
    return '<li class="oj-attn-item is-' + esc(a.severity || 'normal') + '"><span class="oj-attn-ico">' + (ATTENTION_ICONS[a.kind] || '!') + '</span><div>' + body + (acts ? '<div class="oj-actions oj-actions-tight">' + acts + '</div>' : '') + '</div></li>';
  }

  function groupsHtml(j) {
    var item = function (i) {
      var due = i.dueAt ? '<span class="oj-due' + (i.overdue ? ' is-overdue' : '') + '">' + (i.overdue ? 'overdue · ' : 'due ') + esc(fmtDate(i.dueAt)) + '</span>' : '';
      var who = i.assigneeName ? '<span class="oj-quiet"> · ' + esc(i.assigneeName) + '</span>' : '';
      var at = i.at ? '<span class="oj-quiet"> · ' + esc(fmtDate(i.at)) + '</span>' : '';
      return '<li' + (i.overdue ? ' class="is-overdue"' : '') + '>' + esc(i.label) + who + (i.kind === 'done' ? at : '') + ' ' + due + (i.detail ? '<span class="oj-quiet"> · ' + esc(i.detail) + '</span>' : '') + '</li>';
    };
    var group = function (title, items, cls, emptyText) {
      return '<div class="oj-group ' + cls + '"><h3>' + esc(title) + ' <span class="oj-count">' + items.length + '</span></h3>'
        + (items.length ? '<ul>' + items.map(item).join('') + '</ul>' : '<p class="oj-quiet">' + esc(emptyText) + '</p>') + '</div>';
    };
    return '<div class="oj-groups">'
      + group('Waiting on the employee', j.waitingOnEmployee, 'is-employee', 'Nothing with the employee.')
      + group('Internal set-up', j.internalOpen, 'is-internal', 'No internal tasks open.')
      + group('Completed', j.completed, 'is-done', 'Nothing completed yet.')
      + (j.overdue.length ? group('Overdue', j.overdue, 'is-danger', '') : '')
      + '</div>';
  }

  // ── Stage 1 panel ─────────────────────────────────────────────────────────

  function termsTable(t, name) {
    var rows = [
      ['Employee name', name], ['Position', t.positionTitle], ['Employment type', titleCase(t.employmentType)],
      ['Commencement', t.startDate ? fmtDate(t.startDate) : null], ['End date', t.endDate ? fmtDate(t.endDate) : null],
      [t.payBasis === 'hourly' ? 'Rate' : 'Salary', t.payRate != null ? money(t.payRate) + (t.payBasis === 'hourly' ? ' per hour' : ' per annum') : null],
      ['Standard hours', t.hoursPerWeek != null ? t.hoursPerWeek + ' h/week' : null],
      ['Award / classification', t.awardClassification], ['Probation', t.probationMonths ? t.probationMonths + ' months' : null],
      ['Location', t.workLocation], ['Reports to', t.reportsTo],
    ].filter(function (x) { return x[1]; });
    return '<dl class="oj-terms">' + rows.map(function (x) { return '<dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl>';
  }

  function offerPanel(d) {
    var o = d.offer; var st = d.journey.stages[0]; var c = d.can; var r = d.record;
    var editable = c.assign && r.status === 'created' && (!o || ['draft', 'approved', 'email_drafted', 'declined', 'withdrawn'].indexOf(o.status) !== -1);
    var body = '';

    if (S.editingTerms && editable) {
      body += '<form class="oj-form" onsubmit="return OnboardingJourney.saveTerms(event)">'
        + termsFields(S.options || {}, (o && o.terms) || r.terms || {}, 'oj-t-')
        + '<div id="oj-terms-error" class="ob-note is-danger" role="alert" hidden></div>'
        + '<div class="oj-actions"><button type="submit" class="oj-btn oj-btn-primary">Save — the letter regenerates from these details</button>'
        + '<button type="button" class="oj-btn" onclick="OnboardingJourney.cancelEdit()">Cancel</button></div></form>';
      return stagePanel(1, 'Letter of Offer', st, body);
    }

    if (!o) {
      if (editable) body += '<div class="oj-actions">' + btn('Enter the offer details', 'OnboardingJourney.editTerms()', 'oj-btn-primary') + '</div>';
      return stagePanel(1, 'Letter of Offer', st, body);
    }

    var before = ['draft', 'approved', 'email_drafted'].indexOf(o.status) !== -1;   // not yet sent
    var closed = ['declined', 'withdrawn', 'not_required'].indexOf(o.status) !== -1;
    var stepState = function (done, active) { return done ? 'is-done' : (active ? 'is-active' : 'is-todo'); };

    body += o.declineReason ? '<div class="oj-offer-status"><span class="oj-quiet">Reason given: ' + esc(o.declineReason) + '</span></div>' : '';

    if (closed) {
      if (editable) body += '<div class="oj-actions">' + btn(o.status === 'not_required' ? 'Edit the offer details' : 'Issue a revised offer', 'OnboardingJourney.editTerms()') + '</div>';
      return stagePanel(1, 'Letter of Offer', st, body);
    }

    // ── Step 1: details ──
    body += '<ol class="oj-steps">';
    body += '<li class="oj-step ' + stepState(true, false) + '"><div class="oj-step-head"><span class="oj-step-n">1</span><strong>Employee details</strong>'
      + (editable ? btn('Edit', 'OnboardingJourney.editTerms()', 'oj-btn-small') : '') + '</div>'
      + termsTable(o.terms || r.terms || {}, r.applicantName)
      + '</li>';

    // ── Step 2: the letter ──
    var L = d.letter || {};
    body += '<li class="oj-step ' + stepState(!before, before) + '"><div class="oj-step-head"><span class="oj-step-n">2</span><strong>Letter of Offer</strong>'
      + '<span class="oj-chip ' + (L.source === 'uploaded' || L.wording ? 'is-you' : 'is-quiet') + '">' + (L.source === 'uploaded' ? 'Edited copy uploaded' : L.wording ? 'Wording edited for this letter' : templateChipText(L.template)) + '</span></div>'
      + '<p class="oj-quiet">' + esc(L.fileName || '') + (L.uploaded ? ' · uploaded ' + esc(fmtDateTime(L.uploaded.uploadedAt)) + (L.uploaded.uploadedByName ? ' by ' + esc(L.uploaded.uploadedByName) : '') : '') + '</p>'
      + '<div class="oj-actions">'
      + btn('Preview the letter', 'OnboardingJourney.previewLetter()', before ? 'oj-btn-primary' : '')
      + '<a class="oj-btn" href="' + esc(L.downloadUrl || '#') + '">Download (.docx)</a>'
      + (L.pdfUrl ? '<a class="oj-btn" href="' + esc(L.pdfUrl) + '">Download (PDF)</a>' : '')
      + (before && c.assign && L.source !== 'uploaded' ? btn('Edit the letter', 'OnboardingJourney.openRecordLetterEditor()') : '')
      + (before && c.assign && L.source !== 'uploaded' && L.wording ? btn('Discard the wording edit — use the standard letter', 'OnboardingJourney.discardRecordWording()', 'oj-btn-quiet') : '')
      + (before && c.assign ? '<label class="oj-btn oj-file">Upload an edited letter<input type="file" accept=".docx" hidden onchange="OnboardingJourney.uploadLetter(this)"></label>' : '')
      + (before && c.assign && L.source === 'uploaded' ? btn('Discard the edit — use the generated letter', 'OnboardingJourney.discardLetter()', 'oj-btn-quiet') : '')
      + '</div>'
      + '<div id="oj-letter-preview" class="oj-docx-host" hidden></div>'
      + '</li>';

    // ── Step 3: Email 1 ──
    var E = d.email || {};
    var drafted = o.status === 'email_drafted';
    body += '<li class="oj-step ' + stepState(!before, before) + '" id="oj-email"><div class="oj-step-head"><span class="oj-step-n">3</span><strong>Email 1 — to ' + esc(r.applicantEmail || '') + '</strong>'
      + (drafted ? '<span class="oj-chip is-you">Draft in Outlook</span>' : '') + '</div>';
    if (before && c.assign) {
      body += '<div class="oj-field"><label for="oj-e-subject">Subject</label><input id="oj-e-subject" type="text" maxlength="250" value="' + esc(E.subject || '') + '"></div>'
        + '<div class="oj-field"><label for="oj-e-body">Message</label>' + emailToolbar('oj-e-body') + '<textarea id="oj-e-body" rows="14" onkeydown="OnboardingJourney.emailKey(event)">' + esc(E.body || '') + '</textarea>'
        + '</div>'
        + '<div class="oj-actions">'
        + (E.outlook && !E.outlook.available
          ? btn('Open in my mail app — with the letter downloaded', 'OnboardingJourney.openInMailApp(\'e\', \'' + jsq((d.letter && d.letter.pdfUrl) || (d.letter && d.letter.downloadUrl) || '') + '\')', 'oj-btn-primary')
            + btn('Create the Outlook draft', 'OnboardingJourney.createDraft()')
          : btn(drafted ? 'Create a fresh Outlook draft' : 'Create the Outlook draft with the letter attached', 'OnboardingJourney.createDraft()', 'oj-btn-primary')
            + btn('Open in my mail app instead', 'OnboardingJourney.openInMailApp(\'e\', \'' + jsq((d.letter && d.letter.pdfUrl) || (d.letter && d.letter.downloadUrl) || '') + '\')'))
        + btn('Preview the email', 'OnboardingJourney.previewEmail(\'e\')')
        + btn('Save the wording', 'OnboardingJourney.saveEmail()')
        + btn('Reset to the template', 'OnboardingJourney.resetEmail()', 'oj-btn-quiet')
        + '</div>';
      if (drafted) {
        body += '<div class="ob-note is-info"><strong>Your draft is in Outlook</strong>' + (E.draftedAt ? ' (created ' + esc(fmtDateTime(E.draftedAt)) + ')' : '') + '. Read it over and press Send there, then come back and mark it as sent.'
          + '<div class="oj-actions">'
          + (E.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(E.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '')
          + btn('I have sent it — mark as sent', 'OnboardingJourney.markSent()', 'oj-btn-primary')
          + '</div></div>';
      } else {
        body += '<div class="oj-actions oj-actions-sent">' + btn('Mark as sent — I sent it another way', 'OnboardingJourney.markSent()') + '</div>';
      }
    } else {
      body += '<p class="oj-quiet">' + (E.sentAt ? 'Sent ' + esc(fmtDateTime(E.sentAt)) : 'Not yet sent') + (E.subject ? ' · “' + esc(E.subject) + '”' : '') + '</p>'
        + '<details class="oj-history"><summary>Show the message</summary><pre class="oj-pre">' + esc(E.body || '') + '</pre></details>';
    }
    body += '</li>';

    // ── The signed letter: upload, the portal reads it, the Owner submits ──
    var Sg = d.signed; var done = o.status === 'accepted';
    body += '<li class="oj-step ' + stepState(done, !done) + '"><div class="oj-step-head"><span class="oj-step-n">4</span><strong>Signed letter</strong></div>';
    if (Sg) {
      body += '<p class="oj-quiet">' + esc(Sg.fileName) + ' · received ' + esc(fmtDateTime(Sg.uploadedAt)) + '</p>'
        + documentCheckBlock(Sg.check)
        + '<div class="oj-actions">'
        + (c.assign && !done ? btn('Submit — accept the offer and start Phase 2', 'OnboardingJourney.verifyOffer()', 'oj-btn-primary') : '')
        + btn('View', 'OnboardingJourney.previewSigned()') + '<a class="oj-btn" href="' + esc(Sg.downloadUrl) + '">Download</a>'
        + (c.assign ? '<label class="oj-btn oj-file" title="Upload a different signed letter — it supersedes this one and what was read from it">Replace<input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.uploadSigned(this' + (done ? ', true' : '') + ')"></label>' : '') + '</div>';
    } else if (c.assign) {
      body += '<div class="oj-actions"><label class="oj-btn oj-btn-primary oj-file">Upload the signed letter<input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.uploadSigned(this)"></label></div>';
    }
    body += '</li></ol>';


    if (d.offerHistory && d.offerHistory.length > 1) {
      body += '<details class="oj-history"><summary>Previous versions (' + (d.offerHistory.length - 1) + ')</summary><ul>'
        + d.offerHistory.filter(function (h) { return h.id !== o.id; }).map(function (h) {
          return '<li>v' + h.version + ' — ' + esc(offerLabel(h)) + (h.respondedAt ? ' ' + esc(fmtDate(h.respondedAt)) : h.withdrawnAt ? ' ' + esc(fmtDate(h.withdrawnAt)) : '') + '</li>';
        }).join('') + '</ul></details>';
    }
    return stagePanel(1, 'Letter of Offer', st, body);
  }

  /**
   * What the portal read in an uploaded document: each fillable field and
   * whether it was filled, and the blanks it flags. Never a green tick for
   * something it could not read.
   */
  function documentCheckBlock(check) {
    if (!check) return '';
    var cls = check.status === 'ok' ? 'is-ok' : check.status === 'attention' ? 'is-warn' : 'is-quiet';
    var head = check.status === 'ok' ? 'Read and complete' : check.status === 'attention' ? 'Needs a look before you submit' : check.status === 'unreadable' ? 'Could not be read automatically' : 'Nothing fillable to check';
    var out = '<div class="oj-doccheck ' + cls + '"><div class="oj-doccheck-head"><strong>' + esc(head) + '</strong>';
    if (check.issues && check.issues.length) out += '<ul class="oj-doccheck-issues">' + check.issues.map(function (i) { return '<li>' + esc(i.message) + '</li>'; }).join('') + '</ul>';
    out += '</div>';
    if (check.fields && check.fields.length) {
      out += '<ul class="oj-doccheck-fields">' + check.fields.map(function (f) {
        return '<li class="' + (f.filled ? 'is-filled' : 'is-blank') + '"><span class="oj-doccheck-mark" aria-hidden="true">' + (f.filled ? '✓' : '—') + '</span><span>' + esc(f.label) + '</span>'
          + (f.preview ? '<span class="oj-quiet">' + esc(f.preview) + '</span>' : !f.filled ? '<span class="oj-quiet">blank</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    return out + '</div>';
  }

  function offerLabel(o) {
    return { draft: 'Letter ready — Email 1 not yet drafted', approved: 'Letter ready — Email 1 not yet drafted',
      email_drafted: 'Email 1 drafted in Outlook', sent: 'Sent — awaiting the signed letter', signed_received: 'Signed letter received — verify it',
      accepted: 'Signed and verified', declined: 'Declined', withdrawn: 'Withdrawn', not_required: 'Not required' }[o.status] || titleCase(o.status);
  }
  function offerChipClass(s) {
    return s === 'accepted' || s === 'not_required' ? 'is-done' : s === 'declined' || s === 'withdrawn' ? 'is-danger' : s === 'sent' ? 'is-employee' : 'is-you';
  }

  function stagePanel(n, title, st, body) {
    return '<section class="oj-panel oj-stage is-' + esc(st.state) + '" id="oj-stage-' + n + '">'
      + '<header><h2><span class="oj-stage-n">' + (S.record && S.record.manual && typeof n === 'number' ? n - 1 : n) + '</span>' + esc(title) + '</h2></header>'
      + body + '</section>';
  }

  // ── Stage 2 panel ─────────────────────────────────────────────────────────

  /** Group included items by section, hoisting each supporting document under
      its parent (the New Employee Details) wherever the parent sits, so the
      form's attachments read as subsections rather than headings of their own. */
  function groupPackItems(included) {
    var byCode = {}; included.forEach(function (i) { byCode[i.code] = i; });
    var children = {}; var groups = {};
    included.forEach(function (i) {
      var pc = i.parentCode && byCode[i.parentCode] ? i.parentCode : null;
      if (pc) { (children[pc] = children[pc] || []).push(i); return; }
      var k = i.section || 'other'; (groups[k] = groups[k] || []).push(i);
    });
    return { groups: groups, children: children };
  }
  function subheadRow(parent, cols) {
    return '<tr class="oj-pack-subhead"><td colspan="' + cols + '">Returned with the ' + esc(parent.title) + ' — the copies the form asks for</td></tr>';
  }

  var SECTION_LABELS = {
    welcome_employment: 'Employment', personal_details: 'Personal details', payroll_tax_super: 'Payroll, tax and super',
    identity: 'Identity and right to work', professional: 'Professional registration', screening: 'Screening and checks',
    ndis: 'NDIS', policies: 'Policies', training: 'Training and induction',
    systems: 'Account setup instructions', agreements: 'Policies and agreements', accounts: 'Accounts activated',
  };
  /** Section order per phase; sections not listed (older records, added documents) follow in label order. */
  var PHASE_ORDER = {
    documentation: ['welcome_employment', 'personal_details', 'payroll_tax_super'],
    induction: ['welcome_employment', 'agreements', 'training', 'systems', 'accounts'],
  };
  function sectionOrder(phase) {
    var lead = PHASE_ORDER[phase] || [];
    return lead.concat(Object.keys(SECTION_LABELS).filter(function (k) { return lead.indexOf(k) === -1; })).concat(['other']);
  }

  function documentationPanel(d) {
    var st = d.journey.stages[1];
    if (st.state === 'pending') return '';
    var r = d.record; var P = d.pack;
    var body = '';

    // The document pack (Phase 2) — while the record is on the paper round-trip.
    var packStatuses = ['created', 'starter_pack_ready', 'starter_pack_sent', 'documents_received'];
    if (P && packStatuses.indexOf(r.status) !== -1) {
      body += packPanel(d);
      return stagePanel(2, 'Onboarding Documentation', st, body);
    }

    if (r.status === 'created') {
      body += '<p>Releasing creates their portal account, emails the invitation and issues the documentation list from the <strong>' + esc(r.packageTitle || 'onboarding') + '</strong> package.</p>';
      if (d.can.assign) body += '<div class="oj-actions">' + btn('Release the documentation', 'OnboardingJourney.release()', 'oj-btn-primary') + '</div>';
      return stagePanel(2, 'Onboarding Documentation', st, body);
    }
    var p = r.progress || {};
    body += '<div class="oj-meters">'
      + meter('Employee', p.employeeDone, p.employeeTotal)
      + meter('Practice verification', p.employerDone, p.employerTotal)
      + '</div>';
    if (d.sections && d.sections.length) {
      body += '<ul class="oj-sections">' + d.sections.map(function (s) {
        var open = s.requirements.filter(function (q) { return ['submitted', 'awaiting_verification'].indexOf(q.status) !== -1; }).length;
        return '<li' + (s.complete ? ' class="is-done"' : '') + '><span>' + esc(s.label) + '</span><span class="oj-quiet">' + s.employeeDone + ' of ' + s.employeeTotal
          + (open ? ' · <strong>' + open + ' to review</strong>' : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    body += '<div class="oj-actions">' + btn('Open the full review', 'OnboardingJourney.openReview()') + '</div>';
    return stagePanel(2, 'Onboarding Documentation', st, body);
  }


  // ── The portal route: Stage 2 (owner decision 1) ─────────────────────────

  /** The record's own contract and position description — what the starter acknowledges. */
  function recordDocumentsBlock(d) {
    if (!(d.recordDocuments || []).length) return '';
    return '<div class="oj-step" id="oj-record-docs"><div class="oj-step-head"><span class="oj-step-n">✎</span><strong>The starter\'s contract and position description</strong></div>' + recordDocumentFields(d) + '</div>';
  }
  /** Two open fields, one per document: drop a file on it or choose one. */
  function recordDocumentFields(d) {
    var c = d.can || {};
    return '<p class="oj-quiet">The starter reads and acknowledges exactly these files in the portal. A file that still contains "[TO CONFIRM …]" is refused.</p>'
      + '<div class="oj-own">' + (d.recordDocuments || []).map(function (x) {
        var f = x.document; var k = jsq(x.kind);
        var pick = function (inner, cls) { return '<label class="' + cls + '">' + inner + '<input type="file" hidden accept=".pdf,.docx" aria-label="' + esc(x.label) + '" onchange="OnboardingJourney.attachRecordDoc(\'' + k + '\', this)"></label>'; };
        var body;
        if (f) {
          body = '<div class="oj-own-has"><span class="oj-own-file">✓ ' + esc(f.fileName) + '</span><span class="oj-quiet">Added ' + esc(fmtDate(f.uploadedAt)) + '</span></div><div class="oj-actions oj-actions-tight">'
            + '<a class="oj-btn oj-btn-small" href="' + esc(f.previewUrl) + '" target="_blank" rel="noopener">View</a>'
            + (c.assign ? pick('Replace', 'oj-btn oj-btn-small oj-file') + btn('Remove', 'OnboardingJourney.removeRecordDoc(\'' + k + '\')', 'oj-btn-small oj-btn-quiet') : '') + '</div>';
        } else if (c.assign) {
          body = pick('<strong>Choose a file, or drop it here</strong><span>PDF or Word, up to 10 MB</span>', 'oj-own-pick')
            + (x.kind === 'contract' ? '<div class="oj-actions oj-actions-tight"><span class="oj-quiet">or</span>' + btn('Generate from the contract template', 'OnboardingJourney.generateContract()', 'oj-btn-small') + '</div>' : '');
        } else body = '<p class="oj-warn">Not added yet</p>';
        return '<div class="oj-own-field' + (f ? ' is-done' : '') + (c.assign ? ' oj-droprow" data-drop="own:' + esc(x.kind) : '') + '" id="oj-own-' + esc(x.kind) + '"><div class="oj-own-label">' + esc(x.label) + '</div>' + body + '</div>';
      }).join('') + '</div>';
  }

  /** The invitation, after release: where it stands, the link, and a Resend that renews. */
  function invitationBlock(d) {
    var inv = d.invitation; var c = d.can || {};
    if (!inv) return '';
    var label = inv.status === 'accepted' ? 'Accepted — the starter has set their password and signed in'
      : inv.status === 'expired' ? 'Expired ' + fmtDate(inv.expiresAt) + ' — resend to issue a new link'
      : inv.status === 'pending' ? 'Waiting for the starter — the link expires ' + fmtDate(inv.expiresAt)
      : titleCase(inv.status);
    var out = '<div class="oj-step' + (inv.status === 'accepted' ? '' : ' is-active') + '" id="oj-invitation"><div class="oj-step-head"><span class="oj-step-n">✉</span><strong>Invitation</strong>'
      + '<span class="oj-chip ' + (inv.status === 'accepted' ? 'is-done' : inv.status === 'expired' ? 'is-you' : 'is-employee') + '">' + esc(inv.status === 'accepted' ? 'Accepted' : inv.status === 'expired' ? 'Expired' : 'Sent') + '</span></div>'
      + '<p>' + esc(label) + '</p>';
    if (!inv.emailConfigured && inv.status !== 'accepted') out += '<p class="oj-quiet">Email is not set up on this portal: copy the link and send it to the starter yourself.</p>';
    if (S.inviteUrl && inv.status !== 'accepted') {
      out += '<div class="oj-field"><label for="oj-invite-url">Invitation link — send it only to the starter</label><input id="oj-invite-url" type="text" readonly value="' + esc(S.inviteUrl) + '" onclick="this.select()"></div>';
    }
    if (c.assign && inv.canResend) {
      out += '<div class="oj-actions">' + btn('Copy the invitation link', 'OnboardingJourney.copyInviteLink()')
        + btn(inv.status === 'expired' ? 'Resend — issue a new link' : 'Resend invitation', 'OnboardingJourney.resendInvitation()', inv.status === 'expired' ? 'oj-btn-primary' : '') + '</div>';
    }
    return out + '</div>';
  }

  // ── Manual onboarding: documents first, invitation when the Owner approves ─

  function isOwner() { return !!(global.APP_USER && global.APP_USER.role === 'owner'); }
  function approveButton(d) {
    return isOwner() && d.record.userId ? btn('Open in Users & Roles', 'OnboardingJourney.openInPeople()') : '';
  }
  function openInPeople() {
    var id = S.record && S.record.record && S.record.record.userId;
    if (!id || typeof global.switchTab !== 'function') return;
    global.switchTab('settings');
    setTimeout(function () {
      if (typeof global.showSettingsSection === 'function') global.showSettingsSection('user-management');
      if (global.People) global.People.load().then(function () { global.People.open(id); });
    }, 100);
  }

  function manualPanel(d) {
    var m = d.manual; var R = d.releaseCheck; var body = '';
    var outstanding = m.missing.length + m.toCheck.length + m.unplaced;
    body += '<div class="ob-note oj-held" role="status"><span><strong>The account is created and the invitation is on hold.</strong> '
      + (isOwner() ? 'Nothing is sent until you approve it in Users & Roles.' : 'Nothing is sent until the practice owner approves it in Users & Roles.') + '</span>'
      + approveButton(d) + '</div>';
    if (R && !R.ready) {
      var problems = (R.problems || []).map(function (p) { return p.message; });
      body += '<details class="ob-note is-danger oj-blockers"><summary><strong>The invitation cannot be approved yet</strong>' + (problems.length ? ': ' + problems.length + (problems.length === 1 ? ' thing' : ' things') + ' to settle first' : '') + '</summary>'
        + '<p>' + esc(R.message || R.error || '') + '</p>' + (problems.length ? '<ul>' + problems.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>' : '') + '</details>';
    }
    body += returnsPanel(d);
    var own = d.recordDocuments || []; var has = own.filter(function (x) { return x.document; }).length;
    if (own.length) body += sectionShell('own', 'Contract and position description', has + ' of ' + own.length + ' added', '<div class="oj-sec-pad" id="oj-record-docs">' + recordDocumentFields(d) + '</div>');
    return stagePanel(2, 'Onboarding Documentation', d.journey.stages[1], body);
  }

  /** After the invitation: still the place to add a document; it shows in the starter's own onboarding. */
  function manualFilesPanel(d) {
    return '<section class="oj-panel oj-stage"><p class="oj-quiet">Documents you hold for them. Anything you add and place here also appears in their own onboarding.</p>' + returnsPanel(d) + '</section>';
  }

  function portalDocumentationPanel(d) {
    var st = d.journey.stages[1];
    if (st.state === 'pending') return '';
    var r = d.record; var c = d.can || {};
    var body = '';
    if (r.status === 'created') {
      var pv = d.packageVersion || {};
      if (pv.behind && c.assign) {
        body += '<div class="ob-note is-warn" role="status"><strong>A newer version of the ' + esc(r.packageTitle || 'onboarding') + ' package is published (v' + esc(pv.current) + '; this record uses v' + esc(pv.pinned) + ').</strong> '
          + btn('Move this record to v' + pv.current, 'OnboardingJourney.repinPackage()', 'oj-btn-small') + '</div>';
      }
      body += '<p>Releasing creates the starter\'s portal account and an invitation link. They choose their own password, then complete their personal details, emergency contact, tax, bank, super, identity and credentials, and acknowledge their contract and position description — all in the portal. Nothing sensitive travels by email.</p>';
      body += recordDocumentsBlock(d);
      var R = d.releaseCheck;
      if (R && !R.ready) {
        body += '<div class="ob-note is-danger" role="alert"><strong>The onboarding cannot be released yet.</strong> ' + esc(R.message || R.error || '')
          + (R.problems && R.problems.length ? '<ul>' + R.problems.map(function (p) { return '<li>' + esc(p.message) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
      } else if (R && R.toAttach && R.toAttach.length) {
        body += '<div class="ob-note is-info" role="status">You can release now. The starter cannot acknowledge ' + esc(R.toAttach.map(function (p) { return p.title; }).join(' or ')) + ' until it is attached above, and activation waits for it.</div>';
      }
      if (c.assign) body += '<div class="oj-actions">' + '<button type="button" class="oj-btn oj-btn-primary" onclick="OnboardingJourney.release()"' + (R && !R.ready ? ' disabled' : '') + '>Release the onboarding to the starter</button></div>';
      return stagePanel(2, 'Onboarding Documentation', st, body);
    }
    body += invitationBlock(d);
    body += recordDocumentsBlock(d);
    var p = r.progress || {};
    body += '<div class="oj-meters">'
      + meter('Starter\'s documentation', d.journey.summary.documentation.done, d.journey.summary.documentation.total)
      + meter('Practice verification', p.employerDone, p.employerTotal)
      + '</div>';
    var docSections = (d.sections || []).filter(function (s) { return s.key !== 'policies' && s.key !== 'training'; });
    if (docSections.length) {
      body += '<ul class="oj-sections">' + docSections.map(function (s) {
        var open = s.requirements.filter(function (q) { return ['submitted', 'awaiting_verification'].indexOf(q.status) !== -1; }).length;
        return '<li' + (s.complete ? ' class="is-done"' : '') + '><span>' + esc(s.label) + '</span><span class="oj-quiet">' + s.employeeDone + ' of ' + s.employeeTotal
          + (open ? ' · <strong>' + open + ' to review</strong>' : '') + '</span></li>';
      }).join('') + '</ul>';
    }
    body += '<div class="oj-actions">' + btn('Open the full review — verify, request a correction, set aside', 'OnboardingJourney.openReview()') + '</div>';
    return stagePanel(2, 'Onboarding Documentation', st, body);
  }

  // ── The portal route: Stage 3 — the induction and the Activate button ────

  function portalInductionPanel(d) {
    var st = d.journey.stages[2];
    var r = d.record; var c = d.can || {};
    var body = '';
    var indSections = (d.sections || []).filter(function (s) { return s.key === 'policies' || s.key === 'training'; });
    body += '<h3>The starter\'s induction</h3>';
    if (indSections.length) {
      body += '<ul class="oj-sections">' + indSections.map(function (s) {
        var open = s.requirements.filter(function (q) { return ['submitted', 'awaiting_verification'].indexOf(q.status) !== -1; }).length;
        return '<li' + (s.complete ? ' class="is-done"' : '') + '><span>' + esc(s.label) + '</span><span class="oj-quiet">' + s.employeeDone + ' of ' + s.employeeTotal
          + (open ? ' · <strong>' + open + ' to review</strong>' : '') + '</span></li>';
      }).join('') + '</ul>';
    } else {
      body += '<p class="oj-quiet">No policies or training were issued with this package.</p>';
    }
    if (r.status === 'activated' || r.status === 'completed') {
      body += '<div class="ob-note is-info" role="status"><strong>Active since ' + esc(fmtDate(r.activatedAt)) + '.</strong> '
        + (r.status === 'completed' ? 'Onboarding complete.' : 'The record completes when every internal setup task is done or skipped.') + '</div>';
      return stagePanel(3, 'Internal Setup & Induction', st, body);
    }
    var A = d.activation || { ok: false, blockers: [] };
    body += '<div class="oj-ready' + (A.ok ? ' is-ready' : '') + '" id="oj-activation"><h3>' + (A.ok ? 'Ready to activate' : 'Before you can activate') + '</h3>';
    if (A.blockers && A.blockers.length) {
      body += '<ol class="oj-rdy-list">' + A.blockers.map(function (b) {
        return '<li class="oj-rdy is-open"><div class="oj-rdy-head"><span class="oj-rdy-mark" aria-hidden="true"></span><span class="oj-rdy-label">' + esc(b.title) + '</span></div>'
          + '<ul class="oj-rdy-items"><li>' + esc(b.reason) + '</li></ul></li>';
      }).join('') + '</ol>';
    } else {
      body += '<p>Everything required is done: the starter has their own password, the documents are verified, the policies acknowledged and the induction complete.</p>';
    }
    if (c.activate) {
      body += '<div class="oj-actions"><button type="button" class="oj-btn oj-btn-primary" onclick="OnboardingJourney.runTask(\'portal_access\')"' + (A.ok ? '' : ' disabled aria-disabled="true"') + '>Activate — give ' + esc(r.applicantName || 'the starter') + ' their ' + esc(titleCase(r.proposedRole || '')) + ' access</button></div>';
    }
    body += '</div>';
    return stagePanel(3, 'Internal Setup & Induction', st, body);
  }

  function packPanel(d) {
    var P = d.pack; var r = d.record; var c = P.can || d.can;
    var sent = r.status === 'starter_pack_sent' || r.status === 'documents_received';
    var out = '';

    if (!P.prepared) {
      out += '<p class="oj-quiet">The document pack is being prepared.</p>';
      if (c.assign) out += '<div class="oj-actions">' + btn('Prepare the pack now', 'OnboardingJourney.packPrepare()', 'oj-btn-primary') + '</div>';
      return out;
    }
    // Stage 2.5 — the pack is out; what comes back is read, placed and checked here.
    if (sent) return returnsPanel(d);

    // Stage 2 — the email first, then the documents that go with it.
    out += packEmailEditor(d, P, 'documentation');
    out += attachmentsList(d, P);
    return out;
  }

  /** The Phase 2 list, in the words of the email: the four attachments, and what the New Employee Details bring back. */
  function attachmentsList(d, P) {
    var c = P.can || d.can; var editable = P.editable && c.assign; var phase = 'documentation';
    var included = P.items.filter(function (i) { return i.status === 'included'; });
    var attachments = included.filter(function (i) { return i.group === 'attachment'; });
    var supporting = included.filter(function (i) { return i.group === 'supporting'; });
    var added = included.filter(function (i) { return i.group === 'added'; });
    var out = '<div class="oj-attach" id="oj-attachments">'
      + '<div class="oj-pack-head"><div><strong>Attachments: ZIP folder including –</strong>'
      + (P.counts.missingFiles ? '<br><span class="oj-warn">' + P.counts.missingFiles + ' document(s) have no file yet — attach one before the email can be sent.</span>' : '')
      + '</div>'
      + (editable ? '<div class="oj-actions">' + btn('+ Add document', 'OnboardingJourney.packAddOpen(\'' + phase + '\')') + btn('Restore defaults', 'OnboardingJourney.packRestoreDefaults(\'' + phase + '\')', 'oj-btn-quiet') + '</div>' : '') + '</div>'
      + '<ol class="oj-attach-list">';
    attachments.concat(added).forEach(function (i) {
      out += attachmentRow(i, editable, i.code === 'PACK_NEW_EMPLOYEE_DETAILS' ? supporting : null);
    });
    out += '</ol><div id="oj-pack-add-' + phase + '" hidden></div></div>';
    return out;
  }

  /** More files on the same document — each becomes its own attachment; the item's own file stays. */
  function addFilesButton(id) {
    return '<label class="oj-btn oj-btn-small oj-file" title="Attach more files to this document">+ Add files<input type="file" multiple accept=".pdf,.docx,.doc,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.packAddAttachments(\'' + jsq(id) + '\', this.files); this.value = \'\'"></label>';
  }

  function fileChip(i, editable) {
    var f = i.file || {};
    if (f.placeholder) return '<span class="oj-chip is-warn">Placeholder — replace with the real document</span>';
    if (f.previewUrl) return '<span class="oj-chip ' + (f.source === 'own' ? 'is-you' : 'is-quiet') + '">' + (f.source === 'own' ? 'Your copy' : f.source === 'body' ? 'Text' : 'Library') + '</span> <span class="oj-quiet">' + esc(f.fileName || '') + '</span>';
    if (f.source === 'link' && i.officialSourceUrl) return '<span class="oj-warn">No file</span> <a href="' + esc(i.officialSourceUrl) + '" target="_blank" rel="noopener" class="oj-quiet">official source ↗</a>';
    return '<span class="oj-warn">No file yet</span>';
  }

  function attachmentRow(i, editable, supporting) {
    var f = i.file || {};
    var acts = [];
    if (f.previewUrl) acts.push(btn('Preview', 'OnboardingJourney.packPreview(\'' + jsq(i.id) + '\')', 'oj-btn-small'));
    if (f.downloadUrl) acts.push('<a class="oj-btn oj-btn-small" href="' + esc(f.downloadUrl) + '">Download</a>');
    if (editable) {
      acts.push('<label class="oj-btn oj-btn-small oj-file' + (f.previewUrl && !f.placeholder ? '' : ' oj-btn-primary') + '">' + (f.previewUrl ? 'Replace' : 'Attach a file') + '<input type="file" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.packUploadFile(\'' + jsq(i.id) + '\', this)"></label>');
      if (!i.itemKind || i.itemKind === 'document') acts.push(addFilesButton(i.id));
      if (f.source === 'own' && i.library) acts.push(btn('Use library copy', 'OnboardingJourney.packRevertFile(\'' + jsq(i.id) + '\')', 'oj-btn-small oj-btn-quiet'));
      if (f.previewUrl && !f.placeholder && (f.source === 'own' || f.source === 'library')) acts.push(btn('Edit', 'OnboardingJourney.packRenameFile(\'' + jsq(i.id) + '\',\'' + jsq(f.fileName || '') + '\')', 'oj-btn-small oj-btn-quiet'));
      if (i.group === 'added') acts.push(btn('Remove', 'OnboardingJourney.packItem(\'' + jsq(i.id) + '\',\'remove\')', 'oj-btn-small oj-btn-quiet'));
    }
    var atts = (i.attachments || []);
    var extra = atts.length ? '<ul class="oj-atts">' + atts.map(function (a) {
      return '<li class="oj-att"><a href="' + esc(a.previewUrl) + '" title="Preview" onclick="event.preventDefault(); OnboardingJourney.packPreviewAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\')">' + esc(a.fileName) + '</a>'
        + (editable ? ' <button type="button" class="oj-btn oj-btn-small oj-btn-quiet" title="Rename this attachment" onclick="OnboardingJourney.packRenameAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\', \'' + jsq(a.fileName) + '\')">Edit</button>' : '')
        + (editable ? '<button type="button" class="oj-file-x" title="Remove this attachment now" aria-label="Remove ' + esc(a.fileName) + '" onclick="OnboardingJourney.packRemoveAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\')">×</button>' : '') + '</li>';
    }).join('') + '</ul>' : '';
    var sub = '';
    if (supporting) {
      sub = '<p class="oj-quiet oj-attach-subhead">which will include:</p><ul class="oj-attach-sub">'
        + '<li>Bank details <span class="oj-quiet">— in the form</span></li>'
        + supporting.map(function (x) { return '<li>' + esc(x.title) + (x.required ? '' : ' <span class="oj-quiet">(if applicable)</span>') + (x.description ? ' <span class="oj-quiet">— ' + esc(x.description) + '</span>' : '') + '</li>'; }).join('')
        + '</ul>';
    }
    var droppable = editable && (!i.itemKind || i.itemKind === 'document');
    return '<li class="oj-attach-item' + (droppable ? ' oj-droprow' : '') + '"' + (droppable ? ' data-drop="pack:' + esc(i.id) + '" title="Drop a file here to attach it"' : '') + '>'
      + '<div class="oj-attach-main"><strong>' + esc(i.title) + '</strong>' + (i.group === 'added' ? ' <span class="oj-chip is-you">Added</span>' : '')
      + (i.description ? '<br><span class="oj-quiet">' + esc(i.description) + '</span>' : '')
      + '<div class="oj-attach-file">' + fileChip(i, editable) + extra + '</div>' + sub + '</div>'
      + '<div class="oj-actions oj-actions-tight oj-attach-acts">' + acts.join('') + '</div></li>';
  }

  /**
   * Stage 2.5 — the returned documentation. The same list as the pack, one
   * slot per document: upload a file, a folder or a ZIP and the portal reads
   * each one, works out which document it is and checks its fillable fields;
   * what it cannot place is listed for the Owner to put in the right slot.
   */
  function returnsPanel(d) { return '<div data-oj-live="returns">' + returnsPanelInner(d) + '</div>'; }
  function returnsPanelInner(d) {
    var P = d.pack; var r = d.record; var c = P.can || d.can; var E = P.email || {};
    var active = (d.returnedDocuments || []).filter(function (x) { return x.status === 'active'; });
    var included = P.items.filter(function (i) { return i.status === 'included'; });
    // Manual onboarding sends nothing out, so read-only policies are left off unless a file was placed on one.
    if (d.manual) included = included.filter(function (i) { return i.employeeReturns || i.group === 'attachment' || active.some(function (x) { return x.packItemId === i.id; }); });
    var unplaced = active.filter(function (x) { return !x.packItemId && (!isBeingRead(x) || !!AGAIN[x.id]); });
    var groups = groupReturns(d, included);
    var beingRead = active.filter(isBeingRead);
    var out = d.manual ? '' : '<div class="oj-sent-banner"><strong>Onboarding Documents Sent</strong>'
      + '<span>Due: ' + esc(fmtDate(E.dueAt)) + '</span>'
      + '<span class="oj-quiet">sent ' + esc(fmtDateTime(E.sentAt)) + ' to ' + esc(E.sentTo || r.applicantEmail || '') + (P.zip ? ' · ' + P.zip.documentCount + ' document(s)' : '') + '</span></div>'
      + '<div class="oj-actions">' + (P.zip ? '<a class="oj-btn" href="' + esc(P.zip.downloadUrl) + '">Download the ZIP that went out</a>' : '')
      + (c.assign && r.status === 'starter_pack_sent' ? btn('Not sent after all', 'OnboardingJourney.packUnmarkSent()', 'oj-btn-quiet') : '') + '</div>';

    var tools = '';
    if (c.review) {
      tools = '<div class="oj-bar-acts oj-droprow" id="oj-returns-documentation" data-drop="returns">'
        + '<span class="oj-quiet oj-bar-hint">' + (d.manual ? 'Drop files here, or' : 'Drop what came back here, or') + '</span>'
        + '<label class="oj-btn oj-btn-primary oj-file">+ Add files<input type="file" multiple accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.txt,.zip" hidden aria-label="Add files or a ZIP" onchange="OnboardingJourney.uploadReturns(this)"></label>'
        + more('the whole list', '<label class="oj-btn oj-file">Add a folder<input type="file" multiple webkitdirectory directory hidden onchange="OnboardingJourney.uploadReturns(this)"></label>'
          + rereadAllButton(d.record.id, active)
          + '<span class="oj-sec-all"><button type="button" class="oj-btn" onclick="OnboardingJourney.foldAll(true)">Hide all sections</button><button type="button" class="oj-btn" onclick="OnboardingJourney.foldAll(false)">Show all sections</button></span>') + '</div>';
    }
    out += '<div class="oj-bar">' + returnsSummary(groups) + tools + '</div>';
    if (c.review && beingRead.length) out += '<p class="oj-reading" role="status"><i class="oj-spin" aria-hidden="true"></i>Reading ' + beingRead.length + (beingRead.length === 1 ? ' document' : ' documents') + '. You can carry on: each one moves to its place below when it is done.</p>';
    out += '<div class="oj-list"><div class="oj-cols" aria-hidden="true"><span>Document</span><span>Status</span></div>';
    var fix = '';
    if (unplaced.length && c.review) {
      // Every document in the pack is a slot, read-only ones included: a statement that came back sits under its own heading.
      var opts = included.filter(function (i) { return !i.itemKind || i.itemKind === 'document'; })
        .map(function (i) { return '<option value="' + esc(i.id) + '">' + esc(i.title) + (i.employeeReturns ? '' : ' (Read only)') + '</option>'; }).join('');
      fix += unplaced.map(function (x) {
        return '<li class="oj-doc" id="oj-loose-' + esc(x.id) + '">' + DOC_ICON + '<div class="oj-doc-main"><strong>' + fileName(x) + '</strong></div>'
          + '<div class="oj-doc-status"><p class="oj-doc-why">Which document is this?</p>'
          + '<div class="oj-doc-place"><select id="oj-place-' + esc(x.id) + '" aria-label="Which document is this?"><option value="">Choose a document</option>' + opts + '</select> '
          + btn('Place it', 'OnboardingJourney.placeReturn(\'' + jsq(x.id) + '\')', 'oj-btn-small') + '</div></div>'
          + '<div class="oj-actions oj-actions-tight oj-doc-acts">'
          + more(x.title || x.fileName, rereadButton(x, c) + btn('Not one of ours', 'OnboardingJourney.archiveReturn(\'' + jsq(x.id) + '\')', 'oj-btn-small oj-btn-quiet')) + '</div></li>';
      }).join('');
    }
    var rowsOf = function (key) { return groups[key].map(function (g) { return returnRow(d, g, c); }).join(''); };
    var nFix = groups.fix.length + (c.review ? unplaced.length : 0);
    out += returnsSection('fix', 'Needs fixing', nFix, fix + rowsOf('fix'));
    out += returnsSection('check', 'To check', groups.check.length, rowsOf('check'));
    var must = groups.wait.filter(function (g) { return g.item.required; }); var may = groups.wait.filter(function (g) { return !g.item.required; });
    out += returnsSection('wait', 'Still waiting for', groups.wait.length, must.map(function (g) { return returnRow(d, g, c); }).join('')
      + (may.length ? (must.length ? '<li class="oj-doc-sub">Only if it applies</li>' : '') + may.map(function (g) { return returnRow(d, g, c); }).join('') : ''));
    out += returnsSection('ok', 'Complete', groups.ok.length, rowsOf('ok'), true);
    if (groups.aside.length) {
      out += returnsSection('aside', 'Not applicable', groups.aside.length, groups.aside.map(function (g) {
        var i = g.item;
        return '<li><span>' + esc(i.title) + (i.verificationNote ? ' <span class="oj-quiet">' + esc(i.verificationNote) + '</span>' : '') + '</span>' + (c.review ? btn('Applies after all', 'OnboardingJourney.itemApplicable(\'' + jsq(i.id) + '\')', 'oj-btn-small oj-btn-quiet') : '') + '</li>';
      }).join(''), true);
    }
    if (groups.readOnly.length) {
      out += returnsSection('read', 'Sent to read, nothing to return', groups.readOnly.length, groups.readOnly.map(function (g) { return '<li><span>' + esc(g.item.title) + '</span></li>'; }).join(''), true);
    }
    return out + '</div>';
  }

  /** Every document is in exactly one place: needs fixing, to check, still to come, complete (or set aside). */
  function groupReturns(d, included) {
    var g = { fix: [], check: [], wait: [], ok: [], aside: [], readOnly: [] };
    var portal = {}; ((d.manual && d.manual.suppliedInPortal) || []).forEach(function (x) { portal[x.id] = x; });
    included.forEach(function (i) {
      if (i.itemKind && i.itemKind !== 'document') return;
      var docs = (d.returnedDocuments || []).filter(function (x) { return x.status === 'active' && x.packItemId === i.id; });
      var row = { item: i, docs: docs, why: [], portal: portal[i.id] || null };
      if (!i.employeeReturns) return void (docs.length ? g.ok : g.readOnly).push(row);
      if (i.progress === 'not_applicable') return void g.aside.push(row);
      row.why = returnWhy(d, i, docs);
      if (docs.some(isBeingRead)) g.check.push(row);
      else if (!docs.length && row.portal) (row.portal.settled ? g.ok : g.check).push(row);
      else if (!docs.length && i.progress !== 'verified' && i.progress !== 'attention') g.wait.push(row);
      else if (row.why.some(function (w) { return w.level === 'fix'; })) g.fix.push(row);
      else if (i.progress === 'verified' && !row.why.length) g.ok.push(row);
      else g.check.push(row);
    });
    return g;
  }

  /** What is wrong with a returned document, or still to be looked at. Each thing once, in a few words. */
  function returnWhy(d, i, docs) {
    var out = []; var verified = i.progress === 'verified';
    var asks = (d.attention || []).filter(function (a) { return a.action && docs.some(function (x) { return x.id === a.action.returnedDocumentId; }); });
    asks.filter(function (a) { return a.kind === 'conflict'; }).forEach(function (a) { out.push({ level: 'fix', text: a.title }); });
    var unsure = asks.filter(function (a) { return a.kind === 'low_confidence'; });
    if (!verified) {
      docs.forEach(function (x) {
        if (isBeingRead(x)) return;
        var noSign = x.signatureStatus === 'missing';
        if (noSign) out.push({ level: 'fix', text: 'No signature' });
        var ck = x.check || {};
        if (ck.status === 'attention') {
          var blanks = (ck.issues || []).map(function (q) { return q.message; }).filter(function (m) { return m && !(noSign && /signature/i.test(m)); });
          if (blanks.length) out.push({ level: 'fix', text: blanks.length === 1 ? blanks[0] : blanks.length + ' details not present or not read', list: blanks.length > 1 ? blanks : null });
        } else if (ck.status === 'unreadable') out.push({ level: 'check', text: 'The portal could not read it: check it by eye' });
      });
      var reason = i.progress === 'attention' ? String(i.attentionReason || 'Needs a look') : '';
      if (/^Received/.test(reason)) { if (!out.length) out.push({ level: 'check', text: reason.replace(/^Received(, but| —) /, '').replace(/^./, function (m) { return m.toUpperCase(); }) }); }
      else if (reason && !/^Blank fields/.test(reason)) out.push({ level: 'fix', text: reason });
      if ((d.attention || []).some(function (a) { return a.kind === 'register_check' && a.action && a.action.packItemId === i.id; })) out.push({ level: 'check', text: 'Confirm it on the issuing register, then verify' });
    }
    if (!verified && docs.length && !out.length && !unsure.length) out.push({ level: 'check', text: 'Look at it, then verify' });
    if (unsure.length) {
      out.push({ level: 'check', text: unsure.length === 1 ? '1 detail to confirm' : unsure.length + ' details to confirm', list: unsure.map(function (a) { return a.title.replace(/ needs a check$/, ''); }) });
    }
    return out;
  }

  /** How many of the documents they must return are finished. The sections below carry their own counts, optional ones included. */
  function returnsSummary(g) {
    var due = g.fix.concat(g.check, g.wait, g.ok).filter(function (x) { return x.item.required && x.item.employeeReturns; });
    var done = g.ok.filter(function (x) { return x.item.required && x.item.employeeReturns; }).length;
    var extra = g.ok.length - done;
    return meter('Required documents complete', done, due.length) + (extra ? '<p class="oj-quiet oj-meter-more">' + extra + (extra === 1 ? ' optional document is' : ' optional documents are') + ' complete too.</p>' : '');
  }
  function returnsSection(key, title, n, rows, folded) { return n ? sectionShell(key, title, n, '<ul>' + rows + '</ul>', folded) : ''; }
  /** What the person minimised or opened on this record: kept while they work, and through every redraw. */
  var FOLDS = {};
  function isShut(key, folded) { var f = (FOLDS[S.recordId] || {})[key]; return f === undefined ? !!folded : f; }
  function sectionShell(key, title, n, inner, folded) {
    var shut = isShut(key, folded);
    return '<section class="oj-sec is-' + key + (shut ? ' is-shut' : '') + '" id="oj-sec-' + key + '" aria-label="' + esc(title) + '"><h3><button type="button" class="oj-sec-btn" aria-expanded="' + !shut + '" aria-controls="oj-sec-in-' + key + '" onclick="OnboardingJourney.foldSection(\'' + key + '\')">'
      + '<span class="oj-sec-t">' + esc(title) + '</span><span class="oj-sec-n">' + n + '</span><span class="oj-sec-act">' + (shut ? 'Show' : 'Hide') + '</span></button></h3>'
      + '<div class="oj-sec-in" id="oj-sec-in-' + key + '"' + (shut ? ' hidden' : '') + '>' + inner + '</div></section>';
  }
  function setFold(el, shut) {
    var key = el.id.replace('oj-sec-', ''); var f = FOLDS[S.recordId] = FOLDS[S.recordId] || {}; f[key] = shut;
    el.classList.toggle('is-shut', shut);
    el.querySelector('.oj-sec-in').hidden = shut;
    el.querySelector('.oj-sec-btn').setAttribute('aria-expanded', String(!shut));
    el.querySelector('.oj-sec-act').textContent = shut ? 'Show' : 'Hide';
  }
  function foldSection(key) { var el = doc.getElementById('oj-sec-' + key); if (el) setFold(el, !el.classList.contains('is-shut')); }
  function foldAll(shut) { Array.prototype.forEach.call(doc.querySelectorAll('#oj-view .oj-sec'), function (el) { setFold(el, shut); }); }

  /**
   * Re-read answers the press itself: the button turns into a turning wheel at
   * once, in the same spot, and only then is the server asked.
   * AGAIN: a document id (or a record id, for everything) → 'asking' until the
   * server has answered, then 'reading' until it has been read.
   */
  var AGAIN = {};
  function isBeingRead(x) { return !!x.reading || AGAIN[x.id] === 'asking'; }
  function rereadControl(id, busy, label, busyLabel, onclick, cls) {
    return '<button type="button" class="oj-btn ' + cls + (busy ? ' is-working' : '') + '" data-oj-reread="' + esc(id) + '"' + (busy ? ' disabled aria-busy="true"' : '') + ' onclick="' + onclick + '">'
      + (busy ? '<i class="oj-spin" aria-hidden="true"></i> ' + busyLabel : label) + '</button>';
  }
  function rereadButton(x, c) { return c.review ? rereadControl(x.id, isBeingRead(x), 'Re-read', 'Reading…', 'OnboardingJourney.rereadReturn(\'' + jsq(x.id) + '\')', 'oj-btn-small oj-btn-quiet') : ''; }
  function rereadAllButton(recordId, active) {
    var busy = AGAIN[recordId] === 'asking' || (!!AGAIN[recordId] && active.some(isBeingRead));
    return active.length ? rereadControl(recordId, busy, 'Re-read everything', 'Reading everything…', 'OnboardingJourney.processReturns()', 'oj-btn-quiet') : '';
  }
  /** Redraw only the Re-read buttons, where they stand: nothing else on the page moves. */
  function paintReread() {
    var pane = doc.getElementById('oj-view'); var d = S.record; if (!pane || !d || !d.record) return;
    var active = (d.returnedDocuments || []).filter(function (x) { return x.status === 'active'; });
    Array.prototype.forEach.call(pane.querySelectorAll('[data-oj-reread]'), function (b) {
      var id = b.getAttribute('data-oj-reread'); var x = active.filter(function (a) { return a.id === id; })[0];
      if (x) b.outerHTML = rereadButton(x, { review: true });
      else if (id === d.record.id) b.outerHTML = rereadAllButton(id, active);
    });
  }

  /** Everything that is not the next step: in a menu behind "…". The name keeps each one apart for a screen reader, and through a redraw. */
  function more(name, inner) { return inner ? '<details class="oj-rowmore"><summary class="oj-btn oj-btn-small oj-btn-quiet" title="More actions"><span aria-hidden="true">…</span><span class="oj-sr">More for ' + esc(name) + '</span></summary><div class="oj-rowmore-in">' + inner + '</div></details>' : ''; }
  var DOC_ICON = '<svg class="oj-doc-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>';
  /** A file's name opens it. */
  function fileName(x) {
    var n = esc(x.title || x.fileName);
    return x.previewKind ? '<button type="button" class="oj-open" title="Open" onclick="OnboardingJourney.previewReturn(\'' + jsq(x.id) + '\')">' + n + '</button>'
      : '<a class="oj-open" title="Download" href="' + esc(x.downloadUrl) + '">' + n + '</a>';
  }
  /** The Owner looked it up on the issuing register: offered where there is one, never asked for. */
  function needsRegister(d, itemId) { return (d.attention || []).some(function (a) { return a.kind === 'register_check' && a.action && a.action.packItemId === itemId; }); }

  /** One document: its name, its file, what is wrong in plain words, and what can be done. */
  function returnRow(d, g, c) {
    var i = g.item; var docs = g.docs; var id = jsq(i.id);
    var reading = docs.some(isBeingRead);
    // With something to settle, the next step is to open it; with nothing, it is to verify.
    var deciding = i.employeeReturns && docs.length && !reading && i.progress !== 'verified' && c.verify;
    var first = docs.filter(function (x) { return x.previewKind && (x.signatureStatus === 'missing' || (x.check && x.check.status !== 'ok') || (d.attention || []).some(function (a) { return a.action && a.action.returnedDocumentId === x.id; })); })[0] || docs.filter(function (x) { return x.previewKind; })[0];
    var unsettled = g.why.some(function (w) { return w.level === 'fix' || w.list || w.text !== 'Look at it, then verify'; });
    var checking = deciding && unsettled && first;
    // One file: everything about it is in the row's own menu.
    var fileActs = function (x) { return rereadButton(x, c); };
    var takeOut = function (x) { return c.review ? '<button type="button" class="oj-file-x" title="Not this one: take it out" aria-label="Not this one: take ' + esc(x.title || x.fileName) + ' out of ' + esc(i.title) + '" onclick="OnboardingJourney.unplaceReturn(\'' + jsq(x.id) + '\')">×</button>' : ''; };
    var sending = UP.items.filter(function (u) { return u.packItemId === i.id && u.recordId === S.recordId && uploadBusy(u) && !docs.length; })[0];
    var main = '<strong>' + esc(i.title) + '</strong>' + (i.code === 'PACK_NEW_EMPLOYEE_DETAILS' ? ' <span class="oj-quiet">includes bank details</span>' : '');
    if (g.portal && !docs.length) main += '<p class="oj-quiet">They supplied this in the portal.</p>';
    if (sending) main += '<p class="oj-reading" role="status"><i class="oj-spin" aria-hidden="true"></i>Uploading ' + esc(sending.name) + '</p>';
    if (docs.length) {
      main += '<ul class="oj-return-files">' + docs.map(function (x) {
        return '<li><span class="oj-doc-file">' + fileName(x) + '</span>' + takeOut(x) + (isBeingRead(x) ? ' <span class="oj-quiet"><i class="oj-spin" aria-hidden="true"></i> reading</span>' : '') + ' '
          + (c.review && !(deciding && docs.length === 1) ? more(x.title || x.fileName, fileActs(x)) : '') + '</li>';
      }).join('') + '</ul>';
    }
    // Status: what is wrong or still to do, in plain words.
    var status;
    if (reading) status = '<span class="oj-quiet">Reading</span>';
    else if (g.why.length) {
      status = '<ul class="oj-doc-whys">' + g.why.map(function (w) {
        return '<li class="is-' + w.level + '">' + (w.list ? '<details><summary>' + esc(w.text) + '<span class="oj-sr"> on ' + esc(i.title) + '</span></summary><ul>' + w.list.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></details>' : esc(w.text)) + '</li>';
      }).join('') + '</ul>';
    } else if (i.progress === 'verified' || (g.portal && g.portal.settled)) status = '<span class="oj-quiet">Complete</span>';
    else if (g.portal) status = '<span class="oj-quiet">To check</span>';
    else status = docs.length ? '<span class="oj-quiet">Received</span>' : '<span class="oj-quiet">Not received</span>';
    if (i.verificationNote && i.progress === 'verified' && i.verificationMode !== 'auto') main += '<p class="oj-quiet">' + esc(i.verificationNote) + '</p>';
    var acts = [];
    if (i.employeeReturns && c.review && !docs.length && i.progress !== 'verified') {
      acts.push('<label class="oj-btn oj-btn-small oj-file' + (sending ? ' is-off' : '') + '">Upload<input type="file" multiple accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.txt" hidden' + (sending ? ' disabled' : '') + ' aria-label="Upload ' + esc(i.title) + '" onchange="OnboardingJourney.uploadReturns(this, \'' + id + '\')"></label>');
      if (i.canSetAside !== false && !sending) acts.push(more(i.title, btn('Not applicable', 'OnboardingJourney.itemNotApplicable(\'' + id + '\')', 'oj-btn-small oj-btn-quiet')));
    }
    if (deciding) {
      var verify = btn('Verify', 'OnboardingJourney.verifyItem(\'' + id + '\')', 'oj-btn-small');
      if (checking) acts.push(btn('Check it', 'OnboardingJourney.previewReturn(\'' + jsq(first.id) + '\')', 'oj-btn-small')); else acts.push(verify);
      acts.push(more(i.title, (checking ? verify : '') + (needsRegister(d, i.id) ? btn('Checked on the register', 'OnboardingJourney.registerChecked(\'' + id + '\')', 'oj-btn-small') : '') + (c.review && docs.length === 1 ? fileActs(docs[0]) : '')));
    }
    return '<li class="oj-doc" id="oj-slot-' + esc(i.id) + '">' + DOC_ICON + '<div class="oj-doc-main">' + main + '</div><div class="oj-doc-status">' + status + '</div>'
      + (acts.length ? '<div class="oj-actions oj-actions-tight oj-doc-acts">' + acts.join('') + '</div>' : '') + '</li>';
  }

  /**
   * Returned documents, for either phase: one drop zone for files, a folder or
   * a ZIP; what came back and what it was matched to; what is still to come.
   */
  function returnsBlock(d, P, phase, sent) {
    var active = (d.returnedDocuments || []).filter(function (x) { return x.status === 'active'; });
    var expected = P.items.filter(function (i) { return i.status === 'included' && i.itemKind === 'document' && i.employeeReturns; });
    var pending = expected.filter(function (i) { return i.progress === 'awaiting_return'; });
    var unrecognised = active.filter(function (x) { return x.matchStatus === 'unrecognised'; });
    var out = '<div class="oj-returns oj-droprow" id="oj-returns-' + esc(phase) + '" data-drop="returns"><strong>Returned documents</strong>'
      + '<div class="oj-actions">'
      + '<label class="oj-btn oj-btn-primary oj-file">Upload returned documents<input type="file" multiple accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.txt,.zip" hidden onchange="OnboardingJourney.uploadReturns(this)"></label>'
      + '<label class="oj-btn oj-file">Upload a folder<input type="file" multiple webkitdirectory directory hidden onchange="OnboardingJourney.uploadReturns(this)"></label>'
      + rereadAllButton(d.record.id, active) + '</div>';
    if (active.length) {
      out += '<ul class="oj-returns-list">' + active.map(function (x) {
        var item = P.items.filter(function (i) { return i.id === x.packItemId; })[0];
        return '<li><span>' + esc(x.title || x.fileName) + '</span> <span class="oj-quiet">' + (isBeingRead(x) ? '<i class="oj-spin" aria-hidden="true"></i> reading…' : item ? '→ ' + esc(item.title) : x.matchStatus === 'unrecognised' ? '<span class="oj-warn">not recognised — name it under Requires Your Attention</span>' : 'reading…') + (x.signatureStatus === 'missing' ? ' · <span class="oj-warn">no signature</span>' : '') + (x.check && x.check.status === 'attention' ? ' · <span class="oj-warn">' + esc(x.checkSummary || 'blank fields') + '</span>' : x.check && x.check.status === 'unreadable' ? ' · <span class="oj-quiet">' + esc(x.checkSummary) + '</span>' : x.check && x.check.status === 'ok' ? ' · ' + esc(x.checkSummary) : '') + '</span> '
          + (x.previewKind ? btn('View', 'OnboardingJourney.previewReturn(\'' + jsq(x.id) + '\')', 'oj-btn-small') : '<a class="oj-btn oj-btn-small" href="' + esc(x.downloadUrl) + '">Download</a>') + rereadButton(x, c) + '</li>';
      }).join('') + '</ul>';
    }
    if (expected.length) {
      out += '<p class="oj-returns-pending">' + (pending.length
        ? '<strong>Still to come back (' + pending.length + ' of ' + expected.length + '):</strong> ' + esc(pending.map(function (i) { return i.title; }).join(' · '))
        : '<strong>Everything expected has come back.</strong>' + (unrecognised.length ? ' ' + unrecognised.length + ' file(s) still need naming.' : '')) + '</p>';
    }
    return out + '</div>';
  }

  /** The pack table for either phase. */
  function packTable(d, P, phase) {
    var r = d.record; var c = P.can || d.can; var out = '';
    var editable = P.editable && c.assign;
    var sent = !!P.sent;
    var included = P.items.filter(function (i) { return i.status === 'included'; });
    var removed = P.items.filter(function (i) { return i.status !== 'included'; });
    var grouped = groupPackItems(included); var groups = grouped.groups;
    // While the pack is editable every section of this phase is shown, empty ones
    // included, so there is always somewhere to drop a file for it. Identity,
    // professional and screening headings only appear when something still sits there.
    var phaseSections = PHASE_ORDER[phase] || [];
    var order = sectionOrder(phase).filter(function (k) { return groups[k] || (editable && phaseSections.indexOf(k) >= 0); });

    out += '<div class="oj-pack-head"><div><strong>' + included.length + ' items in the ' + (phase === 'induction' ? 'induction' : 'documentation') + ' pack</strong></div>'
      + (editable ? '<div class="oj-actions">' + btn('+ Add document', 'OnboardingJourney.packAddOpen(\'' + phase + '\')') + btn('Restore defaults', 'OnboardingJourney.packRestoreDefaults(\'' + phase + '\')', 'oj-btn-quiet') + '</div>' : '') + '</div>';

    if (c.review && phase !== 'induction') out += returnsBlock(d, P, phase, sent);
    out += '<div class="oj-table-wrap"><table class="oj-pack"><thead><tr><th>Document</th>' + (sent ? '<th>Status</th>' : '') + '<th>File</th><th></th></tr></thead><tbody>';
    order.forEach(function (k) {
      out += '<tr class="oj-pack-section' + (editable ? ' oj-droprow' : '') + '"' + (editable ? ' data-drop="section:' + esc(phase) + ':' + esc(k) + '" title="Drop one or more files here to add them to this section"' : '') + '><td colspan="7"><div class="oj-section-bar"><span>' + esc(SECTION_LABELS[k] || titleCase(k)) + '</span>'
        + (editable ? '<span class="oj-section-attach">' + btn('+ Add document', 'OnboardingJourney.packAddOpen(\'' + phase + '\', \'' + jsq(k) + '\')', 'oj-btn-small oj-btn-quiet') + '</span>' : '')
        + '</div></td></tr>';
      (groups[k] || []).forEach(function (i) { out += packRow(i, editable, sent); var kids = grouped.children[i.code] || []; if (kids.length) { out += subheadRow(i, 7); kids.forEach(function (c) { out += packRow(c, editable, sent, true); }); } });
      if (!groups[k] && editable) out += '<tr class="oj-pack-empty oj-droprow" data-drop="section:' + esc(phase) + ':' + esc(k) + '"><td colspan="7">Nothing here yet — drop files here to add them, or press + Add document.</td></tr>';
    });
    out += '</tbody></table></div>';
    // Removed documents are not listed here — a stale entry is noise on the working pack. Restore defaults brings the defaults back.
    out += '<div id="oj-pack-add-' + phase + '" hidden></div>';
    return out;
  }

  /** Email 2 editor (Phase 2). */
  function packEmailEditor(d, P, phase) {
    var r = d.record; var c = P.can || d.can; var out = '';
    var E = P.email || {}; var drafted = !!E.draftId;
    out += '<div class="oj-step is-active" id="oj-pack-email"><div class="oj-step-head"><span class="oj-step-n">✉</span><strong>Onboarding email — to ' + esc(r.applicantEmail || '') + '</strong>'
      + (drafted ? '<span class="oj-chip is-you">Draft in Outlook</span>' : '') + '</div>';
    if (c.assign) {
      out += '<div class="oj-field"><label for="oj-pe-subject">Subject</label><input id="oj-pe-subject" type="text" maxlength="250" value="' + esc(E.subject || '') + '"></div>'
        + '<div class="oj-field"><label for="oj-pe-body">Message</label>' + emailToolbar('oj-pe-body') + '<textarea id="oj-pe-body" rows="16" onkeydown="OnboardingJourney.emailKey(event)">' + esc(E.body || '') + '</textarea>'
        + '</div>'
        + (P.counts && P.counts.missingFiles ? '<div class="ob-note is-warn">' + P.counts.missingFiles + ' document(s) below have no file yet. Attach a file for each before the email can be prepared or sent.</div>' : '')
        + '<div class="oj-actions">'
        + (E.outlook && !E.outlook.available
          ? btn('Open in my mail app — with the ZIP downloaded', 'OnboardingJourney.openInMailApp(\'pe\', \'/api/onboarding/journey/records/' + jsq(r.id) + '/pack/zip\')', 'oj-btn-primary')
            + btn('Prepare the Outlook draft', 'OnboardingJourney.packCreateDraft()')
          : btn(drafted ? 'Prepare a fresh Outlook draft' : 'Prepare Onboarding Email — create the Outlook draft with the ZIP attached', 'OnboardingJourney.packCreateDraft()', 'oj-btn-primary')
            + btn('Open in my mail app instead', 'OnboardingJourney.openInMailApp(\'pe\', \'/api/onboarding/journey/records/' + jsq(r.id) + '/pack/zip\')'))
        + btn('Preview the email', 'OnboardingJourney.previewEmail(\'pe\')')
        + btn('Save the wording', 'OnboardingJourney.packSaveEmail()')
        + btn('Reset to the template', 'OnboardingJourney.packResetEmail()', 'oj-btn-quiet')
        + '<a class="oj-btn" href="/api/onboarding/journey/records/' + esc(r.id) + '/pack/zip">Download the ZIP</a>'
        + '</div>';
      if (drafted) {
        out += '<div class="ob-note is-info"><strong>Your draft is in Outlook</strong>' + (E.draftedAt ? ' (created ' + esc(fmtDateTime(E.draftedAt)) + ')' : '') + ' with '
          + (P.zip ? P.zip.documentCount + ' document(s) attached' : 'the pack attached') + '. Due date in the email: ' + esc(fmtDate(E.dueAt)) + '. Read it over and press Send there, then mark it as sent.'
          + (P.zip && P.zip.omissions && P.zip.omissions.length ? '<br><span class="oj-warn">Left out (no file): ' + esc(P.zip.omissions.map(function (o) { return o.title; }).join(', ')) + '</span>' : '')
          + '<div class="oj-actions">'
          + (E.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(E.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '')
          + btn('I have sent it — mark as sent', 'OnboardingJourney.packMarkSent()', 'oj-btn-primary')
          + '</div></div>';
      } else {
        out += '<div class="oj-actions oj-actions-sent">' + btn('Mark as sent — I sent it another way', 'OnboardingJourney.packMarkSent()') + '</div>';
      }
    }
    out += '</div>';
    return out;
  }

  var PROGRESS_LABELS = { awaiting_return: 'Awaiting return', received: 'Received', verified: 'Complete', attention: 'Needs attention', sent: 'Sent', awaiting: 'Pending', not_applicable: 'Not applicable', 'n/a': '—', removed: 'Removed' };
  function progressChip(i) {
    var cls = i.progress === 'verified' ? 'is-done' : i.progress === 'received' ? 'is-employee' : i.progress === 'attention' ? 'is-danger' : i.progress === 'awaiting_return' ? 'is-you' : 'is-quiet';
    return '<span class="oj-chip ' + cls + '">' + esc(PROGRESS_LABELS[i.progress] || titleCase(i.progress)) + '</span>' + (i.verificationMode === 'auto' && i.progress === 'verified' ? '<br><span class="oj-quiet">by the portal</span>' : '');
  }

  function packRow(i, editable, sent, sub) {
    var f = i.file || {};
    var fileCell;
    if (i.itemKind && i.itemKind !== 'document') {
      fileCell = '<span class="oj-quiet">' + (i.itemKind === 'account' ? 'Follows the internal set-up task' : i.itemKind === 'training' ? 'Follows the induction walkthrough task' : 'Tracked') + '</span>';
    } else if (f.previewUrl) {
      fileCell = '<span class="oj-chip ' + (f.source === 'own' ? 'is-you' : 'is-quiet') + '">' + (f.source === 'own' ? 'Your copy' : f.source === 'body' ? 'Text' : 'Library') + '</span> <span class="oj-quiet">' + esc(f.fileName || '') + '</span>'
        + (editable ? '<button type="button" class="oj-file-x" title="' + (f.source === 'own' ? 'Remove this file now' : 'This is the library copy — × takes the document out of this pack') + '" aria-label="Remove" onclick="OnboardingJourney.packRemoveFileNow(\'' + jsq(i.id) + '\')">×</button>' : '');
    } else if (!i.sendsDocument) {
      fileCell = '<span class="oj-quiet">Employee supplies their own</span>';
    } else if (f.source === 'link' && i.officialSourceUrl) {
      fileCell = '<span class="oj-warn">No file</span> <a href="' + esc(i.officialSourceUrl) + '" target="_blank" rel="noopener" class="oj-quiet">official source ↗</a>';
    } else {
      fileCell = '<span class="oj-warn">No file yet</span>';
    }
    var atts = (i.attachments || []);
    if (atts.length) {
      fileCell += '<ul class="oj-atts">' + atts.map(function (a) {
        return '<li class="oj-att"><a href="' + esc(a.previewUrl) + '" title="Preview" onclick="event.preventDefault(); OnboardingJourney.packPreviewAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\')">' + esc(a.fileName) + '</a>'
          + (editable ? ' <button type="button" class="oj-btn oj-btn-small oj-btn-quiet" title="Rename this attachment" onclick="OnboardingJourney.packRenameAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\', \'' + jsq(a.fileName) + '\')">Edit</button>' : '')
        + (editable ? '<button type="button" class="oj-file-x" title="Remove this attachment now" aria-label="Remove ' + esc(a.fileName) + '" onclick="OnboardingJourney.packRemoveAttachment(\'' + jsq(i.id) + '\', \'' + jsq(a.id) + '\')">×</button>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    var acts = [];
    if (f.previewUrl) acts.push(btn('Preview', 'OnboardingJourney.packPreview(\'' + jsq(i.id) + '\')', 'oj-btn-small'));
    if (f.downloadUrl) acts.push('<a class="oj-btn oj-btn-small" href="' + esc(f.downloadUrl) + '">Download</a>');
    if (editable) {
      acts.push('<label class="oj-btn oj-btn-small oj-file">' + (f.previewUrl ? 'Replace' : 'Attach a file') + '<input type="file" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg" hidden onchange="OnboardingJourney.packUploadFile(\'' + jsq(i.id) + '\', this)"></label>');
      if (!i.itemKind || i.itemKind === 'document') acts.push(addFilesButton(i.id));
      if (f.source === 'own' && i.library) acts.push(btn('Use library copy', 'OnboardingJourney.packRevertFile(\'' + jsq(i.id) + '\')', 'oj-btn-small oj-btn-quiet'));
      if (f.previewUrl && !f.placeholder && (f.source === 'own' || f.source === 'library')) acts.push(btn('Edit', 'OnboardingJourney.packRenameFile(\'' + jsq(i.id) + '\',\'' + jsq(f.fileName || '') + '\')', 'oj-btn-small oj-btn-quiet'));
      acts.push(btn('Rename', 'OnboardingJourney.packRename(\'' + jsq(i.id) + '\',\'' + jsq(i.title) + '\')', 'oj-btn-small oj-btn-quiet'));
      acts.push(btn('Remove', 'OnboardingJourney.packItem(\'' + jsq(i.id) + '\',\'remove\')', 'oj-btn-small oj-btn-quiet'));
    }
    // What the portal expects of this item, in words — the flags themselves
    // are the package's defaults and are not toggled per record.
    var expects = [];
    if (i.itemKind === 'document') {
      if (i.employeeReturns) expects.push(i.required ? 'comes back, required' : 'comes back if provided');
      else if (i.sendsDocument) expects.push('Read only');
      if (i.employeeReturns && i.requiresVerification) expects.push('checked by us');
    }
    var droppable = editable && (!i.itemKind || i.itemKind === 'document');
    return '<tr class="oj-pack-row' + (sub ? ' oj-pack-sub' : '') + (i.origin === 'added' ? ' is-added' : '') + (droppable ? ' oj-droprow' : '') + '"' + (droppable ? ' data-drop="pack:' + esc(i.id) + '" title="Drop a file here to attach it"' : '') + '>'
      + '<td><strong>' + esc(i.title) + '</strong>' + (i.origin === 'added' ? ' <span class="oj-chip is-you">Added</span>' : '') + (i.description ? '<br><span class="oj-quiet">' + esc(i.description) + '</span>' : '') + (expects.length ? '<br><span class="oj-quiet">' + esc(expects.join(' · ')) + '</span>' : '') + '</td>'
      + (sent ? '<td>' + progressChip(i) + (i.progress === 'received' && i.requiresVerification && S.record && S.record.can && S.record.can.verify ? '<div class="oj-actions oj-actions-tight">' + btn('Verify', 'OnboardingJourney.verifyItem(\'' + jsq(i.id) + '\')', 'oj-btn-small') + '</div>' : '') + '</td>' : '')
      + '<td>' + fileCell + '</td>'
      + '<td><div class="oj-actions oj-actions-tight">' + acts.join('') + '</div></td>'
      + '</tr>';
  }

  function meter(label, done, total) {
    done = done || 0; total = total || 0;
    var pct = total === 0 ? 100 : Math.round((done / total) * 100);
    return '<div class="oj-meter"><div class="oj-meter-l"><strong>' + esc(label) + '</strong><span>' + done + ' of ' + total + '</span></div>'
      + '<div class="oj-meter-bar" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + pct + '%"></span></div></div>';
  }

  // ── Stage 3 panel ─────────────────────────────────────────────────────────


  /** What is being typed on the checklist, kept through every redraw: a new item, or a task's notes. */
  var DRAFTS = {};
  function draft(k) { return (DRAFTS[S.recordId] || {})[k]; }
  function taskDraft(k, v) { var f = DRAFTS[S.recordId] = DRAFTS[S.recordId] || {}; if (v === undefined) delete f[k]; else f[k] = v; }
  function taskNotes(t, canEdit) {
    var k = 'notes-' + t.code; var typing = draft(k); var q = jsq(t.code);
    if (canEdit && typing !== undefined) {
      return '<div class="oj-task-notes is-open"><label for="oj-tn-' + esc(t.code) + '">Notes and details <span class="oj-quiet">seen by the practice, not the starter</span></label>'
        + '<textarea id="oj-tn-' + esc(t.code) + '" rows="3" maxlength="4000" data-oj-draft data-oj-k="' + esc(k) + '" oninput="OnboardingJourney.taskDraft(\'' + jsq(k) + '\', this.value)">\n' + esc(typing) + '</textarea>'
        + '<div class="oj-actions oj-actions-tight"><button type="button" class="oj-btn oj-btn-small oj-btn-primary" onclick="OnboardingJourney.saveTaskNotes(\'' + q + '\')">Save notes</button>'
        + '<button type="button" class="oj-btn oj-btn-small oj-btn-quiet" onclick="OnboardingJourney.closeTaskNotes(\'' + q + '\')">Cancel</button></div></div>';
    }
    return t.notes ? '<div class="oj-task-notes"><p>' + esc(t.notes) + '</p></div>' : '';
  }
  function notesButton(t) {
    return '<button type="button" class="oj-btn oj-btn-small" data-oj-k="open-' + esc(t.code) + '" aria-label="' + (t.notes ? 'Edit notes: ' : 'Add notes: ') + esc(t.title) + '" onclick="OnboardingJourney.openTaskNotes(\'' + jsq(t.code) + '\')">' + (t.notes ? 'Edit notes' : '+ Add notes') + '</button>';
  }

  function inductionPanel(d) {
    var st = d.journey.stages[2];
    if (st.state === 'pending') return '';
    var c = d.can;
    var staff = [['', 'Unassigned']].concat(((S.options && S.options.staff) || []).map(function (u) { return [u.id, u.name]; }));
    var ready = d.tasks.filter(function (t) { return t.status === 'done' || t.status === 'skipped'; }).length;
    var body = '';
    if (d.tasks.length) {
      body += '<div data-oj-setup><div class="oj-tasks-head"><span class="oj-tasks-count">' + ready + ' of ' + d.tasks.length + ' ready</span>'
        + '<span class="oj-meter-bar oj-tasks-bar"><span style="width:' + Math.round(ready / d.tasks.length * 100) + '%"></span></span></div>';
      body += '<ul class="oj-tasks">' + d.tasks.map(function (t) {
        var open = t.status === 'pending' || t.status === 'in_progress' || t.status === 'failed';
        var tone = t.status === 'done' ? 'done' : t.status === 'skipped' ? 'skipped' : t.status === 'failed' || t.overdue ? 'danger' : t.automation ? 'portal' : 'open';
        var icon = t.status === 'done' ? '✓' : t.status === 'skipped' ? '–' : t.status === 'failed' ? '!' : t.automation ? '▶' : '';
        var acts = c.review && draft('notes-' + t.code) === undefined ? [notesButton(t)] : [];
        // Manual tasks are ticked and unticked; only the portal's own action keeps a button.
        var tickable = c.review && t.automation !== 'activate_portal_access';
        if (t.automation === 'activate_portal_access' && open && c.activate) {
          // Owner decision 2: pressable only when everything required is done.
          var ready = !d.activation || d.activation.ok;
          acts.push('<button type="button" class="oj-btn oj-btn-primary oj-btn-small" onclick="OnboardingJourney.runTask(\'' + jsq(t.code) + '\')"'
            + (ready ? '' : ' disabled aria-disabled="true" title="' + esc((d.activation.blockers || []).length + ' item(s) outstanding — see Induction & activation') + '"') + '>Activate</button>');
        }
        var lead = tickable
          ? '<label class="oj-task-check" title="' + (t.status === 'done' ? 'Untick to reopen' : 'Tick when done') + '"><input type="checkbox"' + (t.status === 'done' ? ' checked' : '') + ' aria-label="' + esc(t.title) + ' done" data-oj-k="tick-' + esc(t.code) + '" onchange="OnboardingJourney.task(\'' + jsq(t.code) + '\', this.checked ? \'complete\' : \'reopen\')"><span class="oj-task-dot">' + icon + '</span></label>'
          : '<span class="oj-task-dot" aria-hidden="true">' + icon + '</span>';
        // One line of facts: who, when. Editable in place while the task is open.
        var meta = [];
        if (t.automation) meta.push('<span class="oj-task-portal">Portal does this</span>');
        if (open && c.review && !t.automation) {
          meta.push('<label class="oj-task-ctl" title="Assign to"><select onchange="OnboardingJourney.assignTask(\'' + jsq(t.code) + '\', this.value)">' + staff.map(function (s) {
            return '<option value="' + esc(s[0]) + '"' + (String(s[0]) === String(t.assigneeUserId || '') ? ' selected' : '') + '>' + esc(s[1]) + '</option>';
          }).join('') + '</select></label>');
          meta.push('<label class="oj-task-ctl' + (t.overdue ? ' is-overdue' : '') + '" title="Due date">' + (t.overdue ? 'Overdue ' : 'Due ') + '<input type="date" value="' + esc(isoDate(t.dueAt)) + '" onchange="OnboardingJourney.assignTask(\'' + jsq(t.code) + '\', null, this.value)"></label>');
        } else {
          if (t.assigneeName && open) meta.push(esc(t.assigneeName));
          if (open && t.dueAt) meta.push('<span' + (t.overdue ? ' class="oj-warn"' : '') + '>' + (t.overdue ? 'overdue ' : 'due ') + esc(fmtDate(t.dueAt)) + '</span>');
          if (t.completedAt) meta.push((t.status === 'skipped' ? 'skipped ' : 'done ') + esc(fmtDate(t.completedAt)) + (t.completedByName ? ' by ' + esc(t.completedByName) : ''));
        }
        if (t.note) meta.push('<span class="oj-task-note" title="' + esc(t.note) + '">' + esc(t.note) + '</span>');
        if (tickable && open) meta.push('<button type="button" class="oj-task-link" onclick="OnboardingJourney.task(\'' + jsq(t.code) + '\',\'skip\')">skip — not needed</button>');
        if (tickable && t.status === 'skipped') meta.push('<button type="button" class="oj-task-link" onclick="OnboardingJourney.task(\'' + jsq(t.code) + '\',\'reopen\')">reopen</button>');
        if (c.review && t.own) meta.push('<button type="button" class="oj-task-link" onclick="OnboardingJourney.removeTask(\'' + jsq(t.code) + '\')">remove</button>');
        return '<li class="oj-task is-' + tone + '" id="oj-task-' + esc(t.code) + '">'
          + lead
          + '<div class="oj-task-main"><span class="oj-task-title" title="' + esc(t.description || '') + '">' + esc(t.title) + '</span>'
          + (meta.length ? '<span class="oj-task-meta">' + meta.join('<span class="oj-task-sep">·</span>') + '</span>' : '')
          + taskNotes(t, c.review) + '</div>'
          + '<div class="oj-task-acts">' + acts.join('') + '</div>'
          + '</li>';
      }).join('') + '</ul>';
      if (c.review && ['completed', 'cancelled', 'archived'].indexOf(d.record.status) < 0) {
        body += '<form class="oj-task-add" onsubmit="return OnboardingJourney.addTask(event)"><label for="oj-task-new">Add your own item</label>'
          + '<input id="oj-task-new" type="text" maxlength="200" autocomplete="off" placeholder="For example: order a uniform" data-oj-draft data-oj-k="new" value="' + esc(draft('new') || '') + '" oninput="OnboardingJourney.taskDraft(\'new\', this.value)">'
          + '<button type="submit" class="oj-btn oj-btn-primary">Add item</button></form>';
      }
      body += '</div>';
    } else {
      body = '<p class="oj-quiet">The checklist is being generated.</p>';
    }
    return stagePanel('⚙', 'Internal Setup', st, body);
  }

  /** Payroll Setup — confirm, do not retype. */
  function payrollPanel(d) {
    if (!d.payroll) return '';
    return payrollPanelFull(d);
  }

  /** The Xero states as chips. Verified is done; anything needing a person is "you". */
  function xeroStateClass(state) {
    if (state === 'SYNCED') return 'is-done';
    if (state === 'SYNC_IN_PROGRESS') return 'is-employee';
    if (['ADMIN_REVIEW', 'APPROVED_FOR_XERO', 'POSSIBLE_DUPLICATE', 'MANUAL_XERO_ACTION_REQUIRED', 'SYNC_FAILED_ACTION_REQUIRED', 'CHANGES_REQUESTED'].indexOf(state) >= 0) return 'is-you';
    if (state === 'SYNC_FAILED_RETRYABLE') return 'is-danger';
    return 'is-quiet';
  }

  function optionList(items, selectedId, labelFn) {
    return '<option value="">— choose —</option>' + (items || []).map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === selectedId ? ' selected' : '') + '>' + esc(labelFn ? labelFn(x) : x.name) + '</option>';
    }).join('');
  }

  /** The Owner's employment and pay configuration, edited in place. */
  function payrollConfigForm(d) {
    var X = d.payroll.xero; var c = X.config || X.defaultConfig || {}; var R = S.payrollRef;
    var locked = !X.can.configure;
    var f = function (label, id, value, opts) {
      opts = opts || {};
      return '<div class="oj-field"><label for="oj-px-' + id + '">' + esc(label) + '</label><input id="oj-px-' + id + '" type="' + (opts.type || 'text') + '" value="' + esc(value == null ? '' : value) + '"' + (opts.step ? ' step="' + opts.step + '"' : '') + (locked ? ' disabled' : '') + (opts.maxlength ? ' maxlength="' + opts.maxlength + '"' : '') + '>' + (opts.hint ? '<small>' + esc(opts.hint) + '</small>' : '') + '</div>';
    };
    var sel = function (label, id, options, hint) {
      return '<div class="oj-field"><label for="oj-px-' + id + '">' + esc(label) + '</label><select id="oj-px-' + id + '"' + (locked ? ' disabled' : '') + '>' + options + '</select>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</div>';
    };
    var enumOpts = function (values, selected, labels) {
      return values.map(function (v) { return '<option value="' + v + '"' + (v === selected ? ' selected' : '') + '>' + esc(labels && labels[v] ? labels[v] : v) + '</option>'; }).join('');
    };
    var basisLabels = { FULLTIME: 'Full-time', PARTTIME: 'Part-time', CASUAL: 'Casual' };
    var scaleLabels = { REGULAR: 'Regular', SENIORORPENSIONER: 'Senior or pensioner', FOREIGN: 'Foreign resident', WORKINGHOLIDAYMAKER: 'Working holiday maker', ACTORSARTISTSENTERTAINERS: 'Actors, artists, entertainers', HORTICULTURISTORSHEARER: 'Horticulturist or shearer' };
    var online = !!(X.health && X.health.connected);
    // Nothing here can be finished without Xero's own lists, so an empty form is not shown.
    if (!R && !online && !X.config) return '';
    var xeroLists = R ? '' : '<div class="ob-note is-info">' + (online ? 'Load the pay calendars, earnings rates and leave types from Xero to fill this in. ' + btn('Load from Xero', 'OnboardingJourney.loadPayrollReference()', 'oj-btn-small') : 'Xero is not connected, so its lists cannot be changed here. What you saved is kept.') + '</div>';
    var own = X.declared || {}; var P = d.payroll; var casual = c.employmentBasis === 'CASUAL';
    var usesDefault = !!c.defaultSuperFundId || (P.rows || []).some(function (r) { return r.key === 'super' && r.value === 'Employer default fund'; });
    var yesNo = function (v) { return '<option value="">— choose —</option><option value="yes"' + (v === true ? ' selected' : '') + '>Yes</option><option value="no"' + (v === false ? ' selected' : '') + '>No</option>'; };
    var when = function (basis, html) { return html.replace('<div class="oj-field"', '<div class="oj-field" data-oj-basis="' + basis + '"' + (c.payBasis && c.payBasis !== basis ? ' hidden' : '')); };
    var leaveRows = (c.leaveLines || []).map(function (l, i) {
      return '<tr><td>' + esc(l.leaveTypeName || l.leaveTypeId) + '</td><td>' + esc(l.calculationType) + '</td><td>' + esc(l.annualNumberOfUnits == null ? '' : l.annualNumberOfUnits) + '</td><td>' + esc(l.fullTimeNumberOfUnitsPerPeriod == null ? '' : l.fullTimeNumberOfUnitsPerPeriod) + '</td><td>' + (locked ? '' : '<button type="button" class="oj-link" onclick="OnboardingJourney.removePayrollLeave(' + i + ')">Remove</button>') + '</td></tr>';
    }).join('');
    return '<div class="oj-step" id="oj-payroll-config"><div class="oj-step-head"><span class="oj-step-n">1</span><strong>Employment and pay configuration</strong>' + (X.config ? '<span class="oj-chip is-done">Saved</span>' : '<span class="oj-chip is-you">Needs your input</span>') + '</div>'
      + xeroLists
      + '<div class="oj-form-grid">'
      + f('Job title', 'jobTitle', c.jobTitle, { maxlength: 150 })
      + sel('Employment basis', 'employmentBasis', enumOpts(['FULLTIME', 'PARTTIME', 'CASUAL'], c.employmentBasis, basisLabels))
      + sel('Income type', 'incomeType', enumOpts(['SALARYANDWAGES', 'WORKINGHOLIDAYMAKER'], c.incomeType, { SALARYANDWAGES: 'Salary and wages', WORKINGHOLIDAYMAKER: 'Working holiday maker' }))
      + sel('Pay basis', 'payBasis', enumOpts(['annual', 'hourly'], c.payBasis, { annual: 'Annual salary', hourly: 'Hourly rate' })).replace('<select ', '<select onchange="OnboardingJourney.payrollShow(this.value)" ')
      + when('annual', f('Annual salary', 'annualSalary', c.annualSalary, { type: 'number', step: '0.01' }))
      + when('hourly', f('Hourly rate', 'hourlyRate', c.hourlyRate, { type: 'number', step: '0.01' }))
      + f('Ordinary hours per week', 'unitsPerWeek', c.unitsPerWeek, { type: 'number', step: '0.01', hint: casual ? 'Leave empty: casual hours are as rostered' : '' })
      + sel('Xero payroll calendar', 'payrollCalendarId', R ? optionList(R.calendars, c.payrollCalendarId, function (x) { return x.name + ' (' + x.calendarType + ')'; }) : '<option value="' + esc(c.payrollCalendarId || '') + '">' + esc(c.payrollCalendarName || (c.payrollCalendarId ? c.payrollCalendarId : 'load the Xero lists')) + '</option>', 'Opal normally pays fortnightly; the id is read from Xero, never typed.')
      + sel('Xero ordinary earnings rate', 'earningsRateId', R ? optionList(R.earningsRates, c.earningsRateId, function (x) { return x.name + (x.rateType ? ' · ' + x.rateType : ''); }) : '<option value="' + esc(c.earningsRateId || '') + '">' + esc(c.earningsRateName || (c.earningsRateId ? c.earningsRateId : 'load the Xero lists')) + '</option>')
      + sel('Tax scale type', 'taxScaleType', (c.taxScaleType ? '' : '<option value="">— choose —</option>') + enumOpts(['REGULAR', 'SENIORORPENSIONER', 'FOREIGN', 'WORKINGHOLIDAYMAKER', 'ACTORSARTISTSENTERTAINERS', 'HORTICULTURISTORSHEARER'], c.taxScaleType, scaleLabels), own.residency ? 'Suggested from the residency they declared; confirm it.' : 'From their tax summary.')
      + (own.residency ? '' : sel('Tax residency', 'residencyStatus', '<option value="">— choose —</option>' + enumOpts(['australian_resident', 'foreign_resident', 'working_holiday_maker'], c.residencyStatus, { australian_resident: 'Australian resident', foreign_resident: 'Foreign resident', working_holiday_maker: 'Working holiday maker' }), 'They did not answer this in the portal: copy it from their tax summary.'))
      + (own.threshold ? '' : sel('Claims the tax-free threshold', 'claimsTaxFreeThreshold', yesNo(c.claimsTaxFreeThreshold), 'From their tax summary.'))
      + (own.loan ? '' : sel('Has a study loan', 'hasStudyLoan', yesNo(c.hasStudyLoan), 'From their tax summary.'))
      + (usesDefault ? sel('Employer default super fund', 'defaultSuperFundId', R ? optionList(R.superFunds, c.defaultSuperFundId, function (x) { return x.name + ' (' + x.type + (x.usi ? ' · ' + x.usi : '') + ')'; }) : '<option value="' + esc(c.defaultSuperFundId || '') + '">' + esc(c.defaultSuperFundId || 'load the Xero lists') + '</option>', 'They chose the practice\'s default fund.') : '')
      + '</div>'
      + '<details class="oj-details"' + (c.tfnExemptionType || c.upwardVariationTaxWithholdingAmount || c.eligibleToReceiveLeaveLoading || c.employeeGroupName || c.payrollEmail ? ' open' : '') + '><summary>Optional details</summary><div class="oj-form-grid">'
      + sel('TFN exemption', 'tfnExemptionType', '<option value="">— not applicable —</option>' + enumOpts(['NOTQUOTED', 'PENDING', 'PENSIONER', 'UNDER18'], c.tfnExemptionType, { NOTQUOTED: 'Not quoted', PENDING: 'Applied for, pending', PENSIONER: 'Pensioner', UNDER18: 'Under 18' }), 'Only if they gave no tax file number.')
      + f('Bank statement text', 'statementText', c.statementText || 'Opal Therapy wages', { maxlength: 18 })
      + f('Payroll email (optional)', 'payrollEmail', c.payrollEmail, { type: 'email', hint: 'Defaults to the personal email on the profile' })
      + f('Employee group (optional)', 'employeeGroupName', c.employeeGroupName, { maxlength: 100 })
      + f('Additional withholding per pay (optional)', 'upwardVariationTaxWithholdingAmount', c.upwardVariationTaxWithholdingAmount, { type: 'number', step: '0.01', hint: 'Only with the employee\'s written instruction' })
      + '<div class="oj-field"><label><input type="checkbox" id="oj-px-eligibleToReceiveLeaveLoading"' + (c.eligibleToReceiveLeaveLoading ? ' checked' : '') + (locked ? ' disabled' : '') + '> Eligible for leave loading</label></div>'
      + '</div></details>'
      + '<h4>Leave lines</h4><div class="oj-table-wrap"><table class="oj-pack"><thead><tr><th>Leave type</th><th>Calculation</th><th>Annual units</th><th>Full-time units per period</th><th></th></tr></thead><tbody>' + (leaveRows || '<tr><td colspan="5" class="oj-quiet">' + (casual ? 'None needed: casual employees have no paid leave.' : 'None added yet. ' + (basisLabels[c.employmentBasis] || 'Permanent') + ' employees normally build up annual and personal leave.') + '</td></tr>') + '</tbody></table></div>'
      + (locked || !R ? '' : '<div class="oj-form-grid oj-leave-add"><div class="oj-field"><label for="oj-px-leaveType">Add a leave type</label><select id="oj-px-leaveType">' + optionList(R.leaveTypes, null, function (x) { return x.name + (x.normalEntitlement ? ' · ' + x.normalEntitlement + ' ' + (x.typeOfUnits || 'units') + '/yr' : ''); }) + '</select></div><div class="oj-field"><label for="oj-px-leaveAnnual">Annual units</label><input id="oj-px-leaveAnnual" type="number" step="0.01"></div><div class="oj-field"><label for="oj-px-leavePeriod">Full-time units per period</label><input id="oj-px-leavePeriod" type="number" step="0.01"></div><div class="oj-field"><label>&nbsp;</label>' + btn('Add leave line', 'OnboardingJourney.addPayrollLeave()', 'oj-btn-small') + '</div></div>')
      + ((c.warnings || []).length ? '<div class="ob-note is-warn">' + esc(c.warnings.join(' ')) + '</div>' : '')
      + (locked ? '<p class="oj-quiet">Locked: the employee exists in Xero. Changes now happen in Xero and on the profile.</p>' : '<div class="oj-actions">' + btn('Save configuration', 'OnboardingJourney.savePayrollConfig()', 'oj-btn-primary') + '</div>')
      + '</div>';
  }

  /** The approved snapshot the Owner is sending: masked, never a secret. */
  function payrollSnapshotView(s) {
    if (!s) return '';
    var row = function (k, v) { return '<dt>' + esc(k) + '</dt><dd>' + esc(v == null || v === '' ? '—' : v) + '</dd>'; };
    var i = s.identity || {}; var a = i.address || {}; var e = s.employment || {}; var b = s.bank || {}; var t = s.tax || {}; var su = s.super || {};
    return '<dl class="oj-terms oj-snapshot">'
      + row('Legal name', [i.firstName, i.middleNames, i.lastName].filter(Boolean).join(' ')) + row('Date of birth', i.dateOfBirth) + row('Payroll email', i.email) + row('Mobile', i.mobile)
      + row('Home address', [a.line1, a.line2, a.city, a.region, a.postcode].filter(Boolean).join(', '))
      + row('Start date', e.startDate) + row('Employment basis', e.employmentBasis) + row('Income type', e.incomeType)
      + row('Pay', e.payBasis === 'annual' ? '$' + e.annualSalary + ' per annum · ' + e.unitsPerWeek + ' hrs/week' : '$' + e.hourlyRate + ' per hour' + (e.unitsPerWeek ? ' · ' + e.unitsPerWeek + ' hrs/week' : ''))
      + row('Earnings rate', e.earningsRateName || e.earningsRateId) + row('Payroll calendar', (e.payrollCalendarName || e.payrollCalendarId) + (e.calendarType ? ' (' + e.calendarType + ')' : ''))
      + row('Leave lines', (e.leaveLines || []).map(function (l) { return l.leaveTypeName || l.leaveTypeId; }).join(', ') || 'None')
      + row('Bank account', (b.accountName || '') + ' · BSB ' + (b.bsbMasked || '') + ' · ••••' + (b.accountLast4 || '') + ' · "' + (b.statementText || '') + '"')
      + row('Tax', (t.residencyStatus || '') + ' · scale ' + (t.taxScaleType || '') + ' · TFN ' + (t.tfnProvided ? '*** *** ' + (t.tfnLast3 || '') : 'exemption ' + (t.tfnExemptionType || '?')) + ' · tax-free threshold ' + (t.taxFreeThresholdClaimed ? 'claimed' : 'not claimed') + ' · study loan ' + (t.hasLoanOrStudentDebt ? 'yes' : 'no'))
      + row('Super', su.choice === 'employer_default' ? 'Employer default fund' : (su.fundName || '') + (su.usi ? ' · USI ' + su.usi : '') + (su.fundAbn ? ' · ABN ' + su.fundAbn : '') + (su.memberNumberMasked ? ' · member ' + su.memberNumberMasked : '') + (su.choice === 'smsf' ? ' · SMSF ' + (su.smsfEsa || '') + ' · BSB ' + (su.smsfBsbMasked || '') + ' ••••' + (su.smsfAccountLast4 || '') : ''))
      + '</dl>';
  }

  /** The Xero stage: state, health, actions, verification, manual actions. */
  function payrollXeroSection(d) {
    var X = d.payroll.xero; var H = X.health || {}; var can = X.can || {};
    var body = '<div class="oj-step" id="oj-payroll-xero"><div class="oj-step-head"><span class="oj-step-n">2</span><strong>Xero Payroll</strong><span class="oj-chip ' + xeroStateClass(X.state) + '">' + esc(X.label) + '</span></div>';
    body += '<p class="oj-quiet">Connection: ' + (!H.configured ? 'Xero payroll is not connected to the portal. Once you approve the set, create the employee in Xero from the details above.' : H.connected ? 'connected to ' + esc(H.tenantName || 'Xero') + ' (tenant …' + esc(H.tenantIdSuffix || '') + ')' : 'not connected — ' + esc(H.reason || '')) + (H.configured && !H.syncEnabled ? ' · <strong>employee creation is switched off</strong> (ENABLE_XERO_PAYROLL_SYNC).' : '') + ' · ' + esc(X.apiVersion || '') + '</p>';
    if (X.reason) body += '<div class="ob-note ' + (X.state === 'SYNCED' ? 'is-info' : 'is-warn') + '">' + esc(X.reason) + '</div>';
    if (X.lastError) body += '<div class="ob-note is-warn"><strong>' + esc(X.lastError.code) + '</strong> at step ' + esc(X.lastStep || '?') + ': ' + esc(X.lastError.message) + (X.validationMessages && X.validationMessages.length ? '<ul>' + X.validationMessages.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') + '</ul>' : '') + (X.retryAfter ? '<div class="oj-quiet">Retry after ' + esc(fmtDateTime(X.retryAfter)) + '</div>' : '') + '</div>';
    if (X.duplicateCandidates && X.state === 'POSSIBLE_DUPLICATE') {
      body += '<div class="ob-note is-warn"><strong>Possible duplicate.</strong> Nothing was created. Decide which is right:<ul>' + X.duplicateCandidates.map(function (c) {
        return '<li>' + esc(c.name) + (c.status ? ' (' + esc(c.status) + ')' : '') + (c.startDate ? ' · started ' + esc(c.startDate) : '') + ' — ' + esc(c.reasons.join(', ')) + ' ' + btn('Link this employee', 'OnboardingJourney.resolvePayrollDuplicate(\'link_existing\', \'' + jsq(c.employeeId) + '\')', 'oj-btn-small') + '</li>';
      }).join('') + '</ul><div class="oj-actions">' + btn('None of these — create a new employee', 'OnboardingJourney.resolvePayrollDuplicate(\'create_new\')', 'oj-btn-small') + '</div></div>';
    }
    if (X.snapshot) body += '<details class="oj-details"><summary>Approved set (version ' + esc(X.snapshotVersion) + ', ' + esc(fmtDateTime(X.approvedAt)) + ')</summary>' + payrollSnapshotView(X.snapshot) + '</details>';
    if (X.xeroEmployeeId) body += '<p class="oj-quiet">Xero EmployeeID ' + esc(X.xeroEmployeeId) + (X.syncedAt ? ' · verified ' + esc(fmtDateTime(X.syncedAt)) : '') + (X.lastRecheckAt ? ' · last checked ' + esc(fmtDateTime(X.lastRecheckAt)) : '') + ' · attempts ' + esc(X.attempts) + '</p>';
    if (X.verification && X.verification.checks) {
      body += '<ul class="oj-checks">' + X.verification.checks.map(function (k) { return '<li><span>' + esc(k.label) + '</span><span class="oj-chip ' + (k.ok ? 'is-done' : k.key === 'stp2' ? 'is-quiet' : 'is-danger') + '">' + esc(k.ok ? 'Verified' : (k.detail || 'Mismatch')) + '</span></li>'; }).join('') + '</ul>';
    }
    if (X.state === 'SYNCED' || X.nextPayRun.state !== 'UNKNOWN') body += '<p><strong>Next pay run:</strong> <span class="oj-chip ' + (X.nextPayRun.state === 'READY_FOR_NEXT_PAY_RUN' || X.nextPayRun.state === 'INCLUDED_IN_DRAFT' ? 'is-done' : 'is-you') + '">' + esc(X.nextPayRun.label) + '</span></p>';
    var open = (X.manualActions || []).filter(function (a) { return !a.completedAt; });
    var done = (X.manualActions || []).filter(function (a) { return a.completedAt; });
    if (open.length) body += '<div class="ob-note is-warn"><strong>To do in Xero:</strong><ul>' + open.map(function (a) { return '<li>' + esc(a.text) + ' ' + btn('Mark manual action complete', 'OnboardingJourney.completePayrollAction(\'' + jsq(a.code) + '\')', 'oj-btn-small') + '</li>'; }).join('') + '</ul></div>';
    if (done.length) body += '<p class="oj-quiet">Done in Xero: ' + esc(done.map(function (a) { return a.code.replace(/_/g, ' '); }).join(', ')) + '</p>';
    var acts = '';
    if (can.requestChanges) acts += btn('Request changes', 'OnboardingJourney.requestPayrollChanges()', 'oj-btn-quiet');
    if (can.approve) acts += btn('Approve for Xero', 'OnboardingJourney.approvePayrollSetup()', 'oj-btn-primary');
    if (can.sync) acts += btn(X.attempts > 0 ? 'Retry sync' : 'Sync to Xero', 'OnboardingJourney.syncPayroll(' + (X.attempts > 0 ? 'true' : 'false') + ')', 'oj-btn-primary');
    if (can.recheck) acts += btn('Recheck Xero', 'OnboardingJourney.recheckPayroll()');
    if (acts) body += '<div class="oj-actions">' + acts + '</div>';
    if (X.privacyNotice) body += '<p class="oj-quiet">Privacy notice: ' + (X.privacyNotice.acceptedAt ? 'accepted ' + esc(fmtDateTime(X.privacyNotice.acceptedAt)) + ' (version ' + esc(X.privacyNotice.version) + ')' : 'not yet recorded — the employee accepts it when saving their bank, tax or super details') + '</p>';
    if (X.operations && X.operations.length) body += '<details class="oj-details"><summary>Xero requests (' + X.operations.length + ')</summary><ul class="oj-quiet">' + X.operations.map(function (o) { return '<li>' + esc(fmtDateTime(o.started_at)) + ' · ' + esc(o.method) + ' ' + esc(o.resource) + ' · ' + esc(o.step) + ' · ' + esc(o.outcome) + (o.http_status ? ' (' + esc(o.http_status) + ')' : '') + (o.error_code ? ' · ' + esc(o.error_code) : '') + '</li>'; }).join('') + '</ul></details>';
    return body + '</div>';
  }

  function payrollPanelFull(d) {
    var P = d.payroll;
    if (!P) return '';
    var X = P.xero;
    var state = X && X.state === 'SYNCED' ? 'complete' : (P.approved || P.ready) ? 'active' : 'parallel';
    var cls = function (x) { return x === 'ready' ? 'is-done' : x === 'conflict' ? 'is-danger' : x === 'review' || x === 'unread' || x === 'partial' ? 'is-you' : 'is-quiet'; };
    var lbl = { ready: 'Ready', missing: 'Not received', unread: 'Received, not read', partial: 'Incomplete', conflict: 'Documents disagree', review: 'Needs your review' };
    var body = '<div class="oj-table-wrap"><table class="oj-pack oj-payroll"><tbody>' + P.rows.map(function (r) {
      return '<tr><th scope="row">' + esc(r.label) + '</th><td>' + (r.value ? esc(r.value) : '') + (r.note ? '<span class="oj-quiet oj-pay-note">' + esc(r.note) + '</span>' : r.value ? '' : '<span class="oj-quiet">—</span>') + '</td><td><span class="oj-chip ' + cls(r.status) + '">' + esc(lbl[r.status] || r.status) + '</span></td></tr>';
    }).join('') + '</tbody></table></div>';
    if (P.approved) body += '<p class="oj-quiet">Approved ' + esc(fmtDateTime(P.approvedAt)) + (P.approvedByName ? ' by ' + esc(P.approvedByName) : '') + '.</p>';
    else if (!P.ready) body += '<div class="ob-note is-warn"><strong>Not ready to approve yet.</strong> ' + P.blockers.length + (P.blockers.length === 1 ? ' line above still needs' : ' lines above still need') + ' something. Approving the set approves the bank details with it.</div>';
    if (X) body += payrollConfigForm(d) + payrollXeroSection(d);
    else body += '<p class="oj-quiet">' + esc(P.integration.note) + '</p>';
    var chip = X && X.state !== 'NOT_STARTED' ? '<span class="oj-chip ' + xeroStateClass(X.state) + '">' + esc(X.label) + '</span>' : '<span class="oj-chip ' + (P.approved ? 'is-done' : P.ready ? 'is-you' : 'is-quiet') + '">' + esc(P.label) + '</span>';
    return '<section class="oj-panel oj-stage is-' + esc(state) + '" id="oj-payroll"><header><h2><span class="oj-stage-n">$</span>Payroll &amp; Xero Setup</h2>' + chip + '</header>'
      + '<p class="oj-stage-summary">' + P.readyCount + ' of ' + P.total + ' pay details ready.</p>' + body + '</section>';
  }

  // ── Payroll & Xero actions ───────────────────────────────────────────────
  function payrollConfigFromForm() {
    var v = function (id) { var el = doc.getElementById('oj-px-' + id); return el ? el.value : null; };
    var num = function (id) { var x = v(id); return x === '' || x == null ? null : Number(x); };
    var yes = function (id) { var x = v(id); return x === 'yes' ? true : x === 'no' ? false : null; };
    var cb = doc.getElementById('oj-px-eligibleToReceiveLeaveLoading');
    var current = (S.record && S.record.payroll && S.record.payroll.xero && (S.record.payroll.xero.config || S.record.payroll.xero.defaultConfig)) || {};
    var R = S.payrollRef;
    var pick = function (list, id) { return (list || []).filter(function (x) { return x.id === id; })[0]; };
    var cal = R && pick(R.calendars, v('payrollCalendarId')); var er = R && pick(R.earningsRates, v('earningsRateId'));
    return {
      jobTitle: v('jobTitle'), employmentBasis: v('employmentBasis'), employmentType: 'EMPLOYEE', incomeType: v('incomeType'),
      payBasis: v('payBasis'), annualSalary: num('annualSalary'), hourlyRate: num('hourlyRate'), unitsPerWeek: num('unitsPerWeek'),
      payrollCalendarId: v('payrollCalendarId'), payrollCalendarName: cal ? cal.name : current.payrollCalendarName, calendarType: cal ? cal.calendarType : current.calendarType,
      earningsRateId: v('earningsRateId'), earningsRateName: er ? er.name : current.earningsRateName,
      taxScaleType: v('taxScaleType'), tfnExemptionType: v('tfnExemptionType') || null, statementText: v('statementText'), payrollEmail: v('payrollEmail') || null,
      employeeGroupName: v('employeeGroupName') || null, upwardVariationTaxWithholdingAmount: num('upwardVariationTaxWithholdingAmount'),
      defaultSuperFundId: v('defaultSuperFundId') || null, residencyStatus: v('residencyStatus') || null, claimsTaxFreeThreshold: yes('claimsTaxFreeThreshold'), hasStudyLoan: yes('hasStudyLoan'), eligibleToReceiveLeaveLoading: !!(cb && cb.checked),
      leaveLines: S.payrollLeave || current.leaveLines || [],
    };
  }
  /** Only the amount that goes with the pay basis is on the form. */
  function payrollShow(basis) { Array.prototype.forEach.call(doc.querySelectorAll('#oj-payroll-config [data-oj-basis]'), function (x) { x.hidden = !!basis && x.getAttribute('data-oj-basis') !== basis; }); }
  async function loadPayrollReference() {
    var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + '/payroll-setup/xero/reference');
    if (!res.ok) { toast(res.error, true); return; }
    S.payrollRef = res.reference;
    rerender();
  }
  function addPayrollLeave() {
    var R = S.payrollRef; if (!R) return;
    var id = doc.getElementById('oj-px-leaveType').value; if (!id) return;
    var lt = R.leaveTypes.filter(function (x) { return x.id === id; })[0];
    var annual = doc.getElementById('oj-px-leaveAnnual').value; var period = doc.getElementById('oj-px-leavePeriod').value;
    var current = payrollConfigFromForm();
    S.payrollLeave = (current.leaveLines || []).concat([{ leaveTypeId: id, leaveTypeName: lt ? lt.name : id, calculationType: 'BASEDONORDINARYEARNINGS', annualNumberOfUnits: annual === '' ? null : Number(annual), fullTimeNumberOfUnitsPerPeriod: period === '' ? null : Number(period) }]);
    S.payrollDraft = current; S.payrollDraft.leaveLines = S.payrollLeave;
    S.record.payroll.xero.config = S.record.payroll.xero.config ? S.payrollDraft : null;
    S.record.payroll.xero.defaultConfig = S.payrollDraft;
    rerender();
  }
  function removePayrollLeave(i) {
    var current = payrollConfigFromForm();
    S.payrollLeave = (current.leaveLines || []).filter(function (_, k) { return k !== i; });
    current.leaveLines = S.payrollLeave;
    if (S.record.payroll.xero.config) S.record.payroll.xero.config = current; else S.record.payroll.xero.defaultConfig = current;
    rerender();
  }
  async function savePayrollConfig() {
    var body = payrollConfigFromForm();
    S.payrollLeave = null;
    var res = await returnsAct('/payroll-setup/config', body, 'Configuration saved.', 'PUT');
    var errors = res && !res.ok && res.details && res.details.errors; if (errors && errors.length > 1) toast(errors.join(' · '), true);
  }
  async function requestPayrollChanges() {
    var reason = window.prompt('What should the employee change? They will see this message.');
    if (!reason || !reason.trim()) return;
    return returnsAct('/payroll-setup/request-changes', { reason: reason.trim() }, 'Changes requested; the payroll forms are open for the employee again.');
  }
  async function syncPayroll(retry) {
    if (!await portalConfirm(retry ? 'Retry the Xero sync? The same operation continues from where it stopped; nothing is created twice.' : 'Create this employee in Xero Payroll now? Their tax file number and bank details are sent to Xero over the server connection and this action is recorded.')) return;
    toast('Talking to Xero…');
    return returnsAct(retry ? '/payroll-setup/retry' : '/payroll-setup/sync', {}, function (res) { var x = res.payroll && res.payroll.xero; return x ? x.label + (x.nextPayRun && x.nextPayRun.state !== 'UNKNOWN' ? ' · ' + x.nextPayRun.label : '') : 'Done.'; });
  }
  function recheckPayroll() { return returnsAct('/payroll-setup/recheck', {}, function (res) { var x = res.payroll && res.payroll.xero; return x ? 'Rechecked: ' + x.label + ' · ' + x.nextPayRun.label : 'Rechecked.'; }); }
  async function resolvePayrollDuplicate(resolution, employeeId) {
    if (!await portalConfirm(resolution === 'link_existing' ? 'Link the onboarding record to this existing Xero employee? Their Xero record will be updated with the approved set.' : 'Create a new employee even though a similar one exists in Xero?', { danger: resolution === 'create_new' })) return;
    return returnsAct('/payroll-setup/resolve-duplicate', { resolution: resolution, employeeId: employeeId || null }, 'Recorded. You can sync now.');
  }
  function completePayrollAction(code) { return returnsAct('/payroll-setup/manual-actions/' + encodeURIComponent(code) + '/complete', {}, 'Recorded.'); }

  /**
   * Readiness as a checklist: one row per check, its reasons folded beneath
   * it, so the eye reads "what is done, what is left" rather than a wall of red.
   */
  function readinessBlock(R) {
    var checks = R.checks || [];
    var gating = checks.filter(function (k) { return !k.advisory; });
    var head = R.ready
      ? '<h3>Ready to send</h3>'
      : '<h3>Before the induction pack can go</h3>';
    var rows = checks.map(function (k) {
      var ok = k.state === 'ready';
      var cls = ok ? 'is-ready' : k.state === 'in_progress' ? 'is-progress' : 'is-open';
      var items = (k.items || []).filter(function (x) { return !ok; });
      // The chip carries the count; the reasons say which ones, so a count-only chip is not repeated.
      var chip = ok ? 'Ready' : items.length ? (items.length + ' to go') : k.detail;
      return '<li class="oj-rdy ' + cls + '"><div class="oj-rdy-head"><span class="oj-rdy-mark" aria-hidden="true">' + (ok ? '✓' : k.state === 'in_progress' ? '…' : '') + '</span>'
        + '<span class="oj-rdy-label">' + esc(k.label) + '</span>'
        + '<span class="oj-chip ' + (ok ? 'is-done' : k.state === 'in_progress' ? 'is-employee' : 'is-quiet') + '">' + esc(chip) + '</span></div>'
        + (items.length ? '<ul class="oj-rdy-items">' + items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '')
        + '</li>';
    }).join('');
    return '<div class="oj-ready' + (R.ready ? ' is-ready' : '') + '">' + head + '<ol class="oj-rdy-list">' + rows + '</ol></div>';
  }

  /** Phase 3 — readiness, the induction pack, Email 3, tracking. */
  function phase3Panel(d) {
    var I = d.induction;
    if (!I) return '';
    var R = I.readiness || { ready: false, checks: [], blockers: [] };
    var c = I.can || d.can; var E = I.email || {}; var sent = I.sent;
    var state = I.tracking && I.tracking.total && I.tracking.done === I.tracking.total && sent ? 'complete' : sent ? 'active' : R.ready ? 'active' : 'parallel';
    var body = '';
    if (sent) {
      body += '<div class="oj-sent-banner"><strong>Internal Induction Sent</strong><span>Due: ' + esc(fmtDate(E.dueAt)) + '</span><span class="oj-quiet">sent ' + esc(fmtDateTime(E.sentAt)) + (I.tracking ? ' · ' + I.tracking.done + ' of ' + I.tracking.total + ' induction items complete' : '') + '</span></div>';
    }
    if (!sent && c.assign) {
      body += '<div class="oj-step is-active" id="oj-induction-email"><div class="oj-step-head"><span class="oj-step-n">✉</span><strong>Phase 3 email — to ' + esc(d.record.applicantEmail || '') + '</strong>' + (E.draftId ? '<span class="oj-chip is-you">Draft in Outlook</span>' : '') + '</div>'
        + '<div class="oj-field"><label for="oj-ie-subject">Subject</label><input id="oj-ie-subject" type="text" maxlength="250" value="' + esc(E.subject || '') + '"></div>'
        + '<div class="oj-field"><label for="oj-ie-body">Message</label>' + emailToolbar('oj-ie-body') + '<textarea id="oj-ie-body" rows="14" onkeydown="OnboardingJourney.emailKey(event)">' + esc(E.body || '') + '</textarea></div>'
        + '<div class="oj-actions">' + (E.outlook && !E.outlook.available ? btn('Open in my mail app — with the ZIP downloaded', 'OnboardingJourney.openInMailApp(\'ie\', \'/api/onboarding/journey/records/' + jsq(d.record.id) + '/induction/zip\')', R.ready ? 'oj-btn-primary' : '') : '') + btn(E.draftId ? 'Prepare a fresh Outlook draft' : 'Prepare Phase 3 Email — create the Outlook draft with the pack attached', 'OnboardingJourney.packCreateDraft(\'induction\')', R.ready && !(E.outlook && !E.outlook.available) ? 'oj-btn-primary' : '') + btn('Preview the email', 'OnboardingJourney.previewEmail(\'ie\')') + btn('Save the wording', 'OnboardingJourney.packSaveEmail(\'induction\')') + btn('Reset to the template', 'OnboardingJourney.packResetEmail(\'induction\')', 'oj-btn-quiet') + '<a class="oj-btn" href="/api/onboarding/journey/records/' + esc(d.record.id) + '/induction/zip">Download the ZIP</a></div>'
        + (E.draftId ? '<div class="ob-note is-info"><strong>Your draft is in Outlook.</strong> Read it over and press Send there, then mark it as sent.<div class="oj-actions">' + (E.webLink ? '<a class="oj-btn oj-btn-primary" href="' + esc(E.webLink) + '" target="_blank" rel="noopener">Open the draft in Outlook</a>' : '') + btn('I have sent it — mark as sent', 'OnboardingJourney.packMarkSent(\'induction\')', 'oj-btn-primary') + '</div></div>'
          : '<div class="oj-actions oj-actions-sent">' + btn('Mark as sent — I sent it another way', 'OnboardingJourney.packMarkSent(\'induction\')') + '</div>')
        + '</div>';
    }
    body += packTable(d, I, 'induction');
    body += readinessBlock(R);
    return '<section class="oj-panel oj-stage is-' + esc(state) + '" id="oj-phase3"><header><h2><span class="oj-stage-n">3</span>Internal Induction</h2><span class="oj-chip ' + (state === 'complete' ? 'is-done' : sent ? 'is-employee' : R.ready ? 'is-you' : 'is-quiet') + '">' + esc(state === 'complete' ? 'Complete' : sent ? 'Sent — tracking' : R.ready ? 'Ready to send' : 'Not ready') + '</span></header>' + body + '</section>';
  }

  /** The employee profile — the source of truth every register reads. */
  function profilePanel(d) {
    var p = d.profile;
    if (!p) return '';
    var row = function (k, v) { return v ? '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>' : ''; };
    var dl = function (rows) { return rows ? '<dl class="oj-terms">' + rows + '</dl>' : '<p class="oj-quiet">Nothing yet.</p>'; };
    var pe = p.personal || {}; var em = p.emergency; var e = p.employment || {}; var pay = p.payroll; var v = p.vehicle;
    var body = '<div class="oj-profile">'
      + '<div><h3>Personal details</h3>' + dl(row('Name', pe.name) + row('Preferred', pe.preferredName) + row('Date of birth', pe.dateOfBirth ? fmtDate(pe.dateOfBirth) : '') + row('Mobile', pe.mobile) + row('Email', pe.email) + row('Address', pe.address)) + '</div>'
      + '<div><h3>Emergency contact</h3>' + dl(em ? row('Name', em.name) + row('Relationship', em.relationship) + row('Phone', em.phone) + row('Email', em.email) : '') + '</div>'
      + '<div><h3>Employment</h3>' + dl(row('Position', e.position) + row('Type', e.employmentType ? titleCase(e.employmentType) : '') + row('Commences', e.startDate ? fmtDate(e.startDate) : '') + row('Ends', e.endDate ? fmtDate(e.endDate) : '') + row('Hours / week', e.hoursPerWeek != null ? String(e.hoursPerWeek) : '') + row(e.payBasis === 'hourly' ? 'Hourly rate' : 'Salary', e.payRate != null ? money(e.payRate) : '')) + '</div>'
      + '<div><h3>Payroll</h3>' + dl(pay ? row('Bank', pay.bsbMasked ? 'BSB ' + pay.bsbMasked + ' · acct ••••' + (pay.accountLast4 || '') : '') + row('Status', pay.bankStatus ? (pay.bankStatus === 'verified' ? 'Approved' : titleCase(pay.bankStatus)) : '') + row('Super fund', pay.superFund) : '') + '</div>'
      + '<div><h3>Identification &amp; credentials</h3>' + ((p.credentials || []).length || (p.identity || []).length ? '<ul class="oj-creds">'
        + (p.identity || []).map(function (i) { return '<li><span>' + esc(titleCase(i.evidenceType)) + (i.numberLast4 ? ' ••••' + esc(i.numberLast4) : '') + '</span><span class="oj-quiet">' + (i.expiryDate ? 'expires ' + esc(fmtDate(i.expiryDate)) : '') + (i.documentId ? ' · original attached' : '') + '</span></li>'; }).join('')
        + (p.credentials || []).map(function (c) { var exp = c.expiryDate ? new Date(c.expiryDate) < new Date() : false; return '<li><span>' + esc(c.name) + (c.number ? ' <span class="oj-quiet">' + esc(c.number) + '</span>' : '') + '</span><span class="' + (exp ? 'oj-warn' : 'oj-quiet') + '">' + (c.expiryDate ? (exp ? 'EXPIRED ' : 'expires ') + esc(fmtDate(c.expiryDate)) : 'no expiry') + ' · ' + esc(c.status === 'verified' ? 'verified' : 'pending verification') + (c.documentId ? ' · original attached' : '') + '</span></li>'; }).join('')
        + '</ul>' : '<p class="oj-quiet">Nothing yet.</p>') + '</div>'
      + '<div><h3>Vehicle</h3>' + dl(v ? row('Registration', v.registration) + row('Vehicle', [v.make, v.model].filter(Boolean).join(' ')) + row('Registration expiry', v.registrationExpiry ? fmtDate(v.registrationExpiry) : '') + row('Insurance expiry', v.insuranceExpiry ? fmtDate(v.insuranceExpiry) : '') : '') + '</div>'
      + '</div>';
    // What this reader's permissions leave out is said, not silently blank (audit B-18).
    var restricted = p.restricted || [];
    var note = restricted.length
      ? '<p class="oj-quiet">' + (restricted.indexOf('personal') !== -1 ? 'Personal, emergency, identity and licence details need the sensitive-identity permission. ' : '')
        + (restricted.indexOf('payroll') !== -1 ? 'Pay and bank details need the payroll permission.' : '') + '</p>'
      : '';
    return '<section class="oj-panel oj-stage is-parallel" id="oj-profile"><header><h2><span class="oj-stage-n">👤</span>Employee profile</h2></header>' + note + body + '</section>';
  }

  function emailsPanel(d) {
    if (!d.dispatches || !d.dispatches.length) return '';
    return '<details class="oj-history"><summary>Emails sent (' + d.dispatches.length + ')</summary><ul>'
      + d.dispatches.map(function (e) {
        return '<li>' + esc(fmtDateTime(e.sentAt)) + ' — ' + esc(titleCase(e.kind)) + ' to ' + esc(e.toEmail) + ' · ' + esc(titleCase(e.status)) + '</li>';
      }).join('') + '</ul></details>';
  }

  // ── Record actions ────────────────────────────────────────────────────────

  async function act(path, body, okMessage, method) {
    var id = S.recordId;
    var res = await inTurn(id, function () { return api('/api/onboarding/journey/records/' + encodeURIComponent(id) + path, { method: method || 'POST', body: body || {} }); });
    if (id !== S.recordId) { if (!res.ok) toast(res.error, true); return res; }
    if (!res.ok && !res.record) { toast(res.error, true); return res; }
    if (res.record) S.record = res;
    else if (res.pack && S.record) S.record.pack = res.pack;
    if (okMessage) toast(typeof okMessage === 'function' ? okMessage(res) : okMessage, !res.ok);
    var pane = doc.getElementById('oj-view');
    if (pane && S.record && !ACT[id]) drawRecord(pane); // another press is still on its way: its answer draws the page
    return res;
  }

  function editTerms() { S.editingTerms = true; var pane = doc.getElementById('oj-view'); if (pane) drawRecord(pane); scrollTo('oj-stage-1'); }
  function cancelEdit() { S.editingTerms = false; var pane = doc.getElementById('oj-view'); if (pane) drawRecord(pane); }

  async function saveTerms(ev) {
    if (ev) ev.preventDefault();
    var terms = readTerms('oj-t-');
    var res = await act('/offer', { terms: terms }, null, 'PUT');
    if (res && !res.ok) {
      var el = doc.getElementById('oj-terms-error');
      if (el) { el.textContent = res.error; el.hidden = false; }
      return false;
    }
    S.editingTerms = false;
    toast('Terms saved. The letter is a draft again — approve it when you are happy.');
    var pane = doc.getElementById('oj-view'); if (pane) drawRecord(pane);
    return false;
  }

  /** Preview the letter as the employee will read it (docx-preview, in the modal). */

  // ═══════════════════════════════════════════════════════════════════════════
  //  THE LETTER'S WORDING — edit any paragraph; save makes it the standard
  // ═══════════════════════════════════════════════════════════════════════════

  var LT = { data: null, lastFocus: null, range: null, mode: 'template', labels: {} };

  function templateChipText(t) {
    if (!t || t.source !== 'practice') return 'Generated from the template';
    return 'Your wording, v' + t.version;
  }

  /**
   * The editor is a carbon copy of the preview: the letter drawn as a page,
   * in the template's own type, and every paragraph edited in place the way
   * a Word document is. The portal-filled controls are chips — they can be
   * moved or deleted as a whole but their wording is not typed over.
   */
  var LT_KIND = {
    OPALDocumentTitle: 'title', OPALSubtitle: 'subtitle', OPALHeading1: 'h1', OPALHeading2: 'h2', OPALHeading3: 'h3',
    OPALHeading4: 'h4', OPALTableHeader: 'th', OPALTableBody: 'td', OPALBullet: 'bullet', OPALBullet2: 'bullet2',
    OPALNumberedList: 'num', OPALNumberedList2: 'num2', OPALCaption: 'caption',
  };

  /** Segments → the HTML inside one editable block: text with line breaks, controls as chips. */
  /** In the record editor a field is typed into like any other text; once its words change it is plain text in this letter. */
  function tagChipHtml(tag, labels) {
    if (LT.mode === 'record') return '<span class="oj-lt-tag is-live" data-tag="' + esc(tag) + '" title="This person\'s detail — type into it to change the words for this letter only">' + esc(labels[tag] || tag) + '</span>';
    return '<span class="oj-lt-tag" contenteditable="false" data-tag="' + esc(tag) + '" title="Filled in by the portal for each person">' + esc(labels[tag] || tag) + '</span>';
  }

  function segmentsToHtml(segs, labels) {
    return (segs || []).map(function (s) {
      if (s.type === 'tag') return tagChipHtml(s.tag, labels);
      return esc(s.text).replace(/\n/g, '<br>');
    }).join('');
  }

  /** One editable block's DOM → segments. Chips become tags, <br> and nested blocks become line breaks. */
  function blockToSegments(el) {
    var out = [];
    var push = function (text) {
      if (!text) return;
      if (out.length && out[out.length - 1].type === 'text') out[out.length - 1].text += text;
      else out.push({ type: 'text', text: text });
    };
    var walk = function (node, first) {
      if (node.nodeType === 3) { push(node.nodeValue.replace(/\u00a0/g, ' ')); return; }
      if (node.nodeType !== 1) return;
      if (node.classList && node.classList.contains('oj-lt-tag')) {
        var tag = node.getAttribute('data-tag');
        var typed = (node.textContent || '').replace(/\u00a0/g, ' ');
        // A field the user has typed into is their words now, not the portal's.
        if (node.classList.contains('is-live') && typed !== (LT.labels[tag] || tag)) { push(typed); return; }
        out.push({ type: 'tag', tag: tag }); return;
      }
      if (node.nodeName === 'BR') { push('\n'); return; }
      var block = /^(DIV|P)$/.test(node.nodeName);
      if (block && !first) push('\n');
      for (var c = node.firstChild, i = 0; c; c = c.nextSibling, i++) walk(c, i === 0 && (first || !block));
    };
    for (var c = el.firstChild, i = 0; c; c = c.nextSibling, i++) walk(c, i === 0);
    return out;
  }

  function normaliseSegments(segs) {
    var out = [];
    (segs || []).forEach(function (s) {
      if (s.type === 'tag') { out.push({ type: 'tag', tag: s.tag }); return; }
      var t = String(s.text || '');
      if (!t) return;
      if (out.length && out[out.length - 1].type === 'text') out[out.length - 1].text += t;
      else out.push({ type: 'text', text: t });
    });
    return out;
  }

  /** The practice-wide letter: an edit here is the standard for every offer from now on. */
  async function openLetterEditor() {
    if (!global.Onboarding || typeof global.Onboarding.openModal !== 'function') return;
    var res = await api('/api/onboarding/journey/offer-template');
    if (!res.ok) { toast(res.error, true); return; }
    var t = res.template;
    LT.mode = 'template';
    buildLetterEditor(res, {
      title: 'Edit the Letter of Offer',
      subtitle: 'The letter as the employee sees it. Click into any line and type, as in Word. Save makes it the standard letter for every offer from now on.',
      chip: '<span class="oj-chip ' + (t.source === 'practice' ? 'is-you' : 'is-quiet') + '">' + esc(t.source === 'practice' ? 'Your wording, v' + t.version + (t.savedByName ? ' · saved by ' + t.savedByName : '') : 'The original letter') + '</span>',
      footer: btn('Save as the standard letter', 'OnboardingJourney.saveLetterEditor()', 'oj-btn-primary')
        + btn('Cancel', 'Onboarding.closeModal()')
        + (t.source === 'practice' ? btn('Restore the original letter', 'OnboardingJourney.resetLetterTemplate()', 'oj-btn-quiet') : ''),
    });
  }

  /** This record's letter only: the fields show the person's real details, and the edit stays on this letter. */
  async function openRecordLetterEditor() {
    if (!global.Onboarding || typeof global.Onboarding.openModal !== 'function') return;
    if (!S.recordId) return;
    var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + '/offer/wording');
    if (!res.ok) { toast(res.error, true); return; }
    var name = (S.record && S.record.record && S.record.record.applicantName) || 'this person';
    LT.mode = 'record';
    buildLetterEditor(res, {
      title: 'Edit the letter for ' + name,
      subtitle: 'This letter only — the standard letter is not changed. Click into any line and type, as in Word. The highlighted details are filled in by the portal and follow the offer terms.',
      chip: '<span class="oj-chip ' + (res.wording ? 'is-you' : 'is-quiet') + '">' + esc(res.wording ? 'Wording edited for this letter' + (res.wording.uploadedByName ? ' · by ' + res.wording.uploadedByName : '') : templateChipText(res.template)) + '</span>',
      footer: btn('Save this letter', 'OnboardingJourney.saveLetterEditor()', 'oj-btn-primary')
        + btn('Cancel', 'Onboarding.closeModal()')
        + (res.wording ? btn('Discard the wording edit', 'OnboardingJourney.discardRecordWording()', 'oj-btn-quiet') : ''),
      useValues: true,
    });
  }

  function buildLetterEditor(res, ui) {
    LT.data = res; LT.lastFocus = null; LT.range = null;
    // In the record editor a field chip reads as the person's actual value; a value the terms leave blank keeps its label.
    var labels = {}; res.tags.forEach(function (t) { labels[t.tag] = (ui.useValues && t.value) ? t.value : t.label; });
    LT.labels = labels;
    var TH = 'OPALTableHeader', TD = 'OPALTableBody';
    var paras = res.paragraphs;
    var block = function (p, tagName, extraCls) {
      var kind = LT_KIND[p.style] || 'body';
      return '<' + tagName + ' class="oj-lt-block is-' + kind + (extraCls ? ' ' + extraCls : '') + '" contenteditable="true" spellcheck="true"'
        + ' id="oj-lt-' + p.index + '" data-index="' + p.index + '"'
        + (p.style === TD ? ' data-placeholder="Left blank in the letter"' : '')
        + ' onfocus="OnboardingJourney.letterFocus(this)" onkeyup="OnboardingJourney.letterCaret(this)" onmouseup="OnboardingJourney.letterCaret(this)"'
        + ' onkeydown="OnboardingJourney.letterKey(event)" onpaste="OnboardingJourney.letterPaste(event)">'
        + segmentsToHtml(p.segments, labels) + '</' + tagName + '>';
    };
    var rows = ''; var i = 0;
    while (i < paras.length) {
      var p = paras[i];
      if (p.style === TH) {
        // A table: label / value pairs until the labels stop.
        rows += '<div class="oj-lt-table" role="table">';
        while (i < paras.length && paras[i].style === TH) {
          var label = paras[i]; var value = paras[i + 1] && paras[i + 1].style === TD ? paras[i + 1] : null;
          rows += '<div class="oj-lt-row" role="row">' + block(label, 'div', 'is-cell') + (value ? block(value, 'div', 'is-cell') : '<div class="oj-lt-td-empty"></div>') + '</div>';
          i += value ? 2 : 1;
        }
        rows += '</div>';
        continue;
      }
      rows += block(p, 'div');
      i += 1;
    }
    var fields = res.tags.map(function (x) { return '<option value="' + esc(x.tag) + '">' + esc(x.label) + (ui.useValues && x.value ? ' — ' + esc(x.value) : '') + '</option>'; }).join('');
    global.Onboarding.openModal({
      title: ui.title,
      subtitle: ui.subtitle,
      wide: true,
      body: '<div class="oj-lt">'
        + '<div class="oj-lt-bar">' + ui.chip
        + '<label class="oj-lt-insert">Insert a field <select onchange="OnboardingJourney.letterInsert(this)"><option value="">Choose…</option>' + fields + '</select></label></div>'
        + '<div class="oj-lt-sheet"><div class="oj-lt-page is-doc">'
        + '<div class="oj-lt-header" aria-hidden="true"><span>OPAL THERAPY</span><span>Letter of Offer</span><span>' + esc(labels.OPAL_LOO_CANDIDATE_FULL_NAME || 'Candidate full name') + '</span></div>'
        + rows
        + '<div class="oj-lt-footer" aria-hidden="true"><span>Opal Therapy | Confidential</span><span>Page 1</span></div>'
        + '</div></div>'
        + '<div id="oj-lt-error" class="ob-note is-danger" role="alert" hidden></div>'
        + '</div>',
      footer: '<div class="oj-actions oj-actions-tight">' + ui.footer + '</div>',
    });
  }

  function letterFocus(el) { LT.lastFocus = el; letterCaret(el); }
  /** Remember where the caret is, so Insert a field can put the chip there after the select steals focus. */
  function letterCaret(el) {
    var sel = global.getSelection && global.getSelection();
    if (!sel || !sel.rangeCount) return;
    var r = sel.getRangeAt(0);
    if (el.contains(r.commonAncestorContainer)) LT.range = r.cloneRange();
  }
  /** Enter is a line break within the paragraph — the paragraphs themselves are the letter's, not added here. */
  function letterKey(ev) {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!doc.execCommand('insertLineBreak')) doc.execCommand('insertHTML', false, '<br>');
  }
  /** Pasted text arrives as words, never as someone else's formatting. */
  function letterPaste(ev) {
    ev.preventDefault();
    var text = (ev.clipboardData || global.clipboardData).getData('text/plain');
    if (text) doc.execCommand('insertText', false, text);
  }
  function letterInsert(sel) {
    var tag = sel.value; sel.value = '';
    var ta = LT.lastFocus; if (!tag || !ta || !doc.body.contains(ta)) return;
    var labels = LT.labels || {};
    var holder = doc.createElement('span'); holder.innerHTML = tagChipHtml(tag, labels);
    var chip = holder.firstChild;
    var r = LT.range && ta.contains(LT.range.commonAncestorContainer) ? LT.range : null;
    if (r) { r.deleteContents(); r.insertNode(chip); } else ta.appendChild(chip);
    // Put the caret just after the chip so typing carries on.
    var after = doc.createRange(); after.setStartAfter(chip); after.collapse(true);
    var s = global.getSelection(); s.removeAllRanges(); s.addRange(after);
    LT.range = after.cloneRange(); ta.focus();
  }

  async function saveLetterEditor() {
    var d = LT.data; if (!d) return;
    var original = {}; d.paragraphs.forEach(function (p) { original[p.index] = normaliseSegments(p.segments); });
    var endsWithBreak = function (segs) { var l = segs[segs.length - 1]; return !!l && l.type === 'text' && /\n$/.test(l.text); };
    var edits = [];
    var blocks = doc.querySelectorAll('.oj-lt .oj-lt-block');
    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i]; var index = Number(el.getAttribute('data-index'));
      var segs = normaliseSegments(blockToSegments(el));
      // The browser leaves a trailing line break behind after editing; it is not a change.
      if (endsWithBreak(segs) && !endsWithBreak(original[index] || [])) {
        var last = segs[segs.length - 1];
        last.text = last.text.replace(/\n$/, ''); if (!last.text) segs.pop();
      }
      if (JSON.stringify(segs) === JSON.stringify(original[index] || [])) continue;
      edits.push({ index: index, segments: segs });
    }
    var errEl = doc.getElementById('oj-lt-error');
    if (!edits.length) { global.Onboarding.closeModal(); toast('Nothing changed.'); return; }
    if (LT.mode === 'record') {
      var rr = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + '/offer/wording', { method: 'PUT', body: { paragraphs: edits } });
      if (!rr.ok) { if (errEl) { errEl.textContent = rr.error; errEl.hidden = false; errEl.scrollIntoView({ block: 'nearest' }); } return; }
      global.Onboarding.closeModal();
      if (rr.record) S.record = rr;
      toast('Saved. This letter now carries your wording; the standard letter is unchanged.');
      var pane = doc.getElementById('oj-view'); if (pane && S.record) drawRecord(pane);
      return;
    }
    var res = await api('/api/onboarding/journey/offer-template', { method: 'PUT', body: { paragraphs: edits } });
    if (!res.ok) { if (errEl) { errEl.textContent = res.error; errEl.hidden = false; errEl.scrollIntoView({ block: 'nearest' }); } return; }
    global.Onboarding.closeModal();
    toast('Saved. This wording is now the standard letter — v' + res.template.version + '.');
    rerender();
  }

  async function discardRecordWording() {
    if (!await portalConfirm('Go back to the standard letter for this person? The wording edited here is no longer used.', { danger: true })) return;
    if (global.Onboarding && typeof global.Onboarding.closeModal === 'function') global.Onboarding.closeModal();
    return act('/offer/wording', {}, 'Using the standard letter again.', 'DELETE');
  }

  async function resetLetterTemplate() {
    if (!await portalConfirm('Go back to the original letter? Your edited wording is kept in the history but no longer used.', { danger: true })) return;
    var res = await api('/api/onboarding/journey/offer-template/reset', { method: 'POST' });
    if (!res.ok) { toast(res.error, true); return; }
    global.Onboarding.closeModal();
    toast('The original letter is the standard again.');
    rerender();
  }

  function previewLetter() {
    var L = S.record && S.record.letter;
    if (!L) return;
    if (global.DocPreview && typeof global.DocPreview.open === 'function') {
      global.DocPreview.open({ kind: 'docx', url: L.previewUrl + '?rev=' + Date.now(), downloadUrl: L.downloadUrl, title: 'Letter of Offer — ' + (S.record.record.applicantName || ''), meta: L.source === 'uploaded' ? 'Your edited copy' : L.wording ? 'Wording edited for this letter' : 'Generated from the template' });
    } else {
      global.open(L.downloadUrl, '_blank');
    }
  }
  function previewSigned() {
    var Sg = S.record && S.record.signed;
    if (!Sg) return;
    if (Sg.previewKind && global.DocPreview && typeof global.DocPreview.open === 'function') {
      global.DocPreview.open({ kind: Sg.previewKind, url: Sg.previewUrl + '?rev=' + Date.now(), downloadUrl: Sg.downloadUrl, title: 'Signed Letter of Offer', meta: Sg.fileName });
    } else {
      global.open(Sg.previewUrl, '_blank');
    }
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { reject(new Error('read failed')); };
      fr.readAsDataURL(file);
    });
  }
  var MIMES = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

  /** The file behind an upload: a File dropped on a row, or the input's first file. */
  function fileFrom(input) {
    if (!input) return null;
    if (typeof File !== 'undefined' && input instanceof File) return input;
    return input.files && input.files[0];
  }

  // ── Drag and drop: a file dropped on a pack row attaches to that item ─────

  var DROP_ARMED = false;
  function armDropzones() {
    if (DROP_ARMED) return; DROP_ARMED = true;
    // A "…" menu closes on a press elsewhere, on a choice, or on Escape. Re-read stays open to show its wheel.
    var shutMenus = function (keep) { Array.prototype.forEach.call(doc.querySelectorAll('.oj-rowmore[open]'), function (m) { if (m !== keep) m.open = false; }); };
    doc.addEventListener('click', function (ev) {
      var t = ev.target; var m = t.closest && t.closest('.oj-rowmore');
      shutMenus(m && (t.closest('summary') || t.closest('[data-oj-reread]') || !t.closest('button, label, input')) ? m : null);
    }, true);
    doc.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') shutMenus(null); });
    // While the file chooser is open the page under it is left alone.
    doc.addEventListener('click', function (ev) { if (ev.target && ev.target.type === 'file') UP.picking = true; }, true);
    doc.addEventListener('cancel', function (ev) { if (ev.target && ev.target.type === 'file') UP.picking = false; }, true);
    if (global.addEventListener) global.addEventListener('focus', function () { setTimeout(function () { UP.picking = false; }, 1500); });
    var over = function (ev) {
      var row = ev.target.closest && ev.target.closest('[data-drop]');
      if (!row || !ev.dataTransfer || Array.prototype.indexOf.call(ev.dataTransfer.types || [], 'Files') < 0) return;
      ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy';
      row.classList.add('is-dragover');
    };
    doc.addEventListener('dragover', over);
    doc.addEventListener('dragenter', over);
    doc.addEventListener('dragleave', function (ev) {
      var row = ev.target.closest && ev.target.closest('[data-drop]');
      if (row && !row.contains(ev.relatedTarget)) row.classList.remove('is-dragover');
    });
    doc.addEventListener('drop', function (ev) {
      var row = ev.target.closest && ev.target.closest('[data-drop]');
      if (!row) return;
      ev.preventDefault(); row.classList.remove('is-dragover');
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (!files || !files.length) return;
      var spec = row.getAttribute('data-drop').split(':');
      if (spec[0] === 'pack') packDropFiles(spec[1], files);
      else if (spec[0] === 'defaults') defaultsUpload(spec[1], spec[2], files[0]);
      else if (spec[0] === 'returns') uploadReturns({ files: files, value: '' });
      else if (spec[0] === 'own') attachRecordDoc(spec[1], { files: files, value: '' });
      else if (spec[0] === 'section') packAttachToSection(spec[1], spec[2], files);

    });
  }

  async function uploadTo(input, path, kindLabel) {
    var file = input && input.files && input.files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('That file is larger than 10 MB.', true); input.value = ''; return; }
    var ext = String(file.name).split('.').pop().toLowerCase();
    var mime = MIMES[ext] || file.type;
    toast('Uploading ' + kindLabel + '…');
    var b64;
    try { b64 = await readFileAsBase64(file); } catch (_) { toast('The file could not be read.', true); return; }
    var res = await act(path, { fileName: file.name, fileMime: mime, fileData: b64 }, kindLabel + ' stored.');
    input.value = '';
    return res;
  }
  function uploadLetter(input) { return uploadTo(input, '/offer/letter', 'Edited letter'); }
  async function uploadSigned(input, accepted) {
    if (accepted && input && input.files && input.files[0]) {
      if (!await portalConfirm('Replace the signed letter? The offer stays accepted; the new letter and what the portal reads from it supersede the previous one.', { danger: true })) { input.value = ''; return; }
    }
    return refreshRecordAfter(uploadTo(input, '/offer/signed', 'Signed letter'));
  }
  async function discardLetter() {
    if (!await portalConfirm('Discard the uploaded edit and go back to the generated letter?', { danger: true })) return;
    return act('/offer/letter', {}, 'Using the generated letter again.', 'DELETE');
  }

  /**
   * Without Outlook drafts (Graph), the next best thing: the attachment is
   * downloaded and the laptop's own mail app opens with recipient, subject and
   * message filled in. A browser cannot attach a file to a mailto: message,
   * so the downloaded file is dragged in — the note beside the button says so.
   */
  function openInMailApp(prefix, attachmentUrl) { return previewEmail(prefix, 'mail', attachmentUrl); }
  /** After the preview: the mail app gets the plain-text twin (signature included); the formatted email goes on the clipboard. */
  function openInMailAppNow(prefix, attachmentUrl, preview) {
    var r = S.record && S.record.record; if (!r || !preview) return;
    var subject = preview.subject || ''; var text = preview.text || '';
    // A mailto: body is plain text only. The formatted email (layout, logo and
    // signature) goes on the clipboard: pasting it (Cmd+V) replaces the plain wording.
    var formatted = copyFormattedEmail(preview.html, text);
    if (attachmentUrl) {
      var a = doc.createElement('a'); a.href = attachmentUrl; a.download = ''; a.style.display = 'none';
      doc.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000);
    }
    var href = 'mailto:' + encodeURIComponent(r.applicantEmail || '') + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(text);
    setTimeout(function () { global.location.href = href; }, attachmentUrl ? 400 : 0);
    var hint = formatted ? ' The formatted email is on your clipboard — paste it over the plain wording (Cmd+V) to keep the layout, logo and signature.' : '';
    toast((attachmentUrl ? 'Your mail app is opening — attach the file that just downloaded, then send.' : 'Your mail app is opening.') + hint);
  }

  // ── Email preview — what the applicant receives, before anything is sent ──
  var PREVIEW_PATHS = { e: '/offer/email/preview', pe: '/pack/email/preview', ie: '/induction/email/preview' };
  /**
   * Ask the server to render the email exactly as it will go (layout, logo,
   * signature, due date) and show it. `then` is what the confirm button does:
   * 'draft' (Outlook draft), 'mail' (mail app) or nothing (look only). When the
   * email is not addressed to the applicant by name, the send buttons are not
   * offered — the server refuses the draft for the same reason.
   */
  async function previewEmail(prefix, then, attachmentUrl) {
    if (!S.recordId || !PREVIEW_PATHS[prefix]) return;
    var sub = doc.getElementById('oj-' + prefix + '-subject'); var body = doc.getElementById('oj-' + prefix + '-body');
    var payload = { subject: sub ? sub.value.trim() : undefined, body: body ? body.value : undefined };
    if (payload.subject !== undefined && !payload.subject) return toast('Give the email a subject.', true);
    if (payload.body !== undefined && !payload.body.trim()) return toast('The email needs a message.', true);
    var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + PREVIEW_PATHS[prefix], { method: 'POST', body: payload });
    if (!res.ok || !res.preview) return toast(res.error || 'The preview could not be made.', true);
    showEmailPreview(prefix, res.preview, then, attachmentUrl);
  }
  function closeEmailPreview() { var m = doc.getElementById('oj-mail-preview'); if (m) m.remove(); doc.removeEventListener('keydown', previewKey); }
  function previewKey(ev) { if (ev.key === 'Escape') closeEmailPreview(); }
  function showEmailPreview(prefix, pv, then, attachmentUrl) {
    closeEmailPreview();
    var phase = prefix === 'ie' ? 'induction' : 'documentation';
    var m = doc.createElement('div');
    m.id = 'oj-mail-preview'; m.className = 'oj-mp-backdrop';
    m.innerHTML = '<div class="oj-mp" role="dialog" aria-modal="true" aria-labelledby="oj-mp-title">'
      + '<div class="oj-mp-head"><h3 id="oj-mp-title">Email preview</h3><button type="button" class="oj-mp-x" aria-label="Close the preview" onclick="OnboardingJourney.closeEmailPreview()">×</button></div>'
      + '<dl class="oj-mp-meta"><dt>To</dt><dd>' + esc(pv.to || '—') + '</dd><dt>Subject</dt><dd>' + esc(pv.subject || '') + '</dd></dl>'
      + (pv.sendable
        ? '<div class="ob-note is-info oj-mp-ok">Addressed to the applicant by name. This is exactly what they will receive' + (prefix === 'e' ? ', with the Letter of Offer attached.' : ', with the ZIP attached.') + '</div>'
        : '<div class="ob-note is-warn oj-mp-block" role="alert"><strong>This email cannot be sent yet.</strong> ' + esc((pv.check && pv.check.error) || 'It is not addressed to the applicant by name.') + '</div>')
      + '<div class="oj-mp-tabs" role="tablist"><button type="button" role="tab" class="is-on" aria-selected="true" data-v="html">Email</button><button type="button" role="tab" aria-selected="false" data-v="text">Plain-text version</button></div>'
      + '<iframe class="oj-mp-frame" title="Email preview" sandbox=""></iframe>'
      + '<pre class="oj-mp-text" hidden></pre>'
      + '<div class="oj-actions oj-mp-actions">'
      + (pv.sendable && then === 'draft' ? btn(prefix === 'e' ? 'Create the Outlook draft' : 'Create the Outlook draft with the ZIP attached', '', 'oj-btn-primary oj-mp-go') : '')
      + (pv.sendable && then === 'mail' ? btn('Open in my mail app', '', 'oj-btn-primary oj-mp-go') : '')
      + btn(pv.sendable && then ? 'Back to editing' : 'Close', 'OnboardingJourney.closeEmailPreview()')
      + '</div></div>';
    doc.body.appendChild(m);
    m.querySelector('.oj-mp-frame').srcdoc = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}</style></head><body>' + pv.html + '</body></html>';
    m.querySelector('.oj-mp-text').textContent = pv.text || '';
    Array.prototype.forEach.call(m.querySelectorAll('.oj-mp-tabs button'), function (b) {
      b.addEventListener('click', function () {
        var txt = b.getAttribute('data-v') === 'text';
        Array.prototype.forEach.call(m.querySelectorAll('.oj-mp-tabs button'), function (o) { o.classList.toggle('is-on', o === b); o.setAttribute('aria-selected', String(o === b)); });
        m.querySelector('.oj-mp-frame').hidden = txt; m.querySelector('.oj-mp-text').hidden = !txt;
      });
    });
    var go = m.querySelector('.oj-mp-go');
    if (go) go.addEventListener('click', function () {
      closeEmailPreview();
      if (then === 'mail') return openInMailAppNow(prefix, attachmentUrl, pv);
      return prefix === 'e' ? createDraftNow() : packCreateDraftNow(phase);
    });
    m.addEventListener('click', function (ev) { if (ev.target === m) closeEmailPreview(); });
    doc.addEventListener('keydown', previewKey);
    var focusEl = go || m.querySelector('.oj-mp-x'); if (focusEl) focusEl.focus();
  }

  /** Puts the message on the clipboard as HTML + plain text. Returns true when it could. */
  function copyFormattedEmail(html, plain) {
    try {
      var clip = global.navigator && global.navigator.clipboard;
      if (!clip || typeof global.ClipboardItem !== 'function') return false;
      clip.write([new global.ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]).catch(function () {});
      return true;
    } catch (_) { return false; }
  }

  /**
   * The three emails are plain text with light marks — **bold**, *italic*,
   * __underline__ — rendered when the Outlook draft is made. The toolbar
   * wraps (or unwraps) whatever is selected in the textarea.
   */

  function emailToolbar(textareaId) {
    var b = function (mark, label, title, cls) {
      return '<button type="button" class="oj-fmt-btn ' + cls + '" title="' + title + '" aria-label="' + title + '" onmousedown="event.preventDefault()" onclick="OnboardingJourney.emailMark(\'' + textareaId + '\', \'' + mark + '\')">' + label + '</button>';
    };
    var h = function (cmd, label, title) {
      return '<button type="button" class="oj-fmt-btn is-hist" title="' + title + '" aria-label="' + title + '" onmousedown="event.preventDefault()" onclick="OnboardingJourney.emailHistory(\'' + textareaId + '\', \'' + cmd + '\')">' + label + '</button>';
    };
    return '<div class="oj-fmt-bar" role="toolbar" aria-label="Formatting">' + b('**', 'B', 'Bold (Ctrl+B)', 'is-b') + b('*', 'I', 'Italic (Ctrl+I)', 'is-i') + b('__', 'U', 'Underline (Ctrl+U)', 'is-u')
      + '<span class="oj-fmt-sep" aria-hidden="true"></span>' + h('undo', '&#x21B6;', 'Undo (Ctrl+Z)') + h('redo', '&#x21B7;', 'Redo (Ctrl+Shift+Z)')
      + '</div>';
  }
  /** Undo / redo in the email textarea, using the browser's own history. */
  function emailHistory(textareaId, cmd) {
    var ta = doc.getElementById(textareaId); if (!ta) return;
    ta.focus();
    try { doc.execCommand(cmd === 'redo' ? 'redo' : 'undo'); } catch (_) {}
  }
  function emailMark(textareaId, mark) {
    var ta = doc.getElementById(textareaId); if (!ta) return;
    var a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
    var sel = v.slice(a, b);
    // Trim the selection to the words, so the mark never wraps a space.
    var lead = (/^\s*/.exec(sel) || [''])[0].length, trail = (/\s*$/.exec(sel) || [''])[0].length;
    if (sel.trim()) { a += lead; b -= trail; sel = v.slice(a, b); }
    var n = mark.length; var next, ca, cb;
    if (sel.length >= 2 * n && sel.slice(0, n) === mark && sel.slice(-n) === mark) {
      next = sel.slice(n, -n); ca = a; cb = a + next.length;                                       // unwrap inside
    } else if (v.slice(a - n, a) === mark && v.slice(b, b + n) === mark) {
      next = sel; a -= n; b += n; ca = a; cb = a + next.length;                                      // unwrap around
    } else {
      next = mark + sel + mark; ca = sel ? a : a + n; cb = sel ? a + next.length : a + n;            // wrap; empty → caret between marks
    }
    ta.focus();
    // insertText goes through the browser's undo stack (setRangeText does not),
    // so Ctrl+Z and the Undo button can take the mark back off.
    var done = false;
    try { ta.setSelectionRange(a, b); done = doc.execCommand('insertText', false, next) && ta.value.slice(a, a + next.length) === next; } catch (_) { done = false; }
    if (!done) {
      if (typeof ta.setRangeText === 'function') ta.setRangeText(next, a, b, 'preserve');
      else ta.value = v.slice(0, a) + next + v.slice(b);
    }
    ta.selectionStart = ca; ta.selectionEnd = cb;
  }
  /** Ctrl/Cmd+B, I, U inside an email textarea. */
  function emailKey(ev) {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    var mark = { b: '**', i: '*', u: '__' }[ev.key.toLowerCase()];
    if (!mark) return;
    ev.preventDefault(); emailMark(ev.target.id, mark);
  }

  function readEmail() {
    var sub = doc.getElementById('oj-e-subject'); var body = doc.getElementById('oj-e-body');
    return { subject: sub ? sub.value.trim() : undefined, body: body ? body.value : undefined };
  }
  function saveEmail() { return act('/offer/email', readEmail(), 'Email wording saved.', 'PUT'); }
  function resetEmail() { return act('/offer/email/reset', {}, 'Email reset to the template.'); }

  /** Every send goes through the preview: the Owner sees exactly what the applicant receives first. */
  function createDraft() { return previewEmail('e', 'draft'); }
  async function createDraftNow() {
    var e = readEmail();
    if (e.subject !== undefined && !e.subject) return toast('Give the email a subject.', true);
    if (e.body !== undefined && !e.body.trim()) return toast('The email needs a message.', true);
    var res = await act('/offer/email/draft', e, null);
    if (!res) return;
    if (res.delivery) {
      toast(res.delivery.message, false);
      if (res.delivery.webLink) global.open(res.delivery.webLink, '_blank', 'noopener');
    }
  }
  async function markSent() {
    if (!await portalConfirm('Mark the letter of offer as sent? The record moves to waiting for the signed copy.')) return;
    return act('/offer/mark-sent', {}, 'Marked as sent. Waiting for the signed letter.');
  }
  function unmarkSent() { return act('/offer/unmark-sent', {}, 'Back to not sent.'); }
  async function verifyOffer() {
    var Sg = S.record && S.record.signed; var check = Sg && Sg.check;
    var flagged = check && check.status !== 'ok';
    var q = flagged
      ? 'The portal\'s reading of the signed letter flagged: ' + (check.issues || []).map(function (i) { return i.message; }).join('; ') + '. Submit it anyway? Phase 1 completes; you then release the onboarding to the starter when you are ready.'
      : 'Submit the signed letter of offer? Phase 1 completes; you then release the onboarding to the starter when you are ready.';
    if (!await portalConfirm(q, flagged ? { danger: true } : undefined)) return;
    return act('/offer/verify', flagged ? { acknowledge: true } : {}, 'Submitted — the offer is accepted. Release the onboarding next.');
  }
  async function declineOffer() {
    if (!await portalConfirm('Record that the candidate declined?')) return;
    return act('/offer/decline', {}, 'Recorded as declined.');
  }

  async function withdrawOffer() {
    if (!await portalConfirm('Withdraw this letter of offer?', { danger: true })) return;
    return act('/offer/withdraw', {}, 'Offer withdrawn.');
  }

  async function skipOffer() {
    if (!await portalConfirm('Skip the letter of offer? You then release the onboarding to the starter.')) return;
    return act('/offer/skip', {}, 'Letter marked as not required. Release the onboarding next.');
  }

  async function release() {
    if (!await portalConfirm('Release the onboarding? The starter\'s portal account is created and they receive an invitation link to set their own password.')) return;
    var res = await act('/release', {}, function (r) { return (r.release && r.release.message) || r.error || 'Released.'; });
    if (res && res.release && res.release.onboardingUrl && !res.release.emailSent) {
      S.inviteUrl = res.release.onboardingUrl;
      var pane = doc.getElementById('oj-view'); if (pane && S.record) drawRecord(pane);
    }
    return res;
  }

  async function runTask(code) {
    if (code === 'portal_access') {
      var r = S.record && S.record.record;
      if (!await portalConfirm('Activate ' + ((r && r.applicantName) || 'this person') + ' now? Their account becomes a ' + titleCase((r && r.proposedRole) || 'staff') + ' account and they can use the portal straight away.')) return;
    }
    return act('/tasks/' + encodeURIComponent(code) + '/run', {}, code === 'portal_access' ? 'Activated.' : 'Done.');
  }

  // ── The portal route: record documents, invitation, package version ──
  async function attachRecordDoc(kind, input) {
    var box = doc.getElementById('oj-own-' + kind); var file = input && input.files && input.files[0]; if (!file) return;
    var was = box && Array.prototype.slice.call(box.childNodes);
    if (box) { box.textContent = ''; box.insertAdjacentHTML('beforeend', '<p class="oj-reading" role="status"><i class="oj-spin" aria-hidden="true"></i>Uploading ' + esc(file.name) + '</p>'); }
    var res = await uploadTo(input, '/documents/' + encodeURIComponent(kind), kind === 'contract' ? 'Contract' : 'Position description');
    if (box && box.isConnected && !(res && res.ok)) { box.textContent = ''; was.forEach(function (n) { box.appendChild(n); }); }
    return res;
  }
  function generateContract() {
    return act('/documents/contract/generate', {}, 'Contract generated from the template and the agreed terms.');
  }
  async function removeRecordDoc(kind) {
    if (!await portalConfirm('Remove this document from the record?', { danger: true })) return;
    return act('/documents/' + encodeURIComponent(kind), {}, 'Removed.', 'DELETE');
  }
  async function copyInviteLink() {
    var res = await api('/api/onboarding/assignments/' + encodeURIComponent(S.recordId) + '/invite-link');
    if (!res.ok) { toast(res.error || 'There is no valid link — use Resend to issue a new one.', true); return; }
    S.inviteUrl = res.onboardingUrl;
    var pane = doc.getElementById('oj-view'); if (pane && S.record) drawRecord(pane);
    copy(res.onboardingUrl);
  }
  async function resendInvitation() {
    if (!await portalConfirm('Issue a new invitation link? The previous link stops working.')) return;
    var res = await api('/api/onboarding/assignments/' + encodeURIComponent(S.recordId) + '/resend-invite', { method: 'POST', body: {} });
    if (!res.ok) { toast(res.error, true); return; }
    S.inviteUrl = res.emailSent ? null : res.onboardingUrl;
    toast(res.message || 'A new invitation link has been issued.');
    var fresh = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId));
    if (fresh.ok) S.record = fresh;
    var pane = doc.getElementById('oj-view'); if (pane && S.record) drawRecord(pane);
  }
  async function repinPackage() {
    if (!await portalConfirm('Move this record to the current version of its package? The starter will be asked for what the new version requires.')) return;
    return act('/package-version', { confirm: true }, 'The record now uses the current package version.');
  }
  async function task(code, verb) {
    var note;
    if (verb === 'skip') { note = await portalPrompt('Skip this task? Add a short reason for the record.'); if (note === null) return; }
    return taskAct('/tasks/' + encodeURIComponent(code) + '/' + verb, { note: note || undefined }, 'POST', function (d) {
      var t = taskOf(d, code); if (!t) return;
      t.status = { complete: 'done', skip: 'skipped', reopen: 'pending' }[verb] || t.status;
      t.completedAt = verb === 'reopen' ? null : new Date().toISOString(); t.completedByName = null;
      if (note) t.note = note;
    });
  }
  function taskOf(d, code) { return (d.tasks || []).filter(function (t) { return t.code === code; })[0]; }
  /** Put the cursor back where it was after a redraw. */
  function keepingFocus(pane, draw) {
    var a = doc.activeElement; var k = a && pane.contains(a) && a.getAttribute('data-oj-k'); var at = k && /^(new$|notes-)/.test(k) ? [a.selectionStart, a.selectionEnd] : null;
    draw();
    var b = k && pane.querySelector('[data-oj-k="' + k + '"]'); if (!b) return;
    b.focus({ preventScroll: true }); if (at) b.setSelectionRange(at[0], at[1]);
  }
  /** Draw the checklist alone: nothing else on the page moves. */
  function drawTasks() {
    var pane = doc.getElementById('oj-view'); var box = pane && pane.querySelector('[data-oj-setup]'); if (!box || !S.record) return;
    var t = doc.createElement('div'); t.innerHTML = inductionPanel(S.record);
    var fresh = t.querySelector('[data-oj-setup]'); if (!fresh) return;
    keepingFocus(pane, function () { box.replaceWith(fresh); });
  }
  /** A press on the checklist: shown at once, saved in order behind it. The rest of the page follows when the last one is saved. */
  async function taskAct(rest, body, method, patch) {
    var id = S.recordId; if (!id || !S.record) return null;
    patch(S.record); drawTasks();
    var path = '/api/onboarding/journey/records/' + encodeURIComponent(id);
    var res = await inTurn(id, function () { return api(path + rest, { method: method, body: body }); });
    if (!res.ok) { toast(res.error, true); TASK_MISSED[id] = true; }
    if (ACT[id] || id !== S.recordId) return res;
    var fresh = res;
    if (TASK_MISSED[id] || !res.record) { // something was refused: show what is really saved
      delete TASK_MISSED[id];
      var turn = S.refreshTurn = (S.refreshTurn || 0) + 1;
      fresh = await api(path); if (!fresh.ok || turn !== S.refreshTurn || ACT[id] || id !== S.recordId) return res;
    }
    S.record = fresh;
    var pane = doc.getElementById('oj-view'); if (!pane || S.view !== 'record') return res;
    var a = doc.activeElement;
    // A list or calendar that is open would close under the hand: leave it, and catch up after.
    if (a && pane.contains(a) && (a.tagName === 'SELECT' || a.type === 'date')) { UP.owed = true; if (!UP.timer) UP.timer = setTimeout(readingTick, 1200); return res; }
    if (hasUnsavedTyping(pane)) drawTasks(); else keepingFocus(pane, function () { redrawInPlace(pane); });
    return res;
  }
  var TASK_MISSED = {};
  function addTask(ev) {
    if (ev) ev.preventDefault();
    var title = (draft('new') || '').trim();
    if (!title) { toast('Type what needs doing first.', true); return false; }
    var code = 'own_'; while (code.length < 20) code += Math.floor(Math.random() * 36).toString(36);
    taskDraft('new');
    taskAct('/tasks', { code: code, title: title }, 'POST', function (d) { d.tasks.push({ code: code, title: title, status: 'pending', own: true, detail: {} }); }).then(function (res) {
      if (res && !res.ok && !draft('new')) { taskDraft('new', title); drawTasks(); } // refused: what was typed is not lost
    });
    var box = doc.getElementById('oj-task-new'); if (box) box.focus({ preventScroll: true });
    return false;
  }
  async function removeTask(code) {
    var t = S.record && taskOf(S.record, code); if (!t) return;
    if (!await portalConfirm('Remove "' + t.title + '" from this checklist?' + (t.notes ? ' Its notes go too.' : ''), { danger: true })) return;
    taskDraft('notes-' + code);
    return taskAct('/tasks/' + encodeURIComponent(code), {}, 'DELETE', function (d) { d.tasks = d.tasks.filter(function (x) { return x.code !== code; }); });
  }
  function openTaskNotes(code) {
    var t = S.record && taskOf(S.record, code); if (!t) return;
    taskDraft('notes-' + code, t.notes || ''); drawTasks();
    var box = doc.getElementById('oj-tn-' + code); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
  }
  function closeTaskNotes(code) {
    taskDraft('notes-' + code); drawTasks();
    var b = doc.querySelector('[data-oj-k="open-' + code + '"]'); if (b) b.focus({ preventScroll: true });
  }
  async function saveTaskNotes(code) {
    var notes = (draft('notes-' + code) || '').trim(); closeTaskNotes(code);
    var res = await taskAct('/tasks/' + encodeURIComponent(code) + '/notes', { notes: notes }, 'PUT', function (d) { var t = taskOf(d, code); if (t) t.notes = notes || null; });
    if (res && !res.ok && draft('notes-' + code) === undefined) { taskDraft('notes-' + code, notes); drawTasks(); } // refused: what was typed is not lost
    return res;
  }
  function assignTask(code, assigneeUserId, dueAt) {
    var body = {};
    if (assigneeUserId !== null && assigneeUserId !== undefined) body.assigneeUserId = assigneeUserId || null;
    if (dueAt !== undefined) body.dueAt = dueAt || null;
    return taskAct('/tasks/' + encodeURIComponent(code), body, 'PATCH', function (d) {
      var t = taskOf(d, code); if (!t) return;
      if ('assigneeUserId' in body) t.assigneeUserId = body.assigneeUserId;
      if ('dueAt' in body) { t.dueAt = body.dueAt; t.overdue = !!body.dueAt && new Date(body.dueAt) < new Date(); }
    });
  }

  // ── Phase 2: the document pack ──
  function packPath(rest, phase) { return (phase === 'induction' ? '/induction' : '/pack') + rest; }
  async function packAct(rest, body, okMessage, method, phase) {
    var res = await act(packPath(rest, phase), body, null, method);
    if (!res) return null;
    if (res.pack && S.record) {
      if (res.pack.phase === 'induction') S.record.induction = Object.assign({}, S.record.induction || {}, res.pack); else S.record.pack = res.pack;
      var pane = doc.getElementById('oj-view'); if (pane) drawRecord(pane);
    }
    if (okMessage && res.ok !== false) toast(typeof okMessage === 'function' ? okMessage(res) : okMessage);
    return res;
  }
  function phaseOfItem(id) {
    var ind = (S.record && S.record.induction && S.record.induction.items) || [];
    return ind.some(function (i) { return i.id === id; }) ? 'induction' : 'documentation';
  }
  async function packRestoreDefaults(phase) {
    if (!await portalConfirm('Restore the default ' + (phase === 'induction' ? 'induction' : 'documentation') + ' pack for this person? Removed defaults come back; added documents are removed.')) return;
    return refreshRecordAfter(packAct('/restore-defaults', {}, 'Defaults restored.', 'POST', phase));
  }
  async function approvePayrollSetup() {
    if (!await portalConfirm('Approve the payroll set for Xero? Bank details are approved with it, and the set is frozen as the version that will be sent.')) return;
    return returnsAct('/payroll-setup/approve', {}, 'Approved for Xero.');
  }
  function packPrepare() { return refreshRecordAfter(packAct('/prepare', {}, 'Pack prepared.')); }
  async function packItem(id, verb) {
    if (verb === 'remove' && !await portalConfirm('Remove this document from this person\'s pack?', { danger: true })) return;
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/' + verb, {}, verb === 'remove' ? 'Removed from this pack only.' : 'Restored.', 'POST', phaseOfItem(id)));
  }
  function packFlag(id, field, value) { var body = {}; body[field] = value; return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id), body, null, 'PATCH', phaseOfItem(id))); }
  async function packRename(id, current) {
    var title = await portalPrompt('Document name as it will appear in the pack:', current || '');
    if (title === null) return; if (!title.trim()) return toast('Give the document a name.', true);
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id), { title: title.trim() }, 'Renamed.', 'PATCH', phaseOfItem(id)));
  }
  async function packUploadFile(id, input) {
    var file = fileFrom(input);
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast('That file is larger than 10 MB.', true); input.value = ''; return; }
    var ext = String(file.name).split('.').pop().toLowerCase();
    var mime = MIMES[ext] || (ext === 'doc' ? 'application/msword' : file.type);
    var b64; try { b64 = await readFileAsBase64(file); } catch (_) { toast('The file could not be read.', true); return; }
    input.value = '';
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/file', { fileName: file.name, fileMime: mime, fileData: b64 }, 'File replaced for this person only.', 'POST', phaseOfItem(id)));
  }
  async function packRevertFile(id) {
    var all = ((S.record && S.record.pack) ? S.record.pack.items : []).concat((S.record && S.record.induction) ? S.record.induction.items : []);
    var i = all.filter(function (x) { return x.id === id; })[0];
    var hasLibrary = !!(i && i.library);
    if (!hasLibrary && !await portalConfirm('Remove the attached file? The document stays in the pack with no file until you attach another.', { danger: true })) return;
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/file', {}, hasLibrary ? 'Back to the library copy.' : 'File removed — attach the right one when ready.', 'DELETE', phaseOfItem(id)));
  }
  /** Files dropped on a document: the first fills an empty slot, everything else is attached alongside. */
  function packDropFiles(id, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var all = ((S.record && S.record.pack) ? S.record.pack.items : []).concat((S.record && S.record.induction) ? S.record.induction.items : []);
    var i = all.filter(function (x) { return x.id === id; })[0];
    var hasFile = !!(i && i.file && i.file.previewUrl && !i.file.placeholder);
    if (hasFile) return packAddAttachments(id, list);
    packUploadFile(id, list[0]).then(function () { if (list.length > 1) return packAddAttachments(id, list.slice(1)); });
  }
  /** Extra files on one document. Several at once; each lands as its own attachment. */
  async function packAddAttachments(id, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var ok = 0;
    for (var n = 0; n < list.length; n++) {
      var file = list[n];
      if (file.size > 10 * 1024 * 1024) { toast(file.name + ' is larger than 10 MB — skipped.', true); continue; }
      var ext = String(file.name).split('.').pop().toLowerCase();
      var b64; try { b64 = await readFileAsBase64(file); } catch (_) { toast(file.name + ' could not be read.', true); continue; }
      var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + packPath('/items/' + encodeURIComponent(id) + '/attachments', phaseOfItem(id)), { method: 'POST', body: {
        fileName: file.name, fileMime: MIMES[ext] || (ext === 'doc' ? 'application/msword' : file.type), fileData: b64,
      } });
      if (res.ok) ok += 1; else toast(file.name + ': ' + res.error, true);
    }
    if (ok) toast(ok === 1 ? 'Attached.' : ok + ' files attached.');
    return refreshRecordAfter(Promise.resolve({ ok: true }));
  }
  async function packRenameFile(id, current) {
    var name = await portalPrompt('File name as it will appear in the pack:', current || '');
    if (name === null) return; if (!name.trim()) return toast('Give the file a name.', true);
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/file', { fileName: name.trim() }, 'File renamed.', 'PATCH', phaseOfItem(id)));
  }
  async function packRenameAttachment(id, attachmentId, current) {
    var name = await portalPrompt('Attachment name as it will appear in the pack:', current || '');
    if (name === null) return; if (!name.trim()) return toast('Give the attachment a name.', true);
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(attachmentId), { fileName: name.trim() }, 'Renamed.', 'PATCH', phaseOfItem(id)));
  }
  function packRemoveAttachment(id, attachmentId) {
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(attachmentId), {}, 'Attachment removed.', 'DELETE', phaseOfItem(id)));
  }

  /** × on a file: off immediately, no dialog — the row stays, so the right file can go on. */
  function packRemoveFileNow(id) {
    var all = ((S.record && S.record.pack) ? S.record.pack.items : []).concat((S.record && S.record.induction) ? S.record.induction.items : []);
    var i = all.filter(function (x) { return x.id === id; })[0];
    var src = i && i.file ? i.file.source : 'own';
    if (src !== 'own') {
      // The library's own copy cannot be detached from its document, so the document leaves the pack.
      return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/remove', {}, 'Taken out of this pack. Add it again from the library if that was a slip.', 'POST', phaseOfItem(id)));
    }
    var hasLibrary = !!(i && i.library);
    return refreshRecordAfter(packAct('/items/' + encodeURIComponent(id) + '/file', {}, hasLibrary ? 'File removed — back to the library copy.' : 'File removed.', 'DELETE', phaseOfItem(id)));
  }

  /** Several files onto a section: each becomes its own document there, named after the file. */
  async function packAttachToSection(phase, section, files) {
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var ok = 0;
    for (var n = 0; n < list.length; n++) {
      var file = list[n];
      if (file.size > 10 * 1024 * 1024) { toast(file.name + ' is larger than 10 MB — skipped.', true); continue; }
      var ext = String(file.name).split('.').pop().toLowerCase();
      if (!MIMES[ext] && ext !== 'doc') { toast(file.name + ' is not a PDF, Word, PNG or JPEG — skipped.', true); continue; }
      var b64; try { b64 = await readFileAsBase64(file); } catch (_) { toast(file.name + ' could not be read.', true); continue; }
      var stem = file.name.replace(/\.[^.]+$/, ''); try { stem = decodeURIComponent(stem); } catch (_) { /* keep as typed */ }
      var title = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || file.name;
      var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + packPath('/items', phase), { method: 'POST', body: {
        title: title, section: section, sendsDocument: true, employeeReturns: false, requiresVerification: false, required: false,
        fileName: file.name, fileMime: MIMES[ext] || (ext === 'doc' ? 'application/msword' : file.type), fileData: b64,
      } });
      if (res.ok) ok += 1; else toast(file.name + ': ' + res.error, true);
    }
    if (ok) toast(ok === 1 ? 'Added to the pack.' : ok + ' documents added to the pack.');
    return refreshRecordAfter(Promise.resolve({ ok: true }));
  }

  function packPreview(id) {
    var all = ((S.record && S.record.pack) ? S.record.pack.items : []).concat((S.record && S.record.induction) ? S.record.induction.items : []);
    var i = all.filter(function (x) { return x.id === id; })[0];
    if (!i || !i.file || !i.file.previewUrl) return;
    var kind = i.file.previewKind;
    if ((kind === 'pdf' || kind === 'docx' || kind === 'image' || kind === 'text') && global.DocPreview && typeof global.DocPreview.open === 'function') {
      global.DocPreview.open({ kind: kind, url: i.file.previewUrl + '?rev=' + Date.now(), downloadUrl: i.file.downloadUrl, title: i.title, meta: (i.file.source === 'own' ? 'Your copy' : i.file.source === 'body' ? 'Library text' : 'Library copy') + (i.file.fileName ? ' · ' + i.file.fileName : '') });
    } else {
      global.open(i.file.previewUrl, '_blank', 'noopener');
    }
  }
  function packPreviewAttachment(id, attachmentId) {
    var all = ((S.record && S.record.pack) ? S.record.pack.items : []).concat((S.record && S.record.induction) ? S.record.induction.items : []);
    var i = all.filter(function (x) { return x.id === id; })[0];
    var a = i && (i.attachments || []).filter(function (x) { return x.id === attachmentId; })[0];
    if (!a) return;
    if ((a.previewKind === 'pdf' || a.previewKind === 'docx' || a.previewKind === 'image') && global.DocPreview && typeof global.DocPreview.open === 'function') {
      global.DocPreview.open({ kind: a.previewKind, url: a.previewUrl + '?rev=' + Date.now(), downloadUrl: a.downloadUrl, title: i.title, meta: 'Attachment · ' + a.fileName });
    } else {
      global.open(a.downloadUrl || a.previewUrl, '_blank', 'noopener');
    }
  }
  /** Open the add-document form; a section pins the new document to that heading. */
  async function packAddOpen(phase, section) {
    phase = phase || 'documentation';
    S.addPhase = phase; S.addSection = section || null;
    var host = doc.getElementById('oj-pack-add-' + phase);
    if (!host) return;
    host.hidden = false;
    host.innerHTML = spinner('Loading the library…');
    var lib = await api('/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + packPath('/library', phase));
    if (!lib.ok) { host.innerHTML = '<div class="ob-note is-danger">' + esc(lib.error) + '</div>'; return; }
    var opts = [['', '— Choose a library document —']].concat(lib.documents.filter(function (d) { return !d.alreadyInPack; }).map(function (d) {
      return [d.id, d.title + (d.hasFile ? '' : d.contentStatus === 'link_only' ? ' (official link — no file)' : ' (no file yet)')];
    }));
    host.innerHTML = '<div class="oj-panel oj-add">'
      + '<h3>Add a document to ' + (S.addSection ? '<em>' + esc(SECTION_LABELS[S.addSection] || titleCase(S.addSection)) + '</em>' : 'this pack') + '</h3>'
      + '<div class="oj-grid2">'
      + field('oj-pa-doc', 'From the library', select('oj-pa-doc', opts, ''), 'Or leave blank and upload a file below.')
      + field('oj-pa-title', 'Name (optional when choosing from the library)', input('oj-pa-title', 'text', '', 'maxlength="250"'))
      + '</div>'
      + '<div class="oj-check-row">'
      + '<label class="oj-check"><input type="checkbox" id="oj-pa-sends" checked> A file is sent in the pack</label>'
      + '<label class="oj-check"><input type="checkbox" id="oj-pa-returns"> The employee returns it</label>'
      + '<label class="oj-check"><input type="checkbox" id="oj-pa-verifies"> We verify it</label>'
      + '<label class="oj-check"><input type="checkbox" id="oj-pa-required" checked> Required</label>'
      + '</div>'
      + '<div class="oj-field"><label for="oj-pa-file">Upload a file (PDF, Word, PNG or JPEG)</label><input id="oj-pa-file" type="file" accept=".pdf,.docx,.doc,.png,.jpg,.jpeg"></div>'
      + '<div class="oj-actions">' + btn('Add to this pack', 'OnboardingJourney.packAddSubmit()', 'oj-btn-primary') + btn('Cancel', 'OnboardingJourney.packAddClose()') + '</div>'
      + '</div>';
    host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function packAddClose() { var host = doc.getElementById('oj-pack-add-' + (S.addPhase || 'documentation')); if (host) { host.hidden = true; host.innerHTML = ''; } }
  async function packAddSubmit() {
    var v = function (id) { var el = doc.getElementById(id); return el ? el.value.trim() : ''; };
    var ck = function (id) { var el = doc.getElementById(id); return !!(el && el.checked); };
    var body = { documentId: v('oj-pa-doc') || null, title: v('oj-pa-title') || null, sendsDocument: ck('oj-pa-sends'), employeeReturns: ck('oj-pa-returns'), requiresVerification: ck('oj-pa-verifies'), required: ck('oj-pa-required'), section: S.addSection || undefined };
    var fileEl = doc.getElementById('oj-pa-file');
    var file = fileEl && fileEl.files && fileEl.files[0];
    if (!body.documentId && !body.title) return toast('Choose a library document or give the new document a name.', true);
    if (file) {
      if (file.size > 10 * 1024 * 1024) return toast('That file is larger than 10 MB.', true);
      var ext = String(file.name).split('.').pop().toLowerCase();
      body.fileName = file.name; body.fileMime = MIMES[ext] || (ext === 'doc' ? 'application/msword' : file.type);
      try { body.fileData = await readFileAsBase64(file); } catch (_) { return toast('The file could not be read.', true); }
    }
    var res = await packAct('/items', body, 'Added to this pack.', 'POST', S.addPhase || 'documentation');
    if (res && res.ok !== false) { packAddClose(); return refreshRecordAfter(Promise.resolve(res)); }
  }
  function readPackEmail(phase) {
    var sfx = phase === 'induction' ? 'ie' : 'pe';
    var sub = doc.getElementById('oj-' + sfx + '-subject'); var body = doc.getElementById('oj-' + sfx + '-body');
    return { subject: sub ? sub.value.trim() : undefined, body: body ? body.value : undefined };
  }
  function packSaveEmail(phase) { return packAct('/email', readPackEmail(phase), 'Email wording saved.', 'PUT', phase); }
  function packResetEmail(phase) { return packAct('/email/reset', {}, 'Email reset to the template.', 'POST', phase); }
  function packCreateDraft(phase) { return previewEmail(phase === 'induction' ? 'ie' : 'pe', 'draft'); }
  async function packCreateDraftNow(phase) {
    var e = readPackEmail(phase);
    if (e.subject !== undefined && !e.subject) return toast('Give the email a subject.', true);
    if (e.body !== undefined && !e.body.trim()) return toast('The email needs a message.', true);
    var res = await packAct('/email/draft', e, null, 'POST', phase);
    if (!res) return;
    if (res.blockers) toast('Phase 3 is not ready: ' + res.blockers.join('; '), true);
    if (res.delivery) {
      toast(res.delivery.message, false);
      if (res.delivery.webLink) global.open(res.delivery.webLink, '_blank', 'noopener');
    }
    return refreshRecordAfter(Promise.resolve(res));
  }
  async function packMarkSent(phase) {
    if (!await portalConfirm(phase === 'induction' ? 'Mark the Internal Induction as sent? The record tracks the induction items from here.' : 'Mark the onboarding documentation as sent? The record moves to waiting for the returned documents.')) return;
    return refreshRecordAfter(packAct('/mark-sent', {}, phase === 'induction' ? 'Internal Induction Sent.' : 'Marked as sent. Waiting for the returned documentation.', 'POST', phase));
  }
  function packUnmarkSent(phase) { return refreshRecordAfter(packAct('/unmark-sent', {}, 'Back to not sent.', 'POST', phase)); }

  // ── The return leg ──
  /**
   * EVERY PRESS IS ANSWERED AT ONCE. What can be foreseen (a file leaving its
   * slot, a document verified) is shown straight away by `patch`; anything else
   * turns the pressed button into a turning wheel. The server is asked one
   * thing at a time, in the order pressed, so a second press is never dropped,
   * and the page is put right from the server once all are done.
   */
  var TURN = {}; var ACT = {}; var IN_HAND = {}; var PRESSED = null;
  function inTurn(id, job) {
    ACT[id] = (ACT[id] || 0) + 1;
    S.refreshTurn = (S.refreshTurn || 0) + 1; // a copy of the record asked for before this press is out of date
    var p = (TURN[id] || Promise.resolve()).then(job).then(function (x) { ACT[id] -= 1; return x; }, function () { ACT[id] -= 1; return { ok: false, error: 'That did not go through. Please try again.' }; });
    TURN[id] = p;
    return p;
  }
  function working(b) {
    if (!b || !b.isConnected || b.disabled) return function () {};
    var was = b.innerHTML; b.disabled = true; b.classList.add('is-working'); b.setAttribute('aria-busy', 'true');
    b.innerHTML = '<i class="oj-spin" aria-hidden="true"></i> ' + was;
    return function () { if (!b.isConnected) return; b.innerHTML = was; b.disabled = false; b.classList.remove('is-working'); b.removeAttribute('aria-busy'); };
  }
  doc.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('button.oj-btn, a[href*="/download"]') : null; if (!b) return;
    if (b.tagName === 'BUTTON') { if (b.closest('#oj-view')) PRESSED = b; return; }
    // A download starts in its own time; the press still shows.
    if (!b.closest('#oj-view, .dp-overlay, #dp-overlay') || b.classList.contains('is-fetching')) return;
    b.classList.add('is-fetching'); setTimeout(function () { b.classList.remove('is-fetching'); }, 2500);
  }, true);
  /** Draw the document lists again from what is held, nothing else. */
  function drawLists() {
    var pane = doc.getElementById('oj-view'); var d = S.record; if (!pane || S.view !== 'record' || !d) return;
    var live = pane.querySelectorAll('[data-oj-live]');
    if (!pane.querySelector('[data-oj-live="returns"]')) { if (!hasUnsavedTyping(pane)) redrawInPlace(pane); return; }
    keepingPlace(pane, function () {
      Array.prototype.forEach.call(live, function (x) { x.innerHTML = x.getAttribute('data-oj-live') === 'returns' ? returnsPanelInner(d) : attentionLive(d); });
    });
  }
  function refreshSoon(recordId) {
    if (recordId !== S.recordId) { if (S.record && S.record.record && S.record.record.id === recordId) S.record = null; return Promise.resolve(); }
    UP.owed = true;
    return quietRefresh().then(function () { if (UP.owed && !UP.timer) UP.timer = setTimeout(readingTick, 1200); });
  }
  async function returnsAct(rest, body, okMessage, method, patch) {
    var id = S.recordId; var key = id + rest; if (IN_HAND[key]) return null;
    IN_HAND[key] = true;
    var before = null; var restore = null;
    if (patch && S.record) { before = JSON.stringify(S.record); patch(S.record); S.refreshTurn = (S.refreshTurn || 0) + 1; drawLists(); }
    else restore = working(PRESSED);
    var res = await inTurn(id, function () { return api('/api/onboarding/journey/records/' + encodeURIComponent(id) + rest, { method: method || 'POST', body: body || {} }); });
    delete IN_HAND[key];
    if (!res.ok) {
      if (res.code !== 'confirm_needed') toast(res.error, true);
      if (before && !ACT[id] && id === S.recordId) { S.record = JSON.parse(before); drawLists(); }
      if (restore) restore();
    } else if (okMessage) toast(typeof okMessage === 'function' ? okMessage(res) : okMessage);
    if (!ACT[id] && (res.ok || before)) { if (patch) await refreshSoon(id); else await refreshRecordAfter(Promise.resolve({ ok: true })); }
    if (restore) restore();
    return res;
  }
  // What a press does to the lists, before the server confirms it.
  function movedTo(itemId, progress, more) { return function (d) { var i = packItemById(d, itemId); if (i) Object.assign(i, { progress: progress, attentionReason: null }, more || {}); }; }
  function placedOn(docId, itemId) {
    return function (d) { var x = returnById(d, docId); if (!x) return; Object.assign(x, { packItemId: itemId, matchStatus: 'manual' }); movedTo(itemId, 'received')(d); };
  }
  function takenOut(docId, gone) {
    return function (d) {
      var x = returnById(d, docId); if (!x) return; var itemId = x.packItemId;
      x.packItemId = null; x.matchStatus = 'manual'; if (gone) x.status = 'archived';
      d.attention = (d.attention || []).filter(function (a) { return !(gone && a.action && a.action.returnedDocumentId === docId); });
      if (itemId && !(d.returnedDocuments || []).some(function (y) { return y.status === 'active' && y.packItemId === itemId; })) movedTo(itemId, 'awaiting_return')(d);
    };
  }
  var RETURN_EXTS = { pdf: 1, docx: 1, doc: 1, png: 1, jpg: 1, jpeg: 1, txt: 1, zip: 1 };
  /**
   * UPLOADS RUN ON THEIR OWN. Each file is sent by itself and answered as soon
   * as it is stored; the server reads it afterwards. The box in the corner sits
   * outside the page, so it stays while the person moves around, adds more
   * files or opens another record. Nothing here blocks another action.
   */
  var UP = { items: [], seq: 0, sending: 0, box: null, timer: null, watch: {}, seen: {}, owed: false, picking: false };
  var UP_AT_ONCE = 2;

  function uploadReturns(input, packItemId) {
    var files = input && input.files ? Array.prototype.slice.call(input.files) : [];
    input.value = '';
    UP.picking = false;
    if (!files.length || !S.recordId) return;
    var recordId = S.recordId; var skipped = [];
    files.forEach(function (f) {
      var rel = f.webkitRelativePath || f.name; var base = String(f.name);
      if (base.charAt(0) === '.' || /(^|\/)__MACOSX\//.test(rel) || base === 'Thumbs.db') return; // folder noise
      var ext = base.split('.').pop().toLowerCase();
      var it = { n: UP.seq += 1, recordId: recordId, packItemId: packItemId || null, name: base, file: f, state: 'waiting', pct: 0, ids: [], tries: 0,
        title: rel !== base ? rel.split('/').slice(0, -1).join('/') + ' / ' + base : base,
        mime: ext === 'zip' ? 'application/zip' : MIMES[ext] || (ext === 'doc' ? 'application/msword' : ext === 'txt' ? 'text/plain' : f.type) };
      if (!RETURN_EXTS[ext]) { skipped.push(base); return; }
      if (f.size > 10 * 1024 * 1024) { it.state = 'failed'; it.note = 'Larger than 10 MB'; it.file = null; }
      UP.items.push(it);
    });
    if (skipped.length) toast(skipped.length + ' file(s) skipped — not PDF, Word, image, text or ZIP.', true);
    drawUploads(); pumpUploads();
    if (packItemId) drawLists();
  }

  function pumpUploads() {
    while (UP.sending < UP_AT_ONCE) {
      var it = UP.items.filter(function (x) { return x.state === 'waiting'; })[0];
      if (!it) return;
      sendUpload(it);
    }
  }

  async function sendUpload(it) {
    it.state = 'sending'; it.pct = 0; it.tries += 1; UP.sending += 1; drawUploads();
    var res;
    try {
      var data = await readFileAsBase64(it.file);
      res = await postWithProgress('/api/onboarding/journey/records/' + encodeURIComponent(it.recordId) + '/returns',
        { background: true, files: [{ fileName: it.name, fileMime: it.mime, fileData: data, title: it.title, packItemId: it.packItemId || undefined }] },
        function (pct) { it.pct = pct; drawUploads(); });
    } catch (_) { res = { ok: false, status: -1, error: 'The file could not be opened' }; }
    UP.sending -= 1;
    if (res.ok) {
      var stored = res.stored || []; var rejected = res.rejected || [];
      it.file = null;
      it.ids = stored.map(function (x) { return x.id; });
      it.already = stored.length > 0 && stored.every(function (x) { return x.duplicate; });
      it.rejected = rejected.length;
      it.state = 'reading';
      watchReading(it.recordId, true);
    } else if ([0, 502, 503, 504].indexOf(res.status) >= 0 && it.tries < 2) {
      // The same file twice is kept once, so trying again is safe.
      it.state = 'waiting';
    } else { it.state = 'failed'; it.note = res.error; if (it.packItemId) drawLists(); }
    drawUploads(); pumpUploads();
  }

  function postWithProgress(path, body, onPct) {
    return new Promise(function (resolve) {
      var x = new XMLHttpRequest();
      x.open('POST', path); x.withCredentials = true; x.setRequestHeader('Content-Type', 'application/json');
      x.upload.onprogress = function (ev) { if (ev.lengthComputable) onPct(Math.round(ev.loaded / ev.total * 100)); };
      x.onload = function () {
        var d = {}; try { d = JSON.parse(x.responseText) || {}; } catch (_) { d = {}; }
        var ok = x.status >= 200 && x.status < 300;
        resolve(Object.assign(d, { ok: ok, status: x.status, error: ok ? null : d.message || d.error || 'It did not upload (' + x.status + ')' }));
      };
      x.onerror = x.onabort = function () { resolve({ ok: false, status: 0, error: 'The connection dropped' }); };
      x.send(JSON.stringify(body));
    });
  }

  function retryUpload(n) {
    UP.items.forEach(function (x) { if (x.n === n && x.file) { x.state = 'waiting'; x.tries = 0; x.note = null; } });
    drawUploads(); pumpUploads();
  }
  function clearUploads() { UP.items = UP.items.filter(uploadBusy); drawUploads(); }
  function uploadBusy(x) { return x.state === 'waiting' || x.state === 'sending' || x.state === 'reading'; }

  function uploadWords(x) {
    if (x.state === 'waiting') return 'Waiting';
    if (x.state === 'sending') return x.pct < 100 ? 'Uploading ' + x.pct + '%' : 'Saving…';
    if (x.state === 'reading') return 'Uploaded. Reading it…';
    return x.note || '';
  }
  /** How far along a file is. Sending is measured and is the first half; how long reading takes is not known, so it holds at the middle until the file is in. */
  function uploadPart(x) { return x.state === 'sending' ? Math.round(x.pct / 2) : x.state === 'reading' ? 50 : x.state === 'waiting' ? 0 : 100; }
  function minimiseUploads() { UP.min = !UP.min; drawUploads(); }
  /** Rows are kept and only their words change, so the wheels keep turning. */
  function drawUploads() {
    if (!UP.items.length) { if (UP.box) { UP.box.remove(); UP.box = null; } return; }
    if (!UP.box) {
      UP.box = doc.createElement('section');
      UP.box.className = 'oj-up'; UP.box.setAttribute('aria-label', 'Uploads');
      UP.box.innerHTML = '<header><span class="oj-up-sum" role="status"></span><button type="button" class="oj-up-min" onclick="OnboardingJourney.minimiseUploads()"></button><button type="button" class="oj-up-x" onclick="OnboardingJourney.clearUploads()">Clear</button><div class="oj-up-bar" role="progressbar" aria-label="Uploading and reading" aria-valuemin="0" aria-valuemax="100"><i></i></div></header><ul></ul>';
      doc.body.appendChild(UP.box);
    }
    var ul = UP.box.querySelector('ul'); var keep = {};
    UP.items.forEach(function (x) {
      keep['u' + x.n] = 1;
      var li = ul.querySelector('[data-u="u' + x.n + '"]');
      if (!li) {
        li = doc.createElement('li'); li.setAttribute('data-u', 'u' + x.n);
        li.innerHTML = '<i aria-hidden="true"></i><div><strong></strong><span></span><div class="oj-up-bar" aria-hidden="true"><i></i></div></div>';
        li.querySelector('strong').textContent = x.name;
        ul.appendChild(li);
      }
      if (li.className !== 'is-' + x.state) {
        li.className = 'is-' + x.state;
        var old = li.querySelector('button'); if (old) old.remove();
        if (x.state === 'failed' && x.file) li.insertAdjacentHTML('beforeend', btn('Try again', 'OnboardingJourney.retryUpload(' + x.n + ')', 'oj-btn-small'));
      }
      var w = uploadWords(x); var sp = li.querySelector('span'); if (sp.textContent !== w) sp.textContent = w;
      li.querySelector('.oj-up-bar > i').style.width = uploadPart(x) + '%';
    });
    Array.prototype.slice.call(ul.children).forEach(function (li) { if (!keep[li.getAttribute('data-u')]) li.remove(); });
    var busy = UP.items.filter(uploadBusy).length; var failed = UP.items.filter(function (x) { return x.state === 'failed'; }).length;
    var sum = busy ? (UP.items.length - busy) + ' of ' + UP.items.length + ' finished' : failed ? failed + ' did not upload' : UP.items.length + (UP.items.length === 1 ? ' file' : ' files') + ' finished';
    var el = UP.box.querySelector('.oj-up-sum'); if (el.textContent !== sum) el.textContent = sum;
    var all = Math.round(UP.items.reduce(function (n, x) { return n + uploadPart(x); }, 0) / UP.items.length);
    var bar = UP.box.querySelector('header .oj-up-bar'); bar.setAttribute('aria-valuenow', all); bar.firstChild.style.width = all + '%';
    var min = UP.box.querySelector('.oj-up-min'); var say = UP.min ? 'Show uploads' : 'Minimise';
    if (min.textContent !== say) { min.textContent = say; min.setAttribute('aria-expanded', UP.min ? 'false' : 'true'); }
    UP.box.classList.toggle('is-min', !!UP.min); UP.box.classList.toggle('is-failed', !!failed && !busy);
    UP.box.querySelector('.oj-up-x').hidden = busy === UP.items.length;
    // All in and nothing went wrong: the box puts itself away, the page has the result.
    clearTimeout(UP.away);
    if (!busy && !failed) UP.away = setTimeout(clearUploads, 12000);
  }
  if (global.addEventListener) global.addEventListener('beforeunload', function (ev) {
    // Only a file still on its way is lost by leaving; reading carries on without the page.
    if (UP.items.some(function (x) { return x.state === 'waiting' || x.state === 'sending'; })) { ev.preventDefault(); ev.returnValue = ''; }
  });

  /** Follow the reading of a record until nothing is left to read. */
  function watchReading(recordId, changed) {
    UP.watch[recordId] = (UP.watch[recordId] || 0) + 1;
    if (changed) delete UP.seen[recordId];
    if (!UP.timer) UP.timer = setTimeout(readingTick, 1200);
  }
  async function readingTick() {
    var ids = Object.keys(UP.watch);
    for (var k = 0; k < ids.length; k += 1) {
      var id = ids[k]; var asked = UP.watch[id];
      var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(id) + '/returns/status');
      if (!res.ok) { if (res.status === 401 || res.status === 403 || res.status === 404) delete UP.watch[id]; continue; }
      var byId = {}; res.documents.forEach(function (d) { byId[d.id] = d; });
      UP.items.forEach(function (x) {
        if (x.recordId !== id || x.state !== 'reading') return;
        var mine = x.ids.map(function (i) { return byId[i]; }).filter(Boolean);
        if (mine.some(function (d) { return d.reading; })) return;
        x.state = 'done'; x.note = uploadResult(x, mine);
      });
      var sig = res.documents.map(function (d) { return d.id + (d.reading ? '?' : '') + (d.placedAs || ''); }).join('|');
      if (UP.seen[id] !== sig) { UP.seen[id] = sig; if (id === S.recordId) UP.owed = true; else if (S.record && S.record.record && S.record.record.id === id) S.record = null; }
      // Asked to read again while this answer was on its way: it is out of date, so keep watching.
      if (UP.watch[id] !== asked) { delete UP.seen[id]; continue; }
      res.documents.forEach(function (d) { if (!d.reading && AGAIN[d.id] === 'reading') delete AGAIN[d.id]; });
      if (!res.reading && AGAIN[id] === 'reading') delete AGAIN[id];
      if (!res.reading && !UP.items.some(function (x) { return x.recordId === id && x.state === 'reading'; })) delete UP.watch[id];
    }
    drawUploads();
    if (UP.owed) await quietRefresh();
    UP.timer = Object.keys(UP.watch).length || UP.owed ? setTimeout(readingTick, 2500) : null;
  }
  function uploadResult(x, docs) {
    var tail = x.rejected ? ' · ' + x.rejected + ' inside not accepted' : '';
    if (docs.length > 1) {
      var placed = docs.filter(function (d) { return d.placedAs; }).length;
      return docs.length + ' documents · ' + placed + ' placed' + (docs.length > placed ? ' · ' + (docs.length - placed) + ' for you to place' : '') + tail;
    }
    var d = docs[0]; if (!d) return 'Uploaded' + tail;
    return (x.already ? 'Already added · ' : '') + (d.placedAs || 'Not recognised — choose which document it is') + (d.unreadable && d.placedAs ? ' · check it by eye' : '') + tail;
  }

  /** Busy with something on the page: a list open, a box being typed in, the file chooser up. */
  function handsOnPage(pane) {
    var a = doc.activeElement;
    return UP.picking || S.busy || (a && pane.contains(a) && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable));
  }
  function hasUnsavedTyping(pane) {
    return S.editingTerms || Array.prototype.some.call(pane.querySelectorAll('textarea, input[type="text"], input[type="date"], input[type="number"]'), function (el) { return !el.hasAttribute('data-oj-draft') && el.value !== el.defaultValue; });
  }
  /** Bring the document lists up to date without moving the page or losing what is being done on it. */
  async function quietRefresh() {
    var pane = doc.getElementById('oj-view'); var id = S.recordId;
    if (!pane || S.view !== 'record' || !S.record || !id) { UP.owed = false; return; }
    if (handsOnPage(pane) || ACT[id]) return; // still owed: tried again on the next tick
    var turn = S.refreshTurn = (S.refreshTurn || 0) + 1;
    var fresh = await api('/api/onboarding/journey/records/' + encodeURIComponent(id));
    if (!fresh.ok || turn !== S.refreshTurn || id !== S.recordId || S.view !== 'record' || handsOnPage(pane) || ACT[id]) return;
    UP.owed = false;
    S.record = fresh;
    if (!hasUnsavedTyping(pane)) return redrawInPlace(pane);
    drawLists();
  }
  function redrawInPlace(pane) { keepingPlace(pane, function () { drawRecord(pane); }); }
  /** Run a redraw keeping the scroll position, opened sections and choices not saved yet. */
  function keepingPlace(pane, draw) {
    var scrolls = []; var el;
    for (el = pane; el; el = el.parentElement) if (el.scrollTop) scrolls.push([el, el.scrollTop]);
    var picks = Array.prototype.map.call(pane.querySelectorAll('select[id^="oj-place-"]'), function (x) { return [x.id, x.value]; });
    var opened = Array.prototype.map.call(pane.querySelectorAll('details[open] > summary'), function (x) { return x.textContent.replace(/\d+/g, ''); });
    // Hold on to the first document row in sight: news added above it must not push it away.
    var anchor = !scrolls.length ? null : Array.prototype.filter.call(pane.querySelectorAll('[id^="oj-slot-"], [id^="oj-loose-"], #oj-returns-documentation'), function (x) { var t = x.getBoundingClientRect(); return t.bottom > 120 && t.top < (global.innerHeight || 800); })
      .map(function (x) { return [x.id, x.getBoundingClientRect().top]; });
    draw();
    picks.forEach(function (p) { var x = doc.getElementById(p[0]); if (x && p[1]) x.value = p[1]; });
    Array.prototype.forEach.call(pane.querySelectorAll('details > summary'), function (x) { if (opened.indexOf(x.textContent.replace(/\d+/g, '')) >= 0) x.parentElement.open = true; });
    scrolls.forEach(function (p) { p[0].scrollTop = p[1]; });
    var held = (anchor || []).filter(function (p) { return doc.getElementById(p[0]); })[0];
    if (held) scrolls[0][0].scrollTop += doc.getElementById(held[0]).getBoundingClientRect().top - held[1];
  }

  /** Show it as being read, ask the server, then put the page right behind it. Refused: the button comes back. */
  async function readAgain(recordId, docIds, all, rest, body) {
    var keys = all ? docIds.concat(recordId) : docIds;
    keys.forEach(function (k) { AGAIN[k] = 'asking'; });
    paintReread();
    var res = await api('/api/onboarding/journey/records/' + encodeURIComponent(recordId) + rest, { method: 'POST', body: body });
    if (!res.ok) { keys.forEach(function (k) { delete AGAIN[k]; }); paintReread(); toast(res.error, true); return false; }
    ((S.record && S.record.returnedDocuments) || []).forEach(function (x) { if (docIds.indexOf(x.id) >= 0) x.reading = true; });
    keys.forEach(function (k) { AGAIN[k] = 'reading'; });
    S.refreshTurn = (S.refreshTurn || 0) + 1; // a copy of the record asked for before this is out of date
    watchReading(recordId, true);
    refreshSoon(recordId);
    return true;
  }
  async function processReturns() {
    var id = S.recordId; if (!id || AGAIN[id] === 'asking') return;
    var ids = ((S.record && S.record.returnedDocuments) || []).filter(function (x) { return x.status === 'active'; }).map(function (x) { return x.id; });
    await readAgain(id, ids, true, '/returns/process', { background: true });
  }
  async function rereadReturn(docId) {
    if (AGAIN[docId] === 'asking') return true;
    return readAgain(S.recordId, [docId], false, '/returns/' + encodeURIComponent(docId) + '/reread', {});
  }
  /** The same from beside the open document: its new reading replaces the old one here when it is done. */
  async function readingAgain() {
    var el = RD.el; var docId = RD.docId; var id = S.recordId; if (RD.busy || !docId) return;
    RD.busy = true;
    el.innerHTML = '<p class="oj-reading" role="status"><i class="oj-spin" aria-hidden="true"></i>Reading it again…</p>';
    var ok = await rereadReturn(docId);
    for (var n = 0; ok && n < 120 && el.isConnected && RD.docId === docId; n += 1) {
      await new Promise(function (r) { setTimeout(r, 1500); });
      var st = await api('/api/onboarding/journey/records/' + encodeURIComponent(id) + '/returns/status');
      if (st.ok && !st.documents.some(function (d) { return d.id === docId && d.reading; })) break;
    }
    RD.busy = false;
    if (el.isConnected && RD.docId === docId) readingPanel(el, docId);
  }
  function previewReturn(id) {
    var x = ((S.record && S.record.returnedDocuments) || []).filter(function (d) { return d.id === id; })[0];
    if (!x) return;
    // The document on the left, what the portal read from it on the right: the reviewer checks one against the other.
    if (x.previewKind && global.DocPreview) global.DocPreview.open({ kind: x.previewKind, url: x.previewUrl + '?rev=' + Date.now(), downloadUrl: x.downloadUrl, title: x.title || x.fileName,
      side: { label: 'What the portal read from this document', render: function (el) { readingPanel(el, id); } } });
    else global.open(x.downloadUrl, '_blank', 'noopener');
  }

  // ── The reading panel (beside the document in the viewer) ──────────────────
  var RD = { el: null, docId: null, reading: null, busy: false };
  function readingUrl(rest) { return '/api/onboarding/journey/records/' + encodeURIComponent(S.recordId) + '/returns/' + encodeURIComponent(RD.docId) + '/reading' + (rest || ''); }
  async function readingPanel(el, docId) {
    RD.el = el; RD.docId = docId; RD.reading = null; RD.issuesOpen = undefined; RD.fileOpen = undefined;
    el.innerHTML = '<p class="oj-quiet">Reading…</p>';
    var res = await api(readingUrl());
    if (RD.docId !== docId || !el.isConnected) return;
    if (!res.ok) { el.innerHTML = '<p class="oj-rd-issue">' + esc(res.error) + '</p>'; return; }
    RD.reading = res.reading; drawReading();
  }
  /** Dates are shown the way the page shows them — day first — so the two can be compared at a glance. */
  function readingShow(f, v) { var m = f.kind === 'date' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v)); return m ? m[3] + '/' + m[2] + '/' + m[1] : (v == null ? '' : String(v)); }
  function readingState(f) {
    if (f.masked) return ['is-quiet', 'Hidden — you do not hold the permission for this field'];
    if (!f.fieldId) return ['is-quiet', 'Read, not yet reconciled'];
    if (f.status === 'rejected') return ['is-quiet', 'Ignored'];
    if (f.status === 'proposed') return ['is-you', f.outcome === 'conflict' ? 'These do not agree — confirm the right value' : 'Check and confirm'];
    if (f.differs && f.settledBy === 'practice') return ['is-done', 'On record — set by the practice (this document read “' + readingShow(f, f.read) + '”)'];
    if (f.differs) return ['is-you', 'On record as “' + readingShow(f, f.onRecord) + '” — this document says “' + readingShow(f, f.read) + '”'];
    return ['is-done', f.settledBy === 'practice' ? 'On record — confirmed by the practice' : 'On record'];
  }
  /** Every detail can be taken off the list: it was not given, or does not apply. */
  function notProvidedButton(where, i) { return '<button type="button" class="oj-rd-np" onclick="OnboardingJourney.readingNotProvided(\'' + where + '\',' + i + ')">Not provided</button>'; }
  /** Two or three are simply listed; a longer list is counted, and opens. */
  function issuesHtml(issues) {
    if (!issues.length) return '';
    var list = '<ul class="oj-rd-issues">' + issues.map(function (m) { return '<li class="oj-rd-issue">' + esc(m) + '</li>'; }).join('') + '</ul>';
    return issues.length <= 3 ? list : '<details class="oj-rd-many"' + (RD.issuesOpen ? ' open' : '') + ' ontoggle="OnboardingJourney.readingFold(\'issuesOpen\', this.open)"><summary class="oj-rd-issue">' + issues.length + ' details not present or not read: check them on the page</summary>' + list + '</details>';
  }
  function readingFold(what, open) { RD[what] = open; }
  function drawReading() {
    var r = RD.reading; var el = RD.el; if (!r || !el) return;
    var d = r.document;
    var h = '<h3 class="oj-rd-title">What the portal read</h3>'
      + '<p class="oj-rd-source">' + esc(d.textSourceLabel) + (d.ocrConfidence != null ? ' · ' + esc(d.ocrConfidence) + '% legibility' : '') + (d.signature === 'present' ? ' · signed' : d.signature === 'missing' ? ' · <strong>signature missing</strong>' : '') + '</p>'
      + '<div class="oj-actions oj-rd-again">' + btn('Re-read this document', 'OnboardingJourney.readingAgain()', 'oj-btn-small oj-btn-quiet') + '</div>'
      + (d.textSource === 'ocr' ? '<p class="oj-rd-note">Read from an image: check every value against the page — 0/O, 1/I and 5/S are the usual slips.</p>' : '')
      + issuesHtml(d.issues)
      + (d.notes || []).map(function (m) { return '<p class="oj-rd-note">' + esc(m) + '</p>'; }).join('');
    if (d.packItem) {
      var verified = d.packItem.verification === 'verified';
      var open = r.fields.filter(function (f) { return f.status === 'proposed'; }).length;
      h += '<div class="oj-rd-verify' + (verified ? ' is-done' : '') + '"><span>' + esc(d.packItem.title) + '</span>'
        + (verified ? '<strong>✓ Verified</strong>'
          : d.canVerify ? '<button type="button" class="oj-btn oj-btn-small' + (open || d.issues.length || d.signature === 'missing' ? '' : ' oj-btn-primary') + '" onclick="OnboardingJourney.readingVerify()">Verify this document</button>' : '')
        + (!verified && d.canVerify && S.record && needsRegister(S.record, d.packItem.id) ? btn('Checked on the register', 'OnboardingJourney.registerChecked(\'' + jsq(d.packItem.id) + '\', true)', 'oj-btn-small oj-btn-quiet') : '')
        + (!verified && open ? '<p class="oj-rd-state">' + open + (open === 1 ? ' value is' : ' values are') + ' still waiting for you below.</p>' : '') + '</div>';
    }
    if (!r.fields.length && !r.missing.length) h += '<p class="oj-quiet">Nothing on this document feeds the employee profile. Check it by eye and verify it.</p>';
    // What needs a person comes first; what is already on the record follows, and folds away while anything is waiting.
    var asks = []; var onFile = [];
    r.fields.forEach(function (f, i) {
      var st = readingState(f); var value = readingShow(f, f.onRecord != null && f.fieldId && f.status !== 'proposed' ? f.onRecord : f.read);
      var settled = f.fieldId && f.status !== 'proposed' && f.status !== 'rejected' && (!f.differs || f.settledBy === 'practice');
      (settled ? onFile : asks).push('<div class="oj-rd-row ' + st[0] + '"><label for="oj-rd-' + i + '">' + esc(f.label) + (f.confidence === 'medium' || f.confidence === 'low' ? ' <span class="oj-rd-conf">' + (f.confidence === 'low' ? 'unsure' : 'check') + '</span>' : '') + '</label>' + (f.canEdit ? notProvidedButton('fields', i) : '')
        + '<div class="oj-rd-edit"><input id="oj-rd-' + i + '" type="text" value="' + esc(value == null ? '' : value) + '" data-orig="' + esc(value == null ? '' : value) + '"' + (f.canEdit ? ' oninput="OnboardingJourney.readingDirty(' + i + ')" onkeydown="if(event.key===\'Enter\'){OnboardingJourney.readingSave(' + i + ')}"' : ' disabled') + '>'
        + (f.canEdit ? '<button type="button" class="oj-btn oj-btn-small' + (settled ? '' : ' oj-btn-primary') + '" id="oj-rd-b' + i + '"' + (settled ? ' hidden' : '') + ' onclick="OnboardingJourney.readingSave(' + i + ')">' + (settled ? 'Save' : 'Confirm') + '</button>' : '') + '</div>'
        + '<p class="oj-rd-state">' + esc(st[1]) + '</p>'
        + (f.status === 'proposed' && f.sources && f.sources.length ? '<ul class="oj-rd-sources">' + f.sources.map(function (o) { return '<li><span>' + esc(o.label) + (o.thisDocument ? ' (this document)' : '') + '</span><strong>' + esc(o.value) + '</strong></li>'; }).join('') + '</ul>' : '')
        + '</div>');
    });
    h += asks.join('');
    if (r.missing.length) {
      h += '<h4 class="oj-rd-sub">Not read from this document</h4>' + r.missing.map(function (m, i) {
        return '<div class="oj-rd-row is-quiet"><label for="oj-rd-m' + i + '">' + esc(m.label) + '</label>' + (m.canEdit ? notProvidedButton('missing', i) : '') + '<div class="oj-rd-edit"><input id="oj-rd-m' + i + '" type="text" placeholder="' + (m.kind === 'date' ? 'dd/mm/yyyy' : 'Type it from the page') + '"' + (m.canEdit ? ' onkeydown="if(event.key===\'Enter\'){OnboardingJourney.readingAdd(' + i + ')}"' : ' disabled') + '>'
          + (m.canEdit ? '<button type="button" class="oj-btn oj-btn-small" onclick="OnboardingJourney.readingAdd(' + i + ')">Add</button>' : '') + '</div>'
          + (m.suggested && m.canEdit ? '<p class="oj-rd-state">Worked out from the certificate: ' + esc(readingShow(m, m.suggested)) + ' <button type="button" class="oj-link" onclick="OnboardingJourney.readingSuggest(' + i + ')">Use this date</button></p>' : '') + '</div>';
      }).join('');
    }
    if (onFile.length) {
      var shut = RD.fileOpen === undefined ? asks.length + r.missing.length > 0 : !RD.fileOpen;
      h += '<details class="oj-rd-file"' + (shut ? '' : ' open') + '><summary onclick="OnboardingJourney.readingFold(\'fileOpen\', !this.parentNode.open)">Already on the record (' + onFile.length + ')</summary>' + onFile.join('') + '</details>';
    }
    var off = r.notProvided || [];
    if (off.length) {
      h += '<div class="oj-rd-off"><h4 class="oj-rd-sub">Not provided (' + off.length + ')</h4><ul>' + off.map(function (o, i) {
        return '<li><span>' + esc(o.label) + '</span>' + (o.canEdit ? btn('Add back', 'OnboardingJourney.readingProvided(' + i + ')', 'oj-btn-small oj-btn-quiet') : '') + '</li>';
      }).join('') + '</ul></div>';
    }
    el.innerHTML = h;
  }
  function readingDirty(i) {
    var input = doc.getElementById('oj-rd-' + i); var b = doc.getElementById('oj-rd-b' + i); if (!input || !b) return;
    var f = RD.reading.fields[i]; var changed = input.value.trim() !== input.getAttribute('data-orig');
    var settled = f.fieldId && f.status !== 'proposed' && f.status !== 'rejected' && (!f.differs || f.settledBy === 'practice');
    b.hidden = settled && !changed; b.textContent = changed ? 'Save' : 'Confirm'; b.classList.toggle('oj-btn-primary', true);
  }
  /** Redraw the panel, keeping anything typed and not saved yet. */
  function redrawReading(keep) {
    var typed = keep || {}; var r = RD.was || RD.reading;
    Array.prototype.forEach.call(RD.el.querySelectorAll('.oj-rd-edit input'), function (x) {
      var m = /^oj-rd-(m?)(\d+)$/.exec(x.id); var f = m && (m[1] ? r.missing : r.fields)[Number(m[2])];
      if (f && !(f.key in typed) && x.value !== (x.getAttribute('data-orig') || '') && !f.sent) typed[f.key] = x.value;
    });
    RD.was = null; drawReading();
    RD.reading.fields.forEach(function (f, i) { var x = doc.getElementById('oj-rd-' + i); if (x && !x.disabled && f.key in typed) { x.value = typed[f.key]; readingDirty(i); } });
    RD.reading.missing.forEach(function (f, i) { var x = doc.getElementById('oj-rd-m' + i); if (x && f.key in typed) x.value = typed[f.key]; });
  }
  /** Show it as done, then ask the server; put right from its answer when the last one is in. */
  async function readingAct(show, rest, body, message, typed, patch) {
    var id = S.recordId; var docId = RD.docId; var key = id + rest + (body.key || ''); if (IN_HAND[key]) return;
    IN_HAND[key] = true;
    RD.was = Object.assign({}, RD.reading, { fields: RD.reading.fields.slice(), missing: RD.reading.missing.slice() });
    show(); redrawReading();
    if (patch && S.record) { patch(S.record); drawLists(); }
    var res = await inTurn(id, function () { return api('/api/onboarding/journey/records/' + encodeURIComponent(id) + rest, { method: 'POST', body: body }); });
    delete IN_HAND[key];
    if (!res.ok && res.code === 'confirm_needed') { /* asked by the caller */ }
    else if (!res.ok) toast(res.code === 'invalid_value' ? 'That value is not valid for this field.' : res.error, true); else toast(message);
    var here = function () { return RD.docId === docId && RD.el && RD.el.isConnected && !ACT[id]; };
    if (res.ok ? here() : RD.docId === docId) {
      var again = res.reading ? res : await api('/api/onboarding/journey/records/' + encodeURIComponent(id) + '/returns/' + encodeURIComponent(docId) + '/reading');
      if (again.ok && here()) { RD.was = RD.reading; RD.reading = again.reading; redrawReading(res.ok ? null : typed); }
    }
    if (!ACT[id]) refreshSoon(id);
    return res;
  }
  function readingSave(i) {
    var f = RD.reading && RD.reading.fields[i]; var input = doc.getElementById('oj-rd-' + i);
    if (!f || !f.canEdit || !input || RD.busy) return;
    var value = input.value.trim(); if (!value) return toast('Type the value as it appears on the document.', true);
    var typed = {}; typed[f.key] = value;
    return readingAct(function () { RD.was.fields[i] = Object.assign({}, f, { sent: true }); Object.assign(f, { status: 'corrected', settledBy: 'practice', onRecord: value, differs: false }); },
      '/fields/' + encodeURIComponent(f.fieldId) + '/resolve', { decision: 'correct', value: value }, value === input.getAttribute('data-orig') ? 'Confirmed.' : 'Corrected.', typed);
  }
  /** Verified with the page in front of you: the same guarded route as the list's Verify. */
  function readingVerify(more) {
    if (!(RD.reading && RD.reading.document.packItem) || RD.busy) return;
    return verifying(function (extra) {
      var item = RD.reading && RD.reading.document.packItem; if (!item) return Promise.resolve(null);
      return readingAct(function () { item.verification = 'verified'; }, '/pack/items/' + encodeURIComponent(item.id) + '/verify', Object.assign({}, more, extra), 'Verified.', null, movedTo(item.id, 'verified', { verificationMode: 'owner' }));
    });
  }
  /** One press verifies. Only when something is still outstanding does the server send it back, and then it is named before anyone verifies over it. */
  async function verifying(send) {
    var res = await send({});
    if (!res || res.ok || res.code !== 'confirm_needed') return res;
    var list = (res.details && res.details.outstanding) || [];
    var said = list.slice(0, 6).join('; ') + (list.length > 6 ? '; and ' + (list.length - 6) + ' more' : '');
    if (!await portalConfirm('Still outstanding: ' + said + '. Verify only if you have checked this document yourself and are satisfied with it.', { title: 'Verify anyway?', ok: 'I have checked it: verify', cancel: 'Go back' })) return res;
    return send({ confirmed: true });
  }
  async function registerChecked(itemId, beside) {
    var ref = await portalPrompt('You looked this up on the issuing register. Add the reference if there is one, or leave it empty.', { title: 'Checked on the register', label: 'Reference (optional)', ok: 'Verify' });
    if (ref === null) return;
    var more = { registerChecked: true, reference: String(ref).trim() || undefined };
    return beside ? readingVerify(more) : verifyItem(itemId, more);
  }
  function readingSuggest(i) {
    var m = RD.reading && RD.reading.missing[i]; var input = doc.getElementById('oj-rd-m' + i); if (!m || !input) return;
    input.value = readingShow(m, m.suggested); input.focus();
  }
  function readingAdd(i) {
    var m = RD.reading && RD.reading.missing[i]; var input = doc.getElementById('oj-rd-m' + i);
    if (!m || !m.canEdit || !input || RD.busy) return;
    var value = input.value.trim(); if (!value) return toast('Type the value as it appears on the document.', true);
    var typed = {}; typed[m.key] = value;
    return readingAct(function () {
      RD.was.missing[i] = Object.assign({}, m, { sent: true });
      RD.reading.missing.splice(i, 1);
      RD.reading.fields.push({ key: m.key, label: m.label, kind: m.kind, read: value, onRecord: value, fieldId: 'saving', status: 'corrected', settledBy: 'practice', canEdit: false, sources: [] });
    }, '/returns/' + encodeURIComponent(RD.docId) + '/reading/fields', { key: m.key, value: value }, 'Added.', typed);
  }
  /** What a record looks like once a detail is marked: nobody is asked about it any more. */
  function withoutField(docId, key, label) {
    return function (d) {
      d.attention = (d.attention || []).filter(function (a) { return !(a.action && a.action.key === key); });
      (d.returnedDocuments || []).forEach(function (x) {
        if (!x.check || !x.check.issues) return;
        x.check.issues = x.check.issues.filter(function (q) { return !(q.key === key || q.message === label + ': not read'); });
        if (x.check.status === 'attention' && !x.check.issues.length) {
          x.check.status = 'ok';
          var it = packItemById(d, x.packItemId); if (it && /^Blank fields/.test(it.attentionReason || '')) { it.attentionReason = null; it.progress = 'received'; }
        }
      });
    };
  }
  function readingNotProvided(where, i) {
    var f = RD.reading && RD.reading[where] && RD.reading[where][i]; if (!f || !f.canEdit || RD.busy) return;
    return readingAct(function () {
      RD.was[where][i] = Object.assign({}, f, { sent: true });
      RD.reading[where].splice(i, 1);
      RD.reading.notProvided = (RD.reading.notProvided || []).concat({ key: f.key, label: f.label, canEdit: false });
      RD.reading.document.issues = RD.reading.document.issues.filter(function (m) { return m !== f.label + ': not read' && m.indexOf(f.label + ': no date is printed') !== 0; });
    }, '/returns/' + encodeURIComponent(RD.docId) + '/reading/not-provided', { key: f.key, notProvided: true }, f.label + ': not provided.', null, withoutField(RD.docId, f.key, f.label));
  }
  function readingProvided(i) {
    var o = RD.reading && RD.reading.notProvided && RD.reading.notProvided[i]; if (!o || !o.canEdit || RD.busy) return;
    return readingAct(function () {
      RD.reading.notProvided = RD.reading.notProvided.filter(function (x) { return x !== o; });
      RD.reading.missing.push({ key: o.key, label: o.label, kind: 'text', canEdit: false });
    }, '/returns/' + encodeURIComponent(RD.docId) + '/reading/not-provided', { key: o.key, notProvided: false }, o.label + ' is back.');
  }
  function assignReturn(docId, n) {
    var sel = doc.getElementById('oj-asg-' + n);
    var itemId = sel ? sel.value : '';
    if (!itemId) return toast('Choose which document this is.', true);
    return returnsAct('/returns/' + encodeURIComponent(docId) + '/assign', { packItemId: itemId }, 'Assigned.', 'POST', placedOn(docId, itemId));
  }
  function placeReturn(docId) {
    var sel = doc.getElementById('oj-place-' + docId);
    var itemId = sel ? sel.value : '';
    if (!itemId) return toast('Choose which document this is.', true);
    return returnsAct('/returns/' + encodeURIComponent(docId) + '/assign', { packItemId: itemId }, 'Placed.', 'POST', placedOn(docId, itemId));
  }
  async function unplaceReturn(docId) {
    if (!await portalConfirm('Take this file out of its slot? It goes back to Not placed yet, where you can put it in the right one.')) return;
    return returnsAct('/returns/' + encodeURIComponent(docId) + '/unassign', {}, 'Unplaced.', 'POST', takenOut(docId));
  }
  async function archiveReturn(docId) {
    if (!await portalConfirm('Archive this document as not part of the onboarding pack?')) return;
    return returnsAct('/returns/' + encodeURIComponent(docId) + '/archive', {}, 'Archived.', 'POST', takenOut(docId, true));
  }
  function resolveConflict(fieldId, n) {
    var picked = doc.querySelector('input[name="oj-cf-' + n + '"]:checked');
    if (!picked) return toast('Select which value is correct.', true);
    if (!picked.value) return correctField(fieldId, picked.getAttribute('data-value'));
    return returnsAct('/fields/' + encodeURIComponent(fieldId) + '/resolve', { decision: 'choose', candidateId: picked.value }, 'Applied to the profile.');
  }
  function acceptField(fieldId) { return returnsAct('/fields/' + encodeURIComponent(fieldId) + '/resolve', { decision: 'accept' }, 'Confirmed and applied.'); }
  async function correctField(fieldId, seed) {
    var value = await portalPrompt('Enter the correct value:', seed || '');
    if (value === null || !value.trim()) return;
    return returnsAct('/fields/' + encodeURIComponent(fieldId) + '/resolve', { decision: 'correct', value: value.trim() }, 'Corrected and applied.');
  }
  function rejectField(fieldId) { return returnsAct('/fields/' + encodeURIComponent(fieldId) + '/resolve', { decision: 'reject' }, 'Marked as not provided.'); }
  function verifyItem(itemId, more) {
    return verifying(function (extra) { return returnsAct('/pack/items/' + encodeURIComponent(itemId) + '/verify', Object.assign({}, more, extra), 'Verified.', 'POST', movedTo(itemId, 'verified', { verificationMode: 'owner' })); });
  }
  /** One press: the row folds away. It waits under "Not applicable", where it can be brought back. */
  async function itemNotApplicable(itemId) {
    if (S.leaving[itemId]) return;
    var id = S.recordId; var row = doc.getElementById('oj-slot-' + itemId);
    S.leaving[itemId] = true;
    if (row) { row.style.maxHeight = row.offsetHeight + 'px'; void row.offsetHeight; row.classList.add('is-leaving'); }
    var folded = new Promise(function (done) { setTimeout(done, 300); });
    folded.then(function () {
      if (!S.leaving[itemId] || id !== S.recordId || !S.record) return;
      movedTo(itemId, 'not_applicable')(S.record); drawLists();
    });
    var res = await inTurn(id, function () { return api('/api/onboarding/journey/records/' + encodeURIComponent(id) + '/pack/items/' + encodeURIComponent(itemId) + '/not-applicable', { method: 'POST', body: {} }); });
    await folded;
    delete S.leaving[itemId];
    if (!res.ok) { if (id === S.recordId && S.record) { movedTo(itemId, 'awaiting_return')(S.record); drawLists(); } toast(res.error, true); }
    if (!ACT[id]) await refreshSoon(id);
  }
  function itemApplicable(itemId) { delete S.leaving[itemId]; return returnsAct('/pack/items/' + encodeURIComponent(itemId) + '/applicable', {}, 'Back to awaiting return.', 'POST', movedTo(itemId, 'awaiting_return', { verificationNote: null })); }
  async function approvePayroll() {
    if (!await portalConfirm('Approve these bank details for payroll?')) return;
    return returnsAct('/payroll/approve', {}, 'Approved for payroll.');
  }

  /** Pack changes move the record's stage/next line: reload the record after them. */
  async function refreshRecordAfter(p) {
    var res = await p;
    if (!res || res.ok === false) return res;
    var id = S.recordId; if (ACT[id]) { UP.owed = true; return res; } // another press is on its way: its answer brings the page up to date
    var turn = S.refreshTurn = (S.refreshTurn || 0) + 1;
    var fresh = await api('/api/onboarding/journey/records/' + encodeURIComponent(id));
    if (fresh.ok && turn === S.refreshTurn && id === S.recordId && !ACT[id]) { S.record = fresh; var pane = doc.getElementById('oj-view'); if (pane && S.view === 'record') redrawInPlace(pane); }
    return res;
  }

  async function cancelRecord() {
    if (!await portalConfirm('Cancel this onboarding?', { danger: true })) return;
    var res = await api('/api/onboarding/assignments/' + encodeURIComponent(S.recordId) + '/cancel', { method: 'POST', body: { reason: 'Cancelled by the practice' } });
    if (!res.ok) return toast(res.error, true);
    toast('Onboarding cancelled.');
    S.record = null; nav('board');
  }

  /** The detailed requirement review still lives in onboarding.js's Track view. */
  function openReview() {
    var ob = global.Onboarding;
    if (ob && typeof ob.openAssignment === 'function') {
      if (typeof ob.nav === 'function') ob.nav('track');
      try { ob.openAssignment(S.recordId); } catch (e) { /* the old surface reports its own errors */ }
    }
  }

  function scrollTo(id) {
    var el = doc.getElementById(id); if (!el) return;
    // A target inside a hidden stage 2 / stage 3 tab needs its tab in front first.
    var pane = el.closest('.oj-tabpane'); if (pane && pane.hidden) docTab(pane.id.replace('oj-tabpane-', ''), S.phaseView === 2 ? 'doc' : 'induction');
    var shut = el.closest('.oj-sec.is-shut'); if (shut) setFold(shut, false);
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function copy(text) {
    if (global.navigator && global.navigator.clipboard) global.navigator.clipboard.writeText(text).then(function () { toast('Link copied.'); }, function () { toast('Could not copy — select the link and copy it.', true); });
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * EVERY BUTTON ANSWERS THE PRESS. Whatever a button, or a file chosen, sets
   * off: if it is not finished there and then, a turning wheel shows on what
   * was pressed until it is. Applied to everything both onboarding screens
   * expose, so a new button cannot be left out. While a question is being
   * asked ("Are you sure?") the wheel waits: nothing has started yet.
   */
  var JUST = null; var LIVE = null;
  function justPressed(el) { JUST = el; setTimeout(function () { if (JUST === el) JUST = null; }, 0); }
  doc.addEventListener('click', function (ev) { var b = ev.target && ev.target.closest && ev.target.closest('button'); if (b) justPressed(b); }, true);
  doc.addEventListener('change', function (ev) { var i = ev.target; var l = i && i.type === 'file' && i.closest('label'); if (l) justPressed(l); }, true);
  function showBusy(el) {
    if (el.tagName === 'BUTTON') return working(el);
    // A file chooser: its label is kept whole, or the chosen file would go with it.
    if (!el.isConnected || el.classList.contains('is-working')) return function () {};
    el.classList.add('is-working'); el.setAttribute('aria-busy', 'true'); el.insertAdjacentHTML('afterbegin', '<i class="oj-spin" aria-hidden="true"></i>');
    return function () { el.classList.remove('is-working'); el.removeAttribute('aria-busy'); var w = el.querySelector('.oj-spin'); if (w) w.remove(); };
  }
  function answering(fn) {
    return function () {
      var el = JUST; JUST = null;
      var press = el && { asking: false, over: false, stop: null, show: function () { if (!press.over && !press.asking && !press.stop) press.stop = showBusy(el); }, hide: function () { if (press.stop) press.stop(); press.stop = null; } };
      var outer = LIVE; if (press) LIVE = press;
      var out;
      try { out = fn.apply(this, arguments); } catch (e) { LIVE = outer; throw e; }
      if (!press) return out;
      if (!out || typeof out.then !== 'function') { LIVE = outer; return out; }
      var end = function () { press.over = true; press.hide(); if (LIVE === press) LIVE = null; };
      out.then(end, end);
      setTimeout(press.show, 0);
      return out;
    };
  }
  async function asking(name, args) {
    var press = LIVE; if (press) { press.asking = true; press.hide(); }
    try { return await global[name].apply(global, args); } finally { if (press) { press.asking = false; setTimeout(press.show, 0); } }
  }
  function portalConfirm() { return asking('portalConfirm', arguments); }
  function portalPrompt() { return asking('portalPrompt', arguments); }
  function answerEveryPress(screen) { if (screen) Object.keys(screen).forEach(function (k) { if (typeof screen[k] === 'function') screen[k] = answering(screen[k]); }); }

  global.OnboardingJourney = {
    render: render,
    syncPay: syncPaySuggestions,
    comboToggle: comboToggle, comboPick: comboPick, comboKey: comboKey,
    saveDraft: function () { return saveDraft(false); },
    saveDraftAndLeave: saveDraftAndLeave,
    discardDraft: discardDraft,
    subnavHtml: subnavHtml,
    nav: nav,
    openRecord: openRecord,
    cancelRecordDialog: cancelRecordDialog,
    confirmCancelRecord: confirmCancelRecord,
    filter: setFilter,
    submitStart: submitStart,
    editTerms: editTerms, cancelEdit: cancelEdit, saveTerms: saveTerms,
    openLetterEditor: openLetterEditor, openRecordLetterEditor: openRecordLetterEditor, discardRecordWording: discardRecordWording, saveLetterEditor: saveLetterEditor, resetLetterTemplate: resetLetterTemplate, letterFocus: letterFocus, letterCaret: letterCaret, letterKey: letterKey, letterPaste: letterPaste, letterInsert: letterInsert,
    packPreviewAttachment: packPreviewAttachment, packRemoveFileNow: packRemoveFileNow, packAttachToSection: packAttachToSection, packAddAttachments: packAddAttachments, packRemoveAttachment: packRemoveAttachment, packRenameAttachment: packRenameAttachment, packRenameFile: packRenameFile,
    openInMailApp: openInMailApp, previewEmail: previewEmail, closeEmailPreview: closeEmailPreview,
    previewLetter: previewLetter, previewSigned: previewSigned, uploadLetter: uploadLetter, uploadSigned: uploadSigned, discardLetter: discardLetter,
    saveEmail: saveEmail, resetEmail: resetEmail, createDraft: createDraft, markSent: markSent, unmarkSent: unmarkSent,
    verifyOffer: verifyOffer, declineOffer: declineOffer, withdrawOffer: withdrawOffer, skipOffer: skipOffer,
    packPrepare: packPrepare, packItem: packItem, packFlag: packFlag, packRename: packRename, packUploadFile: packUploadFile,
    packRevertFile: packRevertFile, packPreview: packPreview, packAddOpen: packAddOpen, packAddClose: packAddClose, packAddSubmit: packAddSubmit,
    emailMark: emailMark, emailKey: emailKey, emailHistory: emailHistory, packSaveEmail: packSaveEmail, packResetEmail: packResetEmail, packCreateDraft: packCreateDraft, packMarkSent: packMarkSent, packUnmarkSent: packUnmarkSent,
    uploadReturns: uploadReturns, retryUpload: retryUpload, clearUploads: clearUploads, processReturns: processReturns, rereadReturn: rereadReturn, readingAgain: readingAgain, previewReturn: previewReturn, readingDirty: readingDirty, readingSave: readingSave, readingAdd: readingAdd, readingVerify: readingVerify, readingNotProvided: readingNotProvided, readingProvided: readingProvided, minimiseUploads: minimiseUploads, foldSection: foldSection, foldAll: foldAll, assignReturn: assignReturn, placeReturn: placeReturn, unplaceReturn: unplaceReturn, archiveReturn: archiveReturn,
    resolveConflict: resolveConflict, acceptField: acceptField, correctField: correctField, rejectField: rejectField,
    verifyItem: verifyItem, registerChecked: registerChecked, readingSuggest: readingSuggest, readingFold: readingFold, payrollShow: payrollShow, itemNotApplicable: itemNotApplicable, itemApplicable: itemApplicable, approvePayroll: approvePayroll, approvePayrollSetup: approvePayrollSetup, packRestoreDefaults: packRestoreDefaults,
    loadPayrollReference: loadPayrollReference, savePayrollConfig: savePayrollConfig, addPayrollLeave: addPayrollLeave, removePayrollLeave: removePayrollLeave,
    requestPayrollChanges: requestPayrollChanges, syncPayroll: syncPayroll, recheckPayroll: recheckPayroll, resolvePayrollDuplicate: resolvePayrollDuplicate, completePayrollAction: completePayrollAction,
    release: release, syncMode: syncMode, openInPeople: openInPeople,
    attachRecordDoc: attachRecordDoc, generateContract: generateContract, removeRecordDoc: removeRecordDoc,
    copyInviteLink: copyInviteLink, resendInvitation: resendInvitation, repinPackage: repinPackage,
    runTask: runTask, task: task, assignTask: assignTask, addTask: addTask, removeTask: removeTask, taskDraft: taskDraft, openTaskNotes: openTaskNotes, closeTaskNotes: closeTaskNotes, saveTaskNotes: saveTaskNotes,
    cancelRecord: cancelRecord, openReview: openReview,
    scrollTo: scrollTo, copy: copy, viewPhase: viewPhase, docTab: docTab,
    openDefaults: openDefaults, viewDefaultsPhase: viewDefaultsPhase, previewDefaultsLetter: previewDefaultsLetter, defaultsRename: defaultsRename, defaultsRenameFile: defaultsRenameFile,
    defaultsRemove: defaultsRemove, defaultsRestore: defaultsRestore, defaultsUpload: defaultsUpload, defaultsPreview: defaultsPreview, defaultsAddOpen: defaultsAddOpen, defaultsAddClose: defaultsAddClose, defaultsAddSubmit: defaultsAddSubmit,
    refresh: rerender,
    _state: S,
  };
  answerEveryPress(global.OnboardingJourney);
  answerEveryPress(global.Onboarding);
})(typeof window !== 'undefined' ? window : this);
