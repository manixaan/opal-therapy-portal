/**
 * Opal Assist — the editable document. No framework.
 *
 * A rephrase or a case note comes back from the server as a small document
 * ({ kind, title, blocks }, tokens in the text; assist-format.js has the block
 * shapes). This file lays it out like a page, lets the practitioner type into it
 * (bold, italic, lists, tables, headings, undo), and lets them HIGHLIGHT any passage and
 * have just that passage rewritten.
 *
 * Names: the AI only ever saw tokens. Here a token is shown as the person's
 * name — first name by default — as plain text, no highlight. Under the hood
 * each name is an atomic span carrying its token, so whatever the person
 * edits, the document turns back into tokens before it leaves the browser.
 * A token this browser has no name for is shown as a role ("the support
 * worker"), never as a bracket.
 *
 * Pure helpers are exported for node tests; the DOM part needs a document.
 */
(function (global) {
  'use strict';

  var FORMAT = global.OpalAssistFormat || (typeof require === 'function' ? require('./assist-format.js') : null);
  /** The document with every piece of its text passed through `fn`. */
  function mapDoc(doc, fn) {
    var out = { kind: doc.kind, title: doc.title || null, blocks: (doc.blocks || []).map(function (b) { return FORMAT.mapBlock(b, fn); }) };
    if (doc.report) out.report = doc.report;
    return out;
  }
  var TOKEN_RE = /\[([A-Z][A-Z0-9_]*)\]/g;
  var PEOPLE = { CLIENT: 'the client', CONTACT: 'the contact', THERAPIST: 'the therapist', STAFF: 'a colleague', PERSON: 'another person' };
  var DETAILS = {
    EMAIL: 'the email address', PHONE: 'the phone number', ADDRESS: 'the address', NDIS_NUMBER: 'the NDIS number',
    MEDICARE_NUMBER: 'the Medicare number', DOB: 'the date of birth', AGE: 'their age', SCHOOL: 'the school',
    HOSPITAL: 'the hospital', ORG: 'the organisation', SUBURB: 'the suburb', LINK: 'the link',
  };

  function tokenBase(token) { return String(token || '').replace(/_\d+$/, ''); }

  /** What a token reads as: the name (first name for people by default), else a role. */
  function displayName(token, names, style) {
    var name = names && names[token];
    var base = tokenBase(token);
    if (!name) return PEOPLE[base] || DETAILS[base] || 'the detail';
    if (PEOPLE[base] && style !== 'full') return String(name).trim().split(/\s+/)[0];
    return String(name);
  }

  /** Text with tokens shown as display names (copy, insert, plain previews). */
  function restoreText(text, names, style) {
    return String(text || '').replace(TOKEN_RE, function (whole, t) { return displayName(t, names, style); });
  }

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  /** Editor HTML for a run of text: names become atomic spans carrying their token. */
  // ── Note references (the Report builder) ──────────────────────────────────
  // A report cites the case note behind each statement: "(N3)", "(N2, N5)".
  // In the editor each one is a small chip (click it to read the note); in
  // anything that leaves for a reader — Word, PowerPoint, the template, Copy —
  // they are taken out.
  var CITE_RE = /\((N\d{1,3}(?:\s*,\s*N\d{1,3})*)\)/g;
  function citeCodes(inner) { return String(inner || '').split(/\s*,\s*/).filter(Boolean); }
  /** Text without its note references, spacing tidied. */
  function stripCites(text) {
    return String(text || '').replace(/[ \t]*\(N\d{1,3}(?:\s*,\s*N\d{1,3})*\)/g, '').replace(/[ \t]+([.,;:!?])/g, '$1').replace(/^[ \t]+/gm, '');
  }
  /** A copy of a document with every note reference taken out. */
  function withoutCites(doc) {
    return doc ? mapDoc(doc, stripCites) : doc;
  }
  function citeLabel(code, sources) {
    var src = sources && sources[code];
    return src ? code + ' — ' + (src.date || '') + (src.title ? ', ' + src.title : '') : code + ' — a case note from the report material';
  }
  function plainHtml(text, sources) {
    var out = ''; var last = 0; var m; var s = String(text || '');
    CITE_RE.lastIndex = 0;
    while ((m = CITE_RE.exec(s)) !== null) {
      out += esc(s.slice(last, m.index)).replace(/\n/g, '<br>');
      var codes = citeCodes(m[1]);
      out += '<span class="oa-cite" contenteditable="false" data-cite="' + esc(codes.join(', ')) + '" title="' + esc(codes.map(function (c) { return citeLabel(c, sources); }).join('\n')) + '">' + esc(codes.join(', ')) + '</span>';
      last = m.index + m[0].length;
    }
    return out + esc(s.slice(last)).replace(/\n/g, '<br>');
  }

  function inlineHtml(text, names, style, sources) {
    var out = ''; var last = 0; var m;
    var s = String(text || '');
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(s)) !== null) {
      out += plainHtml(s.slice(last, m.index), sources);
      out += '<span class="oa-tok" contenteditable="false" data-token="' + esc(m[1]) + '">' + esc(displayName(m[1], names, style)) + '</span>';
      last = m.index + m[0].length;
    }
    return out + plainHtml(s.slice(last), sources);
  }

  /** The whole document as editor HTML. */
  function docToHtml(doc, names, style, sources) {
    return FORMAT.toHtml(doc && doc.blocks, { run: function (t) { return inlineHtml(t, names, style, sources); } });
  }

  /** Plain text for the clipboard — what a person pastes into Splose or an email. */
  function docToPlain(doc, names, style) {
    var lines = [];
    FORMAT.plainBlocks(doc && doc.blocks).forEach(function (b, i, all) {
      var prev = all[i - 1];
      if (b.t === 'h' ? prev : b.t !== 'li' && prev && prev.t !== 'h') lines.push('');
      lines.push(restoreText(b.text, names, style) + (b.t === 'h' ? ':' : ''));
    });
    return lines.join('\n');
  }

  /** Rich HTML for the clipboard: real names, no spans. */
  function docToClipboardHtml(doc, names, style) {
    return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:11pt;">'
      + FORMAT.toHtml(doc && doc.blocks, { styled: true, run: function (t) { return FORMAT.esc(restoreText(t, names, style)).replace(/\n/g, '<br>'); } }) + '</div>';
  }

  /** Same tokens, same order, same text? (Decides whether an edit needs saving.) */
  function sameDoc(a, b) { return JSON.stringify(a && a.blocks) === JSON.stringify(b && b.blocks); }

  var api = { displayName: displayName, restoreText: restoreText, docToHtml: docToHtml, docToPlain: docToPlain, docToClipboardHtml: docToClipboardHtml, sameDoc: sameDoc, tokenBase: tokenBase,
    stripCites: stripCites, withoutCites: withoutCites, mapDoc: mapDoc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!global.document) return;

  // ── DOM → document ────────────────────────────────────────────────────────
  /** Text of a node with name spans turned back into their tokens. */
  function nodeText(node) {
    if (node.nodeType === 3) return node.nodeValue.replace(/ /g, ' ');
    if (node.nodeType !== 1) return '';
    if (node.dataset && node.dataset.token) return '[' + node.dataset.token + ']';
    if (node.dataset && node.dataset.cite) return '(' + node.dataset.cite + ')';
    if (node.tagName === 'BR') return '\n';
    var s = '';
    for (var i = 0; i < node.childNodes.length; i++) s += nodeText(node.childNodes[i]);
    return s;
  }

  /** The same, keeping bold and italic as **marks**. */
  function richText(root) {
    var runs = [];
    (function walk(node, b, i) {
      var tag = node.nodeType === 1 ? node.tagName : '';
      if (!tag || tag === 'BR' || node.dataset.token || node.dataset.cite) {
        var t = nodeText(node); var last = runs[runs.length - 1];
        if (!t) return;
        if (last && last.b === b && last.i === i) last.t += t; else runs.push({ t: t, b: b, i: i });
        return;
      }
      b = b || tag === 'B' || tag === 'STRONG'; i = i || tag === 'I' || tag === 'EM';
      for (var k = 0; k < node.childNodes.length; k++) walk(node.childNodes[k], b, i);
    })(root, false, false);
    return runs.map(function (r) {
      var mark = (r.b ? '**' : '') + (r.i ? '*' : '');
      // A mark hugs its words and never runs over a line.
      return !mark ? r.t : r.t.split('\n').map(function (l) { return l.replace(/^(\s*)(.*?\S)(\s*)$/, function (w, a, m, z) { return a + mark + m + mark + z; }); }).join('\n');
    }).join('');
  }

  function serialize(root) {
    var blocks = [];
    function pushText(t, text, level) {
      text = text.replace(/[ \t]+\n/g, '\n').replace(/\n+$/, '').trim();
      if (text) blocks.push(level ? { t: t, text: text, level: level } : { t: t, text: text });
    }
    function walkLi(li, level, num) {
      var clone = li.cloneNode(true); var inner = [];
      for (var c = clone.firstChild; c;) { var next = c.nextSibling; if (/^[UO]L$/.test(c.nodeName)) clone.removeChild(c); c = next; }
      for (var k = 0; k < li.children.length; k++) if (/^[UO]L$/.test(li.children[k].tagName)) inner.push(li.children[k]);
      var first = clone.firstElementChild; var lead = '';
      // Bold words are the point's label only when a colon follows them.
      if (first && (first.tagName === 'STRONG' || first.tagName === 'B') && clone.firstChild === first) {
        var label = nodeText(first).trim(); var after = first.nextSibling ? nodeText(first.nextSibling) : '';
        if (label.length <= 60 && (/[:：]$/.test(label) || /^\s*[:：]/.test(after))) {
          lead = label.replace(/[:：]$/, '').trim();
          if (lead) clone.removeChild(first);
        }
      }
      var text = richText(clone);
      text = (lead ? text.replace(/^\s*[:：]?\s*/, '') : text).trim();
      if (lead || text) {
        var o = lead ? { t: 'li', lead: lead, text: text } : { t: 'li', text: text };
        var prev = blocks[blocks.length - 1];
        level = Math.min(level, FORMAT.MAX_LEVEL, prev && prev.t === 'li' ? (prev.level || 0) + 1 : 0);
        if (level) o.level = level;
        if (num) o.num = true;
        blocks.push(o);
      }
      inner.forEach(function (l) { walkList(l, level + 1); });
    }
    function walkList(list, level) {
      for (var j = 0; j < list.children.length; j++) {
        var c = list.children[j];
        if (c.tagName === 'LI') walkLi(c, level, list.tagName === 'OL');
        else if (/^[UO]L$/.test(c.tagName)) walkList(c, level + 1); // what a browser's own Indent makes
      }
    }
    function walkTable(table) {
      var rows = Array.prototype.map.call(table.rows, function (r) { return Array.prototype.map.call(r.cells, function (c) { return (c.tagName === 'TH' ? nodeText(c) : richText(c)).trim(); }); });
      if (rows.some(function (r) { return r.some(Boolean); })) blocks.push(FORMAT.tidyTable({ t: 'table', rows: rows }));
    }
    for (var i = 0; i < root.childNodes.length; i++) {
      var n = root.childNodes[i];
      if (n.nodeType === 3) { pushText('p', n.nodeValue); continue; }
      if (n.nodeType !== 1) continue;
      var tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) pushText('h', nodeText(n), tag > 'H3' ? 2 : 0);
      else if (tag === 'UL' || tag === 'OL') walkList(n, 0);
      else if (tag === 'LI') walkLi(n, 0, false);
      else if (tag === 'TABLE') walkTable(n);
      // A browser can leave a list or table inside the paragraph it was made from.
      else if (n.querySelector && n.querySelector('ul,ol,table')) blocks = blocks.concat(serialize(n));
      else pushText('p', richText(n)); // P, DIV and anything pasted
    }
    return blocks;
  }

  /** The highlighted part of the editor as tokenised text. */
  function selectionText(range) {
    var div = document.createElement('div');
    div.appendChild(range.cloneContents());
    return nodeText(div).trim();
  }

  // ── The editor ────────────────────────────────────────────────────────────
  var QUICK = [
    ['Rewrite', 'Rewrite this more clearly and professionally'],
    ['Shorter', 'Make this shorter without losing any facts'],
    ['More formal', 'Make this more formal and objective'],
    ['Expand', 'Expand this a little, using only facts already in the document'],
  ];

  /**
   * Mount an editor.
   * opts: { doc, getNames(), getStyle(), onChange(doc), onRevise(passage, instruction, context) → Promise<string>, extraButtons: [[label, fn]] }
   * Returns { el, setDoc(doc), rerender(), doc() }.
   */
  function mount(opts) {
    var current = { kind: opts.doc.kind, title: opts.doc.title || null, blocks: opts.doc.blocks.slice() };
    if (opts.doc.report) current.report = opts.doc.report;
    var sources = function () { return (opts.getSources && opts.getSources()) || null; };
    var el = document.createElement('div');
    el.className = 'oa-doc' + (current.kind === 'casenote' ? ' casenote' : '') + (current.report ? ' report' : '');
    el.innerHTML = '<div class="oa-doc-bar" role="toolbar" aria-label="Edit document">'
      + '<span class="oa-doc-kind">' + (current.kind === 'casenote' ? 'Case note' : current.report ? 'Report' : 'Document') + '</span>'
      + '<button type="button" data-cmd="undo" title="Undo" aria-label="Undo">↶</button>'
      + '<button type="button" data-cmd="redo" title="Redo" aria-label="Redo">↷</button>'
      + '<span class="oa-doc-sep"></span>'
      + '<button type="button" data-cmd="bold" title="Bold" aria-label="Bold"><b>B</b></button>'
      + '<button type="button" data-cmd="italic" title="Italic" aria-label="Italic"><i>I</i></button>'
      + '<button type="button" data-cmd="insertUnorderedList" title="Dot points" aria-label="Dot points">•≡</button>'
      + '<button type="button" data-cmd="insertOrderedList" title="Numbered steps" aria-label="Numbered steps">1≡</button>'
      + '<button type="button" data-cmd="outdent" title="Move the point out (Shift+Tab)" aria-label="Move the point out">⇤</button>'
      + '<button type="button" data-cmd="indent" title="Move the point in (Tab)" aria-label="Move the point in">⇥</button>'
      + '<button type="button" data-cmd="heading" title="Heading or normal text" aria-label="Heading or normal text">H</button>'
      + (current.kind === 'casenote' ? '' : '<button type="button" data-cmd="table" title="Add a table" aria-label="Add a table">⊞</button>')
      + '<span class="oa-doc-gap"></span>'
      + '<span class="oa-doc-status" aria-live="polite"></span>'
      + '<button type="button" class="oa-doc-copy" data-act="copy">Copy</button>'
      + '</div>'
      + '<div class="oa-doc-page" contenteditable="true" spellcheck="true" aria-label="Document — type to edit, highlight to rewrite"></div>'
      + '<div class="oa-doc-menu" hidden role="dialog" aria-label="Rewrite the highlighted text">'
      + QUICK.map(function (q, i) { return '<button type="button" data-quick="' + i + '">' + esc(q[0]) + '</button>'; }).join('')
      + '<form class="oa-doc-ask"><input type="text" placeholder="Or say what to change…" aria-label="What to change"><button type="submit">Go</button></form>'
      + '</div>'
      + (current.report ? '<div class="oa-doc-cites">Each (N3) marks the case note a statement came from — click one to read the note. They are taken out of Copy, the Word file and the template.</div>' : '')
      + '<div class="oa-cite-pop" hidden role="dialog" aria-label="The case note behind this statement"></div>';
    var page = el.querySelector('.oa-doc-page');
    var pop = el.querySelector('.oa-cite-pop');
    var menu = el.querySelector('.oa-doc-menu');
    var status = el.querySelector('.oa-doc-status');
    var bar = el.querySelector('.oa-doc-bar');
    (opts.extraButtons || []).forEach(function (b) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'oa-doc-copy'; btn.textContent = b[0];
      btn.addEventListener('click', function () { b[1](current, btn); });
      bar.appendChild(btn);
    });
    var savedRange = null;

    function render() { page.innerHTML = docToHtml(current, opts.getNames(), opts.getStyle(), sources()); }

    // A note reference: show the note it points to, right there.
    function showCite(chip) {
      var codes = citeCodes(chip.dataset.cite); var src = sources() || {};
      pop.innerHTML = codes.map(function (c) {
        var n = src[c];
        return '<div class="oa-cite-note"><b>' + esc(citeLabel(c, src)) + '</b>'
          + (n && n.text ? '<div>' + esc(restoreText(n.text, opts.getNames(), opts.getStyle())) + '</div>' : '<div class="oa-cite-missing">The notes are kept only while this page is open. Open the Report builder again to see them.</div>') + '</div>';
      }).join('') + '<button type="button" class="oa-cite-close">Close</button>';
      pop.hidden = false;
      var box = chip.getBoundingClientRect(); var host = el.getBoundingClientRect();
      pop.style.top = (box.bottom - host.top + 6) + 'px';
      pop.style.left = Math.max(8, Math.min(box.left - host.left, host.width - pop.offsetWidth - 8)) + 'px';
    }
    page.addEventListener('click', function (e) { var c = e.target.closest('.oa-cite'); if (c) { e.preventDefault(); showCite(c); } });
    pop.addEventListener('click', function (e) { if (e.target.closest('.oa-cite-close')) pop.hidden = true; });
    document.addEventListener('mousedown', function (e) { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.oa-cite')) pop.hidden = true; });
    function setStatus(t) { status.textContent = t || ''; }
    function changed() {
      var blocks = serialize(page);
      if (!blocks.length) return;
      var next = { kind: current.kind, title: current.title, blocks: blocks };
      if (current.report) next.report = current.report;
      if (sameDoc(next, current)) return;
      current = next;
      opts.onChange(current, setStatus);
    }
    var timer = null;
    page.addEventListener('input', function () { setStatus('Editing…'); clearTimeout(timer); timer = setTimeout(changed, 1200); });
    page.addEventListener('blur', function () { clearTimeout(timer); changed(); });

    bar.addEventListener('mousedown', function (e) { if (e.target.closest('button[data-cmd]')) e.preventDefault(); }); // keep the caret in the page
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cmd) {
        page.focus();
        if (b.dataset.cmd === 'heading') {
          var block = document.queryCommandValue('formatBlock').toLowerCase();
          document.execCommand('formatBlock', false, /h\d/.test(block) ? 'p' : 'h3');
        } else if (b.dataset.cmd === 'table') addTable();
        else if (/dent$/.test(b.dataset.cmd)) { if (here('li')) document.execCommand(b.dataset.cmd, false, null); }
        else document.execCommand(b.dataset.cmd, false, null);
        page.dispatchEvent(new Event('input'));
      } else if (b.dataset.act === 'copy') {
        var names = opts.getNames(); var style = opts.getStyle();
        var out = current.report ? withoutCites(current) : current;
        var plain = docToPlain(out, names, style); var rich = docToClipboardHtml(out, names, style);
        FORMAT.copy(rich, plain).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1400); });
      }
    });

    /** The nearest `sel` around the caret, inside the page. */
    function here(sel) {
      var s = global.getSelection(); var n = s.rangeCount ? s.getRangeAt(0).startContainer : null;
      var hit = n && (n.nodeType === 1 ? n : n.parentElement); hit = hit && hit.closest(sel);
      return hit && page.contains(hit) ? hit : null;
    }
    /** Into a cell, its words selected so typing replaces them. */
    function caretIn(node) { var r = document.createRange(); r.selectNodeContents(node); if (!node.textContent) r.collapse(true); var s = global.getSelection(); s.removeAllRanges(); s.addRange(r); }
    /** A three-by-three table after the block the caret is in. */
    function addTable() {
      var at = here('.oa-doc-page > *');
      var box = document.createElement('div');
      box.innerHTML = FORMAT.toHtml([{ t: 'table', rows: [['Heading', 'Heading', 'Heading'], ['', '', ''], ['', '', '']] }, { t: 'p', text: '' }]);
      var table = box.firstChild; var after = box.lastChild; after.innerHTML = '<br>';
      page.insertBefore(table, at ? at.nextSibling : null); page.insertBefore(after, table.nextSibling);
      caretIn(table.rows[0].cells[0]);
    }
    // Tab moves a point in or out, and steps through a table, adding a row at its end.
    page.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var cell = here('td,th');
      if (cell) {
        var table = cell.closest('table'); var all = Array.prototype.slice.call(table.querySelectorAll('td,th')); var to = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)];
        if (!to && e.shiftKey) return; // out of the table, as Tab does anywhere else
        if (!to) {
          var row = table.tBodies[0].insertRow();
          for (var i = 0; i < table.rows[0].cells.length; i++) row.insertCell();
          to = row.cells[0];
        }
        e.preventDefault(); caretIn(to);
        return;
      }
      if (!here('li')) return;
      e.preventDefault();
      document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
      page.dispatchEvent(new Event('input'));
    });

    // Pasted text arrives as plain text, so foreign styling never gets in.
    page.addEventListener('paste', function (e) {
      var t = (e.clipboardData || global.clipboardData).getData('text/plain');
      if (t === undefined) return;
      e.preventDefault();
      document.execCommand('insertText', false, t);
    });

    // ── Highlight to rewrite ──
    function hideMenu() { menu.hidden = true; savedRange = null; }
    function showMenu() {
      var sel = global.getSelection();
      if (!sel.rangeCount || sel.isCollapsed) return hideMenu();
      var r = sel.getRangeAt(0);
      if (!page.contains(r.commonAncestorContainer)) return hideMenu();
      if (selectionText(r).length < 3) return hideMenu();
      savedRange = r.cloneRange();
      var box = r.getBoundingClientRect(); var host = el.getBoundingClientRect();
      menu.hidden = false;
      var left = Math.max(8, Math.min(box.left - host.left, host.width - menu.offsetWidth - 8));
      menu.style.left = left + 'px';
      menu.style.top = (box.bottom - host.top + 8) + 'px';
    }
    page.addEventListener('mouseup', function () { setTimeout(showMenu, 0); });
    page.addEventListener('keyup', function (e) { if (e.shiftKey || e.key === 'Escape') setTimeout(e.key === 'Escape' ? hideMenu : showMenu, 0); });
    document.addEventListener('mousedown', function (e) { if (!menu.hidden && !menu.contains(e.target) && !page.contains(e.target)) hideMenu(); });

    function revise(instruction) {
      if (!savedRange) return;
      var range = savedRange; var passage = selectionText(range);
      changed(); // the context the AI sees is what is on the page now
      var context = docToPlainTokens(current);
      hideMenu();
      el.classList.add('revising'); setStatus('Rewriting…');
      opts.onRevise(passage, instruction, context).then(function (text) {
        el.classList.remove('revising');
        if (!text) { setStatus('Could not rewrite that — try again'); return; }
        var sel = global.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        // One paragraph/dot point stays inline; the reply's own line breaks become <br>.
        document.execCommand('insertHTML', false, inlineHtml(text, opts.getNames(), opts.getStyle(), sources()));
        setStatus('');
        changed();
      }, function (err) {
        el.classList.remove('revising');
        setStatus((err && err.message) || 'Could not rewrite that — try again');
      });
    }
    menu.addEventListener('mousedown', function (e) { if (e.target.tagName === 'BUTTON') e.preventDefault(); });
    menu.addEventListener('click', function (e) { var b = e.target.closest('button[data-quick]'); if (b) revise(QUICK[+b.dataset.quick][1]); });
    menu.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault(); var v = e.target.querySelector('input').value.trim(); if (v) { revise(v); e.target.querySelector('input').value = ''; }
    });

    render();
    return {
      el: el,
      doc: function () { return current; },
      setDoc: function (d) { current = { kind: d.kind, title: d.title || null, blocks: d.blocks.slice() }; if (d.report) current.report = d.report; render(); },
      rerender: render,
      status: setStatus,
    };
  }

  /** The document as tokenised plain text (context for a rewrite). */
  function docToPlainTokens(doc) {
    return FORMAT.plainBlocks(doc.blocks).map(function (b) { return b.text + (b.t === 'h' ? ':' : ''); }).join('\n');
  }

  api.mount = mount; api.serialize = serialize; api.docToPlainTokens = docToPlainTokens;
  global.OpalAssistDoc = api;
})(typeof window !== 'undefined' ? window : globalThis);
