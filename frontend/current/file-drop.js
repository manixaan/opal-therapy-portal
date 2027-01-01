/**
 * DROP A FILE ANYWHERE IT CAN BE UPLOADED.
 *
 * As soon as a file is dragged over the page, every place on screen that takes
 * one is outlined. Let go over one and the file goes into that place's own
 * upload control, exactly as if it had been chosen there: the same checks, the
 * same questions, the same permissions. Nothing is uploaded by this file.
 *
 * A new upload control needs no code here: an <input type="file"> is found by
 * itself, and the box around it is the target. Places that read a drop
 * themselves (NATIVE) are outlined and left to do so.
 */
(function (global) {
  'use strict';
  var doc = global.document;
  if (!doc || global.FileDrop) return;
  var NATIVE = '[data-drop], [ondrop^="RHLib.drop"], [ondrop^="credOnScanDrop"], #oa-composer';
  var MAX_HEIGHT = 260; // a target stays the size of a row or a box, never a whole page
  var inside = false; // something of the page's own is being moved, not a file
  var quiet = null; var drawn = 0; var lit = [];

  var css = doc.createElement('style');
  css.textContent = '.fd-spot{outline:2px dashed var(--accent,#0f7c6c)!important;outline-offset:-2px;}'
    + '.fd-over{outline-style:solid!important;box-shadow:inset 0 0 0 999px color-mix(in srgb,var(--accent,#0f7c6c) 12%,transparent)!important;}';
  doc.head.appendChild(css);

  function say(message, bad) { if (typeof global.showToast === 'function') global.showToast(message, !!bad); else if (typeof global.portalAlert === 'function') global.portalAlert(message); }
  function hasFiles(ev) { return !inside && !!ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types || [], 'Files') >= 0; }
  function seen(el) { return !!el && el.getClientRects().length > 0; }

  /** The upload controls that can be used right now, each with the box around it. */
  function spots() {
    var inputs = Array.prototype.filter.call(doc.querySelectorAll('input[type="file"]'), function (i) {
      return !i.disabled && !i.hasAttribute('webkitdirectory') && !i.closest(NATIVE);
    }).map(function (i) { return { input: i, zone: seen(i) ? i : i.closest('label') || i.parentElement }; })
      .filter(function (s) { return seen(s.zone); });
    inputs.forEach(function (s) {
      for (var p = s.zone.parentElement; p && p !== doc.body; p = p.parentElement) {
        var crowded = inputs.some(function (o) { return o !== s && p.contains(o.input); }) || p.querySelector(NATIVE);
        if (crowded || p.offsetHeight > MAX_HEIGHT) break;
        if (p.offsetHeight) s.zone = p;
        if (/^(LI|TR|FORM|DIALOG)$/.test(p.tagName)) break; // a row of a list is the place itself
      }
    });
    return inputs;
  }
  function natives() { return Array.prototype.filter.call(doc.querySelectorAll(NATIVE), seen); }

  function light() {
    var now = spots().map(function (s) { return s.zone; }).concat(natives());
    lit.forEach(function (el) { if (now.indexOf(el) < 0) el.classList.remove('fd-spot', 'fd-over'); });
    now.forEach(function (el) { el.classList.add('fd-spot'); });
    lit = now;
  }
  function dark() { clearTimeout(quiet); drawn = 0; lit.forEach(function (el) { el.classList.remove('fd-spot', 'fd-over'); }); lit = []; }

  /** The nearest place around the pointer. */
  function under(target) {
    var all = spots();
    for (var el = target; el && el !== doc; el = el.parentElement) {
      if (el.matches && el.matches(NATIVE)) return { el: el };
      var s = all.filter(function (x) { return x.zone === el; })[0]; if (s) return { el: el, input: s.input };
    }
    return null;
  }

  /** The same rule the file chooser applies. */
  function takes(input, file) {
    var list = String(input.getAttribute('accept') || '').toLowerCase().split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    var name = String(file.name || '').toLowerCase(); var type = String(file.type || '').toLowerCase();
    return !list.length || list.some(function (a) {
      if (a.charAt(0) === '.') return name.slice(-a.length) === a;
      if (a.slice(-2) === '/*') return type.indexOf(a.slice(0, -1)) === 0;
      return type === a;
    });
  }
  function kinds(input) {
    var words = { 'image/*': 'pictures', jpeg: 'JPG', plain: 'TXT' }; var out = [];
    String(input.getAttribute('accept') || '').split(',').forEach(function (a) {
      a = a.trim().toLowerCase(); if (!a) return;
      var short = a.replace(/^\./, '').replace(/^.*\/(?!\*)/, ''); var w = words[a] || words[short] || short.toUpperCase();
      if (out.indexOf(w) < 0) out.push(w);
    });
    return out.join(', ');
  }
  /** Put the files in the control and let its own code carry on. */
  function give(input, files) {
    if (files.length > 1 && !input.multiple) return say('Only one file goes here. Drop it on its own.', true);
    var wrong = files.filter(function (f) { return !takes(input, f); });
    if (wrong.length) return say((wrong.length === 1 ? '“' + wrong[0].name + '” cannot be used here' : wrong.length + ' of these files cannot be used here') + '. This takes: ' + kinds(input) + '.', true);
    var box = new global.DataTransfer(); files.forEach(function (f) { box.items.add(f); });
    input.files = box.files;
    input.dispatchEvent(new global.Event('input', { bubbles: true }));
    input.dispatchEvent(new global.Event('change', { bubbles: true }));
  }

  doc.addEventListener('dragstart', function () { inside = true; }, true);
  doc.addEventListener('dragend', function () { inside = false; dark(); }, true);
  doc.addEventListener('dragover', function (ev) {
    if (!hasFiles(ev)) return;
    ev.preventDefault(); // a file let go anywhere must not open in the browser and lose the page
    clearTimeout(quiet); quiet = setTimeout(dark, 800);
    if (Date.now() - drawn > 300) { drawn = Date.now(); light(); }
    var at = under(ev.target);
    lit.forEach(function (el) { el.classList.toggle('fd-over', !!at && at.el === el); });
    if (at && at.input) ev.dataTransfer.dropEffect = 'copy';
  }, true);
  doc.addEventListener('dragleave', function (ev) { if (!ev.relatedTarget) dark(); }, true);
  doc.addEventListener('drop', function (ev) {
    if (!hasFiles(ev)) { inside = false; return; }
    var at = under(ev.target); var any = lit.length; dark();
    if (at && !at.input) return; // it reads the drop itself
    ev.preventDefault(); ev.stopPropagation();
    if (!at) return say(any ? 'Drop the file on one of the outlined places.' : 'There is nowhere to add a file on this screen.', true);
    var folder = Array.prototype.some.call(ev.dataTransfer.items || [], function (i) { var e = i.webkitGetAsEntry && i.webkitGetAsEntry(); return !!e && e.isDirectory; });
    if (folder) return say('Folders cannot be dropped here. Open the folder and drop the files.', true);
    give(at.input, Array.prototype.slice.call(ev.dataTransfer.files || []));
  }, true);

  global.FileDrop = { spots: spots };
})(window);
