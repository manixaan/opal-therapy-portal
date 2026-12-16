/**
 * TEMPLATES — Resource Hub destination for completing an Opal master in the
 * portal and taking an independent document away.
 *
 * Mounted at #templates-root, a sibling of #rh2-root. It is deliberately NOT
 * rendered by resourcehub.js: that file rebuilds its subtree wholesale on every
 * render, which would tear out a form mid-keystroke. The hub publishes its
 * current destination on #rh2-root's data-view, and this module shows or hides
 * itself accordingly — the same arrangement fca.js and letter.js already use.
 *
 * ── Two screens ─────────────────────────────────────────────────────────────
 *   catalogue  the three templates, and this user's own documents
 *   editor     the fields on the left, the live document on the right
 *
 * ── Why the form is rendered once ───────────────────────────────────────────
 * The editor's fields are built ONCE when a document opens and are never
 * re-rendered while the user is in them. Typing updates an in-memory model and
 * schedules a save; only the preview, the source chips and the progress count
 * are repainted. An FCA has 33 fields and a service agreement 82 — re-rendering
 * that form on every keystroke is what would make a long template unusable, and
 * it is how entered text gets discarded.
 *
 * ── What the user sees in a field ───────────────────────────────────────────
 * The RESOLVED VALUE, never the binding. A field backed by the participant's
 * Splose record shows "Jane Smith" and a small chip saying where it came from;
 * it never shows the tag that fetched it. Typing over it sets an override for
 * THIS DOCUMENT only — the server never writes back to the client profile or to
 * the master — and clearing the box returns the field to the resolved value.
 */
