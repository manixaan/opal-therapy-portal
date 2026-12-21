/* Calendar billing-status icon (bottom-right of each billable tile).
 * grey = no invoice yet · orange = in a draft / finalised, unsent · green = sent / paid.
 * One batched fetch per visible week (cached 60 s), icons patched in place —
 * tiles are never re-rendered or blanked. Tiles are matched by their stable
 * E-<dbId> ids. A 403 (no manage_billing) quietly turns the feature off. */
(function () {
  'use strict';
  var TTL = 60000;
  var cache = {};            // "from|to" -> { at, map: { dbId: {status, invoiceNumber} } }
  var inflight = {};
  var disabled = false;
  var timer = null;
  var LABEL = { none: 'Billable — not on an invoice yet', draft: 'In a draft invoice', finalised: 'Invoice finalised, not sent yet',
    sent: 'Invoice sent', paid: 'Invoice paid' };
  var TONE = { none: 'none', draft: 'draft', finalised: 'draft', sent: 'sent', paid: 'sent' };
  var SVG = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 1h7v10l-1.2-.8-1.1.8-1.2-.8-1.2.8-1.1-.8-1.2.8z" fill="currentColor"/>' +
    '<path d="M4 4h4M4 6h4M4 8h2.5" stroke="#fff" stroke-width=".9" stroke-linecap="round"/></svg>';

  function range() {
    var d = (typeof DAY_DATES !== 'undefined' && DAY_DATES) || null;
    if (!d) return null;
    var v = Object.keys(d).map(function (k) { return d[k]; }).filter(Boolean).sort();
    return v.length ? { from: v[0], to: v[v.length - 1] } : null;
  }

  function tiles() { return document.querySelectorAll('.cal-grid .session[data-id^="E-"]'); }

  function tooltip(st) {
    return LABEL[st.status] + (st.invoiceNumber ? ' · ' + st.invoiceNumber : '');
  }

  function paint(map) {
    tiles().forEach(function (el) {
      var st = map[el.dataset.id.slice(2)];
      var ico = el.querySelector(':scope > .bill-ico');
      if (!st) {                                     // not billable (or not loaded): no icon
        if (ico && map.__complete) { ico.remove(); el.classList.remove('has-bill-ico'); }
        return;
      }
      if (!ico) {
        ico = document.createElement('span');
        ico.className = 'bill-ico';
        ico.setAttribute('role', 'img');
        ico.innerHTML = SVG;
        el.appendChild(ico);
        el.classList.add('has-bill-ico');
      }
      var tip = tooltip(st);
      if (ico.dataset.status !== st.status) { ico.dataset.status = st.status; ico.dataset.tone = TONE[st.status] || 'none'; }
      if (ico.title !== tip) { ico.title = tip; ico.setAttribute('aria-label', tip); }
    });
  }

  function load(force) {
    if (disabled) return;
    var r = range();
    if (!r || !tiles().length) return;
    var key = r.from + '|' + r.to;
    var hit = cache[key];
    if (hit) paint(hit.map);                         // instant, from cache
    if (!force && hit && Date.now() - hit.at < TTL) return;
    if (inflight[key]) return;
    inflight[key] = fetch('/api/invoicing/event-billing-status?from=' + r.from + '&to=' + r.to, { credentials: 'include' })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) { disabled = true; return null; }
        return res.ok ? res.json() : null;
      })
      .then(function (body) {
        if (!body || !Array.isArray(body.events)) return;
        var map = { __complete: true };
        body.events.forEach(function (e) { map[e.eventId] = { status: e.status, invoiceNumber: e.invoiceNumber }; });
        cache[key] = { at: Date.now(), map: map };
        var now = range();
        if (now && now.from + '|' + now.to === key) paint(map);
      })
      .catch(function () { /* keep whatever is shown */ })
      .then(function () { delete inflight[key]; });
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(function () { load(false); }, 150); }

  function onlyOurs(m) {
    for (var i = 0; i < m.addedNodes.length; i++) { var n = m.addedNodes[i]; if (!(n.classList && n.classList.contains('bill-ico'))) return false; }
    for (var j = 0; j < m.removedNodes.length; j++) { var r = m.removedNodes[j]; if (!(r.classList && r.classList.contains('bill-ico'))) return false; }
    return true;
  }

  // "Invoice now" toolbar shortcut: visible only when the Invoicing tab is (UI only —
  // /api/invoicing/* enforces manage_billing server-side).
  function invoicingAllowed() {
    var t = window.NAV_ALLOWED_TABS;
    if (Array.isArray(t) && t.length) return t.indexOf('invoicing') >= 0;
    return typeof window.tabPermissionHeld === 'function' && !!window.APP_USER && window.tabPermissionHeld('invoicing');
  }
  function syncInvoiceNow() {
    var b = document.getElementById('cal-invoice-now');
    if (!b) return;
    var show = invoicingAllowed();
    if (b.hidden === show) b.hidden = !show;
    if (!b.dataset.wired) {
      b.dataset.wired = '1';
      b.addEventListener('click', function () { if (typeof window.switchTab === 'function') window.switchTab('invoicing'); });
    }
  }

  function start() {
    syncInvoiceNow();
    var obs = new MutationObserver(function (muts) {
      syncInvoiceNow();
      for (var i = 0; i < muts.length; i++) {
        if (muts[i].type === 'childList' && !onlyOurs(muts[i])) { schedule(); return; }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) load(true); });
    schedule();
  }

  window.CalendarBillIcon = { refresh: function () { load(true); }, _paint: paint, _tooltip: tooltip };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
