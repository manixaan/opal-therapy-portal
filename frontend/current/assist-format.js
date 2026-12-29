/**
 * Opal Assist — the formatting an answer may use, in one place.
 *
 * A small set, read by the Assist page, the offline page, the file builders and
 * the server: headings, **bold**, *italic*, dot points and numbered steps up to
 * three levels deep, and tables. Anything else is shown as the words typed.
 *
 * Two forms:
 *   marks  — "**Goal** …", "- point", "| a | b |": what a chat answer is stored as
 *   blocks — { t:'h', text, level?:2 } · { t:'p', text }
 *            { t:'li', text, lead?, level?:1|2, num?:true, n? } · { t:'table', rows:[[cell]] }
 *            (first row = headings; text may carry **bold** and *italic*)
 *
 * The words come from a model, so they are never trusted as HTML: every piece
 * of text goes through the caller's `run` or is escaped here, and only the tags
 * written in this file reach the page. Pure: no page, no network.
 */
(function (global) {
  'use strict';

  var MAX_LEVEL = 2;
  var MAX_COLS = 8;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var escLines = function (s) { return esc(s).replace(/\n/g, '<br>'); };

  // ── Bold and italic ───────────────────────────────────────────────────────
  var MARK = /\*\*(?=[^\s*]|\*[^\s*])([^\n]*?[^\s])\*\*(?!\*)|\*(?=[^\s*])([^*\n]*?[^\s*]|)\*(?![\w*])/g;
  /** Text → [{ text, b?, i? }]. A mark with no partner is dropped (**) or left as typed (*). */
  function runs(text, bold, italic) {
    var s = String(text == null ? '' : text); var out = []; var last = 0; var m;
    var re = new RegExp(MARK.source, 'g');
    var push = function (t) { t = t.replace(/\*\*/g, ''); if (!t) return; var o = { text: t }; if (bold) o.b = true; if (italic) o.i = true; out.push(o); };
    while ((m = re.exec(s)) !== null) {
      var strong = m[1] !== undefined;
      // *x* only where a word could start: "3*4*5" is sums, not italics.
      if (!strong && (!m[2] || /[\w*]/.test(s.charAt(m.index - 1)))) { re.lastIndex = m.index + 1; continue; }
      push(s.slice(last, m.index));
      out = out.concat(runs(strong ? m[1] : m[2], bold || strong, italic || !strong));
      last = m.index + m[0].length;
    }
    push(s.slice(last));
    return out;
  }
  /** The words alone. */
  function strip(text) { return runs(text).map(function (r) { return r.text; }).join(''); }
  /** HTML for a run of text. `run(text)` must return safe HTML; the default escapes. */
  function inline(text, run) {
    return runs(text).map(function (r) {
      var h = (run || escLines)(r.text);
      if (r.i) h = '<em>' + h + '</em>';
      return r.b ? '<strong>' + h + '</strong>' : h;
    }).join('');
  }

  // ── Marks → blocks ────────────────────────────────────────────────────────
  var LI = /^([ \t]*)(?:([-*+•◦▪–])|(\d{1,3})[.)])[ \t]+(\S.*)$/;
  var RULE = /^[ \t]*(?:[-*_][ \t]*){3,}$/;
  var isRow = function (l) { return /^[ \t]*\|.*\S/.test(l) && l.indexOf('|', l.indexOf('|') + 1) > 0; };
  function cells(line) {
    var s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return s.split('|').slice(0, MAX_COLS).map(function (c) { return c.trim(); });
  }
  var isDivider = function (l) { return /-/.test(l) && /^[\s|:-]+$/.test(l); };

  function parse(input) {
    var lines = String(input == null ? '' : input).replace(/\r/g, '').split('\n');
    var blocks = []; var para = null; var indents = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i]; var m;
      if (!l.trim()) { para = null; continue; } // a blank line between points keeps the list going
      if (isRow(l)) {
        var rows = [];
        for (; i < lines.length && isRow(lines[i]); i++) if (!isDivider(lines[i])) rows.push(cells(lines[i]));
        i--; para = null; indents = [];
        if (rows.length) blocks.push(tidyTable({ t: 'table', rows: rows }));
        continue;
      }
      if (RULE.test(l)) { para = null; indents = []; continue; }
      if ((m = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*$/.exec(l))) {
        para = null; indents = [];
        if (m[2]) blocks.push(m[1].length > 2 ? { t: 'h', text: m[2], level: 2 } : { t: 'h', text: m[2] });
        continue;
      }
      if ((m = LI.exec(l))) {
        var at = m[1].replace(/\t/g, '    ').length;
        while (indents.length && at < indents[indents.length - 1]) indents.pop();
        if (!indents.length || at > indents[indents.length - 1]) indents.push(at);
        var li = { t: 'li', text: m[4] }; var level = Math.min(indents.length - 1, MAX_LEVEL);
        if (level) li.level = level;
        if (m[3]) { li.num = true; li.n = +m[3]; }
        blocks.push(li); para = null;
        continue;
      }
      var prev = blocks[blocks.length - 1];
      if (para) { para.text += '\n' + l.trim(); continue; }
      if (prev && prev.t === 'li' && /^[ \t]{2,}/.test(l)) { prev.text += '\n' + l.trim(); continue; }
      indents = [];
      para = { t: 'p', text: l.trim() }; blocks.push(para);
    }
    return blocks;
  }

  /** Every row the same width. */
  function tidyTable(b) {
    var width = Math.min(MAX_COLS, b.rows.reduce(function (n, r) { return Math.max(n, r.length); }, 1));
    b.rows = b.rows.map(function (r) { r = r.slice(0, width); while (r.length < width) r.push(''); return r; });
    return b;
  }

  // ── Blocks → HTML ─────────────────────────────────────────────────────────
  var CELL = 'border:1px solid #BFCBC9;padding:4px 8px;text-align:left;vertical-align:top;';
  /**
   * opts.run     safe HTML for a piece of text (names, note references); default escapes
   * opts.styled  write table borders inline, for a clipboard or an email
   * opts.wrap    let a wide table scroll by itself (chat; not the editor)
   */
  function toHtml(blocks, opts) {
    var o = opts || {}; var html = ''; var open = [];
    var put = function (t) { return inline(t, o.run); };
    var closeTo = function (n) { while (open.length > n) html += '</li></' + open.pop() + '>'; };
    (blocks || []).forEach(function (b) {
      if (b.t === 'li') {
        var level = Math.min(b.level || 0, open.length, MAX_LEVEL); var tag = b.num ? 'ol' : 'ul';
        closeTo(level + 1);
        if (open.length === level + 1) { if (open[level] === tag) html += '</li>'; else closeTo(level); }
        if (open.length === level) { html += '<' + tag + (b.num && b.n > 1 ? ' start="' + (+b.n) + '"' : '') + '>'; open.push(tag); }
        html += '<li>' + (b.lead ? '<strong>' + put(strip(b.lead)) + ':</strong> ' : '') + put(b.text);
        return;
      }
      closeTo(0);
      if (b.t === 'h') html += (b.level === 2 ? '<h4>' : '<h3>') + put(b.text) + (b.level === 2 ? '</h4>' : '</h3>');
      else if (b.t === 'table') {
        var row = function (r, t) { return '<tr>' + r.map(function (c) { return '<' + t + (o.styled ? ' style="' + CELL + (t === 'th' ? 'background:#E7EEED;' : '') + '"' : '') + '>' + put(c) + '</' + t + '>'; }).join('') + '</tr>'; };
        html += (o.wrap ? '<div class="oa-table">' : '') + '<table' + (o.styled ? ' style="border-collapse:collapse;"' : '') + '><thead>' + row(b.rows[0], 'th') + '</thead><tbody>'
          + b.rows.slice(1).map(function (r) { return row(r, 'td'); }).join('') + '</tbody></table>' + (o.wrap ? '</div>' : '');
      } else html += '<p>' + put(b.text) + '</p>';
    });
    closeTo(0);
    return html;
  }

  // ── Blocks → plain text (Splose, a text box, a template field) ────────────
  /** Each block as { t, text }: marks gone, numbers counted, points indented, a table as one line a row. */
  function plainBlocks(blocks) {
    var count = [];
    return (blocks || []).map(function (b) {
      if (b.t !== 'li') count = [];
      if (b.t === 'table') return { t: 'table', text: tablePlain(b.rows) };
      if (b.t !== 'li') return { t: b.t, text: strip(b.text) };
      var level = b.level || 0;
      count.length = Math.min(count.length, level + 1);
      count[level] = b.num ? (count[level] ? count[level] + 1 : (b.n || 1)) : 0;
      return { t: 'li', text: new Array(level + 1).join('  ') + (b.num ? count[level] + '. ' : '• ') + (b.lead ? strip(b.lead) + ': ' : '') + strip(b.text) };
    });
  }
  /** Two columns read as "Label: value"; more name each column, so a row still makes sense on its own. */
  function tablePlain(rows) {
    if (rows.length < 2) return rows.map(function (r) { return r.map(strip).filter(Boolean).join(' | '); }).join('\n');
    if (rows[0].length === 2) return rows.slice(1).map(function (r) { return '• ' + strip(r[0]) + (r[1] ? ': ' + strip(r[1]) : ''); }).join('\n');
    return rows.slice(1).map(function (r) {
      return '• ' + r.map(function (c, i) { return c ? (rows[0][i] ? strip(rows[0][i]) + ': ' : '') + strip(c) : ''; }).filter(Boolean).join('; ');
    }).join('\n');
  }
  function toPlain(blocks) {
    var lines = [];
    plainBlocks(blocks).forEach(function (b, i, all) {
      var prev = all[i - 1];
      if (prev && prev.t !== 'h' && !(b.t === 'li' && (prev.t === 'li' || /:$/.test(prev.text)))) lines.push('');
      lines.push(b.t === 'h' && !/[:?!.]$/.test(b.text) ? b.text + ':' : b.text);
    });
    return lines.join('\n');
  }

  /**
   * A stored answer, ready to show and to copy.
   * name(text): tokens → names (default: as is). run(text): the same, as safe HTML.
   */
  function answer(text, name, run) {
    var words = name || function (t) { return t; };
    // An offline case note arrives as plain words with its three headings on lines of their own.
    var blocks = parse(String(text == null ? '' : text).replace(/^(Identify|Session details|Plan):[ \t]*$/gm, '## $1'));
    return {
      html: toHtml(blocks, { run: run || function (t) { return escLines(words(t)); }, wrap: true }),
      plain: words(toPlain(blocks)),
      rich: '<div style="font-family:Arial,Helvetica,sans-serif;font-size:11pt;">' + toHtml(blocks, { styled: true, run: function (t) { return escLines(words(t)); } }) + '</div>',
    };
  }
  /** Copy with formatting where the browser can, and as plain words where it can't. */
  function copy(rich, plain) {
    var words = function () { return global.navigator.clipboard.writeText(plain); };
    try {
      if (!global.ClipboardItem || !global.navigator.clipboard.write) return words();
      return global.navigator.clipboard.write([new global.ClipboardItem({ 'text/html': new Blob([rich], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]).catch(words);
    } catch (e) { return words(); }
  }

  /** A copy of a block with every piece of its text passed through `fn`. Layout is untouched. */
  function mapBlock(b, fn) {
    var o = {}; Object.keys(b).forEach(function (k) { o[k] = b[k]; });
    if (b.t === 'table') { o.rows = b.rows.map(function (r) { return r.map(function (c) { return fn(c); }); }); return o; }
    if (b.lead) o.lead = fn(b.lead);
    o.text = fn(b.text);
    return o;
  }
  /** Every piece of text in a block, in the order mapBlock visits it. */
  function blockStrings(b) { var out = []; mapBlock(b, function (t) { out.push(t == null ? '' : t); return t; }); return out; }

  var api = { esc: esc, runs: runs, strip: strip, inline: inline, parse: parse, toHtml: toHtml, plainBlocks: plainBlocks, toPlain: toPlain,
    mapBlock: mapBlock, blockStrings: blockStrings, tidyTable: tidyTable, answer: answer, copy: copy, MAX_LEVEL: MAX_LEVEL, MAX_COLS: MAX_COLS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.OpalAssistFormat = api;
})(typeof window !== 'undefined' ? window : globalThis);