(function (global) {
  'use strict';

  var doc = global.document;
  var API = '/api/templates';
  var SAVE_DEBOUNCE_MS = 700;
  // The preview follows typing on its own, shorter clock — it composes from
  // the values on screen (a draft), so it never waits for the save.
  var PREVIEW_DEBOUNCE_MS = 250;
  var PREVIEW_TIMEOUT_MS = 20000;
  // A save that meets a transient failure is retried quietly before the user
  // is told; the typed values are still on screen and still queued.
  var SAVE_RETRY_MS = [1500, 4000];

  var S = {
    view: 'catalogue',
    templates: null,
    templatesErr: '',
    documents: null,
    documentsErr: '',
    creating: null,          // { templateId, title, clientId, clientLabel }
    clients: null,
    clientQuery: '',
    clientsLoading: false,
    docu: null,              // the open document
    values: {},              // tag → user-entered value, the live model
    sections: null,          // section rows, present only when the template has them
    step: 'details',         // editor side panel: 'details' first, then 'content'
    dirty: false,
    saving: false,
    saveErr: '',
    exporting: '',
    appendixCands: null,    // completed assessments offered as appendices; null = not loaded
    appendixBusy: false,
    banner: null,
    preview: { rev: 0, status: 'idle', err: '' },
  };

  // ── Helpers ───────────────────────────────────────────────────────────────

  function el(id) { return doc.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // kind 'warn' keeps a failure red now that a string second argument is a
  // subtitle (10 Oct 2026 — the one showToast takes (title, sub, kind)).
  function toast(title, msg, kind) {
    if (typeof global.showToast === 'function') global.showToast(title, msg, kind);
  }

  function fmtDateTime(v) {
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
      + ', ' + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  }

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
        return {
          ok: false,
          status: r.status,
          code: data.error || null,
          error: data.message || data.error || ('Request failed (' + r.status + ')'),
        };
      }
      data.ok = true;
      return data;
    } catch (_) {
      return { ok: false, status: 0, code: null, error: 'Network error — please try again.' };
    }
  }

  /**
   * Where a value came from, in words. The user is told the ORIGIN, never the
   * mechanism: "From the client record", not the tag that fetched it.
   */
  var SOURCE_LABEL = {
    splose: 'From the client record',
    client_profile: 'From the client profile',
    portal: 'From your Opal profile',
    server: 'Issued by Opal',
    report_override: 'You entered this',
    missing: 'Not yet completed',
  };

  function sourceClass(source) {
    if (source === 'missing') return 'tpl-chip tpl-chip-missing';
    if (source === 'report_override') return 'tpl-chip tpl-chip-entered';
    return 'tpl-chip tpl-chip-portal';
  }

  // ── Root visibility ───────────────────────────────────────────────────────

  function root() { return el('templates-root'); }

  function syncVisibility() {
    var host = root();
    if (!host) return;
    var hub = el('rh2-root');
    var on = !!hub && hub.dataset.view === 'templates';
    host.hidden = !on;
    if (!on) return;
    if (!S.templates && !S.templatesErr) loadCatalogue();
    else render();
  }

  // ── Data ──────────────────────────────────────────────────────────────────

  async function loadCatalogue() {
    var r = await api(API);
    if (r.ok) { S.templates = r.templates || []; S.templatesErr = ''; }
    else { S.templatesErr = r.error; S.templates = []; }
    render();
    loadDocuments();
  }

  async function loadDocuments() {
    var r = await api(API + '/documents');
    if (r.ok) { S.documents = r.documents || []; S.documentsErr = ''; }
    else { S.documents = []; S.documentsErr = r.error; }
    if (S.view === 'catalogue') render();
  }

  async function searchClients(q) {
    S.clientsLoading = true;
    var r = await api(API + '/clients?q=' + encodeURIComponent(q || ''));
    S.clientsLoading = false;
    if (r.ok) { S.clients = r.clients || []; }
    else { S.clients = []; toast('Clients unavailable', r.error, 'warn'); }
    renderClientResults();
  }

  // ── Catalogue screen ──────────────────────────────────────────────────────

  function renderCatalogue() {
    var t = S.templates || [];
    var cards = t.map(function (x) {
      return '' +
        '<article class="tpl-card">' +
          '<h3 class="tpl-card-title">' + esc(x.name) + '</h3>' +
          '<p class="tpl-card-desc">' + esc(x.description) + '</p>' +
          '<p class="tpl-card-meta">' + esc(x.fieldCount) + ' fields · master ' + esc(x.version) + '</p>' +
          '<button type="button" class="tpl-btn tpl-btn-primary" ' +
            'onclick="OpalTemplates.startNew(\'' + esc(x.id) + '\')">Start a document</button>' +
        '</article>';
    }).join('');

    var docs = '';
    if (S.documents === null) {
      docs = '<p class="tpl-quiet">Loading your documents…</p>';
    } else if (!S.documents.length) {
      docs = '<p class="tpl-quiet">You have not started any documents yet.</p>';
    } else {
      docs = '<ul class="tpl-doclist">' + S.documents.map(function (d) {
        return '' +
          '<li class="tpl-docrow">' +
            '<button type="button" class="tpl-doclink" onclick="OpalTemplates.open(\'' + esc(d.id) + '\')">' +
              '<span class="tpl-docname">' + esc(d.title) + '</span>' +
              '<span class="tpl-docmeta">' + esc(d.templateName) + ' · updated ' + esc(fmtDateTime(d.updatedAt)) + '</span>' +
            '</button>' +
            '<button type="button" class="tpl-btn tpl-btn-quiet" title="Delete this document" ' +
              'onclick="OpalTemplates.remove(\'' + esc(d.id) + '\')">Delete</button>' +
          '</li>';
      }).join('') + '</ul>';
    }

    return '' +
      '<header class="tpl-head">' +
        '<h2 class="tpl-h2">Templates</h2>' +
        '<p class="tpl-sub">Complete an Opal template here, then download it as Word or PDF. ' +
          'The downloaded file is a document in its own right — it keeps everything already filled in, ' +
          'and anything still outstanding becomes an ordinary field you can complete in Word or a PDF reader.</p>' +
      '</header>' +
      (S.templatesErr ? '<p class="tpl-error">' + esc(S.templatesErr) + '</p>' : '') +
      '<div class="tpl-cards">' + cards + '</div>' +
      '<section class="tpl-section">' +
        '<h3 class="tpl-h3">Your documents</h3>' +
        (S.documentsErr ? '<p class="tpl-error">' + esc(S.documentsErr) + '</p>' : '') +
        docs +
      '</section>' +
      (S.creating ? renderNewDialog() : '');
  }

  function renderNewDialog() {
    var c = S.creating;
    var tpl = (S.templates || []).filter(function (x) { return x.id === c.templateId; })[0];
    return '' +
      '<div class="tpl-modal-backdrop" onclick="OpalTemplates.cancelNew(event)">' +
        '<div class="tpl-modal" role="dialog" aria-modal="true" aria-labelledby="tpl-new-title" onclick="event.stopPropagation()">' +
          '<h3 class="tpl-h3" id="tpl-new-title">New ' + esc(tpl ? tpl.name : 'document') + '</h3>' +
          '<label class="tpl-label" for="tpl-new-name">Document name</label>' +
          '<input class="tpl-input" id="tpl-new-name" type="text" value="' + esc(c.title) + '" ' +
            'oninput="OpalTemplates.setNewTitle(this.value)" placeholder="e.g. Service agreement — 2026 plan">' +
          '<label class="tpl-label" for="tpl-client-q">Participant <span class="tpl-quiet">(optional)</span></label>' +
          '<p class="tpl-hint">Choosing a participant fills in the details you already have access to. ' +
            'Leave it blank to complete every field by hand.</p>' +
          (c.clientId
            ? '<p class="tpl-chosen">' + esc(c.clientLabel) +
              ' <button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.clearClient()">Change</button></p>'
            : '<input class="tpl-input" id="tpl-client-q" type="search" placeholder="Search by name or NDIS number" ' +
              'oninput="OpalTemplates.onClientQuery(this.value)" autocomplete="off">' +
              '<div id="tpl-client-results" class="tpl-results"></div>') +
          '<div class="tpl-modal-actions">' +
            '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.cancelNew()">Cancel</button>' +
            '<button type="button" class="tpl-btn tpl-btn-primary" onclick="OpalTemplates.confirmNew()">Create</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function renderClientResults() {
    var host = el('tpl-client-results');
    if (!host) return;
    if (S.clientsLoading) { host.innerHTML = '<p class="tpl-quiet">Searching…</p>'; return; }
    if (S.clients === null) { host.innerHTML = ''; return; }
    if (!S.clients.length) { host.innerHTML = '<p class="tpl-quiet">No matching participants.</p>'; return; }
    host.innerHTML = S.clients.slice(0, 20).map(function (c) {
      var label = (c.fullName || 'Unnamed') + (c.ndisNumber ? ' · ' + c.ndisNumber : '');
      return '<button type="button" class="tpl-result" onclick="OpalTemplates.pickClient(' +
        '\'' + esc(c.id) + '\',\'' + esc(label).replace(/'/g, '&#39;') + '\')">' + esc(label) + '</button>';
    }).join('');
  }

  // ── Editor screen ─────────────────────────────────────────────────────────

  function progressLine() {
    var d = S.docu;
    if (!d) return '';
    return d.completedCount + ' of ' + d.fieldCount + ' completed · ' +
      d.missingCount + ' will export as blank fields';
  }

  function renderEditorShell() {
    var d = S.docu;
    return '' +
      '<header class="tpl-head tpl-head-editor">' +
        '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.back()">← Templates</button>' +
        '<div class="tpl-head-main">' +
          '<h2 class="tpl-h2">' + esc(d.title) + '</h2>' +
          '<p class="tpl-sub">' + esc(d.templateName) + ' · master ' + esc(d.templateVersion) +
            ' <span id="tpl-progress" class="tpl-progress">' + esc(progressLine()) + '</span></p>' +
        '</div>' +
        '<div class="tpl-actions">' +
          '<span id="tpl-savestate" class="tpl-savestate" role="status" aria-live="polite"></span>' +
          '<button type="button" class="tpl-btn" id="tpl-dl-docx" onclick="OpalTemplates.download(\'docx\')">Download Word</button>' +
          '<button type="button" class="tpl-btn" id="tpl-dl-pdf" onclick="OpalTemplates.download(\'pdf\')">Download PDF</button>' +
        '</div>' +
      '</header>' +
      '<p class="tpl-boundary-note">Downloads are independent files. Values already filled in are kept; ' +
        'anything outstanding becomes a standalone field you can complete in Word or a PDF reader, ' +
        'with no connection back to Opal.</p>' +
      '<div class="tpl-split">' +
        '<section class="tpl-fields" aria-label="Document editor">' +
          (d.sections
            ? '<div class="tpl-steps" role="tablist" aria-label="Editor steps">' +
                '<button type="button" class="tpl-step" id="tpl-step-details" role="tab" ' +
                  'onclick="OpalTemplates.setStep(\'details\')">' +
                  '<span class="tpl-step-num">1</span>Document details</button>' +
                '<span class="tpl-step-sep" aria-hidden="true">›</span>' +
                '<button type="button" class="tpl-step" id="tpl-step-content" role="tab" ' +
                  'onclick="OpalTemplates.setStep(\'content\')">' +
                  '<span class="tpl-step-num">2</span>Content</button>' +
              '</div>'
            : '') +
          '<div id="tpl-pane-details" class="tpl-steppane">' +
            '<div id="tpl-fieldhost"></div>' +
            (d.sections
              ? '<div class="tpl-stepnav">' +
                  '<button type="button" class="tpl-btn tpl-btn-primary" ' +
                    'onclick="OpalTemplates.setStep(\'content\')">Next: Content →</button>' +
                '</div>'
              : '') +
          '</div>' +
          '<div id="tpl-pane-content" class="tpl-steppane" hidden>' +
            '<div id="tpl-sectionhost"></div>' +
            '<div id="tpl-appendixhost"></div>' +
            '<div class="tpl-stepnav tpl-stepnav-back">' +
              '<button type="button" class="tpl-btn tpl-btn-quiet" ' +
                'onclick="OpalTemplates.setStep(\'details\')">← Back to document details</button>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="tpl-previewpane" aria-label="Document preview">' +
          '<div class="tpl-preview-bar">' +
            '<span class="tpl-preview-title">Document preview</span>' +
            '<span id="tpl-preview-state" class="tpl-quiet"></span>' +
          '</div>' +
          '<div id="tpl-preview-host" class="tpl-preview-host"></div>' +
        '</section>' +
      '</div>';
  }

  /**
   * Date values: shown and stored as the Australian d/mm/yyyy the document
   * prints, converted to ISO only for the browser's own date input. A value
   * that is neither (someone typed free text under the old UI) keeps a text
   * box rather than silently vanishing inside a picker.
   */
  function toIsoDate(v) {
    v = String(v == null ? '' : v).trim();
    if (!v) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    var m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return null;
  }

  function fromIsoDate(iso) {
    var m = String(iso == null ? '' : iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(iso == null ? '' : iso);
    return m[3] + '/' + m[2] + '/' + m[1];
  }

  /**
   * The fields, built once. `data-tag` is how an input finds its own field on
   * the way back in; it is an ordinary DOM hook, and no binding syntax is ever
   * put on screen.
   */
  function fieldsHtml() {
    var d = S.docu;
    return (d.groups || []).map(function (g, gi) {
      var rows = g.fields.map(function (f) {
        var v = S.values[f.tag] !== undefined ? S.values[f.tag] : (f.entered ? (f.value || '') : '');
        var shown = f.entered ? v : (f.value == null ? '' : f.value);
        var isOverride = f.entered;
        var placeholder = f.source === 'missing' && !isOverride ? 'Not yet completed' : '';
        var iso = f.isDate ? toIsoDate(shown) : null;
        var input;
        if (f.isDate && iso !== null) {
          // A real calendar picker; the value round-trips as d/mm/yyyy.
          input = '<input class="tpl-input tpl-date" type="date" data-tag="' + esc(f.tag) + '" ' +
            'id="tplf-' + esc(f.tag) + '" value="' + esc(iso) + '">';
        } else if (f.narrative) {
          // Long-form writing: a tall box, one paragraph (or bullet) per line.
          input = '<textarea class="tpl-input tpl-textarea tpl-textarea-long" rows="' + (f.bullets ? 4 : 7) + '" ' +
            'data-tag="' + esc(f.tag) + '" id="tplf-' + esc(f.tag) + '"' +
            (f.maxChars ? ' maxlength="' + esc(f.maxChars) + '"' : '') +
            ' placeholder="' + esc(f.hint || placeholder) + '">' + esc(shown) + '</textarea>';
        } else if (f.multiline) {
          input = '<textarea class="tpl-input tpl-textarea" rows="3" data-tag="' + esc(f.tag) + '" ' +
            'id="tplf-' + esc(f.tag) + '" placeholder="' + esc(placeholder) + '">' + esc(shown) + '</textarea>';
        } else {
          input = '<input class="tpl-input" type="text" data-tag="' + esc(f.tag) + '" ' +
            'id="tplf-' + esc(f.tag) + '" value="' + esc(shown) + '" placeholder="' + esc(placeholder) + '">';
        }
        return '' +
          '<div class="tpl-field">' +
            '<label class="tpl-label" for="tplf-' + esc(f.tag) + '">' + esc(f.label) + '</label>' +
            (f.hint ? '<span class="tpl-field-hint">' + esc(f.hint) + '</span>' : '') +
            input +
            '<span class="' + sourceClass(f.source) + '" data-chip="' + esc(f.tag) + '">' +
              esc(SOURCE_LABEL[f.source] || 'Not yet completed') + '</span>' +
          '</div>';
      }).join('');
      // A group whose fields all print in one section is set aside while that
      // section is removed (see syncFieldGroups).
      var sec = g.fields.length && g.fields.every(function (f) { return f.section && f.section === g.fields[0].section; })
        ? g.fields[0].section : '';
      return '' +
        '<details class="tpl-group"' + (gi === 0 ? ' open' : '') +
          (sec ? ' data-section="' + esc(sec) + '"' : '') + '>' +
          '<summary class="tpl-group-summary">' + esc(g.group) +
            ' <span class="tpl-quiet">(' + g.fields.length + ')</span></summary>' +
          '<div class="tpl-group-body">' + rows + '</div>' +
        '</details>';
    }).join('');
  }

  function mountFields() {
    var host = el('tpl-fieldhost');
    if (!host) return;
    host.innerHTML = fieldsHtml();
    host.addEventListener('input', onFieldInput);
    syncFieldGroups();
  }

  /**
   * Hide the field groups of sections the document no longer includes — a
   * removed goal's boxes are not something left to fill in. Hidden, not
   * destroyed: anything already typed is kept and returns with the section.
   */
  function syncFieldGroups() {
    var host = el('tpl-fieldhost');
    if (!host) return;
    var out = {};
    (S.sections || []).forEach(function (s) { if (s.included === false) out[s.tag] = true; });
    var groups = host.querySelectorAll('details[data-section]');
    for (var i = 0; i < groups.length; i++) {
      groups[i].hidden = Boolean(out[groups[i].getAttribute('data-section')]);
    }
  }

  // ── Section structure (templates that offer it — the FCA) ─────────────────

  /**
   * The rows live in S.sections, seeded from the server's EFFECTIVE state and
   * replaced by it after every save — the panel always shows what the preview
   * and the exports will actually compose with. Custom sections carry
   * `custom: true` and a server-minted id.
   */
  function seedSections() {
    // Templates that offer it send the whole outline — every subheading too.
    var rows = S.docu && (S.docu.outline || S.docu.sections);
    S.outlineTouched = false;
    S.sections = rows ? rows.map(function (s) {
      return {
        tag: s.tag, id: s.id || null, label: s.label,
        title: s.title || s.label, description: s.description,
        parent: s.parent, custom: Boolean(s.custom),
        included: s.included, headingLevel: s.headingLevel || null,
        defaultLevel: s.defaultLevel || (s.parent ? 2 : 1),
        heading: s.kind === 'heading', defaultTitle: s.defaultTitle || s.title || s.label,
      };
    }) : null;
    syncAppendixRows();
  }

  /**
   * Attached appendices print their own headings, so the outline lists them
   * under the section that holds them. They are managed in the Appendices
   * card — `fixed` rows have no controls here and are never saved.
   */
  function syncAppendixRows() {
    var parent = S.docu && S.docu.outline && S.docu.appendixParent;
    if (!S.sections || !parent) return;
    var rows = S.sections.filter(function (s) { return !s.fixed; });
    var at = indexOfTag(rows, parent);
    var list = S.docu.appendices || [];
    if (at >= 0 && list.length) {
      rows[at].included = true;
      var add = list.map(function (a) {
        var title = 'Appendix ' + a.letter + ' — ' + a.title;
        return { tag: 'appendix-' + a.id, title: title, label: title, parent: parent,
          custom: false, fixed: true, included: true, headingLevel: null, defaultLevel: 2 };
      });
      var end = blockEnd(rows, at);
      rows = rows.slice(0, end).concat(add, rows.slice(end));
    }
    S.sections = rows;
  }

  function indexOfTag(rows, tag) {
    for (var i = 0; i < rows.length; i++) if (rows[i].tag === tag) return i;
    return -1;
  }

  /** A row's block: itself and everything nested under it, at any depth. */
  function blockEnd(rows, start) {
    var inside = {};
    inside[rows[start].tag] = true;
    var end = start + 1;
    while (end < rows.length && inside[rows[end].parent]) { inside[rows[end].tag] = true; end++; }
    return end;
  }

  /** Rows that trade places: same parent, same kind, and not a fixed one. */
  function isSibling(a, b) {
    return a.parent === b.parent && a.custom === b.custom && !a.fixed && !b.fixed;
  }

  /**
   * The size a section's heading actually renders at: the user's choice when
   * one is stored, otherwise the master's own. The select always shows a real
   * size — never a "Default" the reader would have to resolve in their head.
   */
  function effectiveLevel(row) {
    return row.headingLevel || row.defaultLevel || (row.parent ? 2 : 1);
  }

  var LEVEL_OPTIONS = [
    ['1', 'Heading'], ['2', 'Subheading'], ['3', 'Minor heading'],
  ];

  function levelSelectHtml(row) {
    var eff = String(effectiveLevel(row));
    var opts = LEVEL_OPTIONS.map(function (o) {
      var sel = eff === o[0] ? ' selected' : '';
      return '<option value="' + o[0] + '"' + sel + '>' + o[1] + '</option>';
    }).join('');
    return '<select class="tpl-level" title="Heading size in the report" ' +
      'aria-label="Heading size for ' + esc(row.label) + '" ' +
      'onchange="OpalTemplates.setSectionLevel(\'' + esc(row.tag) + '\', this.value)">' + opts + '</select>';
  }

  function sectionsHtml() {
    var all = S.sections || [];
    var shown = shownSections();
    var visible = {};
    shown.forEach(function (s) { visible[s.tag] = s; });
    // What went with a removed section comes back with it, so only the
    // removal itself is offered.
    var removed = all.filter(function (s) { return !s.included && (!s.parent || visible[s.parent]); });

    var rows = shown.map(function (s) {
      var lvl = effectiveLevel(s);
      if (s.fixed) {
        return '<div class="tpl-secrow tpl-secrow-fixed tpl-secrow-l' + lvl + '" data-tag="' + esc(s.tag) + '">' +
          '<span class="tpl-secrow-title" title="Managed under Appendices below">' + esc(s.title) + '</span></div>';
      }
      var canRename = s.custom || !!(S.docu && S.docu.outline);
      return '' +
        '<div class="tpl-secrow tpl-secrow-l' + lvl + '" data-tag="' + esc(s.tag) + '">' +
          '<button type="button" class="tpl-grip" title="Drag to reorder" ' +
            'aria-label="Reorder ' + esc(s.label) + ' — arrow keys move it among its siblings" ' +
            'onkeydown="OpalTemplates.gripKey(event, \'' + esc(s.tag) + '\')"></button>' +
          '<span class="tpl-secrow-title" title="' + esc(s.description || s.title) + '">' +
            (canRename
              ? '<input type="text" class="tpl-secrow-name" maxlength="120" value="' + esc(s.title) + '" ' +
                  'aria-label="Heading text for ' + esc(s.label) + '" ' +
                  'oninput="OpalTemplates.renameHeading(\'' + esc(s.tag) + '\', this.value)" ' +
                  'onblur="OpalTemplates.renameDone(\'' + esc(s.tag) + '\', this)" ' +
                  'onkeydown="if (event.key === \'Enter\') this.blur()">'
              : esc(s.title)) +
            (s.custom ? '<span class="tpl-secrow-yours">yours</span>' : '') +
          '</span>' +
          levelSelectHtml(s) +
          '<button type="button" class="tpl-secrow-remove" ' +
            'title="Remove from this report" aria-label="Remove ' + esc(s.label) + '" ' +
            'onclick="OpalTemplates.removeSection(\'' + esc(s.tag) + '\')">✕</button>' +
        '</div>';
    }).join('');

    if (!shown.length) {
      rows = '<p class="tpl-quiet">Every section is removed — the document is just its cover ' +
        'and contents. Put sections back below.</p>';
    }

    var restore = '';
    if (removed.length) {
      restore = '<div class="tpl-section-addrow">' +
        '<select id="tpl-restore-pick" class="tpl-level" aria-label="Removed sections">' +
          removed.map(function (s) {
            var within = s.parent && visible[s.parent] ? ' (' + visible[s.parent].title + ')' : '';
            return '<option value="' + esc(s.tag) + '">' + esc(s.title + within) + '</option>';
          }).join('') +
        '</select>' +
        '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.restoreSection()">Put back</button>' +
      '</div>';
    }

    var adder = S.addingSection
      ? '<div class="tpl-section-addrow">' +
          '<input type="text" id="tpl-newsec-title" class="tpl-input tpl-newsec-title" maxlength="120" ' +
            'placeholder="Section title, e.g. Sensory Profile">' +
          '<select id="tpl-newsec-level" class="tpl-level" aria-label="Heading size">' +
            '<option value="2">Subheading</option><option value="1">Heading</option>' +
            '<option value="3">Minor heading</option></select>' +
          '<button type="button" class="tpl-btn tpl-btn-primary" onclick="OpalTemplates.addSectionConfirm()">Add</button>' +
          '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.addSectionCancel()">Cancel</button>' +
        '</div>'
      : '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.addSectionStart()">+ Add a section</button>';

    return '' +
      '<div class="tpl-group tpl-contents-card">' +
        '<div class="tpl-contents-head">Report contents' +
          ' <span class="tpl-quiet">(' + shown.length + ')</span></div>' +
        '<p class="tpl-hint">The document follows this outline — its contents page reads the same way. ' +
          'Click a heading to rename it, drag it to move it among its neighbours (what belongs to it travels with it), ' +
          'choose its size, remove anything with ✕ and put it back below. ' +
          'Your own sections are added inside Assessment Results. ' +
          'The preview changes as you do, and both downloads follow it.</p>' +
        '<div id="tpl-outline" class="tpl-outline">' + rows + '</div>' +
        '<div class="tpl-section-actions">' + restore + adder + '</div>' +
      '</div>';
  }

  /**
   * Re-render the panel WITHOUT losing what the user is mid-way through: the
   * add-section form's typed title and the restore picker's selection are
   * plain DOM state, so they are carried across the rebuild by hand.
   */
  function mountSections() {
    var host = el('tpl-sectionhost');
    if (!host) return;
    var titleBox = el('tpl-newsec-title');
    var levelBox = el('tpl-newsec-level');
    var pick = el('tpl-restore-pick');
    var keepTitle = titleBox ? titleBox.value : null;
    var keepLevel = levelBox ? levelBox.value : null;
    var keepPick = pick ? pick.value : null;
    var hadFocus = titleBox && doc.activeElement === titleBox;
    // Mid-rename: the caret goes back to the same row (by position, because a
    // new section's tag changes once the server has named it).
    var names = Array.prototype.slice.call(host.querySelectorAll('.tpl-secrow-name'));
    var at = names.indexOf(doc.activeElement);
    var caret = at >= 0 ? [names[at].selectionStart, names[at].selectionEnd] : null;

    syncAppendixRows();
    host.innerHTML = S.sections ? sectionsHtml() : '';
    syncFieldGroups();

    titleBox = el('tpl-newsec-title');
    levelBox = el('tpl-newsec-level');
    pick = el('tpl-restore-pick');
    if (titleBox && keepTitle !== null) titleBox.value = keepTitle;
    if (levelBox && keepLevel !== null) levelBox.value = keepLevel;
    if (pick && keepPick !== null) {
      for (var i = 0; i < pick.options.length; i++) {
        if (pick.options[i].value === keepPick) { pick.value = keepPick; break; }
      }
    }
    if (titleBox && hadFocus) {
      titleBox.focus();
      titleBox.setSelectionRange(titleBox.value.length, titleBox.value.length);
    }
    var again = caret && host.querySelectorAll('.tpl-secrow-name')[at];
    if (again) { again.focus({ preventScroll: true }); again.setSelectionRange(caret[0], caret[1]); }

    // The drag handler lives on the persistent host, once — the outline
    // inside is rebuilt on every mount, the listener is not.
    if (!host.dataset.dragWired) {
      host.dataset.dragWired = '1';
      host.addEventListener('pointerdown', onGripDown);
    }
  }


  // ── Appendices ────────────────────────────────────────────────────────────
  // Supporting material attached to the document: a PDF from this machine, or
  // a completed assessment already in Opal. Each becomes "Appendix A — …" in
  // the report's Appendices section and travels whole in the PDF download.

  var KIND_LABEL = { pdf: 'Attached PDF', whodas: 'WHODAS 2.0 assessment' };

  function appendicesHtml() {
    var list = (S.docu && S.docu.appendices) || [];
    var cands = S.appendixCands || [];
    var rows = list.map(function (a) {
      var meta = KIND_LABEL[a.kind] || 'Attachment';
      if (a.kind === 'pdf' && a.filename) meta += ' · ' + a.filename;
      if (a.pageCount) meta += ' · ' + a.pageCount + ' page' + (a.pageCount === 1 ? '' : 's');
      return '' +
        '<div class="tpl-approw" data-id="' + esc(a.id) + '">' +
          '<span class="tpl-app-letter" aria-hidden="true">' + esc(a.letter) + '</span>' +
          '<span class="tpl-app-main">' +
            '<span class="tpl-app-title">' + esc(a.title) + '</span>' +
            '<span class="tpl-quiet">' + esc(meta) + '</span>' +
          '</span>' +
          '<a class="tpl-btn tpl-btn-quiet tpl-app-view" target="_blank" rel="noopener" ' +
            'href="' + API + '/documents/' + encodeURIComponent(S.docu.id) + '/appendices/' + encodeURIComponent(a.id) + '.pdf">View</a>' +
          '<button type="button" class="tpl-secrow-remove" title="Remove this appendix" ' +
            'aria-label="Remove appendix ' + esc(a.letter) + '" ' +
            'onclick="OpalTemplates.removeAppendix(\'' + esc(a.id) + '\')">✕</button>' +
        '</div>';
    }).join('');
    if (!list.length) {
      rows = '<p class="tpl-quiet">No appendices yet. Attach a PDF, or a completed assessment for this participant.</p>';
    }

    var pick = '';
    if (S.docu.clientId) {
      pick = cands.length
        ? '<div class="tpl-section-addrow">' +
            '<select id="tpl-appx-pick" class="tpl-level" aria-label="Completed assessments">' +
              cands.map(function (c) {
                return '<option value="' + esc(c.assessmentId) + '">' + esc(c.label) +
                  (c.pageCount ? ' (' + c.pageCount + ' pp)' : '') + '</option>';
              }).join('') +
            '</select>' +
            '<button type="button" class="tpl-btn tpl-btn-quiet" onclick="OpalTemplates.addAssessmentAppendix()">Add assessment</button>' +
          '</div>'
        : '<p class="tpl-quiet">' + (S.appendixCands === null
            ? 'Looking for completed assessments…'
            : 'No completed assessments with a PDF are available for this participant.') + '</p>';
    } else {
      pick = '<p class="tpl-quiet">Choose a participant on the document to attach their completed assessments.</p>';
    }

    return '' +
      '<div class="tpl-group tpl-contents-card">' +
        '<div class="tpl-contents-head">Appendices' +
          ' <span class="tpl-quiet">(' + list.length + ')</span></div>' +
        '<p class="tpl-hint">Each attachment is listed in the report’s Appendices section and on the ' +
          'contents page as “Appendix A — …”. The PDF download carries the attached pages in full; ' +
          'the Word download names each appendix and refers to the PDF.</p>' +
        '<div id="tpl-appendices" class="tpl-outline">' + rows + '</div>' +
        '<div class="tpl-section-actions">' +
          '<label class="tpl-btn tpl-btn-quiet tpl-filebtn">' +
            (S.appendixBusy ? 'Attaching…' : '+ Attach a PDF') +
            '<input type="file" accept="application/pdf,.pdf" ' + (S.appendixBusy ? 'disabled ' : '') +
              'onchange="OpalTemplates.attachPdf(this)" aria-label="Attach a PDF as an appendix">' +
          '</label>' +
          pick +
        '</div>' +
      '</div>';
  }

  function mountAppendices() {
    var host = el('tpl-appendixhost');
    if (!host) return;
    host.innerHTML = (S.docu && S.docu.appendicesSupported) ? appendicesHtml() : '';
  }

  async function loadAppendixCandidates() {
    if (!S.docu || !S.docu.clientId) { S.appendixCands = []; mountAppendices(); return; }
    var id = S.docu.id;
    var r = await api(API + '/documents/' + encodeURIComponent(id) + '/appendices');
    if (!S.docu || S.docu.id !== id) return;
    S.appendixCands = r.ok ? (r.candidates || []) : [];
    if (r.ok && r.appendices) S.docu.appendices = r.appendices;
    mountAppendices();
  }

  function applyAppendixResult(r) {
    if (r.appendices) S.docu.appendices = r.appendices;
    if (r.candidates) S.appendixCands = r.candidates;
    mountAppendices();
    mountSections();
    refreshPreview();
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new global.FileReader();
      reader.onerror = function () { reject(new Error('read failed')); };
      reader.onload = function () {
        var s = String(reader.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      reader.readAsDataURL(file);
    });
  }

  /** Show the pane the user is on; both stay mounted so nothing typed is lost. */
  function syncStep() {
    var details = el('tpl-pane-details');
    var content = el('tpl-pane-content');
    if (!details || !content) return;
    var onContent = S.step === 'content' && !!S.sections;
    details.hidden = onContent;
    content.hidden = !onContent;
    var a = el('tpl-step-details');
    var b = el('tpl-step-content');
    if (a) {
      a.classList.toggle('tpl-step-active', !onContent);
      a.setAttribute('aria-selected', String(!onContent));
    }
    if (b) {
      b.classList.toggle('tpl-step-active', onContent);
      b.setAttribute('aria-selected', String(onContent));
    }
  }

  // ── Reordering by drag ────────────────────────────────────────────────────
  //
  // A section moves among its SIBLINGS — same parent, template rows among
  // template rows and custom rows among customs, exactly the moves the
  // composer will honour — and its child rows travel with it. While a block
  // is dragged the other sibling blocks slide out of its way with a short
  // transform transition, so the new order is visible before it is dropped.

  var drag = null;

  function shownSections() {
    // A removed section takes everything nested in it off the page.
    var gone = {};
    return (S.sections || []).filter(function (s) {
      if (!s.included || gone[s.parent]) { gone[s.tag] = true; return false; }
      return true;
    });
  }

  function onGripDown(e) {
    if (drag || !S.sections) return;
    var grip = e.target && e.target.closest && e.target.closest('.tpl-grip');
    if (!grip) return;
    var rowEl = grip.closest('.tpl-secrow');
    var outline = el('tpl-outline');
    if (!rowEl || !outline || rowEl.parentNode !== outline) return;
    e.preventDefault();

    var list = shownSections();
    var els = Array.prototype.slice.call(outline.children).filter(function (n) {
      return n.classList && n.classList.contains('tpl-secrow');
    });
    if (els.length !== list.length) return;      // outline mid-rebuild; bail

    var tag = rowEl.getAttribute('data-tag');
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].tag === tag) { idx = i; break; }
    if (idx < 0) return;
    var row = list[idx];

    // Sibling blocks: each starts at a row sharing the dragged row's parent
    // and kind, and runs to the end of that row's own children.
    var units = [];
    for (var k = 0; k < list.length; k++) {
      if (!isSibling(list[k], row)) continue;
      units.push({ start: k, end: blockEnd(list, k) });
    }
    if (units.length < 2) return;                // nowhere to move it

    var pos = -1;
    units.forEach(function (u, n) { if (u.start === idx) pos = n; });
    if (pos < 0) return;

    units.forEach(function (u) {
      u.els = els.slice(u.start, u.end);
      var first = u.els[0].getBoundingClientRect();
      var last = u.els[u.els.length - 1].getBoundingClientRect();
      u.top = first.top;
      u.height = last.bottom - first.top;
    });

    drag = { tag: tag, startY: e.clientY, units: units, pos: pos, target: pos, moved: false };
    outline.classList.add('tpl-outline-dragging');
    doc.addEventListener('pointermove', onGripMove);
    doc.addEventListener('pointerup', onGripUp);
    doc.addEventListener('pointercancel', onGripUp);
  }

  function onGripMove(e) {
    if (!drag) return;
    var dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) < 4) return; // a click is not yet a drag
    if (!drag.moved) {
      drag.moved = true;
      drag.units.forEach(function (u, n) {
        u.els.forEach(function (x) {
          x.classList.add(n === drag.pos ? 'tpl-secrow-drag' : 'tpl-secrow-shift');
        });
      });
    }
    var d = drag.units[drag.pos];
    d.els.forEach(function (n) { n.style.transform = 'translateY(' + dy + 'px)'; });

    // Insertion slot among the other blocks, by the dragged block's centre.
    var centre = d.top + d.height / 2 + dy;
    var others = drag.units.filter(function (_, n) { return n !== drag.pos; });
    var t = 0;
    for (var i = 0; i < others.length; i++) {
      if (centre > others[i].top + others[i].height / 2) t = i + 1;
    }
    drag.target = t;

    // Blocks between the old and new slot make room; the rest sit still.
    others.forEach(function (u, o) {
      var shift = 0;
      if (o < drag.pos && t <= o) shift = d.height;        // was above, now below
      if (o >= drag.pos && t > o) shift = -d.height;       // was below, now above
      u.els.forEach(function (n) { n.style.transform = shift ? 'translateY(' + shift + 'px)' : ''; });
    });
  }

  function onGripUp() {
    if (!drag) return;
    var d = drag;
    drag = null;
    doc.removeEventListener('pointermove', onGripMove);
    doc.removeEventListener('pointerup', onGripUp);
    doc.removeEventListener('pointercancel', onGripUp);
    var outline = el('tpl-outline');
    if (outline) outline.classList.remove('tpl-outline-dragging');
    d.units.forEach(function (u) {
      u.els.forEach(function (n) {
        n.style.transform = '';
        n.classList.remove('tpl-secrow-drag', 'tpl-secrow-shift');
      });
    });
    if (!d.moved || d.target === d.pos) return;
    moveBlockToSlot(d.tag, d.target);
  }

  /**
   * Re-place a section block at slot `t` among its sibling blocks (slots are
   * counted over the OTHER blocks, the way the drag computed them), in the
   * full rows array — hidden children stay glued to their parents.
   */
  function moveBlockToSlot(tag, t) {
    var rows = S.sections;
    if (!rows) return;
    var i = -1;
    for (var k = 0; k < rows.length; k++) if (rows[k].tag === tag) { i = k; break; }
    if (i < 0) return;
    var row = rows[i];

    // Sibling block starts, in the full array, matching the drag's units —
    // the same parent-and-kind rule, restricted to included rows.
    var starts = [];
    for (var k2 = 0; k2 < rows.length; k2++) {
      if (!rows[k2].included) continue;
      if (isSibling(rows[k2], row)) starts.push(k2);
    }

    var iEnd = blockEnd(rows, i);
    var block = rows.slice(i, iEnd);
    var rest = rows.slice(0, i).concat(rows.slice(iEnd));

    var otherStarts = starts.filter(function (s2) { return s2 !== i; });
    var at;
    if (t >= otherStarts.length) {
      // After the last sibling block.
      var lastStart = otherStarts[otherStarts.length - 1];
      var lastEnd = blockEnd(rows, lastStart);
      var anchorTag = rows[lastEnd - 1].tag;
      at = rest.length;
      for (var m = 0; m < rest.length; m++) {
        if (rest[m].tag === anchorTag) { at = m + 1; break; }
      }
    } else {
      // Before the block that will follow it.
      var beforeTag = rows[otherStarts[t]].tag;
      at = rest.length;
      for (var m2 = 0; m2 < rest.length; m2++) {
        if (rest[m2].tag === beforeTag) { at = m2; break; }
      }
    }

    S.sections = rest.slice(0, at).concat(block, rest.slice(at));
    commitOutline();
  }

  /**
   * Persist the panel's state; the response is the server's effective view.
   *
   * SERIALISED: one section save in flight at a time. A click that lands
   * while one is pending marks the panel dirty, and the pending save re-runs
   * with the LATEST panel state when it completes — so rapid clicks cannot
   * race each other, and the last click always wins.
   */
  var sectionsSaving = null;        // the running save's promise, or null
  var sectionsDirty = false;
  var sectionsTimer = null;

  /** Panel and preview change now; the save follows. */
  function commitOutline() {
    S.outlineTouched = true;
    mountSections();
    if (S.docu.outline && !showPreview()) refreshPreview();   // something the page does not hold yet
    saveSections();
  }

  /** What the panel holds, in the shape the server stores and composes from. */
  function sectionsBody() {
    var own = S.sections.filter(function (s) { return !s.custom && !s.fixed; });
    var tpl = own.filter(function (s) { return !s.heading; });
    var levels = {};
    tpl.forEach(function (s) { levels[s.tag] = s.headingLevel || null; });
    var body = {
      selected: tpl.filter(function (s) { return s.included; }).map(function (s) { return s.tag; }),
      order: tpl.map(function (s) { return s.tag; }),
      custom: S.sections.filter(function (s) { return s.custom; }).map(function (c) {
        return {
          id: c.id || undefined,
          title: c.title,
          guidance: c.description || undefined,
          level: c.headingLevel || undefined,
        };
      }),
      levels: levels,
    };
    if (S.docu.outline) {
      var outline = { order: [], titles: {}, levels: {}, removed: [] };
      own.forEach(function (s) {
        outline.order.push(s.tag);
        if (s.title !== s.defaultTitle) outline.titles[s.tag] = s.title;
        if (!s.heading) return;
        if (s.headingLevel) outline.levels[s.tag] = s.headingLevel;
        if (!s.included) outline.removed.push(s.tag);
      });
      body.outline = outline;
    }
    return body;
  }

  function saveSections() {
    if (sectionsTimer) { clearTimeout(sectionsTimer); sectionsTimer = null; }
    if (!S.docu || !S.sections) return Promise.resolve();
    if (sectionsSaving) { sectionsDirty = true; return sectionsSaving; }
    sectionsSaving = runSectionSave().then(function () { sectionsSaving = null; });
    return sectionsSaving;
  }

  async function runSectionSave() {
    var id = S.docu.id;
    var r;
    setSaveState('Saving…');
    // A change made while a save is in flight sends the panel again, so the
    // last change always wins and a stale echo is never shown.
    do {
      sectionsDirty = false;
      r = await api(API + '/documents/' + encodeURIComponent(id), {
        method: 'PATCH', body: { sections: sectionsBody() },
      });
      if (!S.docu || S.docu.id !== id) return;    // closed meanwhile
    } while (sectionsDirty);

    if (!r.ok) {
      setSaveState('Not saved');
      toast('Could not update sections', r.error, 'warn');
      seedSections();       // fall back to the last server state
      mountSections();
      refreshPreview();
      return;
    }
    S.docu = r.document;
    setSaveState(S.dirty || sectionsTimer ? 'Saving…' : 'Saved');
    repaintChips();
    if (sectionsTimer) return;                    // still typing a heading
    // The panel is rebuilt only when the server's view differs from it.
    var before = JSON.stringify(S.sections);
    seedSections();
    if (JSON.stringify(S.sections) !== before) mountSections();
    mountAppendices();
    refreshPreview();
  }

  function onFieldInput(e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var tag = t.getAttribute('data-tag');
    if (!tag) return;
    // A date picker yields ISO; the document (and the stored value) speak
    // Australian d/mm/yyyy.
    S.values[tag] = t.type === 'date' ? (t.value ? fromIsoDate(t.value) : '') : t.value;
    S.dirty = true;
    setSaveState('Saving…');
    scheduleSave();
    schedulePreview();
  }

  var previewTimer = null;
  function schedulePreview() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, PREVIEW_DEBOUNCE_MS);
  }

  function setSaveState(text) {
    var n = el('tpl-savestate');
    if (n) n.textContent = text;
  }

  var saveTimer = null;
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DEBOUNCE_MS);
  }

  /**
   * Persist this document's own answers, then repaint everything EXCEPT the
   * form. The inputs are left exactly as the user left them — same nodes, same
   * caret — which is the whole reason the form is not re-rendered here.
   */
  var saveAttempt = 0;
  async function save() {
    if (!S.docu || S.saving) { if (S.dirty) scheduleSave(); return; }
    S.saving = true;
    var sending = {};
    Object.keys(S.values).forEach(function (k) { sending[k] = S.values[k]; });
    S.dirty = false;

    var r = await api(API + '/documents/' + encodeURIComponent(S.docu.id), {
      method: 'PATCH', body: { fieldValues: sending },
    });
    S.saving = false;

    if (!r.ok) {
      // Transient (network, 5xx): keep the values queued and retry quietly.
      // Only a failure that outlasts the retries is put in front of the user.
      var transient = r.status === 0 || r.status >= 500;
      if (transient && saveAttempt < SAVE_RETRY_MS.length) {
        S.dirty = true;
        setSaveState('Saving… (retrying)');
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(save, SAVE_RETRY_MS[saveAttempt++]);
        return;
      }
      saveAttempt = 0;
      S.dirty = true;                              // still unsaved; the next edit retries
      S.saveErr = r.error;
      setSaveState('Not saved');
      toast('Could not save', r.error, 'warn');
      return;
    }
    saveAttempt = 0;
    S.saveErr = '';
    S.docu = r.document;
    setSaveState(S.dirty ? 'Saving…' : 'Saved');
    repaintChips();
    // No preview here: the preview has already been following the typing.
    if (S.dirty) scheduleSave();
  }

  /** Source chips and the progress line — everything but the inputs. */
  function repaintChips() {
    var d = S.docu;
    if (!d) return;
    (d.groups || []).forEach(function (g) {
      g.fields.forEach(function (f) {
        var chip = doc.querySelector('[data-chip="' + f.tag + '"]');
        if (!chip) return;
        chip.className = sourceClass(f.source);
        chip.textContent = SOURCE_LABEL[f.source] || 'Not yet completed';
      });
    });
    var p = el('tpl-progress');
    if (p) p.textContent = progressLine();
  }

  // ── Live preview ──────────────────────────────────────────────────────────

  function previewState(text) {
    var n = el('tpl-preview-state');
    if (n) n.textContent = text;
  }

  /**
   * A4 PAGINATION — docx-preview only starts a new page at an explicit break,
   * so a long section renders as one page that keeps growing and the preview
   * stops matching what a Word page holds. This pass measures each rendered
   * page and moves the blocks that fall past the A4 content area onto
   * continuation pages (cloned shell, same header and footer), then fixes
   * every completed page at exact A4 height so the page gaps are honest.
   *
   * Block-level fidelity: a block is moved whole, where Word may split a long
   * paragraph or table across the page edge — so a boundary can differ by up
   * to one block. A single block taller than a page keeps its own tall page.
   */
  function paginateA4(root) {
    var wrapper = root.querySelector('.tpl-docx-render-wrapper') || root;
    var pages = Array.prototype.slice.call(wrapper.children).filter(function (n) {
      return n.tagName === 'SECTION';
    });
    pages.forEach(function (page) { splitPage(page); });
  }

  function splitPage(sec) {
    var guard = 60;                               // hard stop for a runaway loop
    var current = sec;
    while (guard-- > 0) {
      var cs = getComputedStyle(current);
      // Computed style first: it is always resolved to px, while the inline
      // value docx-preview writes is in pt and would understate the page.
      var target = parseFloat(cs.minHeight) || parseFloat(current.style.minHeight);
      if (!target) return;
      var limit = target - (parseFloat(cs.paddingBottom) || 0);

      // EVERY article on the page is part of its flow. docx-preview emits a
      // second <article> where the document's section properties change — the
      // FCA's Contents page carries the rebuilt TOC in one article and the
      // Participant Details block in the next. Splitting only the first left
      // the second stranded below the pinned A4 edge, invisible under
      // overflow: hidden — the defect that read as "page two is glitched".
      var articles = Array.prototype.slice.call(current.children).filter(function (n) {
        return n.tagName === 'ARTICLE';
      });
      if (!articles.length) return;
      var secTop = current.getBoundingClientRect().top;

      var flow = [];                              // every block, in page order
      articles.forEach(function (art, ai) {
        Array.prototype.slice.call(art.children).forEach(function (kid) {
          flow.push({ el: kid, art: ai });
        });
      });

      var splitAt = -1;
      for (var i = 0; i < flow.length; i++) {
        var r = flow[i].el.getBoundingClientRect();
        if (r.height === 0) continue;
        if (r.bottom - secTop > limit) { splitAt = i; break; }
      }

      // A tail of empty spacer paragraphs past the fold is not a page: pin,
      // and let overflow: hidden absorb it — a continuation holding nothing
      // would render as a blank sheet after the cover.
      if (splitAt !== -1) {
        var tailHasContent = false;
        for (var t2 = splitAt; t2 < flow.length; t2++) {
          var tEl = flow[t2].el;
          if ((tEl.textContent || '').trim() !== '' || tEl.querySelector('img, table')) {
            tailHasContent = true;
            break;
          }
        }
        if (!tailHasContent) splitAt = -1;
      }

      if (splitAt === -1) {                       // fits: pin to exact A4
        current.style.height = target + 'px';
        current.style.overflow = 'hidden';
        return;
      }
      if (splitAt === 0) return;                  // one block taller than a page

      var next = current.cloneNode(false);        // shell: class + inline geometry
      var header = current.querySelector(':scope > header');
      if (header) next.appendChild(header.cloneNode(true));

      // The article holding the split keeps its head; its tail moves into a
      // cloned shell. Whole articles after it move as the elements they are.
      var ai2 = flow[splitAt].art;
      var srcArticle = articles[ai2];
      var within = Array.prototype.indexOf.call(srcArticle.children, flow[splitAt].el);
      if (within > 0) {
        var nextArticle = srcArticle.cloneNode(false);
        next.appendChild(nextArticle);
        var kids = Array.prototype.slice.call(srcArticle.children);
        for (var k = within; k < kids.length; k++) nextArticle.appendChild(kids[k]);
        ai2 += 1;
      }
      for (var a = ai2; a < articles.length; a++) next.appendChild(articles[a]);

      var footer = current.querySelector(':scope > footer');
      if (footer) next.appendChild(footer.cloneNode(true));
      current.parentNode.insertBefore(next, current.nextSibling);

      current.style.height = target + 'px';
      current.style.overflow = 'hidden';
      current = next;
    }
  }

  // ── The preview as pieces ─────────────────────────────────────────────────
  //
  // Each render from the server is kept as PIECES: the front matter, then one
  // piece per outline row (a heading and what belongs to it). The page shown
  // is always those pieces arranged by the panel as it stands NOW, so a
  // rename, move, removal or size change is on the page at once; the server's
  // own composition follows quietly and confirms it. Either way only pages
  // that actually differ are replaced, so nothing blinks or scrolls away.

  var HEADING_CLASS = /(opal–heading)[123]/;
  var TOC_CLASS = /(_toc)[123]\b/;
  var pieces = null;       // { id, front: [block], byTag: {tag: [block]}, styles: [style] }

  function headingWords(n) { return (n.textContent || '').replace(/\s+/g, ' ').trim(); }

  /** Replace a rendered line's words, keeping the element that styles them. */
  function setWords(n, text) {
    var walk = doc.createTreeWalker(n, 4);        // text nodes
    var first = true;
    var t;
    while ((t = walk.nextNode())) {
      if (!t.nodeValue.trim()) continue;
      t.nodeValue = first ? text : '';
      first = false;
    }
  }

  /** Cut a rendered document into pieces, matched to the rows it was made from. */
  function takePieces(staged, rows) {
    var known = !!rows;                           // null: a template without an outline
    rows = rows || [];
    var copy = staged.cloneNode(true);            // the renderer still edits its own nodes
    var wrapper = copy.querySelector('.tpl-docx-render-wrapper');
    if (!wrapper) return;
    var blocks = [];
    Array.prototype.forEach.call(wrapper.children, function (page) {
      if (page.tagName !== 'SECTION') return;
      var pageStart = true;
      Array.prototype.forEach.call(page.children, function (art) {
        if (art.tagName !== 'ARTICLE') return;
        var artStart = true;
        Array.prototype.forEach.call(art.children, function (n) {
          blocks.push({ node: n, page: page, art: art, pageStart: pageStart, artStart: artStart });
          pageStart = false;
          artStart = false;
        });
      });
      if (pageStart) blocks.push({ node: null, page: page, art: null, pageStart: true, artStart: false });
    });

    var next = { id: S.docu.id, front: [], byTag: {}, styles: [], matched: true };
    var at = 0;
    var into = next.front;
    blocks.forEach(function (b) {
      if (b.node && at < rows.length && HEADING_CLASS.test(b.node.className || '')
        && headingWords(b.node) === rows[at].title.replace(/\s+/g, ' ').trim()) {
        into = next.byTag[rows[at].tag] = [];
        at++;
      }
      into.push(b);
    });
    if (!known || at !== rows.length) {                     // not the outline we know: show it as it came
      next.front = blocks;
      next.byTag = {};
      next.matched = false;
    }
    // A piece removed from the document stays to hand, so putting it back is
    // as immediate as taking it out.
    if (pieces && pieces.id === next.id && next.matched) {
      Object.keys(pieces.byTag).forEach(function (tag) {
        if (!next.byTag[tag]) next.byTag[tag] = pieces.byTag[tag];
      });
    }
    next.styles = Array.prototype.slice.call(copy.querySelectorAll('style'));
    pieces = next;
  }

  /** The contents page follows the same rows. */
  function contentsLines(front, rows) {
    var first = -1;
    var last = -1;
    var byLevel = {};
    front.forEach(function (b, i) {
      var m = b.node && TOC_CLASS.exec(b.node.className || '');
      if (!m || !headingWords(b.node)) return;
      if (first < 0) first = i;
      last = i;
      var lvl = m[0].slice(-1);
      if (!byLevel[lvl]) byLevel[lvl] = b;
    });
    if (first < 0) return front;
    var any = front[first];
    var lines = rows.filter(function (s) { return !s.fixed; }).map(function (s, i) {
      var lvl = effectiveLevel(s);
      var from = byLevel[lvl] || any;
      var n = from.node.cloneNode(true);
      n.className = n.className.replace(TOC_CLASS, '$1' + lvl);
      n.setAttribute('data-contents', s.tag);
      setWords(n, s.title);
      return { node: n, page: any.page, art: any.art, pageStart: i === 0 && any.pageStart, artStart: i === 0 && any.artStart };
    });
    return front.slice(0, first).concat(lines, front.slice(last + 1));
  }

  /**
   * Arrange the pieces by the panel and show them. Returns false when a row
   * has no piece yet (put back from before this session, or newly added), so
   * the caller knows to ask the server.
   */
  function showPreview() {
    var host = el('tpl-preview-host');
    if (!host || !S.docu || !pieces || pieces.id !== S.docu.id) return false;
    var rows = pieces.matched ? shownSections() : [];
    var complete = pieces.matched;
    var flow = pieces.matched ? contentsLines(pieces.front, rows) : pieces.front;
    rows.forEach(function (s) {
      var piece = pieces.byTag[s.tag];
      if (!piece) { complete = false; return; }
      flow = flow.concat(piece.map(function (b, i) { return i === 0 ? { row: s, b: b } : b; }));
    });

    var wrapper = doc.createElement('div');
    wrapper.className = 'tpl-docx-render-wrapper';
    var page = null;
    var art = null;
    flow.forEach(function (item) {
      var b = item.b || item;
      if (!page || b.pageStart) {
        page = b.page.cloneNode(false);
        Array.prototype.forEach.call(b.page.children, function (n) {
          if (n.tagName === 'HEADER' || n.tagName === 'FOOTER') page.appendChild(n.cloneNode(true));
        });
        wrapper.appendChild(page);
        art = null;
      }
      if (!b.node) return;
      if (!art || b.artStart) {
        art = b.art.cloneNode(false);
        page.insertBefore(art, page.querySelector(':scope > footer'));
      }
      var n = b.node.cloneNode(true);
      if (item.row) {
        n.setAttribute('data-heading', item.row.tag);
        n.className = n.className.replace(HEADING_CLASS, '$1' + effectiveLevel(item.row));
        if (headingWords(n) !== item.row.title) setWords(n, item.row.title);
      }
      art.appendChild(n);
    });

    // Measured off-screen under the same rules, then patched in: one task, so
    // the reader never sees a half-built page.
    var styleText = pieces.styles.map(function (n) { return n.textContent; }).join('\n');
    var restyle = host._styleText !== styleText;
    var stage = doc.createElement('div');
    stage.className = 'tpl-preview-host';
    stage.style.cssText = STAGE_CSS;
    if (restyle) pieces.styles.forEach(function (n) { stage.appendChild(n.cloneNode(true)); });
    stage.appendChild(wrapper);
    (root() || doc.body).appendChild(stage);
    paginateA4(stage);
    patchPages(host, stage, restyle);
    host._styleText = styleText;
    stage.parentNode.removeChild(stage);
    return complete;
  }

  /** Put the new pages in the host, leaving every page that has not changed. */
  function patchPages(host, stage, restyle) {
    var top = host.scrollTop;
    var now = host.querySelector(':scope > .tpl-docx-render-wrapper');
    var next = stage.querySelector('.tpl-docx-render-wrapper');
    if (!now || restyle) {
      host.innerHTML = '';
      while (stage.firstChild) host.appendChild(stage.firstChild);
      host.scrollTop = top;
      return;
    }
    // Hold the heading being read where it is, however much changed above it.
    var edge = host.getBoundingClientRect().top;
    var anchor = null;
    var offset = 0;
    Array.prototype.forEach.call(now.querySelectorAll('[data-heading]'), function (n) {
      var y = n.getBoundingClientRect().top - edge;
      if (y <= 60) { anchor = n.getAttribute('data-heading'); offset = y; }
    });

    var a = Array.prototype.slice.call(now.children);
    var b = Array.prototype.slice.call(next.children);
    var head = 0;
    while (head < a.length && head < b.length && a[head].isEqualNode(b[head])) head++;
    var tail = 0;
    while (tail < a.length - head && tail < b.length - head
      && a[a.length - 1 - tail].isEqualNode(b[b.length - 1 - tail])) tail++;
    var before = a[a.length - tail] || null;
    for (var i = head; i < a.length - tail; i++) now.removeChild(a[i]);
    for (var j = head; j < b.length - tail; j++) now.insertBefore(b[j], before);

    host.scrollTop = top;
    if (anchor === null) return;
    Array.prototype.some.call(now.querySelectorAll('[data-heading]'), function (n) {
      if (n.getAttribute('data-heading') !== anchor) return false;
      host.scrollTop = top + (n.getBoundingClientRect().top - edge) - offset;
      return true;
    });
  }

  /** Letter by letter: the words change where they stand, nothing is laid out again. */
  function renameOnPage(tag, title) {
    var host = el('tpl-preview-host');
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('[data-heading], [data-contents]'), function (n) {
      if ((n.getAttribute('data-heading') || n.getAttribute('data-contents')) === tag) setWords(n, title);
    });
  }

  var STAGE_CSS = 'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;max-height:none;overflow:visible;';

  /** Wait for images (and fonts) so measurement sees real heights. */
  function settled(root) {
    var imgs = Array.prototype.slice.call(root.querySelectorAll('img')).map(function (img) {
      if (img.complete) return Promise.resolve();
      if (img.decode) return img.decode().catch(function () {});
      return new Promise(function (r) { img.onload = img.onerror = r; });
    });
    if (doc.fonts && doc.fonts.ready) imgs.push(doc.fonts.ready.catch(function () {}));
    return Promise.all(imgs);
  }

  /**
   * The composed document, rendered by the vendored docx-preview. Staged
   * off-screen (attached but invisible, so it lays out and can be measured
   * for A4 pagination) and swapped in one step, under the reader's scroll
   * position, so a refresh never blanks the pane or jumps a long FCA back to
   * page one.
   */
  /**
   * One preview in flight at a time. A request asked for while one is running
   * is not started alongside it (which only queued more server work and
   * discarded the older result); it is remembered, and exactly one follow-up
   * runs when the current one lands — always with the latest values.
   */
  var previewBusy = false;
  var previewAgain = false;
  async function refreshPreview() {
    if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
    if (previewBusy) { previewAgain = true; return; }
    previewBusy = true;
    try {
      await renderPreviewOnce();
    } finally {
      previewBusy = false;
      if (previewAgain) { previewAgain = false; refreshPreview(); }
    }
  }

  async function renderPreviewOnce() {
    if (!S.docu) return;
    if (!global.docx || typeof global.docx.renderAsync !== 'function') {
      previewState('Preview unavailable in this browser.');
      return;
    }
    var rev = ++S.preview.rev;
    previewState('Updating…');
    var staged = null;

    var ctrl = global.AbortController ? new global.AbortController() : null;
    var timer = setTimeout(function () {
      if (rev !== S.preview.rev) return;
      if (ctrl) { try { ctrl.abort(); } catch (_) {} }
    }, PREVIEW_TIMEOUT_MS);

    // The values on screen, saved or not. With nothing typed this session the
    // stored document is previewed as-is (read-only viewers land here).
    var draft = {};
    Object.keys(S.values).forEach(function (k) { draft[k] = S.values[k]; });
    var body = { fieldValues: draft };
    if (S.outlineTouched && S.docu.outline) body.sections = sectionsBody();
    var hasDraft = Object.keys(draft).length > 0 || !!body.sections;
    // The rows this render is composed from, to match its headings against.
    var rowsThen = S.docu.outline
      ? shownSections().map(function (s) { return { tag: s.tag, title: s.title }; }) : null;

    try {
      var res = await fetch(API + '/documents/' + encodeURIComponent(S.docu.id)
        + '/preview.docx?rev=' + rev, {
        method: hasDraft ? 'POST' : 'GET',
        headers: hasDraft ? { 'Content-Type': 'application/json' } : undefined,
        body: hasDraft ? JSON.stringify(body) : undefined,
        credentials: 'same-origin', cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error('compose_failed');
      var buf = await res.arrayBuffer();
      if (rev !== S.preview.rev) return;

      // Attached but invisible: pagination has to MEASURE the rendered
      // blocks, and a detached tree has no layout to measure. Crucially it is
      // staged INSIDE #templates-root with the preview host's own class, so
      // the exact rules that will govern the final render — the letterhead
      // counter-rule, the page border and box-sizing — already apply while
      // measuring. Staged under document.body, the shell's bare `header`
      // rule styled the letterheads differently and every split point and
      // pinned page height was computed against geometry the reader never
      // sees.
      staged = doc.createElement('div');
      staged.className = 'tpl-preview-host';
      staged.style.cssText = STAGE_CSS;
      (root() || doc.body).appendChild(staged);
      try {
        await global.docx.renderAsync(buf, staged, null, {
          className: 'tpl-docx-render',
          inWrapper: true,
          breakPages: true,
          ignoreLastRenderedPageBreak: false,
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderChanges: false,
          experimental: true,
          useBase64URL: true,
        });
        if (rev !== S.preview.rev) return;
        await settled(staged);
        if (rev !== S.preview.rev) return;
        takePieces(staged, rowsThen);
      } finally {
        if (staged.parentNode && rev !== S.preview.rev) staged.parentNode.removeChild(staged);
      }
      clearTimeout(timer);

      staged.parentNode.removeChild(staged);
      if (!el('tpl-preview-host')) return;
      showPreview();
      previewState('Up to date');
    } catch (err) {
      clearTimeout(timer);
      if (staged && staged.parentNode) staged.parentNode.removeChild(staged);
      if (rev !== S.preview.rev) return;
      previewState('Preview could not be updated.');
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  function render() {
    var host = root();
    if (!host || host.hidden) return;
    if (S.view === 'editor' && S.docu) {
      host.innerHTML = renderEditorShell();
      mountSections();
      mountAppendices();
      mountFields();
      syncStep();
      refreshPreview();
      if (S.docu.appendicesSupported && S.appendixCands === null) loadAppendixCandidates();
      return;
    }
    host.innerHTML = renderCatalogue();
    renderClientResults();
  }

  // ── Public surface ────────────────────────────────────────────────────────

  var clientTimer = null;
  var reflowTimer = null;

  var PUBLIC = {
    attachPdf: async function (input) {
      var file = input && input.files && input.files[0];
      if (!file || !S.docu) return;
      if (file.size > 15 * 1024 * 1024) { toast('Too large', 'Attach a PDF under 15 MB.', 'warn'); input.value = ''; return; }
      S.appendixBusy = true;
      mountAppendices();
      var fileData;
      try { fileData = await fileToBase64(file); }
      catch (_) { S.appendixBusy = false; mountAppendices(); toast('Could not read the file', '', 'warn'); return; }
      var r = await api(API + '/documents/' + encodeURIComponent(S.docu.id) + '/appendices', {
        method: 'POST',
        body: { kind: 'pdf', fileName: file.name, title: file.name.replace(/\.pdf$/i, ''), fileData: fileData },
      });
      S.appendixBusy = false;
      if (!r.ok) { mountAppendices(); toast('Could not attach', r.error, 'warn'); return; }
      applyAppendixResult(r);
      setSaveState('Saved');
    },

    addAssessmentAppendix: async function () {
      var pick = el('tpl-appx-pick');
      if (!pick || !pick.value || !S.docu) return;
      var r = await api(API + '/documents/' + encodeURIComponent(S.docu.id) + '/appendices', {
        method: 'POST', body: { kind: 'whodas', assessmentId: pick.value },
      });
      if (!r.ok) { toast('Could not attach', r.error, 'warn'); return; }
      applyAppendixResult(r);
      setSaveState('Saved');
    },

    removeAppendix: async function (id) {
      if (!S.docu) return;
      var r = await api(API + '/documents/' + encodeURIComponent(S.docu.id) + '/appendices/' + encodeURIComponent(id), {
        method: 'DELETE',
      });
      if (!r.ok) { toast('Could not remove', r.error, 'warn'); return; }
      applyAppendixResult(r);
      setSaveState('Saved');
    },

    startNew: function (templateId) {
      var tpl = (S.templates || []).filter(function (x) { return x.id === templateId; })[0];
      S.creating = { templateId: templateId, title: tpl ? tpl.name : '', clientId: '', clientLabel: '' };
      S.clients = null;
      render();
    },

    cancelNew: function (e) {
      if (e && e.target && e.target.className !== 'tpl-modal-backdrop') return;
      S.creating = null;
      render();
    },

    setNewTitle: function (v) { if (S.creating) S.creating.title = v; },

    onClientQuery: function (v) {
      S.clientQuery = v;
      if (clientTimer) clearTimeout(clientTimer);
      if (String(v || '').trim().length < 2) { S.clients = null; renderClientResults(); return; }
      clientTimer = setTimeout(function () { searchClients(S.clientQuery); }, 300);
    },

    pickClient: function (id, label) {
      if (!S.creating) return;
      S.creating.clientId = id;
      S.creating.clientLabel = label;
      render();
    },

    clearClient: function () {
      if (!S.creating) return;
      S.creating.clientId = '';
      S.creating.clientLabel = '';
      S.clients = null;
      render();
    },

    confirmNew: async function () {
      if (!S.creating) return;
      var tpl = (S.templates || []).filter(function (x) { return x.id === S.creating.templateId; })[0];
      var title = S.creating.title;
      // A document about a participant is named for them from the start —
      // "Functional Capacity Assessment (FCA) — Jane Smith" — unless the user
      // already typed their own name for it.
      if (S.creating.clientId && tpl && (!title || title === tpl.name)) {
        var clientName = String(S.creating.clientLabel || '').split(' · ')[0].trim();
        if (clientName && clientName !== 'Unnamed') title = tpl.name + ' — ' + clientName;
      }
      var body = { templateId: S.creating.templateId, title: title };
      if (S.creating.clientId) body.clientId = S.creating.clientId;
      var r = await api(API + '/documents', { method: 'POST', body: body });
      if (!r.ok) { toast('Could not create', r.error, 'warn'); return; }
      S.creating = null;
      S.docu = r.document;
      S.values = {};
      seedSections();
      S.appendixCands = null;
      S.addingSection = false;
      S.step = 'details';
      S.view = 'editor';
      render();
      loadDocuments();
    },

    open: async function (id) {
      var r = await api(API + '/documents/' + encodeURIComponent(id));
      if (!r.ok) { toast('Could not open', r.error, 'warn'); return; }
      S.docu = r.document;
      S.values = {};
      // Seed the model from the answers already stored, so a save never blanks
      // a field the user did not touch this session.
      (r.document.groups || []).forEach(function (g) {
        g.fields.forEach(function (f) { if (f.entered) S.values[f.tag] = f.value || ''; });
      });
      seedSections();
      S.appendixCands = null;
      S.addingSection = false;
      S.step = 'details';
      S.view = 'editor';
      render();
    },

    /** Switch the side panel between its two steps. */
    setStep: function (step) {
      S.step = step === 'content' ? 'content' : 'details';
      syncStep();
    },

    /** Keyboard reordering on a row's grip — the drag, without a pointer. */
    gripKey: function (e, tag) {
      if (!e) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        PUBLIC.moveSection(tag, e.key === 'ArrowUp' ? -1 : 1);
        // The outline re-renders; put focus back on the row's grip.
        var outline = el('tpl-outline');
        var moved = outline && outline.querySelector('[data-tag="' + tag + '"] .tpl-grip');
        if (moved) moved.focus();
      }
    },

    /** Remove a section from this report. A custom section is deleted; a
     *  template section is set aside and can be put back from the list. */
    removeSection: function (tag) {
      var rows = S.sections;
      if (!rows) return;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].tag !== tag) continue;
        if (rows[i].custom) rows.splice(i, 1);
        else rows[i].included = false;
        break;
      }
      commitOutline();
    },

    /** Put a removed template section back where it was. */
    restoreSection: function () {
      var pick = el('tpl-restore-pick');
      if (!pick || !pick.value || !S.sections) return;
      for (var i = 0; i < S.sections.length; i++) {
        if (S.sections[i].tag === pick.value) { S.sections[i].included = true; break; }
      }
      commitOutline();
    },

    setSectionLevel: function (tag, value) {
      var rows = S.sections;
      if (!rows) return;
      var level = parseInt(value, 10);
      if (level !== 1 && level !== 2 && level !== 3) return;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].tag === tag) { rows[i].headingLevel = level; break; }
      }
      // The row's indent and weight follow its level — repaint the outline
      // so the hierarchy is visible immediately, not after the save echoes.
      commitOutline();
    },

    addSectionStart: function () { S.addingSection = true; mountSections(); var t = el('tpl-newsec-title'); if (t) t.focus(); },
    addSectionCancel: function () { S.addingSection = false; mountSections(); },

    /** Add a clinician-created section; the server mints its identity. */
    addSectionConfirm: function () {
      var title = (el('tpl-newsec-title') || {}).value || '';
      var levelRaw = (el('tpl-newsec-level') || {}).value || '2';
      title = title.trim();
      if (!title) { toast('Section needs a title', 'Give the new section a name first.'); return; }
      // The section that hosts custom content is named by the SERVER — the
      // frontend never carries a binding identifier of its own.
      var anchorParent = (S.docu && S.docu.customParent) || null;
      var row = {
        tag: 'tpl-pending-' + Date.now(), id: null, label: title, title: title,
        description: '', parent: anchorParent, custom: true,
        included: true, headingLevel: parseInt(levelRaw, 10) || 2, defaultLevel: 2, defaultTitle: title,
      };
      // In place: after the last row of the anchor-parent family, which is
      // where the document will actually render it.
      var rows = S.sections;
      var host = anchorParent ? indexOfTag(rows, anchorParent) : -1;
      var at = host >= 0 ? blockEnd(rows, host) : rows.length;
      rows.splice(at, 0, row);
      S.addingSection = false;
      commitOutline();
    },

    /**
     * Move a section among its own siblings, carrying its child rows with it.
     * Crossing a parent boundary would be silently overruled by the composer
     * (sections reorder within their parent), so the panel only offers moves
     * that will actually happen.
     */
    moveSection: function (tag, dir) {
      var rows = S.sections;
      var i = rows ? indexOfTag(rows, tag) : -1;
      if (i < 0) return;
      // A removed sibling is skipped — swapping with an invisible row would
      // look like the key did nothing.
      var sibs = shownSections().filter(function (s) { return isSibling(s, rows[i]); });
      var target = sibs.indexOf(rows[i]) + dir;
      if (target < 0 || target >= sibs.length) return;
      moveBlockToSlot(tag, target);
    },

    /** A heading's words, letter by letter; the page re-flows once typing rests. */
    renameHeading: function (tag, value) {
      var i = S.sections ? indexOfTag(S.sections, tag) : -1;
      if (i < 0) return;
      var row = S.sections[i];
      row.title = value.replace(/\s+/g, ' ').trim() || row.defaultTitle;
      if (row.custom) row.label = row.title;
      S.outlineTouched = true;
      renameOnPage(tag, row.title);
      setSaveState('Saving…');
      if (reflowTimer) clearTimeout(reflowTimer);
      reflowTimer = setTimeout(showPreview, PREVIEW_DEBOUNCE_MS);
      if (sectionsTimer) clearTimeout(sectionsTimer);
      sectionsTimer = setTimeout(saveSections, SAVE_DEBOUNCE_MS);
    },

    /** Leaving the box shows what the document prints — blank means the original. */
    renameDone: function (tag, box) {
      var i = S.sections ? indexOfTag(S.sections, tag) : -1;
      if (i >= 0 && box.value !== S.sections[i].title) box.value = S.sections[i].title;
    },

    remove: async function (id) {
      if (!await portalConfirm('Delete this document? The template itself is not affected.', { danger: true })) return;
      var r = await api(API + '/documents/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!r.ok) { toast('Could not delete', r.error, 'warn'); return; }
      loadDocuments();
    },

    back: function () {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (S.dirty) save();
      if (sectionsTimer) saveSections();
      S.view = 'catalogue';
      S.docu = null;
      S.values = {};
      S.sections = null;
      S.addingSection = false;
      S.step = 'details';
      render();
      loadDocuments();
    },

    /**
     * Download. Any pending edit is flushed FIRST, so the file can never be a
     * version behind what is on screen.
     */
    download: async function (format) {
      if (!S.docu) return;
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (S.dirty || S.saving) await save();
      if (sectionsTimer || sectionsSaving) await saveSections();

      var btn = el(format === 'pdf' ? 'tpl-dl-pdf' : 'tpl-dl-docx');
      if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
      try {
        var res = await fetch(API + '/documents/' + encodeURIComponent(S.docu.id)
          + '/export.' + format, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) {
          var msg = 'The download could not be prepared.';
          try { var j = await res.json(); if (j && j.message) msg = j.message; } catch (_) {}
          toast('Download failed', msg, 'warn');
          return;
        }
        var blob = await res.blob();
        // The server names the file — template, title and participant — so the
        // saved document identifies itself; fall back to the title if the
        // header is unreadable.
        var name = '';
        var cd = res.headers.get('Content-Disposition') || '';
        var m = cd.match(/filename="([^"]+)"/);
        if (m) { try { name = decodeURIComponent(m[1]); } catch (_) { name = m[1]; } }
        if (!name) {
          name = (S.docu.title.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'Document') + '.' + format;
        }
        var a = doc.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        doc.body.appendChild(a);
        a.click();
        doc.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = format === 'pdf' ? 'Download PDF' : 'Download Word';
        }
      }
    },

    // Exported for the frontend guard tests.
    _state: S,
    _sourceLabel: SOURCE_LABEL,
  };

  global.OpalTemplates = PUBLIC;

  // ── Boot ──────────────────────────────────────────────────────────────────

  function boot() {
    if (!root()) return;
    syncVisibility();
    var hub = el('rh2-root');
    if (hub && global.MutationObserver) {
      new global.MutationObserver(function () { syncVisibility(); })
        .observe(hub, { childList: true, subtree: false, attributes: true, attributeFilter: ['data-view'] });
    }
  }

  doc.addEventListener('DOMContentLoaded', boot);
  if (doc.readyState !== 'loading') boot();

  // The Resources tab mounts the hub lazily — re-check shortly after it opens.
  doc.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('.tab[data-tab="resources"]');
    if (t) setTimeout(syncVisibility, 80);
  });
}(window));
