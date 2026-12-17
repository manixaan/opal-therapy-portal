/* ═══════════════════════════════════════════════════════════════════════════
   OPAL WAITLIST — owner/admin operational list (no therapy data).

   Renders the whole Waitlist tab into #wl-root. A thin client over
   /api/waitlist/* (backend/waitlist-routes.js), which enforces every rule:
   owner/admin only, the fixed field set, the therapy-content screen, the
   MMM zone range, .eml-only evidence behind an environment flag.

   Conventions (mirrors casenotes.js / supportpop.js):
     - single IIFE, string-built HTML, esc() on EVERY value
     - pure helpers exported for node tests (waitlist-helpers-frontend.test.js)
     - delegated data-wl click/change handlers — no inline handlers carrying ids
     - no console output; no entry content in a URL (only zone + area filters)

   MMM zone is RECORDED, never inferred: the zone select defaults to "—" and
   nothing here maps an area to a zone.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

(function (global) {

  /* ── Pure helpers ───────────────────────────────────────────────────────── */

  var ZONES = ['all', 'mm1', 'mm2', 'mm3', 'mm4', 'mm5', 'mm6', 'mm7', 'unzoned'];
  var STATUS_LABELS = { waiting: 'Waiting', contacted: 'Contacted', offered: 'Offered', withdrawn: 'Withdrawn', closed: 'Closed' };

  function wlEsc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function wlNormZone(z) {
    var s = String(z == null ? '' : z).trim().toLowerCase();
    if (/^[1-7]$/.test(s)) s = 'mm' + s;
    return ZONES.indexOf(s) !== -1 ? s : 'all';
  }

  function wlZoneLabel(z) {
    z = wlNormZone(z);
    if (z === 'all') return 'All';
    if (z === 'unzoned') return 'No zone';
    return z.toUpperCase();
  }

  /** Same-origin export URL — zone, area filter and (zip only) the ids of
   *  evidence the user explicitly selected. Never entry content. */
  function wlExportUrl(fmt, zone, area, emailIds) {
    var ext = (fmt === 'pdf' || fmt === 'zip') ? fmt : 'csv';
    var url = '/api/waitlist/export.' + ext + '?zone=' + encodeURIComponent(wlNormZone(zone));
    if (area) url += '&area=' + encodeURIComponent(area);
    if (ext === 'zip' && emailIds && emailIds.length) url += '&emails=' + emailIds.map(encodeURIComponent).join(',');
    return url;
  }

  /** Group entries by area (case-insensitive), groups sorted, order kept. */
  function wlGroupByArea(entries) {
    var map = {}; var order = [];
    (entries || []).forEach(function (e) {
      var key = String(e.area || '').toLowerCase();
      if (!map[key]) { map[key] = { area: e.area || '', entries: [] }; order.push(key); }
      map[key].entries.push(e);
    });
    order.sort();
    return order.map(function (k) { return map[k]; });
  }

  /** Arrow-key movement across the zone switcher (wraps). */
  function wlNextZone(current, delta) {
    var i = ZONES.indexOf(wlNormZone(current));
    return ZONES[(i + delta + ZONES.length) % ZONES.length];
  }

  var helpers = {
    wlEsc: wlEsc, wlNormZone: wlNormZone, wlZoneLabel: wlZoneLabel, wlExportUrl: wlExportUrl,
    wlGroupByArea: wlGroupByArea, wlNextZone: wlNextZone, WL_ZONES: ZONES,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
  if (!global || !global.document) return;

  /* ── Runtime ────────────────────────────────────────────────────────────── */

  var doc = global.document;
  var S = {
    zone: 'all', area: '', group: false, loaded: false, loading: false,
    entries: [], zoneCounts: {}, areas: [], statuses: Object.keys(STATUS_LABELS),
    evidenceEnabled: false, openEvidence: null, evidence: {}, adding: false,
    confirmRemove: null, error: '',
    // Evidence explicitly selected for the next shareable copy (id → true).
    // In memory only; empty by default, so a shared copy carries no email
    // unless someone ticks it.
    share: {}, preview: null,
  };

  function el(id) { return doc.getElementById(id); }
  var esc = wlEsc;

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
      if (!r.ok) return { ok: false, status: r.status, error: data.message || data.error || ('Request failed (' + r.status + ')'), fields: data.fields || null };
      data.ok = true;
      return data;
    } catch (_) {
      return { ok: false, status: 0, error: 'Network error — please try again.' };
    }
  }

  function announce(msg, isError) {
    var n = el('wl-status');
    if (!n) return;
    n.textContent = msg || '';
    n.className = 'wl-status' + (isError ? ' wl-status-err' : '');
  }

  /* ── Data ─────────────────────────────────────────────────────────────── */

  async function load() {
    S.loading = true;
    var q = '/api/waitlist/entries?zone=' + encodeURIComponent(S.zone) + (S.area ? '&area=' + encodeURIComponent(S.area) : '');
    var d = await api(q);
    S.loading = false;
    if (!d.ok) {
      S.error = d.status === 403 ? 'You do not have access to the waitlist.' : d.error;
      render();
      return;
    }
    S.error = '';
    S.loaded = true;
    S.entries = d.entries || [];
    S.zoneCounts = d.zoneCounts || {};
    S.areas = d.areas || [];
    S.statuses = d.statuses || S.statuses;
    S.evidenceEnabled = !!d.evidenceEnabled;
    render();
  }

  function setZone(z, opts) {
    z = wlNormZone(z);
    S.zone = z;
    S.openEvidence = null;
    if (!(opts && opts.fromRoute) && global.OpalNav && typeof global.OpalNav.pushWaitlist === 'function') {
      try { global.OpalNav.pushWaitlist(z); } catch (_) {}
    }
    load().then(function () {
      var btn = doc.querySelector('[data-wl-zone="' + z + '"]');
      if (btn && opts && opts.focus) btn.focus();
    });
  }

  /* ── Render ───────────────────────────────────────────────────────────── */

  function zoneSwitcher() {
    var c = S.zoneCounts || {};
    return '<div class="wl-zones" role="tablist" aria-label="MMM zone">' + ZONES.map(function (z) {
      var active = z === S.zone;
      var n = c[z] != null ? c[z] : 0;
      return '<button type="button" role="tab" class="wl-zone' + (active ? ' active' : '') + (n ? '' : ' empty') + '"'
        + ' data-wl-zone="' + z + '" aria-selected="' + active + '" tabindex="' + (active ? '0' : '-1') + '"'
        + ' title="' + esc(z === 'all' ? 'Every entry, every zone' : z === 'unzoned' ? 'Entries with no MMM zone recorded' : 'Modified Monash Model ' + z.toUpperCase()) + '">'
        + esc(wlZoneLabel(z)) + ' <span class="wl-count">' + n + '</span></button>';
    }).join('') + '</div>';
  }

  function toolbar() {
    var areaOpts = '<option value="">All areas</option>' + S.areas.map(function (a) {
      return '<option value="' + esc(a.area) + '"' + (a.area === S.area ? ' selected' : '') + '>' + esc(a.area) + ' (' + a.count + ')</option>';
    }).join('');
    return '<div class="wl-toolbar">'
      + '<label class="wl-filter">Area <select data-wl="area-filter" aria-label="Filter by area">' + areaOpts + '</select></label>'
      + '<label class="wl-check"><input type="checkbox" data-wl="group"' + (S.group ? ' checked' : '') + '> Group by area</label>'
      + '<span class="wl-spacer"></span>'
      + '<button type="button" class="btn primary" data-wl="add"' + (S.adding ? ' disabled' : '') + '>+ Add row</button>'
      + '<a class="btn" data-wl="csv" href="' + esc(wlExportUrl('csv', S.zone, S.area)) + '" download>Download CSV</a>'
      + '<a class="btn" data-wl="pdf" href="' + esc(wlExportUrl('pdf', S.zone, S.area)) + '" download>Download PDF</a>'
      + '<a class="btn" data-wl="zip" href="' + esc(wlExportUrl('zip', S.zone, S.area, shareIds())) + '" download'
      + ' title="Interactive offline copy (HTML) + CSV + PDF. Emails are included only if ticked under ✉.">Shareable copy (.zip)'
      + (shareIds().length ? ' <span class="wl-count">+' + shareIds().length + ' email' + (shareIds().length === 1 ? '' : 's') + '</span>' : '') + '</a>'
      + (shareIds().length ? '<button type="button" class="btn" data-wl="share-clear">Clear email selection</button>' : '')
      + '<button type="button" class="btn" data-wl="copy-link" title="Copies a portal link to this zone. Recipients must sign in and hold owner or admin access.">Copy link</button>'
      + '</div>';
  }

  function shareIds() { return Object.keys(S.share).filter(function (k) { return S.share[k]; }); }

  function zoneSelect(value, attrs) {
    var opts = '<option value="">—</option>';
    for (var i = 1; i <= 7; i++) opts += '<option value="' + i + '"' + (value === i ? ' selected' : '') + '>MM' + i + '</option>';
    return '<select ' + attrs + ' aria-label="MMM zone">' + opts + '</select>';
  }

  function statusSelect(value, attrs) {
    return '<select ' + attrs + ' aria-label="Status">' + S.statuses.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === value ? ' selected' : '') + '>' + esc(STATUS_LABELS[s] || s) + '</option>';
    }).join('') + '</select>';
  }

  function cellInput(e, field, type, extra) {
    return '<input class="wl-cell" type="' + (type || 'text') + '" data-wl-field="' + field + '" data-wl-id="' + esc(e.id) + '"'
      + ' value="' + esc(e[field] == null ? '' : e[field]) + '"' + (extra || '') + '>';
  }

  var HEAD = '<tr><th scope="col">Ref</th><th scope="col">Name</th><th scope="col">Phone</th><th scope="col">Email</th>'
    + '<th scope="col">Area</th><th scope="col">MMM</th><th scope="col">Status</th><th scope="col">Added</th>'
    + '<th scope="col">Follow-up</th><th scope="col">Admin note</th><th scope="col">Emails</th><th scope="col"><span class="wl-sr">Actions</span></th></tr>';

  function rowHtml(e) {
    var id = esc(e.id);
    var confirming = S.confirmRemove === e.id;
    var evOpen = S.openEvidence === e.id;
    var html = '<tr data-wl-row="' + id + '">'
      + '<td class="wl-ref">' + esc(e.ref) + '</td>'
      + '<td>' + cellInput(e, 'contactName', 'text', ' maxlength="120" aria-label="Name" required') + '</td>'
      + '<td>' + cellInput(e, 'contactPhone', 'tel', ' maxlength="40" aria-label="Phone"') + '</td>'
      + '<td>' + cellInput(e, 'contactEmail', 'email', ' maxlength="200" aria-label="Email"') + '</td>'
      + '<td>' + cellInput(e, 'area', 'text', ' maxlength="120" list="wl-area-list" aria-label="Area" required') + '</td>'
      + '<td>' + zoneSelect(e.mmmZone, 'class="wl-cell" data-wl-field="mmmZone" data-wl-id="' + id + '"') + '</td>'
      + '<td>' + statusSelect(e.status, 'class="wl-cell" data-wl-field="status" data-wl-id="' + id + '"') + '</td>'
      + '<td>' + cellInput(e, 'dateAdded', 'date', ' aria-label="Date added" required') + '</td>'
      + '<td>' + cellInput(e, 'nextFollowUp', 'date', ' aria-label="Next follow-up"') + '</td>'
      + '<td>' + cellInput(e, 'adminNote', 'text', ' maxlength="500" aria-label="Admin note" placeholder="No therapy or clinical detail"') + '</td>'
      + '<td><button type="button" class="wl-ev-btn' + (evOpen ? ' open' : '') + '" data-wl="evidence" data-wl-id="' + id + '" aria-expanded="' + evOpen + '" title="Email evidence">'
      + '✉ ' + (e.evidenceCount || 0) + '</button></td>'
      + '<td class="wl-actions">' + (confirming
        ? '<button type="button" class="btn danger" data-wl="remove-confirm" data-wl-id="' + id + '">Remove?</button>'
          + '<button type="button" class="btn" data-wl="remove-cancel">Keep</button>'
        : '<button type="button" class="wl-icon-btn" data-wl="remove" data-wl-id="' + id + '" aria-label="Remove ' + esc(e.ref) + '" title="Remove row">✕</button>')
      + '</td></tr>';
    if (evOpen) html += '<tr class="wl-ev-row"><td colspan="12">' + evidencePanel(e) + '</td></tr>';
    return html;
  }

  function shareBox(f) {
    return '<label class="wl-share"><input type="checkbox" data-wl="share" data-wl-ev="' + esc(f.id) + '"' + (S.share[f.id] ? ' checked' : '') + '>'
      + ' Include in shareable copy</label>';
  }

  function previewHtml(f) {
    var p = S.preview;
    if (!p || p.id !== f.id) return '';
    if (p.error) return '<div class="wl-preview wl-status-err">' + esc(p.error) + '</div>';
    if (!p.data) return '<div class="wl-preview wl-quiet">Loading preview…</div>';
    var d = p.data;
    var meta = [['From', d.from], ['To', d.to], ['Cc', d.cc], ['Date', d.date], ['Subject', d.subject]]
      .filter(function (r) { return r[1]; })
      .map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('');
    var notes = [];
    if (d.htmlOnly) notes.push('HTML email shown as plain text');
    if (d.attachmentsOmitted) notes.push(d.attachmentsOmitted + ' attachment(s) not shown');
    if (d.truncated) notes.push('long message truncated');
    return '<div class="wl-preview" role="region" aria-label="Email preview">'
      + '<div class="wl-preview-head"><strong>' + esc(d.fileName) + '</strong>'
      + '<button type="button" class="wl-icon-btn" data-wl="preview-close" aria-label="Close preview">✕</button></div>'
      + '<dl class="wl-preview-meta">' + meta + '</dl>'
      + '<pre class="wl-preview-body">' + esc(d.body || '(no text content)') + '</pre>'
      + '<p class="wl-quiet">Text-only preview: links, images and attachments are never loaded.' + (notes.length ? ' ' + esc(notes.join(' · ')) + '.' : '') + '</p>'
      + '</div>';
  }

  function evidenceItem(e, f) {
    if (f.kind === 'reference') {
      return '<li class="wl-ev-item"><span class="wl-tag">Reference</span> <strong>' + esc(f.fileName) + '</strong>'
        + (f.emailDate ? ' <span class="wl-quiet">' + esc(f.emailDate) + '</span>' : '')
        + (f.note ? ' <span class="wl-quiet">— ' + esc(f.note) + '</span>' : '')
        + ' <span class="wl-quiet">(kept outside the portal; no content stored)</span>'
        + '<span class="wl-ev-ctl">' + shareBox(f)
        + '<button type="button" class="wl-icon-btn" data-wl="ev-remove" data-wl-ev="' + esc(f.id) + '" data-wl-id="' + esc(e.id) + '" aria-label="Remove reference ' + esc(f.fileName) + '">✕</button></span></li>';
    }
    return '<li class="wl-ev-item"><span class="wl-tag wl-tag-file">File</span> <strong>' + esc(f.fileName) + '</strong>'
      + ' <span class="wl-quiet">' + (f.sizeBytes ? Math.max(1, Math.round(f.sizeBytes / 1024)) + ' KB · ' : '') + esc(String(f.uploadedAt || '').slice(0, 10)) + '</span>'
      + '<span class="wl-ev-ctl">'
      + '<button type="button" class="btn" data-wl="preview" data-wl-ev="' + esc(f.id) + '">View</button>'
      + '<a class="btn" href="/api/waitlist/evidence/' + encodeURIComponent(f.id) + '/download" download>Download</a>'
      + shareBox(f)
      + '<button type="button" class="wl-icon-btn" data-wl="ev-remove" data-wl-ev="' + esc(f.id) + '" data-wl-id="' + esc(e.id) + '" aria-label="Remove ' + esc(f.fileName) + '">✕</button></span>'
      + previewHtml(f) + '</li>';
  }

  function evidencePanel(e) {
    var list = S.evidence[e.id];
    var items = !list ? '<p class="wl-quiet">Loading…</p>'
      : !list.length ? '<p class="wl-quiet">No email evidence recorded.</p>'
        : '<ul class="wl-ev-list">' + list.map(function (f) { return evidenceItem(e, f); }).join('') + '</ul>';
    var upload = S.evidenceEnabled
      ? '<label class="btn wl-upload">Attach .eml file<input type="file" accept=".eml,message/rfc822" data-wl="ev-upload" data-wl-id="' + esc(e.id) + '" hidden></label>'
      : '<span class="wl-quiet">Storing email files is not enabled on this environment.</span>';
    var refForm = '<form class="wl-ref-form" data-wl-refform="' + esc(e.id) + '">'
      + '<span class="wl-quiet">Reference a downloaded email:</span>'
      + '<input name="fileName" placeholder="File name, e.g. 2026-11-02 enquiry.eml" maxlength="200" aria-label="Email file name" required>'
      + '<input name="emailDate" type="date" aria-label="Email date">'
      + '<input name="note" placeholder="Where it is kept (optional)" maxlength="300" aria-label="Reference note">'
      + '<button type="submit" class="btn">Add reference</button></form>';
    return '<div class="wl-ev"><strong>Email evidence — ' + esc(e.ref) + '</strong>'
      + '<span class="wl-quiet">Internal by default. Nothing here leaves the portal unless you tick “Include in shareable copy”.</span>'
      + items + '<div class="wl-ev-actions">' + upload + '</div>' + refForm + '</div>';
  }

  function addRowHtml() {
    var defZone = /^mm[1-7]$/.test(S.zone) ? Number(S.zone.slice(2)) : null; // the zone the user chose to view, not inferred
    return '<tr class="wl-new" data-wl-row="new">'
      + '<td class="wl-ref">New</td>'
      + '<td><input class="wl-cell" data-wl-new="contactName" maxlength="120" aria-label="Name" required></td>'
      + '<td><input class="wl-cell" type="tel" data-wl-new="contactPhone" maxlength="40" aria-label="Phone"></td>'
      + '<td><input class="wl-cell" type="email" data-wl-new="contactEmail" maxlength="200" aria-label="Email"></td>'
      + '<td><input class="wl-cell" data-wl-new="area" maxlength="120" list="wl-area-list" aria-label="Area" required value="' + esc(S.area) + '"></td>'
      + '<td>' + zoneSelect(defZone, 'class="wl-cell" data-wl-new="mmmZone"') + '</td>'
      + '<td>' + statusSelect('waiting', 'class="wl-cell" data-wl-new="status"') + '</td>'
      + '<td><input class="wl-cell" type="date" data-wl-new="dateAdded" aria-label="Date added" value="' + new Date().toISOString().slice(0, 10) + '"></td>'
      + '<td><input class="wl-cell" type="date" data-wl-new="nextFollowUp" aria-label="Next follow-up"></td>'
      + '<td><input class="wl-cell" data-wl-new="adminNote" maxlength="500" aria-label="Admin note" placeholder="No therapy or clinical detail"></td>'
      + '<td></td>'
      + '<td class="wl-actions"><button type="button" class="btn primary" data-wl="add-save">Save</button>'
      + '<button type="button" class="btn" data-wl="add-cancel">Cancel</button></td></tr>';
  }

  function tableHtml() {
    if (!S.loaded) return '<p class="wl-quiet">Loading…</p>';
    var body = S.adding ? addRowHtml() : '';
    if (!S.entries.length && !S.adding) {
      return '<div class="wl-empty">No entries in ' + esc(S.zone === 'all' ? 'any zone' : wlZoneLabel(S.zone)) + (S.area ? ' for ' + esc(S.area) : '') + '.</div>';
    }
    if (S.group) {
      wlGroupByArea(S.entries).forEach(function (g) {
        body += '<tr class="wl-group"><th colspan="12" scope="rowgroup">' + esc(g.area) + ' <span class="wl-count">' + g.entries.length + '</span></th></tr>';
        g.entries.forEach(function (e) { body += rowHtml(e); });
      });
    } else {
      S.entries.forEach(function (e) { body += rowHtml(e); });
    }
    return '<div class="wl-grid-wrap"><table class="wl-grid"><thead>' + HEAD + '</thead><tbody>' + body + '</tbody></table></div>';
  }

  function render() {
    var root = el('wl-root');
    if (!root) return;
    if (S.error && !S.loaded) {
      root.innerHTML = '<div class="wl-empty wl-status-err">' + esc(S.error) + '</div>';
      return;
    }
    var focusKey = doc.activeElement && (doc.activeElement.getAttribute('data-wl-zone') || '');
    root.innerHTML = ''
      + '<div class="wl-head"><h1>Waitlist</h1>'
      + '<p class="wl-quiet">Operational contact list. <strong>Do not record therapy, clinical, diagnosis, NDIS-number or funding information</strong> — the server rejects it. '
      + 'MMM zone is recorded by you and never inferred from the area.</p></div>'
      + zoneSwitcher() + toolbar()
      + '<div id="wl-status" class="wl-status" role="status" aria-live="polite"></div>'
      + '<datalist id="wl-area-list">' + S.areas.map(function (a) { return '<option value="' + esc(a.area) + '">'; }).join('') + '</datalist>'
      + tableHtml();
    if (focusKey) { var b = doc.querySelector('[data-wl-zone="' + focusKey + '"]'); if (b) b.focus(); }
    if (S.error) announce(S.error, true);
  }

  /* ── Actions ──────────────────────────────────────────────────────────── */

  function fieldError(d) {
    if (d.fields) return Object.keys(d.fields).map(function (k) { return d.fields[k]; }).join(' · ');
    return d.error;
  }

  async function saveCell(input) {
    var id = input.getAttribute('data-wl-id');
    var field = input.getAttribute('data-wl-field');
    var entry = S.entries.filter(function (e) { return e.id === id; })[0];
    if (!entry) return;
    var value = input.value;
    var before = entry[field] == null ? '' : String(entry[field]);
    if (String(value) === before) return;
    var body = {}; body[field] = value;
    input.classList.add('wl-saving');
    var d = await api('/api/waitlist/entries/' + encodeURIComponent(id), { method: 'PATCH', body: body });
    input.classList.remove('wl-saving');
    if (!d.ok) {
      input.setAttribute('aria-invalid', 'true');
      input.value = before;
      announce(fieldError(d), true);
      return;
    }
    input.removeAttribute('aria-invalid');
    announce(entry.ref + ' saved.');
    // Zone or area edits can move the row out of the current view, and change counts.
    if (field === 'mmmZone' || field === 'area') { await load(); announce(entry.ref + ' saved.'); }
    else Object.assign(entry, d.entry);
  }

  async function saveNew() {
    var body = {};
    Array.prototype.forEach.call(doc.querySelectorAll('[data-wl-new]'), function (n) { body[n.getAttribute('data-wl-new')] = n.value; });
    var d = await api('/api/waitlist/entries', { method: 'POST', body: body });
    if (!d.ok) { announce(fieldError(d), true); return; }
    S.adding = false;
    await load();
    announce(d.entry.ref + ' added.');
  }

  async function removeEntry(id) {
    var d = await api('/api/waitlist/entries/' + encodeURIComponent(id), { method: 'DELETE' });
    S.confirmRemove = null;
    if (!d.ok) { render(); announce(d.error, true); return; }
    await load();
    announce('Row removed.');
  }

  async function loadEvidence(id) {
    var d = await api('/api/waitlist/entries/' + encodeURIComponent(id) + '/evidence');
    S.evidence[id] = d.ok ? d.evidence : [];
    if (d.ok) S.evidenceEnabled = !!d.evidenceEnabled;
    render();
    if (!d.ok) announce(d.error, true);
  }

  function readBase64(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  async function uploadEvidence(input) {
    var id = input.getAttribute('data-wl-id');
    var file = input.files && input.files[0];
    if (!file) return;
    if (!/\.eml$/i.test(file.name)) { announce('Only .eml email files can be attached.', true); return; }
    if (file.size > 5 * 1024 * 1024) { announce('File exceeds 5 MB limit.', true); return; }
    announce('Uploading…');
    var data = await readBase64(file).catch(function () { return ''; });
    var d = await api('/api/waitlist/entries/' + encodeURIComponent(id) + '/evidence', { method: 'POST', body: { fileName: file.name, fileData: data } });
    if (!d.ok) { announce(d.error, true); return; }
    await load();
    await loadEvidence(id);
    announce('Email attached.');
  }

  async function removeEvidence(evId, entryId) {
    var d = await api('/api/waitlist/evidence/' + encodeURIComponent(evId), { method: 'DELETE' });
    if (!d.ok) { announce(d.error, true); return; }
    delete S.share[evId];
    if (S.preview && S.preview.id === evId) S.preview = null;
    await load();
    await loadEvidence(entryId);
    announce('Email removed.');
  }

  async function previewEvidence(evId) {
    if (S.preview && S.preview.id === evId) { S.preview = null; render(); return; }
    S.preview = { id: evId, data: null, error: '' };
    render();
    var d = await api('/api/waitlist/evidence/' + encodeURIComponent(evId) + '/view');
    if (!S.preview || S.preview.id !== evId) return;
    if (d.ok) S.preview.data = d; else S.preview.error = d.error;
    render();
  }

  async function addReference(form) {
    var id = form.getAttribute('data-wl-refform');
    var body = { fileName: form.fileName.value, emailDate: form.emailDate.value, note: form.note.value };
    var d = await api('/api/waitlist/entries/' + encodeURIComponent(id) + '/evidence-references', { method: 'POST', body: body });
    if (!d.ok) { announce(fieldError(d), true); return; }
    await load();
    await loadEvidence(id);
    announce('Email reference added.');
  }

  function copyLink() {
    var url = global.location.origin + global.location.pathname + '#waitlist' + (S.zone === 'all' ? '' : '/' + S.zone);
    var done = function () { announce('Link copied. Recipients must sign in with owner or admin access.'); };
    if (global.navigator.clipboard && global.navigator.clipboard.writeText) {
      global.navigator.clipboard.writeText(url).then(done, function () { announce(url); });
    } else announce(url);
  }

  /* ── Events (delegated) ───────────────────────────────────────────────── */

  function bind() {
    var root = el('wl-root');
    if (!root || root.__wlBound) return;
    root.__wlBound = true;

    root.addEventListener('click', function (ev) {
      var z = ev.target.closest('[data-wl-zone]');
      if (z) { setZone(z.getAttribute('data-wl-zone')); return; }
      var t = ev.target.closest('[data-wl]');
      if (!t) return;
      var act = t.getAttribute('data-wl');
      var id = t.getAttribute('data-wl-id');
      if (act === 'add') { S.adding = true; render(); var f = doc.querySelector('[data-wl-new="contactName"]'); if (f) f.focus(); }
      else if (act === 'add-cancel') { S.adding = false; render(); }
      else if (act === 'add-save') saveNew();
      else if (act === 'remove') { S.confirmRemove = id; render(); var c = doc.querySelector('[data-wl="remove-confirm"]'); if (c) c.focus(); }
      else if (act === 'remove-cancel') { S.confirmRemove = null; render(); }
      else if (act === 'remove-confirm') removeEntry(id);
      else if (act === 'evidence') {
        if (S.openEvidence === id) { S.openEvidence = null; render(); }
        else { S.openEvidence = id; render(); loadEvidence(id); }
      }
      else if (act === 'ev-remove') removeEvidence(t.getAttribute('data-wl-ev'), id);
      else if (act === 'copy-link') copyLink();
      else if (act === 'preview') previewEvidence(t.getAttribute('data-wl-ev'));
      else if (act === 'preview-close') { S.preview = null; render(); }
      else if (act === 'share-clear') { S.share = {}; render(); announce('Email selection cleared — shareable copies carry no emails.'); }
    });

    root.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.matches('[data-wl-field]')) saveCell(t);
      else if (t.matches('[data-wl="area-filter"]')) { S.area = t.value; load(); }
      else if (t.matches('[data-wl="group"]')) { S.group = t.checked; render(); }
      else if (t.matches('[data-wl="ev-upload"]')) uploadEvidence(t);
      else if (t.matches('[data-wl="share"]')) {
        var evId = t.getAttribute('data-wl-ev');
        if (t.checked) S.share[evId] = true; else delete S.share[evId];
        render();
      }
    });

    root.addEventListener('submit', function (ev) {
      var f = ev.target.closest('[data-wl-refform]');
      if (!f) return;
      ev.preventDefault();
      addReference(f);
    });

    root.addEventListener('keydown', function (ev) {
      var z = ev.target.closest && ev.target.closest('[data-wl-zone]');
      if (z && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) {
        ev.preventDefault();
        setZone(wlNextZone(z.getAttribute('data-wl-zone'), ev.key === 'ArrowRight' ? 1 : -1), { focus: true });
        return;
      }
      if (ev.key === 'Enter' && ev.target.matches && ev.target.matches('[data-wl-new]')) { ev.preventDefault(); saveNew(); }
      if (ev.key === 'Escape' && S.adding) { S.adding = false; render(); }
    });
  }

  /** Open the tab, optionally on a given zone (from a route). Idempotent. */
  function open(zone) {
    bind();
    var z = wlNormZone(zone || S.zone);
    if (z !== S.zone || !S.loaded) { S.zone = z; load(); }
  }

  global.Waitlist = {
    open: open,
    setZone: function (z) { setZone(z); },
    currentZone: function () { return S.zone; },
    reload: load,
    _state: S,
    _helpers: helpers,
  };

})(typeof window !== 'undefined' ? window : null);
