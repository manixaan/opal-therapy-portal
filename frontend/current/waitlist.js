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
    var ext = (fmt === 'pdf' || fmt === 'zip' || fmt === 'xlsx') ? fmt : 'csv';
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

  /** Attachment types the server accepts (it re-checks name AND content). */
  var ACCEPT = ['eml', 'pdf', 'docx', 'doc', 'xlsx', 'xls', 'msg', 'png', 'jpg', 'jpeg', 'txt'];
  var MAX_FILE_BYTES = 10 * 1024 * 1024;

  function wlAcceptAttr() { return ACCEPT.map(function (e) { return '.' + e; }).join(','); }

  function wlFileAllowed(name) {
    var m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || ''));
    return !!m && ACCEPT.indexOf(m[1].toLowerCase()) !== -1;
  }

  /** Which entries of a .zip are emails to import (skips macOS resource forks). */
  function wlZipEmlNames(names) {
    return (names || []).filter(function (n) {
      var base = String(n).split('/').pop();
      return /\.eml$/i.test(n) && n.indexOf('__MACOSX/') !== 0 && base.indexOf('._') !== 0;
    });
  }

  /* ── Reading an email's headers in the browser (reference import) ──────
   * Only the header block (up to the first blank line, at most 64 KB) is
   * read, and only these leave the browser: sender name, sender address,
   * date and a SHA-256 digest of the Message-ID. Subject, body,
   * attachments, the file name and the raw Message-ID are never sent. Mirrors the server's parser so both import paths
   * produce the same row and the same de-duplication key. */
  var WL_HEADER_LIMIT = 65536;

  function wlBytesToLatin1(u8) {
    var out = ''; var CH = 8192;
    for (var i = 0; i < u8.length; i += CH) out += String.fromCharCode.apply(null, Array.prototype.slice.call(u8.subarray(i, i + CH)));
    return out;
  }

  /** The header block of an email as text (bytes → latin1, like the server). */
  function wlEmlHeaderText(u8) {
    var text = wlBytesToLatin1(u8.subarray(0, WL_HEADER_LIMIT));
    var m = /\r?\n\r?\n/.exec(text);
    return m ? text.slice(0, m.index) : text;
  }

  function wlDecodeCharset(bytes, cs) {
    try { return new TextDecoder(String(cs || 'utf-8').toLowerCase()).decode(bytes); } catch (_) { return wlBytesToLatin1(bytes); }
  }

  /** RFC 2047 encoded words (=?utf-8?B?…?= / =?…?Q?…?=). */
  function wlDecodeWords(v) {
    return String(v || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, function (_, cs, enc, txt) {
      var bytes;
      try {
        if (enc.toUpperCase() === 'B') {
          var bin = atob(txt.replace(/[^A-Za-z0-9+/=]/g, ''));
          bytes = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        } else {
          var q = txt.replace(/_/g, ' '); var arr = [];
          for (var j = 0; j < q.length; j++) {
            if (q[j] === '=' && /^[0-9A-F]{2}$/i.test(q.substr(j + 1, 2))) { arr.push(parseInt(q.substr(j + 1, 2), 16)); j += 2; } else arr.push(q.charCodeAt(j) & 0xff);
          }
          bytes = new Uint8Array(arr);
        }
      } catch (_) { return txt; }
      return wlDecodeCharset(bytes, cs);
    });
  }

  /** { fromName, fromEmail, date (YYYY-MM-DD), messageId } — null where absent or malformed. */
  function wlParseEmlHeaders(headerText) {
    var headers = {};
    String(headerText || '').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(function (line) {
      var i = line.indexOf(':');
      if (i <= 0) return;
      var k = line.slice(0, i).trim().toLowerCase();
      if (!(k in headers)) headers[k] = line.slice(i + 1).trim();
    });
    var from = wlDecodeWords(headers.from || '').trim();
    var m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
    var email = (m ? m[2] : from).trim();
    var name = m ? m[1].trim() : '';
    var d = headers.date ? new Date(headers.date) : null;
    var mid = headers['message-id'] ? String(headers['message-id']).trim().slice(0, 300) : '';
    return {
      fromName: name ? name.slice(0, 200) : null,
      fromEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 200) : null,
      date: d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null,
      messageId: mid || null,
    };
  }

  /** SHA-256 (hex) of the Message-ID's UTF-8 bytes, via the built-in Web Crypto. */
  async function wlDigestHex(text) {
    var c = (global && global.crypto) || globalThis.crypto; // window in the portal; Node's Web Crypto in tests
    var buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  /**
   * The exact JSON a reference import sends: sender name, sender address,
   * date, a digest of the Message-ID (never the id itself) and the batch
   * choices. Nothing else from the email is included.
   */
  async function wlReferencePayload(parsed, area, zone) {
    var body = { headers: {
      fromName: parsed.fromName || null, fromEmail: parsed.fromEmail || null, date: parsed.date || null,
      messageIdHash: parsed.messageId ? await wlDigestHex(parsed.messageId) : null } };
    if (area) body.area = area;
    if (zone) body.mmmZone = zone;
    return body;
  }

  function wlFileSize(bytes) {
    var n = Number(bytes) || 0;
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  /** Children (attachments pulled out of an email) listed right after their email. */
  function wlOrderEvidence(list) {
    var byParent = {}; var top = [];
    (list || []).forEach(function (f) {
      if (f.sourceEvidenceId) (byParent[f.sourceEvidenceId] = byParent[f.sourceEvidenceId] || []).push(f);
      else top.push(f);
    });
    var out = [];
    top.forEach(function (f) { out.push(f); (byParent[f.id] || []).forEach(function (c) { out.push(c); delete byParent[f.id]; }); });
    Object.keys(byParent).forEach(function (k) { byParent[k].forEach(function (c) { out.push(c); }); }); // orphans
    return out;
  }

  var helpers = {
    wlEsc: wlEsc, wlNormZone: wlNormZone, wlZoneLabel: wlZoneLabel, wlExportUrl: wlExportUrl,
    wlGroupByArea: wlGroupByArea, wlNextZone: wlNextZone, WL_ZONES: ZONES,
    wlAcceptAttr: wlAcceptAttr, wlFileAllowed: wlFileAllowed, wlZipEmlNames: wlZipEmlNames,
    wlFileSize: wlFileSize, wlOrderEvidence: wlOrderEvidence,
    wlEmlHeaderText: wlEmlHeaderText, wlParseEmlHeaders: wlParseEmlHeaders, wlDecodeWords: wlDecodeWords,
    wlReferencePayload: wlReferencePayload, wlDigestHex: wlDigestHex, WL_HEADER_LIMIT: WL_HEADER_LIMIT,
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
    share: {}, newFiles: [], importOpen: false, importing: false, importResults: null,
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
      + '<button type="button" class="btn" data-wl="import-toggle" aria-expanded="' + S.importOpen + '">Import emails</button>'
      + '<a class="btn" data-wl="csv" href="' + esc(wlExportUrl('csv', S.zone, S.area)) + '" download>Download CSV</a>'
      + '<a class="btn" data-wl="xlsx" href="' + esc(wlExportUrl('xlsx', S.zone, S.area)) + '" download title="Excel workbook in Opal colours">Download Excel</a>'
      + '<a class="btn" data-wl="pdf" href="' + esc(wlExportUrl('pdf', S.zone, S.area)) + '" download>Download PDF</a>'
      + '<a class="btn" data-wl="zip" href="' + esc(wlExportUrl('zip', S.zone, S.area, shareIds())) + '" download'
      + ' title="Interactive offline copy (HTML) + CSV + PDF. Attachments are included only if ticked under 📎.">Shareable copy (.zip)'
      + (shareIds().length ? ' <span class="wl-count">+' + shareIds().length + ' file' + (shareIds().length === 1 ? '' : 's') + '</span>' : '') + '</a>'
      + (shareIds().length ? '<button type="button" class="btn" data-wl="share-clear">Clear selection</button>' : '')
      + '<button type="button" class="btn" data-wl="copy-link" title="Copies a portal link to this zone. Recipients must sign in and hold owner or admin access.">Copy link</button>'
      + '</div>' + (S.importOpen ? importPanel() : '');
  }

  function importPanel() {
    var res = S.importResults;
    var resHtml = '';
    if (res) {
      var counts = { created: 0, duplicate: 0, failed: 0, skipped: 0 };
      res.forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
      var skipped = S.importSkipped || 0;
      resHtml = '<p class="wl-imp-sum">' + counts.created + ' added · ' + counts.duplicate + ' already on the list · '
        + counts.failed + ' failed' + (skipped ? ' · ' + skipped + ' skipped (not .eml)' : '') + '</p>'
        + '<ul class="wl-imp-list">' + res.map(function (r) {
          return '<li class="wl-imp-' + esc(r.status) + '"><strong>' + esc(r.ref || r.status) + '</strong> ' + esc(r.label)
            + (r.message ? ' <span class="wl-quiet">— ' + esc(r.message) + '</span>' : '') + '</li>';
        }).join('') + '</ul>';
    }
    var defZone = /^mm[1-7]$/.test(S.zone) ? Number(S.zone.slice(2)) : null;
    return '<form class="wl-import" data-wl-import>'
      + '<strong>Import emails as new rows</strong>'
      + '<p class="wl-quiet">Choose .eml files, or a .zip of them. Each email becomes a row prefilled from its sender and date only — never its subject or body. '
      + 'Area is set to “To be confirmed” unless you give one; the MMM zone is only what you choose below. An email already imported is skipped.</p>'
      + '<fieldset class="wl-imp-mode"><legend>What to keep</legend>'
      + '<label><input type="radio" name="mode" value="reference" checked> Reference only — your browser reads the sender and date; nothing else leaves this computer</label>'
      + (S.evidenceEnabled
        ? '<label><input type="radio" name="mode" value="file"> Smart read and store — the portal reads the email and attached forms for the client, referrer, company and email, and keeps the email on the row (may hold therapy detail)</label>'
        : '')
      + '</fieldset>'
      + '<div class="wl-imp-ctl">'
      + '<input type="file" name="files" multiple accept=".eml,.zip" aria-label="Emails or zip to import"' + (S.importing ? ' disabled' : '') + '>'
      + '<input name="area" list="wl-area-list" maxlength="120" placeholder="Area for all (optional)" aria-label="Area for all imported rows" value="' + esc(S.area) + '">'
      + zoneSelect(defZone, 'name="mmmZone"')
      + '<button type="submit" class="btn primary"' + (S.importing ? ' disabled' : '') + '>' + (S.importing ? 'Importing…' : 'Import') + '</button>'
      + '<button type="button" class="btn" data-wl="import-toggle">Close</button>'
      + '</div>' + resHtml + '</form>';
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
    + '<th scope="col">Referrer</th><th scope="col">Company</th><th scope="col">Referrer email</th>'
    + '<th scope="col">Area</th><th scope="col">MMM</th><th scope="col">Status</th><th scope="col">Added</th>'
    + '<th scope="col">Follow-up</th><th scope="col">Admin note</th><th scope="col">Files</th><th scope="col"><span class="wl-sr">Actions</span></th></tr>';

  function rowHtml(e) {
    var id = esc(e.id);
    var confirming = S.confirmRemove === e.id;
    var evOpen = S.openEvidence === e.id;
    var html = '<tr data-wl-row="' + id + '">'
      + '<td class="wl-ref">' + esc(e.ref) + '</td>'
      + '<td>' + cellInput(e, 'contactName', 'text', ' maxlength="120" aria-label="Name" required') + '</td>'
      + '<td>' + cellInput(e, 'contactPhone', 'tel', ' maxlength="40" aria-label="Phone"') + '</td>'
      + '<td>' + cellInput(e, 'contactEmail', 'email', ' maxlength="200" aria-label="Email"') + '</td>'
      + '<td>' + cellInput(e, 'referrerName', 'text', ' maxlength="120" aria-label="Referrer"') + '</td>'
      + '<td>' + cellInput(e, 'referrerCompany', 'text', ' maxlength="160" aria-label="Referrer company"') + '</td>'
      + '<td>' + cellInput(e, 'referrerEmail', 'email', ' maxlength="200" aria-label="Referrer email"') + '</td>'
      + '<td>' + cellInput(e, 'area', 'text', ' maxlength="120" list="wl-area-list" aria-label="Area" required') + '</td>'
      + '<td>' + zoneSelect(e.mmmZone, 'class="wl-cell" data-wl-field="mmmZone" data-wl-id="' + id + '"') + '</td>'
      + '<td>' + statusSelect(e.status, 'class="wl-cell" data-wl-field="status" data-wl-id="' + id + '"') + '</td>'
      + '<td>' + cellInput(e, 'dateAdded', 'date', ' aria-label="Date added" required') + '</td>'
      + '<td>' + cellInput(e, 'nextFollowUp', 'date', ' aria-label="Next follow-up"') + '</td>'
      + '<td>' + cellInput(e, 'adminNote', 'text', ' maxlength="500" aria-label="Admin note" placeholder="No therapy or clinical detail"') + '</td>'
      + '<td><button type="button" class="wl-ev-btn' + (evOpen ? ' open' : '') + '" data-wl="evidence" data-wl-id="' + id + '" aria-expanded="' + evOpen + '" title="Emails and files">'
      + '📎 ' + (e.evidenceCount || 0) + '</button></td>'
      + '<td class="wl-actions">' + (confirming
        ? '<button type="button" class="btn danger" data-wl="remove-confirm" data-wl-id="' + id + '">Remove?</button>'
          + '<button type="button" class="btn" data-wl="remove-cancel">Keep</button>'
        : '<button type="button" class="wl-icon-btn" data-wl="remove" data-wl-id="' + id + '" aria-label="Remove ' + esc(e.ref) + '" title="Remove row">✕</button>')
      + '</td></tr>';
    if (evOpen) html += '<tr class="wl-ev-row"><td colspan="15">' + evidencePanel(e) + '</td></tr>';
    return html;
  }

  function shareBox(f) {
    return '<label class="wl-share"><input type="checkbox" data-wl="share" data-wl-ev="' + esc(f.id) + '"' + (S.share[f.id] ? ' checked' : '') + '>'
      + ' Include in shareable copy</label>';
  }

  var LABEL_SUGGESTIONS = ['Referral email', 'Intake form', 'Consent form', 'Supporting letter', 'Correspondence', 'Other'];

  function evidenceItem(e, f) {
    var rm = '<button type="button" class="wl-icon-btn" data-wl="ev-remove" data-wl-ev="' + esc(f.id) + '" data-wl-id="' + esc(e.id) + '" aria-label="Remove ' + esc(f.fileName) + '">✕</button>';
    if (f.kind === 'reference') {
      return '<li class="wl-ev-item"><span class="wl-tag">Reference</span> <strong>' + esc(f.fileName) + '</strong>'
        + (f.emailDate ? ' <span class="wl-quiet">' + esc(f.emailDate) + '</span>' : '')
        + (f.note ? ' <span class="wl-quiet">— ' + esc(f.note) + '</span>' : '')
        + ' <span class="wl-quiet">(kept outside the portal; no content stored)</span>'
        + '<span class="wl-ev-ctl">' + shareBox(f) + rm + '</span></li>';
    }
    var meta = [wlFileSize(f.sizeBytes), String(f.uploadedAt || '').slice(0, 10)].filter(Boolean).join(' · ');
    return '<li class="wl-ev-item' + (f.sourceEvidenceId ? ' wl-ev-child' : '') + '">'
      + (f.sourceEvidenceId ? '<span class="wl-quiet" aria-hidden="true">↳ </span>' : '')
      + '<span class="wl-tag wl-tag-' + esc(f.format || 'file') + '">' + esc(f.typeLabel || 'File') + '</span> '
      + '<button type="button" class="wl-file-name" data-wl="preview" data-wl-ev="' + esc(f.id) + '" title="Quick view">' + esc(f.fileName) + '</button>'
      + (f.label ? ' <span class="wl-label">' + esc(f.label) + '</span>' : '')
      + (meta ? ' <span class="wl-quiet">' + esc(meta) + '</span>' : '')
      + '<span class="wl-ev-ctl">'
      + '<button type="button" class="btn" data-wl="preview" data-wl-ev="' + esc(f.id) + '">Preview</button>'
      + '<a class="btn" href="' + esc(f.downloadUrl) + '" download>Download</a>'
      + shareBox(f) + rm + '</span></li>';
  }

  function evidencePanel(e) {
    var list = S.evidence[e.id];
    var items = !list ? '<p class="wl-quiet">Loading…</p>'
      : !list.length ? '<p class="wl-quiet">No emails or files yet.</p>'
        : '<ul class="wl-ev-list">' + wlOrderEvidence(list).map(function (f) { return evidenceItem(e, f); }).join('') + '</ul>';
    var upload = S.evidenceEnabled
      ? '<form class="wl-up-form" data-wl-upform="' + esc(e.id) + '">'
        + '<label class="btn wl-upload">Attach emails or files<input type="file" name="files" multiple accept="' + wlAcceptAttr() + '" hidden></label>'
        + '<input name="label" list="wl-label-list" maxlength="80" placeholder="Label (optional), e.g. Intake form" aria-label="Attachment label">'
        + '<span class="wl-quiet">Emails, PDF, Word, Excel, images, text · 10 MB each. Attachments inside an email are added as their own files.</span>'
        + '</form>'
      : '<span class="wl-quiet">Storing files is not enabled on this environment.</span>';
    var refForm = '<form class="wl-ref-form" data-wl-refform="' + esc(e.id) + '">'
      + '<span class="wl-quiet">Or reference an email kept elsewhere:</span>'
      + '<input name="fileName" placeholder="File name, e.g. 2026-11-02 enquiry.eml" maxlength="200" aria-label="Email file name" required>'
      + '<input name="emailDate" type="date" aria-label="Email date">'
      + '<input name="note" placeholder="Where it is kept (optional)" maxlength="300" aria-label="Reference note">'
      + '<button type="submit" class="btn">Add reference</button></form>';
    return '<div class="wl-ev"><strong>Emails and files — ' + esc(e.ref) + '</strong>'
      + '<span class="wl-quiet">Internal by default. Nothing here leaves the portal unless you tick “Include in shareable copy”.</span>'
      + items + upload + refForm + '</div>';
  }

  function addRowHtml() {
    var defZone = /^mm[1-7]$/.test(S.zone) ? Number(S.zone.slice(2)) : null; // the zone the user chose to view, not inferred
    return '<tr class="wl-new" data-wl-row="new">'
      + '<td class="wl-ref">New</td>'
      + '<td><input class="wl-cell" data-wl-new="contactName" maxlength="120" aria-label="Name" required></td>'
      + '<td><input class="wl-cell" type="tel" data-wl-new="contactPhone" maxlength="40" aria-label="Phone"></td>'
      + '<td><input class="wl-cell" type="email" data-wl-new="contactEmail" maxlength="200" aria-label="Email"></td>'
      + '<td><input class="wl-cell" data-wl-new="referrerName" maxlength="120" aria-label="Referrer"></td>'
      + '<td><input class="wl-cell" data-wl-new="referrerCompany" maxlength="160" aria-label="Referrer company"></td>'
      + '<td><input class="wl-cell" type="email" data-wl-new="referrerEmail" maxlength="200" aria-label="Referrer email"></td>'
      + '<td><input class="wl-cell" data-wl-new="area" maxlength="120" list="wl-area-list" aria-label="Area" required value="' + esc(S.area) + '"></td>'
      + '<td>' + zoneSelect(defZone, 'class="wl-cell" data-wl-new="mmmZone"') + '</td>'
      + '<td>' + statusSelect('waiting', 'class="wl-cell" data-wl-new="status"') + '</td>'
      + '<td><input class="wl-cell" type="date" data-wl-new="dateAdded" aria-label="Date added" value="' + new Date().toISOString().slice(0, 10) + '"></td>'
      + '<td><input class="wl-cell" type="date" data-wl-new="nextFollowUp" aria-label="Next follow-up"></td>'
      + '<td><input class="wl-cell" data-wl-new="adminNote" maxlength="500" aria-label="Admin note" placeholder="No therapy or clinical detail"></td>'
      + '<td></td>'
      + '<td class="wl-actions"><button type="button" class="btn primary" data-wl="add-save">Save</button>'
      + '<button type="button" class="btn" data-wl="add-cancel">Cancel</button></td></tr>'
      + (S.evidenceEnabled
        ? '<tr class="wl-new wl-new-files"><td></td><td colspan="14"><div class="wl-new-files-inner">'
          + '<label class="btn wl-upload">Attach emails or files<input type="file" data-wl="new-files" multiple accept="' + wlAcceptAttr() + '" hidden></label>'
          + '<input data-wl="new-label" list="wl-label-list" maxlength="80" placeholder="Label (optional)" aria-label="Label for these files" value="' + esc(S.newLabel || '') + '">'
          + (S.newFiles.length
            ? '<span class="wl-new-chosen">' + S.newFiles.map(function (f, i) {
              return '<span class="wl-chip">' + esc(f.name) + ' <span class="wl-quiet">' + esc(wlFileSize(f.size)) + '</span>'
                + '<button type="button" class="wl-icon-btn" data-wl="new-file-remove" data-wl-i="' + i + '" aria-label="Remove ' + esc(f.name) + '">✕</button></span>';
            }).join('') + '</span>'
            : '<span class="wl-quiet">Optional — saved with the row.</span>')
          + '</div></td></tr>'
        : '');
  }

  function tableHtml() {
    if (!S.loaded) return '<p class="wl-quiet">Loading…</p>';
    var body = S.adding ? addRowHtml() : '';
    if (!S.entries.length && !S.adding) {
      return '<div class="wl-empty">No entries in ' + esc(S.zone === 'all' ? 'any zone' : wlZoneLabel(S.zone)) + (S.area ? ' for ' + esc(S.area) : '') + '.</div>';
    }
    if (S.group) {
      wlGroupByArea(S.entries).forEach(function (g) {
        body += '<tr class="wl-group"><th colspan="15" scope="rowgroup">' + esc(g.area) + ' <span class="wl-count">' + g.entries.length + '</span></th></tr>';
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
      + '<datalist id="wl-label-list">' + LABEL_SUGGESTIONS.map(function (l) { return '<option value="' + esc(l) + '">'; }).join('') + '</datalist>'
      + tableHtml();
    if (focusKey) { var b = doc.querySelector('[data-wl-zone="' + focusKey + '"]'); if (b) b.focus(); }
    if (S.error) announce(S.error, true);
  }

  /* ── Actions ──────────────────────────────────────────────────────────── */

  var newRowDraft = null;
  function rememberNewRow() {
    newRowDraft = {};
    Array.prototype.forEach.call(doc.querySelectorAll('[data-wl-new]'), function (n) { newRowDraft[n.getAttribute('data-wl-new')] = n.value; });
  }
  function restoreNewRow() {
    if (!newRowDraft) return;
    Object.keys(newRowDraft).forEach(function (k) { var n = doc.querySelector('[data-wl-new="' + k + '"]'); if (n) n.value = newRowDraft[k]; });
    newRowDraft = null;
  }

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
    var files = S.newFiles.slice();
    var label = S.newLabel || '';
    S.adding = false; S.newFiles = []; S.newLabel = '';
    var failed = [];
    for (var i = 0; i < files.length; i++) {
      announce('Uploading ' + (i + 1) + ' of ' + files.length + '…');
      var u = await uploadOne(d.entry.id, files[i], label);
      if (!u.ok) failed.push(files[i].name + ': ' + u.error);
    }
    await load();
    if (files.length) { S.openEvidence = d.entry.id; await loadEvidence(d.entry.id); }
    if (failed.length) announce(d.entry.ref + ' added, but ' + failed.length + ' file(s) failed — ' + failed.join(' · '), true);
    else announce(d.entry.ref + ' added' + (files.length ? ' with ' + files.length + ' file' + (files.length === 1 ? '' : 's') : '') + '.');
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

  /** Upload one File to an entry. Client checks are courtesy; the server decides. */
  async function uploadOne(entryId, file, label) {
    if (!wlFileAllowed(file.name)) return { ok: false, error: 'file type not accepted' };
    if (file.size > MAX_FILE_BYTES) return { ok: false, error: 'over 10 MB' };
    var data = await readBase64(file).catch(function () { return ''; });
    return api('/api/waitlist/entries/' + encodeURIComponent(entryId) + '/evidence', {
      method: 'POST', body: { fileName: file.name, fileData: data, label: label || '' } });
  }

  async function uploadEvidence(form, input) {
    var id = form.getAttribute('data-wl-upform');
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    var label = form.label ? form.label.value : '';
    var failed = []; var extracted = 0;
    for (var i = 0; i < files.length; i++) {
      announce('Uploading ' + (i + 1) + ' of ' + files.length + '…');
      var d = await uploadOne(id, files[i], label);
      if (!d.ok) failed.push(files[i].name + ': ' + d.error); else extracted += d.extracted || 0;
    }
    await load();
    await loadEvidence(id);
    var okN = files.length - failed.length;
    var msg = okN + ' file' + (okN === 1 ? '' : 's') + ' attached' + (extracted ? ' (+' + extracted + ' from inside emails)' : '') + '.';
    if (failed.length) announce(msg + ' Failed: ' + failed.join(' · '), true); else announce(msg);
  }

  /* ── Import emails as rows ── */

  async function importEmails(form) {
    var picked = Array.prototype.slice.call(form.files.files || []);
    if (!picked.length) { announce('Choose .eml files or a .zip first.', true); return; }
    var area = form.area.value; var zone = form.mmmZone.value;
    var modeEl = form.querySelector('input[name="mode"]:checked'); var mode = modeEl ? modeEl.value : 'reference';
    // Results never show a file name or subject: names often carry clinical detail.
    var queue = []; var results = []; var skippedOther = 0;
    for (var i = 0; i < picked.length; i++) {
      var f = picked[i];
      if (/\.zip$/i.test(f.name)) {
        if (!global.JSZip) { results.push({ status: 'failed', label: 'Zip ' + (i + 1), message: 'zip support is not loaded' }); continue; }
        try {
          var zip = await global.JSZip.loadAsync(f);
          var names = Object.keys(zip.files).filter(function (n) { return !zip.files[n].dir; });
          var emls = wlZipEmlNames(names);
          names.forEach(function (n) { if (emls.indexOf(n) === -1 && n.indexOf('__MACOSX/') !== 0) skippedOther += 1; });
          emls.forEach(function (n) { queue.push({
            bytes: function () { return zip.file(n).async('uint8array'); },
            base64: function () { return zip.file(n).async('base64'); }, name: n.split('/').pop() }); });
        } catch (_) { results.push({ status: 'failed', label: 'Zip ' + (i + 1), message: 'not a readable zip' }); }
      } else if (/\.eml$/i.test(f.name)) {
        (function (file) { queue.push({
          bytes: function () { return file.slice(0, WL_HEADER_LIMIT).arrayBuffer().then(function (b) { return new Uint8Array(b); }); },
          base64: function () { return readBase64(file); }, name: file.name }); })(f);
      } else skippedOther += 1;
    }
    S.importing = true; S.importResults = results.slice(); S.importSkipped = skippedOther; render();
    for (var q = 0; q < queue.length; q++) {
      announce('Importing ' + (q + 1) + ' of ' + queue.length + '…');
      var label = 'Email ' + (q + 1);
      var d;
      if (mode === 'reference') {
        var u8 = await queue[q].bytes().catch(function () { return null; });
        if (!u8) { results.push({ status: 'failed', label: label, message: 'could not be read' }); S.importResults = results.slice(); continue; }
        var parsed = wlParseEmlHeaders(wlEmlHeaderText(u8));
        d = await api('/api/waitlist/import/reference', { method: 'POST', body: await wlReferencePayload(parsed, area, zone) });
      } else {
        var data = await queue[q].base64().catch(function () { return ''; });
        var body = { fileName: queue[q].name, fileData: data, mode: mode };
        if (area) body.area = area;
        if (zone) body.mmmZone = zone;
        d = await api('/api/waitlist/import/email', { method: 'POST', body: body });
      }
      if (d.ok) results.push({ status: 'created', label: label, ref: d.entry.ref,
        message: d.mode === 'reference' ? 'reference only'
          : [d.found && d.found.length ? 'found ' + d.found.join(', ') : 'no client name found: check the row',
            d.extracted ? d.extracted + ' attachment(s) added' : ''].filter(Boolean).join(' · ') });
      else if (d.status === 409) results.push({ status: 'duplicate', label: label, message: d.error });
      else results.push({ status: 'failed', label: label, message: fieldError(d) });
      S.importResults = results.slice();
    }
    S.importing = false;
    await load();
    var made = results.filter(function (r) { return r.status === 'created'; }).length;
    announce(made + ' row' + (made === 1 ? '' : 's') + ' imported.');
  }

  /* ── Quick view (as Resource Hub) ─────────────────────────────────────── */
  // PDF, Word, images and text open in the portal's shared DocPreview viewer,
  // exactly as in the Resource Hub. Emails (and those types, if DocPreview is
  // not loaded) open in the same-styled waitlist viewer; email is TEXT ONLY and
  // every value goes through esc()/textContent.

  function findEvidence(evId) {
    var all = [];
    Object.keys(S.evidence).forEach(function (k) { all = all.concat(S.evidence[k] || []); });
    return all.filter(function (f) { return f.id === evId; })[0] || null;
  }

  var viewerOpener = null;

  function closeViewer() {
    var v = doc.getElementById('wl-viewer');
    if (v) v.remove();
    doc.removeEventListener('keydown', viewerKey, true);
    if (viewerOpener && viewerOpener.focus) { try { viewerOpener.focus(); } catch (_) {} }
    viewerOpener = null;
  }

  function viewerKey(ev) { if (ev.key === 'Escape') { ev.preventDefault(); closeViewer(); } }

  function showViewer(f, bodyHtml) {
    closeViewer();
    viewerOpener = doc.activeElement;
    var meta = [f.typeLabel, wlFileSize(f.sizeBytes), f.label].filter(Boolean).join(' · ');
    var v = doc.createElement('div');
    v.id = 'wl-viewer';
    v.className = 'wl-viewer';
    v.setAttribute('role', 'dialog');
    v.setAttribute('aria-modal', 'true');
    v.setAttribute('aria-label', 'Preview of ' + f.fileName);
    v.innerHTML = '<div class="wl-viewer-bar"><div><strong>' + esc(f.fileName) + '</strong>'
      + (meta ? '<span class="wl-viewer-meta">' + esc(meta) + '</span>' : '') + '</div>'
      + '<span class="wl-spacer"></span>'
      + (f.downloadUrl ? '<a class="btn" href="' + esc(f.downloadUrl) + '" download>Download</a>' : '')
      + '<button type="button" class="btn" data-wl-viewer="close">Close</button></div>'
      + '<div class="wl-viewer-stage" id="wl-viewer-stage">' + bodyHtml + '</div>';
    v.addEventListener('click', function (ev) {
      if (ev.target === v || (ev.target.closest && ev.target.closest('[data-wl-viewer="close"]'))) closeViewer();
    });
    doc.body.appendChild(v);
    doc.addEventListener('keydown', viewerKey, true);
    var c = v.querySelector('[data-wl-viewer="close"]'); if (c) c.focus();
  }

  async function previewEvidence(evId) {
    var f = findEvidence(evId);
    if (!f) return;
    if (['pdf', 'docx', 'image', 'text'].indexOf(f.previewKind) !== -1 && global.DocPreview && typeof global.DocPreview.open === 'function') {
      global.DocPreview.open({
        kind: f.previewKind, url: f.previewUrl, downloadUrl: f.downloadUrl, title: f.fileName,
        meta: [f.typeLabel, wlFileSize(f.sizeBytes), f.label].filter(Boolean).join(' · '),
      });
      return;
    }
    if (f.previewKind === 'image') {
      showViewer(f, '<img class="wl-viewer-img" src="' + esc(f.previewUrl) + '" alt="' + esc(f.fileName) + '">');
      return;
    }
    if (f.previewKind === 'text' || f.previewKind === 'email') {
      showViewer(f, '<p class="wl-quiet">Loading preview…</p>');
      var stage = doc.getElementById('wl-viewer-stage');
      if (f.previewKind === 'text') {
        var txt = null;
        try { var r = await fetch(f.previewUrl, { credentials: 'include' }); if (r.ok) txt = await r.text(); } catch (_) {}
        if (!stage || !doc.getElementById('wl-viewer')) return;
        stage.innerHTML = txt === null ? '<p class="wl-status-err">Preview unavailable — download the file instead.</p>'
          : '<pre class="wl-viewer-text"></pre>';
        if (txt !== null) stage.querySelector('pre').textContent = txt.slice(0, 200000);
        return;
      }
      var d = await api(f.previewUrl);
      if (!stage || !doc.getElementById('wl-viewer')) return;
      if (!d.ok) { stage.innerHTML = '<p class="wl-status-err">' + esc(d.error) + '</p>'; return; }
      var rows = [['From', d.from], ['To', d.to], ['Cc', d.cc], ['Date', d.date], ['Subject', d.subject]]
        .filter(function (x) { return x[1]; })
        .map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('');
      var notes = [];
      if (d.htmlOnly) notes.push('HTML email shown as plain text');
      if (d.attachmentsOmitted) notes.push(d.attachmentsOmitted + ' attachment(s) — listed as their own files under the row where the type is supported');
      if (d.truncated) notes.push('long message truncated');
      stage.innerHTML = '<div class="wl-viewer-email"><dl class="wl-preview-meta">' + rows + '</dl>'
        + '<pre class="wl-preview-body">' + esc(d.body || '(no text content)') + '</pre>'
        + '<p class="wl-quiet">Text-only preview: links, images and remote content are never loaded.' + (notes.length ? ' ' + esc(notes.join(' · ')) + '.' : '') + '</p></div>';
      return;
    }
    showViewer(f, '<div class="wl-viewer-none"><p><strong>No preview for this file type.</strong></p>'
      + '<p class="wl-quiet">' + esc(f.typeLabel || 'This file') + ' files can be downloaded and opened on your computer.</p></div>');
  }

  async function removeEvidence(evId, entryId) {
    var d = await api('/api/waitlist/evidence/' + encodeURIComponent(evId), { method: 'DELETE' });
    if (!d.ok) { announce(d.error, true); return; }
    delete S.share[evId];
    await load();
    await loadEvidence(entryId);
    announce('Removed.');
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
      else if (act === 'add-cancel') { S.adding = false; S.newFiles = []; S.newLabel = ''; render(); }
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
      else if (act === 'share-clear') { S.share = {}; render(); announce('Selection cleared — shareable copies carry no attachments.'); }
      else if (act === 'import-toggle') { S.importOpen = !S.importOpen; if (!S.importOpen) S.importResults = null; render(); }
      else if (act === 'new-file-remove') { S.newFiles.splice(Number(t.getAttribute('data-wl-i')), 1); render(); }
    });

    root.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.matches('[data-wl-field]')) saveCell(t);
      else if (t.matches('[data-wl="area-filter"]')) { S.area = t.value; load(); }
      else if (t.matches('[data-wl="group"]')) { S.group = t.checked; render(); }
      else if (t.matches('[data-wl-upform] input[type="file"]')) uploadEvidence(t.closest('[data-wl-upform]'), t);
      else if (t.matches('[data-wl="new-files"]')) {
        rememberNewRow();
        Array.prototype.forEach.call(t.files || [], function (f) { S.newFiles.push(f); });
        render(); restoreNewRow();
      }
      else if (t.matches('[data-wl="new-label"]')) S.newLabel = t.value;
      else if (t.matches('[data-wl="share"]')) {
        var evId = t.getAttribute('data-wl-ev');
        if (t.checked) S.share[evId] = true; else delete S.share[evId];
        render();
      }
    });

    root.addEventListener('submit', function (ev) {
      var imp = ev.target.closest('[data-wl-import]');
      if (imp) { ev.preventDefault(); if (!S.importing) importEmails(imp); return; }
      var up = ev.target.closest('[data-wl-upform]');
      if (up) { ev.preventDefault(); return; }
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
      if (ev.key === 'Escape' && S.adding) { S.adding = false; S.newFiles = []; render(); }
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
