/* Adjust travel — Invoicing (owner, 4 Dec 2026; backend billing/travel-adjust.js, migration 106).
 *
 * Pick a day: on the left, what happened that day (a simple calendar); on the
 * right, the invoices it is on with their travel lines highlighted; at the top,
 * the day's travel in minutes and its split across the day's clients, which
 * the owner can change — e.g. off a client whose funding is running low.
 * Limits (the server checks them again): the split adds up to no more than the
 * day's billable travel (never more than was travelled) and no client carries
 * more than its cap each way. A saved split is kept by every later re-sync;
 * "Use the rule book" returns the day to the automatic split.
 * Globals: window.TravelAdjust.open(date?, practitionerId?). No modules. */
(function () {
  'use strict';
  var S = { date: null, practitionerId: null, day: null, edit: {}, busy: false };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function r2(n) { return Math.round(Number(n) * 100) / 100; }
  function money(n) { return '$' + (Math.round(Number(n) * 100) / 100).toFixed(2); }
  function fmtMin(n) { var v = r2(n); return (v % 1 ? v.toFixed(2).replace(/0$/, '') : String(v)) + ' min'; }
  function hm(ts) { var d = new Date(ts); return isNaN(d) ? '' : d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' }); }
  function todayPerth() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
  function longDate(ymd) { var p = String(ymd).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); }
  function addDays(ymd, n) { return new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }

  async function api(method, path, body) {
    var r = await fetch('/api/invoicing' + path, { method: method, credentials: 'include', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) { var e = new Error(j.error || ('Request failed (' + r.status + ')')); e.status = r.status; e.code = j.code; throw e; }
    return j;
  }
  function toast(t, s, k) { if (typeof window.showToast === 'function') window.showToast(t, s, k); }

  /* ── Shell ─────────────────────────────────────────────────────────────── */
  function shell() {
    var o = document.getElementById('ta-overlay');
    if (o) return o;
    o = document.createElement('div');
    o.id = 'ta-overlay'; o.className = 'ta-overlay';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'ta-title');
    o.innerHTML =
      '<div class="ta-sheet">' +
        '<header class="ta-head">' +
          '<h2 id="ta-title">Adjust travel</h2>' +
          '<div class="ta-pick">' +
            '<button type="button" class="btn btn-xs" data-ta="prev" aria-label="Previous day">‹</button>' +
            '<input type="date" id="ta-date" aria-label="Day">' +
            '<button type="button" class="btn btn-xs" data-ta="next" aria-label="Next day">›</button>' +
            '<select id="ta-prac" aria-label="Practitioner" hidden></select>' +
          '</div>' +
          '<button type="button" class="detail-close" data-ta="close" aria-label="Close">×</button>' +
        '</header>' +
        '<div class="ta-body" id="ta-body"></div>' +
      '</div>';
    document.body.appendChild(o);
    o.addEventListener('click', onClick);
    o.addEventListener('input', onInput);
    o.addEventListener('change', function (e) {
      if (e.target.id === 'ta-date' && e.target.value) load(e.target.value, null);
      if (e.target.id === 'ta-prac') { S.practitionerId = e.target.value; resetEdit(); render(); }
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && o.classList.contains('open')) close(); });
    return o;
  }
  function open(date, practitionerId) {
    var o = shell();
    o.classList.add('open');
    document.body.classList.add('ta-open');
    load(date || S.date || addDays(todayPerth(), -1), practitionerId || null);
    setTimeout(function () { var d = document.getElementById('ta-date'); if (d) d.focus(); }, 50);
  }
  function close() {
    var o = document.getElementById('ta-overlay');
    if (o) o.classList.remove('open');
    document.body.classList.remove('ta-open');
  }

  async function load(date, practitionerId) {
    S.date = date; if (practitionerId) S.practitionerId = practitionerId;
    var di = document.getElementById('ta-date'); if (di) di.value = date;
    var body = document.getElementById('ta-body');
    if (body) body.innerHTML = '<div class="ta-empty">Loading ' + esc(longDate(date)) + '…</div>';
    try {
      S.day = await api('GET', '/travel-day?date=' + encodeURIComponent(date));
      var ps = S.day.practitioners || [];
      // Default to the practitioner with travel that day.
      if (!ps.some(function (p) { return p.userId === S.practitionerId; })) {
        var withTravel = ps.find(function (p) { return p.travel; });
        S.practitionerId = (withTravel || ps[0] || {}).userId || null;
      }
      var sel = document.getElementById('ta-prac');
      if (sel) {
        sel.hidden = ps.length < 2;
        sel.innerHTML = ps.map(function (p) { return '<option value="' + esc(p.userId) + '"' + (p.userId === S.practitionerId ? ' selected' : '') + '>' + esc(p.name || 'Practitioner') + (p.travel ? '' : ' (no travel)') + '</option>'; }).join('');
      }
      resetEdit();
      render();
    } catch (e) {
      if (body) body.innerHTML = '<div class="ta-empty ta-bad">' + esc(e.message) + '</div>';
    }
  }
  function current() { return ((S.day && S.day.practitioners) || []).find(function (p) { return p.userId === S.practitionerId; }) || null; }
  function resetEdit() {
    S.edit = {};
    var p = current();
    if (p && p.travel) p.travel.clients.forEach(function (c) { S.edit[c.clientId] = r2(c.minutes); });
  }

  /* ── Render ────────────────────────────────────────────────────────────── */
  function render() {
    var body = document.getElementById('ta-body'); if (!body) return;
    var p = current();
    if (!p) { body.innerHTML = '<div class="ta-empty">Nothing on the calendar on ' + esc(longDate(S.date)) + '.</div>'; return; }
    body.innerHTML =
      '<section class="ta-day" aria-label="The day">' + dayHtml(p) + '</section>' +
      '<section class="ta-main">' + splitHtml(p) + invoicesHtml(p) + '</section>';
    paintTotals();
  }
  function dayHtml(p) {
    var evs = p.events || [];
    if (!evs.length) return '<h3>' + esc(longDate(S.date)) + '</h3><div class="ta-empty">No events.</div>';
    var travelClients = {};
    ((p.travel && p.travel.clients) || []).forEach(function (c) { travelClients[c.clientId] = true; });
    return '<h3>' + esc(longDate(S.date)) + '</h3><div class="ta-dim">' + esc(p.name || '') + '</div><ol class="ta-timeline">' + evs.map(function (e) {
      var kind = e.type === 'travel' ? 'travel' : (e.clientId && travelClients[String(e.clientId)] ? 'client' : (e.group === 'nf2f' || e.group === 'report' ? 'desk' : 'other'));
      var cancelled = String(e.status || '').toLowerCase() === 'cancelled';
      return '<li class="ta-ev ta-ev-' + kind + (cancelled ? ' ta-ev-cancelled' : '') + '"><span class="ta-ev-time">' + esc(hm(e.start)) + ' – ' + esc(hm(e.end)) + '</span>' +
        '<span class="ta-ev-title">' + esc(e.clientName || e.title || 'Event') + '</span>' +
        (e.clientName && e.title && e.title !== e.clientName ? '<span class="ta-dim">' + esc(e.title) + '</span>' : '') +
        (e.location ? '<span class="ta-dim ta-ev-loc">' + esc(e.location) + '</span>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function splitHtml(p) {
    var t = p.travel;
    if (!t) return '<div class="ta-card"><h3>Travel</h3><div class="ta-empty">No travel was billed this day' +
      ' (no in-person client sessions, or the day has not been drafted yet — Sync now in Invoicing).</div></div>';
    var adj = p.adjustment;
    var locked = t.clients.some(function (c) { return c.invoiceStatus && ['DRAFT', 'NEEDS_ATTENTION'].indexOf(c.invoiceStatus) < 0; });
    var head =
      '<div class="ta-totals">' +
        '<div><span class="ta-k">Travelled</span><b>' + fmtMin(t.totalMinutes) + '</b></div>' +
        '<div><span class="ta-k">Billable (rule book)</span><b>' + fmtMin(t.poolMinutes) + '</b>' + (t.cap != null ? '<span class="ta-dim">' + t.cap + '-min cap each way per client</span>' : '<span class="ta-dim">no cap (MMM6–7)</span>') + '</div>' +
        '<div><span class="ta-k">Allocated</span><b id="ta-alloc">–</b><span class="ta-dim" id="ta-left"></span></div>' +
      '</div>' +
      '<div class="ta-bar" aria-hidden="true"><div class="ta-bar-fill" id="ta-bar-fill"></div></div>';
    var rows = t.clients.map(function (c) {
      var max = c.maxMinutes != null ? Math.min(c.maxMinutes, t.poolMinutes) : t.poolMinutes;
      return '<tr data-client="' + esc(c.clientId) + '">' +
        '<td><b>' + esc(c.clientName || c.clientId) + '</b><div class="ta-dim">MM' + esc(c.mmm) + (c.invoiceNumber ? ' · ' + esc(c.invoiceNumber) : '') + (c.invoiceStatus && ['DRAFT', 'NEEDS_ATTENTION'].indexOf(c.invoiceStatus) < 0 ? ' · <span class="ta-bad">finalised — not changed</span>' : '') + '</div></td>' +
        '<td class="num ta-dim">' + fmtMin(c.ruleBookMinutes) + '</td>' +
        '<td class="ta-slide"><input type="range" min="0" max="' + max + '" step="0.5" value="' + esc(S.edit[c.clientId]) + '" data-ta-min="' + esc(c.clientId) + '" aria-label="Minutes for ' + esc(c.clientName || '') + '"></td>' +
        '<td class="num"><input type="number" class="ta-num" min="0" max="' + max + '" step="0.5" value="' + esc(S.edit[c.clientId]) + '" data-ta-min="' + esc(c.clientId) + '" aria-label="Minutes for ' + esc(c.clientName || '') + '"> <span class="ta-dim">/ ' + (c.maxMinutes != null ? c.maxMinutes : '–') + '</span></td>' +
        '<td class="num"><span data-ta-pct="' + esc(c.clientId) + '">–</span></td>' +
        '<td class="num"><span data-ta-amt="' + esc(c.clientId) + '">–</span></td>' +
      '</tr>';
    }).join('');
    return '<div class="ta-card">' +
      '<div class="ta-card-head"><h3>Travel this day</h3>' +
        (adj ? '<span class="ta-badge" title="' + esc(adj.reason || '') + '">Adjusted' + (adj.updatedBy ? ' by ' + esc(adj.updatedBy) : '') + ' — re-syncs keep it</span>' : '<span class="ta-dim">Rule book split</span>') +
        (t.manual && t.manual.applied === false ? '<span class="ta-bad">Your saved split no longer fits the day — the rule book is used until you save a new one.</span>' : '') +
      '</div>' + head +
      '<div class="inv-table-wrap"><table class="ta-table"><thead><tr><th>Client</th><th class="num">Rule book</th><th>Move</th><th class="num">Minutes / max</th><th class="num">% of billable</th><th class="num">Amount</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (locked ? '<div class="ta-note">A travel line here is on a finalised invoice: saving changes the drafts only; the finalised invoice is flagged, never changed.</div>' : '') +
      '<div class="ta-actions">' +
        '<input type="text" id="ta-reason" placeholder="Why (e.g. client low on funding)" value="' + esc((adj && adj.reason) || '') + '" aria-label="Reason">' +
        '<button type="button" class="btn" data-ta="even" title="Share the billable travel evenly, within each client\'s cap">Split evenly</button>' +
        '<button type="button" class="btn" data-ta="rulebook-fill" title="Put the rule book\'s split back in the boxes">Rule book values</button>' +
        (adj ? '<button type="button" class="btn" data-ta="clear" title="Delete the saved split; re-syncs use the rule book again">Use the rule book</button>' : '') +
        '<button type="button" class="btn primary" data-ta="save" id="ta-save">Save split</button>' +
      '</div><div id="ta-msg" role="status" aria-live="polite"></div></div>';
  }
  function invoicesHtml(p) {
    var invs = p.invoices || [];
    if (!invs.length) return '';
    return '<div class="ta-invoices"><h3>Invoices for this day</h3>' + invs.map(function (i) {
      return '<div class="ta-inv"><div class="ta-inv-head"><b>' + esc(i.number) + '</b> <span class="ta-dim">' + esc(i.clientName || '') + ' · ' + esc(String(i.status || '').toLowerCase().replace('_', ' ')) + '</span></div>' +
        '<table class="ta-lines"><tbody>' + i.lines.map(function (l) {
          return '<tr class="' + (l.travel ? 'ta-line-travel' : '') + (l.status === 'REMOVED' ? ' ta-line-removed' : '') + '"><td>' + esc(l.description) + '</td><td class="num">' + Number(l.quantity).toFixed(2) + '</td><td class="num">' + money(l.amount) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }).join('') + '</div>';
  }

  /* Totals and checks, live as the boxes move. */
  function check() {
    var p = current(); var t = p && p.travel;
    if (!t) return { ok: false, sum: 0, msg: '' };
    var sum = 0, msg = '';
    t.clients.forEach(function (c) {
      var v = Number(S.edit[c.clientId]);
      if (!(v >= 0)) msg = msg || 'Enter minutes for every client (0 or more).';
      else if (c.maxMinutes != null && v > c.maxMinutes) msg = msg || (c.clientName || 'A client') + ' can carry at most ' + c.maxMinutes + ' min.';
      sum = r2(sum + (v || 0));
    });
    if (!msg && sum > t.poolMinutes + 1e-9) msg = 'That is ' + fmtMin(sum - t.poolMinutes) + ' more than the day\'s billable travel.';
    return { ok: !msg, sum: sum, msg: msg };
  }
  function paintTotals() {
    var p = current(); var t = p && p.travel; if (!t) return;
    var k = check();
    var a = document.getElementById('ta-alloc'); if (a) a.textContent = fmtMin(k.sum);
    var left = document.getElementById('ta-left');
    if (left) { var rest = r2(t.poolMinutes - k.sum); left.textContent = rest > 0 ? fmtMin(rest) + ' not billed' : rest < 0 ? fmtMin(-rest) + ' over' : 'all billed'; left.classList.toggle('ta-bad', rest < 0); }
    var f = document.getElementById('ta-bar-fill');
    if (f) { var pct = t.poolMinutes > 0 ? (k.sum / t.poolMinutes) * 100 : 0; f.style.width = Math.min(100, pct) + '%'; f.classList.toggle('over', pct > 100.0001); }
    t.clients.forEach(function (c) {
      var v = Number(S.edit[c.clientId]) || 0;
      var pc = document.querySelector('[data-ta-pct="' + c.clientId + '"]'); if (pc) pc.textContent = t.poolMinutes > 0 ? (Math.round(v / t.poolMinutes * 1000) / 10) + '%' : '–';
      var am = document.querySelector('[data-ta-amt="' + c.clientId + '"]');
      // Exact minutes × hourly rate ÷ 60, rounded once (the engine's rule).
      if (am) am.textContent = c.travelRate != null ? money(Math.round(v * Number(c.travelRate) * 100 / 60) / 100) : '–';
    });
    var m = document.getElementById('ta-msg'); if (m) { m.textContent = k.msg; m.className = k.msg ? 'ta-bad' : ''; }
    var sv = document.getElementById('ta-save'); if (sv) sv.disabled = !k.ok || S.busy;
  }

  /* Even split within each client's cap: equal shares, any capped client's
     surplus shared among the rest (water-filling). */
  function evenSplit(t) {
    var left = t.poolMinutes, open = t.clients.slice(), out = {};
    while (open.length) {
      var share = left / open.length;
      var capped = open.filter(function (c) { return c.maxMinutes != null && c.maxMinutes < share; });
      if (!capped.length) { open.forEach(function (c) { out[c.clientId] = share; }); break; }
      capped.forEach(function (c) { out[c.clientId] = c.maxMinutes; left -= c.maxMinutes; });
      open = open.filter(function (c) { return capped.indexOf(c) < 0; });
    }
    // To 2 dp, never over the pool: the rounding remainder goes to the first client with room.
    var sum = 0;
    t.clients.forEach(function (c) { out[c.clientId] = Math.floor((out[c.clientId] || 0) * 100) / 100; sum += out[c.clientId]; });
    var rest = r2(t.poolMinutes - sum);
    for (var i = 0; i < t.clients.length && rest > 0; i++) {
      var c = t.clients[i], room = c.maxMinutes != null ? r2(c.maxMinutes - out[c.clientId]) : rest;
      var add = Math.min(room, rest); out[c.clientId] = r2(out[c.clientId] + add); rest = r2(rest - add);
    }
    return out;
  }

  function syncInputs(clientId) {
    document.querySelectorAll('[data-ta-min="' + clientId + '"]').forEach(function (x) { if (Number(x.value) !== Number(S.edit[clientId])) x.value = S.edit[clientId]; });
  }
  function onInput(e) {
    var id = e.target.getAttribute && e.target.getAttribute('data-ta-min');
    if (!id) return;
    S.edit[id] = e.target.value === '' ? NaN : r2(e.target.value);
    syncInputs(id);
    paintTotals();
  }
  async function onClick(e) {
    var b = e.target.closest('[data-ta]'); if (!b) { if (e.target.id === 'ta-overlay') close(); return; }
    var a = b.getAttribute('data-ta'), p = current();
    if (a === 'close') return close();
    if (a === 'prev' || a === 'next') return load(addDays(S.date, a === 'prev' ? -1 : 1), S.practitionerId);
    if (!p || !p.travel) return;
    if (a === 'even') { S.edit = evenSplit(p.travel); p.travel.clients.forEach(function (c) { syncInputs(c.clientId); }); return paintTotals(); }
    if (a === 'rulebook-fill') { p.travel.clients.forEach(function (c) { S.edit[c.clientId] = r2(c.ruleBookMinutes); syncInputs(c.clientId); }); return paintTotals(); }
    if (a === 'save' || a === 'clear') {
      if (S.busy) return;
      S.busy = true; paintTotals();
      var m = document.getElementById('ta-msg'); if (m) { m.className = ''; m.textContent = 'Saving and re-pricing the day…'; }
      try {
        if (a === 'save') {
          var reason = (document.getElementById('ta-reason') || {}).value || '';
          S.day = await api('PUT', '/travel-day', { date: S.date, practitionerId: S.practitionerId, clientMinutes: S.edit, reason: reason });
          toast('Travel adjusted', 'Saved for ' + longDate(S.date) + ' — re-syncs keep this split.');
        } else {
          S.day = await api('DELETE', '/travel-day?date=' + encodeURIComponent(S.date) + '&practitionerId=' + encodeURIComponent(S.practitionerId));
          toast('Back to the rule book', longDate(S.date));
        }
        S.busy = false;
        resetEdit(); render();
        if (window.InvoicingLive && typeof window.InvoicingLive.onUpdated === 'function') window.InvoicingLive.onUpdated({ invoices: [], flagged: [] });
      } catch (err) {
        S.busy = false;
        if (m) { m.className = 'ta-bad'; m.textContent = err.message; }
        paintTotals();
      }
    }
  }

  window.TravelAdjust = { open: open, close: close, _evenSplit: evenSplit };
})();
