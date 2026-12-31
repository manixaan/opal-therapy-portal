/* ═══════════════════════════════════════════════════════════════════════════
   OPAL — CANCEL A SESSION (29 Nov 2026)

   Cancel is not Delete.
     • Delete  — booked by mistake: gone from the calendar, Outlook and Splose.
     • Cancel  — the session was called off. It stays on the calendar, greyed;
                 an ordinary click falls through to the slot beneath so a new
                 booking can sit beside it; only a two-finger click (its menu:
                 Reinstate · Open details · Delete) reaches it. Splose gets a
                 queued cancel with the reason, Outlook is renamed
                 "Cancelled: …" and shown free, and invoicing charges it only
                 when the therapist ticks it (Cancellation Policy: under 48
                 hours' notice CAN be charged, after talking to a supervisor).

   Backend: POST /api/events/:dbId/cancel · POST /api/events/:dbId/reinstate
   · GET|POST /api/events/:dbId/no-show — "Did not attend" (31 Dec 2026): the
   session stays as it is and is billed as a no-show; another practitioner's
   waits for an owner's approval before its invoice can go out.
   (backend/event-cancel-routes.js). Globals on window (window.SessionCancel).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function () {
  var SHORT_NOTICE_HOURS = 48;
  var reasons = null;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg, bad) { if (typeof window.showToast === 'function') window.showToast(msg, bad); }
  function sess(id) { return (window.SESSIONS || {})[id] || null; }

  function canCancel(s) {
    if (!s || !s.dbId || s.cancelled || s.allDay || !s.startTimeIso) return false;
    if (typeof window.isTravelBlock === 'function' && window.isTravelBlock(s)) return false;
    return true;
  }

  /** "Did not attend" fits a client session that has started and was not cancelled. */
  function canMarkNoShow(s) {
    return canCancel(s) && !s.viewOnly && !!(s.clientId || s.patientId) && new Date(s.startTimeIso).getTime() <= Date.now();
  }

  function openNoShow(id) {
    var s = sess(id);
    if (!canMarkNoShow(s)) return;
    var url = '/api/events/' + encodeURIComponent(s.dbId) + '/no-show';
    fetch(url, { credentials: 'include' }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { toast(j.error || 'Could not open this session', true); return; }
        drawNoShow(s, url, !!j.noShow);
      });
    }).catch(function () { toast('Network error', true); });
  }

  function drawNoShow(s, url, marked) {
    close();
    var who = esc(s.clientName || s.patient || s.title || 'The client');
    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop show';
    wrap.id = 'sc-modal';
    wrap.style.zIndex = '1200';
    wrap.style.display = 'flex';
    wrap.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sc-title" style="width:440px;">' +
        '<h3 id="sc-title">Did not attend</h3>' +
        '<div class="modal-body" style="display:grid;gap:10px;font-size:13.5px;">' +
          (marked
            ? '<p style="margin:0;"><strong>' + who + '</strong> is marked as did not attend, and the session is charged as a no-show.</p>'
            : '<p style="margin:0;">Mark <strong>' + who + '</strong> as did not attend? The session and its travel are charged. If you are not an owner, an owner approves the charge before the invoice goes out.</p>' +
              '<label style="display:grid;gap:4px;">Note (optional)<textarea id="sc-note" rows="2" maxlength="500" placeholder="e.g. Waited 15 minutes, no answer by phone"></textarea></label>') +
        '</div>' +
        '<div class="modal-actions">' +
          '<button class="btn" id="sc-keep">Close</button>' +
          '<button class="btn primary" id="sc-go">' + (marked ? 'They did attend' : 'Mark did not attend') + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.getElementById('sc-keep').onclick = close;
    document.getElementById('sc-keep').focus();
    var go = document.getElementById('sc-go');
    go.onclick = function () {
      go.disabled = true;
      post(url, { noShow: !marked, note: (document.getElementById('sc-note') || {}).value || '' }).then(function (r) {
        if (!r.ok) { go.disabled = false; toast(r.json.error || 'Could not save this', true); return; }
        close();
        toast(marked ? 'Marked as attended' : 'Marked as did not attend: it will be charged as a no-show');
        if (window.OpalUndo && !marked) {
          window.OpalUndo.register({ group: 'calendar', label: 'Marked did not attend', undo: function () {
            return post(url, { noShow: false }).then(function (u) { if (!u.ok) toast(u.json.error || 'Could not undo', true); else afterChange(); return u.ok; });
          } });
        }
        afterChange();
      });
    };
  }

  function noticeHours(startIso, now) {
    var s = new Date(startIso).getTime();
    if (!isFinite(s)) return null;
    return Math.floor((s - (now || Date.now())) / 3600000);
  }

  function noticeText(h) {
    if (h == null) return '';
    if (h < 0) return 'This session has already started.';
    if (h < SHORT_NOTICE_HOURS) return h + (h === 1 ? ' hour' : ' hours') + "' notice: a short-notice cancellation (under 48 hours).";
    var d = Math.floor(h / 24);
    return d + (d === 1 ? ' day' : ' days') + "' notice: not short notice.";
  }

  function loadReasons() {
    if (reasons) return Promise.resolve(reasons);
    return fetch('/api/splose/cancellation-reasons', { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (j) { reasons = (j && j.data) || []; return reasons; })
      .catch(function () { reasons = []; return reasons; });
  }

  function close() {
    var m = document.getElementById('sc-modal');
    if (m) m.remove();
  }

  function open(id) {
    var s = sess(id);
    if (!canCancel(s)) return;
    close();
    var h = noticeHours(s.startTimeIso);
    var short = h != null && h < SHORT_NOTICE_HOURS;
    var hasClient = !!(s.clientId || s.patientId);
    var who = s.clientName || s.patient || s.title || 'this session';

    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop show';
    wrap.id = 'sc-modal';
    wrap.style.zIndex = '1200';
    wrap.style.display = 'flex';
    wrap.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="sc-title" style="width:440px;">' +
        '<h3 id="sc-title">Cancel session</h3>' +
        '<div class="modal-body" style="display:grid;gap:10px;font-size:13.5px;">' +
          '<p style="margin:0;">Cancel <strong>' + esc(who) + '</strong>? It stays on the calendar, greyed, and new bookings can go in the same time.</p>' +
          '<p style="margin:0;font-size:12.5px;color:' + (short ? 'var(--danger,#c2412e)' : 'var(--muted)') + ';">' + esc(noticeText(h)) + '</p>' +
          '<label id="sc-reason-row" style="display:grid;gap:4px;">Reason (sent to Splose)' +
            '<select id="sc-reason"><option value="">Loading…</option></select></label>' +
          (hasClient
            ? '<label style="display:flex;gap:8px;align-items:flex-start;"><input type="checkbox" id="sc-charge"' + (short ? ' checked' : '') + '>' +
                '<span>Charge as a short-notice cancellation<br><span style="font-size:12px;color:var(--muted);">Session time at the normal rate, on the next invoice. Talk to your supervisor before charging.</span></span></label>' +
              '<label style="display:flex;gap:8px;align-items:flex-start;"><input type="checkbox" id="sc-travel">' +
                '<span>Travel had already started<br><span style="font-size:12px;color:var(--muted);">Recorded on the cancellation. If travel is already on the invoice, an owner must approve it before the invoice goes out.</span></span></label>'
            : '') +
          '<label style="display:grid;gap:4px;">Note (optional)<textarea id="sc-note" rows="2" maxlength="500" placeholder="e.g. Family unwell, rang at 8 am"></textarea></label>' +
        '</div>' +
        '<div class="modal-actions">' +
          '<button class="btn" id="sc-keep">Keep session</button>' +
          '<button class="btn" id="sc-go" style="background:var(--danger,#c2412e);border-color:var(--danger,#c2412e);color:#fff;">Cancel session</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    wrap.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.getElementById('sc-keep').onclick = close;
    document.getElementById('sc-go').onclick = function () { submit(id); };
    document.getElementById('sc-keep').focus();

    loadReasons().then(function (rs) {
      var sel = document.getElementById('sc-reason');
      if (!sel) return;
      if (!rs.length) { document.getElementById('sc-reason-row').hidden = true; return; }
      var def = (rs.find(function (r) { return /^other$/i.test(r.reason); }) || rs[0]).id;
      sel.innerHTML = rs.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (String(r.id) === String(def) ? ' selected' : '') + '>' + esc(r.reason) + '</option>';
      }).join('');
    });
  }

  function submit(id) {
    var s = sess(id);
    if (!s) return close();
    var sel = document.getElementById('sc-reason');
    var charge = document.getElementById('sc-charge');
    var travel = document.getElementById('sc-travel');
    var body = {
      reasonId: sel && sel.value ? Number(sel.value) : null,
      reasonLabel: sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : null,
      charge: charge ? !!charge.checked : false,
      travelStarted: travel ? !!travel.checked : false,
      note: (document.getElementById('sc-note') || {}).value || '',
    };
    var go = document.getElementById('sc-go');
    if (go) { go.disabled = true; go.textContent = 'Cancelling…'; }
    post('/api/events/' + encodeURIComponent(s.dbId) + '/cancel', body).then(function (r) {
      if (!r.ok) {
        if (go) { go.disabled = false; go.textContent = 'Cancel session'; }
        toast(r.json.error || 'Could not cancel the session', true);
        return;
      }
      close();
      if (typeof window.closeBlockDetail === 'function') window.closeBlockDetail();
      toast(r.json.cancellation && r.json.cancellation.charge ? 'Session cancelled: it will be charged as a short-notice cancellation' : 'Session cancelled');
      if (window.OpalUndo) {
        window.OpalUndo.register({ group: 'calendar', label: 'Session cancelled', undo: function () { return reinstateById(s.dbId); } });
      }
      afterChange();
    });
  }

  function reinstate(id) {
    var s = sess(id);
    if (!s || !s.dbId) return;
    reinstateById(s.dbId).then(function (ok) {
      if (!ok) return;
      if (typeof window.closeBlockDetail === 'function') window.closeBlockDetail();
      toast('Session reinstated');
    });
  }

  function reinstateById(dbId) {
    return post('/api/events/' + encodeURIComponent(dbId) + '/reinstate', {}).then(function (r) {
      if (!r.ok) { toast(r.json.error || 'Could not reinstate the session', true); return false; }
      if (r.json.splose === 'rebook_queued') toast('Reinstated. Splose had already cancelled it, so a new Splose appointment is waiting in Sync.');
      afterChange();
      return true;
    });
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, json: j || {} }; });
    }).catch(function () { return { ok: false, json: { error: 'Network error' } }; });
  }

  function afterChange() {
    if (typeof window.loadOutlookEventsToCalendar === 'function') window.loadOutlookEventsToCalendar();
    if (window.SploseSync && typeof window.SploseSync.refresh === 'function') window.SploseSync.refresh();
  }

  window.SessionCancel = { canCancel: canCancel, canMarkNoShow: canMarkNoShow, openNoShow: openNoShow, open: open, reinstate: reinstate, noticeHours: noticeHours, noticeText: noticeText };
})();
