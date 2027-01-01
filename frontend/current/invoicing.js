/* Invoicing — Owner Portal.
   Calendar → travel → MMM + rate card → invoice → PDF → audit trail.
   Reads and writes /api/invoicing/* only. Every figure on screen comes from
   the server; this file never computes money. The backend enforces
   manage_billing on every route — hiding things here is convenience only.
   Also adds the "Complete invoicing" button to the calendar bar and an
   invoicing panel to the calendar event drawer (owner only). */
(function () {
  'use strict';

  var API = '/api/invoicing';
  var state = {
    section: 'invoices', overview: null, practitioners: [], filters: blankFilters(),
    invoiceId: null, tripId: null, tripTab: 'overview', settings: null,
    // Ticked invoices on the list (9 Dec 2026): nothing starts ticked; the bar acts on what is ticked.
    selected: {}, listRows: [],
    // The list is paged (audit E2): page 0 again whenever a filter or the sort changes.
    listPage: 0, listKey: '',
  };
  var LIST_PAGE = 200;
  var listSeq = 0;   // only the newest list request may draw (audit E3)

  // ── Helpers ──────────────────────────────────────────────────────────────
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(v) {
    if (v == null || v === '' || isNaN(Number(v))) return '—';
    return new Intl.NumberFormat('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(v));
  }
  function aud(v) { return v == null ? '—' : '$' + money(v); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function dmy(ymd) {
    if (!ymd) return '—';
    var p = String(ymd).slice(0, 10).split('-');
    if (p.length < 3) return esc(ymd);
    return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0];
  }
  function dt(iso) { if (!iso) return '—'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function ymdLocal(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function mondayOf(d) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  /* Every filter the Invoices list understands, empty (7 Dec 2026). Issued = issue date,
     Session = the date the work was done (any live line), Due = due date. */
  function blankFilters() {
    return { status: '', q: '', practitionerId: '', payer: '', trip: false, mmm: '', sort: 'issue', dir: 'desc',
      from: '', to: '', sessionFrom: '', sessionTo: '', dueFrom: '', dueTo: '',
      payerType: '', sent: '', xero: '', minTotal: '', maxTotal: '' };
  }
  /* The period presets shared by Complete invoicing and the list's date filters. */
  function periodRanges() {
    var today = new Date(), mon = mondayOf(today);
    var m0 = new Date(today.getFullYear(), today.getMonth(), 1);
    return {
      lastwork: [ymdLocal(addDays(mon, -7)), ymdLocal(addDays(mon, -3))],   // the Monday routine: the previous working week
      today: [ymdLocal(today), ymdLocal(today)],
      week: [ymdLocal(mon), ymdLocal(addDays(mon, 6))],
      last: [ymdLocal(addDays(mon, -7)), ymdLocal(addDays(mon, -1))],
      month: [ymdLocal(m0), ymdLocal(new Date(today.getFullYear(), today.getMonth() + 1, 0))],
      lastmonth: [ymdLocal(new Date(today.getFullYear(), today.getMonth() - 1, 1)), ymdLocal(addDays(m0, -1))],
    };
  }
  var PERIOD_LABEL = { lastwork: 'Last Mon–Fri', today: 'Today', week: 'This week', last: 'Last week', month: 'This month', lastmonth: 'Last month' };
  /* "Mon 30 Nov – Fri 4 Dec 2026 · 5 days" — what a range means, in words. */
  function rangeWords(from, to) {
    function d(ymd, withYear) { var p = String(ymd).split('-'); var x = new Date(+p[0], +p[1] - 1, +p[2]); return isNaN(x) ? '' : x.toLocaleDateString('en-AU', withYear ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' }); }
    if (from && to) {
      var a = new Date(from + 'T00:00:00'), b = new Date(to + 'T00:00:00');
      var n = Math.round((b - a) / 86400000) + 1;
      if (n < 1) return 'The end is before the start';
      return (from === to ? d(from, true) : d(from, from.slice(0, 4) !== to.slice(0, 4)) + ' – ' + d(to, true)) + ' · ' + n + ' day' + (n === 1 ? '' : 's');
    }
    if (from) return 'From ' + d(from, true);
    if (to) return 'Up to ' + d(to, true);
    return 'Any date';
  }
  /* Which preset a range is, if any. */
  function presetOf(from, to) {
    var r = periodRanges();
    for (var k in r) if (r[k][0] === from && r[k][1] === to) return k;
    return '';
  }
  var CAL_ICON = '<svg class="inv-ico" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5.25 1.75v2.5M10.75 1.75v2.5"/></svg>';
  /* A big, fully clickable date field: the whole box opens the browser's calendar. */
  function dateField(id, label, value) {
    return '<label class="inv-datef"><span class="inv-datef-lbl">' + esc(label) + '</span><span class="inv-datef-box">' + CAL_ICON +
      '<input type="date" id="' + id + '" value="' + esc(value || '') + '"></span></label>';
  }
  var STATUS_LABEL = { DRAFT: 'Draft', NEEDS_ATTENTION: 'Needs attention', READY: 'Finalised', SENT: 'Awaiting payment', PART_PAID: 'Part paid', PAID: 'Paid', OVERDUE: 'Overdue', VOID: 'Void' };
  function pill(status) { return '<span class="inv-pill ' + esc(status) + '">' + esc(STATUS_LABEL[status] || status) + '</span>'; }
  function toast(msg, sub, kind) { if (typeof window.showToast === 'function') window.showToast(msg, sub || '', kind); }
  // A failure or refusal reads as one (6 Dec 2026): red, announced, kept on screen longer.
  function fail(msg, sub) { toast(msg, sub, 'warn'); }
  function skel(n) { var h = ''; for (var i = 0; i < (n || 4); i++) h += '<div class="inv-skel" style="width:' + (60 + (i * 13) % 40) + '%"></div>'; return h; }

  // ── Motion (6 Dec 2026) ──────────────────────────────────────────────────
  // Things fold, fade and slide instead of popping. Every exit takes the
  // element out of lookups first (ids stripped, marker classes dropped), so
  // a call straight after never finds the leaving copy; it is removed after
  // its animation, or after a timeout if the animation never reports.
  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  function calm() { try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; } }
  function canAnimate(el) { return !!(el && typeof el.animate === 'function' && el.isConnected) && !calm(); }
  /** fn once: when the animation ends or is cancelled, or after ms (+ slack) regardless. */
  function afterAnim(anim, ms, fn) {
    var done = false;
    function f() { if (done) return; done = true; fn(); }
    if (anim) { anim.onfinish = f; anim.oncancel = f; }
    setTimeout(f, ms + 120);
  }
  function stripIds(el) {
    if (!el || !el.querySelectorAll) return;
    el.removeAttribute('id');
    el.querySelectorAll('[id]').forEach(function (x) { x.removeAttribute('id'); });
  }
  function stopAnims(el) { if (el && el.getAnimations) el.getAnimations().forEach(function (a) { if (a.effect && a.effect.target === el) a.cancel(); }); }
  function boxOf(el) {
    var cs = getComputedStyle(el);
    return { h: el.getBoundingClientRect().height, mt: cs.marginTop, mb: cs.marginBottom, pt: cs.paddingTop, pb: cs.paddingBottom };
  }
  /** Unfold an element from nothing to its natural height, fading in. */
  function growIn(el, ms) {
    ms = ms || 220;
    if (!canAnimate(el)) return;
    stopAnims(el);
    var b = boxOf(el);
    if (!b.h) return;
    el.style.overflow = 'hidden'; el.style.boxSizing = 'border-box';
    var a = el.animate([
      { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 },
      { height: b.h + 'px', marginTop: b.mt, marginBottom: b.mb, paddingTop: b.pt, paddingBottom: b.pb, opacity: 1 }
    ], { duration: ms, easing: EASE });
    afterAnim(a, ms, function () { el.style.overflow = ''; el.style.boxSizing = ''; });
  }
  /** Fold an element away (height, padding, margins, opacity), then done().
      gap: the flex gap it sits in, closed too so nothing below jumps. */
  function shrinkOut(el, ms, done, gap) {
    ms = ms || 200;
    if (!canAnimate(el)) { done(); return; }
    var b = boxOf(el);
    stopAnims(el);
    el.style.overflow = 'hidden'; el.style.boxSizing = 'border-box';
    var a = el.animate([
      { height: b.h + 'px', marginTop: b.mt, marginBottom: b.mb, paddingTop: b.pt, paddingBottom: b.pb, opacity: 1 },
      { height: '0px', marginTop: '0px', marginBottom: (gap ? -gap : 0) + 'px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
    ], { duration: ms, easing: EASE, fill: 'forwards' });
    afterAnim(a, ms, done);
  }
  /** Fade an element out (no height change), then done(). */
  function fadeOut(el, ms, done, toKeyframe) {
    ms = ms || 160;
    if (!canAnimate(el)) { done(); return; }
    var to = toKeyframe || {}; to.opacity = 0;
    var a = el.animate([{ opacity: getComputedStyle(el).opacity }, to], { duration: ms, easing: 'ease-in', fill: 'forwards' });
    afterAnim(a, ms, done);
  }
  /** Travel breakdown row under a line: unfolds / folds instead of appearing.
      A click while it is still folding reverses it; the row is hidden only
      once its fold has finished (token-guarded against a later reopen). */
  function foldCalcRow(row, open) {
    var cell = row.firstElementChild, inner = cell && cell.firstElementChild;
    var tok = (row._invTok || 0) + 1; row._invTok = tok;
    if (open) {
      delete row.dataset.invClosing;
      [row, cell, inner].forEach(stopAnims);
      row.hidden = false;
      if (inner) { growIn(inner, 220); if (canAnimate(cell)) cell.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' }); }
      return;
    }
    row.dataset.invClosing = '1';
    var hide = function () {
      if (row._invTok !== tok) return;
      delete row.dataset.invClosing;
      row.hidden = true;
      row._invTok = tok + 1;   // so cancelling the held end frames below is ignored
      [row, cell, inner].forEach(stopAnims);
      if (inner) { inner.style.overflow = ''; inner.style.boxSizing = ''; }
    };
    if (inner) { shrinkOut(inner, 180, hide); if (canAnimate(cell)) cell.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in', fill: 'forwards' }); }
    else fadeOut(row, 160, hide);
  }
  /** New content fades up (class removed when done, so a later quiet redraw does not re-animate). */
  function enter(nodes) {
    if (calm()) return;
    Array.prototype.forEach.call(nodes, function (n) {
      if (!n || n.nodeType !== 1 || n.classList.contains('inv-skel')) return;
      n.classList.add('inv-enter');
      var clear = function () { n.classList.remove('inv-enter'); };
      n.addEventListener('animationend', function h(e) { if (e.target === n) { n.removeEventListener('animationend', h); clear(); } });
      setTimeout(clear, 600);
    });
  }
  /* Wherever a loading skeleton is swapped for content, the content fades up
     instead of snapping in. Quiet redraws (no skeleton) are left still. */
  var skelWatch = null;
  function watchSkeletons(rootEl) {
    if (skelWatch || !rootEl || typeof MutationObserver !== 'function') return;
    skelWatch = new MutationObserver(function (recs) {
      recs.forEach(function (r) {
        var hadSkel = Array.prototype.some.call(r.removedNodes, function (n) { return n.nodeType === 1 && n.classList.contains('inv-skel'); });
        if (hadSkel && r.addedNodes.length) enter(r.addedNodes);
      });
    });
    skelWatch.observe(rootEl, { childList: true, subtree: true });
  }

  async function api(method, path, body, timeoutMs) {
    var opt = { method: method, credentials: 'include', headers: {} };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    // A request the server has not answered in 25 s is given up, so the page
    // says so instead of showing loading rows until the gateway's 502.
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) opt.signal = AbortSignal.timeout(timeoutMs || 25000);
    var r;
    try { r = await fetch(API + path, opt); }
    catch (fe) {
      var te = new Error(fe && (fe.name === 'TimeoutError' || fe.name === 'AbortError')
        ? 'The server is taking too long to answer. Try again in a moment.' : 'Could not reach the server. Check the connection and try again.');
      te.status = 0; throw te;
    }
    var j = await r.json().catch(function () { return {}; });
    if (r.status === 502 || r.status === 503 || r.status === 504) j.error = j.error || 'The server is busy right now. Try again in a moment.';
    if (!r.ok) { var e = new Error(j.error || ('Request failed (' + r.status + ')')); e.status = r.status; e.code = j.code; throw e; }
    return j;
  }
  var get = function (p) { return api('GET', p); };
  var post = function (p, b, timeoutMs) { return api('POST', p, b || {}, timeoutMs); };
  var put = function (p, b) { return api('PUT', p, b || {}); };
  var patch = function (p, b) { return api('PATCH', p, b || {}); };
  var del = function (p) { return api('DELETE', p); };

  function canInvoice() {
    var u = window.APP_USER;
    if (!u) return false;
    if (u.role === 'owner') return true;
    return Array.isArray(u.permissions) && u.permissions.indexOf('manage_billing') >= 0;
  }
  /**
   * Billing settings (bank details, numbering, rate cards, Xero codes) are shown
   * to the owner only, as before they were linked again (23 Dec 2026): only the
   * owner's menu lists Invoicing. Someone granted manage_billing alone never gets
   * the screen here. Convenience only; the server's guard is unchanged.
   */
  function canSeeSettings() { return !!(window.APP_USER && window.APP_USER.role === 'owner'); }
  function sections() { return SECTIONS.filter(function (s) { return s[0] !== 'settings' || canSeeSettings(); }); }
  function root() { return document.getElementById('inv-root'); }
  function section() { return document.getElementById('inv-section'); }
  function denied(el, e) {
    el.innerHTML = e && e.status === 403
      ? '<div class="inv-note">Invoicing is available to the practice owner only.</div>'
      : '<div class="inv-error">' + esc(e && e.message || 'Something went wrong') + '</div>';
  }
  async function ask(message, opts) {
    if (typeof window.portalPrompt === 'function') return window.portalPrompt(message, '', opts || {});
    return window.prompt(message); // eslint-disable-line no-alert
  }
  async function confirmIt(message) {
    if (typeof window.portalConfirm === 'function') return window.portalConfirm(message);
    return window.confirm(message); // eslint-disable-line no-alert
  }

  // ── Modal ────────────────────────────────────────────────────────────────
  function modal(title, bodyHtml, footerHtml, opts) {
    // A pop-up replacing another (open or still fading out) keeps the dim: the old one goes at once.
    var prev = document.querySelectorAll('.inv-backdrop');
    prev.forEach(function (x) { x.remove(); });
    var bd = document.createElement('div');
    bd.className = 'inv-backdrop' + (prev.length ? ' inv-swap' : '');
    bd.id = 'inv-backdrop';
    bd.innerHTML = '<div class="inv-modal ' + ((opts && opts.wide) ? 'wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="inv-modal-title">' +
      '<header><h3 id="inv-modal-title">' + esc(title) + '</h3><button class="inv-x" type="button" aria-label="Close" data-inv="close-modal">×</button></header>' +
      '<div class="body" id="inv-modal-body">' + bodyHtml + '</div>' +
      (footerHtml ? '<footer id="inv-modal-foot">' + footerHtml + '</footer>' : '') + '</div>';
    bd.addEventListener('click', function (e) { if (e.target === bd) closeModal(); });
    // The portal's top menu sits above pop-ups: keep the whole pop-up (title and ×) below it.
    var menu = document.querySelector('.tabs'), under = menu ? Math.max(0, menu.getBoundingClientRect().bottom) : 0;
    bd.style.setProperty('--inv-under', Math.round(under) + 'px');
    document.body.appendChild(bd);
    var first = bd.querySelector('input, select, textarea, button.btn');
    if (first) first.focus();
    return bd;
  }
  function closeModal() {
    var m = document.getElementById('inv-backdrop');
    if (!m) return;
    // Out of every lookup now (a new pop-up can open at once); faded, then removed.
    stripIds(m);
    m.classList.add('inv-leaving');
    var dlg = m.querySelector('.inv-modal');
    if (dlg && canAnimate(dlg)) dlg.animate([{ transform: 'none' }, { transform: 'translateY(6px) scale(.98)' }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    fadeOut(m, 160, function () { m.remove(); });
  }
  document.addEventListener('keydown', function (e) {
    var pop = document.querySelector('.inv-dpop');
    if (pop && e.key === 'Escape') { var b = pop.parentElement.querySelector('.inv-dfilter-btn'); closeDateFilter(); if (b) b.focus(); return; }
    if (pop && e.key === 'Enter' && e.target.closest && e.target.closest('.inv-dpop-custom')) { e.preventDefault(); var ap = pop.querySelector('[data-inv="dfilter-apply"]'); if (ap) ap.click(); return; }
    if (e.key === 'Escape' && document.getElementById('inv-backdrop')) closeModal();
  });

  // ── Shell ────────────────────────────────────────────────────────────────
  // The Trips, Client billing, Payers and Runs renderers stay below, unlinked
  // (29 Nov 2026), so a tab can be brought back by adding it here. Billing
  // settings is linked again (23 Dec 2026): the Xero account code lives there.
  var SECTIONS = [['invoices', 'Invoices'], ['attention', 'Needs attention'], ['finalised', 'Finalized hours'], ['voided', 'Voided'], ['settings', 'Billing settings']];

  function renderShell() {
    var el = root();
    if (!el || el.dataset.ready) return;
    el.dataset.ready = '1';
    el.innerHTML =
      '<div class="inv-head"><div><h1>Invoicing</h1><div class="inv-sub" id="inv-sub">Calendar sessions and travel become NDIS invoice drafts.</div></div>' +
      '<div class="inv-head-actions"><button class="btn" data-inv="sync-now" id="inv-sync-btn" title="Read the latest from Splose and the calendar and bring every draft from last week to today up to date">Sync now</button><button class="btn" data-inv="xero-payments" title="Read payments recorded in Xero onto invoices copied there">Update payments from Xero</button><button class="btn" data-inv="bulk-send" title="Email every finalised invoice that has not been sent yet">Bulk send</button><button class="btn" data-inv="adjust-travel" title="Pick a day: see its calendar and invoices, and share that day\'s travel across its clients by hand">Adjust travel</button><button class="btn" data-inv="complete">Complete invoicing…</button><button class="btn primary" data-inv="complete-last" title="Draft every client\'s invoice for last Monday to Friday, all practitioners">Invoice last week</button></div></div>' +
      '<div id="inv-sync" class="inv-sync inv-dim" aria-live="polite"></div>' +
      // "Invoicing starts from" (owner, 7 Dec 2026): on the header, where every visit sees it.
      '<div id="inv-start" class="inv-start inv-dim"></div>' +
      '<div id="inv-cards" class="inv-cards">' + skel(1) + '</div>' +
      '<nav class="inv-subnav" id="inv-subnav" aria-label="Invoicing sections">' + sections().map(function (s) {
        return '<button type="button" data-sec="' + s[0] + '"' + (s[0] === state.section ? ' class="active"' : '') + '>' + esc(s[1]) + (s[0] === 'attention' ? ' <span class="cnt" id="inv-attn-cnt"></span>' : '') + '</button>';
      }).join('') + '</nav>' +
      '<div id="inv-section"></div>';
    watchSkeletons(el);
  }

  /* The practitioner list comes with the overview, usually after the filter bar is
     drawn: put it into the lists already on screen, keeping what is chosen. */
  function pracOptions(chosen) {
    return '<option value="">All practitioners</option>' + state.practitioners.map(function (p) { return opt(p.id, p.name, chosen); }).join('');
  }
  function setPractitioners(list) {
    if (JSON.stringify(list) === JSON.stringify(state.practitioners)) return;   // unchanged: an open list is left alone
    state.practitioners = list;
    [['inv-f-prac', state.filters.practitionerId], ['inv-fin-prac', state.finPrac]].forEach(function (x) {
      var sel = document.getElementById(x[0]);
      if (sel) sel.innerHTML = pracOptions(x[1]);
    });
  }

  /* One overview request at a time; a burst of calendar updates asks at most
     once every 10 s (overviewSoon) instead of once per update (4 Dec 2026). */
  var overviewInFlight = null, overviewAt = 0, overviewTimer = null;
  function loadOverview() {
    if (overviewInFlight) return overviewInFlight;
    overviewAt = Date.now();
    overviewInFlight = loadOverviewNow().finally(function () { overviewInFlight = null; });
    return overviewInFlight;
  }
  function overviewSoon() {
    if (overviewTimer) return;
    var wait = Math.max(0, 10000 - (Date.now() - overviewAt));
    overviewTimer = setTimeout(function () { overviewTimer = null; loadOverview(); }, wait);
  }
  async function loadOverviewNow() {
    try {
      var o = await get('/overview');
      var prevOpen = state.overview && state.overview.counts ? state.overview.counts.open_issues : null;
      state.overview = o;
      // The open-item count moved while a card is open: it may be that card's item (audit B102).
      if (prevOpen != null && o.counts && o.counts.open_issues !== prevOpen && state.section === 'attention') refreshAttention();
      setPractitioners(o.practitioners || []);
      var c = o.counts || {};
      var cards = [
        ['Drafts', c.draft, 'DRAFT', aud(c.draft_value) + ' in drafts'],
        // open_issues is every item the Needs attention list shows; blocking_issues those that hold an invoice (audit B8).
        ['Needs attention', (c.needs_attention || 0), 'NEEDS_ATTENTION', (c.open_issues || 0) + ' open item' + (c.open_issues === 1 ? '' : 's') + (c.blocking_issues ? ' · ' + c.blocking_issues + ' blocking' : ''), (c.needs_attention || c.open_issues) ? 'warn' : ''],
        ['Ready / sent', (c.ready || 0) + (c.sent || 0), 'READY,SENT', ''],
        ['Outstanding', aud(c.outstanding), 'READY,SENT,PART_PAID,OVERDUE', ''],
        ['Overdue', c.overdue || 0, 'OVERDUE', '', c.overdue ? 'warn' : ''],
        ['Paid', c.paid || 0, 'PAID', ''],
      ];
      var el = document.getElementById('inv-cards');
      if (el) el.innerHTML = cards.map(function (k) {
        return '<button type="button" class="inv-card ' + (k[4] || '') + '" data-inv="card" data-status="' + k[2] + '"><div class="lbl">' + esc(k[0]) + '</div><div class="val">' + esc(k[1] == null ? 0 : k[1]) + '</div>' + (k[3] ? '<div class="inv-dim">' + esc(k[3]) + '</div>' : '') + '</button>';
      }).join('');
      renderSyncLine(o);
      renderStartLine(o.invoicingStart);
      var cnt = document.getElementById('inv-attn-cnt');
      if (cnt) { cnt.textContent = c.open_issues ? String(c.open_issues) : ''; if (!c.open_issues) cnt.setAttribute('data-zero', '1'); else cnt.removeAttribute('data-zero'); }
    } catch (e) {
      var el2 = document.getElementById('inv-cards');
      if (el2) denied(el2, e);
    }
  }

  /* How do we know drafts are in sync? One short line: up to date and when it
     was last checked; an error or drafts still catching up only when there are some. */
  function ago(iso) {
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return m < 1 ? 'just now' : m === 1 ? '1 min ago' : m < 60 ? m + ' min ago' : dt(iso);
  }
  function renderSyncLine(o) {
    var el = document.getElementById('inv-sync'); if (!el) return;
    var a = o.autoDrafts || {}, live = o.live || {}, c = o.counts || {};
    if (state.syncJob) { el.innerHTML = '<span class="inv-spin" aria-hidden="true"></span> Syncing… ' + esc(state.syncStage || ''); return; }
    if (!a.enabled) { el.innerHTML = '<span class="inv-save-bad">Automatic updates are off</span> (Billing settings). Use Sync now.'; return; }
    // One short status (owner, 6 Dec 2026: minimal means clearer). Only what needs
    // the owner's eye is added: an error, or drafts still catching up.
    var bits = [];
    if (live.lastOk === false) bits.push('<span class="inv-save-bad">Automatic update failed ' + ago(live.lastAt) + '</span>');
    else if (c.stale) bits.push('Updating ' + c.stale + ' draft' + (c.stale === 1 ? '' : 's') + '…');
    else {
      // Checked = the later of the background updater and a Sync now this page finished (audit E103).
      var checked = live.lastAt || null;
      if (state.syncDoneAt && (!checked || new Date(state.syncDoneAt) > new Date(checked))) checked = state.syncDoneAt;
      bits.push('✓ Up to date' + (checked ? ' · checked ' + ago(checked) : ''));
    }
    if (a.lastError) bits.push('<span class="inv-save-bad">' + esc(a.lastError) + '</span>');
    el.innerHTML = bits.join(' · ');
  }
  /* ── Invoicing starts from (owner, 7 Dec 2026; migration 121) ────────────
     Work before this day is never drafted, re-priced or flagged. Shown under
     the header, and in Complete invoicing.
     Only the owner changes it; the server enforces that. */
  function startText(st) {
    return st && st.date ? 'Invoicing starts from <b>' + esc(dmy(st.date)) + '</b> — earlier work is never drafted (it was invoiced in Splose).'
      : 'No invoicing start date — every date can be drafted.';
  }
  function renderStartLine(st) {
    state.invoicingStart = st || { date: null, canChange: false };
    var el = document.getElementById('inv-start'); if (!el) return;
    el.innerHTML = startText(state.invoicingStart) +
      (state.invoicingStart.canChange ? ' <button type="button" class="inv-link" data-inv="start-change">' + (state.invoicingStart.date ? 'Change' : 'Set a start date') + '</button>' : '');
  }
  function openStartDialog() {
    var st = state.invoicingStart || {};
    var body =
      '<div class="inv-field-row"><label class="inv-dim">Invoicing starts from <input type="date" id="inv-start-date" value="' + esc(st.date || '') + '"></label></div>' +
      '<div class="inv-note">Sessions, non-face-to-face work, reports and travel dated before this day are never drafted, re-priced or flagged — by Complete invoicing, Invoice last week, Sync now, the automatic updates or the Splose watch. ' +
      'A later date takes earlier work off unsent invoices (you will see what first); sent invoices are never changed. An earlier date brings nothing back by itself.</div>' +
      '<div id="inv-start-out" aria-live="polite"></div>';
    modal('Invoicing starts from', body,
      '<button class="btn" data-inv="close-modal">Cancel</button>' + (st.date ? '<button class="btn" data-inv="start-clear">Remove start date</button>' : '') +
      '<button class="btn primary" id="inv-start-go" data-inv="start-check">Continue</button>');
  }
  function sentList(sent) {
    if (!sent || !sent.length) return '';
    return '<div class="inv-start-sent"><b>Sent invoices with earlier work — never changed.</b> Void any that Splose already invoiced:<ul>' + sent.map(function (x) {
      return '<li><button type="button" class="inv-link" data-inv="open" data-id="' + esc(x.id) + '">' + esc(x.invoiceNumber) + '</button> ' + esc(x.clientName || '') +
        ' · ' + esc(dmy(x.from)) + (x.to && x.to !== x.from ? ' – ' + esc(dmy(x.to)) : '') + ' · ' + aud(x.total) + '</li>';
    }).join('') + '</ul></div>';
  }
  async function startCheck(btn, clear) {
    var out = document.getElementById('inv-start-out');
    var date = clear ? null : (document.getElementById('inv-start-date') || {}).value || null;
    var st = state.invoicingStart || {};
    if (!clear && !date) { out.innerHTML = '<div class="inv-error">Choose a date, or Remove start date.</div>'; return; }
    if (date === (st.date || null)) { closeModal(); return; }
    btn.disabled = true;
    try {
      var later = !!date && (!st.date || date > st.date);
      // A preview answers for one date: a date changed after it is previewed again.
      if (later && (btn.dataset.inv !== 'start-confirm' || btn.dataset.date !== date)) {
        var p = await post('/invoicing-start/preview', { date: date });
        var empties = p.unsent.filter(function (u) { return u.empties; }).length;
        out.innerHTML = (p.lines
          ? '<div class="inv-warn"><b>' + p.lines + ' line' + (p.lines === 1 ? '' : 's') + ' dated before ' + esc(dmy(date)) + '</b> come off ' + p.invoices + ' unsent invoice' + (p.invoices === 1 ? '' : 's') +
            (p.readyInvoices ? ' (' + p.readyInvoices + ' finalised, not sent — they get a new PDF)' : '') + '.' +
            (empties ? ' ' + empties + ' would be left empty: deleted, or voided where a draft may not be deleted.' : '') + ' Every change is in the audit trail.</div>'
          : '<div class="inv-ok">No unsent invoice holds work before ' + esc(dmy(date)) + '.</div>') + sentList(p.sent);
        btn.dataset.inv = 'start-confirm'; btn.dataset.date = date;
        btn.textContent = p.lines ? 'Take ' + p.lines + ' line' + (p.lines === 1 ? '' : 's') + ' off and save' : 'Save';
        btn.disabled = false;
        return;
      }
      var r = await put('/invoicing-start', { date: date, confirm: true });
      renderStartLine({ date: r.date, canChange: true });
      var html = '<div class="inv-ok">' + (r.date ? 'Invoicing now starts from ' + esc(dmy(r.date)) + '.' : 'Start date removed.') + '</div>';
      if (r.later) {
        var nLines = (r.removed || []).reduce(function (a, x) { return a + x.lines; }, 0);
        html += '<div class="inv-dim">' + nLines + ' line' + (nLines === 1 ? '' : 's') + ' taken off ' + (r.removed || []).length + ' invoice' + ((r.removed || []).length === 1 ? '' : 's') +
          ((r.deleted || []).length ? ' · deleted ' + r.deleted.map(function (x) { return esc(x.invoiceNumber); }).join(', ') : '') +
          ((r.voided || []).length ? ' · voided ' + r.voided.map(function (x) { return esc(x.invoiceNumber); }).join(', ') : '') +
          (r.issuesClosed ? ' · ' + r.issuesClosed + ' Needs attention item' + (r.issuesClosed === 1 ? '' : 's') + ' closed' : '') + '.</div>' +
          ((r.notVoided || []).length ? '<div class="inv-error">Left empty, could not be voided: ' + r.notVoided.map(function (x) { return esc(x.invoiceNumber) + ' (' + esc(x.reason) + ')'; }).join(', ') + '</div>' : '') +
          sentList(r.sent);
      } else if (r.reopened) {
        html += '<div class="inv-note">Nothing comes back by itself. To draft the work ' + (r.reopened.from ? 'from ' + esc(dmy(r.reopened.from)) + ' ' : '') + 'up to ' + esc(dmy(r.reopened.to)) +
          ', run Complete invoicing for it' + (r.reopened.from ? '' : ' (choose the dates)') + '.</div>';
      }
      var bd = document.getElementById('inv-backdrop');
      document.getElementById('inv-modal-body').innerHTML = html;
      document.getElementById('inv-modal-foot').innerHTML = '<button class="btn" data-inv="close-modal">Close</button>' +
        (r.reopened ? '<button class="btn primary" data-inv="complete"' + (r.reopened.from ? ' data-from="' + esc(r.reopened.from) + '" data-to="' + esc(r.reopened.to) + '"' : '') + '>Complete invoicing…</button>' : '');
      if (bd && bd.querySelector('.btn.primary')) bd.querySelector('.btn.primary').focus();
      loadOverview();
      if (state.section === 'invoices' && !state.invoiceId) loadInvoiceList();
      refreshAttention();
    } catch (e) {
      btn.disabled = false;
      out.innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>';
    }
  }

  /* After a sync ends, however it ends: fresh numbers and the view on screen. */
  function syncCaughtUp() {
    for (var k in detailCache) delete detailCache[k];
    renderSyncLine(state.overview || {});
    loadOverview().then(function () { renderSyncLine(state.overview || {}); }).catch(function () {});
    if (state.section === 'attention') go('attention');
    else if (!state.invoiceId) loadInvoiceList(); else refreshDetail();
  }
  async function syncNow(btn) {
    if (state.syncJob) return;
    btn.disabled = true; btn.textContent = 'Syncing…';
    try {
      var r = await post('/sync-now', {});
      state.syncJob = r.job.jobId; state.syncStage = r.job.stage || '';
      renderSyncLine(state.overview || {});
      var tries = 0;
      (function poll() {
        if (++tries > 120) { state.syncJob = null; btn.disabled = false; btn.textContent = 'Sync now'; toast('Sync is still running', 'The drafts will update by themselves when it finishes.'); return; }
        get('/runs/jobs/' + encodeURIComponent(state.syncJob)).then(function (j) {
          state.syncStage = j.stage || '';
          if (j.state === 'RUNNING') { renderSyncLine(state.overview || {}); setTimeout(poll, 1500); return; }
          state.syncJob = null; btn.disabled = false; btn.textContent = 'Sync now';
          if (j.state !== 'FAILED') state.syncDoneAt = new Date().toISOString();
          if (j.state === 'FAILED') fail('Sync did not finish', j.error);
          else { var s = (j.result && j.result.summary) || {}; toast('In sync', (s.invoicesCreated || 0) + ' new, ' + (s.invoicesUpdated || 0) + ' updated' + (s.itemsNeedAttention ? ' · ' + s.itemsNeedAttention + ' need attention' : '')); }
          syncCaughtUp();
        }).catch(function (e) {
          // The server no longer tracks the job (it restarted: jobs live in memory) or the
          // sign-in ended: stop at once and say so — never a "Syncing…" that cannot end (audit E5).
          if (e && (e.status === 404 || e.status === 401 || e.status === 403)) {
            state.syncJob = null; btn.disabled = false; btn.textContent = 'Sync now';
            fail('Sync stopped being tracked', e.status === 404 ? (e.message || 'That run is no longer tracked.') + ' Press Sync now again if the drafts look out of date.' : e.message);
            syncCaughtUp();
            return;
          }
          setTimeout(poll, Math.min(15000, 3000 * tries));
        });
      })();
    } catch (e) { btn.disabled = false; btn.textContent = 'Sync now'; fail('Could not sync', e.message); }
  }

  function go(sec, opts) {
    if (sec === 'settings' && !canSeeSettings()) { toast('Billing settings', 'Only the practice owner can open these.'); sec = 'invoices'; }
    state.section = sec;
    if (!opts || !opts.keepIds) { state.invoiceId = null; state.tripId = null; }
    document.querySelectorAll('#inv-subnav button').forEach(function (b) { b.classList.toggle('active', b.dataset.sec === sec); });
    var el = section();
    if (!el) return;
    el.innerHTML = skel(6);
    var fn = { invoices: renderInvoices, attention: renderAttention, finalised: renderFinalised, voided: renderVoided, trips: renderTrips, clients: renderClients, payers: renderPayers, runs: renderRuns, settings: renderSettings }[sec];
    Promise.resolve(fn(el)).catch(function (e) { denied(el, e); });
  }

  // ── Voided (owner, 3 Dec 2026) ───────────────────────────────────────────
  // A voided invoice leaves the Invoices list and is kept here as the record:
  // who voided it, when and why. Restore brings it back as a draft (refused
  // when its work is already on another invoice — the message names it).
  async function renderVoided(el) {
    var r = await get('/invoices?status=VOID&sort=issue&dir=desc&limit=500');
    var rows = r.invoices || [];
    if (!rows.length) { el.innerHTML = '<div class="inv-panel inv-empty">No voided invoices.</div>'; return; }
    el.innerHTML = '<p class="inv-dim">Voided invoices are kept here as a record. Restore brings one back as a draft to check and finalise again.</p>' +
      '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Invoice #</th><th>Client</th><th>To</th><th class="num">Amount</th><th>Voided</th><th>Reason</th><th></th></tr></thead><tbody>' +
      rows.map(function (i) {
        var replaced = i.replaced_by_number ? '<div class="inv-dim">Replaced by ' + esc(i.replaced_by_number) + '</div>' : '';
        return '<tr><td><button type="button" class="inv-link" data-inv="open" data-id="' + esc(i.id) + '">' + esc(i.invoice_number) + '</button></td>' +
          '<td>' + esc(i.client_name || '—') + '</td><td>' + esc(i.payer_name || '—') + '</td><td class="num">' + money(i.total) + '</td>' +
          '<td>' + (i.voided_at ? dt(i.voided_at) : '—') + (i.voided_by_name ? '<div class="inv-dim">' + esc(i.voided_by_name) + '</div>' : '') + '</td>' +
          '<td>' + esc(i.void_reason || '') + replaced + '</td>' +
          '<td class="acts">' + (i.trip_id ? '' : '<button type="button" class="btn btn-xs" data-inv="restore" data-id="' + esc(i.id) + '">Restore</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  // ── Finalized hours ──────────────────────────────────────────────────────
  // What practitioners submitted from their calendars (Calendar → Finalize): billable
  // hours by client. A record to invoice from; opening it makes and sends nothing.
  var FIN_CHANGE = { NEW: 'New', CHANGED: 'Changed', REMOVED: 'Removed' }, FIN_KIND = { SESSION: 'Session', NF2F: 'Non-face-to-face', REPORT: 'Report' };
  function finRange(f) { return dmy(f.from) + (f.to !== f.from ? ' – ' + dmy(f.to) : ''); }
  function finHours(sec) { return (sec / 3600).toFixed(2); }
  async function renderFinalised(el) {
    el.innerHTML = '<p class="inv-dim">Billable hours practitioners have checked and submitted from their calendar. Each submission holds only new or changed work; travel is added by invoicing.</p>' +
      '<div class="inv-filters"><select id="inv-fin-prac" aria-label="Practitioner">' + pracOptions(state.finPrac) + '</select></div><div id="inv-fin-list">' + skel(4) + '</div>';
    await loadFinalised(0);
  }
  var finSeq = 0, finRows = [];
  async function loadFinalised(offset) {
    var mine = ++finSeq;
    var r = await get('/finalisations?limit=50&offset=' + offset + (state.finPrac ? '&practitionerId=' + encodeURIComponent(state.finPrac) : ''));
    var el = document.getElementById('inv-fin-list');
    if (mine !== finSeq || !el) return;
    finRows = offset ? finRows.concat(r.finalisations) : r.finalisations;
    if (!finRows.length) { el.innerHTML = '<div class="inv-panel inv-empty">No hours have been finalized' + (state.finPrac ? ' by this practitioner' : '') + ' yet.</div>'; return; }
    el.innerHTML = '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Submitted</th><th>Practitioner</th><th>Dates</th><th>Hours by client</th><th class="num">Billable hours</th></tr></thead><tbody>' +
      finRows.map(function (f) {
        return '<tr class="clickable" data-inv="fin-open" data-id="' + esc(f.id) + '"><td><button type="button" class="inv-link" data-inv="fin-open" data-id="' + esc(f.id) + '">' + dt(f.submittedAt) + '</button></td>' +
          '<td>' + esc(f.practitionerName || '—') + '</td><td>' + finRange(f) + '</td><td>' + f.clients.map(function (c) { return esc(c.clientName || 'Client') + ' <span class="inv-dim">' + esc(c.hours) + '</span>'; }).join('<br>') + '</td>' +
          '<td class="num">' + esc(f.total.hours) + (f.total.corrections ? '<div><span class="inv-pill NEEDS_ATTENTION">' + f.total.corrections + ' correction' + (f.total.corrections === 1 ? '' : 's') + '</span></div>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' + (finRows.length < r.total ? '<button type="button" class="btn" data-inv="fin-more" style="margin-top:8px">Show more</button>' : '');
  }
  async function openFinalised(id) {
    var f = await get('/finalisations/' + encodeURIComponent(id));
    modal('Finalized hours · ' + (f.practitionerName || ''),
      '<p class="inv-dim">' + finRange(f) + ' · submitted ' + dt(f.submittedAt) + '</p>' +
      (f.total.corrections ? '<div class="inv-warn">' + f.total.corrections + ' item' + (f.total.corrections === 1 ? '' : 's') + ' changed after the invoice went out (' + (f.total.correctionSeconds > 0 ? '+' : '') + esc(f.total.correctionHours) + ' h, not in the hours below). That invoice has not been changed: revert it, or void and reissue it, to correct it.</div>' : '') +
      '<table class="inv-table"><thead><tr><th>Client</th><th class="num">Billable hours</th></tr></thead><tbody>' + f.clients.map(function (c) { return '<tr><td>' + esc(c.clientName || 'Client') + '</td><td class="num">' + esc(c.hours) + '</td></tr>'; }).join('') +
      '<tr><td><b>Total</b></td><td class="num"><b>' + esc(f.total.hours) + '</b></td></tr></tbody></table>' +
      '<h4 style="margin:16px 0 6px">Work in this submission</h4><table class="inv-table"><thead><tr><th>Date</th><th>Client</th><th>Change</th><th class="num">Hours</th><th>Invoice now</th></tr></thead><tbody>' + f.items.map(function (i) {
        var was = i.change === 'NEW' ? '' : 'was ' + finHours(i.previousSeconds) + (i.previousDate && i.previousDate !== i.date ? ', ' + dmy(i.previousDate) : '');
        return '<tr><td>' + dmy(i.date) + '</td><td>' + esc(i.clientName || 'Client') + '<div class="inv-dim">' + esc(FIN_KIND[i.kind]) + '</div></td><td>' + esc(FIN_CHANGE[i.change]) +
          (i.alreadyInvoiced ? '<div><span class="inv-pill NEEDS_ATTENTION">Was already invoiced</span></div>' : '') + '</td><td class="num">' + finHours(i.seconds) + (was ? '<div class="inv-dim">' + esc(was) + '</div>' : '') + '</td>' +
          '<td>' + (i.invoice ? '<button type="button" class="inv-link" data-inv="open" data-id="' + esc(i.invoice.id) + '">' + esc(i.invoice.number) + '</button> ' + pill(i.invoice.status) : '<span class="inv-dim">Not on an invoice</span>') + '</td></tr>';
      }).join('') + '</tbody></table>',
      '<button class="btn" data-inv="close-modal">Close</button>' + (f.practitionerId ? '<button class="btn primary" data-inv="fin-show" data-prac="' + esc(f.practitionerId) + '" data-from="' + esc(f.from) + '" data-to="' + esc(f.to) + '">Show invoices for these dates</button>' : ''), { wide: true });
  }

  // ── Invoices list ────────────────────────────────────────────────────────
  var FILTER_CHIPS = [['', 'All'], ['DRAFT', 'Draft'], ['NEEDS_ATTENTION', 'Needs attention'], ['READY', 'Ready'], ['SENT', 'Sent'], ['PART_PAID', 'Part paid'], ['PAID', 'Paid'], ['OVERDUE', 'Overdue']];

  /* The three date filters on the list (7 Dec 2026): each is a button that names its range
     and opens a small picker of presets plus a custom From/To. */
  var DATE_FILTERS = { session: ['Session date', 'sessionFrom', 'sessionTo'], issue: ['Issued', 'from', 'to'], due: ['Due', 'dueFrom', 'dueTo'] };
  function dateFilterButton(key) {
    var d = DATE_FILTERS[key], f = state.filters, a = f[d[1]], b = f[d[2]];
    var on = !!(a || b), k = presetOf(a, b);
    var txt = !on ? 'Any' : k ? PERIOD_LABEL[k] : rangeWords(a, b).replace(/ · \d+ days?$/, '');
    return '<div class="inv-dfilter' + (on ? ' on' : '') + '"><button type="button" class="inv-dfilter-btn" data-inv="dfilter" data-key="' + key + '" aria-haspopup="dialog" aria-expanded="false">' + CAL_ICON +
      '<span class="inv-dfilter-lbl">' + esc(d[0]) + '</span><span class="inv-dfilter-val">' + esc(txt) + '</span></button>' +
      (on ? '<button type="button" class="inv-dfilter-x" data-inv="dfilter-clear" data-key="' + key + '" aria-label="Clear ' + esc(d[0]) + ' filter" title="Clear">×</button>' : '') + '</div>';
  }
  function openDateFilter(btn) {
    var key = btn.dataset.key, d = DATE_FILTERS[key], f = state.filters;
    var wrap = btn.closest('.inv-dfilter');
    var was = document.querySelector('.inv-dpop');
    var same = was && was.dataset.key === key;
    closeDateFilter();
    if (same) return;
    var cur = presetOf(f[d[1]], f[d[2]]);
    var pop = document.createElement('div');
    pop.className = 'inv-dpop'; pop.dataset.key = key; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', d[0] + ' range');
    pop.innerHTML = '<div class="inv-dpop-presets">' + ['today', 'week', 'last', 'lastwork', 'month', 'lastmonth'].map(function (k) {
      return '<button type="button" data-inv="dfilter-preset" data-key="' + key + '" data-range="' + k + '"' + (cur === k ? ' class="on"' : '') + '>' + esc(PERIOD_LABEL[k]) + '</button>';
    }).join('') + '</div>' +
      '<div class="inv-dpop-custom">' + dateField('inv-dp-from', 'From', f[d[1]]) + dateField('inv-dp-to', 'To', f[d[2]]) + '</div>' +
      '<div class="inv-dpop-foot"><button type="button" class="btn btn-xs" data-inv="dfilter-clear" data-key="' + key + '">Any date</button><button type="button" class="btn btn-xs primary" data-inv="dfilter-apply" data-key="' + key + '">Apply</button></div>';
    wrap.appendChild(pop);
    btn.setAttribute('aria-expanded', 'true');
    var first = pop.querySelector('button.on') || pop.querySelector('button');
    if (first) first.focus();
  }
  function closeDateFilter() {
    var p = document.querySelector('.inv-dpop');
    if (p) { var b = p.parentElement && p.parentElement.querySelector('.inv-dfilter-btn'); if (b) b.setAttribute('aria-expanded', 'false'); p.remove(); }
  }
  function setDateFilter(key, from, to) {
    var d = DATE_FILTERS[key];
    state.filters[d[1]] = from || ''; state.filters[d[2]] = to || '';
    closeDateFilter();
    redrawFilterBar();
    loadInvoiceList();
  }
  function moreCount() {
    var f = state.filters;
    return ['payerType', 'sent', 'xero', 'mmm', 'minTotal', 'maxTotal'].filter(function (k) { return !!f[k]; }).length + (f.trip ? 1 : 0) + (f.dueFrom || f.dueTo ? 1 : 0);
  }
  function anyFilter() {
    var f = state.filters, b = blankFilters();
    return Object.keys(b).some(function (k) { return k !== 'sort' && k !== 'dir' && k !== 'status' && f[k] !== b[k]; });
  }
  var CLEAR_LINK = '<button type="button" class="inv-clear-link" data-inv="clear-filters">Clear filters</button>';
  function filterBarHtml() {
    var f = state.filters, n = moreCount();
    return '<div class="inv-filters">' +
      '<input type="search" id="inv-f-q" placeholder="Search invoice #, client, NDIS number, plan manager" value="' + esc(f.q) + '" aria-label="Search invoices">' +
      dateFilterButton('session') + dateFilterButton('issue') +
      '<select id="inv-f-prac" aria-label="Practitioner">' + pracOptions(f.practitionerId) + '</select>' +
      '<button type="button" class="btn btn-xs inv-more-btn' + (state.moreFilters ? ' on' : '') + '" data-inv="more-filters" aria-expanded="' + (state.moreFilters ? 'true' : 'false') + '">More filters' + (n ? ' <span class="inv-count">' + n + '</span>' : '') + '</button>' +
      (anyFilter() ? CLEAR_LINK : '') +
      '</div>' +
      '<div class="inv-filters inv-more"' + (state.moreFilters ? '' : ' hidden') + '>' +
      dateFilterButton('due') +
      '<input type="text" id="inv-f-payer" placeholder="Plan manager name" value="' + esc(f.payer) + '" aria-label="Plan manager" style="width:160px">' +
      '<select id="inv-f-payerType" aria-label="Who pays">' + opt('', 'Any payer type', f.payerType) + opt('PLAN_MANAGER', 'Plan managed', f.payerType) + opt('PARTICIPANT', 'Self managed (participant)', f.payerType) + opt('NOMINEE', 'Nominee', f.payerType) + opt('OTHER', 'Other payer', f.payerType) + '</select>' +
      '<select id="inv-f-sent" aria-label="Emailed">' + opt('', 'Sent or not', f.sent) + opt('sent', 'Sent', f.sent) + opt('unsent', 'Not sent', f.sent) + opt('failed', 'Send failed', f.sent) + '</select>' +
      '<select id="inv-f-xero" aria-label="Xero">' + opt('', 'Xero: any', f.xero) + opt('pushed', 'In Xero', f.xero) + opt('none', 'Not in Xero', f.xero) + opt('failed', 'Xero failed', f.xero) + '</select>' +
      '<select id="inv-f-mmm" aria-label="MMM zone">' + opt('', 'Any MMM', f.mmm) + [1, 2, 3, 4, 5, 6, 7].map(function (z) { return opt(z, 'MM' + z, f.mmm); }).join('') + '</select>' +
      '<label class="inv-dim inv-amt">$ <input type="number" min="0" step="0.01" id="inv-f-minTotal" placeholder="Min" value="' + esc(f.minTotal) + '" aria-label="Minimum amount"></label>' +
      '<label class="inv-dim inv-amt">to $ <input type="number" min="0" step="0.01" id="inv-f-maxTotal" placeholder="Max" value="' + esc(f.maxTotal) + '" aria-label="Maximum amount"></label>' +
      '<label class="inv-dim"><input type="checkbox" id="inv-f-trip"' + (f.trip ? ' checked' : '') + '> Rural trip</label>' +
      '</div>';
  }
  /* A typed filter never redraws the bar (it would take the cursor away): only its Clear link and count follow. */
  function syncClearLink() {
    var bar = document.querySelector('#inv-filterbar .inv-filters');
    if (!bar) return;
    var link = bar.querySelector('[data-inv="clear-filters"]'), any = anyFilter();
    if (any && !link) bar.insertAdjacentHTML('beforeend', CLEAR_LINK);
    else if (!any && link) link.remove();
    var more = bar.querySelector('[data-inv="more-filters"]'), n = moreCount();
    if (more) more.innerHTML = 'More filters' + (n ? ' <span class="inv-count">' + n + '</span>' : '');
  }
  /* Redraw the filter bar in place (focus and the list stay where they are). */
  function redrawFilterBar() {
    var host = document.getElementById('inv-filterbar');
    if (host) host.innerHTML = filterBarHtml();
  }

  async function renderInvoices(el) {
    if (state.invoiceId) return renderInvoiceDetail(el, state.invoiceId);
    var f = state.filters;
    var prep = state.preparing;
    el.innerHTML =
      (prep ? '<div class="inv-progress-line" id="inv-prep-note"><span class="inv-spin" aria-hidden="true"></span><span>Preparing drafts for ' + esc(rangeWords(prep.from, prep.to)) + ' — this list refreshes when it finishes.</span></div>' : '') +
      '<div class="inv-chips" role="group" aria-label="Status">' + FILTER_CHIPS.map(function (c) { return '<button type="button" class="inv-chip' + (f.status === c[0] ? ' on' : '') + '" data-inv="chip" data-status="' + c[0] + '">' + esc(c[1]) + '</button>'; }).join('') + '</div>' +
      '<div id="inv-filterbar">' + filterBarHtml() + '</div><div id="inv-list">' + skel(6) + '</div>';
    await loadInvoiceList();
  }

  function listQuery() {
    var f = state.filters, q = [];
    if (f.status) q.push('status=' + encodeURIComponent(f.status));
    if (f.q) q.push('q=' + encodeURIComponent(f.q));
    ['practitionerId', 'payer', 'from', 'to', 'sessionFrom', 'sessionTo', 'dueFrom', 'dueTo', 'mmm', 'payerType', 'sent', 'xero', 'minTotal', 'maxTotal'].forEach(function (k) {
      if (k !== 'q' && f[k]) q.push(k + '=' + encodeURIComponent(f[k]));
    });
    if (f.trip) q.push('trip=true');
    q.push('sort=' + f.sort, 'dir=' + f.dir);
    q.push('limit=' + LIST_PAGE, 'offset=' + (state.listPage * LIST_PAGE));
    return '?' + q.join('&');
  }

  /* Can this row go out with "Send selected"? A draft or final invoice that
     is not sent yet, has a payer email and needs no attention. */
  function sendable(i) {
    return (i.status === 'DRAFT' || i.status === 'READY') && i.sent_status !== 'SENT' && i.sent_status !== 'SENDING' && !!i.payer_email && !i.is_stale
      && !(Number(i.blocking_issues) > 0);   // held by a blocking item: the server refuses it too (audit E1)
  }
  function whyNotSendable(i) {
    if (i.sent_status === 'SENT') return 'Already sent';
    if (i.sent_status === 'SENDING') return 'Being sent';
    if (i.status === 'NEEDS_ATTENTION' || Number(i.blocking_issues) > 0) return 'Needs attention first';
    if (i.is_stale) return 'Source changed — Update from calendar first';
    if (!i.payer_email) return 'No payer email';
    return 'Not sendable (' + String(i.status || '').toLowerCase().replace('_', ' ') + ')';
  }
  /* Bulk actions (9 Dec 2026): each is offered only for the ticked invoices it is
     valid for — the same rules as the invoice's own buttons (the server applies
     them again, per invoice, and reports each one). */
  var BULK = {
    finalise: { label: 'Finalise', ok: function (i) { return i.status === 'DRAFT' && !(Number(i.blocking_issues) > 0) && !i.is_stale; },
      none: 'Tick a draft that needs no attention' },
    'delete': { label: 'Delete', ok: function (i) { return (i.status === 'DRAFT' || i.status === 'NEEDS_ATTENTION') && !i.ever_sent && !i.xero_state; },
      none: 'Only drafts that have never been sent can be deleted' },
    'void': { label: 'Void', ok: function (i) { return (i.status === 'READY' || i.status === 'SENT') && !(Number(i.amount_paid) > 0) && i.sent_status !== 'SENDING'; },
      none: 'Only finalised or sent invoices with no payment can be voided' },
  };
  function selectable(i) { return i.status !== 'VOID'; }
  function tickedRows() { return state.listRows.filter(function (i) { return selectable(i) && state.selected[i.id]; }); }
  function selectedRows() { return tickedRows().filter(sendable); }
  function bulkRows(kind) { return tickedRows().filter(BULK[kind].ok); }
  function renderSendBar() {
    var bar = document.getElementById('inv-send-bar');
    if (!bar) return;
    var ticked = tickedRows(), all = state.listRows.filter(selectable);
    var head = document.getElementById('inv-sel-all');
    if (head) { head.checked = !!all.length && ticked.length === all.length; head.indeterminate = ticked.length > 0 && ticked.length < all.length; }
    if (!ticked.length) { bar.hidden = true; return; }
    bar.hidden = false;
    var rows = selectedRows();
    var total = ticked.reduce(function (a, i) { return a + Math.round(Number(i.total) * 100); }, 0) / 100;
    var btn = function (kind) {
      var n = bulkRows(kind).length;
      return '<button type="button" class="btn' + (kind === 'delete' ? ' danger' : '') + '" data-inv="bulk-open" data-kind="' + kind + '"' +
        (n ? '' : ' disabled title="' + esc(BULK[kind].none) + '"') + '>' + BULK[kind].label + ' (' + n + ')</button>';
    };
    bar.innerHTML = '<span><b>' + ticked.length + '</b> ticked · ' + money(total.toFixed(2)) + ' <button type="button" class="btn btn-xs" data-inv="bulk-clear">Clear</button></span>' +
      '<span class="inv-bulk-actions">' + btn('finalise') + btn('void') + btn('delete') +
      '<button type="button" class="btn primary" data-inv="send-selected"' + (rows.length ? '' : ' disabled title="Tick an unsent invoice that has a payer email"') + '>Finalise &amp; send (' + rows.length + ')</button></span>';
  }

  function openBulk(kind) {
    var rows = bulkRows(kind), skipped = tickedRows().length - rows.length;
    if (!rows.length) return;
    var B = BULK[kind], n = rows.length, plural = n === 1 ? '' : 's';
    var what = kind === 'finalise' ? 'Each one is finalised: its number and PDF are locked (Revert brings one back to a draft).'
      : kind === 'delete' ? 'Each draft is removed for good (kept in the audit trail). Its sessions are drafted again next time drafts are made.'
      : 'Each one is voided — and its Xero copy first, when it is in Xero. Its work is not re-drafted by itself.';
    var body = '<p>' + what + '</p>' +
      '<div class="inv-table-wrap" style="max-height:260px"><table class="inv-table"><thead><tr><th>Invoice #</th><th>Client</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>' +
      rows.map(function (i) { return '<tr><td>' + esc(i.invoice_number) + '</td><td>' + esc(i.client_name || '—') + '</td><td>' + pill(i.display_status) + '</td><td class="num">' + money(i.total) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' +
      (skipped ? '<p class="inv-note">' + skipped + ' other ticked invoice' + (skipped === 1 ? ' is' : 's are') + ' left alone (' + esc(B.label.toLowerCase()) + ' does not apply to ' + (skipped === 1 ? 'it' : 'them') + ').</p>' : '') +
      (kind === 'void' ? '<form class="inv-form" onsubmit="return false"><label class="wide">Reason for voiding (recorded in the audit trail for each invoice)<textarea id="inv-bulk-reason" rows="2" required></textarea></label></form>' : '') +
      '<div id="inv-bulk-result"></div>';
    var bd = modal(B.label + ' ' + n + ' invoice' + plural, body,
      '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn ' + (kind === 'delete' ? 'danger' : 'primary') + '" id="inv-bulk-go" data-inv="bulk-go" data-kind="' + kind + '">' + B.label + ' ' + n + ' invoice' + plural + '</button>', { wide: true });
    bd.__ids = rows.map(function (i) { return i.id; });
  }

  async function runBulk(btn) {
    var kind = btn.dataset.kind, bd = document.getElementById('inv-backdrop');
    var ids = (bd && bd.__ids) || [], out = document.getElementById('inv-bulk-result');
    var body = { action: kind, ids: ids };
    if (kind === 'void') {
      var why = ((document.getElementById('inv-bulk-reason') || {}).value || '').trim();
      if (!why) { out.innerHTML = '<div class="inv-error" role="alert">Give a reason for voiding.</div>'; return; }
      body.reason = why;
    }
    var label = btn.textContent;
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = BULK[kind].label.replace(/e$/, '') + 'ing ' + ids.length + '…';
    var cancel = bd.querySelector('footer [data-inv="close-modal"]');
    if (cancel) cancel.disabled = true;
    try {
      // One invoice at a time on the server (finalise makes a PDF each): wait up to 10 minutes.
      var r = await post('/invoices/bulk', body, 600000);
      var done = { finalise: 'Finalised', 'delete': 'Deleted', 'void': 'Voided' }[kind];
      out.innerHTML = '<div class="' + (r.failed ? 'inv-error' : 'inv-ok') + '" role="status">' + r.done + ' ' + done.toLowerCase() + (r.failed ? ', ' + r.failed + ' not' : '') + '.</div>' +
        '<table class="inv-table"><tbody>' + r.results.map(function (x) {
          return '<tr><td>' + esc(x.number || '') + '</td><td>' + esc(x.client || '') + '</td><td><span class="inv-pill ' + (x.ok ? 'READY' : 'NEEDS_ATTENTION') + '">' + (x.ok ? done : 'Not ' + done.toLowerCase()) + '</span></td><td>' + esc(x.ok ? '' : (x.message || '')) + '</td></tr>';
        }).join('') + '</tbody></table>';
      var foot = document.getElementById('inv-modal-foot');
      if (foot) foot.innerHTML = '<button class="btn primary" data-inv="close-modal">Done</button>';
      r.results.forEach(function (x) { if (x.ok) { delete state.selected[x.id]; invalidateDetail(x.id); } });
      loadOverview(); loadInvoiceList();
    } catch (e) {
      var noAnswer = e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504;
      out.innerHTML = '<div class="inv-error" role="alert">' + esc(noAnswer
        ? 'The page stopped waiting for an answer, but the server may still be working through them. Close this and check the list in a minute before trying again.'
        : e.message) + '</div>';
      btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = label;
      if (cancel) cancel.disabled = false;
      if (noAnswer) { loadOverview(); loadInvoiceList(); }
    }
  }

  function openSendSelected() {
    var rows = selectedRows();
    if (!rows.length) return;
    var total = rows.reduce(function (a, i) { return a + Math.round(Number(i.total) * 100); }, 0) / 100;
    var body = '<p>Each ticked invoice is finalised (its number and PDF are locked), copied to Xero when that is switched on, and emailed with its PDF to:</p>' +
      '<div class="inv-table-wrap" style="max-height:280px"><table class="inv-table"><thead><tr><th>Invoice #</th><th>Client</th><th>To</th><th class="num">Amount</th></tr></thead><tbody>' +
      rows.map(function (i) { return '<tr><td>' + esc(i.invoice_number) + '</td><td>' + esc(i.client_name || '—') + '</td><td>' + esc(i.payer_email) + '</td><td class="num">' + money(i.total) + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="inv-note">' + rows.length + ' invoice' + (rows.length === 1 ? '' : 's') + ', ' + money(total.toFixed(2)) + ' in total. Unticked invoices are left as they are. This cannot be unsent.</p><div id="inv-send-result"></div>';
    modal('Send ' + rows.length + ' invoice' + (rows.length === 1 ? '' : 's'), body,
      '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" id="inv-send-go" data-inv="send-go">Finalise &amp; send</button>', { wide: true });
    document.getElementById('inv-backdrop').__ids = rows.map(function (i) { return i.id; });
  }

  async function openBulkSend() {
    var r = await get('/bulk-send/candidates');
    var rows = r.invoices || [];
    var body = rows.length ? '<p>Finalised invoices not sent yet. Each ticked one is emailed once, with its PDF attached, to:</p>' +
      '<div class="inv-table-wrap" style="max-height:320px"><table class="inv-table"><thead><tr><th></th><th>Invoice #</th><th>Client</th><th>To</th><th class="num">Amount</th></tr></thead><tbody>' +
      rows.map(function (i) {
        var held = i.held === true;   // the server skips it too (audit E102)
        return '<tr><td><input type="checkbox" data-bulk="' + esc(i.id) + '"' + (i.payer_email && !held ? ' checked' : ' disabled') + ' aria-label="Send ' + esc(i.invoice_number) + '"></td><td>' + esc(i.invoice_number) + '</td><td>' + esc(i.client_name || '—') + '</td><td>' + (held ? '<span class="inv-dim">Needs attention first</span>' : i.payer_email ? esc(i.payer_email) : '<span class="inv-dim">No email address</span>') + (i.email_last_error ? '<div class="inv-dim">Last try: ' + esc(i.email_last_error) + '</div>' : '') + '</td><td class="num">' + money(i.total) + '</td></tr>';
      }).join('') + '</tbody></table></div><div id="inv-send-result"></div>'
      : '<p class="inv-note">Every finalised invoice has been sent.</p>';
    modal('Bulk send', body, '<button class="btn" data-inv="close-modal">' + (rows.length ? 'Cancel' : 'Close') + '</button>' + (rows.length ? '<button class="btn primary" data-inv="bulk-send-go">Send ticked</button>' : ''), { wide: true });
  }

  async function sendSelected(btn) {
    var bd = document.getElementById('inv-backdrop');
    var ids = (bd && bd.__ids) || [];
    var out = document.getElementById('inv-send-result');
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Sending ' + ids.length + '…';
    var cancel = bd.querySelector('[data-inv="close-modal"]');
    if (cancel) cancel.disabled = true;
    try {
      // Each invoice is finalised, copied to Xero and emailed, with a 2.2 s pause between
      // sends (up to 100 a batch): wait up to 10 minutes for the per-invoice results
      // instead of api()'s 25 s, which gave up while the server kept sending.
      var r = await post('/invoices/send-batch', { ids: ids }, 600000);
      var label = { sent: 'Sent', skipped: 'Skipped', failed: 'Not sent' };
      out.innerHTML = '<div class="' + (r.failed ? 'inv-error' : 'inv-ok') + '">' + r.sent + ' sent' + (r.skipped ? ', ' + r.skipped + ' skipped' : '') + (r.failed ? ', ' + r.failed + ' not sent' : '') + '.</div>' +
        '<table class="inv-table"><tbody>' + r.results.map(function (x) {
          return '<tr><td>' + esc(x.number || '') + '</td><td>' + esc(x.client || '') + '</td><td><span class="inv-pill ' + (x.outcome === 'sent' ? 'SENT' : x.outcome === 'failed' ? 'NEEDS_ATTENTION' : 'DRAFT') + '">' + label[x.outcome] + '</span></td><td>' + esc(x.outcome === 'sent' ? (x.to || '') : (x.message || '')) + '</td></tr>';
        }).join('') + '</tbody></table>';
      var foot = document.getElementById('inv-modal-foot');
      if (foot) foot.innerHTML = '<button class="btn primary" data-inv="close-modal">Done</button>';
      (r.results || []).forEach(function (x) { if (x.outcome === 'sent') delete state.selected[x.id]; });
      loadOverview();
      loadInvoiceList();
    } catch (e) {
      // No answer (timeout / gateway): the server may still be sending. Say so plainly and show the
      // list as it is now; a second press sends nothing twice (BATCH_RUNNING / already sent are refused).
      var noAnswer = e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504;
      out.innerHTML = '<div class="inv-error" role="alert">' + esc(noAnswer
        ? 'The page stopped waiting for an answer, but the server may still be sending. Close this and check each invoice\'s Status in a minute before sending again — nothing is ever emailed twice.'
        : e.message) + '</div>';
      btn.disabled = false; btn.textContent = btn.dataset.label || 'Finalise & send';   // Bulk send keeps "Send ticked" (audit E9)
      if (cancel) cancel.disabled = false;
      if (noAnswer) { loadOverview(); loadInvoiceList(); }
    }
  }

  // Status comes from Xero once an invoice is there (paid / part paid follow the
  // bank reconciliation in Xero), so there is no separate outstanding column.
  var COLS = [['number', 'Invoice #'], [null, 'To'], ['client', 'Client'], [null, 'Practitioner'], ['issue', 'Issue date'], ['due', 'Due date'], ['total', 'Amount', 'num'], [null, 'Status'], [null, 'Errors']];

  /* The Errors column (owner, 31 Dec 2026): only what went wrong — an email or a
     Xero copy that failed, never finished, or never happened. Whether it was
     sent is the Status column's job. Each: [label, what to do about it]. */
  function listErrors(i) {
    var out = [];
    if (['READY', 'SENT', 'PART_PAID', 'PAID'].indexOf(i.status) < 0) return out;   // a draft or voided invoice has nothing out to go wrong
    if (i.sent_status === 'FAILED') out.push(['Email failed', i.email_last_error || 'The email could not be sent']);
    else if (i.send_unfinished) out.push(['Email not confirmed', 'The send did not finish, so it may or may not have been emailed. Check with the payer before sending again.']);
    if (i.xero_state === 'FAILED') out.push([i.xero_held ? 'Check Xero' : 'Xero copy failed', i.xero_error || 'The copy to Xero failed']);
    else if (i.xero_unfinished) out.push(['Check Xero', 'The copy to Xero did not finish. Open the invoice to finish it.']);
    else if (i.xero_state === 'VOIDED') out.push(['Voided in Xero', 'Xero\'s copy is voided but this invoice is not']);
    else if (i.xero_state === 'PUSHED' && i.xero_error) out.push(['Check Xero', i.xero_error]);
    else if (!i.xero_state && i.status !== 'READY') {
      out.push(['Not in Xero', canCopyToXero(i) ? 'It was sent but never copied to Xero. Open it and press Copy to Xero.'
        : 'It was sent but never copied to Xero, and it has a payment recorded here, so add it in Xero by hand.']);
    }
    return out;
  }
  function errorCell(i) {
    var errs = listErrors(i);
    return errs.length ? errs.map(function (x) { return '<span class="inv-pill BLOCKING" title="' + esc(x[1]) + '">' + esc(x[0]) + '</span>'; }).join(' ')
      : '<span class="inv-dim">No errors</span>';
  }

  async function loadInvoiceList() {
    var el = document.getElementById('inv-list');
    if (!el) return;
    var key = JSON.stringify(state.filters);
    if (key !== state.listKey) { state.listKey = key; state.listPage = 0; }
    // A slower answer to an older filter must never replace a newer one: the rows,
    // the send bar and "Finalise & send selected" always match the filter on screen.
    var seq = ++listSeq;
    try {
      var r = await get('/invoices' + listQuery());
      if (seq !== listSeq) return;
      el = document.getElementById('inv-list');
      if (!el) return;
      if (!r.invoices.length && state.listPage > 0) { state.listPage = 0; return loadInvoiceList(); }   // the page emptied: back to the first
      if (!r.invoices.length) {
        state.listRows = [];
        var items = (state.overview && state.overview.counts && state.overview.counts.open_issues) || 0;
        el.innerHTML = /NEEDS_ATTENTION/.test(state.filters.status || '') && items
          ? '<div class="inv-panel inv-empty">No invoice is held up right now. The ' + items + ' open item' + (items === 1 ? ' is' : 's are') + ' not on an invoice yet (a session or block that could not be billed). <button class="btn btn-xs primary" data-inv="goto" data-sec="attention">Open Needs attention</button></div>'
          : anyFilter() ? '<div class="inv-panel inv-empty">No invoices match these filters. ' + CLEAR_LINK + '</div>'
          : '<div class="inv-panel inv-empty">No invoices here yet. Use <strong>Complete invoicing</strong> to turn completed calendar sessions into drafts.</div>';
        return;
      }
      var f = state.filters;
      state.listRows = r.invoices;
      el.innerHTML = '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th class="inv-sel"><input type="checkbox" id="inv-sel-all" aria-label="Tick every invoice on this page"></th>' + COLS.map(function (c) {
        var sorted = c[0] && f.sort === c[0];
        return '<th class="' + (c[2] || '') + (c[0] ? ' sortable' : '') + (sorted ? ' sorted' : '') + '"' + (c[0] ? ' data-inv="sort" data-sort="' + c[0] + '" tabindex="0" aria-sort="' + (sorted ? (f.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '"' : '') + '>' + esc(c[1]) + (sorted ? (f.dir === 'asc' ? ' ▲' : ' ▼') : '') + '</th>';
      }).join('') + '</tr></thead><tbody>' + r.invoices.map(function (i) {
        var can = selectable(i);
        return '<tr class="clickable' + (state.selected[i.id] && can ? ' inv-ticked' : '') + '" data-inv="open" data-id="' + esc(i.id) + '">' +
          '<td class="inv-sel">' + (can
            ? '<input type="checkbox" class="inv-sel-row" data-id="' + esc(i.id) + '"' + (state.selected[i.id] ? ' checked' : '') + ' aria-label="Tick ' + esc(i.invoice_number) + '"' + (sendable(i) ? '' : ' title="' + esc(whyNotSendable(i)) + ' — can still be ticked for Finalise, Void or Delete"') + '>'
            : '<span class="inv-dim" title="Voided" aria-label="Voided">–</span>') + '</td>' +
          '<td><button type="button" class="inv-link" data-inv="open" data-id="' + esc(i.id) + '">' + esc(i.invoice_number) + '</button>' + (i.is_stale || i.source_changed_after_finalise ? '<div class="inv-dim" title="A source calendar event changed">⚠ source changed</div>' : '') + '</td>' +
          '<td>' + (i.payer_name ? esc(i.payer_name) : '<span class="inv-pill NEEDS_ATTENTION">Recipient missing</span>') + '</td>' +
          '<td>' + esc(i.client_name || '—') + (i.ndis_number ? '<div class="inv-dim">NDIS ' + esc(i.ndis_number) + '</div>' : '') + '</td>' +
          '<td>' + esc(i.practitioner_names || '—') + '</td>' +
          '<td>' + dmy(i.issue_date) + '</td><td>' + dmy(i.due_date) + '</td>' +
          '<td class="num">' + money(i.total) + '</td>' +
          '<td>' + pill(i.display_status) + (i.open_issues ? ' <span class="inv-pill NEEDS_ATTENTION" title="Open this invoice to see what needs attention">⚠ ' + i.open_issues + ' to fix</span>' : '') + '</td>' +
          '<td>' + errorCell(i) + '</td></tr>';
      }).join('') + '</tbody></table></div><div class="inv-send-bar" id="inv-send-bar" hidden></div>' + listFooter(r);
      renderSendBar();
    } catch (e) { if (seq === listSeq) denied(el, e); }
  }

  /* "Showing 201–262 of 262 invoices" with Previous / Next when there is more than one page (audit E2). */
  function listFooter(r) {
    var from = state.listPage * LIST_PAGE + 1, to = state.listPage * LIST_PAGE + r.invoices.length;
    var more = r.total > LIST_PAGE;
    return '<div class="inv-dim inv-list-foot" style="margin-top:6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      (more ? 'Showing ' + from + '–' + to + ' of ' + r.total + ' invoices' : r.total + ' invoice' + (r.total === 1 ? '' : 's')) +
      (more ? ' <button type="button" class="btn btn-xs" data-inv="list-page" data-dir="-1"' + (state.listPage === 0 ? ' disabled' : '') + '>← Previous</button>' +
        '<button type="button" class="btn btn-xs" data-inv="list-page" data-dir="1"' + (to >= r.total ? ' disabled' : '') + '>Next →</button>' +
        (tickedRows().length ? '<span>Ticked invoices: this page only.</span>' : '') : '') + '</div>';
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.classList && t.classList.contains('inv-sel-row')) {
      if (t.checked) state.selected[t.dataset.id] = true; else delete state.selected[t.dataset.id];
      var tr = t.closest('tr'); if (tr) tr.classList.toggle('inv-ticked', t.checked);
      renderSendBar();
    } else if (t && t.id === 'inv-sel-all') {
      state.listRows.filter(selectable).forEach(function (i) { if (t.checked) state.selected[i.id] = true; else delete state.selected[i.id]; });
      document.querySelectorAll('#inv-list .inv-sel-row').forEach(function (c) { c.checked = t.checked; var tr = c.closest('tr'); if (tr) tr.classList.toggle('inv-ticked', t.checked); });
      renderSendBar();
    }
  });

  var searchTimer = null;
  document.addEventListener('input', function (e) {
    if (!e.target.id || e.target.id.indexOf('inv-f-') !== 0) return;
    var f = state.filters;
    if (e.target.id === 'inv-f-q') f.q = e.target.value.trim();
    if (e.target.id === 'inv-f-payer') f.payer = e.target.value.trim();
    if (e.target.id === 'inv-f-minTotal') f.minTotal = /^\d+(\.\d{1,2})?$/.test(e.target.value) ? e.target.value : '';
    if (e.target.id === 'inv-f-maxTotal') f.maxTotal = /^\d+(\.\d{1,2})?$/.test(e.target.value) ? e.target.value : '';
    syncClearLink();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadInvoiceList, 250);
  });
  document.addEventListener('change', function (e) {
    var id = e.target.id || '';
    var f = state.filters;
    if (id === 'inv-run-from' || id === 'inv-run-to') { runWords(); return; }
    if (id === 'inv-fin-prac') { state.finPrac = e.target.value; loadFinalised(0).catch(function (x) { denied(document.getElementById('inv-fin-list'), x); }); return; }
    if (id === 'inv-f-prac') f.practitionerId = e.target.value;
    else if (id === 'inv-f-mmm') f.mmm = e.target.value;
    else if (id === 'inv-f-payerType') f.payerType = e.target.value;
    else if (id === 'inv-f-sent') f.sent = e.target.value;
    else if (id === 'inv-f-xero') f.xero = e.target.value;
    else if (id === 'inv-f-trip') f.trip = e.target.checked;
    else return;
    redrawFilterBar();
    loadInvoiceList();
  });

  // ── Invoice detail ───────────────────────────────────────────────────────
  var COMPONENT_LABEL = { SESSION: 'Session', TRAVEL_LABOUR: 'Provider travel', TRAVEL_KM: 'Vehicle / non-labour', TRIP_COST: 'Trip cost', MANUAL: 'Added by hand', NF2F: 'Non-face-to-face', SPLOSE_ACTIVITY: 'Splose support activity' };
  // Line icons in the button's own colour (3 Dec 2026) — no emoji, so they match the theme.
  var MAIL_ICON = '<svg class="inv-ico" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.75"/><path d="m2.25 4.25 5.75 4.5 5.75-4.5"/></svg>';
  var SMS_ICON = '<svg class="inv-ico" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.25 4.25a2 2 0 0 1 2-2h7.5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7l-3.25 2.5v-2.5h0a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M5.5 6.75h.01M8 6.75h.01M10.5 6.75h.01" stroke-width="2"/></svg>';
  var UNDO_ICON = '<svg class="inv-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3.5 2.5 6.5l3 3"/><path d="M2.5 6.5h7a4 4 0 0 1 0 8H7"/></svg>';
  // ── Item code dropdown (owner, 3 Dec 2026) ─────────────────────────────
  // Every NDIS support item an OT claims, standard and Early Intervention,
  // grouped as the price guide groups them. The server's list is the only one.
  var itemCodeGroups = null;
  async function loadItemCodes() {
    if (itemCodeGroups) return itemCodeGroups;
    try { itemCodeGroups = (await get('/item-codes')).groups || []; } catch (_) { itemCodeGroups = []; }
    return itemCodeGroups;
  }
  function codeSelect(current, attrs) {
    var known = false;
    var groups = (itemCodeGroups || []).map(function (g) {
      return '<optgroup label="' + esc(g.label) + '">' + g.items.map(function (it) {
        if (it.code === current) known = true;
        var short = it.name.replace(/^.*Occupational Therapist - /, '');
        return '<option value="' + esc(it.code) + '"' + (it.code === current ? ' selected' : '') + '>' + esc(it.code + ' · ' + short) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    var lead = current && !known ? '<option value="' + esc(current) + '" selected>' + esc(current) + ' (not on the list)</option>'
      : (!current ? '<option value="" selected>Choose item code</option>' : '');
    return '<select class="inv-code-sel" aria-label="Item code" ' + attrs + '>' + lead + groups + '</select>';
  }
  document.addEventListener('change', function (e) {
    var sel = e.target;
    if (!sel || !sel.matches || !sel.matches('#inv-root select.inv-code-sel[data-line]')) return;
    var inv = state.detail && state.detail.invoice;
    var l = lineById(sel.dataset.line);
    if (!inv || !l || !sel.value || sel.value === l.item_code) return;
    saveState('Saving…');
    patch('/invoices/' + inv.id + '/lines/' + l.id, { itemCode: sel.value, reason: EDIT_REASON })
      .then(function () { saveState('Saved'); softRefresh(); })
      .catch(function (err) { saveState(err.message, true); sel.value = l.item_code || ''; });
  });
  /** The small grey label under a line's item code: what kind of charge it is. */
  function lineLabel(l) {
    var c = l.calculation || {};
    if (c.method === 'case_note') return 'Case noting';
    if (c.method === 'travel_block') return 'Provider travel';
    if (l.component === 'NF2F' && c.activity) return c.activity;
    return COMPONENT_LABEL[l.component] || l.component;
  }
  /** One editable header field on the invoice paper (edit mode). */
  function hdrEd(field, value, placeholder) {
    return '<span class="inv-ce" contenteditable="true" data-hdr="' + field + '" data-ph="' + esc(placeholder || '') + '">' + esc(value || '') + '</span>';
  }

  // ── Edit in place ────────────────────────────────────────────────────────
  // Every edit saves when the field loses focus. Reasons are recorded for the
  // audit trail automatically ("Edited on the invoice"). A recipient typed here
  // is also saved on the client's billing profile, so the next invoice has it.
  var EDIT_REASON = 'Edited on the invoice';
  function saveState(text, bad) {
    var s = document.getElementById('inv-save-state');
    if (s) { s.textContent = text; s.className = bad ? 'inv-save-bad' : 'inv-dim'; }
  }
  function parseNum(t) { var n = Number(String(t || '').replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : NaN; }
  /* Quantities show at 2 dp (owner, 4 Dec 2026). Time is billed exactly —
     10 min at $193.99/h is $32.33 — so a time line also shows its minutes,
     which is what its amount is priced from (0.17 h × $193.99 would be $32.98). */
  function qtyText(v) {
    var n = Number(v); return Number.isFinite(n) ? n.toFixed(2) : String(v);
  }
  function minutesNote(l) {
    var m = Number(l && l.duration_minutes);
    if (!(m > 0) || l.component === 'TRAVEL_KM' || l.component === 'TRIP_COST') return '';
    var r = Math.round(m * 100) / 100;
    return '<div class="inv-dim inv-qty-min">' + r + ' min</div>';
  }
  window.InvoicingQtyText = qtyText;
  async function saveInline(el) {
    var inv = state.detail && state.detail.invoice;
    if (!inv || !state.editMode) return;
    var text = el.tagName === 'INPUT' ? el.value : (el.dataset.hdr === "notes" ? el.innerText : el.textContent).replace(/\u00a0/g, ' ').trim();
    try {
      if (el.dataset.line) {
        var l = lineById(el.dataset.line); if (!l) return;
        var f = el.dataset.field, body = {};
        if (f === 'description') { if (!text || text === l.description) return; body.description = text; }
        else {
          var n = parseNum(text);
          var cur = Number(f === 'quantity' ? l.quantity : l.unit_price);
          if (!Number.isFinite(n) || n < 0 || (f === 'quantity' && n <= 0)) { saveState('Enter a number above zero', true); el.textContent = f === 'quantity' ? qtyText(l.quantity) : Number(l.unit_price).toFixed(2); return; }
          // Unchanged as shown (2 dp) is no edit — tabbing through a field never re-prices a line.
          if (Math.round(n * 100) === Math.round(cur * 100)) return;
          body[f] = String(n); body.reason = EDIT_REASON;
        }
        saveState('Saving…');
        await patch('/invoices/' + inv.id + '/lines/' + l.id, body);
      } else if (el.dataset.hdr) {
        var k = el.dataset.hdr, col = { payerName: 'payer_name', payerEmail: 'payer_email', payerReference: 'payer_reference', notes: 'notes', issueDate: 'issue_date', dueDate: 'due_date' }[k];
        if ((text || '') === (inv[col] || '')) return;
        var b = {}; b[k] = text;
        // A cleared date is refused in words and the saved date comes back (audit A9).
        if ((k === 'issueDate' || k === 'dueDate') && !text) { saveState('Enter ' + (k === 'dueDate' ? 'a due' : 'an issue') + ' date — an invoice always has one', true); restoreField(el); return; }
        saveState('Saving…');
        if (k.indexOf('payer') === 0) {
          b.reason = EDIT_REASON; if (!inv.payer_type) b.payerType = 'PLAN_MANAGER';
          // Remembered on the client in the same request (audit A3): the server saves the
          // client and this invoice together as one step, so one Undo puts both back.
          if (inv.client_id) b.remember = true;
        }
        await patch('/invoices/' + inv.id, b);
      } else return;
      saveState('Saved');
      softRefresh();
    } catch (e) {
      // Refused: say why in red, and show what is saved — never the refused text (audit A4/A8).
      saveState(e.message, true);
      restoreField(el);
    }
  }
  /* Put a field back to the value the server holds. */
  function restoreField(el) {
    var inv = state.detail && state.detail.invoice;
    if (!inv || !el) return;
    if (el.dataset.line) {
      var l = lineById(el.dataset.line); if (!l) return;
      var f = el.dataset.field;
      el.textContent = f === 'description' ? (l.description || '') : f === 'quantity' ? qtyText(l.quantity) : Number(l.unit_price).toFixed(2);
    } else if (el.dataset.hdr) {
      var col = { payerName: 'payer_name', payerEmail: 'payer_email', payerReference: 'payer_reference', notes: 'notes', issueDate: 'issue_date', dueDate: 'due_date' }[el.dataset.hdr];
      var v = inv[col] == null ? '' : String(inv[col]);
      if (el.tagName === 'INPUT') el.value = v; else el.textContent = v;
    }
  }
  // Re-draw the invoice (totals, amounts) only once the person has stopped
  // typing in it, so moving from one field to the next never loses the cursor.
  var refreshTimer = null;
  function softRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      var a = document.activeElement;
      if (a && a.closest && a.closest('#inv-root .inv-ce, #inv-root .inv-ce-date, #inv-root .inv-new-line')) { softRefresh(); return; }
      refreshDetail();
    }, 700);
  }
  async function saveNewLine(row) {
    var inv = state.detail && state.detail.invoice;
    var val = function (n) { var c = row.querySelector('[data-new="' + n + '"]'); return !c ? '' : (c.tagName === 'SELECT' ? c.value : c.textContent.replace(/ /g, ' ').trim()); };
    var desc = val('description'), priceText = val('unitPrice'), price = parseNum(priceText), qty = parseNum(val('quantity') || '1');
    if (!desc || !priceText) return; // not finished yet
    // Typed but not a number: say so, and mark the row unsaved (audit A6) — never a row that only looks saved.
    if (!Number.isFinite(price)) { row.classList.add('inv-unsaved'); row.title = 'Not saved'; saveState('Enter the price as a number — this line is not saved', true); return; }
    if (!Number.isFinite(qty)) { row.classList.add('inv-unsaved'); row.title = 'Not saved'; saveState('Enter the quantity as a number — this line is not saved', true); return; }
    if (!(qty > 0) || price < 0) { saveState('Quantity must be above zero and price not negative', true); return; }
    row.dataset.saving = '1';
    try {
      saveState('Saving…');
      await post('/invoices/' + inv.id + '/lines', { description: desc, itemCode: val('itemCode') || null, unitPrice: String(price), quantity: String(qty), reason: EDIT_REASON });
      row.classList.remove('inv-unsaved'); row.title = '';
      saveState('Saved'); softRefresh();
    } catch (e) { row.dataset.saving = ''; row.classList.add('inv-unsaved'); row.title = 'Not saved'; saveState(e.message + ' — this line is not saved', true); }
  }
  function addInlineRow() {
    var tb = document.getElementById('inv-line-body');
    if (!tb) return;
    var empty = tb.querySelector('.inv-empty'); if (empty) empty.parentElement.remove();
    var tr = document.createElement('tr');
    tr.className = 'inv-new-line';
    tr.innerHTML = '<td>' + codeSelect('', 'data-new="itemCode"') + '</td>' +
      '<td><span class="inv-ce" contenteditable="true" data-new="description" data-ph="Description"></span></td>' +
      '<td class="num">$<span class="inv-ce num" contenteditable="true" inputmode="decimal" data-new="unitPrice" data-ph="0.00"></span></td>' +
      '<td class="num"><span class="inv-ce num" contenteditable="true" inputmode="decimal" data-new="quantity" data-ph="1">1</span></td><td class="num"></td><td class="num"></td>' +
      '<td class="acts"><button class="mini inv-line-x" type="button" data-inv="drop-new-line" aria-label="Discard this new line">✕</button></td>';
    tb.appendChild(tr);
    tr.querySelector('[data-new="description"]').focus();
  }
  document.addEventListener('focusout', function (e) {
    var el = e.target;
    if (!el || !el.closest || !el.closest('#inv-root')) return;
    var row = el.closest('.inv-new-line');
    if (row) { if (!row.contains(e.relatedTarget) && !row.dataset.saving) saveNewLine(row); return; }
    if (el.matches('.inv-ce[data-line], .inv-ce[data-hdr], input.inv-ce-date')) saveInline(el);
  });
  document.addEventListener('keydown', function (e) {
    var el = e.target;
    if (e.key !== 'Enter' || !el || !el.classList || !el.classList.contains('inv-ce')) return;
    if (el.dataset.hdr === 'notes' && e.shiftKey) return; // notes may have line breaks
    e.preventDefault(); el.blur();
  });

  function calcHtml(l) {
    var c = l.calculation || {};
    var rows = [];
    function kv(k, v) { if (v !== undefined && v !== null && v !== '') rows.push('<div>' + esc(k) + '</div><div>' + v + '</div>'); }
    if (l.component === 'SESSION') {
      kv('Service date', dmy(c.serviceDate)); kv('Duration', esc(c.durationMinutes) + ' min → ' + esc(c.quantityHours) + ' h');
      kv('MMM', c.mmm ? 'MM' + esc(c.mmm) + (c.mmmSource && c.mmmSource.source ? ' (' + esc(String(c.mmmSource.source).replace(/_/g, ' ')) + (c.mmmSource.datasetVersion ? ', ' + esc(c.mmmSource.datasetVersion) : '') + ')' : '') : '—');
      kv('Rate card', c.rateCard ? esc(c.rateCard.name) + ' v' + esc(c.rateCard.version) + ' from ' + dmy(c.rateCard.effectiveFrom) : '—');
      kv('Zone rule', esc(c.zone)); kv('Session hourly rate', aud(c.sessionHourlyRate)); kv('Amount', aud(c.amount));
    } else if (l.component === 'TRAVEL_LABOUR' || l.component === 'TRAVEL_KM') {
      kv('Date', dmy(c.serviceDate)); kv('Practitioner', esc(c.practitioner || '—')); kv('MMM', c.mmm ? 'MM' + esc(c.mmm) : '—');
      kv('Day travel total', esc(c.dayTotalMinutes) + ' min · ' + esc(c.dayTotalKm) + ' km');
      kv('Billable sessions on route', esc(c.billableSessions));
      if (l.component === 'TRAVEL_LABOUR') {
        if (c.method === 'ndis_rule_book_2026_11') {
          var rep = c.dayReport || {};
          kv('Clients that day', esc(c.clientsInDay));
          kv('Cap per client', c.capMinutes == null ? 'No cap (MM6–7)' : esc(c.capMinutes) + ' min');
          kv('This client', esc(c.cappedMinutes) + ' min' + (Number(c.returnMinutes) ? ' + ' + esc(c.returnMinutes) + ' min return' : ''));
          kv('Day billed / not billed', esc(rep.billedMinutes) + ' / ' + esc(rep.unbilledMinutes) + ' min' + (rep.ceiling != null ? ' (ceiling ' + esc(rep.ceiling) + ')' : ''));
          kv('Rule', esc(String(c.rule || '').replace(/_/g, ' ')));
        } else {
          kv('Initial allocation', esc(c.allocatedMinutesBeforeCap) + ' min');
          kv('Client cap', c.capMinutes == null ? 'No cap (MM6–7)' : esc(c.capMinutes) + ' min' + (c.directions === 2 ? ' (' + esc(c.capMinutesEachWay) + ' each way, return paid)' : ''));
          kv('Cap applied', c.capApplied ? 'Yes — minutes above the cap are not redistributed' : 'No');
        }
        kv('Final claimable time', esc(c.claimableMinutes) + ' min (' + esc(c.quantityHours) + ' h)');
        kv('Rate', aud(c.travelHourlyRate) + '/hr');
      } else {
        kv('Allocated distance', esc(c.allocatedKm) + ' km'); kv('Rate', aud(c.vehicleRatePerKm) + '/km');
      }
      kv('Amount', aud(c.amount));
      kv('Rate card', c.rateCard ? esc(c.rateCard.name) + ' v' + esc(c.rateCard.version) : '—');
    } else if (l.component === 'SPLOSE_ACTIVITY') {
      kv('Service date', dmy(c.serviceDate)); kv('Logged in Splose', esc(c.serviceTitle || 'Support activity') + ' (activity ' + esc(c.sploseActivityId) + ')');
      kv('Duration', esc(c.durationMinutes) + ' min → ' + esc(c.quantityHours) + ' h');
      kv('MMM', c.mmm ? 'MM' + esc(c.mmm) + (c.mmmSource && c.mmmSource.source ? ' (' + esc(c.mmmSource.source) + ')' : '') : '—');
      kv('Rate card', c.rateCard ? esc(c.rateCard.name) + ' v' + esc(c.rateCard.version) : '—');
      kv('Hourly rate', aud(c.hourlyRate)); if (c.splosePricing != null) kv('Splose price', aud(c.splosePricing));
      kv('Amount', aud(c.amount));
    } else if (l.component === 'TRIP_COST') {
      kv('Trip', esc(c.tripName)); kv('Method', esc(String(c.method || '').replace(/_/g, ' ').toLowerCase()));
      kv('Eligible shared pool', aud(c.eligiblePool)); kv('Total trip costs', aud(c.totalCosts)); kv('Non-billable costs', aud(c.nonBillableCosts));
      kv('Participating clients', esc(c.clientCount)); if (c.method !== 'EQUAL_PER_CLIENT') kv('Weight', esc(c.weight) + ' of ' + esc(c.totalWeight));
      kv('This client', aud(c.amount)); if (c.reconciliation) kv('Pool reconciliation', 'allocated ' + aud(c.reconciliation.allocated) + ', unallocated ' + aud(c.reconciliation.unallocated));
    } else {
      kv('Method', esc(c.method || 'manual')); kv('Reason', esc(c.reason || ''));
    }
    var legs = '';
    if (Array.isArray(c.legs) && c.legs.length) {
      legs = '<div class="legs"><b>Route legs</b>' + c.legs.map(function (g) {
        return '<div class="' + (g.included ? '' : 'out') + '">' + (g.included ? '✓ ' : '✗ ') + esc(String(g.kind).toLowerCase()) + ' · ' + esc(g.minutes == null ? '?' : g.minutes) + ' min · ' + esc(g.km == null ? '?' : g.km) + ' km — ' + esc(String(g.reason || '').replace(/_/g, ' ')) + '</div>';
      }).join('') + '</div>';
    }
    // Which rule chose the item code (early intervention by age, owner 7 Dec 2026).
    var eb = c.earlyInterventionBasis;
    if (eb) {
      var code = c.earlyIntervention ? 'Early intervention (Early Childhood code)' : 'Standard code';
      var why = eb.source === 'override' ? 'set on this calendar event (overrides the age rule)'
        : eb.source === 'age' ? 'aged ' + esc(eb.age) + ' on the session date'
        : 'date of birth not recorded — provisional (as booked); held until it is entered';
      rows.push('<div>Item code</div><div>' + code + ' — ' + why + '</div>');
    }
    var ovr = '';
    if (Array.isArray(c.overrides) && c.overrides.length) {
      ovr = '<div class="legs"><b>Owner overrides</b>' + c.overrides.map(function (o) {
        return '<div>' + dt(o.at) + ': qty ' + esc(o.from.quantity) + '→' + esc(o.to.quantity) + ', unit ' + esc(o.from.unit_price) + '→' + esc(o.to.unit_price) + (o.reason ? ' — “' + esc(o.reason) + '”' : '') + '</div>';
      }).join('') + '</div>';
    }
    return '<div class="calc"><div class="kv">' + rows.join('') + '</div>' + legs + ovr + '</div>';
  }

  /* Which rule chose the line's item code (early intervention by age, owner 7 Dec
     2026), shown under every line that carries it — session, non-face-to-face,
     report and travel lines alike (G3-3: calcHtml alone is not reached by them). */
  function eiBasisNote(l) {
    var c = l.calculation || {};
    var eb = c.earlyInterventionBasis;
    if (!eb) return '';
    var code = c.earlyIntervention ? 'Early intervention code' : 'Standard code';
    var why = eb.source === 'override' ? 'set on the calendar event (overrides the age rule)'
      : eb.source === 'age' ? 'aged ' + esc(eb.age) + ' on the session date'
      : 'date of birth not recorded — provisional, held until it is entered';
    return '<div class="inv-dim inv-ei-basis" style="color:#7a868a">' + code + ' — ' + why + '</div>';
  }

  /* Travel breakdown (owner, 4 Dec 2026): how a provider-travel line's minutes
     were worked out from the whole day, step by step, in plain words — so an
     odd travel allocation can be traced. Read from the line's own calculation;
     nothing is recomputed here. Only travel lines have one. */
  function isTravelLine(l) {
    var c = l.calculation || {};
    return l.component === 'TRAVEL_LABOUR' || c.method === 'travel_block';
  }
  function mins(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return (Math.round(n * 100) / 100).toString() + ' min';
  }
  var LEG_KIND = { OUTBOUND: 'Start of day → first client', BETWEEN: 'Between clients', RETURN: 'Last client → home' };
  /* A travel line's stored event is the session that carries the claim, not when
     the driving happened (5 Dec 2026). The server resolves each leg to its events
     and times (line.travel_source); these read it. */
  function hm(iso) { if (!iso) return '—'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }); }
  function legRoute(g) {
    if (g.kind === 'OUTBOUND') return 'Drive to ' + (g.toTitle || 'the client');
    if (g.kind === 'RETURN') return 'Drive back from ' + (g.fromTitle || 'the client');
    return 'Drive ' + (g.fromTitle || '—') + ' → ' + (g.toTitle || '—');
  }
  function legWhen(g) {
    var a = g.departAt || g.arriveAt;
    return a ? dt(a) + (g.departAt && g.arriveAt ? ' → ' + hm(g.arriveAt) : '') : 'time unknown';
  }
  function legById(l, id) {
    var legs = (l.travel_source && l.travel_source.legs) || [];
    for (var i = 0; i < legs.length; i++) if (legs[i].legId === id) return legs[i];
    return null;
  }
  // The "Source:" rows of an engine travel line: one per drive to or from this client.
  function travelSourceHtml(l) {
    var ts = l.travel_source;
    var date = String(l.service_date || '').slice(0, 10);
    var rows = (ts.own || []).map(function (g) {
      var text = 'Source: travel · ' + esc(legWhen(g)) + (g.minutes != null ? ' · ' + esc(mins(g.minutes)) : '') + ' · ' + esc(legRoute(g));
      var evId = g.kind === 'RETURN' ? g.fromEventId : (g.toEventId || g.fromEventId);
      var gone = g.kind === 'RETURN' ? g.fromDeleted : g.toDeleted;
      return '<div class="src inv-src-travel">' + (!evId || gone ? text + (gone ? ' (deleted)' : '')
        : '<button type="button" class="inv-link" data-inv="open-event" data-event="' + esc(evId) + '" data-date="' + esc(date) + '" title="Open this drive’s client event in the calendar">' + text + '</button>') + '</div>';
    });
    if (!rows.length) rows.push('<div class="src inv-src-travel">Source: travel · this client’s share of the day’s driving' + (date ? ' on ' + esc(dmy(date)) : '') + ' — see Travel breakdown</div>');
    if (l.event_title) rows.push('<div class="inv-dim inv-src-carried" style="color:#7a868a">Claimed with ' + esc(l.event_title) + (l.event_start ? ' (' + esc(hm(l.event_start)) + ')' : '') + '</div>');
    return rows.join('');
  }
  function travelBreakdownHtml(l, inv) {
    var c = l.calculation || {};
    var rep = c.dayReport || {};
    var rate = c.travelHourlyRate != null ? c.travelHourlyRate : l.unit_price;
    var hours = c.quantityHours != null ? c.quantityHours : l.quantity;
    var steps = [];
    function step(title, body) { steps.push('<li><b>' + esc(title) + '</b>' + body + '</li>'); }

    if (c.method === 'travel_block') {
      step('A travel block on the calendar', '<p>This line is a Travel block booked for this client' + (c.serviceDate ? ' on ' + dmy(c.serviceDate) : '') + ', not part of the day’s shared driving.</p>');
      step('This line', '<p>' + esc(qtyText(hours)) + ' h × ' + aud(rate) + '/h = <b>' + aud(l.amount) + '</b></p>');
      return '<div class="inv-tb"><ol>' + steps.join('') + '</ol></div>';
    }
    if (c.method !== 'ndis_rule_book_2026_11') return calcHtml(l);   // older lines keep the old table

    // 1. The day's driving.
    var legs = Array.isArray(c.legs) ? c.legs : [];
    var legRows = legs.map(function (g) {
      var label = LEG_KIND[g.kind] || String(g.kind || '').toLowerCase();
      var why = String(g.reason || '').replace(/_/g, ' ');
      var detour = (g.detourMinutes != null && g.directMinutes != null)
        ? '<div class="inv-dim">Went via elsewhere (' + mins(g.detourMinutes) + '); billed the shorter direct drive (' + mins(g.directMinutes) + ').</div>' : '';
      var r = legById(l, g.id);
      var when = r ? '<div class="inv-dim">' + esc(legWhen(r)) + ' · ' + esc(legRoute(r)) + (r.mine ? ' · this client' : '') + '</div>' : '';
      return '<tr class="' + (g.included ? '' : 'out') + '"><td>' + esc(label) + when + (g.included ? '' : '<div class="inv-dim">Not counted — ' + esc(why) + '</div>') + detour + '</td>' +
        '<td class="num">' + (g.km != null ? esc(g.km) + ' km' : '') + '</td><td class="num">' + (g.included ? '' : '<s>') + mins(g.minutes) + (g.included ? '' : '</s>') + '</td></tr>';
    }).join('');
    step('The day’s driving' + (c.practitioner ? ' — ' + c.practitioner : '') + (c.serviceDate ? ', ' + dmy(c.serviceDate) : ''),
      (legRows ? '<table class="inv-tb-t"><tbody>' + legRows + '</tbody></table>' : '') +
      '<p>Travel counted for the day: <b>' + mins(rep.totalMinutes != null ? rep.totalMinutes : c.dayTotalMinutes) + '</b>' +
      ' <span class="inv-dim">(client-to-client driving only, including the trip home)</span></p>');

    // 2. The rule that shares it.
    var N = Number(rep.clients != null ? rep.clients : c.clientsInDay) || 0;
    var T = Number(rep.totalMinutes != null ? rep.totalMinutes : c.dayTotalMinutes) || 0;
    var cap = rep.cap != null ? rep.cap : c.capMinutes;
    var rule = String(rep.rule || c.rule || '');
    var how;
    if (rule.indexOf('rule_11') === 0) {
      how = 'Remote (MMM6–7): there is no cap, so the day’s travel is shared equally between the ' + N + ' clients.';
    } else if (rule.indexOf('rule_10') === 0) {
      how = 'A day mixing metro and rural clients: each metro client is charged the shorter of the drive in and their normal commute (then the cap); the rural clients share the rest. The notes below show each comparison.';
    } else if (rule.indexOf('rule_6') === 0) {
      how = mins(T) + ' is within ' + N + ' client' + (N === 1 ? '' : 's') + ' × the ' + mins(cap) + ' cap (' + mins(N * cap) + '), so each client is charged an equal share: ' +
        mins(T) + ' ÷ ' + N + ' = ' + mins(N ? T / N : 0) + '. No return is charged.';
    } else if (rule.indexOf('rule_7') === 0) {
      var R = Number(rep.returnMinutes != null ? rep.returnMinutes : 0);
      var who = rule.indexOf('rule_8c') >= 0 ? 'charged to the last client of the day (the clients are at different addresses)'
        : rule.indexOf('rule_8b') >= 0 ? 'shared equally (the clients are at the same address)'
        : 'shared equally between the clients';
      how = mins(T) + ' is more than ' + N + ' client' + (N === 1 ? '' : 's') + ' × the ' + mins(cap) + ' cap (' + mins(N * cap) + '), so each client is charged the cap, ' + mins(cap) +
        ', plus a return of ' + mins(R) + ' — the smaller of what is left (' + mins(Math.max(0, T - N * cap)) + ') and one cap — ' + who + '.';
    } else {
      how = 'Rule applied: ' + rule.replace(/_/g, ' ') + '.';
    }
    var tail = '';
    if (rep.ceiling != null) tail += '<p class="inv-dim">The most the day can bill is ' + mins(rep.ceiling) + ' (each client’s cap plus one return).</p>';
    if (Number(rep.unbilledMinutes) > 0) tail += '<p><b>' + mins(rep.unbilledMinutes) + ' of the day’s travel is not billed to anyone</b> — it is above what the rule book allows.</p>';
    step('How the NDIS rule shares it' + (c.zone ? ' (' + c.zone + ', ' + (cap == null ? 'no cap' : mins(cap) + ' cap per client') + ')' : ''), '<p>' + esc(how) + '</p>' + tail);

    // 3. Who got what.
    var shares = Array.isArray(rep.clientSplit) ? rep.clientSplit : [];
    if (shares.length) {
      var me = inv && inv.client_id != null ? String(inv.client_id) : null;
      var rows = shares.map(function (x) {
        var mine = me && String(x.clientId) === me;
        var moved = x.ruleBookMinutes != null && Number(x.ruleBookMinutes) !== Number(x.minutes);
        return '<tr class="' + (mine ? 'me' : '') + '"><td>' + esc(x.clientName || x.clientId) + (mine ? ' <span class="inv-dim">— this invoice</span>' : '') + '</td>' +
          '<td class="num">' + mins(x.minutes) + (moved ? '<div class="inv-dim">rule book: ' + mins(x.ruleBookMinutes) + '</div>' : '') + '</td></tr>';
      }).join('');
      step('Each client’s share', '<table class="inv-tb-t"><tbody>' + rows +
        '<tr class="tot"><td>Billed for the day</td><td class="num">' + mins(rep.billedMinutes) + '</td></tr></tbody></table>' +
        (c.manualSplit ? '<p class="inv-dim">This day’s split was adjusted by hand (Adjust travel); the rule book’s figure is shown under any changed share.</p>' : ''));
    }

    // 4. This line.
    var claim = c.claimableMinutes != null ? c.claimableMinutes : null;
    step('This line', '<p>' + (Number(c.returnMinutes) ? mins(c.cappedMinutes) + ' + ' + mins(c.returnMinutes) + ' return = ' : '') + '<b>' + mins(claim) + '</b>' +
      ' = ' + esc(qtyText(hours)) + ' h × ' + aud(rate) + '/h (travel rate) = <b>' + aud(l.amount) + '</b></p>');

    var notes = (Array.isArray(c.reviewNotes) && c.reviewNotes.length ? c.reviewNotes : (rep.reviewNotes || []));
    var flags = Array.isArray(rep.flags) ? rep.flags : [];
    var extra = '';
    if (notes.length || flags.indexOf('MIXED_ZONES') >= 0) {
      extra = '<div class="inv-tb-notes"><b>Notes for checking</b> <span class="inv-dim">(never shown on the invoice)</span><ul>' +
        notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') +
        (flags.indexOf('MIXED_ZONES') >= 0 ? '<li>Clients in different MMM zones on this day.</li>' : '') + '</ul></div>';
    }
    return '<div class="inv-tb"><ol>' + steps.join('') + '</ol>' + extra + '</div>';
  }

  /* "2 lines edited, 1 line removed": the manual changes Resync to calendar replaces, or ''. */
  function handChangesText(h) {
    if (!h) return '';
    return [['edited', h.edited], ['removed', h.removed], ['added', h.added]].filter(function (x) { return x[1] > 0; })
      .map(function (x) { return x[1] + (x[1] === 1 ? ' line ' : ' lines ') + x[0]; }).join(', ');
  }

  var renderSeq = 0;
  async function renderInvoiceDetail(el, id, opts) {
    var tok = ++renderSeq;   // a newer render (or an action's refresh) supersedes this one
    // A draft seen before (or prefetched on hover) draws at once from memory;
    // the fresh copy then replaces it without blanking the page.
    var cached = !(opts && (opts.fresh || opts.data)) && detailCache[id];
    var d;
    if (opts && opts.data) d = opts.data;
    else if (cached) d = cached;
    else {
      if (!(opts && opts.quiet)) el.innerHTML = skel(10);
      d = await fetchDetail(id, { fresh: !!(opts && opts.fresh) });
      if (tok !== renderSeq) return;
    }
    var inv = d.invoice, biz = d.business || {};
    var editable = inv.status === 'DRAFT' || inv.status === 'NEEDS_ATTENTION';
    var finalised = ['READY', 'SENT', 'PART_PAID', 'PAID'].indexOf(inv.status) >= 0;
    // Simple buttons: back, edit in place, finalise, delete / void, preview and download.
    // No "regenerate": drafts are refreshed by the background runs.
    if (state.editId !== inv.id) state.editMode = false;
    var editing = editable && state.editMode;
    if (editing && !itemCodeGroups) { await loadItemCodes(); if (tok !== renderSeq) return; }
    var actions = [];
    actions.push('<button class="btn" data-inv="back">← All invoices</button>');
    if (editable) {
      actions.push('<button class="btn' + (editing ? ' primary' : '') + '" data-inv="toggle-edit" data-id="' + esc(inv.id) + '" aria-pressed="' + editing + '">' + (editing ? 'Done editing' : 'Edit') + '</button>');
      // Undo (3 Dec 2026): reverses the latest hand edit, one step per press (audited).
      if (d.undo) actions.push('<button class="btn inv-undo" data-inv="undo" data-id="' + esc(inv.id) + '" title="' + esc(d.undo.label) + '" aria-label="' + esc(d.undo.label) + '">' + UNDO_ICON + 'Undo</button>');
      // The server never finalises a Needs attention invoice: say so on the button
      // instead of offering a click that is always refused (6 Dec 2026).
      // A draft held by a blocking item (its own, its client's or its sessions') and a
      // stale draft are refused by the server too: never offer a click that always fails (audit A2/A10/B3).
      if (!editing && (inv.status === 'NEEDS_ATTENTION' || Number(inv.blocking_issues) > 0)) actions.push('<button class="btn primary" data-inv="finalise" disabled aria-disabled="true" title="Fix the items below first, then finalise">Finalise</button><span class="inv-sent-note">Fix the items below first</span>');
      else if (!editing && inv.is_stale) actions.push('<button class="btn primary" data-inv="finalise" disabled aria-disabled="true" title="Press Update from calendar first, then finalise">Finalise</button><span class="inv-sent-note">Update from calendar first</span>');
      else if (!editing) actions.push('<button class="btn primary" data-inv="finalise" data-id="' + esc(inv.id) + '">Finalise</button>');
    }
    actions.push('<a class="btn" href="' + API + '/invoices/' + encodeURIComponent(inv.id) + '/pdf?disposition=inline" target="_blank" rel="noopener">Preview PDF</a>');
    actions.push('<a class="btn" href="' + API + '/invoices/' + encodeURIComponent(inv.id) + '/pdf" download>Download PDF</a>');
    if (finalised) {
      // Lifecycle (migration 098): Revert while nothing has left Opal; Email / SMS exactly once; manual paid / cancel.
      var wasSent = inv.sent_status === 'SENT' || inv.sms_status === 'SENT';
      // xero_held: pushed, in flight, or a failed copy that may have reached Xero (audit D1) — never reverted.
      var inXero = !!inv.xero_held || inv.xero_state === 'PUSHED' || inv.xero_state === 'PENDING';
      // Revert is offered on every finalised invoice, before AND after it is sent (9 Dec 2026). When it
      // would break the accounting (paid, in Xero, being sent) the button says why instead of reverting.
      var noRevert = revertBlockedWhy(inv, inXero);
      actions.push('<button class="btn' + (noRevert ? ' inv-blocked' : '') + '" data-inv="revert" data-id="' + esc(inv.id) + '"' + (noRevert ? ' data-why="' + esc(noRevert) + '" aria-disabled="true"' : '') +
        ' title="' + esc(noRevert || (wasSent ? 'Back to draft to correct it, then finalise and send it again (same invoice number)' : 'Back to draft so it can be edited')) + '">Revert</button>');
      var sentNote = wasSent ? 'Already sent ' + (inv.sent_via === 'sms' ? 'by SMS' : inv.sent_via === 'manual' ? '(marked sent)' : 'by email') + ' · ' + dt(inv.sms_status === 'SENT' && inv.sent_via === 'sms' ? inv.sms_sent_at : inv.sent_at) + (inv.sent_to ? ' · ' + inv.sent_to : '') : '';
      // A finalised, unsent invoice held by a blocking item is not sent until it is fixed (audit E102).
      var heldFinal = !wasSent && inv.status === 'READY' && inv.display_status === 'NEEDS_ATTENTION';
      var dis = wasSent ? ' disabled aria-disabled="true" title="' + esc(sentNote) + '"'
        : heldFinal ? ' disabled aria-disabled="true" title="Fix the items below first, then send"' : '';
      // Email again (9 Dec 2026): a sent, unpaid invoice goes again — same number and PDF — e.g. to a corrected
      // address. Nothing about the invoice or its Xero copy changes; the new address is recorded as where it went.
      var canResend = wasSent && (inv.status === 'SENT' || inv.status === 'PART_PAID') && inv.sent_status !== 'SENDING';
      if (canResend) actions.push('<button class="btn inv-outline" data-inv="email-open" data-resend="1" data-id="' + esc(inv.id) + '" title="Send this invoice again, e.g. to a corrected email address">' + MAIL_ICON + 'Email again</button>');
      else actions.push('<button class="btn inv-outline" data-inv="email-open" data-id="' + esc(inv.id) + '"' + dis + '>' + MAIL_ICON + '' + (wasSent ? 'Already sent' : 'Email invoice') + '</button>');
      actions.push('<button class="btn inv-outline" data-inv="sms-open" data-id="' + esc(inv.id) + '"' + dis + '>' + SMS_ICON + '' + (wasSent ? 'Already sent' : 'Send SMS') + '</button>');
      if (wasSent) actions.push('<span class="inv-sent-note">' + esc(sentNote) + '</span>');
      else if (heldFinal) actions.push('<span class="inv-sent-note">Fix the items below first</span>');
      if (canCopyToXero(inv)) actions.push('<button class="btn" data-inv="xero-copy" data-id="' + esc(inv.id) + '" data-number="' + esc(inv.invoice_number) + '" data-payer="' + esc(inv.payer_name || '') + '" data-total="' + esc(money(inv.total)) + '" title="Put a copy of this invoice in Xero. Nothing is emailed.">Copy to Xero</button>');
      if (inv.status === 'SENT' || inv.status === 'PART_PAID') actions.push('<button class="btn" data-inv="mark-paid" data-id="' + esc(inv.id) + '">Mark as paid</button>');
      if (inv.status === 'PAID' || inv.status === 'PART_PAID') actions.push('<button class="btn" data-inv="cancel-payment" data-id="' + esc(inv.id) + '">Cancel payment</button>');
      if (inv.payment_override) actions.push('<span class="inv-sent-note" title="' + esc(inv.payment_override_reason || '') + '">Manual: ' + (inv.payment_override === 'PAID' ? 'marked paid' : 'payment cancelled') + ' — Xero takes over when it reports a new payment</span>');
    }
    if (inv.status !== 'VOID') {
      actions.push('<button class="btn" data-inv="void" data-id="' + esc(inv.id) + '">Void</button>');
    }
    // Never offered for a number that has gone to a payer (the server refuses it too — audit A11).
    var everSent = !!(inv.sent_at || inv.sms_sent_at || Number(inv.email_send_count) > 0);
    if (editable && !inv.finalised_at && !everSent) actions.push('<button class="btn danger" data-inv="delete-draft" data-id="' + esc(inv.id) + '">Delete</button>');
    if (inv.status === 'VOID') actions.push('<button class="btn primary" data-inv="restore" data-id="' + esc(inv.id) + '">Restore</button>');

    var banners = '';
    if (inv.is_stale) banners += '<div class="inv-warn">⚠ ' + esc(inv.stale_reason || 'A source calendar event changed.') + ' <button class="btn btn-xs" data-inv="refresh-draft" data-id="' + esc(inv.id) + '">Update from calendar</button> (runs in the background)</div>';
    var hand = editable ? handChangesText(inv.hand_changes) : '';
    if (hand) banners += '<div class="inv-note">Changed by hand: ' + esc(hand) + '. These do not follow the calendar. <button class="btn btn-xs" data-inv="resync" data-id="' + esc(inv.id) + '" data-what="' + esc(hand) + '">Resync to calendar</button></div>';
    if (editing) banners += '<div class="inv-note inv-edit-hint">Editing: click any text on the invoice and type. Changes save when you click away. <b>✕</b> removes a line; <b>+ Add line</b> adds one.</div>';
    if (inv.source_changed_after_finalise) banners += '<div class="inv-error">A source calendar event changed after this invoice went out. It has not been altered. To correct it, <strong>Void</strong> it, then press Restore in Voided (or run Complete invoicing) to put its work back on a draft to correct and send; or dismiss the attention item if no correction is needed.</div>';
    if (inv.status === 'VOID') banners += '<div class="inv-note">Voided ' + dt(inv.voided_at) + (inv.voided_by_name ? ' by ' + esc(inv.voided_by_name) : '') + ': ' + esc(inv.void_reason || '') + (inv.reissued_as_id ? ' · Reissued as <button class="inv-link" data-inv="open" data-id="' + esc(inv.reissued_as_id) + '">' + esc(inv.reissued_as_number) + '</button>' : '') + '</div>';
    if (inv.reissue_of_number) banners += '<div class="inv-note">Reissue of ' + esc(inv.reissue_of_number) + '.</div>';
    (d.issues || []).forEach(function (i) { banners += '<div class="' + (i.severity === 'BLOCKING' ? 'inv-warn' : 'inv-note') + '">' + esc(i.message) + ' ' + fixButton(i) + issueSource(i) + '</div>'; });

    var lines = d.lines.filter(function (l) { return l.line_status !== 'VOIDED'; });
    var lineRows = lines.map(function (l) {
      var removed = l.line_status === 'REMOVED';
      var srcText = 'Source: calendar event · ' + esc(l.event_title || '') + (l.event_start ? ' · ' + dt(l.event_start) : '');
      // Click → the calendar, on that event's week, with its side panel open.
      var src = l.travel_source ? travelSourceHtml(l) : !l.calendar_event_id ? '' : (l.event_deleted ? '<div class="src">' + srcText + ' (deleted)</div>'
        : '<div class="src"><button type="button" class="inv-link" data-inv="open-event" data-event="' + esc(l.calendar_event_id) + '" data-date="' + esc(String(l.service_date || '').slice(0, 10)) + '" title="Open this event in the calendar">' + srcText + '</button></div>');
      var acts = '';
      if (editing) {
        acts += removed
          ? '<button class="mini" type="button" data-inv="restore-line" data-line="' + esc(l.id) + '">Restore</button>'
          : '<button class="mini inv-line-x" type="button" data-inv="remove-line" data-line="' + esc(l.id) + '" title="Remove this line" aria-label="Remove this line">✕</button>';
      }
      // In edit mode the description, unit price and quantity are typed straight into.
      var ce = editing && !removed;
      var ed = function (field, text, numeric) {
        return ce ? '<span class="inv-ce' + (numeric ? ' num' : '') + '" contenteditable="true" spellcheck="' + !numeric + '" data-line="' + esc(l.id) + '" data-field="' + field + '"' + (numeric ? ' inputmode="decimal"' : '') + '>' + esc(text) + '</span>' : esc(text);
      };
      var qty = qtyText(l.quantity);   // 2 dp; the minutes beneath are what a time line is priced from
      var travel = isTravelLine(l);   // only travel lines carry a breakdown
      return '<tr class="' + (removed ? 'removed' : '') + ' inv-line-' + esc(String(l.component).toLowerCase()) + '"><td>' + (ce ? codeSelect(l.item_code || '', 'data-line="' + esc(l.id) + '"') : '<div class="code">' + esc(l.item_code || '') + '</div>') + '<div class="inv-dim" style="color:#7a868a">' + esc(lineLabel(l)) + (l.is_overridden ? ' · edited' : '') + '</div></td>' +
        '<td>' + ed('description', l.description) + (editing ? '' : src) + (removed ? '' : eiBasisNote(l)) + (removed ? '<div class="inv-dim">Removed: ' + esc(l.removed_reason || '') + '</div>' : '') +
          // Held by an open item about its session (audit B202): the price is from before, not the calendar now.
          (!removed && l.held_by_issue ? '<div class="inv-held" role="note">' + (APPROVALS.indexOf(l.held_by_issue.type) >= 0 ? '<b>Waiting for an owner:</b> ' : '<b>Held</b> — not billable until fixed: ') + esc(l.held_by_issue.message || '') + '</div>' : '') +
          (travel ? '<div><button type="button" class="inv-link inv-tb-btn" data-inv="calc" data-line="' + esc(l.id) + '" aria-expanded="false" aria-controls="calc-' + esc(l.id) + '">Travel breakdown</button></div>' : '') + '</td>' +
        '<td class="num">' + (ce ? '$' + ed('unitPrice', Number(l.unit_price).toFixed(2), true) : money(l.unit_price)) + '</td><td class="num">' + ed('quantity', qty, true) + minutesNote(l) + '</td>' +
        '<td class="num">' + Math.round(Number(l.gst_rate) * 100) + '%</td><td class="num"><b>' + money(l.amount) + '</b></td>' +
        '<td class="acts">' + acts + '</td></tr>' +
        (travel ? '<tr class="calc-row" id="calc-' + esc(l.id) + '" hidden><td colspan="7">' + travelBreakdownHtml(l, inv) + '</td></tr>' : '');
    }).join('');

    el.innerHTML =
      '<div class="inv-detail-head"><h2>' + esc(inv.invoice_number) + ' ' + pill(inv.display_status) + '</h2><div class="inv-actions">' + actions.join('') + '</div></div>' + xeroStrip(inv) + banners +
      '<div class="inv-detail-full"><div class="inv-paper"><div class="band"></div><div class="pad">' +
      '<div class="top"><div><h2>Tax Invoice</h2>' + (editable ? '<div class="draft-mark">DRAFT</div>' : '') + '</div><img src="' + API + '/logo" alt="Opal Therapy"></div>' +
      // The client's billing profile (date of birth, payer, address) from every invoice:
      // the Clients sub-tab is hidden since 29 Nov (G3-4).
      '<div class="parties"><div><b>Client</b>' + esc(inv.client_name || '—') +
      (inv.client_id && !inv.trip_id && !editing ? ' <button type="button" class="inv-link inv-open-client" data-inv="open-client" data-client="' + esc(inv.client_id) + '" title="Date of birth, payer, NDIS number and address">Billing profile</button>' : '') +
      '<br>NDIS Number: ' + esc(inv.ndis_number || 'not recorded') +
      (editing
        ? '<b>Invoice to</b>' + hdrEd('payerName', inv.payer_name, 'Who pays (e.g. plan manager)') + '<br>' + hdrEd('payerEmail', inv.payer_email, 'Recipient email') + '<br>Ref: ' + hdrEd('payerReference', inv.payer_reference, 'Reference') + '</div>'
        : '<b>Invoice to</b>' + (inv.payer_name ? esc(inv.payer_name) : '<span style="color:#c2412e">Recipient not set</span>') + (inv.payer_reference ? '<br>Ref: ' + esc(inv.payer_reference) : '') + (inv.payer_email ? '<br>' + esc(inv.payer_email) : '') + '</div>') +
      '<div><b>From</b>' + esc(biz.name || 'Opal Therapy') + '<b>ABN</b>' + (biz.abn ? esc(biz.abn) : '<span style="color:#c2412e">Not set — Billing settings</span>') + '<b>Provider</b>' + esc(inv.practitioner_names || '—') + '</div>' +
      '<div><b>Invoice #</b>' + esc(inv.invoice_number) + '<b>Issue date</b>' + (editing ? '<input type="date" class="inv-ce-date" data-hdr="issueDate" value="' + esc(inv.issue_date || '') + '">' : dmy(inv.issue_date)) +
      // Due 7 days after issue, always (owner, 7 Dec 2026): never typed; sending it issues it that day.
      '<b>Due date</b>' + dmy(inv.due_date) + (editing ? ' <span class="inv-dim">(7 days after issue)</span>' : '') + '</div></div>' +
      '<table><thead><tr><th>Item code</th><th>Description</th><th class="num">Unit price</th><th class="num">Quantity</th><th class="num">GST</th><th class="num">Amount AUD</th><th></th></tr></thead><tbody id="inv-line-body">' + (lineRows || '<tr><td colspan="7" class="inv-empty">No lines.</td></tr>') + '</tbody></table>' +
      (editing ? '<div style="margin-top:8px"><button class="mini" type="button" data-inv="add-line-inline">+ Add line</button> <span id="inv-save-state" class="inv-dim" aria-live="polite"></span></div>' : '') +
      '<div class="totals"><div><span>Subtotal</span><span>' + money(inv.subtotal) + '</span></div><div><span>' + (inv.tax_treatment === 'GST_10_EXCLUSIVE' ? 'GST 10%' : 'GST (GST-free)') + '</span><span>' + money(inv.gst_total) + '</span></div>' +
      '<div class="strong"><span>Total AUD</span><span>' + money(inv.total) + '</span></div>' +
      (Number(inv.amount_paid) > 0 ? '<div><span>' + (inv.xero_state === 'PUSHED' && !inv.payment_override ? 'Paid (from Xero)' : 'Paid') + '</span><span>' + money(inv.amount_paid) + '</span></div><div class="strong"><span>Balance due</span><span>' + money(inv.outstanding) + '</span></div>' : '') + '</div>' +
      (editing ? '<p style="font-size:12.5px;margin-top:14px"><b>Notes</b><br>' + hdrEd('notes', inv.notes, 'Notes printed on the invoice') + '</p>'
        : (inv.notes ? '<p style="font-size:12.5px;margin-top:14px"><b>Notes</b><br>' + esc(inv.notes) + '</p>' : '')) +
      (biz.paymentDetails ? '<div class="inv-paydetails">' + esc(biz.paymentDetails).replace(/\n/g, '<br>') + '</div>' : '') +
      '</div></div></div>';
    state.detail = d;
    if (split && split.active()) split.afterInvoice(id, split.picked(), { quiet: true });   // the highlight survives a redraw
    if (cached) {
      // Revalidate quietly; redraw only if this invoice is still the one on screen.
      var gen0 = detailGen[id] || 0;
      fetchDetail(id).then(function (fresh) {
        if (tok !== renderSeq || (detailGen[id] || 0) !== gen0) return;   // something newer is on its way
        if (state.invoiceId === id && document.body.contains(el) && JSON.stringify(fresh) !== JSON.stringify(cached)) renderInvoiceDetail(el, id, { quiet: true, data: fresh });
      }).catch(function () {});
    }
  }

  /* Why Revert would be refused (the server refuses the same, and says so too), or '' when it is allowed. */
  function revertBlockedWhy(inv, inXero) {
    if (inv.status === 'PAID' || inv.status === 'PART_PAID' || Number(inv.amount_paid) > 0 || inv.payment_override === 'PAID') {
      return inv.invoice_number + ' has been paid' + (inv.status === 'PART_PAID' ? ' in part' : '') + ', so it cannot go back to a draft. Reverse the payment first (in Xero, or Cancel payment), or correct it with Void.';
    }
    if (inv.sent_status === 'SENDING' || inv.sms_status === 'SENDING') return 'This invoice is being sent, or an earlier send did not finish (it may have been emailed). Revert it once that is settled — check with the payer, then use Email invoice to resend it, or Void it.';
    if (Number(inv.email_send_count) > 0 || (inv.sent_status === 'SENT' && /^email/.test(inv.sent_via || ''))) {
      return inv.invoice_number + ' has been emailed, so it cannot go back to a draft. If only the address was wrong, use Email again. To change the invoice, Void it, then press Restore in Voided: its work comes back as a draft with a new number.';
    }
    if (inXero) return inv.invoice_number + ' is (or may already be) in Xero. Xero never reuses a voided invoice\'s number, so a reverted copy could not go back to Xero under ' + inv.invoice_number + ' — it cannot be reverted. To send it to a corrected address, use Email again. To change the invoice, Void it (Xero\'s copy is voided too), then press Restore in Voided (or run Complete invoicing) to put its work back on a draft with a new number.';
    return '';
  }

  /* An invoice read that started before an action must never be shown after
     it (6 Dec 2026: Finalise succeeded but the page drew the pre-finalise
     draft, from a read the live updates had started during the POST). Every
     invalidation bumps the invoice's generation; a fresh read never joins one
     already in flight; a read from an older generation never fills the cache. */
  var detailCache = {}, detailInflight = {}, detailGen = {};
  function invalidateDetail(id) {
    if (!id) return;
    detailGen[id] = (detailGen[id] || 0) + 1;
    delete detailCache[id]; delete detailInflight[id];
  }
  function fetchDetail(id, opts) {
    if (!(opts && opts.fresh) && detailInflight[id]) return detailInflight[id];
    var gen = detailGen[id] || 0;
    var p = get('/invoices/' + encodeURIComponent(id)).then(function (d) {
      if ((detailGen[id] || 0) === gen) detailCache[id] = d;
      return d;
    });
    detailInflight[id] = p;
    var done = function () { if (detailInflight[id] === p) delete detailInflight[id]; };
    p.then(done, done);
    return p;
  }
  /** Warm the cache when the pointer rests on an invoice link, before the click lands. */
  function prefetchDetail(id) { if (id && !detailCache[id] && !detailInflight[id]) fetchDetail(id).catch(function () {}); }

  /**
   * Copy to Xero (23 Dec 2026): for an invoice that went out without its Xero
   * copy. Only a sent, unpaid one: an unsent invoice is copied as it is sent
   * (with its send date), and one with payments recorded here is refused.
   */
  function canCopyToXero(inv) {
    return inv.status === 'SENT' && inv.sent_status !== 'SENDING' && !(Number(inv.amount_paid) > 0)
      && inv.xero_state !== 'PUSHED' && inv.xero_state !== 'VOIDED';
  }

  /** One line above the invoice: has it been sent, and where is it in Xero. */
  function xeroStrip(inv) {
    var bits = [];
    if (inv.sent_status === 'SENT') bits.push('Sent ' + dt(inv.sent_at) + (inv.sent_to ? ' to ' + esc(inv.sent_to) : ''));
    else if (inv.sent_status === 'FAILED') bits.push('<span class="inv-save-bad">Not sent: ' + esc(inv.email_last_error || 'email failed') + '</span>');
    if (inv.xero_state === 'PUSHED') bits.push('In Xero as ' + esc(inv.invoice_number) + (inv.xero_status ? ' (' + esc(String(inv.xero_status).toLowerCase()) + ')' : '') + ' — paid status follows Xero' + (inv.xero_error ? ' · <span class="inv-save-bad">' + esc(inv.xero_error) + '</span>' : ''));
    else if (inv.xero_state === 'FAILED' && inv.xero_held && inv.xero_copy_known) bits.push('<span class="inv-save-bad">Xero holds a copy that does not match: ' + esc(inv.xero_error || 'the copy did not finish') + '. The invoice is held as it is; void that copy (Void here, or in Xero), then try again.</span>');
    else if (inv.xero_state === 'FAILED' && inv.xero_held) bits.push('<span class="inv-save-bad">May already be in Xero: ' + esc(inv.xero_error || 'the copy did not finish') + '. The invoice is held as it is; ' + (canCopyToXero(inv) ? 'press Copy to Xero' : 'Email invoice again') + ' to finish the copy (Opal takes over the copy Xero holds), or Void it.</span>');
    else if (inv.xero_state === 'FAILED') bits.push('<span class="inv-save-bad">Not in Xero: ' + esc(inv.xero_error || 'copy failed') + '</span>');
    else if (inv.xero_state === 'PENDING') bits.push('Being copied to Xero');
    else if (inv.xero_state === 'VOIDED') bits.push('Voided in Xero');
    else if (inv.status === 'READY') bits.push('Not in Xero yet — it is copied when you send it');
    else if (['SENT', 'PART_PAID', 'PAID'].indexOf(inv.status) >= 0) bits.push('<span class="inv-save-bad">Not in Xero: it was sent without a copy' + (canCopyToXero(inv) ? '. Press Copy to Xero' : '') + '</span>');
    return bits.length ? '<div class="inv-xero-strip">' + bits.join(' · ') + '</div>' : '';
  }

  // ── Quick fix ────────────────────────────────────────────────────────────
  // One small pop-up per attention item that asks only for the missing thing.
  // Client answers are saved on the client's billing profile (and a payer in the
  // payer directory), so later invoices — and other clients with the same payer —
  // already have them; block answers are remembered per calendar block.
  var QUICK_FIX = ['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING', 'CLIENT_ADDRESS_MISSING', 'MMM_UNRESOLVED', 'MMM_REVIEW',
    'SESSION_MMM_UNRESOLVED', 'SESSION_MMM_REVIEW', 'SESSION_MMM_ASSUMED', 'CASE_NOTE_MISSING', 'REPORT_NOT_BILLED', 'TRAVEL_BLOCK_NOT_INVOICED',
    'TRAVEL_BLOCK_NO_CLIENT', 'FLIGHT_NO_TRIP', 'EVENT_NO_LOCATION', 'CLIENT_DOB_MISSING', 'WORK_LOCATION_MMM_UNKNOWN', 'TRAVEL_ROUTE_FAILED',
    'NO_SHOW_CHARGED', 'CANCELLED_TRAVEL_CHARGED', 'LIKELY_DUPLICATE'];
  // Charges only an owner approves (31 Dec 2026): a blocking one has no Dismiss.
  var APPROVALS = ['NO_SHOW_CHARGED', 'CANCELLED_TRAVEL_CHARGED'];
  function needsOwner(i) { return !!i && i.severity === 'BLOCKING' && APPROVALS.indexOf(i.issue_type) >= 0; }
  state.issueCache = state.issueCache || {};
  function zoneSelect(only) {
    var o = '<option value="">Choose…</option>';
    var list = Array.isArray(only) && only.length ? only.map(Number) : [1, 2, 3, 4, 5, 6, 7];
    list.forEach(function (z) { o += '<option value="' + z + '">MM' + z + (z === 1 ? ' — metro' : z >= 6 ? ' — remote' : '') + '</option>'; });
    return '<select name="zone" required>' + o + '</select>';
  }
  function qfButtons(list) {
    return '<button class="btn" data-inv="close-modal">Cancel</button>' + list.map(function (b, i) {
      return '<button class="btn' + (i === list.length - 1 ? ' primary' : '') + '" data-inv="qf-answer" data-answer="' + esc(b[0]) + '">' + esc(b[1]) + '</button>';
    }).join('');
  }
  /* host: a Needs attention card's expanded panel (6 Dec 2026) — the fix is
     drawn inside the card beside the calendar instead of in a pop-up. */
  async function openQuickFix(issueId, host) {
    var i = state.issueCache[issueId];
    if (!i) return;
    var t = i.fix_target || {};
    if (i.issue_type === 'NF2F_UNTIMED' && window.Nf2f) return window.Nf2f.openResolve(t.eventId);
    var who = t.clientName || i.client_name || '';
    var html = '', foot = '', title = 'Quick fix';
    state.qf = { issue: i, profile: null, payers: [] };
    switch (i.issue_type) {
      case 'CLIENT_MISSING_PAYER': {
        var cl = await get('/clients/' + encodeURIComponent(i.client_id)).catch(function () { return {}; });
        var py = await get('/payers').catch(function () { return { payers: [] }; });
        var p = cl.profile || {}, last = (cl.payerHistory || [])[0] || {};
        state.qf.payers = py.payers || [];
        who = p.participant_name || who;
        // Pattern: the payer this client was last invoiced to, else their plan type.
        var guessName = p.payer_name || last.payer_name || last.name || '';
        var guessType = p.payer_type || last.payer_type || (p.management_type === 'SELF_MANAGED' ? 'PARTICIPANT' : 'PLAN_MANAGER');
        var known = state.qf.payers.find(function (x) { return x.name === guessName; });
        title = 'Who pays for ' + (who || 'this client') + '?';
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>Paid by<select name="payerType">' +
          [['PLAN_MANAGER', 'Plan manager'], ['PARTICIPANT', 'The participant'], ['NOMINEE', 'Nominee'], ['OTHER', 'Someone else']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === guessType ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
          '</select></label><label>Name<input name="payerName" list="inv-qf-payers" value="' + esc(guessName) + '" autocomplete="off" required></label>' +
          '<label>Invoice email<input name="payerEmail" type="email" value="' + esc(p.payer_email || (known && known.email) || '') + '"></label>' +
          '<datalist id="inv-qf-payers">' + state.qf.payers.map(function (x) { return '<option value="' + esc(x.name) + '">'; }).join('') + '</datalist></form>' +
          (guessName ? '<div class="inv-dim">Suggested from ' + (p.payer_name ? 'the client record' : 'their last invoice') + '.</div>' : '');
        foot = qfButtons([['save', 'Save']]);
        break;
      }
      case 'NDIS_NUMBER_MISSING':
        title = 'NDIS number' + (who ? ' for ' + who : '');
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>NDIS number<input name="ndisNumber" inputmode="numeric" pattern="[ ]*([0-9][ ]*){9}" title="9 digits" required></label></form>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'CLIENT_DOB_MISSING':
        // Early intervention by age (owner, 7 Dec 2026): aged 9 or under on the session date bills the Early Childhood codes.
        title = 'Date of birth' + (who ? ' for ' + who : '');
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>Date of birth<input type="date" name="dateOfBirth" max="' + new Date().toISOString().slice(0, 10) + '" required></label></form>' +
          '<div class="inv-dim">Saved on ' + esc(who || 'the client') + '’s billing profile. Aged 9 or under on a session’s date bills the early intervention codes; older bills the standard codes. Their drafts are updated in the background.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'CLIENT_ADDRESS_MISSING':
        title = 'Where are ' + (who ? who + "'s" : 'the') + ' sessions?';
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label class="wide">Address<input name="serviceAddress" autocomplete="off" placeholder="Start typing…" required></label></form>' +
          '<div class="inv-dim">Saved as ' + esc(who || 'the client') + '’s address everywhere: the calendar, booking, travel and invoices. Their sessions with no location take it too.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'EVENT_NO_LOCATION': {
        var cname = i.client_name || t.clientName || '';
        title = 'Where was this session?' + (i.event_start ? ' ' + dt(i.event_start) : '');
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label class="wide">Session address<input name="address" autocomplete="off" placeholder="Start typing…" required></label>' +
          (cname ? '<label class="inv-qf-check"><input type="checkbox" name="saveForClient" checked> Also ' + esc(cname) + '’s address, if they have none yet (their other sessions with no location take it too)</label>' : '') +
          '</form><div class="inv-dim">Saved on the session itself, so the calendar, its travel and its invoice all use it.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      }
      case 'TRAVEL_ROUTE_FAILED': {
        // The map cannot find the session's address, so the day's travel waits [ATTENTION-5].
        var rname = i.client_name || t.clientName || '';
        title = 'The map cannot find this session’s address' + (i.event_start ? ' — ' + dt(i.event_start) : '');
        html = '<div class="inv-dim">Recorded as “' + esc(t.address || '') + '”. Travel for that day is billed once the address is found.</div>' +
          '<form class="inv-form inv-qf" id="inv-qf-form"><label class="wide">Corrected address<input name="address" autocomplete="off" value="' + esc(t.address || '') + '" placeholder="Start typing…" required></label>' +
          (rname ? '<label class="inv-qf-check"><input type="checkbox" name="saveForClient" checked> Also ' + esc(rname) + '’s address, if theirs is the same one</label>' : '') +
          '</form><div class="inv-dim">Saved on the session itself, so the calendar, its travel and its invoice all use it. You can also correct it on the calendar.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      }
      case 'MMM_UNRESOLVED': case 'MMM_REVIEW':
        title = 'Which MMM zone' + (who ? ' is ' + who + ' in' : '') + '?';
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>Zone' + zoneSelect() + '</label></form>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'SESSION_MMM_UNRESOLVED': case 'SESSION_MMM_REVIEW': case 'SESSION_MMM_ASSUMED':
        title = 'MMM zone for ' + (t.address || 'this session');
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>Zone' + zoneSelect(t.zones) + '</label></form><div class="inv-dim">Remembered for this address.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'WORK_LOCATION_MMM_UNKNOWN':
        // The work location chosen that day is not in the MMM data (G2-1): its zone, remembered for the address.
        title = 'MMM zone for the work location ' + (t.address || '');
        html = '<form class="inv-form inv-qf" id="inv-qf-form"><label>Zone' + zoneSelect() + '</label></form><div class="inv-dim">Remembered for this work location; every day worked from it is priced again.</div>';
        foot = qfButtons([['save', 'Save']]); break;
      case 'CASE_NOTE_MISSING':
        title = 'No case noting booked — ' + (i.client_name || 'client') + ', ' + dmy(i.service_date || t.date);
        html = '<div class="inv-dim">Case noting is billed from a case-noting block on the calendar. Book one there and invoicing picks it up.</div>';
        foot = qfButtons([['leave', 'No case noting'], ['calendar', 'Open calendar']]); break;
      case 'REPORT_NOT_BILLED':
        title = 'Bill ' + (t.minutes || '?') + ' min ' + (t.label || 'report writing') + (t.clientName ? ' — ' + t.clientName : '') + ', ' + dmy(t.date) + '?';
        html = '';
        foot = qfButtons([['NOT_BILLABLE', 'Not billable'], ['BILL', 'Bill it']]); break;
      case 'LIKELY_DUPLICATE':
        title = 'Is this the same work twice?' + (who ? ' — ' + who : '') + ', ' + dmy(t.date);
        html = '<div class="inv-dim">' + esc(i.message || '') + '</div>' +
          (t.severalClients ? '<div class="inv-dim">If it is the same work, open the block on the calendar and take this client off it.</div>' : '');
        foot = qfButtons((t.severalClients ? [['calendar', 'Open calendar']] : [['NOT_BILLABLE', 'Same work — bill once']]).concat([['BOTH', 'Both are real — bill both']])); break;
      case 'TRAVEL_BLOCK_NOT_INVOICED':
        title = 'Bill ' + (t.minutes || '?') + ' min travel' + (t.clientName ? ' — ' + t.clientName : '') + ', ' + dmy(t.date) + '?';
        html = '';
        html = '<div class="inv-dim">Travel is billed from the day’s route between sessions, not from travel blocks.</div>';
        foot = qfButtons([['calendar', 'Open calendar'], ['NOT_BILLABLE', 'Not billable']]); break;
      case 'TRAVEL_BLOCK_NO_CLIENT':
        title = 'Whose travel? ' + (t.minutes || '?') + ' min, ' + dmy(t.date);
        html = '';
        foot = qfButtons([['calendar', 'Open calendar'], ['NOT_BILLABLE', 'Not billable']]); break;
      case 'FLIGHT_NO_TRIP':
        title = 'Flight on ' + dmy(t.date) + ' — which trip?';
        html = '';
        foot = qfButtons([['NOT_BILLABLE', 'Not billable'], ['trip', 'Create a trip']]); break;
      case 'NO_SHOW_CHARGED': case 'CANCELLED_TRAVEL_CHARGED': {
        var travelItem = i.issue_type === 'CANCELLED_TRAVEL_CHARGED';
        var owner = canSeeSettings(), blocks = needsOwner(i);
        title = travelItem ? 'Charge $' + money(t.amount) + ' travel on this cancelled session?' : 'Charge $' + money(t.amount) + ' for this no-show?';
        html = '<div class="inv-dim">' + (travelItem ? 'Under the cancellation policy, travel is charged only if it had started.'
          : 'The day’s travel is charged as usual too, because the practitioner went.') +
          (blocks && !owner ? ' Only an owner can approve it.' : '') + '</div>';
        foot = qfButtons([['DO_NOT_CHARGE', travelItem ? 'Take the travel off' : 'Do not charge']].concat(owner ? [['APPROVE', blocks ? 'Approve charge' : 'Yes, charge it']] : []));
        break;
      }
      default: return;
    }
    if (host) {
      // Inside the card: Cancel folds it away instead of closing a pop-up.
      state.qf.host = host;
      host.innerHTML = '<div class="inv-attn-fixtitle">' + esc(title) + '</div>' + html + '<div id="inv-qf-msg"></div>' +
        '<div class="inv-attn-fixfoot">' + foot.replace('data-inv="close-modal">Cancel', 'data-inv="attn-collapse">Close') + '</div>';
      var hf = host.querySelector('#inv-qf-form');
      if (hf) hf.addEventListener('submit', function (e) {
        e.preventDefault();
        var sv = host.querySelector('[data-inv="qf-answer"][data-answer="save"]');
        if (sv) act(sv);
      });
    } else {
      modal(title, html + '<div id="inv-qf-msg"></div>', foot);
    }
    var first = document.querySelector('#inv-qf-form input, #inv-qf-form select');
    if (first) first.focus();
    var addrIn = document.querySelector('#inv-qf-form [name="serviceAddress"], #inv-qf-form [name="address"]');
    if (addrIn) {
      // Google address suggestions (server-side proxy; the key never reaches the browser).
      if (typeof window.attachPlacesAutocomplete === 'function') window.attachPlacesAutocomplete(addrIn, function () {});
      else if (window.OpalPlaces && window.OpalPlaces.attach) window.OpalPlaces.attach(addrIn, function () {});
    }
    var nameIn = document.querySelector('#inv-qf-form [name="payerName"]');
    if (nameIn) nameIn.addEventListener('change', function () {
      // Picking a known payer fills its email: entered once, used for every client.
      var k = state.qf.payers.find(function (x) { return x.name === nameIn.value; });
      var em = document.querySelector('#inv-qf-form [name="payerEmail"]');
      if (k && em && !em.value) em.value = k.email || '';
      var ty = document.querySelector('#inv-qf-form [name="payerType"]');
      if (k && ty && k.payer_type) ty.value = k.payer_type;
    });
  }
  async function saveQuickFix(btn) {
    var q = state.qf; if (!q) return;
    var i = q.issue, t = i.fix_target || {}, ans = btn.dataset.answer;
    var msg = document.getElementById('inv-qf-msg');
    var f = document.getElementById('inv-qf-form');
    // A message from an earlier try never describes this one (audit B103).
    if (msg) msg.innerHTML = '';
    if (ans === 'save' && f && !f.reportValidity()) return;
    var v = function (n) { return f && f.elements[n] ? f.elements[n].value.trim() : ''; };
    // The browser's "required" accepts spaces: a field of spaces is refused here in red, nothing is sent (audit B1).
    if (ans === 'save' && f) {
      var blank = Array.prototype.find.call(f.querySelectorAll('[required]'), function (x) { return !String(x.value || '').trim(); });
      if (blank) {
        var lab = blank.closest('label');
        if (msg) msg.innerHTML = '<div class="inv-error" role="alert">Enter ' + esc(((lab && lab.firstChild && lab.firstChild.textContent) || 'this').trim().toLowerCase()) + '</div>';
        blank.focus(); return;
      }
    }
    btn.disabled = true;
    state.listQuietUntil = Date.now() + 800;
    try {
      var out;
      switch (i.issue_type) {
        case 'CLIENT_MISSING_PAYER': {
          var known = q.payers.find(function (x) { return x.name === v('payerName'); });
          await put('/clients/' + encodeURIComponent(i.client_id), known && (!v('payerEmail') || v('payerEmail') === known.email)
            ? { payerId: known.id } : { payerType: v('payerType'), payerName: v('payerName'), payerEmail: v('payerEmail') || null });
          out = await post('/issues/' + i.id + '/quick-fix'); break;
        }
        case 'NDIS_NUMBER_MISSING':
          await put('/clients/' + encodeURIComponent(i.client_id), { ndisNumber: v('ndisNumber') });
          out = await post('/issues/' + i.id + '/quick-fix'); break;
        case 'CLIENT_ADDRESS_MISSING':
          await put('/clients/' + encodeURIComponent(i.client_id), { serviceAddress: v('serviceAddress') });
          out = await post('/issues/' + i.id + '/quick-fix'); break;
        case 'CLIENT_DOB_MISSING':
          await put('/clients/' + encodeURIComponent(i.client_id), { dateOfBirth: v('dateOfBirth') });
          out = await post('/issues/' + i.id + '/quick-fix'); break;
        case 'MMM_UNRESOLVED': case 'MMM_REVIEW':
          await put('/clients/' + encodeURIComponent(i.client_id) + '/mmm-override', { zone: v('zone'), reason: 'Quick fix' });
          out = await post('/issues/' + i.id + '/quick-fix'); break;
        case 'SESSION_MMM_UNRESOLVED': case 'SESSION_MMM_REVIEW': case 'SESSION_MMM_ASSUMED': case 'WORK_LOCATION_MMM_UNKNOWN':
          out = await post('/issues/' + i.id + '/quick-fix', { zone: v('zone') }); break;
        case 'EVENT_NO_LOCATION': case 'TRAVEL_ROUTE_FAILED':
          out = await post('/issues/' + i.id + '/quick-fix', { address: v('address'),
            saveForClient: !!(f && f.elements.saveForClient && f.elements.saveForClient.checked) });
          break;
        case 'CASE_NOTE_MISSING':
          if (ans === 'calendar') { closeModal(); if (typeof window.switchTab === 'function') window.switchTab('calendar'); return; }
          out = await post('/issues/' + i.id + '/quick-fix', { leaveOff: true }); break;
        case 'TRAVEL_BLOCK_NOT_INVOICED': case 'LIKELY_DUPLICATE':
          if (ans === 'calendar') { closeModal(); if (typeof window.switchTab === 'function') window.switchTab('calendar'); return; }
          out = await post('/issues/' + i.id + '/quick-fix', { decision: ans }); break;
        case 'TRAVEL_BLOCK_NO_CLIENT':
          if (ans === 'calendar') { closeModal(); if (typeof window.switchTab === 'function') window.switchTab('calendar'); return; }
          out = await post('/issues/' + i.id + '/quick-fix', { decision: ans }); break;
        case 'FLIGHT_NO_TRIP':
          if (ans === 'trip') { closeModal(); await openNewTrip(); return; }
          out = await post('/issues/' + i.id + '/quick-fix', { decision: ans }); break;
        default:
          out = await post('/issues/' + i.id + '/quick-fix', { decision: ans });
      }
      // The answer did not fix this card's own item: say so and keep the card [ATTENTION-6].
      if (out && out.stillMissing && out.stillMissing.indexOf(i.issue_type) >= 0) {
        btn.disabled = false;
        if (msg) msg.innerHTML = '<div class="inv-error">Not fixed yet — this is still missing. Check what you entered and save again.</div>';
        return;
      }
      closeModal();
      if (q.host) { collapseAttn(); }
      if (i.event_id && split.active()) split.open(i.event_id, String(i.service_date || '').slice(0, 10) || null);   // the calendar shows the fix
      state.listQuietUntil = Date.now() + 800;
      if (out && out.approved) toast('Approved', 'This charge no longer holds the invoice');
      else if (ans === 'DO_NOT_CHARGE') toast('Not charged', out && out.job ? 'The invoice is being updated' : 'The travel is off the invoice');
      else toast('Fixed', out && out.otherSessions ? out.otherSessions + ' more of the client\'s sessions took the address too' : out && out.job ? 'The client\'s drafts are being updated in the background' : (out && out.stillMissing && out.stillMissing.length ? 'Something else is still missing for this client' : 'Saved for next time too'));
      if (out && out.job) watchJob(out.job.jobId, null);
      loadOverview();
      // Stay where the click was: no skeleton, no jump to the top.
      if (state.invoiceId) {
        var y = window.scrollY, del0 = section();
        invalidateDetail(state.invoiceId);
        if (del0) renderInvoiceDetail(del0, state.invoiceId, { quiet: true, fresh: true }).then(function () { window.scrollTo(0, y); }).catch(function () {});
      } else if (state.section === 'attention') { completeIssue(i.id); setTimeout(flushAttention, COMPLETE_MS + 300); }
    } catch (e) { btn.disabled = false; if (msg) msg.innerHTML = '<div class="inv-error" role="alert">' + esc(e.message) + '</div>'; }
  }

  /* Needs attention cards expand in place (owner, 6 Dec 2026): a click opens the
     calendar beside the list AND unfolds the card with what is needed to fix it.
     One card open at a time. */
  /* A card being worked on (open, or its quick fix showing) is never redrawn under the
     person: the list is redrawn when they close or save it (audit B2). */
  function attnBusy() {
    return !!(document.querySelector('#view-invoicing .inv-attn-card.expanded') || (state.qf && document.getElementById('inv-qf-form')));
  }
  /* The list follows the server at once (owner, 7 Dec 2026): items fixed anywhere —
     here, on the calendar, by someone else — say "Completed" and fold away; new ones
     appear. A card being worked on is never redrawn under the person (audit B2): if
     its own item was fixed it completes too, otherwise new items wait until it closes. */
  var attnSync = { busy: false, again: false };
  function refreshAttention() {
    if (state.section !== 'attention' || state.invoiceId) return;
    if (attnSync.busy) { attnSync.again = true; return; }
    attnSync.busy = true;
    get('/issues').then(function (r) {
      if (state.section !== 'attention' || state.invoiceId) return;
      var el = section(); if (!el) return;
      var open = {};
      (r.issues || []).forEach(function (i) { open[String(i.id)] = i; });
      var shown = {};
      el.querySelectorAll('.inv-attn-row[data-id]').forEach(function (row) { shown[row.getAttribute('data-id')] = row; });
      var gone = Object.keys(shown).filter(function (id) { return !open[id]; });
      var added = Object.keys(open).some(function (id) { return !shown[id]; });
      gone.forEach(function (id) { completeIssue(id); });
      if (!added) { state.attnStale = false; return; }
      if (attnBusy()) { state.attnStale = true; return; }
      state.attnStale = false;
      // After the completed rows have folded away, draw the list with the new items.
      setTimeout(function () {
        if (state.section !== 'attention' || state.invoiceId || attnBusy()) { state.attnStale = true; return; }
        var el2 = section(); if (el2) renderAttention(el2, r).catch(function () {});
      }, gone.length ? COMPLETE_MS + 260 : 0);
    }).catch(function () { /* the next update tries again */ }).finally(function () {
      attnSync.busy = false;
      if (attnSync.again) { attnSync.again = false; refreshAttention(); }
    });
  }
  /* "✓ Completed" on a fixed item, then it folds away. Its open card and quick fix close with it. */
  var COMPLETE_MS = 1100;
  function completeIssue(issueId) {
    var id = String(issueId).replace(/"/g, '');
    var row = document.querySelector('#view-invoicing .inv-attn-row[data-id="' + id + '"]');
    if (!row || row.classList.contains('inv-done')) return;
    if (row.classList.contains('expanded')) {
      if (state.qf && state.qf.issue && String(state.qf.issue.id) === id) { if (!state.qf.host && document.getElementById('inv-qf-form')) closeModal(); state.qf = null; }
      collapseAttn();
    }
    state.listQuietUntil = Date.now() + COMPLETE_MS + 400;   // nothing lands on a moving row (audit B301)
    row.classList.add('inv-done');
    row.setAttribute('aria-label', 'Completed');
    var badge = document.createElement('div');
    badge.className = 'inv-done-badge';
    badge.setAttribute('role', 'status');
    badge.innerHTML = '<span class="inv-done-pill"><span class="inv-done-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><circle cx="12" cy="12" r="11"/><path d="m7 12.5 3.2 3.2L17 9"/></svg></span>Completed</span>';
    row.appendChild(badge);
    setTimeout(function () { removeIssueRow(id); }, COMPLETE_MS);
  }
  function flushAttention() { if (state.attnStale) refreshAttention(); }
  function collapseAttn() {
    document.querySelectorAll('#view-invoicing .inv-attn-card.expanded').forEach(function (c) {
      c.classList.remove('expanded'); c.setAttribute('aria-expanded', 'false');
      var x = c.querySelector('.inv-attn-expand:not(.inv-leaving)');
      if (x) { stripIds(x); x.classList.add('inv-leaving'); shrinkOut(x, 180, function () { x.remove(); }); }
    });
    if (state.qf && state.qf.host) state.qf = null;
  }
  async function expandAttn(card, it) {
    if (card.classList.contains('expanded')) return;
    collapseAttn();
    card.classList.add('expanded'); card.setAttribute('aria-expanded', 'true');
    var host = document.createElement('div');
    host.className = 'inv-attn-expand';
    card.appendChild(host);
    if (QUICK_FIX.indexOf(it.issue_type) >= 0 && it.issue_type !== 'NF2F_UNTIMED') {
      await openQuickFix(it.id, host);
      if (host.innerHTML) { growIn(host); return; }
    }
    // No form for this one: say where it is fixed, with its button.
    var fix = fixButton(it) || '';
    // An item about an invoice that has gone out is fixed on the invoice, not the calendar (audit B7).
    var aboutSent = ['INVOICED_LINE_DIFFERS', 'SOURCE_CHANGED_AFTER_FINALISE', 'TRIP_ALLOCATION_CHANGED', 'SPLOSE_DOUBLE_BILLED'].indexOf(it.issue_type) >= 0;
    var how = aboutSent ? 'The invoice has gone out and was not changed. Open it to check; to correct it, Void it, then press Restore in Voided (or run Complete invoicing) to put its work back on a draft to correct and send. If nothing needs correcting, Dismiss this.'
      : it.event_id ? 'Fix it on the calendar beside this list: right-click the highlighted event → Open details.' : '';
    host.innerHTML = '<div class="inv-attn-fixfoot">' + (fix ? fix.replace('>Fix</button>', '>Open the fix</button>') : '') +
      '<button class="btn" data-inv="attn-collapse">Close</button></div>' + (how ? '<div class="inv-dim">' + esc(how) + '</div>' : '');
    growIn(host);
  }

  /** Drop a fixed/dismissed item's row in place; the empty message only when none are left. */
  function removeIssueRow(issueId) {
    state.listQuietUntil = Date.now() + 800;   // the rows below move up (audit B301)
    var qid = String(issueId).replace(/"/g, '');
    var row = document.querySelector('#view-invoicing .inv-attn-row[data-id="' + qid + '"]');
    if (!row) { var b = document.querySelector('#view-invoicing [data-inv="dismiss"][data-id="' + qid + '"]'); row = b && (b.closest('.inv-attn-row') || b.closest('tr')); }
    if (!row) return;
    var day = row.closest('.inv-attn-day'), body = row.parentNode;
    // Out of the counts and lookups now; folded away, then removed (the whole
    // day when it was its last item, so its heading goes with it).
    row.classList.remove('inv-attn-row', 'picked'); row.classList.add('inv-leaving');
    var gone = row;
    if (day) {
      var left = day.querySelectorAll('.inv-attn-row').length;
      if (!left) { gone = day; day.classList.add('inv-leaving'); }
      else { var c = day.querySelector('.inv-attn-dayhead .inv-dim'); if (c) c.textContent = ' · ' + left + ' item' + (left === 1 ? '' : 's'); }
    }
    var finish = function () {
      if (!gone.isConnected) return;   // the list was redrawn meanwhile
      if (row.parentNode) row.remove();
      if (gone !== row && gone.parentNode) gone.remove();
      if (!document.querySelector('#view-invoicing .inv-attn-row') && !(body && body.children && body.children.length)) {
        var el = section(); if (el) { el.innerHTML = '<div class="inv-panel inv-empty">Nothing needs attention. 🎉</div>'; enter(el.children); }
      }
    };
    if (gone.tagName === 'TR') { fadeOut(gone, 180, finish); return; }
    var gap = gone.parentNode ? parseFloat(getComputedStyle(gone.parentNode).rowGap) || 0 : 0;
    shrinkOut(gone, 220, finish, gap);
  }

  // Every attention item has one "Fix": a pop-up asking only for the missing
  // data where the portal can take the answer, otherwise straight to the place
  // where it is fixed (the calendar, rate cards, a trip).
  /* The calendar event an attention item is about, as the same source link the
     invoice lines carry (it opens the event; Back returns here). */
  function issueSource(i) {
    if (!i || !i.event_id) return '';
    var text = 'Source: calendar event · ' + esc(i.event_title || '') + (i.event_start ? ' · ' + dt(i.event_start) : '');
    return i.event_deleted ? '<div class="src inv-dim">' + text + ' (deleted)</div>'
      : '<div class="src"><button type="button" class="inv-link" data-inv="open-event" data-event="' + esc(i.event_id) + '" data-date="' + esc(String(i.service_date || '').slice(0, 10)) + '" title="Open this event in the calendar">' + text + '</button></div>';
  }
  function fixButton(i) {
    if (i && i.id) state.issueCache[i.id] = i;
    var t = (i && i.fix_target) || {};
    var b = function (attrs) { return '<button class="btn btn-xs primary" ' + attrs + '>' + (i && APPROVALS.indexOf(i.issue_type) >= 0 ? 'Review' : 'Fix') + '</button>'; };
    if (i && QUICK_FIX.indexOf(i.issue_type) >= 0) return b('data-inv="quick-fix" data-id="' + esc(i.id) + '"');
    if (i && i.issue_type === 'NF2F_UNTIMED') return b('data-inv="nf2f-resolve" data-id="' + esc(t.eventId) + '"');
    if (t.kind === 'client') return b('data-inv="open-client" data-client="' + esc(t.clientId) + '"');
    if (t.kind === 'invoice') return b('data-inv="open" data-id="' + esc(t.invoiceId) + '"');
    if (t.kind === 'rate_cards' || t.kind === 'settings') return b('data-inv="goto" data-sec="settings"');
    if (t.kind === 'trip') return b('data-inv="open-trip" data-id="' + esc(t.tripId) + '" data-tab="' + esc(t.tab || 'costs') + '"');
    if (t.kind === 'route') return b('data-inv="manual-route" data-o="' + esc(t.origin) + '" data-d="' + esc(t.destination) + '"');
    if (t.kind === 'nf2f') return b('data-inv="nf2f-resolve" data-id="' + esc(t.eventId) + '"');
    if (t.kind === 'block_review') return b('data-inv="block-review"');
    if (t.kind === 'travel_day') return b('data-inv="adjust-travel" data-date="' + esc(t.date || '') + '" data-prac="' + esc(t.practitionerId || '') + '"');
    if (t.kind === 'event' || t.kind === 'work_location') return b('data-inv="to-calendar" data-date="' + esc(t.date || '') + '"');
    // A voided invoice's work not on a draft yet (audit A101): Complete invoicing over the voided period.
    if (t.kind === 'complete_run') return b('data-inv="complete" data-from="' + esc(t.from || '') + '" data-to="' + esc(t.to || '') + '"');
    return '';
  }


  // ── Complete invoicing ───────────────────────────────────────────────────
  function openCompleteInvoicing(opts) {
    var ranges = periodRanges();
    var seg = ['lastwork', 'today', 'week', 'last', 'custom'];
    var body =
      '<div class="inv-period">' +
      '<div class="inv-seg inv-seg-full" role="group" aria-label="Period">' + seg.map(function (k) { return '<button type="button" data-range="' + k + '"' + (k === 'lastwork' ? ' class="on"' : '') + '>' + (k === 'custom' ? 'Custom' : esc(PERIOD_LABEL[k])) + '</button>'; }).join('') + '</div>' +
      '<div class="inv-period-dates">' + dateField('inv-run-from', 'From', ranges.lastwork[0]) + '<span class="inv-period-arrow" aria-hidden="true">→</span>' + dateField('inv-run-to', 'To', ranges.lastwork[1]) + '</div>' +
      '<div class="inv-period-words" id="inv-run-words" aria-live="polite">' + esc(rangeWords(ranges.lastwork[0], ranges.lastwork[1])) + '</div>' +
      '</div>' +
      '<div class="inv-field-row"><label class="inv-dim">Practitioner <select id="inv-run-prac"><option value="">All practitioners</option>' + state.practitioners.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="inv-note">Completed, billable sessions in this period are priced from each client\'s MMM zone and the rate card for the service date, travel is divided across each practitioner\'s day, and sessions are grouped into one draft per client and plan manager. Anything that cannot be billed safely goes to <b>Needs attention</b>. Running it again never duplicates a charge.</div>' +
      '<div id="inv-run-start" class="inv-dim">' + startText(state.invoicingStart) + '</div>' +
      '<div id="inv-run-auto" class="inv-dim"></div>' +
      '<div id="inv-run-result"></div>';
    // Close · Open all invoices · Prepare selected period (owner, 7 Dec 2026): Prepare drafts the
    // period and jumps to the Invoices list filtered to that period's sessions.
    var bd = modal('Complete invoicing', body, '<button class="btn" data-inv="close-modal">Close</button><button class="btn" data-inv="goto-all" id="inv-run-open">Open all invoices</button><button class="btn primary" id="inv-run-go" data-inv="run-prepare">Prepare selected period</button>');
    // What the background already did, how many drafts wait, and a run still going.
    get('/overview').then(function (ov) {
      // The Draft + Needs-attention list this button opens (audit E4: the two counts overlap, never add them).
      var c = ov.counts || {}, pend = Number(c.open_drafts) || 0;
      var ob = document.getElementById('inv-run-open'); if (ob && pend) ob.title = pend + ' draft or needs-attention invoice' + (pend === 1 ? '' : 's') + ' waiting';
      var a = ov.autoDrafts || {}, box = document.getElementById('inv-run-auto');
      if (box && a.enabled && a.lastAt && a.lastPeriod) {
        box.innerHTML = 'Drafts were prepared automatically ' + dt(a.lastAt) + ' for ' + dmy(a.lastPeriod.from) + ' – ' + dmy(a.lastPeriod.to) +
          '. Since then drafts update by themselves within a few minutes of any calendar change — you only need Prepare selected period for a period they have not covered.';
      } else if (box && a.enabled) box.textContent = 'Drafts update by themselves within a few minutes of any calendar change (moved, cancelled, travel changed), and the whole week is checked each night.';
      if (box && a.lastError) box.innerHTML += ' <span class="inv-save-bad">' + esc(a.lastError) + '</span>';
      var j = ov.job;
      if (j && j.state === 'RUNNING') {
        var out = document.getElementById('inv-run-result'), go = document.getElementById('inv-run-go');
        if (out && go) { go.disabled = true; go.textContent = 'Working…'; out.innerHTML = '<div class="inv-progress-line"><span class="inv-spin" aria-hidden="true"></span><span id="inv-run-stage">' + esc(j.stage) + '…</span></div>'; watchJob(j.jobId, { out: out, btn: go, from: j.from, to: j.to }); }
      }
    }).catch(function () {});
    bd.__ranges = ranges;
    // Opened for a given period (a voided invoice's, audit A101): Custom, with those dates.
    if (opts && opts.from && opts.to) {
      document.getElementById('inv-run-from').value = opts.from;
      document.getElementById('inv-run-to').value = opts.to;
      bd.querySelectorAll('[data-range]').forEach(function (b) { b.classList.toggle('on', b.dataset.range === 'custom'); });
      runWords();
    }
    // One press on Monday: "Invoice last week" opens this and starts the run
    // for the previous Mon–Fri across all practitioners straight away.
    if (opts && opts.autorun) {
      var go = document.getElementById('inv-run-go');
      if (go) runInvoicing(go);
    }
    if (!state.practitioners.length) get('/practitioners').then(function (r) {
      state.practitioners = r.practitioners || [];
      var sel = document.getElementById('inv-run-prac');
      if (sel) sel.innerHTML = '<option value="">All practitioners</option>' + state.practitioners.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
    }).catch(function () {});
  }

  /* The pop-up's range in words, and the preset it matches (Custom when none). */
  function runWords() {
    var f = document.getElementById('inv-run-from'), t = document.getElementById('inv-run-to'), w = document.getElementById('inv-run-words');
    if (!f || !t) return;
    if (w) { w.textContent = rangeWords(f.value, t.value); w.classList.toggle('bad', !!(f.value && t.value && f.value > t.value)); }
    var k = presetOf(f.value, t.value) || 'custom';
    document.querySelectorAll('#inv-backdrop [data-range]').forEach(function (b) { b.classList.toggle('on', b.dataset.range === k); });
  }

  /* Jump to the Invoices list with a fresh set of filters (from the pop-up or anywhere else). */
  function openListWith(filters) {
    closeModal();
    var apply = function () { var keep = { sort: state.filters.sort, dir: state.filters.dir }; state.filters = Object.assign(blankFilters(), keep, filters || {}); state.listPage = 0; go('invoices'); };
    if (!document.getElementById('inv-root') || !document.getElementById('view-invoicing').classList.contains('active')) return switchToInvoicing(apply);
    apply();
  }

  /* Prepare selected period (7 Dec 2026): draft the period in the background and land on
     the Invoices list showing that period's sessions; the list refreshes when the run ends. */
  async function preparePeriod(btn) {
    var from = document.getElementById('inv-run-from').value, to = document.getElementById('inv-run-to').value;
    var prac = document.getElementById('inv-run-prac').value;
    var out = document.getElementById('inv-run-result');
    if (!from || !to || from > to) { out.innerHTML = '<div class="inv-error" role="alert">Choose a start and an end date, with the start first.</div>'; return; }
    btn.disabled = true; btn.textContent = 'Starting…';
    try {
      var j = await post('/runs', { from: from, to: to, practitionerId: prac || null, background: true });
      state.preparing = { from: from, to: to, jobId: j.jobId };
      openListWith({ sessionFrom: from, sessionTo: to, practitionerId: prac || '' });
      watchJob(j.jobId, null);
    } catch (e) {
      out.innerHTML = '<div class="inv-error" role="alert">' + esc(e.message) + '</div>';
      btn.disabled = false; btn.textContent = 'Prepare selected period';
    }
  }

  async function runInvoicing(btn) {
    var from = document.getElementById('inv-run-from').value, to = document.getElementById('inv-run-to').value;
    var prac = document.getElementById('inv-run-prac').value;
    var out = document.getElementById('inv-run-result');
    btn.disabled = true; btn.textContent = 'Working…';
    out.innerHTML = '<div class="inv-progress-line"><span class="inv-spin" aria-hidden="true"></span><span id="inv-run-stage">Starting…</span></div><div class="inv-dim">This runs in the background — you can close this and keep working. Drafts appear as soon as it finishes.</div>';
    try {
      var j = await post('/runs', { from: from, to: to, practitionerId: prac || null, background: true });
      watchJob(j.jobId, { out: out, btn: btn, from: from, to: to });
    } catch (e) {
      out.innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>';
      btn.disabled = false; btn.textContent = 'Prepare selected period';
    }
  }

  /** Poll a background run; draw its stage, then its summary (if the pop-up is still open). */
  function watchJob(jobId, ui) {
    var tries = 0;
    (function poll() {
      get('/runs/jobs/' + encodeURIComponent(jobId)).then(function (j) {
        var stage = document.getElementById('inv-run-stage');
        if (stage) stage.textContent = j.stage + '…';
        if (j.state === 'RUNNING') { tries++; setTimeout(poll, tries < 10 ? 1000 : 2000); return; }
        if (state.preparing && state.preparing.jobId === jobId) { state.preparing = null; var pn = document.getElementById('inv-prep-note'); if (pn) pn.remove(); }
        loadOverview();
        if (state.section === 'invoices' && !state.invoiceId) loadInvoiceList();
        if (state.invoiceId) refreshDetail();
        if (j.state === 'FAILED') {
          if (ui && document.body.contains(ui.out)) { ui.out.innerHTML = '<div class="inv-error">' + esc(j.error) + '</div>'; ui.btn.disabled = false; ui.btn.textContent = 'Prepare selected period'; }
          else toast('Drafts not finished', j.error);
          return;
        }
        // Items the job raised or closed (e.g. an address that now needs a zone) show at once (audit B5).
        refreshAttention();
        var s = (j.result && j.result.summary) || {};
        if (ui && document.body.contains(ui.out)) renderRunSummary(s, ui.from, ui.to, ui.out);
        else toast('Drafts ready', (s.invoicesCreated || 0) + ' new, ' + (s.invoicesUpdated || 0) + ' updated' + (s.itemsNeedAttention ? ' · ' + s.itemsNeedAttention + ' need attention' : ''));
      }).catch(function (e) {
        if (e.status === 404) { if (ui && document.body.contains(ui.out)) ui.out.innerHTML = '<div class="inv-note">' + esc(e.message) + '</div>'; loadOverview(); return; }
        tries++; if (tries < 60) setTimeout(poll, 3000);
      });
    })();
  }

  function renderRunSummary(s, from, to, out) {
    if (s.beforeInvoicingStart) {
      out.innerHTML = '<div class="inv-note">Nothing to draft: ' + dmy(from) + ' – ' + dmy(to) + ' is before the invoicing start date (' + esc(dmy(s.invoicingStartsFrom)) + ').</div>';
      var b0 = document.getElementById('inv-run-go'); if (b0) { b0.disabled = false; b0.textContent = 'Prepare selected period'; }
      return;
    }
    var skipped = Object.keys(s.skipped || {}).reduce(function (a, k) { return a + s.skipped[k]; }, 0);
    out.innerHTML = '<div class="inv-ok">Drafts ready for ' + dmy(from) + ' – ' + dmy(to) + '.</div>' +
      (s.invoicingStartsFrom ? '<div class="inv-dim">Work before ' + esc(dmy(s.invoicingStartsFrom)) + ' (the invoicing start date) was left out.</div>' : '') +
      '<div class="inv-summary">' +
      '<div><b>' + (s.invoicesCreated || 0) + '</b><span>invoices created</span></div>' +
      '<div><b>' + (s.invoicesUpdated || 0) + '</b><span>drafts updated</span></div>' +
      '<div><b>' + (s.sessionsIncluded || 0) + '</b><span>sessions included</span></div>' +
      '<div><b>' + (s.nf2fIncluded || 0) + '</b><span>case noting / non-face-to-face / reports</span></div>' +
      '<div><b>' + (s.travelAllocations || 0) + '</b><span>travel allocations</span></div>' +
      '<div><b>' + (s.sploseActivitiesIncluded || 0) + '</b><span>Splose support activities</span></div>' +
      '<div><b>' + ((s.alreadyInvoiced || 0) + (s.invoicedInSplose || 0)) + '</b><span>skipped — already invoiced</span></div>' +
      '<div><b>' + skipped + '</b><span>not billable (cancelled, DNA, future…)</span></div>' +
      '<div><b>' + (s.itemsNeedAttention || 0) + '</b><span>items need attention</span></div>' +
      (s.warnings ? '<div><b>' + s.warnings + '</b><span>to check (case noting, reports, travel)</span></div>' : '') +
      '<div><b>' + aud(s.total) + '</b><span>value of touched drafts</span></div></div>';
    var btn = document.getElementById('inv-run-go'); if (btn) { btn.disabled = false; btn.textContent = 'Prepare selected period'; }
    var foot = document.getElementById('inv-modal-foot');
    if (foot) foot.innerHTML = '<button class="btn" data-inv="close-modal">Close</button>' + (s.itemsNeedAttention ? '<button class="btn" data-inv="goto" data-sec="attention">Needs attention (' + s.itemsNeedAttention + ')</button>' : '') + '<button class="btn" data-inv="goto-all">Open all invoices</button><button class="btn primary" data-inv="goto-period" data-from="' + esc(from) + '" data-to="' + esc(to) + '">Open this period</button>';
  }

  // ── Needs attention ──────────────────────────────────────────────────────
  /* Who an item is about: the client's name, else the name the event or the
     message gives (Splose ids only as a last resort). */
  function attnWho(i) {
    if (i.client_name) return i.client_name;
    var t = String(i.event_title || '');
    var m = t.match(/[—–-]\s*([^—–-]+)$/);
    if (m && i.client_id) return m[1].trim();
    var mm = String(i.message || '').match(/^(?:.*?\bfor )?([A-Z][a-z'’-]+(?: [A-Z][a-z'’-]+)+)/);
    if (mm && i.client_id) return mm[1];
    return i.client_id ? 'Client ' + i.client_id : (i.practitioner_name || '');
  }
  function attnDay(ymd) {
    if (!ymd) return 'About the client — affects all their invoices';   // client items: payer, NDIS number, zone (6 Dec 2026)
    var p = String(ymd).slice(0, 10).split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2])).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  function attnTime(iso) {
    var d = new Date(iso); if (isNaN(d)) return '';
    return d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' });
  }
  /* A card's own buttons: Go to invoice. A click on the card opens the calendar
     beside the list and unfolds the fix inside the card (6 Dec 2026). */
  function attnActions(i) {
    var t = i.fix_target || {};
    var fix = '';   // the fix opens inside the card when it is clicked (6 Dec 2026)
    void t;
    var go = i.invoice_id ? '<button class="btn inv-attn-goto" data-inv="attn-goto" data-id="' + esc(i.id) + '" title="Open ' + esc(i.invoice_number || 'the invoice') + ' beside the calendar">Go to invoice</button>' : '';
    return (fix || go) ? '<span class="inv-attn-acts">' + fix + go + '</span>' : '';
  }
  // Cards grouped by day (owner, 4 Dec 2026): the item and who it is about on
  // one line with Dismiss, the message full width beneath, then its event. The
  // whole card opens the item — its event slides in on the calendar beside the
  // list (wide screens), or its fix opens. Fixes are picked up within seconds.
  async function renderAttention(el, pre) {
    var r = pre || await get('/issues');
    if (!r.issues.length) { el.innerHTML = '<div class="inv-panel inv-empty">Nothing needs attention. 🎉</div>'; return; }
    var days = [], byDay = {};
    r.issues.slice().sort(function (a, b) {
      return String(b.service_date || '').localeCompare(String(a.service_date || '')) || (a.severity === b.severity ? 0 : a.severity === 'BLOCKING' ? -1 : 1);
    }).forEach(function (i) {
      var k = String(i.service_date || '').slice(0, 10);
      if (!byDay[k]) { byDay[k] = []; days.push(k); }
      byDay[k].push(i);
    });
    el.innerHTML = '<div class="inv-attn-list">' + days.map(function (k) {
      var list = byDay[k];
      return '<section class="inv-attn-day" data-day="' + esc(k) + '"><h3 class="inv-attn-dayhead">' + esc(attnDay(k)) + '<span class="inv-dim"> · ' + list.length + ' item' + (list.length === 1 ? '' : 's') + '</span></h3>' +
        list.map(function (i) {
          state.issueCache[i.id] = i;
          var ev = i.event_title ? esc(i.event_title) + (i.event_start ? ' · ' + esc(attnTime(i.event_start)) : '') : '';
          return '<div class="inv-attn-row inv-attn-card ' + (i.severity === 'BLOCKING' ? 'blocking' : 'warning') + '" data-inv="attn-row" data-id="' + esc(i.id) + '" data-event="' + esc(i.event_id || '') + '" tabindex="0" role="button" aria-expanded="false" aria-label="' + esc(i.label + ': ' + i.message) + '">' +
            '<div class="inv-attn-top"><span class="inv-pill ' + esc(i.severity) + '">' + esc(i.label) + '</span>' +
              '<span class="inv-attn-who">' + esc(attnWho(i)) + '</span>' +
              attnActions(i) +
              (needsOwner(i) ? '' : '<button class="btn inv-dismiss" data-inv="dismiss" data-id="' + esc(i.id) + '">Dismiss</button>') + '</div>' +
            '<div class="inv-attn-msg">' + esc(i.message) + '</div>' +
            ((ev || i.invoice_number) ? '<div class="inv-attn-meta">' + (ev ? '<span class="inv-attn-ev">' + ev + '</span>' : '') + (i.invoice_number ? '<span>Invoice ' + esc(i.invoice_number) + '</span>' : '') + '</div>' : '') +
          '</div>';
        }).join('') + '</section>';
    }).join('') + '</div>';
    if (split.active()) split.markAttention();
  }

  // ── Client billing profiles ──────────────────────────────────────────────
  async function renderClients(el) {
    el.innerHTML = '<div class="inv-filters"><input type="search" id="inv-cl-q" placeholder="Search client, NDIS number, plan manager" aria-label="Search clients"></div><div id="inv-cl-list">' + skel(5) + '</div>';
    await loadClients('');
  }
  async function loadClients(q) {
    var box = document.getElementById('inv-cl-list');
    var r = await get('/clients' + (q ? '?q=' + encodeURIComponent(q) : ''));
    if (!r.clients.length) { box.innerHTML = '<div class="inv-panel inv-empty">No billing profiles yet. They are created automatically the first time invoicing meets a client, or open one from an attention item.</div>'; return; }
    box.innerHTML = '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Participant</th><th>NDIS number</th><th>Management</th><th>Invoice to</th><th>MMM</th><th>Issues</th></tr></thead><tbody>' + r.clients.map(function (c) {
      var zone = c.mmm_manual_override ? 'MM' + c.mmm_manual_override + ' (override)' : (c.mmm_zone ? 'MM' + c.mmm_zone + (c.mmm_confidence === 'REVIEW' ? ' (review)' : '') : '—');
      return '<tr class="clickable" data-inv="open-client" data-client="' + esc(c.client_id) + '"><td><button type="button" class="inv-link" data-inv="open-client" data-client="' + esc(c.client_id) + '">' + esc(c.participant_name || c.client_id) + '</button></td>' +
        '<td>' + esc(c.ndis_number || '—') + '</td><td>' + esc(String(c.management_type || '—').replace(/_/g, ' ').toLowerCase()) + '</td><td>' + esc(c.payer_name || '—') + '</td>' +
        '<td>' + esc(zone) + '</td><td>' + (c.open_issues ? '<span class="inv-pill NEEDS_ATTENTION">' + c.open_issues + '</span>' : '') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  var clTimer = null;
  document.addEventListener('input', function (e) { if (e.target.id === 'inv-cl-q') { clearTimeout(clTimer); var v = e.target.value.trim(); clTimer = setTimeout(function () { loadClients(v); }, 250); } });

  function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (String(cur || '') === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>'; }

  var PAYER_TYPE_LABEL = { PLAN_MANAGER: 'Plan manager', PARTICIPANT: 'Participant', NOMINEE: 'Nominee', OTHER: 'Other' };
  function payerHistoryHtml(h) {
    if (!h || !h.length) return '<div class="inv-panel" style="margin-top:12px"><h3>Invoice history</h3><div class="inv-dim">No invoices on record for this client yet, so there is nobody to remember. Choose or enter the payer above; it is remembered from then on.</div></div>';
    return '<div class="inv-panel" style="margin-top:12px"><h3>Invoice history</h3><div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Sent to</th><th>Type</th><th class="num">Invoices</th><th>Latest</th></tr></thead><tbody>' +
      h.map(function (x) { return '<tr><td>' + esc(x.name) + (x.email ? '<div class="inv-dim">' + esc(x.email) + '</div>' : '') + '</td><td>' + esc(PAYER_TYPE_LABEL[x.payer_type] || x.payer_type) + '</td><td class="num">' + x.invoices + '</td><td>' + esc(x.last_invoice_number || '—') + ' · ' + dmy(x.last_issue_date) + ' (' + (x.last_source === 'OPAL' ? 'Opal' : 'Splose') + ')</td></tr>'; }).join('') +
      '</tbody></table></div></div>';
  }

  async function openClient(clientId) {
    var bd = modal('Client billing profile', skel(8), null, { wide: true });
    try {
      var both = await Promise.all([get('/clients/' + encodeURIComponent(clientId)), get('/payers').catch(function () { return { payers: [] }; })]);
      var r = both[0], payers = both[1].payers;
      state.payerList = payers;
      var p = r.profile;
      var zone = r.effectiveMmm ? 'MM' + r.effectiveMmm : 'Unresolved';
      var mmmInfo = p.mmm_manual_override
        ? 'Manual override MM' + p.mmm_manual_override + ' — “' + esc(p.mmm_override_reason || '') + '” (computed: ' + (p.mmm_zone ? 'MM' + p.mmm_zone : '—') + ')'
        : (p.mmm_zone ? 'MM' + p.mmm_zone + ' from ' + esc(p.mmm_dataset_version || 'dataset') + (p.mmm_confidence === 'REVIEW' ? ' — <b>needs confirmation</b> (' + esc(String(p.mmm_review_reason || '').replace(/_/g, ' ')) + ')' : '') + ' · checked ' + dt(p.mmm_checked_at)
          : 'Not classified' + (p.mmm_review_reason ? ' (' + esc(String(p.mmm_review_reason).replace(/_/g, ' ')) + ')' : '') + '.');
      document.getElementById('inv-modal-body').innerHTML =
        '<div class="inv-note"><b>Effective MMM: ' + esc(zone) + '</b><br>' + mmmInfo + (r.mmmDataset ? '<br><span class="inv-dim">Dataset: ' + esc(r.mmmDataset.version) + ' — ' + esc(r.mmmDataset.source) + '</span>' : '<br><span class="inv-dim">No MMM dataset is loaded on this server — set a manual zone or import the dataset (see docs).</span>') + '</div>' +
        '<form class="inv-form" id="inv-client-form">' +
        '<label>Participant name<input name="participantName" value="' + esc(p.participant_name || '') + '"></label>' +
        '<label>NDIS number<input name="ndisNumber" inputmode="numeric" maxlength="9" value="' + esc(p.ndis_number || '') + '"></label>' +
        // Early intervention by age (owner, 7 Dec 2026): aged 9 or under on the session date bills the Early Childhood codes.
        '<label>Date of birth<input type="date" name="dateOfBirth" max="' + new Date().toISOString().slice(0, 10) + '" value="' + esc(String(p.date_of_birth || '').slice(0, 10)) + '">' +
          '<span class="inv-dim">' + (p.date_of_birth ? (p.date_of_birth_source === 'SPLOSE' ? 'From Splose. ' : '') + 'Aged 9 or under on a session’s date bills the early intervention codes.' : 'Not recorded — their invoices are held until it is entered.') + '</span></label>' +
        '<label>Plan start<input type="date" name="planStart" value="' + esc((p.plan_start || '').slice(0, 10)) + '"></label>' +
        '<label>Plan end<input type="date" name="planEnd" value="' + esc((p.plan_end || '').slice(0, 10)) + '"></label>' +
        '<label>Management type<select name="managementType">' + opt('', '—', p.management_type) + opt('PLAN_MANAGED', 'Plan managed', p.management_type) + opt('SELF_MANAGED', 'Self managed', p.management_type) + opt('NDIA_MANAGED', 'NDIA (agency) managed', p.management_type) + opt('OTHER', 'Other / private', p.management_type) + '</select></label>' +
        '<label class="wide">Choose a payer from the directory<select id="inv-payer-pick" aria-describedby="inv-payer-pick-hint"><option value="">— or type a new payer below —</option>' +
          (payers || []).map(function (y) { return '<option value="' + esc(y.id) + '"' + (y.id === p.payer_id ? ' selected' : '') + '>' + esc(y.name) + ' · ' + esc(PAYER_TYPE_LABEL[y.payer_type] || y.payer_type) + (y.email ? ' · ' + esc(y.email) : ' · no email') + '</option>'; }).join('') +
          '</select><span class="inv-dim" id="inv-payer-pick-hint">A payer typed in for the first time is added to the directory and remembered for this client\'s later invoices.</span><input type="hidden" name="payerId" value="' + esc(p.payer_id || '') + '"></label>' +
        '<label>Payer type<select name="payerType">' + opt('', '—', p.payer_type) + opt('PLAN_MANAGER', 'Plan manager', p.payer_type) + opt('PARTICIPANT', 'Participant', p.payer_type) + opt('NOMINEE', 'Nominee', p.payer_type) + opt('OTHER', 'Other', p.payer_type) + '</select></label>' +
        '<label>Invoice to (plan manager / payer)<input name="payerName" value="' + esc(p.payer_name || '') + '">' + (p.payer_source_detail ? '<span class="inv-dim">From ' + esc(p.payer_source_detail) + '</span>' : '') + '</label>' +
        '<label>Payer email<input type="email" name="payerEmail" value="' + esc(p.payer_email || '') + '"></label>' +
        '<label>Payer reference<input name="payerReference" value="' + esc(p.payer_reference || '') + '"></label>' +
        '<label class="wide">Client service address (used for MMM)<input name="serviceAddress" value="' + esc(p.service_address || '') + '"></label>' +
        '<label class="wide">Payer billing address<textarea name="payerAddress">' + esc(p.payer_address || '') + '</textarea></label>' +
        '<label class="wide">Participant billing address<textarea name="participantBillingAddress">' + esc(p.participant_billing_address || '') + '</textarea></label>' +
        '<label class="wide">Billing notes<textarea name="billingNotes">' + esc(p.billing_notes || '') + '</textarea></label>' +
        '</form><div id="inv-client-msg"></div>' +
        payerHistoryHtml(r.payerHistory) +
        '<div class="inv-panel" style="margin-top:12px"><h3>MMM override</h3><div class="inv-field-row"><select id="inv-mmm-zone"><option value="">No override</option>' + [1, 2, 3, 4, 5, 6, 7].map(function (z) { return opt(z, 'MM' + z, p.mmm_manual_override); }).join('') + '</select>' +
        '<input id="inv-mmm-reason" placeholder="Reason (required)" style="flex:1;min-width:200px"><button class="btn" type="button" data-inv="mmm-override" data-client="' + esc(clientId) + '">Save override</button><button class="btn" type="button" data-inv="mmm-refresh" data-client="' + esc(clientId) + '">Re-check address</button></div></div>';
      document.getElementById('inv-modal-body').insertAdjacentHTML('afterend', '<footer id="inv-modal-foot"><button class="btn" data-inv="import-splose" data-client="' + esc(clientId) + '">Fill blanks from Splose</button><button class="btn" data-inv="close-modal">Close</button><button class="btn primary" data-inv="save-client" data-client="' + esc(clientId) + '">Save profile</button></footer>');
    } catch (e) { denied(document.getElementById('inv-modal-body'), e); }
    return bd;
  }

  async function saveClient(clientId) {
    var form = document.getElementById('inv-client-form');
    var body = {};
    Array.prototype.forEach.call(form.elements, function (el) { if (el.name) body[el.name] = el.value.trim() === '' ? null : el.value.trim(); });
    var msg = document.getElementById('inv-client-msg');
    try {
      var r = await put('/clients/' + encodeURIComponent(clientId), body);
      var dn = Number(r.draftsUpdated) || 0;
      msg.innerHTML = '<div class="inv-ok">Saved. Effective MMM: ' + (r.effectiveMmm ? 'MM' + r.effectiveMmm : 'unresolved') + '.'
        + (dn ? ' ' + dn + ' open draft' + (dn === 1 ? '' : 's') + ' now carr' + (dn === 1 ? 'ies' : 'y') + ' the new payer and NDIS details.' : '')
        + (r.job ? ' Their drafts are being updated for the new date of birth.' : '')
        + ' A changed address or zone is priced on the next Sync now.</div>';
      if (r.job) watchJob(r.job.jobId, null);
      loadOverview();
    } catch (e) { msg.innerHTML = '<div class="inv-error" role="alert">' + esc(e.message) + '</div>'; }
    // The answer sits at the end of a long form: bring it into view.
    if (msg.scrollIntoView) msg.scrollIntoView({ block: 'center' });
  }

  // ── Payer directory ──────────────────────────────────────────────────────
  async function renderPayers(el) {
    el.innerHTML = '<div class="inv-note">Everyone invoices have gone to: plan managers, participants and nominees. Filled from every Splose invoice (on each invoicing run, or now with the button), and from each invoice Opal finalises. A client with no payer gets the payer of their latest invoice here; a new client is given one by choosing it on their billing profile.</div>' +
      '<div class="inv-filters"><input type="search" id="inv-py-q" placeholder="Search payer name or email" aria-label="Search payers">' +
      '<button class="btn" type="button" data-inv="payers-import">Import all Splose invoices</button><button class="btn primary" type="button" data-inv="payer-new">Add payer</button></div>' +
      '<div id="inv-py-msg"></div><div id="inv-py-list">' + skel(5) + '</div>';
    await loadPayers('');
  }
  async function loadPayers(q) {
    var box = document.getElementById('inv-py-list');
    var r = await get('/payers' + (q ? '?q=' + encodeURIComponent(q) : ''));
    state.payerList = r.payers;
    if (!r.payers.length) { box.innerHTML = '<div class="inv-panel inv-empty">' + (q ? 'No payer matches.' : 'The directory is empty. Import the Splose invoices, or add a payer.') + '</div>'; return; }
    box.innerHTML = '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Payer</th><th>Type</th><th>Email</th><th class="num">Clients</th><th class="num">Invoices</th><th>Last invoiced</th><th>Source</th></tr></thead><tbody>' + r.payers.map(function (y) {
      return '<tr class="clickable" data-inv="payer-edit" data-id="' + esc(y.id) + '"><td><button type="button" class="inv-link" data-inv="payer-edit" data-id="' + esc(y.id) + '">' + esc(y.name) + '</button></td>' +
        '<td>' + esc(PAYER_TYPE_LABEL[y.payer_type] || y.payer_type) + '</td><td>' + (y.email ? esc(y.email) : '<span class="inv-pill NEEDS_ATTENTION">No email</span>') + '</td>' +
        '<td class="num">' + Math.max(y.linked_clients, y.history_clients) + '</td><td class="num">' + y.invoices + '</td><td>' + dmy(y.last_issue_date) + '</td>' +
        '<td>' + (y.source === 'SPLOSE_IMPORT' ? 'Splose' : 'Added in Opal') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  var pyTimer = null;
  document.addEventListener('input', function (e) { if (e.target.id === 'inv-py-q') { clearTimeout(pyTimer); var v = e.target.value.trim(); pyTimer = setTimeout(function () { loadPayers(v); }, 250); } });
  function openPayer(id) {
    var y = id ? (state.payerList || []).find(function (x) { return x.id === id; }) : null;
    var t = y ? y.payer_type : 'PLAN_MANAGER';
    modal(y ? 'Payer' : 'Add payer', '<form class="inv-form" id="inv-payer-form">' +
      '<label>Name<input name="name" required value="' + esc(y ? y.name : '') + '"></label>' +
      '<label>Type<select name="payerType">' + ['PLAN_MANAGER', 'PARTICIPANT', 'NOMINEE', 'OTHER'].map(function (k) { return opt(k, PAYER_TYPE_LABEL[k], t); }).join('') + '</select></label>' +
      '<label>Invoice email<input type="email" name="email" value="' + esc(y && y.email ? y.email : '') + '"></label>' +
      '<label>Reference<input name="reference" value="' + esc(y && y.reference ? y.reference : '') + '"></label>' +
      '<label class="wide">Billing address<textarea name="address">' + esc(y && y.address ? y.address : '') + '</textarea></label>' +
      (y ? '<label class="wide"><span><input type="checkbox" name="archived"' + (y.archived ? ' checked' : '') + '> Archived (no longer offered for new clients)</span></label>' : '') +
      '</form>' + (y ? '<div class="inv-note">Changes apply to every client whose profile uses this payer (' + y.linked_clients + ') and to their drafts on the next run. Finalised invoices keep the details they were sent with.</div>' : '') +
      '<div id="inv-payer-msg"></div>',
      '<button class="btn" data-inv="close-modal">Close</button><button class="btn primary" data-inv="payer-save"' + (y ? ' data-id="' + esc(y.id) + '"' : '') + '>Save payer</button>');
  }
  async function savePayer(id) {
    var f = document.getElementById('inv-payer-form'), b = {};
    Array.prototype.forEach.call(f.elements, function (el) { if (!el.name) return; b[el.name] = el.type === 'checkbox' ? el.checked : (el.value.trim() || null); });
    try {
      if (id) await put('/payers/' + id, b); else await post('/payers', b);
      closeModal(); toast('Payer saved'); if (state.section === 'payers') loadPayers((document.getElementById('inv-py-q') || {}).value || '');
    } catch (e) { document.getElementById('inv-payer-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
  }
  // Choosing a directory payer fills the payer fields; editing the name afterwards makes it a new payer.
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'inv-payer-pick') return;
    var form = document.getElementById('inv-client-form');
    var y = (state.payerList || []).find(function (x) { return x.id === e.target.value; });
    form.elements.payerId.value = y ? y.id : '';
    form.dataset.pickedFrom = y ? y.id : '';
    if (!y) return;
    form.elements.payerType.value = y.payer_type; form.elements.payerName.value = y.name;
    form.elements.payerEmail.value = y.email || ''; form.elements.payerReference.value = y.reference || ''; form.elements.payerAddress.value = y.address || '';
  });
  document.addEventListener('input', function (e) {
    var form = document.getElementById('inv-client-form');
    if (!form || e.target.form !== form || e.target.name !== 'payerName') return;
    form.elements.payerId.value = ''; var pick = document.getElementById('inv-payer-pick'); if (pick) pick.value = '';
    // A new name is a new payer: the picked payer's contact details must not carry over to it.
    if (form.dataset.pickedFrom) {
      form.dataset.pickedFrom = '';
      form.elements.payerEmail.value = ''; form.elements.payerReference.value = ''; form.elements.payerAddress.value = '';
    }
  });

  // ── Runs ─────────────────────────────────────────────────────────────────
  async function renderRuns(el) {
    var r = await get('/runs');
    if (!r.runs.length) { el.innerHTML = '<div class="inv-panel inv-empty">No invoicing runs yet.</div>'; return; }
    el.innerHTML = '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>When</th><th>Type</th><th>Period</th><th>By</th><th class="num">Created</th><th class="num">Updated</th><th class="num">Sessions</th><th class="num">Travel</th><th class="num">Attention</th><th class="num">Already invoiced</th></tr></thead><tbody>' + r.runs.map(function (x) {
      var s = x.summary || {};
      return '<tr><td>' + dt(x.created_at) + '</td><td>' + esc(x.kind === 'TRIP' ? 'Trip: ' + (x.trip_name || '') : x.kind.toLowerCase()) + '</td><td>' + dmy(x.period_start) + ' – ' + dmy(x.period_end) + '</td><td>' + esc(x.created_by || '—') + '</td>' +
        '<td class="num">' + (s.invoicesCreated || 0) + '</td><td class="num">' + (s.invoicesUpdated || 0) + '</td><td class="num">' + (s.sessionsIncluded || 0) + '</td><td class="num">' + (s.travelAllocations || 0) + '</td><td class="num">' + (s.itemsNeedAttention || 0) + '</td><td class="num">' + (s.alreadyInvoiced || 0) + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  }

  // ── Trips ────────────────────────────────────────────────────────────────
  async function renderTrips(el) {
    if (state.tripId) return renderTripDetail(el, state.tripId);
    var r = await get('/trips');
    var head = '<div class="inv-field-row" style="margin-top:0"><button class="btn primary" data-inv="new-trip">New trip</button><span class="inv-dim">Rural and remote service trips: sessions, travel and shared operating costs invoiced together.</span></div>';
    if (!r.trips.length) { el.innerHTML = head + '<div class="inv-panel inv-empty">No trips yet.</div>'; return; }
    el.innerHTML = head + '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Trip</th><th>Location</th><th>Dates</th><th>Practitioner</th><th class="num">Clients</th><th class="num">Sessions invoiced</th><th class="num">Eligible shared costs</th><th class="num">Allocated</th><th>Status</th></tr></thead><tbody>' + r.trips.map(function (t) {
      return '<tr class="clickable" data-inv="open-trip" data-id="' + esc(t.id) + '"><td><button type="button" class="inv-link" data-inv="open-trip" data-id="' + esc(t.id) + '">' + esc(t.name) + '</button></td><td>' + esc(t.destination || '—') + (t.mmm_context ? ' <span class="inv-pill mmm">MM' + t.mmm_context + '</span>' : '') + '</td>' +
        '<td>' + dmy(t.start_date && String(t.start_date).slice(0, 10)) + ' – ' + dmy(t.end_date && String(t.end_date).slice(0, 10)) + '</td><td>' + esc(t.practitioner_names || '—') + '</td><td class="num">' + t.client_count + '</td><td class="num">' + t.invoiced_sessions + '</td>' +
        '<td class="num">' + money(t.eligible_costs) + '</td><td class="num">' + money(t.allocated) + '</td><td><span class="inv-pill">' + esc(t.status.replace(/_/g, ' ').toLowerCase()) + '</span></td></tr>';
    }).join('') + '</tbody></table></div>';
  }

  function tripForm(t) {
    t = t || {};
    var sel = (t.practitioners || []).map(function (p) { return p.user_id; });
    return '<form class="inv-form" id="inv-trip-form">' +
      '<label class="wide">Trip name<input name="name" required value="' + esc(t.name || '') + '" placeholder="East Kimberley – October 2026"></label>' +
      '<label>Destination<input name="destination" value="' + esc(t.destination || '') + '" placeholder="Kununurra / Derby"></label>' +
      '<label>MMM context<select name="mmmContext">' + opt('', '—', t.mmm_context) + [1, 2, 3, 4, 5, 6, 7].map(function (z) { return opt(z, 'MM' + z, t.mmm_context); }).join('') + '</select></label>' +
      '<label>Start date<input type="date" name="startDate" required value="' + esc(t.start_date ? String(t.start_date).slice(0, 10) : '') + '"></label>' +
      '<label>End date<input type="date" name="endDate" required value="' + esc(t.end_date ? String(t.end_date).slice(0, 10) : '') + '"></label>' +
      '<label>Allocation method<select name="allocationMethod">' + opt('EQUAL_PER_CLIENT', 'Equal per unique client', t.allocation_method) + opt('PER_SESSION', 'Per billable session', t.allocation_method) + opt('MANUAL_WEIGHTED', 'Manual weighted', t.allocation_method) + '</select></label>' +
      (t.id ? '<label>Status<select name="status">' + ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CLOSED'].map(function (s) { return opt(s, s.replace('_', ' ').toLowerCase(), t.status); }).join('') + '</select></label>' : '') +
      '<label class="wide">Practitioner(s)<select name="practitionerIds" multiple size="4">' + state.practitioners.map(function (p) { return '<option value="' + esc(p.id) + '"' + (sel.indexOf(p.id) >= 0 ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>Trip travel hours (flying + driving)<input type="number" min="0" max="500" step="0.25" name="travelHours" value="' + esc(t.travel_hours == null ? '' : t.travel_hours) + '" title="MMM6–7: the whole trip\'s travel, divided by the clients seen on the trip. Blank = worked out day by day from the calendar."></label>' +
      '<label class="wide">Travel route information<textarea name="routeNotes">' + esc(t.route_notes || '') + '</textarea></label>' +
      '<label class="wide">Notes<textarea name="notes">' + esc(t.notes || '') + '</textarea></label></form><div id="inv-trip-msg"></div>';
  }
  function readTripForm() {
    var f = document.getElementById('inv-trip-form');
    var b = {};
    Array.prototype.forEach.call(f.elements, function (el) {
      if (!el.name) return;
      if (el.name === 'practitionerIds') b.practitionerIds = Array.prototype.filter.call(el.options, function (o) { return o.selected; }).map(function (o) { return o.value; });
      else b[el.name] = el.value === '' ? null : el.value;
    });
    return b;
  }

  async function openNewTrip() {
    if (!state.practitioners.length) { try { state.practitioners = (await get('/practitioners')).practitioners; } catch (_) { /* shown by the form */ } }
    modal('Invoice a trip — new trip', tripForm(null), '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="create-trip">Create trip</button>', { wide: true });
  }

  var TRIP_TABS = [['overview', 'Overview'], ['sessions', 'Sessions'], ['clients', 'Clients'], ['travel', 'Travel'], ['costs', 'Costs'], ['allocations', 'Allocations'], ['invoices', 'Invoices'], ['documents', 'Documents']];
  var COST_CATS = ['FLIGHTS', 'ACCOMMODATION', 'CAR_HIRE', 'FUEL', 'TAXI_RIDESHARE', 'PARKING', 'BAGGAGE', 'REMOTE_TRAVEL', 'OTHER'];
  var MODE_LABEL = { UNCLASSIFIED: 'Not classified', SHARED_BILLABLE: 'Shared billable trip cost', NON_BILLABLE: 'Business / non-billable' };

  async function renderTripDetail(el, id) {
    el.innerHTML = skel(10);
    var d = await get('/trips/' + encodeURIComponent(id));
    state.tripData = d;
    var t = d.trip, a = d.allocationPreview.totals;
    var head = '<div class="inv-detail-head"><h2 style="font-size:22px">' + esc(t.name) + ' <span class="inv-pill">' + esc(t.status.toLowerCase().replace('_', ' ')) + '</span></h2><div class="inv-actions">' +
      '<button class="btn" data-inv="trips-back">← All trips</button><button class="btn" data-inv="edit-trip" data-id="' + esc(t.id) + '">Edit trip</button>' +
      '<button class="btn primary" data-inv="gen-trip" data-id="' + esc(t.id) + '">Generate Trip Invoices</button></div></div>' +
      '<div class="inv-dim" style="margin:-8px 0 10px">' + esc(t.destination || '') + ' · ' + dmy(String(t.start_date).slice(0, 10)) + ' – ' + dmy(String(t.end_date).slice(0, 10)) + ' · ' + esc((t.practitioners || []).map(function (p) { return p.name; }).join(', ') || 'no practitioner') + ' · ' + d.clients.filter(function (c) { return c.included; }).length + ' clients</div>' +
      (d.allocationPreview.unclassifiedCount ? '<div class="inv-warn">' + d.allocationPreview.unclassifiedCount + ' cost(s) are not classified yet. Mark each as shared billable or business / non-billable before trip costs can be allocated.</div>' : '') +
      '<div class="inv-tabs" role="tablist">' + TRIP_TABS.map(function (x) { return '<button type="button" role="tab" data-inv="trip-tab" data-tab="' + x[0] + '" class="' + (state.tripTab === x[0] ? 'on' : '') + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>';
    var recon = '<div class="inv-recon">' +
      '<div><b>' + aud(a.totalCosts) + '</b><span>Total trip costs</span></div><div><b>' + aud(a.nonBillableCosts) + '</b><span>Non-billable</span></div>' +
      '<div><b>' + aud(a.unclassifiedCosts) + '</b><span>Not classified</span></div><div><b>' + aud(a.eligibleSharedCosts) + '</b><span>Eligible shared costs</span></div>' +
      '<div><b>' + a.clientCount + '</b><span>Participating clients</span></div><div><b>' + aud(a.allocated) + '</b><span>Allocated</span></div><div><b>' + aud(a.unallocated) + '</b><span>Remaining / unallocated</span></div></div>';
    var body = '';
    var tab = state.tripTab;
    if (tab === 'overview') {
      body = '<div class="inv-panel"><h3>Cost reconciliation</h3>' + recon + '</div>' +
        '<div class="inv-panel"><h3>Summary</h3><div class="inv-kv"><div class="k">Allocation method</div><div>' + esc(String(t.allocation_method).replace(/_/g, ' ').toLowerCase()) + '</div>' +
        '<div class="k">Sessions in window</div><div>' + d.sessions.length + ' (' + d.sessions.filter(function (s) { return s.invoice; }).length + ' invoiced)</div>' +
        '<div class="k">Invoices</div><div>' + d.invoices.length + '</div>' +
        '<div class="k">MMM context</div><div>' + (t.mmm_context ? 'MM' + t.mmm_context : '—') + ' <span class="inv-dim">(each client is still priced from their own MMM)</span></div>' +
        (t.route_notes ? '<div class="k">Route</div><div>' + esc(t.route_notes) + '</div>' : '') + (t.notes ? '<div class="k">Notes</div><div>' + esc(t.notes) + '</div>' : '') + '</div></div>';
    } else if (tab === 'sessions') {
      body = d.sessions.length ? '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Date</th><th>Client</th><th>Practitioner</th><th>Location</th><th>Status</th><th>Invoice</th></tr></thead><tbody>' + d.sessions.map(function (s) {
        return '<tr><td>' + dmy(s.date) + ' ' + new Date(s.start).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) + '</td><td>' + esc(s.clientName || '—') + '</td><td>' + esc(s.practitioner) + '</td><td>' + esc(s.location || '—') + '</td>' +
          '<td>' + esc(s.attendance ? s.attendance.replace(/_/g, ' ').toLowerCase() : s.status) + '</td><td>' + (s.invoice ? '<button class="inv-link" data-inv="open" data-id="' + esc(s.invoice.invoice_id) + '">' + esc(s.invoice.invoice_number) + '</button>' : '<span class="inv-dim">not invoiced</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="inv-panel inv-empty">No calendar sessions for the trip\'s practitioners in these dates.</div>';
    } else if (tab === 'clients') {
      body = '<div class="inv-field-row" style="margin-top:0"><input id="inv-trip-add-client" placeholder="Splose client id to add manually"><button class="btn" data-inv="trip-add-client" data-id="' + esc(t.id) + '">Add client</button></div>' +
        '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Client</th><th>NDIS</th><th>Invoice to</th><th>MMM</th><th>Included</th><th class="num">Weight</th><th></th></tr></thead><tbody>' + d.clients.map(function (c) {
          return '<tr><td>' + esc(c.client_name || c.client_id) + (c.added_manually ? ' <span class="inv-dim">(added)</span>' : '') + '</td><td>' + esc(c.ndis_number || '—') + '</td><td>' + esc(c.payer_name || '—') + '</td><td>' + (c.mmm_manual_override ? 'MM' + c.mmm_manual_override : (c.mmm_zone ? 'MM' + c.mmm_zone : '—')) + '</td>' +
            '<td>' + (c.included ? 'Yes' : 'No') + '</td><td class="num">' + esc(c.weight) + '</td><td><button class="btn btn-xs" data-inv="trip-client" data-id="' + esc(t.id) + '" data-client="' + esc(c.client_id) + '" data-included="' + (c.included ? '1' : '0') + '" data-weight="' + esc(c.weight) + '">Change</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    } else if (tab === 'travel') {
      body = d.travel.length ? '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Date</th><th>Client</th><th class="num">Day total</th><th class="num">Sessions</th><th class="num">Share</th><th class="num">Cap</th><th class="num">Claimable</th><th class="num">Labour</th><th class="num">Km</th><th class="num">Vehicle</th></tr></thead><tbody>' + d.travel.map(function (x) {
        return '<tr><td>' + dmy(x.service_date) + '</td><td>' + esc(x.client_id) + '</td><td class="num">' + esc(x.day_total_minutes) + ' min / ' + esc(x.day_total_km) + ' km</td><td class="num">' + x.sessions_in_day + '</td><td class="num">' + esc(x.allocated_minutes_before_cap) + '</td><td class="num">' + (x.cap_minutes == null ? 'none' : esc(x.cap_minutes)) + '</td><td class="num">' + esc(x.claimable_minutes) + '</td><td class="num">' + money(x.labour_amount) + '</td><td class="num">' + esc(x.allocated_km) + '</td><td class="num">' + money(x.vehicle_amount) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="inv-panel inv-empty">Travel allocations appear here after Generate Trip Invoices.</div>';
    } else if (tab === 'costs') {
      body = '<div class="inv-panel"><h3>Add cost</h3><form class="inv-form" id="inv-cost-form">' +
        '<label>Category<select name="category">' + COST_CATS.map(function (c) { return opt(c, c.replace('_', ' ').toLowerCase(), ''); }).join('') + '</select></label>' +
        '<label>Amount (AUD)<input name="amount" inputmode="decimal" required></label><label>Date<input type="date" name="costDate"></label>' +
        '<label>Supplier<input name="supplier"></label><label class="wide">Description<input name="description"></label>' +
        '<label>Classification<select name="billableMode">' + opt('UNCLASSIFIED', MODE_LABEL.UNCLASSIFIED, '') + opt('SHARED_BILLABLE', MODE_LABEL.SHARED_BILLABLE, '') + opt('NON_BILLABLE', MODE_LABEL.NON_BILLABLE, '') + '</select></label>' +
        '<label class="wide">Notes<input name="notes"></label></form><div class="inv-field-row"><button class="btn primary" data-inv="add-cost" data-id="' + esc(t.id) + '">Add cost</button></div></div>' +
        (d.costs.length ? '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Supplier</th><th class="num">Amount</th><th>Classification</th><th>Receipt</th><th></th></tr></thead><tbody>' + d.costs.map(function (c) {
          return '<tr><td>' + dmy(c.cost_date && String(c.cost_date).slice(0, 10)) + '</td><td>' + esc(c.category.replace('_', ' ').toLowerCase()) + '</td><td>' + esc(c.description || '') + '</td><td>' + esc(c.supplier || '') + '</td><td class="num">' + money(c.amount) + '</td>' +
            '<td><select data-inv-cost-mode="' + esc(c.id) + '" data-trip="' + esc(t.id) + '" aria-label="Classification">' + ['UNCLASSIFIED', 'SHARED_BILLABLE', 'NON_BILLABLE'].map(function (m) { return opt(m, MODE_LABEL[m], c.billable_mode); }).join('') + '</select></td>' +
            '<td>' + (c.receipt_file_name ? '<a href="' + API + '/trips/' + encodeURIComponent(t.id) + '/costs/' + encodeURIComponent(c.id) + '/receipt?disposition=inline" target="_blank" rel="noopener">' + esc(c.receipt_file_name) + '</a>' : '') + ' <label class="btn btn-xs" style="cursor:pointer">Attach<input type="file" hidden accept="application/pdf,image/*" data-inv-receipt="' + esc(c.id) + '" data-trip="' + esc(t.id) + '"></label></td>' +
            '<td><button class="btn btn-xs" data-inv="del-cost" data-id="' + esc(t.id) + '" data-cost="' + esc(c.id) + '">Remove</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="inv-panel inv-empty">No costs recorded.</div>');
    } else if (tab === 'allocations') {
      var prev = d.allocationPreview.allocations;
      body = '<div class="inv-panel"><h3>Reconciliation</h3>' + recon + '</div>' +
        '<div class="inv-note">Preview using the current costs and clients (' + esc(String(a.method).replace(/_/g, ' ').toLowerCase()) + '). Generate Trip Invoices records this allocation and adds one trip-cost line per client. The allocation always sums exactly to the eligible pool.</div>' +
        (prev.length ? '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Client</th><th class="num">Sessions</th><th class="num">Weight</th><th class="num">Preview</th><th class="num">Recorded</th></tr></thead><tbody>' + prev.map(function (x) {
          var cur = d.currentAllocations.find(function (c) { return c.client_id === x.clientId; });
          return '<tr><td>' + esc(x.clientName || x.clientId) + '</td><td class="num">' + x.sessionCount + '</td><td class="num">' + esc(x.weight) + '</td><td class="num">' + money(x.amount) + '</td><td class="num">' + (cur ? money(cur.amount) : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="inv-panel inv-empty">No participating clients yet.</div>');
    } else if (tab === 'invoices') {
      body = d.invoices.length ? '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Invoice #</th><th>Client</th><th>To</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>' + d.invoices.map(function (i) {
        return '<tr class="clickable" data-inv="open" data-id="' + esc(i.id) + '"><td><button class="inv-link" data-inv="open" data-id="' + esc(i.id) + '">' + esc(i.invoice_number) + '</button></td><td>' + esc(i.client_name || '') + '</td><td>' + esc(i.payer_name || '—') + '</td><td class="num">' + money(i.total) + '</td><td>' + pill(i.display_status) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="inv-panel inv-empty">No invoices yet — press Generate Trip Invoices.</div>';
    } else if (tab === 'documents') {
      var docs = d.costs.filter(function (c) { return c.receipt_file_name; });
      body = docs.length ? '<div class="inv-panel"><h3>Receipts</h3>' + docs.map(function (c) { return '<div><a href="' + API + '/trips/' + encodeURIComponent(t.id) + '/costs/' + encodeURIComponent(c.id) + '/receipt?disposition=inline" target="_blank" rel="noopener">' + esc(c.receipt_file_name) + '</a> <span class="inv-dim">' + esc(c.category.toLowerCase()) + ' · ' + aud(c.amount) + '</span></div>'; }).join('') + '</div>' : '<div class="inv-panel inv-empty">No receipts attached. Attach them on the Costs tab.</div>';
    }
    el.innerHTML = head + '<div id="inv-trip-body">' + body + '</div>';
  }

  // ── Settings ─────────────────────────────────────────────────────────────
  /* Billing settings (owner, 1 Jan 2027): laid out like the portal Settings —
     what the practice changes up front, what is rarely touched under Advanced.
     Not shown, because nothing uses them from here: payment terms (every invoice
     is due 7 days after it is sent) and the default trip split (each trip picks
     its own). A field left off this form is never sent, so its value is kept. */
  function setRow(name, label, hint, control) {
    return '<div class="settings-row"><div class="settings-row-label"><label for="inv-set-' + name + '"><strong>' + label + '</strong></label>' +
      (hint ? '<span id="inv-set-' + name + '-hint">' + hint + '</span>' : '') + '</div><div class="settings-row-control">' + control + '</div></div>';
  }
  function setAttrs(name, hint) { return ' id="inv-set-' + name + '" name="' + name + '"' + (hint ? ' aria-describedby="inv-set-' + name + '-hint"' : ''); }
  function setText(name, label, hint, value, o) {
    o = o || {};
    return setRow(name, label, hint, '<input class="settings-input ' + (o.size || 'wide') + '"' + setAttrs(name, hint) + ' value="' + esc(value == null ? '' : value) + '"' +
      (o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : '') + (o.attrs ? ' ' + o.attrs : '') + '>');
  }
  /* A switch. `values` are what it saves when on and off, for a setting that is not a plain yes/no. */
  function setToggle(name, label, hint, on, values) {
    return setRow(name, label, hint, '<label class="settings-toggle"><input type="checkbox" role="switch"' + setAttrs(name, hint) + (on ? ' checked' : '') +
      (values ? ' data-on="' + values[0] + '" data-off="' + values[1] + '"' : '') + '><span class="settings-toggle-slider"></span></label>');
  }
  function setSelect(name, label, hint, options) { return setRow(name, label, hint, '<select class="settings-select"' + setAttrs(name, hint) + '>' + options + '</select>'); }
  function setGroup(title, html, sub) { return '<div class="settings-group"><div class="settings-group-header">' + title + (sub ? '<small>' + sub + '</small>' : '') + '</div>' + html + '</div>'; }

  var TIMEZONES = [['Australia/Perth', 'Perth'], ['Australia/Darwin', 'Darwin'], ['Australia/Adelaide', 'Adelaide'], ['Australia/Brisbane', 'Brisbane'],
    ['Australia/Sydney', 'Sydney'], ['Australia/Melbourne', 'Melbourne'], ['Australia/Hobart', 'Hobart']];

  /* Said only when something is not working; a healthy set-up shows nothing. */
  function settingsNotices(r) {
    var n = [];
    if (r.emailConfigured === false) n.push('Email is not set up, so invoices cannot be emailed from the portal. Use Mark sent.');
    if (r.mapsConfigured === false) n.push('Google Maps is not set up, so drive times have to be entered by hand.');
    if (!r.mmmDataset) n.push('The official location zones (MMM) are not loaded, so each client’s zone has to be set by hand.');
    return n.length ? '<div class="inv-warn">' + n.join('<br>') + '</div>' : '';
  }

  async function renderSettings(el) {
    var adv = el.querySelector('#inv-set-advanced'), advOpen = !!(adv && adv.open);
    var r = await get('/settings');
    if (state.section !== 'settings') return;   // left while it was loading
    state.settings = r;
    var s = r.settings, d = r.defaults || {};
    var zones = TIMEZONES.some(function (z) { return z[0] === s.timezone; }) ? TIMEZONES : [[s.timezone, s.timezone]].concat(TIMEZONES);
    el.innerHTML = '<div class="inv-set">' + settingsNotices(r) + '<form id="inv-settings-form">' +
      setGroup('Automatic invoicing',
        setToggle('autoDraftsEnabled', 'Keep drafts up to date', 'Drafts follow the calendar within minutes, with a full check each night.', s.autoDraftsEnabled !== false) +
        setToggle('completionRule', 'Bill sessions once they have happened', 'Off: a session is billed only after you mark it Completed.', s.completionRule !== 'EXPLICIT_ONLY', ['PAST_CONFIRMED', 'EXPLICIT_ONLY']) +
        // Interim, while Splose still invoices (4–6 Dec 2026): one switch for everything read from Splose's invoicing.
        setToggle('sploseInvoiceCheck', 'Check Splose invoicing', 'Work already invoiced in Splose comes off your drafts, and no invoice number is used twice. Turn off once Splose no longer invoices.', s.sploseInvoiceCheck !== false) +
        (s.sploseInvoiceCheck === false ? '' : '<div class="inv-set-foot inv-splose-watch">' + esc(sploseWatchLine(s)) + ' <button type="button" class="btn btn-xs" data-inv="splose-watch-now">Check Splose now</button></div>')) +
      setGroup('Your details on invoices',
        setText('businessName', 'Business name', '', s.businessName, { placeholder: d.name }) +
        setText('abn', 'ABN', '', s.abn, { placeholder: d.abn, size: 'mid', attrs: 'inputmode="numeric"' }) +
        setText('businessEmail', 'Email', '', s.businessEmail, { placeholder: d.email, attrs: 'inputmode="email"' }) +
        setText('businessPhone', 'Phone', '', s.businessPhone, { placeholder: d.phone || 'Not printed', size: 'mid', attrs: 'inputmode="tel"' }) +
        setText('businessAddress', 'Address', '', s.businessAddress, { placeholder: d.address || 'Not printed' }) +
        setRow('paymentDetails', 'Payment details', 'Bank details and who to contact, printed below the total.',
          '<textarea class="settings-input wide" rows="' + Math.min(12, Math.max(4, String(s.paymentDetails || d.paymentDetails || '').split('\n').length)) + '"' + setAttrs('paymentDetails', true) + ' placeholder="' + esc(d.paymentDetails || '') + '">' + esc(s.paymentDetails || '') + '</textarea>'),
        'Where a box is empty, the grey text is used.') +
      setGroup('Xero',
        setText('xeroSalesAccountCode', 'Sales account code', 'The Xero account your invoices go to. Empty: nothing is copied to Xero.', s.xeroSalesAccountCode, { placeholder: 'e.g. 200', size: 'short' })) +
      setGroup('Prices', '<div id="inv-set-cards">' + rateCardsHtml(r.rateCards) + '</div>' +
        '<div class="inv-set-foot"><button type="button" class="btn btn-xs" data-inv="new-rate-card">Add new prices</button> Each session uses the prices in force on its date.</div>') +
      '<details class="settings-group" id="inv-set-advanced"' + (advOpen ? ' open' : '') + '><summary class="settings-group-header">Advanced<small>Invoice numbers, wording, tax and time zone. Rarely need changing.</small></summary>' +
        '<div class="inv-set-sub">Invoice numbers</div>' +
        setText('nextInvoiceNumber', 'Next invoice number', 'The next invoice will be <b>' + esc(r.nextInvoiceNumberPreview) + '</b>' + (s.sploseInvoiceNumberHigh ? ', after Splose’s ' + esc(s.invoicePrefix || '') + esc(s.sploseInvoiceNumberHigh) : '') + '.', s.nextInvoiceNumber, { size: 'short', attrs: 'type="number" min="1" step="1" required' }) +
        setText('invoicePrefix', 'Invoice prefix', 'Printed in front of the number.', s.invoicePrefix, { size: 'short' }) +
        setText('invoiceNumberPadding', 'Minimum digits', 'With 5, number 13 is written 00013. 0 adds no zeros.', s.invoiceNumberPadding, { size: 'short', attrs: 'type="number" min="0" max="10" step="1" required' }) +
        '<div class="inv-set-sub">Wording</div>' +
        setText('invoiceFooter', 'Invoice footer', 'One line at the bottom of every page.', s.invoiceFooter, { placeholder: 'Your business details' }) +
        setText('sessionDescription', 'Session description', 'Used for sessions that were not booked in the portal.', s.sessionDescription, { placeholder: 'Therapy Session' }) +
        '<div class="inv-set-sub">Tax and time</div>' +
        setSelect('defaultTaxTreatment', 'GST on new invoices', 'NDIS supports are GST-free.', opt('GST_FREE', 'GST-free', s.defaultTaxTreatment) + opt('GST_10_EXCLUSIVE', 'Add 10% GST', s.defaultTaxTreatment)) +
        setText('xeroTaxTypeGstFree', 'Xero tax code, GST-free', '', s.xeroTaxTypeGstFree || 'EXEMPTOUTPUT', { size: 'mid' }) +
        setText('xeroTaxTypeGst', 'Xero tax code, with GST', '', s.xeroTaxTypeGst || 'OUTPUT', { size: 'mid' }) +
        setSelect('timezone', 'Time zone', 'Decides which day a session falls on.', zones.map(function (z) { return opt(z[0], z[1], s.timezone); }).join('')) +
      '</details>' +
      '<div class="settings-save-row"><button type="button" class="btn primary" data-inv="save-settings">Save settings</button><div id="inv-settings-msg" aria-live="polite"></div></div>' +
      '</form></div>';
    state.settingsLoaded = settingsFormValues();
  }
  /** After a price change: redraw the prices only, so unsaved edits elsewhere on the form stay. */
  async function refreshRateCards() {
    var r = await get('/settings'), box = document.getElementById('inv-set-cards');
    if (!box || !state.settings) return;
    state.settings.rateCards = r.rateCards;
    box.innerHTML = rateCardsHtml(r.rateCards);
  }

  /** The settings form as it stands now, by field name. */
  function settingsFormValues() {
    var f = document.getElementById('inv-settings-form'), out = {};
    if (f) Array.prototype.forEach.call(f.elements, function (e) {
      if (e.name) out[e.name] = e.type !== 'checkbox' ? e.value : e.dataset.on ? (e.checked ? e.dataset.on : e.dataset.off) : e.checked;
    });
    return out;
  }
  /**
   * Only what was changed on the form, plus the value each of those had when it
   * was loaded (23 Dec 2026). The next invoice number moves with every finalised
   * invoice: a form left open must never write its old number back.
   */
  function settingsPatch() {
    var now = settingsFormValues(), was = state.settingsLoaded || {}, raw = (state.settings && state.settings.settings) || {};
    var out = { expected: {} };
    Object.keys(now).forEach(function (k) {
      if (now[k] === was[k]) return;
      out[k] = now[k];
      out.expected[k] = raw[k] === undefined ? null : raw[k];
    });
    return out;
  }

  document.addEventListener('input', function (e) {
    if (!e.target.form || e.target.form.id !== 'inv-settings-form') return;
    var m = document.getElementById('inv-settings-msg');
    if (m) m.innerHTML = Object.keys(settingsPatch()).length > 1 ? '<span class="inv-dim">You have unsaved changes.</span>' : '';
  });

  /* The Splose watch's last look, in words (6 Dec 2026). */
  function sploseWatchLine(st) {
    if (st.sploseInvoiceCheck === false) return 'Splose invoicing is not looked at.';
    var r = st.sploseWatchLastResult;
    if (!st.sploseWatchLastAt || !r) return 'Splose has not been checked yet (it is checked every few minutes).';
    var bits = ['Last checked ' + dt(st.sploseWatchLastAt)];
    if (r.newSploseInvoices) bits.push(r.newSploseInvoices + ' new Splose invoice' + (r.newSploseInvoices === 1 ? '' : 's'));
    if (r.sessionsRechecked) bits.push(r.sessionsRechecked + ' session' + (r.sessionsRechecked === 1 ? '' : 's') + ' rechecked');
    if (r.renumbered && r.renumbered.length) bits.push('renumbered ' + r.renumbered.map(function (x) { return x.from + ' → ' + x.to; }).join(', '));
    // A Splose invoice whose work could not be re-checked is said, and retried at the next look (audit D6).
    if (r.failed) bits.push('could not re-check ' + r.failed + ' Splose invoice' + (r.failed === 1 ? '' : 's') + ' (' + (r.failedInvoices || []).join(', ') + ') — tried again at the next look');
    return bits.join(' · ') + '.';
  }
  /* Prices: one line per rate card, opened to see its rates. Today's card is named. */
  function rateCardsHtml(cards) {
    var today = new Date(), ymd = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
    var inForce = (cards || []).filter(function (c) { return c.status === 'ACTIVE' && c.effectiveFrom <= ymd && (!c.effectiveTo || c.effectiveTo >= ymd); })
      .sort(function (a, b) { return b.effectiveFrom.localeCompare(a.effectiveFrom) || b.version - a.version; })[0];
    return (cards || []).map(function (c) {
      return rateCardHtml(c, c === inForce ? 'In use now' : c.status !== 'ACTIVE' ? 'Not in use' : c.effectiveFrom > ymd ? 'Starts later' : 'Past');
    }).join('');
  }
  function rateCardHtml(c, when) {
    return '<details class="inv-set-card"><summary><span><strong>' + esc(c.name) + '</strong><span class="inv-dim">Version ' + c.version + ' · from ' + dmy(c.effectiveFrom) + (c.effectiveTo ? ' to ' + dmy(c.effectiveTo) : '') + '</span></span>' +
      '<span class="inv-pill ' + (when === 'In use now' ? 'PAID' : '') + '">' + when + '</span></summary><div class="inv-set-card-body">' +
      '<div class="inv-table-wrap"><table class="inv-table"><thead><tr><th>Zone</th><th class="num">Session /hr</th><th class="num">Travel /hr</th><th class="num">Travel cap (each way)</th><th class="num">Vehicle /km</th><th>Item codes</th></tr></thead><tbody>' + c.rules.map(function (r) {
        return '<tr><td>' + esc(r.zoneLabel || ('MM' + r.mmmMin + '–' + r.mmmMax)) + '</td><td class="num">' + money(r.sessionHourlyRate) + '</td><td class="num">' + money(r.travelHourlyRate) + '</td><td class="num">' + (r.travelCapMinutesEachWay == null ? 'none' : r.travelCapMinutesEachWay + ' min') + '</td><td class="num">' + money(r.vehicleRatePerKm) + '</td><td class="inv-dim">' + esc([r.sessionItemCode, r.travelItemCode, r.vehicleItemCode].filter(Boolean).join(' · ')) + '</td></tr>';
      }).join('') + '</tbody></table></div>' + (c.notes ? '<p class="inv-dim">' + esc(c.notes) + '</p>' : '') +
      (c.locked ? '<p class="inv-dim">Already used on finalised invoices, so these prices cannot be edited. Make a new version with a new start date instead.</p>' : '') +
      '<div class="inv-set-card-acts">' + (c.locked ? '' : '<button type="button" class="btn btn-xs" data-inv="edit-rate-card" data-id="' + esc(c.id) + '">Edit</button>') + '<button type="button" class="btn btn-xs" data-inv="copy-rate-card" data-id="' + esc(c.id) + '">New version from this</button>' + (c.status === 'ACTIVE' ? '<button type="button" class="btn btn-xs" data-inv="retire-rate-card" data-id="' + esc(c.id) + '">Set end date</button>' : '') + '</div></div></details>';
  }

  function rateCardEditor(c, isNew) {
    var rules = c.rules;
    return '<form class="inv-form" id="inv-rc-form"><label class="wide">Name<input name="name" value="' + esc(c.name) + '"></label>' +
      '<label>Effective from<input type="date" name="effectiveFrom" value="' + esc(isNew ? '' : c.effectiveFrom) + '" required></label>' +
      '<label>Effective to (blank = open)<input type="date" name="effectiveTo" value="' + esc(isNew ? '' : (c.effectiveTo || '')) + '"></label>' +
      '<label class="wide">Notes<input name="notes" value="' + esc(c.notes || '') + '"></label></form>' +
      '<div class="inv-table-wrap" style="margin-top:10px"><table class="inv-table" id="inv-rc-rules"><thead><tr><th>MMM from</th><th>MMM to</th><th>Label</th><th>Session /hr</th><th>Travel /hr</th><th>Cap each way (min, blank = none)</th><th>Vehicle /km</th><th>Session code</th><th>Travel code</th><th>Non-labour code</th></tr></thead><tbody>' +
      rules.map(function (r) {
        function cell(k, v, w) { return '<td><input data-k="' + k + '" value="' + esc(v == null ? '' : v) + '" style="width:' + (w || 80) + 'px"></td>'; }
        return '<tr>' + cell('mmmMin', r.mmmMin, 40) + cell('mmmMax', r.mmmMax, 40) + cell('zoneLabel', r.zoneLabel, 110) + cell('sessionHourlyRate', r.sessionHourlyRate) + cell('travelHourlyRate', r.travelHourlyRate) + cell('travelCapMinutesEachWay', r.travelCapMinutesEachWay, 60) + cell('vehicleRatePerKm', r.vehicleRatePerKm, 60) + cell('sessionItemCode', r.sessionItemCode, 130) + cell('travelItemCode', r.travelItemCode, 140) + cell('vehicleItemCode', r.vehicleItemCode, 130) + '</tr>';
      }).join('') + '</tbody></table></div><div id="inv-rc-msg"></div>';
  }
  function readRateCard() {
    var f = document.getElementById('inv-rc-form');
    var b = { name: f.elements.name.value.trim(), effectiveFrom: f.elements.effectiveFrom.value, effectiveTo: f.elements.effectiveTo.value || null, notes: f.elements.notes.value.trim() || null, discipline: 'OT' };
    b.rules = Array.prototype.map.call(document.querySelectorAll('#inv-rc-rules tbody tr'), function (tr) {
      var r = {};
      tr.querySelectorAll('input').forEach(function (i) { r[i.dataset.k] = i.value.trim() === '' ? null : i.value.trim(); });
      r.mmmMin = Number(r.mmmMin); r.mmmMax = Number(r.mmmMax);
      r.tripCostItemCode = r.vehicleItemCode;
      return r;
    });
    return b;
  }

  // ── Calendar integration ─────────────────────────────────────────────────
  function ensureCalendarButton() {
    if (!canInvoice()) return;
    var bar = document.querySelector('#view-calendar .cal-topbar');
    if (!bar || document.getElementById('inv-cal-btn')) return;
    var btn = document.createElement('button');
    btn.id = 'inv-cal-btn';
    btn.type = 'button';
    btn.className = 'inv-cal-btn';
    btn.title = 'Turn completed sessions and travel into invoice drafts';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>Complete invoicing';
    btn.addEventListener('click', function () { openCompleteInvoicing(); });
    var legend = document.getElementById('cal-legend-wrap');
    if (legend && legend.parentElement === bar) bar.insertBefore(btn, legend); else bar.appendChild(btn);
  }

  /** Called from openBlockDetail: shows the event's invoice(s) and billing mark. */
  window.invoicingDecorateDetail = function (s) {
    if (!canInvoice() || !s || !s.dbId) return;
    var host = document.getElementById('bd-body');
    if (!host) return;
    var box = document.createElement('div');
    box.className = 'inv-cal-billing';
    box.id = 'inv-cal-billing';
    box.innerHTML = '<b>Invoicing</b> <span class="inv-dim">loading…</span>';
    var old = document.getElementById('inv-cal-billing');
    if (old) old.remove();
    host.appendChild(box);
    // The default option names what the completion rule does — load it once.
    var settingsReady = state.settings ? Promise.resolve() : get('/settings').then(function (r) { state.settings = r; }).catch(function () { /* generic wording */ });
    Promise.all([post('/events/links', { eventIds: [s.dbId] }), settingsReady]).then(function (both) {
      var r = both[0];
      var l = (r.links || {})[s.dbId] || { invoices: [] };
      var seen = {};
      var invs = (l.invoices || []).filter(function (i) { if (seen[i.invoiceId]) return false; seen[i.invoiceId] = 1; return true; });
      box.innerHTML = '<b>Invoicing</b> ' + (invs.length
        ? invs.map(function (i) { return '<button type="button" class="inv-link" data-inv="open-from-cal" data-id="' + esc(i.invoiceId) + '">Invoiced ' + esc(i.invoiceNumber) + '</button> ' + pill(i.status); }).join(' ')
        : '<span class="inv-dim">Not invoiced yet</span>') +
        '<div class="row2"><label class="inv-dim" for="inv-att-sel">Bill this session</label><select id="inv-att-sel" data-event="' + esc(s.dbId) + '" title="' + esc(autoHelp()) + '">' +
        opt('', autoLabel(), l.attendance) + opt('COMPLETED', 'Completed — bill it', l.attendance) + opt('DID_NOT_ATTEND', 'Did not attend — bill it as a no-show', l.attendance) + opt('CANCELLED', 'Cancelled', l.attendance) + opt('NOT_BILLABLE', 'Not billable', l.attendance) + '</select></div>' +
        '<div class="inv-dim inv-att-help">' + esc(autoHelp()) + '</div>' + mmmRow(s.dbId, l.mmm);
    }).catch(function () { box.remove(); });
  };

  /* The MMM zone this session is billed at: where it is delivered (its address
     through the built-in MMM 2023 table), unless a zone was set by hand. */
  function mmmAutoLabel(m) {
    return m.telehealth ? 'Automatic — online rules' : 'Automatic — by the rules';
  }
  function mmmRow(eventId, m) {
    if (!m) return '';
    var sel = m.setZone != null ? String(m.setZone) : '';
    var lk = m.lookup || {};
    var help = m.setZone != null
      ? (m.setSource === 'BOOKING' ? 'Set at booking' : 'Set by owner') + (m.setReason ? ' — ' + m.setReason : '') + '.'
      : (m.telehealth ? 'Online: MM1 unless you are working in the client\'s region that day (then the client\'s zone). No travel.'
        : (lk.confident ? 'Address is MM' + lk.zone + '. ' : 'Address zone unknown — a metro client is MM1 anyway. ') + 'Never above the client\'s own zone.');
    return '<div class="row2"><label class="inv-dim" for="inv-mmm-sel">Charge at</label><select id="inv-mmm-sel" data-event="' + esc(eventId) + '">' +
      opt('', mmmAutoLabel(m), sel) + [1, 2, 3, 4, 5, 6, 7].map(function (z) { return opt(String(z), 'MM' + z, sel); }).join('') + '</select></div>' +
      '<div class="inv-dim inv-att-help" id="inv-mmm-help">' + esc(help) + '</div>';
  }

  /* The default billing mark follows Invoicing › Settings › Completion rule —
     say what that means for this session instead of naming the setting. */
  function completionRule() { return state.settings && state.settings.settings ? state.settings.settings.completionRule : null; }
  function autoLabel() {
    var rule = completionRule();
    if (rule === 'EXPLICIT_ONLY') return 'Automatic — only once marked Completed';
    if (rule === 'PAST_CONFIRMED') return 'Automatic — bill once it has happened';
    return 'Automatic (completion rule)';
  }
  function autoHelp() {
    var rule = completionRule();
    if (rule === 'EXPLICIT_ONLY') return 'Automatic: this session is billed only after you mark it Completed. Choose another option to override it.';
    if (rule === 'PAST_CONFIRMED') return 'Automatic: billed once the session time has passed. Choose another option to override it (e.g. Not billable).';
    return 'Automatic follows the completion rule in Invoicing › Settings. Choose another option to override it for this session.';
  }

  // ── Actions (delegated) ──────────────────────────────────────────────────
  function openInvoice(id, opts) {
    state.invoiceId = id;
    if (state.section !== 'invoices') { state.section = 'invoices'; }
    document.querySelectorAll('#inv-subnav button').forEach(function (b) { b.classList.toggle('active', b.dataset.sec === 'invoices'); });
    var el = section();
    var hadSkel = !!(el && el.querySelector(':scope > .inv-skel'));
    var before = el && el.firstElementChild;
    if (el) renderInvoiceDetail(el, id, opts).then(function () {
      // Drawn straight from memory (no skeleton in between): fade it up all the same.
      if (!(opts && opts.quiet) && !hadSkel && el.firstElementChild !== before && !el.querySelector(':scope > .inv-enter')) enter(el.children);
      split.afterInvoice(id, opts && opts.eventId, opts && opts.travel ? { travel: true } : undefined);
    }).catch(function (e) { denied(el, e); });
    if (!split.active()) window.scrollTo(0, 0);
  }

  /* ── Split screen (owner, 4 Dec 2026) ──────────────────────────────────
     A source link on a wide screen slides the real calendar in on the left,
     the invoice staying on the right. Click a calendar tile → its invoice
     opens on the right (its line highlighted). Open another invoice → its
     event is selected on the calendar. Right-click a tile → Open details →
     the event's side panel opens on the left. "Close calendar", Esc or any
     tab change ends it. The calendar is the real one: everything else on it
     works as usual. */
  var split = (function () {
    var on = false, pickedEvent = null, pickedTravel = false;   // pickedTravel: picked from a travel leg's right-click (9 Dec 2026)
    function calView() { return document.getElementById('view-calendar'); }
    function canOpen() { return window.innerWidth >= 1100 && !!calView() && !!document.getElementById('view-invoicing'); }
    function active() { return on; }
    function setTop() {
      var h = document.querySelector('nav.tabs') || document.querySelector('header');
      var top = h ? Math.max(0, Math.round(h.getBoundingClientRect().bottom)) : 0;
      document.documentElement.style.setProperty('--inv-split-top', top + 'px');
    }
    function bar() {
      var b = document.getElementById('inv-split-bar');
      if (b) return b;
      b = document.createElement('div');
      b.id = 'inv-split-bar'; b.className = 'inv-split-bar';
      b.innerHTML = '<span class="inv-dim" id="inv-split-status">Click an event to open its invoice · drag or edit it and the invoice updates · right-click for details</span>' +
        '<button type="button" class="btn btn-xs" id="inv-split-close" title="Close the calendar and carry on in Invoicing (Esc)">✕ Close calendar · stay in Invoicing</button>';
      b.querySelector('#inv-split-close').addEventListener('click', close);
      var v = calView(); if (v) v.insertBefore(b, v.firstChild);
      // The invoice side's own exit: close the invoice and carry on in the Calendar.
      var ib = document.getElementById('inv-split-invbar');
      if (!ib) {
        ib = document.createElement('div'); ib.id = 'inv-split-invbar'; ib.className = 'inv-split-bar inv-split-invbar';
        ib.innerHTML = '<span class="inv-dim">Invoice</span><button type="button" class="btn btn-xs" id="inv-split-toCal" title="Close the invoice and carry on in the Calendar">✕ Close invoice · stay in Calendar</button>';
        ib.querySelector('#inv-split-toCal').addEventListener('click', closeToCalendar);
        var iv = document.getElementById('view-invoicing'); if (iv) iv.insertBefore(ib, iv.firstChild);
      }
      return b;
    }
    function open(eventId, date) {
      if (typeof window.closeBlockDetail === 'function') { try { window.closeBlockDetail(); } catch (_) { /* none open */ } }
      if (!on) {
        on = true;
        setTop();
        bar();
        document.body.classList.add('inv-split');
        // The calendar lays its week out for the width it now has.
        if (typeof window.renderCurrentWeek === 'function') { try { window.renderCurrentWeek(); } catch (_) { /* drawn on its next pass */ } }
        else if (typeof renderCurrentWeek === 'function') { try { renderCurrentWeek(); } catch (_) { /* same */ } }
      }
      if (eventId) selectEvent(eventId, date);
      else if (date) {
        // An item about a day, not one event (a travel day, a practitioner's week): that week, nothing picked.
        pickedEvent = null;
        document.querySelectorAll('.inv-split-pick').forEach(function (x) { x.classList.remove('inv-split-pick'); });
        showWeekOf(date);
      }
    }
    function close() {
      if (!on) return;
      on = false; pickedEvent = null;
      document.body.classList.remove('inv-split');
      // The invoice side widens back to the page: settle it in rather than snapping.
      var ivw = document.getElementById('view-invoicing');
      if (canAnimate(ivw)) ivw.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
      document.querySelectorAll('.inv-split-pick').forEach(function (x) { x.classList.remove('inv-split-pick'); });
      var b = document.getElementById('inv-split-bar'); if (b) b.remove();
      var ib = document.getElementById('inv-split-invbar'); if (ib) ib.remove();
      var n = document.getElementById('inv-attn-pick'); if (n) n.remove();
      var mm = document.getElementById('inv-split-mismatch'); if (mm) mm.remove();   // belongs to the split view only
      document.querySelectorAll('.inv-attn-row.picked, #inv-section tr.inv-line-pick').forEach(function (x) { x.classList.remove('picked', 'inv-line-pick'); });
      if (typeof window.closeBlockDetail === 'function') { try { window.closeBlockDetail(); } catch (_) { /* none open */ } }
    }
    function picked() { return pickedEvent; }
    /* End on the calendar: the invoice goes, the Calendar tab stays with the event selected. */
    function closeToCalendar() {
      var ev = pickedEvent;
      close();
      if (typeof window.switchTab === 'function') window.switchTab('calendar');
      if (ev) setTimeout(function () {
        var h = sessionFor(ev);
        if (h && h.s && h.s.element) { h.s.element.classList.add('selected'); try { h.s.element.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { /* in view */ } }
      }, 150);
    }

    /* Moves and edits made beside the invoice re-price at once (owner, 4 Dec 2026):
       every saved write to an event while split → POST /reprice-events for it,
       and the invoice on screen redraws with the result. */
    var pending = {}, repTimer = null, repBusy = false;
    function status(text) { var el = document.getElementById('inv-split-status'); if (el) el.textContent = text; }
    /* Every calendar save re-prices at once (owner, 7 Dec 2026) — not only beside an
       invoice: for anyone with invoicing access (the live poll has answered), the
       invoices and Needs attention follow the calendar within a second or two. */
    function watching() { return on || canInvoice(); }
    function queueReprice(eventId) {
      if (!watching() || !eventId || !/^[0-9a-f-]{36}$/i.test(String(eventId))) return;
      pending[String(eventId)] = true;
      clearTimeout(repTimer);
      repTimer = setTimeout(flushReprice, 250);
    }
    async function flushReprice() {
      if (repBusy) { repTimer = setTimeout(flushReprice, 300); return; }
      var ids = Object.keys(pending); pending = {};
      if (!ids.length || !watching()) return;
      repBusy = true;
      status('Updating the invoice…');
      try {
        // Away from the split screen it is the calendar's own save: the server follows the
        // auto-drafts switch and skips work that has not happened yet.
        var r = await post('/reprice-events', on ? { eventIds: ids } : { eventIds: ids, source: 'calendar' });
        var invs = (r && r.invoices) || [];
        onInvoicingUpdated({ invoices: invs, flagged: (r && r.flagged) || [], at: new Date().toISOString() });
        status(invs.length ? 'Invoice updated: ' + invs.map(function (i) { return i.invoice_number + ' ' + money(i.total); }).join(' · ')
          : 'Saved — no invoice changed (not billable yet, or on a finalised invoice: see Needs attention)');
      } catch (e) {
        if (e && e.status === 403) live.off = true;   // no invoicing access after all: stop asking
        status('Could not update the invoice: ' + (e.message || 'error') + ' — it will catch up within seconds');
      } finally { repBusy = false; }
    }
    // Saved writes to an event, wherever on the calendar they come from.
    window.addEventListener('opal:session-moved', function (e) { if (watching() && e.detail && e.detail.dbId) queueReprice(e.detail.dbId); });
    if (typeof window.fetch === 'function' && !window.fetch.__invSplit) {
      var origFetch = window.fetch;
      var wrapped = function (input, init) {
        var p = origFetch.apply(this, arguments);
        try {
          var url = typeof input === 'string' ? input : (input && input.url) || '';
          var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          var w = watching();
          // A category or a note changes no price: no re-price for those.
          var m = w && method !== 'GET' && !/\/(?:categories|notes)(?:\?|$)/.test(url) && /\/api\/(?:outlook\/)?events\/([0-9a-f-]{36})/i.exec(url);
          if (m) p.then(function (res) { if (res && res.ok) queueReprice(m[1]); }, function () {});
          // A new event booked beside the invoice: price it from the id the save returns.
          else if (w && method === 'POST' && /\/api\/(?:outlook\/)?events\/?(?:\?|$)/i.test(url)) {
            p.then(function (res) {
              if (!res || !res.ok) return;
              res.clone().json().then(function (b) {
                var id = b && (b.dbId || b.eventId || b.id || (b.event && (b.event.dbId || b.event.id)));
                if (id) queueReprice(String(id));
              }, function () {});
            }, function () {});
          }
        } catch (_) { /* never in the way of the request */ }
        return p;
      };
      wrapped.__invSplit = true;
      window.fetch = wrapped;
    }
    /* After the calendar redraws its week, outline the picked event again. */
    function remark() { if (on && pickedEvent) { var h = sessionFor(pickedEvent); if (h) mark(h, { noScroll: true }); } }
    function sessionFor(eventId) {
      var key = 'E-' + eventId;
      var rid = typeof window.resolveSessionId === 'function' ? window.resolveSessionId(key) : (typeof resolveSessionId === 'function' ? resolveSessionId(key) : null);
      return rid && window.SESSIONS ? { id: rid, s: window.SESSIONS[rid] } : null;
    }
    /* The calendar on the week of `date` — redrawn only when that is another
       week (owner, 6 Dec 2026: a click beside the list moves the selection,
       it never makes the calendar blank and rebuild). True when it moved. */
    function showWeekOf(date) {
      var ymd = String(date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd) || typeof window.gotoWeekOf !== 'function') return false;
      try {
        var cur = window.__currentWeekMonday;
        if (cur && typeof window.__thisMondayPerth === 'function') {
          var want = window.__thisMondayPerth(new Date(ymd));
          if (want && new Date(cur).toISOString().slice(0, 10) === new Date(want).toISOString().slice(0, 10)) return false;
        }
        window.gotoWeekOf(ymd);
        return true;
      } catch (_) { return false; }
    }
    /* Select an event on the calendar: its week first if it is in another one. */
    function selectEvent(eventId, date) {
      pickedEvent = String(eventId); pickedTravel = false;
      // Its week first, whether or not the event is already loaded: a loaded event
      // of another week has no tile on screen to outline.
      if (date) showWeekOf(date);
      var hit = sessionFor(eventId);
      if (!hit || !hit.s || !hit.s.element || !hit.s.element.isConnected) {
        // Events still loading: try again shortly, once.
        setTimeout(function () { if (on && pickedEvent === String(eventId) && sessionFor(eventId)) mark(sessionFor(eventId)); }, 700);
        return;
      }
      mark(hit);
    }
    function mark(hit, o) {
      document.querySelectorAll('.inv-split-pick').forEach(function (x) { x.classList.remove('inv-split-pick'); });
      document.querySelectorAll('#view-calendar .session.selected').forEach(function (x) { x.classList.remove('selected'); });
      var el = hit && hit.s && hit.s.element;
      if (!el) return;
      el.classList.add('inv-split-pick', 'selected');
      if (o && o.noScroll) return;
      try { el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' }); } catch (_) { el.scrollIntoView(); }
    }
    /* Needs attention beside the calendar: the rows about the picked event stand out. */
    function markAttention() {
      var rows = document.querySelectorAll('#inv-section .inv-attn-row');
      var hits = 0;
      rows.forEach(function (r) { var on2 = !!pickedEvent && r.dataset.event === pickedEvent; r.classList.toggle('picked', on2); if (on2) hits++; });
      var note = document.getElementById('inv-attn-pick');
      if (!note) { note = document.createElement('div'); note.id = 'inv-attn-pick'; note.className = 'inv-note'; var sec = section(); if (sec) sec.insertBefore(note, sec.firstChild); }
      note.hidden = !pickedEvent;
      note.textContent = !pickedEvent ? '' : hits ? hits + ' open item' + (hits === 1 ? '' : 's') + ' for this event (highlighted). Right-click the event → Open details to fix it.' : 'No open items for this event.';
      var first = document.querySelector('#inv-section .inv-attn-row.picked');
      if (first) try { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { first.scrollIntoView(); }
    }
    /* A calendar click: open the invoice that carries this event. True = handled (no side panel).
       o.travel (9 Dec 2026): from a travel leg's right-click → Open invoice — the
       client session the drive is billed against; its provider-travel line is
       highlighted rather than the session line. */
    function onEventClick(sessionId, o) {
      var s = window.SESSIONS && window.SESSIONS[sessionId];
      if (!s || !s.dbId) return false;
      var eventId = String(s.dbId);
      var travel = !!(o && o.travel);
      mark({ id: sessionId, s: s });
      pickedEvent = eventId; pickedTravel = travel;
      // From Needs attention: show this event's items, not an invoice.
      if (state.section === 'attention') { markAttention(); return true; }
      get('/invoices?eventId=' + encodeURIComponent(eventId)).then(function (r) {
        if (!on || pickedEvent !== eventId) return;
        var list = (r && r.invoices) || [];
        if (!list.length) {
          state.invoiceId = null;
          var el = section();
          var name = esc((typeof window.sessionDrawerTitle === 'function' ? window.sessionDrawerTitle(s) : s.title) || 'This event');
          if (el) el.innerHTML = '<div class="inv-panel inv-empty" id="inv-split-none">' + (travel ? 'This drive is not on an invoice yet: <b>' + name + '</b>, the session it is billed with, is not on one.' : '<b>' + name + '</b> is not on an invoice.') +
            '<div id="inv-split-why" class="inv-dim" style="margin:6px 0">Checking why…</div>' +
            ' <button type="button" class="btn btn-xs" data-inv="split-details" data-session="' + esc(sessionId) + '">Open event details</button>' +
            ' <button type="button" class="btn btn-xs" data-inv="back">← All invoices</button></div>';
          // Why not: its open Needs attention items, if any (e.g. a report not billed yet, an untimed block).
          get('/issues').then(function (ri) {
            if (!on || pickedEvent !== eventId) return;
            var mine = ((ri && ri.issues) || []).filter(function (i) { return String(i.event_id || i.calendar_event_id || '') === eventId; });
            var why = document.getElementById('inv-split-why'); if (!why) return;
            why.innerHTML = mine.length
              ? mine.map(function (i) { state.issueCache[i.id] = i; return '<div class="inv-split-issue"><span class="inv-pill ' + esc(i.severity) + '">' + esc(i.label) + '</span> ' + esc(i.message) + '</div>'; }).join('') +
                '<div style="margin-top:6px">Right-click the event → Open details to fix it; this updates within seconds.</div>'
              : 'Nothing is holding it up: it is not billable (not finished, cancelled, non-billable or not a client session), or it has not been drafted yet.';
          }).catch(function () { var why = document.getElementById('inv-split-why'); if (why) why.textContent = 'It may not be billable yet (not finished, untimed or held for review), or not billable at all — see Needs attention.'; });
          return;
        }
        // More than a handful for one event means the filter was not applied (an old server): say so, guess nothing.
        if (list.length > 4) { fail('Could not find its invoice', 'The server did not filter by event — restart it, then click the event again.'); return; }
        // Prefer an open draft, then the latest.
        var pick = list.find(function (i) { return i.status === 'DRAFT' || i.status === 'NEEDS_ATTENTION'; }) || list[0];
        openInvoice(pick.id, { eventId: eventId, quiet: true, travel: travel });
        if (list.length > 1) toast('On ' + list.length + ' invoices', list.map(function (i) { return i.invoice_number; }).join(', '));
      }).catch(function (e) { fail('Could not find its invoice', e.message || ''); });
      return true;
    }
    /* An invoice opened while split: highlight the line, select its event. */
    function afterInvoice(invoiceId, eventId, o) {
      if (!on) return;
      if (eventId && ((o && o.travel) || (pickedTravel && pickedEvent === String(eventId)))) { markTravel(eventId, o); return; }
      var lines = (state.detail && state.detail.invoice && state.detail.invoice.id === invoiceId ? state.detail.lines : []) || [];
      var withEvent = lines.filter(function (l) { return l.calendar_event_id && l.line_status !== 'VOIDED'; });
      var target = eventId ? withEvent.find(function (l) { return String(l.calendar_event_id) === String(eventId); }) : withEvent[0];
      document.querySelectorAll('#inv-section tr.inv-line-pick').forEach(function (x) { x.classList.remove('inv-line-pick'); });
      if (eventId && !target && lines.length && !document.getElementById('inv-split-mismatch')) {
        var sec = section(), warn = document.createElement('div');
        warn.id = 'inv-split-mismatch'; warn.className = 'inv-note';
        // Usually the event is not billed yet (an open item such as a missing location holds it), 6 Dec 2026.
        warn.textContent = 'The event you clicked is not on this invoice yet. It is billed once its open items are fixed — see Needs attention.';
        if (sec) sec.insertBefore(warn, sec.firstChild);
      }
      if (!target) return;
      document.querySelectorAll('#inv-section [data-inv="open-event"][data-event="' + String(target.calendar_event_id).replace(/"/g, '') + '"]').forEach(function (b) {
        var tr = b.closest('tr'); if (tr) tr.classList.add('inv-line-pick');
      });
      if (!(o && o.quiet)) {
        var first = document.querySelector('#inv-section tr.inv-line-pick');
        if (first) try { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { first.scrollIntoView(); }
      }
      if (!eventId) selectEvent(target.calendar_event_id, target.event_start ? isoLocalDate(target.event_start) : target.service_date);
    }
    /* Open invoice from a travel leg: highlight the provider-travel line whose
       drives touch this session (its Source rows link the session's event);
       failing that, the invoice's travel lines; none → say the drive is not on it. */
    function markTravel(eventId, o) {
      document.querySelectorAll('#inv-section tr.inv-line-pick').forEach(function (x) { x.classList.remove('inv-line-pick'); });
      var ev = String(eventId).replace(/["\\]/g, '');
      var rows = Array.prototype.slice.call(document.querySelectorAll('#inv-section tr.inv-line-travel_labour'));
      var mine = rows.filter(function (tr) { return tr.querySelector('[data-inv="open-event"][data-event="' + ev + '"]'); });
      var hit = mine.length ? mine : rows;
      if (!hit.length) {
        if (!document.getElementById('inv-split-mismatch')) {
          var sec = section(), warn = document.createElement('div');
          warn.id = 'inv-split-mismatch'; warn.className = 'inv-note';
          warn.textContent = 'This drive is not on this invoice yet — it has no provider-travel line. Travel is billed once the day is ready; see Needs attention.';
          if (sec) sec.insertBefore(warn, sec.firstChild);
        }
        return;
      }
      hit.forEach(function (tr) { tr.classList.add('inv-line-pick'); });
      if (!(o && o.quiet)) try { hit[0].scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { hit[0].scrollIntoView(); }
    }
    function isoLocalDate(ts) {
      var d = new Date(ts); if (isNaN(d)) return null;
      return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);   // Perth, the calendar's zone
    }
    // Capture phase: decide before the shell's own Esc handler closes the side
    // panel, so one Esc closes one thing (the panel, a modal, a menu) — then the split.
    document.addEventListener('keydown', function (e) {
      if (!on || e.key !== 'Escape') return;
      var dd = document.getElementById('detail-drawer');
      if (dd && dd.classList.contains('show')) return;
      if (document.getElementById('inv-backdrop') || document.getElementById('cal-ctx-menu-active') || document.querySelector('.ta-overlay.open')) return;
      var im = document.getElementById('impact-modal'); if (im && im.offsetParent !== null) return;
      close();
    }, true);
    // Leaving Invoicing ends it. A switch back to Invoicing (the address restored
    // when the event's side panel closes) is not leaving.
    window.addEventListener('opal:tab-changed', function (e) { if (!(e && e.detail && e.detail.name === 'invoicing')) close(); });
    window.addEventListener('resize', function () { if (on) { if (!canOpen()) close(); else setTop(); } });
    return { canOpen: canOpen, active: active, open: open, close: close, closeToCalendar: closeToCalendar, onEventClick: onEventClick, afterInvoice: afterInvoice, selectEvent: selectEvent, markAttention: markAttention, picked: picked, remark: remark };
  })();
  window.InvoicingSplit = { active: split.active, onEventClick: split.onEventClick, open: split.open, close: split.close, closeToCalendar: split.closeToCalendar, remark: split.remark };
  function openTrip(id, tab) {
    state.tripId = id; state.tripTab = tab || 'overview'; state.section = 'trips';
    document.querySelectorAll('#inv-subnav button').forEach(function (b) { b.classList.toggle('active', b.dataset.sec === 'trips'); });
    var el = section();
    if (el) renderTripDetail(el, id).catch(function (e) { denied(el, e); });
  }
  // After a change: fetch the invoice again but keep it on screen while it loads
  // (no skeleton flash), and update the summary cards after the invoice.
  function refreshDetail() {
    if (state.invoiceId) {
      invalidateDetail(state.invoiceId);
      var el = section();
      if (el && state.section === 'invoices') renderInvoiceDetail(el, state.invoiceId, { quiet: true, fresh: true }).catch(function (e) { denied(el, e); }).then(function () { loadOverview(); });
      else { openInvoice(state.invoiceId, { fresh: true }); loadOverview(); }
    } else loadOverview();
  }
  function lineById(id) { return ((state.detail && state.detail.lines) || []).find(function (l) { return l.id === id; }); }
  /* "← Back to INV-2098" on the calendar after a source link, straight back to
     the invoice (or the list) it was opened from. Gone once the calendar is left. */
  var SECTION_LABEL = { attention: 'Needs attention', invoices: 'Invoices', finalised: 'Finalized hours' };
  var returnTimer = null;
  function dropReturnChip() {
    var c = document.getElementById('inv-return-chip');
    if (c) { stripIds(c); c.classList.add('inv-leaving'); fadeOut(c, 160, function () { c.remove(); }, { transform: 'translate(-50%, 10px)' }); }
    if (returnTimer) { clearInterval(returnTimer); returnTimer = null; }
  }
  function showReturnChip(ret) {
    dropReturnChip();
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'inv-return-chip'; b.className = 'inv-return-chip';
    b.textContent = '← Back to ' + ret.label;
    b.addEventListener('click', function () {
      dropReturnChip();
      switchToInvoicing(function () { if (ret.invoiceId) openInvoice(ret.invoiceId); else go(ret.section || 'invoices'); });
    });
    document.body.appendChild(b);
    var seen = false;
    returnTimer = setInterval(function () {
      var cal = document.getElementById('view-calendar'), on = !!(cal && cal.classList.contains('active'));
      if (on) seen = true; else if (seen) dropReturnChip();   // left the calendar some other way
    }, 500);
  }
  window.InvoicingReturn = { show: showReturnChip, drop: dropReturnChip };

  function switchToInvoicing(then) {
    if (typeof window.switchTab === 'function') window.switchTab('invoicing');
    setTimeout(function () { boot(); if (then) then(); }, 80);
  }

  // Actions that change the open invoice: live updates hold off until they finish.
  var CHANGES_INVOICE = ['finalise', 'revert', 'void', 'restore', 'reissue', 'email-go', 'email', 'sms-go', 'mark-paid', 'cancel-payment',
    'mark-sent', 'undo', 'resync', 'xero-push', 'save-payment', 'delete-draft', 'refresh-draft', 'remove-line', 'restore-line'];
  async function act(btn) {
    var a = btn.dataset.inv, id = btn.dataset.id;
    var busy = CHANGES_INVOICE.indexOf(a) >= 0 && state.invoiceId ? state.invoiceId : null;
    if (busy) state.busyInvoice = busy;
    try {
      switch (a) {
        case 'close-modal': closeModal(); flushAttention(); break;
        case 'complete': openCompleteInvoicing(btn.dataset.from && btn.dataset.to ? { from: btn.dataset.from, to: btn.dataset.to } : null); break;
        case 'complete-last': openCompleteInvoicing({ autorun: true }); break;
        case 'run-go': await runInvoicing(btn); break;
        case 'run-prepare': await preparePeriod(btn); break;
        case 'dfilter': openDateFilter(btn); break;
        case 'dfilter-preset': { var pr = periodRanges()[btn.dataset.range]; if (pr) setDateFilter(btn.dataset.key, pr[0], pr[1]); break; }
        case 'dfilter-apply': {
          var a1 = (document.getElementById('inv-dp-from') || {}).value || '', b1 = (document.getElementById('inv-dp-to') || {}).value || '';
          if (a1 && b1 && a1 > b1) { var t1 = a1; a1 = b1; b1 = t1; }
          setDateFilter(btn.dataset.key, a1, b1); break;
        }
        case 'dfilter-clear': setDateFilter(btn.dataset.key, '', ''); break;
        case 'fin-open': await openFinalised(id); break;
        case 'fin-more': btn.disabled = true; await loadFinalised(finRows.length); break;
        case 'fin-show': closeModal(); state.filters = Object.assign(blankFilters(), { practitionerId: btn.dataset.prac, sessionFrom: btn.dataset.from, sessionTo: btn.dataset.to }); go('invoices'); break;
        case 'more-filters': state.moreFilters = !state.moreFilters; redrawFilterBar(); break;
        case 'clear-filters': { var st = state.filters.status, so = state.filters.sort, di = state.filters.dir; state.filters = Object.assign(blankFilters(), { status: st, sort: so, dir: di }); redrawFilterBar(); loadInvoiceList(); break; }
        case 'goto-all': openListWith({}); break;
        case 'goto-period': openListWith({ sessionFrom: btn.dataset.from || '', sessionTo: btn.dataset.to || '' }); break;
        case 'start-change': openStartDialog(); break;
        case 'start-check': case 'start-confirm': await startCheck(btn, false); break;
        case 'start-clear': await startCheck(document.getElementById('inv-start-go') || btn, true); break;
        case 'sync-now': await syncNow(btn); break;
        case 'card': state.filters.status = btn.dataset.status; go('invoices'); break;
        case 'chip': state.filters.status = btn.dataset.status; go('invoices'); break;
        case 'sort': {
          var k = btn.dataset.sort; var f = state.filters;
          f.dir = f.sort === k && f.dir === 'desc' ? 'asc' : 'desc'; f.sort = k; loadInvoiceList(); break;
        }
        case 'list-page': {
          state.listPage = Math.max(0, state.listPage + Number(btn.dataset.dir || 0));
          await loadInvoiceList();
          var top = document.getElementById('inv-list'); if (top && top.scrollIntoView) top.scrollIntoView({ block: 'start' });
          break;
        }
        case 'goto':
          closeModal();
          if (!document.getElementById('inv-root') || !document.getElementById('view-invoicing').classList.contains('active')) {
            return switchToInvoicing(function () { if (btn.dataset.status) state.filters.status = btn.dataset.status; go(btn.dataset.sec); });
          }
          if (btn.dataset.status) state.filters.status = btn.dataset.status;
          go(btn.dataset.sec); break;
        case 'open': closeModal(); openInvoice(id); break;
        case 'open-from-cal':
          if (typeof window.closeBlockDetail === 'function') window.closeBlockDetail();
          switchToInvoicing(function () { openInvoice(id); }); break;
        case 'back': state.invoiceId = null; state.editMode = false; go('invoices'); break;
        case 'undo': {
          btn.disabled = true;
          try {
            var u = await post('/invoices/' + id + '/undo', {});
            clearTimeout(refreshTimer);
            saveState(u.undone ? u.undone.replace(/^Undo /, 'Undid ') : 'Undone');
            refreshDetail();
          } catch (e2) { btn.disabled = false; saveState(e2.message, true); }
          break;
        }
        case 'resync': {
          if (!(await confirmIt('Resync this invoice to the calendar? Your manual changes (' + btn.dataset.what + ') will be replaced with what the calendar says now. This cannot be undone. Who it is addressed to and its notes stay as they are.'))) return;
          var resyncLabel = btn.textContent;
          btn.disabled = true; btn.textContent = 'Resyncing…';
          clearTimeout(refreshTimer);
          var rs;
          try { rs = await post('/invoices/' + id + '/resync', {}); }
          catch (rs1) { btn.disabled = false; btn.textContent = resyncLabel; throw rs1; }
          state.editMode = false;
          if (rs.repriced) toast('Resynced to the calendar', 'The total is now $' + money(rs.total));
          else toast('Not finished', 'Your changes were removed, but the calendar could not be read. Press Update from calendar.', 'warn');
          refreshDetail(); refreshAttention(); break;
        }
        case 'toggle-edit':
          state.editMode = !state.editMode; state.editId = id;
          if (!state.editMode) { clearTimeout(refreshTimer); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
          refreshDetail(); break;
        case 'add-line-inline': addInlineRow(); break;
        case 'drop-new-line': { var nl = btn.closest('.inv-new-line'); if (nl) nl.remove(); break; }
        case 'delete-draft': {
          if (!(await confirmIt('Delete this draft? It is removed for good (the deletion is kept in the audit trail). Its sessions are drafted again next time drafts are made — to stop a charge, remove its line instead.'))) return;
          await del('/invoices/' + id); state.invoiceId = null; state.editMode = false;
          toast('Draft deleted'); loadOverview(); go('invoices'); break;
        }
        case 'quick-fix': await openQuickFix(id); break;
        case 'block-review':
          // The calendar's block review asks the questions for each block in one place.
          if (typeof window.switchTab === 'function') window.switchTab('calendar');
          setTimeout(function () { if (window.BlockReview && window.BlockReview.open) window.BlockReview.open(); }, 300);
          break;
        case 'refresh-draft': {
          var refreshLabel = btn.textContent;
          btn.disabled = true; btn.textContent = 'Updating…';
          var rj;
          try { rj = await post('/invoices/' + id + '/regenerate', { background: true }); }
          catch (re1) { btn.textContent = refreshLabel || 'Update from calendar'; throw re1; }
          if (rj.job) watchJob(rj.job.jobId, null); else refreshDetail();
          break;
        }
        case 'qf-answer': await saveQuickFix(btn); break;
        case 'finalise': {
          if (!(await confirmIt('Finalise this invoice? Its amounts and PDF are locked once it is sent; until then Revert brings it back to a draft.'))) return;
          // Finalising checks the number against Splose (only the invoices Splose made
          // since its numbers were last read — 9 Dec 2026, was its whole list, ~30 s)
          // and makes the final PDF: show it working, and hold the button so it is
          // pressed once (6 Dec 2026).
          var finLabel = btn.textContent;
          btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Finalising…';
          toast('Finalising ' + (state.detail && state.detail.invoice ? state.detail.invoice.invoice_number : 'the invoice') + '…', 'Checking the number against Splose and making the final PDF');
          try { await post('/invoices/' + id + '/finalise', {}, 120000); }
          catch (fe) {
            btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = finLabel;
            // No answer in time: the server may still have finalised it — show what it really is now.
            if (fe.status === 0) { state.busyInvoice = null; refreshDetail(); }
            throw fe;
          }
          toast('Invoice finalised', 'The final PDF is stored and locked. Email or SMS it from the invoice.'); refreshDetail(); break;
        }
        case 'void': {
          var why = await ask('Reason for voiding this invoice (recorded in the audit trail):');
          if (!why) return;
          var vr = await post('/invoices/' + id + '/void', { reason: why }); invalidateDetail(id);
          // Its work is not re-drafted on Void (owner, audit A101): say which weeks wait, and where to draft them.
          toast('Invoice voided', vr && vr.notOnDraft ? vr.notOnDraft.message : 'Moved to Voided — restore it from there if needed', vr && vr.notOnDraft ? 'warn' : undefined);
          state.invoiceId = null; loadOverview(); go('invoices'); break;
        }
        case 'restore': {
          if (!(await confirmIt('Restore this invoice? It comes back as a draft to check and finalise again. If it was emailed or copied to Xero, it gets a new number.'))) return;
          var rs = await post('/invoices/' + id + '/restore', {});
          toast('Invoice restored', rs.invoiceNumber + ' is a draft again');
          invalidateDetail(id); loadOverview(); go('invoices'); openInvoice(id, { fresh: true }); break;
        }
        case 'reissue': {
          var why2 = await ask('Reason for voiding and reissuing (recorded in the audit trail):');
          if (!why2) return;
          var re = await post('/invoices/' + id + '/reissue', { reason: why2 });
          toast('Reissued', re.reissued ? 'New draft ' + re.reissued.invoice_number : 'Voided — no billable sessions remained');
          if (re.reissued) openInvoice(re.reissued.id); else refreshDetail(); break;
        }
        case 'mark-sent': {
          var to = await ask('Sent to (email or note, optional):');
          if (to === null) return;
          await post('/invoices/' + id + '/mark-sent', { sentTo: to || null }); toast('Marked as sent'); refreshDetail(); break;
        }
        case 'send-selected': openSendSelected(); break;
        case 'bulk-open': openBulk(btn.dataset.kind); break;
        case 'bulk-go': await runBulk(btn); break;
        case 'bulk-clear': state.selected = {}; document.querySelectorAll('#inv-list .inv-sel-row').forEach(function (c) { c.checked = false; var tr = c.closest('tr'); if (tr) tr.classList.remove('inv-ticked'); }); renderSendBar(); break;
        case 'nf2f-resolve':
          if (window.Nf2f && typeof window.Nf2f.openResolve === 'function') window.Nf2f.openResolve(id);
          break;
        case 'xero-payments': {
          var xpLabel = 'Update payments from Xero';
          btn.disabled = true; btn.textContent = 'Checking Xero…';
          try {
            var xp = await post('/xero/sync-payments', {});
            var xpSub = xp.updated + ' of ' + xp.checked + ' invoice' + (xp.checked === 1 ? '' : 's') + ' changed'
              + (xp.voidedInXero ? ' · ' + xp.voidedInXero + ' voided in Xero only — check them' : '')
              + (xp.notFound ? ' · ' + xp.notFound + ' not found in the connected Xero organisation — their payments no longer follow Xero; check them' : '');
            // Anything to check reads as a warning, not a plain success (audit D102).
            if (xp.notFound || xp.voidedInXero) fail('Payments updated from Xero — some need checking', xpSub);
            else toast('Payments updated from Xero', xpSub);
            // Success pop-ups are off in the portal (8 Dec 2026), so the button itself says what happened.
            btn.textContent = !xp.checked ? 'No invoices to check' : xp.updated ? xp.updated + ' updated from Xero' : 'Checked ' + xp.checked + ' — no changes';
            setTimeout(function () { btn.textContent = xpLabel; }, 5000);
            loadOverview(); if (state.section === 'invoices' && !state.invoiceId) loadInvoiceList();
          } catch (xe) { btn.textContent = xpLabel; throw xe; } finally { btn.disabled = false; }
          break;
        }
        case 'xero-copy':
          modal('Copy to Xero', '<p>Put a copy of <b>' + esc(btn.dataset.number) + '</b> ($' + esc(btn.dataset.total) + ', ' + esc(btn.dataset.payer) + ') in Xero as an approved invoice, awaiting payment?</p>' +
            '<div class="inv-note"><b>Nothing is emailed</b> to the client or the payer. The invoice keeps its number, dates and amounts.</div>' +
            '<div class="inv-warn">First check this work is not already in Xero under a different number: the portal only recognises <b>' + esc(btn.dataset.number) + '</b>. Once copied, the invoice can be voided but not reverted.</div>' +
            '<div id="inv-xero-msg" aria-live="polite"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="xero-push" data-id="' + esc(id) + '">Copy to Xero</button>');
          break;
        case 'xero-push': {
          // Pressed once. The server holds the invoice's lock and looks the number up in Xero before
          // creating anything, so a retry after a lost answer finds the copy instead of making another.
          btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Copying…';
          var xbox = document.getElementById('inv-xero-msg');
          if (xbox) xbox.innerHTML = '';
          try {
            var xr = await post('/invoices/' + id + '/xero', {}, 120000);
            if (xbox && xbox.isConnected) closeModal();
            toast(xr.already ? 'Already in Xero' : 'Copied to Xero', xr.adopted ? 'Xero already had this invoice; it is now linked.' : '');
          } catch (xe) {
            btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = 'Try again';
            var xmsg = xe.status === 0 ? 'No answer yet, so the copy may still be finishing. Trying again is safe: it never makes a second invoice.' : (xe.message || 'The copy failed');
            if (xbox && xbox.isConnected) xbox.innerHTML = '<div class="inv-error" role="alert">' + esc(String(xmsg).replace(/[.\s]+$/, '')) + '. Nothing was emailed.' +
              (xe.code !== 'XERO_NOT_SET_UP' ? '' : canSeeSettings() ? ' <button class="btn btn-xs" data-inv="goto" data-sec="settings">Open Billing settings</button>' : ' Ask the practice owner to set it.') + '</div>';
            else fail('Not copied to Xero', xmsg);
          }
          refreshDetail();
          break;
        }
        case 'send-go': await sendSelected(btn); break;
        case 'revert': {
          if (btn.dataset.why) {
            modal('Revert is not available', '<p>' + esc(btn.dataset.why) + '</p>', '<button class="btn primary" data-inv="close-modal">OK</button>');
            return;
          }
          var ri = state.detail && state.detail.invoice && state.detail.invoice.id === id ? state.detail.invoice : null;
          var rSent = !!ri && (ri.sent_status === 'SENT' || ri.sms_status === 'SENT' || ri.status === 'SENT');
          var rMsg = rSent
            ? 'Revert ' + ri.invoice_number + ' to a draft? It has already been sent' + (ri.sent_to ? ' to ' + ri.sent_to : '') + '. Correct it, finalise it and send it again: it keeps the number ' + ri.invoice_number + '.'
            : 'Revert this invoice to a draft so it can be edited? It has not been sent; finalise it again when ready.';
          if (!(await confirmIt(rMsg))) return;
          await post('/invoices/' + id + '/revert', {});
          toast('Back to draft', rSent ? 'Correct it, then Finalise and send it again' : undefined); refreshDetail(); break;
        }
        case 'email-open': {
          var ed = await get('/invoices/' + id + '/email-draft');
          var again = btn.getAttribute('data-resend') === '1';
          var di = again && state.detail && state.detail.invoice && state.detail.invoice.id === id ? state.detail.invoice : null;
          var prior = di ? 'It was sent ' + (di.sent_via === 'sms' ? 'by SMS' : di.sent_via === 'manual' ? '(marked sent)' : 'by email') + (di.sent_to ? ' to <b>' + esc(di.sent_to) + '</b>' : '') + (di.sent_at ? ' on ' + dt(di.sent_at) : '') + '. ' : '';
          modal(again ? 'Email again' : 'Email invoice', (again ? '<div class="inv-warn">' + prior + 'The same invoice — same number, amounts and PDF — is emailed again to the address below. Nothing on the invoice or in Xero changes. To change the invoice itself, Void it and send its replacement.</div>' : '') +
            '<form class="inv-form" id="inv-mail-form"><label class="wide">To<input name="to" type="email" value="' + esc(ed.to) + '"></label>' +
            '<label class="wide">Subject<input name="subject" value="' + esc(ed.subject) + '"></label>' +
            '<label class="wide">Message<textarea name="body" rows="12">' + esc(ed.body) + '</textarea></label></form>' +
            '<div class="inv-note">' + 'The invoice is attached as a PDF, and the Opal Therapy Pty Ltd signature is added at the end.' + (again ? '' : ' It is sent once.') + '</div><div id="inv-mail-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="email-go" data-id="' + esc(id) + '"' + (again ? ' data-resend="1"' : '') + '>' + (again ? 'Send again' : 'Send email') + '</button>', { wide: true });
          if (again) { var toIn = document.querySelector('#inv-mail-form input[name="to"]'); if (toIn) { toIn.focus(); toIn.select(); } }
          break;
        }
        case 'email-go': {
          var mf = document.getElementById('inv-mail-form');
          // "Send it again" (below) is the only way resend is ever asked for: shown once the server says an
          // earlier send did not finish (SEND_OUTCOME_UNKNOWN), after the owner has read that warning.
          var resend = btn.getAttribute('data-resend') === '1';
          btn.disabled = true;
          try {
            var mail = { to: mf.elements.to.value, subject: mf.elements.subject.value, body: mf.elements.body.value };
            if (resend) mail.resend = true;
            var mr = await post('/invoices/' + id + '/email', mail);
            closeModal(); toast(mr.sent ? (resend ? 'Invoice emailed again' : 'Invoice emailed') : 'Email is not configured', mr.sent ? mr.to : 'Nothing was sent', mr.sent ? undefined : 'warn'); refreshDetail();
          } catch (e) {
            btn.disabled = false;
            var mm = document.getElementById('inv-mail-msg');
            mm.innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>';
            if (e.code === 'SEND_OUTCOME_UNKNOWN') {
              mm.innerHTML += '<div class="inv-warn">The payer may already have this email. Only send it again once you have checked. ' +
                '<button class="btn btn-xs danger" data-inv="email-go" data-resend="1" data-id="' + esc(id) + '">Send it again</button></div>';
            }
          }
          break;
        }
        case 'sms-open': {
          var sd = await get('/invoices/' + id + '/email-draft');
          var off = !sd.sms.available;
          modal('Send SMS', (off ? '<div class="inv-warn">Sending invoices by SMS is not switched on yet (no SMS provider is set up). Nothing will be sent.</div>' : '') +
            '<form class="inv-form" id="inv-sms-form"><label class="wide">Mobile<input name="to" inputmode="tel" placeholder="04xx xxx xxx"></label></form><div class="inv-note">The SMS carries the invoice number, total, due date and its view link. It is sent once.</div><div id="inv-sms-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="sms-go" data-id="' + esc(id) + '"' + (off ? ' disabled' : '') + '>Send SMS</button>');
          break;
        }
        case 'sms-go': {
          var sf = document.getElementById('inv-sms-form');
          btn.disabled = true;
          try { await post('/invoices/' + id + '/sms', { to: sf.elements.to.value }); closeModal(); toast('SMS sent'); refreshDetail(); }
          catch (e) { btn.disabled = false; document.getElementById('inv-sms-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'mark-paid': case 'cancel-payment': {
          var paidMode = a === 'mark-paid';
          var why = await ask(paidMode ? 'Mark as paid — reason (recorded in the audit trail):' : 'Cancel payment — reason (recorded in the audit trail):', { value: '' });
          if (!why) return;
          await post('/invoices/' + id + '/' + a, { reason: why });
          toast(paidMode ? 'Marked as paid' : 'Payment cancelled', paidMode ? 'Recorded by hand — the invoice is Paid' : 'No payment is recorded on it now'); refreshDetail(); break;
        }
        case 'bulk-send': await openBulkSend(); break;
        case 'bulk-send-go': {
          var bdx = document.getElementById('inv-backdrop');
          bdx.__ids = Array.prototype.slice.call(bdx.querySelectorAll('input[data-bulk]:checked')).map(function (c) { return c.dataset.bulk; });
          if (!bdx.__ids.length) {
            var sr = document.getElementById('inv-send-result');
            if (sr) sr.innerHTML = '<div class="inv-error" role="alert">Tick at least one invoice to send.</div>';
            return;
          }
          await sendSelected(btn); break;
        }
        case 'email': {
          var inv = state.detail && state.detail.invoice;
          var resend = !!(inv && inv.sent_status === 'SENT');
          if (resend && !(await confirmIt('This invoice was already sent' + (inv.sent_to ? ' to ' + inv.sent_to : '') + '. Send it again?'))) return;
          var addr = await ask('Email the final PDF to:', { value: (inv && inv.payer_email) || '' });
          if (!addr) return;
          var er = await post('/invoices/' + id + '/email', { to: addr, resend: resend });
          toast(er.sent ? 'Invoice emailed' : 'Email is not configured', er.sent ? addr : 'Send it yourself and use Mark sent', er.sent ? undefined : 'warn');
          refreshDetail(); break;
        }
        case 'payment': {
          modal('Record payment', '<form class="inv-form" id="inv-pay-form"><label>Amount (AUD)<input name="amount" inputmode="decimal" value="' + esc(btn.dataset.outstanding || '') + '"></label><label>Paid on<input type="date" name="paidOn" value="' + ymdLocal(new Date()) + '"></label><label>Method<select name="method"><option>EFT</option><option>Plan manager remittance</option><option>Card</option><option>Other</option></select></label><label>Reference<input name="reference"></label></form><div id="inv-pay-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-payment" data-id="' + esc(id) + '">Record payment</button>');
          break;
        }
        case 'save-payment': {
          var pf = document.getElementById('inv-pay-form');
          try {
            await post('/invoices/' + id + '/payments', { amount: pf.elements.amount.value, paidOn: pf.elements.paidOn.value, method: pf.elements.method.value, reference: pf.elements.reference.value });
            closeModal(); toast('Payment recorded'); refreshDetail();
          } catch (e) { document.getElementById('inv-pay-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'edit-header': {
          var iv = state.detail.invoice;
          modal('Edit draft ' + iv.invoice_number, '<form class="inv-form" id="inv-hdr-form"><label>Issue date<input type="date" name="issueDate" value="' + esc(iv.issue_date) + '"></label><label>Due date<span class="inv-dim">7 days after the issue date. Sending the invoice issues it that day.</span></label>' +
            '<label class="wide">Notes (printed)<textarea name="notes">' + esc(iv.notes || '') + '</textarea></label>' +
            '<label>Invoice to<input name="payerName" value="' + esc(iv.payer_name || '') + '"></label><label>Payer email<input name="payerEmail" value="' + esc(iv.payer_email || '') + '"></label><label>Payer reference<input name="payerReference" value="' + esc(iv.payer_reference || '') + '"></label>' +
            '<label class="wide">Reason (required if the recipient changes)<input name="reason"></label></form><div class="inv-note">A recipient corrected here applies to this draft only; correct the client\'s billing profile so future invoices follow.</div><div id="inv-hdr-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-header" data-id="' + esc(iv.id) + '">Save</button>', { wide: true });
          break;
        }
        case 'save-header': {
          var hf = document.getElementById('inv-hdr-form'), cur = state.detail.invoice, b = { issueDate: hf.elements.issueDate.value, notes: hf.elements.notes.value };
          ['payerName', 'payerEmail', 'payerReference'].forEach(function (k) {
            var col = { payerName: 'payer_name', payerEmail: 'payer_email', payerReference: 'payer_reference' }[k];
            if ((hf.elements[k].value || '') !== (cur[col] || '')) b[k] = hf.elements[k].value;
          });
          if (b.payerName !== undefined || b.payerEmail !== undefined || b.payerReference !== undefined) { b.reason = hf.elements.reason.value; if (!cur.payer_type) b.payerType = 'PLAN_MANAGER'; }
          try { await patch('/invoices/' + id, b); closeModal(); refreshDetail(); }
          catch (e) { document.getElementById('inv-hdr-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'calc': {
          var row = document.getElementById('calc-' + btn.dataset.line);
          if (row) {
            var opening = row.hidden || row.dataset.invClosing === '1';
            foldCalcRow(row, opening);
            btn.setAttribute('aria-expanded', String(opening));
            if (btn.classList.contains('inv-tb-btn')) btn.textContent = opening ? 'Hide travel breakdown' : 'Travel breakdown';
          }
          break;
        }
        case 'edit-line': {
          var l = lineById(btn.dataset.line);
          modal('Edit line', '<form class="inv-form" id="inv-line-form"><label class="wide">Description<input name="description" value="' + esc(l.description) + '"></label><label>Quantity<input name="quantity" value="' + esc(l.quantity) + '"></label><label>Unit price<input name="unitPrice" value="' + esc(l.unit_price) + '"></label><label class="wide">Reason (required for quantity or price)<input name="reason"></label></form><div class="inv-note">The amount is recalculated on the server as quantity × unit price. The original calculation and your override are both kept.</div><div id="inv-line-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-line" data-line="' + esc(l.id) + '">Save</button>');
          break;
        }
        case 'save-line': {
          var lf = document.getElementById('inv-line-form'), orig = lineById(btn.dataset.line), body = {};
          if (lf.elements.description.value !== orig.description) body.description = lf.elements.description.value;
          if (Number(lf.elements.quantity.value) !== Number(orig.quantity)) body.quantity = lf.elements.quantity.value;
          if (Number(lf.elements.unitPrice.value) !== Number(orig.unit_price)) body.unitPrice = lf.elements.unitPrice.value;
          if (lf.elements.reason.value) body.reason = lf.elements.reason.value;
          try { await patch('/invoices/' + state.invoiceId + '/lines/' + btn.dataset.line, body); closeModal(); refreshDetail(); }
          catch (e) { document.getElementById('inv-line-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'remove-line': case 'restore-line': {
          // Pressed once: a second click (a double-click) while it saves is ignored, never a "Line is not active" error (audit A7).
          if (btn.disabled) return;
          if (state.editMode) {
            btn.disabled = true;
            try { await post('/invoices/' + state.invoiceId + '/lines/' + btn.dataset.line + '/' + (a === 'remove-line' ? 'remove' : 'restore'), { reason: a === 'remove-line' ? 'Removed on the invoice' : 'Restored on the invoice' }); }
            catch (le) { btn.disabled = false; throw le; }
            refreshDetail(); break;
          }
          var reason = await ask(a === 'remove-line' ? 'Why remove this charge? (kept in the audit trail; re-running will not add it back)' : 'Why restore this charge?');
          if (!reason) return;
          await post('/invoices/' + state.invoiceId + '/lines/' + btn.dataset.line + '/' + (a === 'remove-line' ? 'remove' : 'restore'), { reason: reason });
          refreshDetail(); break;
        }
        case 'add-line': {
          await loadItemCodes();
          modal('Add line', '<form class="inv-form" id="inv-add-form"><label class="wide">Description<input name="description"></label><label>Item code' + codeSelect('', 'name="itemCode"') + '</label><label>Service date<input type="date" name="serviceDate"></label><label>Quantity<input name="quantity" value="1"></label><label>Unit price<input name="unitPrice"></label><label class="wide">Reason<input name="reason"></label></form><div id="inv-add-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-add-line">Add</button>');
          break;
        }
        case 'save-add-line': {
          var af = document.getElementById('inv-add-form'), ab = {};
          Array.prototype.forEach.call(af.elements, function (e) { if (e.name && e.value) ab[e.name] = e.value; });
          try { await post('/invoices/' + state.invoiceId + '/lines', ab); closeModal(); refreshDetail(); }
          catch (e) { document.getElementById('inv-add-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'open-client': await openClient(btn.dataset.client); break;
        case 'payer-new': openPayer(null); break;
        case 'payer-edit': openPayer(btn.dataset.id); break;
        case 'payer-save': await savePayer(btn.dataset.id || null); break;
        case 'payers-import': {
          var pm = document.getElementById('inv-py-msg');
          btn.disabled = true; pm.innerHTML = '<div class="inv-note">Reading every Splose invoice…</div>';
          try { var pi = await post('/payers/import-splose'); pm.innerHTML = '<div class="inv-ok">Read ' + pi.invoices + ' Splose invoices for ' + pi.clients + ' clients: ' + pi.payers + ' payers (' + pi.newPayers + ' new), ' + pi.newInvoices + ' invoices newly recorded.</div>'; await loadPayers(''); }
          catch (e) { pm.innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          btn.disabled = false;
          break;
        }
        case 'save-client': await saveClient(btn.dataset.client); break;
        case 'mmm-override': {
          var z = document.getElementById('inv-mmm-zone').value, rs = document.getElementById('inv-mmm-reason').value;
          try { await put('/clients/' + encodeURIComponent(btn.dataset.client) + '/mmm-override', { zone: z || null, reason: rs }); toast('MMM override saved'); await openClient(btn.dataset.client); }
          catch (e) { document.getElementById('inv-client-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'mmm-refresh': await post('/clients/' + encodeURIComponent(btn.dataset.client) + '/mmm/refresh'); await openClient(btn.dataset.client); break;
        case 'import-splose': {
          try { var ir = await post('/clients/' + encodeURIComponent(btn.dataset.client) + '/import-splose'); toast('Imported from Splose', ir.imported.length ? ir.imported.join(', ') : 'Nothing blank to fill'); await openClient(btn.dataset.client); }
          catch (e) { document.getElementById('inv-client-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'reprocess': {
          var label0 = btn.textContent;
          btn.disabled = true; btn.textContent = 'Reprocessing…';
          var rp;
          try { rp = await post('/issues/' + id + '/reprocess'); }
          catch (e) { btn.textContent = label0; throw e; }
          toast(rp.issueStatus === 'RESOLVED' ? 'Resolved' : 'Reprocessed', rp.issueStatus === 'OPEN' ? 'Still needs attention — check the record' : '');
          loadOverview(); go('attention'); break;
        }
        case 'dismiss': {
          // Say what Dismiss really does before it does it.
          var di = state.issueCache[id] || {};
          if (['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING', 'CLIENT_DOB_MISSING'].indexOf(di.issue_type) >= 0) {
            if (!(await confirmIt('While a draft is held for it, this item stays until the client’s details are filled in; otherwise it is hidden until the next update. Dismiss it?'))) break;
          } else if (['INVOICED_LINE_DIFFERS', 'SOURCE_CHANGED_AFTER_FINALISE', 'TRIP_ALLOCATION_CHANGED', 'SPLOSE_DOUBLE_BILLED'].indexOf(di.issue_type) >= 0) {
            if (!(await confirmIt('The invoice has already gone out and stays exactly as it is. Dismiss this item (nothing is billed or changed)?'))) break;
          } else if (di.severity === 'BLOCKING') {
            if (!(await confirmIt('Dismissing this means what it holds back will NOT be billed, and you will not be asked again. To bill it, open the item and fix it instead. Dismiss anyway?'))) break;
          }
          // One dismissal per press: a second click while it is on its way does nothing (audit B203).
          if (btn.disabled) break;
          btn.disabled = true;
          var dr;
          try { dr = await post('/issues/' + id + '/dismiss', {}); } catch (de) { btn.disabled = false; throw de; }
          // Still holding a draft: it stays, and says so (fix12 G1-1).
          if (dr && dr.reraised) { btn.disabled = false; toast('Still needed', dr.message || 'This holds the draft until the client’s details are filled in.'); loadOverview(); go('attention'); break; }
          loadOverview(); if (state.section === 'attention' && !state.invoiceId) removeIssueRow(id); else go('attention'); break;
        }
        case 'manual-route': {
          modal('Enter route manually', '<div class="inv-note">Google could not route this leg. Enter the drive time and distance you verified; it is stored for future runs and audited.</div><div class="inv-kv"><div class="k">From</div><div>' + esc(btn.dataset.o) + '</div><div class="k">To</div><div>' + esc(btn.dataset.d) + '</div></div>' +
            '<form class="inv-form" id="inv-route-form" style="margin-top:10px"><label>Minutes<input name="minutes" inputmode="numeric"></label><label>Kilometres<input name="km" inputmode="decimal"></label><label class="wide">Reason / source<input name="reason"></label></form><div id="inv-route-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-route" data-o="' + esc(btn.dataset.o) + '" data-d="' + esc(btn.dataset.d) + '">Save route</button>');
          break;
        }
        case 'save-route': {
          var rf = document.getElementById('inv-route-form');
          try { await post('/routes/manual', { origin: btn.dataset.o, destination: btn.dataset.d, minutes: rf.elements.minutes.value, km: rf.elements.km.value, reason: rf.elements.reason.value }); closeModal(); toast('Route saved', 'Reprocess the item to apply it'); }
          catch (e) { document.getElementById('inv-route-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'open-event': {
          // The source link is a reference: remember where it was followed from, for Back.
          // Wide screen: the calendar slides in beside the invoice instead (split screen) — no Back chip.
          if (split.canOpen()) { split.open(btn.dataset.event, btn.dataset.date || null); break; }
          var dInv = state.invoiceId && state.detail && state.detail.invoice && state.detail.invoice.id === state.invoiceId ? state.detail.invoice : null;
          showReturnChip(dInv ? { invoiceId: dInv.id, label: dInv.invoice_number } : { section: state.section, label: SECTION_LABEL[state.section] || 'Invoicing' });
          var evKey = 'E-' + btn.dataset.event;
          if (typeof window.switchTab === 'function') window.switchTab('calendar');
          window.__pendingEventDetailId = evKey;
          // The calendar opens it once its events are loaded (or right away if they are).
          setTimeout(function () { if (typeof window.__openPendingEventDetail === 'function') window.__openPendingEventDetail(); }, 60);
          break;
        }
        case 'adjust-travel': {
          if (window.TravelAdjust) window.TravelAdjust.open(btn.dataset.date || null, btn.dataset.prac || null);
          break;
        }
        case 'attn-row': {
          var it = state.issueCache[id];
          if (!it) break;
          document.querySelectorAll('.inv-attn-row.picked').forEach(function (x) { x.classList.remove('picked'); });
          btn.classList.add('picked');
          // 1. The calendar always slides in beside the list: on the item's event
          //    (highlighted), else its day, else — a client item with no date (payer,
          //    NDIS number, MMM zone) — the client's session on the invoice it holds
          //    up, else this week (6 Dec 2026).
          var itDay = String(it.service_date || '').slice(0, 10) || null;
          // A client item points at the client's latest session: open on that session's week.
          if (!itDay && it.event_start) {
            var es = new Date(it.event_start);
            if (!isNaN(es)) itDay = es.getFullYear() + '-' + String(es.getMonth() + 1).padStart(2, '0') + '-' + String(es.getDate()).padStart(2, '0');
          }
          if (split.canOpen()) {
            if (it.event_id) { split.open(it.event_id, itDay); split.markAttention(); btn.classList.add('picked'); }
            else if (itDay) split.open(null, itDay);
            else {
              var nowD = new Date();
              split.open(null, nowD.getFullYear() + '-' + String(nowD.getMonth() + 1).padStart(2, '0') + '-' + String(nowD.getDate()).padStart(2, '0'));
              if (it.invoice_id) {
                fetchDetail(it.invoice_id).then(function (d) {
                  var ls = ((d && d.lines) || []).filter(function (l) { return l.line_status === 'ACTIVE' && l.calendar_event_id; });
                  var l = ls.filter(function (x) { return x.component === 'SESSION'; })[0] || ls[0];
                  if (l && split.active() && btn.classList.contains('picked')) split.open(l.calendar_event_id, String(l.service_date || '').slice(0, 10) || null);
                }).catch(function () { /* stays on this week */ });
              }
            }
          }
          // 2. The card unfolds with what is needed to fix it.
          await expandAttn(btn, it);
          break;
        }
        case 'attn-collapse': collapseAttn(); flushAttention(); break;
        case 'attn-panel': break;
        case 'attn-goto': {
          // The invoice an item is about, opened in place (owner, 4 Dec 2026): beside
          // the calendar with its event picked when the screen is wide enough.
          var gi = state.issueCache[id];
          if (!gi || !gi.invoice_id) break;
          var gDate = String(gi.service_date || '').slice(0, 10) || null;
          if (gi.event_id && split.canOpen()) split.open(gi.event_id, gDate);
          openInvoice(gi.invoice_id, gi.event_id ? { eventId: gi.event_id } : undefined);
          break;
        }
        case 'split-details': {
          if (typeof window.openBlockDetail === 'function') window.openBlockDetail(btn.dataset.session, { details: true });
          break;
        }
        case 'to-calendar': {
          if (typeof window.switchTab === 'function') window.switchTab('calendar');
          break;
        }
        case 'new-trip': await openNewTrip(); break;
        case 'create-trip': {
          try { var ct = await post('/trips', readTripForm()); closeModal(); if (!document.getElementById('view-invoicing').classList.contains('active')) switchToInvoicing(function () { openTrip(ct.trip.id); }); else openTrip(ct.trip.id); }
          catch (e) { document.getElementById('inv-trip-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'open-trip': closeModal(); openTrip(id, btn.dataset.tab); break;
        case 'trips-back': state.tripId = null; go('trips'); break;
        case 'trip-tab': state.tripTab = btn.dataset.tab; renderTripDetail(section(), state.tripId); break;
        case 'edit-trip': {
          if (!state.practitioners.length) state.practitioners = (await get('/practitioners')).practitioners;
          modal('Edit trip', tripForm(state.tripData.trip), '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-trip" data-id="' + esc(id) + '">Save</button>', { wide: true });
          break;
        }
        case 'save-trip': {
          try { await put('/trips/' + id, readTripForm()); closeModal(); openTrip(id, state.tripTab); }
          catch (e) { document.getElementById('inv-trip-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'gen-trip': {
          if (!(await confirmIt('Generate draft invoices for every participating client on this trip? Sessions, travel and the shared trip-cost allocation are grouped per client. Re-running never duplicates charges.'))) return;
          btn.disabled = true; btn.textContent = 'Generating…';
          var g = await post('/trips/' + id + '/generate');
          var sm = g.summary;
          modal('Trip invoices generated', '<div class="inv-summary"><div><b>' + sm.invoicesCreated + '</b><span>invoices created</span></div><div><b>' + sm.invoicesUpdated + '</b><span>drafts updated</span></div><div><b>' + sm.sessionsIncluded + '</b><span>sessions</span></div><div><b>' + sm.travelAllocations + '</b><span>travel allocations</span></div><div><b>' + (sm.tripCostAllocations || 0) + '</b><span>trip-cost allocations</span></div><div><b>' + sm.itemsNeedAttention + '</b><span>need attention</span></div></div>' +
            (sm.trip ? '<div class="inv-note">Eligible shared costs ' + aud(sm.trip.eligibleSharedCosts) + ' across ' + sm.trip.clientCount + ' clients · allocated ' + aud(sm.trip.allocated) + ' · unallocated ' + aud(sm.trip.unallocated) + '</div>' : ''),
            '<button class="btn" data-inv="close-modal">Close</button>');
          state.tripTab = 'invoices'; openTrip(id, 'invoices'); loadOverview(); break;
        }
        case 'trip-add-client': {
          var cid = document.getElementById('inv-trip-add-client').value.trim();
          if (!cid) return;
          await post('/trips/' + id + '/clients', { clientId: cid }); openTrip(id, 'clients'); break;
        }
        case 'trip-client': {
          var inc = btn.dataset.included === '1';
          modal('Trip allocation input', '<form class="inv-form" id="inv-tc-form"><label class="check"><input type="checkbox" name="included"' + (inc ? ' checked' : '') + '> Included in the trip-cost allocation</label><label>Weight (manual weighted method)<input name="weight" value="' + esc(btn.dataset.weight) + '"></label><label class="wide">Reason (required)<input name="reason"></label></form><div id="inv-tc-msg"></div>',
            '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-trip-client" data-id="' + esc(id) + '" data-client="' + esc(btn.dataset.client) + '">Save</button>');
          break;
        }
        case 'save-trip-client': {
          var tf = document.getElementById('inv-tc-form');
          try { await put('/trips/' + id + '/clients/' + encodeURIComponent(btn.dataset.client), { included: tf.elements.included.checked, weight: tf.elements.weight.value, reason: tf.elements.reason.value }); closeModal(); openTrip(id, 'clients'); }
          catch (e) { document.getElementById('inv-tc-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'add-cost': {
          var cf = document.getElementById('inv-cost-form'), cb = {};
          Array.prototype.forEach.call(cf.elements, function (e) { if (e.name && e.value !== '') cb[e.name] = e.value; });
          await post('/trips/' + id + '/costs', cb); toast('Cost added'); openTrip(id, 'costs'); break;
        }
        case 'del-cost': {
          if (!(await confirmIt('Remove this cost from the trip? (kept in the audit trail)'))) return;
          await api('DELETE', '/trips/' + id + '/costs/' + btn.dataset.cost); openTrip(id, 'costs'); break;
        }
        case 'splose-watch-now': {
          btn.disabled = true;
          var wl = document.querySelector('.inv-splose-watch');
          try {
            var wr = await post('/splose-watch/run');
            if (wr && wr.skipped) toast('Splose not checked', wr.skipped === 'off' ? 'Check Splose invoicing is off' : wr.skipped === 'not_connected' ? 'Splose is not connected' : 'Splose could not be read just now');
            else {
              if (wr.failed) fail('Splose checked, but ' + wr.failed + ' Splose invoice' + (wr.failed === 1 ? '' : 's') + ' could not be re-checked', 'Tried again at the next look');
              else toast('Splose checked', (wr.renumbered && wr.renumbered.length ? wr.renumbered.length + ' renumbered · ' : '') + (wr.sessionsRechecked || 0) + ' sessions rechecked');
              if (wl) wl.firstChild.textContent = sploseWatchLine({ sploseInvoiceCheck: true, sploseWatchLastAt: wr.at, sploseWatchLastResult: wr }) + ' ';
            }
          } finally { btn.disabled = false; }
          break;
        }
        case 'save-settings': {
          var sb = settingsPatch(), smsg = document.getElementById('inv-settings-msg');
          if (Object.keys(sb).length === 1) { smsg.innerHTML = '<span class="inv-dim">Nothing has been changed.</span>'; break; }
          // A number out of range is pointed at on the form, opening Advanced when it is in there.
          var sform = document.getElementById('inv-settings-form');
          if (!sform.checkValidity()) {
            if (sform.querySelector('#inv-set-advanced :invalid')) document.getElementById('inv-set-advanced').open = true;
            sform.reportValidity(); break;
          }
          btn.disabled = true;
          try {
            await put('/settings', sb);
            await renderSettings(section());
            smsg = document.getElementById('inv-settings-msg');
            if (smsg) smsg.innerHTML = '<div class="inv-ok">Saved.</div>';
          } catch (e) {
            btn.disabled = false;
            smsg.innerHTML = '<div class="inv-error" role="alert">' + esc(e.message) + (e.code === 'SETTINGS_CHANGED' ? ' <button class="btn btn-xs" data-inv="goto" data-sec="settings">Reload settings</button>' : '') + '</div>';
          }
          break;
        }
        case 'new-rate-card': case 'copy-rate-card': case 'edit-rate-card': {
          var cards = state.settings.rateCards;
          var base = cards.find(function (c) { return c.id === id; }) || cards[0];
          var isNew = a !== 'edit-rate-card';
          modal(isNew ? 'New rate card version' : 'Edit rate card', rateCardEditor(base, isNew), '<button class="btn" data-inv="close-modal">Cancel</button><button class="btn primary" data-inv="save-rate-card" data-id="' + (isNew ? '' : esc(base.id)) + '">Save</button>', { wide: true });
          break;
        }
        case 'save-rate-card': {
          try {
            var rc = readRateCard();
            if (id) await put('/rate-cards/' + id, rc); else await post('/rate-cards', rc);
            closeModal(); toast('Prices saved'); refreshRateCards();
          } catch (e) { document.getElementById('inv-rc-msg').innerHTML = '<div class="inv-error">' + esc(e.message) + '</div>'; }
          break;
        }
        case 'retire-rate-card': {
          var endDate = await ask('Last date this card applies (YYYY-MM-DD):');
          if (!endDate) return;
          await put('/rate-cards/' + id, { effectiveTo: endDate }); await refreshRateCards(); break;
        }
        default: return;
      }
    } catch (e) {
      fail(e.message || 'Something went wrong');
      if (btn.disabled) { btn.disabled = false; }
      // Renumbered on the way to Xero: the page shows the new number at once (audit D303).
      if (e.code === 'XERO_NUMBER_RENUMBERED' && state.invoiceId) { if (busy && state.busyInvoice === busy) state.busyInvoice = null; closeModal(); refreshDetail(); }
    } finally {
      if (busy && state.busyInvoice === busy) {
        state.busyInvoice = null;
        // A live update that arrived meanwhile is caught up now (a cancelled action draws nothing else).
        if (state.missedRefresh) { state.missedRefresh = false; if (state.invoiceId === busy) refreshDetail(); }
      }
    }
  }

  document.addEventListener('mouseover', function (e) {
    var t = e.target && e.target.closest && e.target.closest('#inv-root [data-inv="open"][data-id]');
    if (t) prefetchDetail(t.dataset.id);
  });
  document.addEventListener('click', function (e) {
    // A date-filter picker closes on any click outside it.
    if (document.querySelector('.inv-dpop') && !(e.target.closest && e.target.closest('.inv-dfilter'))) closeDateFilter();
    // Typing, ticking and choosing inside an unfolded attention card are not a click on the card.
    if (e.target.closest && e.target.closest('.inv-attn-expand') && !e.target.closest('button[data-inv]')) return;
    var t = e.target.closest && e.target.closest('[data-inv]');
    if (t && (t.closest('#view-invoicing') || t.closest('#inv-backdrop') || t.closest('#inv-cal-billing'))) {
      if (t.tagName === 'TR' && e.target.closest('button, a, select, input, td.inv-sel')) return;
      e.preventDefault();
      // The list moves under the pointer when a fix is saved or a row leaves: the second click of a
      // double-click (or one straight after) never lands on another row's Dismiss (audit B301).
      if (t.dataset.inv === 'dismiss' && (e.detail > 1 || Date.now() < (state.listQuietUntil || 0))) return;
      act(t);
      return;
    }
    // Range presets in the Complete invoicing modal.
    var rb = e.target.closest && e.target.closest('#inv-backdrop [data-range]');
    if (rb) {
      var bd = document.getElementById('inv-backdrop');
      rb.parentElement.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b === rb); });
      var rng = bd.__ranges && bd.__ranges[rb.dataset.range];
      if (rng) { document.getElementById('inv-run-from').value = rng[0]; document.getElementById('inv-run-to').value = rng[1]; runWords(); }
      else { var fi = document.getElementById('inv-run-from'); fi.focus(); try { if (fi.showPicker) fi.showPicker(); } catch (_) {} }
      return;
    }
    var sub = e.target.closest && e.target.closest('#inv-subnav button');
    if (sub) { go(sub.dataset.sec); return; }
    var tab = e.target.closest && e.target.closest('.tab[data-tab="invoicing"]');
    if (tab) setTimeout(boot, 50);
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('#view-invoicing th[data-inv="sort"], #view-invoicing .inv-attn-row')) { e.preventDefault(); act(e.target); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'inv-att-sel') {
      put('/events/' + t.dataset.event + '/attendance', { attendance: t.value || null, reason: 'Set from the calendar' })
        .then(function () { toast('Billing mark saved', 'Linked drafts are flagged for regeneration'); })
        .catch(function (err) { fail(err.message); });
      return;
    }
    if (t.id === 'inv-mmm-sel') {
      put('/events/' + t.dataset.event + '/mmm', { zone: t.value || null, reason: 'Set from the calendar' })
        .then(function (r) {
          toast('MMM zone saved', 'Run invoicing again to reprice this session');
          var row = t.closest('.row2');
          if (row && r.mmm) {
            var help = document.getElementById('inv-mmm-help');
            if (help) help.remove();
            row.outerHTML = mmmRow(t.dataset.event, r.mmm);
          }
        })
        .catch(function (err) { fail(err.message); });
      return;
    }
    if (t.dataset && t.dataset.invCostMode) {
      put('/trips/' + t.dataset.trip + '/costs/' + t.dataset.invCostMode, { billableMode: t.value })
        .then(function () { toast('Cost classified'); if (state.tripId) openTrip(state.tripId, 'costs'); })
        .catch(function (err) { fail(err.message); });
      return;
    }
    if (t.dataset && t.dataset.invReceipt) {
      var file = t.files && t.files[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) { toast('Receipt must be under 8 MB'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var b64 = String(reader.result).split(',')[1] || '';
        post('/trips/' + t.dataset.trip + '/costs/' + t.dataset.invReceipt + '/receipt', { fileName: file.name, mime: file.type, base64: b64 })
          .then(function () { toast('Receipt attached'); openTrip(t.dataset.trip, 'costs'); })
          .catch(function (err) { fail(err.message); });
      };
      reader.readAsDataURL(file);
    }
  });

  // ── Boot ─────────────────────────────────────────────────────────────────
  var lastBoot = 0;
  /* Calendar → invoicing, at once (4 Dec 2026): the server re-prices the drafts
     a calendar change touches within seconds and notes which invoices changed
     (GET /live, behind the invoicing permission). The tab refreshes what is on
     screen; the calendar says which invoice the change went to. */
  var toastedFlags = {}, FLAG_TOAST_QUIET_MS = 10000;
  function onInvoicingUpdated(p) {
    p = p || {};
    var invs = Array.isArray(p.invoices) ? p.invoices : [], flagged = Array.isArray(p.flagged) ? p.flagged : [];
    invs.forEach(function (i) { invalidateDetail(i.id); });
    if (invs.length) state.lastPush = { at: p.at || new Date().toISOString(), text: 'Updated from the calendar: ' + invs.map(function (i) { return i.invoice_number; }).join(', ') };
    var view = document.getElementById('view-invoicing');
    if (view && view.classList.contains('active')) {
      var el = section();
      if (state.invoiceId && state.section === 'invoices') {
        if (invs.some(function (i) { return i.id === state.invoiceId; }) || flagged.some(function (f) { return f.invoice_id === state.invoiceId; })) {
          // An action on this invoice is still running (e.g. Finalise): its own refresh follows; a redraw now would undo "Finalising…".
          if (state.busyInvoice !== state.invoiceId) refreshDetail(); else state.missedRefresh = true;
        }
        else overviewSoon();
      } else {
        // Quietly: the rows on screen stay until the new ones arrive (no loading rows per update).
        if (el && state.section === 'invoices') loadInvoiceList().catch(function () {});
        else if (el && state.section === 'attention') refreshAttention();
        overviewSoon();
      }
    }
    var cal = document.getElementById('view-calendar');
    // A run may have frozen a past day's travel: an open calendar reads it again (fix12 G2-2).
    if (cal && cal.classList.contains('active') && typeof window.refreshFrozenTravel === 'function') {
      try { window.refreshFrozenTravel(); } catch (_) { /* the calendar catches up on its next redraw */ }
    }
    // On the Calendar only what needs the owner is said (owner, 7 Dec 2026): a draft
    // quietly following the calendar is routine, so no "Invoice updated" toast —
    // the red "no longer matches the calendar" warnings stay.
    if (cal && cal.classList.contains('active') && typeof window.showToast === 'function') {
      // One warning per invoice and item (fix12 G1-4): the same change can arrive
      // as two flagged rows (its session and travel lines), and again from the
      // split screen's own re-price and the live poll — said once.
      var nowT = Date.now();
      flagged.forEach(function (f) {
        var fk = (f.invoice_id || f.invoice_number || f.id || '') + '|' + (f.issue_type || '');
        if (toastedFlags[fk] && nowT - toastedFlags[fk] < FLAG_TOAST_QUIET_MS) return;
        toastedFlags[fk] = nowT;
        window.showToast((f.invoice_number ? f.invoice_number + ' ' : 'An invoice ') + 'no longer matches the calendar',
          f.issue_type === 'INVOICED_LINE_DIFFERS' ? 'It is finalised, so it was not changed — review it in Invoicing.' : 'A hand-edited line was kept — review it in Invoicing.', 'warn');
      });
    }
  }
  // The shell has no socket client (CSP): ask every few seconds while the
  // Invoicing or Calendar tab is on screen. Someone without invoicing access
  // gets 403 once and stops asking.
  var live = { seq: -1, off: false, busy: false, fails: 0, until: 0 };
  /* Has the server said yes to invoicing for this person (the live poll answered)? */
  function canInvoice() { return !live.off && live.seq >= 0; }
  function viewOn(id) { var v = document.getElementById(id); return !!(v && v.classList.contains('active')); }
  async function pollLive() {
    if (live.off || live.busy || document.hidden) return;
    var nowMs = Date.now();
    if (nowMs < live.until) return;   // backing off after the server failed
    // Every 1.5 s on Invoicing (and beside the calendar), every 5 s on the Calendar
    // alone — its own saves re-price straight away, this only catches other
    // people's changes and Outlook / Splose (owner, 7 Dec 2026: instant).
    var every = split.active() || viewOn('view-invoicing') ? 0 : 4900;
    if (live.last && nowMs - live.last < every) return;
    if (!viewOn('view-invoicing') && !viewOn('view-calendar')) return;
    live.last = nowMs;
    live.busy = true;
    try {
      var r = await get('/live?after=' + live.seq);
      var first = live.seq < 0;
      live.seq = r.seq;
      live.fails = 0;
      var pushes = first ? [] : (r.pushes || []);
      // A burst of changes is one refresh, not one per change.
      if (pushes.length) {
        var seen = {}, merged = { invoices: [], flagged: [], at: pushes[pushes.length - 1].at };
        pushes.slice().reverse().forEach(function (p) {   // newest first: the latest total wins
          (p.invoices || []).forEach(function (i) { if (!seen['i' + i.id]) { seen['i' + i.id] = 1; merged.invoices.push(i); } });
          (p.flagged || []).forEach(function (f) { if (!seen['f' + f.id]) { seen['f' + f.id] = 1; merged.flagged.push(f); } });
        });
        onInvoicingUpdated(merged);
      }
    } catch (e) {
      if (e && (e.status === 403 || e.status === 401 || /403|401|permission|sign in/i.test(String(e.message || '')))) live.off = true;
      else { live.fails++; live.until = Date.now() + Math.min(60000, 5000 * Math.pow(2, live.fails - 1)); }
    } finally { live.busy = false; }
  }
  setInterval(pollLive, 1500);
  setTimeout(pollLive, 1500);
  window.InvoicingLive = { onUpdated: onInvoicingUpdated, poll: pollLive };

  function boot() {
    var view = document.getElementById('view-invoicing');
    if (!view || !view.classList.contains('active')) return;
    // A tab click and the view observer can both fire for one switch.
    if (Date.now() - lastBoot < 400) return;
    lastBoot = Date.now();
    renderShell();
    loadOverview();
    if (!view.dataset.booted) { view.dataset.booted = '1'; go(state.section, { keepIds: true }); }
  }
  // While the tab is open, keep the cards and the sync line current (drafts update by themselves).
  setInterval(function () {
    var view = document.getElementById('view-invoicing');
    if (view && view.classList.contains('active') && !document.hidden && root() && root().dataset.ready) loadOverview();
  }, 60000);
  window.invoicingOpen = function (sec) { switchToInvoicing(function () { go(sec || 'invoices'); }); };
  window.invoicingCompleteInvoicing = openCompleteInvoicing;

  // The calendar bar exists from load; APP_USER arrives asynchronously.
  var tries = 0;
  (function waitForUser() {
    if (window.APP_USER) { ensureCalendarButton(); return; }
    if (tries++ < 60) setTimeout(waitForUser, 500);
  })();
  window.addEventListener('hashchange', function () { setTimeout(boot, 80); });
  // Boot whenever the view becomes visible, however it got there — a reload
  // on #invoicing (the route is restored after sign-in, past the load-time
  // boot), Back/Forward (history.replaceState fires no hashchange), or any
  // programmatic switchTab. Without this the tab sat on "Loading invoicing…".
  (function watchView() {
    var view = document.getElementById('view-invoicing');
    if (!view || typeof MutationObserver !== 'function') return;
    new MutationObserver(function () { if (view.classList.contains('active')) setTimeout(boot, 30); })
      .observe(view, { attributes: true, attributeFilter: ['class'] });
  })();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 300); });
  else setTimeout(boot, 300);

  // Node test hook (pure helpers only).
  if (typeof module !== 'undefined' && module.exports) module.exports = { dmy: dmy, money: money, mondayOf: mondayOf, ymdLocal: ymdLocal };
})();
