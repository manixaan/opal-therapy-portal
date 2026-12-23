/* Right-click › Categorise (owner, 7 Dec 2026) — as in Outlook.
 *
 * The calendar's right-click menu gets a "Categorise ›" item that opens a
 * category list beside it: search, a tick on each category the event has,
 * a coloured tag per category, then New category, Clear all categories and
 * Manage categories (the legend). Picking one saves the event's categories
 * (PATCH /api/events/:dbId/categories) and recolours the tile at once. A
 * category made here is kept in the user's settings (calendarCustomCategories)
 * and appears in the legend straight away, where its colour can be changed.
 *
 * The list is a side submenu of the right-click menu: clicking Categorise
 * keeps the menu there, and the shell closes the two together (outside click,
 * Escape, calendar scroll: calContextMenuDismiss in mockup_v3.html).
 *
 * Categories only colour the calendar: the booking type — and so billing —
 * never changes. Relies on the shell's legend helpers (legendEntries,
 * OUTLOOK_PRESET_COLOURS, recolourOutlookEvents, renderCalLegend).
 */
(function () {
  'use strict';

  var MENU_ID = 'cal-cat-menu';
  var TAG = function (c) {
    return '<svg class="ccat-tag" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h5.2c.4 0 .78.16 1.06.44l6.3 6.3a1.5 1.5 0 0 1 0 2.12l-5.2 5.2a1.5 1.5 0 0 1-2.12 0l-6.3-6.3A1.5 1.5 0 0 1 3 9.7z" fill="' + c.bg + '" stroke="' + c.border + '" stroke-width="1.4" stroke-linejoin="round"/><circle cx="7" cy="7" r="1.3" fill="' + c.border + '"/></svg>';
  };
  var TAG_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 3.25C2 2.56 2.56 2 3.25 2h4.1c.33 0 .65.13.88.37l5.4 5.4a1.25 1.25 0 0 1 0 1.77l-4.1 4.1a1.25 1.25 0 0 1-1.77 0l-5.4-5.4A1.25 1.25 0 0 1 2 7.35z"/><circle cx="5.4" cy="5.4" r=".9" fill="currentColor"/></svg>';

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // A top-level const in the shell: shared by name, not a window property.
  function presets() { return (typeof OUTLOOK_PRESET_COLOURS !== 'undefined' && OUTLOOK_PRESET_COLOURS) || window.OUTLOOK_PRESET_COLOURS || {}; }
  function colourOf(preset) { var p = presets(); return p[preset] || p.preset12 || { bg: '#dddbda', border: '#7a7574', text: '#242424', name: 'Gray' }; }
  function sessions() { return window.SESSIONS || {}; }
  function toast(t, s, k) { if (typeof window.showToast === 'function') window.showToast(t, s, k); }

  function customCategories() {
    var s = window.APP_SETTINGS || {};
    return Array.isArray(s.calendarCustomCategories) ? s.calendarCustomCategories : [];
  }

  /* Every category to offer: the legend's (Outlook's, the user's own, the
     practice defaults) plus any the event already carries. */
  function allCategories(current) {
    var rows = typeof window.legendEntries === 'function' ? window.legendEntries() : [];
    var seen = {};
    var out = rows.map(function (r) { seen[r.key] = 1; return { name: r.name, key: r.key, preset: r.preset }; });
    (current || []).forEach(function (n) {
      var k = String(n).toLowerCase();
      if (seen[k]) return;
      seen[k] = 1;
      var c = typeof window.colourForCategoryName === 'function' ? window.colourForCategoryName(n) : null;
      out.push({ name: n, key: k, preset: (c && c.preset) || 'preset12' });
    });
    return out;
  }

  function has(list, name) { var k = String(name).toLowerCase(); return (list || []).some(function (n) { return String(n).toLowerCase() === k; }); }

  /* The menu item the shell's right-click menu shows. */
  function menuItem(s, id) {
    if (!s) return '';
    var ok = !!s.dbId;
    return '<div class="cal-ctx-menu-item ccat-item' + (ok ? '' : ' ccat-off') + '" data-ccat-open="' + esc(id) + '" aria-haspopup="menu" aria-expanded="false"' +
      (ok ? '' : ' aria-disabled="true" title="This event is not saved in the portal yet, so it cannot take a category"') + '>' +
      '<span class="ctx-icon">' + TAG_ICON + '</span> Categorise<span class="ccat-chev" aria-hidden="true">›</span></div>';
  }

  var leaving = null; // set while the pointer is passing over another item of the menu
  function stay() { clearTimeout(leaving); leaving = null; }
  function expanded(on) {
    var o = document.querySelector('#cal-ctx-menu-active [data-ccat-open]');
    if (o) o.setAttribute('aria-expanded', String(on));
  }
  function close() {
    stay();
    var m = document.getElementById(MENU_ID);
    if (m) { m.remove(); expanded(false); }
  }

  function render(menu, id) {
    var s = sessions()[id]; if (!s) return close();
    var cur = Array.isArray(s.categories) ? s.categories : [];
    var q = (menu.__q || '').toLowerCase();
    var list = allCategories(cur).filter(function (c) { return !q || c.name.toLowerCase().indexOf(q) >= 0; });
    var body = '<div class="ccat-search"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3" stroke-linecap="round"/></svg>' +
      '<input type="search" id="ccat-q" placeholder="Search for a category" aria-label="Search for a category" value="' + esc(menu.__q || '') + '"></div>';
    if (menu.__new) {
      var pick = menu.__newPreset || 'preset0';
      body += '<form class="ccat-new" id="ccat-new-form"><label class="ccat-new-lbl">New category<input id="ccat-new-name" maxlength="60" required placeholder="Name" value="' + esc(menu.__newName || '') + '"></label>' +
        '<div class="ccat-swatches" role="radiogroup" aria-label="Colour">' + Object.keys(presets()).map(function (p) {
          var c = colourOf(p);
          return '<button type="button" class="ccat-sw' + (p === pick ? ' on' : '') + '" data-ccat-preset="' + p + '" role="radio" aria-checked="' + (p === pick) + '" title="' + esc(c.name) + '" aria-label="' + esc(c.name) + '" style="background:' + c.bg + ';border-color:' + c.border + '"></button>';
        }).join('') + '</div>' +
        '<div class="ccat-new-foot"><button type="button" class="ccat-btn" data-ccat-act="new-cancel">Cancel</button><button type="submit" class="ccat-btn primary">Save</button></div>' +
        '<div class="ccat-msg" id="ccat-msg" role="alert"></div></form>';
    } else {
      body += '<div class="ccat-list" role="group" aria-label="Categories">' + (list.length ? list.map(function (c) {
        var on = has(cur, c.name);
        return '<button type="button" class="ccat-row' + (on ? ' on' : '') + '" role="menuitemcheckbox" aria-checked="' + on + '" data-ccat-name="' + esc(c.name) + '">' +
          '<span class="ccat-check" aria-hidden="true">' + (on ? '✓' : '') + '</span>' + TAG(colourOf(c.preset)) + '<span class="ccat-name">' + esc(c.name) + '</span></button>';
      }).join('') : '<div class="ccat-empty">No category matches</div>') + '</div>' +
        '<div class="ccat-sep"></div><button type="button" class="ccat-row plain" data-ccat-act="new">New category</button>' +
        (cur.length ? '<div class="ccat-sep"></div><button type="button" class="ccat-row plain" data-ccat-act="clear">Clear all categories</button>' : '') +
        '<div class="ccat-sep"></div><button type="button" class="ccat-row plain" data-ccat-act="manage">Manage categories</button>';
    }
    menu.innerHTML = body;
  }

  /* Open the category list beside `anchor` (the menu item) for tile `id`. */
  function open(id, anchor) {
    var s = sessions()[id];
    if (!s || !s.dbId) return;
    close();
    var menu = document.createElement('div');
    menu.id = MENU_ID;
    menu.className = 'ccat-menu';
    menu.setAttribute('role', 'menu');
    menu.__id = id;
    document.body.appendChild(menu);
    render(menu, id);
    var r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { right: 200, top: 200, left: 200 };
    var w = menu.offsetWidth, h = menu.offsetHeight;
    var left = r.right + 1, top = r.top - 8;   // against the menu's edge
    if (left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 1);
    if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    expanded(true);
    var q = document.getElementById('ccat-q'); if (q) q.focus({ preventScroll: true });
  }

  /* Save the event's categories; the tile recolours at once and goes back if the save fails. */
  async function setCategories(id, next, opts) {
    var s = sessions()[id]; if (!s || !s.dbId) return;
    var prev = Array.isArray(s.categories) ? s.categories.slice() : [];
    s.categories = next.slice();
    if (typeof window.recolourOutlookEvents === 'function') window.recolourOutlookEvents();
    try {
      var r = await fetch('/api/events/' + encodeURIComponent(s.dbId) + '/categories', {
        method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories: next }),
      });
      var b = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(b.error || 'Could not save the category');
      s.categories = b.categories || next;
      if (typeof window.recolourOutlookEvents === 'function') window.recolourOutlookEvents();
      if (!(opts && opts.undoing) && window.OpalUndo && typeof window.OpalUndo.register === 'function') {
        window.OpalUndo.register({ label: 'category change', undo: function () { return setCategories(id, prev, { undoing: true }); } });
      }
    } catch (e) {
      s.categories = prev;
      if (typeof window.recolourOutlookEvents === 'function') window.recolourOutlookEvents();
      toast('Category not saved', e.message || 'Try again', 'warn');
    }
  }

  /* A new category: kept in the user's settings, so it is in the legend and offered everywhere. */
  async function addCustom(name, preset) {
    var list = customCategories().slice();
    if (!list.some(function (c) { return c.name.toLowerCase() === name.toLowerCase(); })) list.push({ name: name, preset: preset });
    window.APP_SETTINGS = Object.assign({}, window.APP_SETTINGS || {}, { calendarCustomCategories: list });
    if (typeof window.rebuildCategoryColours === 'function') window.rebuildCategoryColours();
    if (typeof window.renderCalLegend === 'function') window.renderCalLegend();
    var r = await fetch('/api/settings', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calendarCustomCategories: list }),
    });
    if (!r.ok) throw new Error('The category could not be saved. Try again.');
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    var opener = t.closest && t.closest('[data-ccat-open]');
    if (opener) {
      e.stopPropagation();
      if (opener.classList.contains('ccat-off')) return;
      var id = opener.getAttribute('data-ccat-open');
      var m0 = document.getElementById(MENU_ID);
      if (!(m0 && m0.__id === id)) open(id, opener);   // already open from hovering: keep it
      return;                                          // and the menu it hangs off stays too
    }
    var menu = document.getElementById(MENU_ID);
    if (!menu) return;
    if (!menu.contains(t)) { if (!t.closest('#cal-ctx-menu-active')) close(); return; }   // the menu's own items close both
    e.stopPropagation();
    var id2 = menu.__id, s = sessions()[id2];
    var row = t.closest('[data-ccat-name]');
    if (row && s) {
      var name = row.getAttribute('data-ccat-name');
      var cur = Array.isArray(s.categories) ? s.categories : [];
      var next = has(cur, name) ? cur.filter(function (n) { return n.toLowerCase() !== name.toLowerCase(); }) : cur.concat([name]);
      close();
      if (typeof window.closeCalContextMenu === 'function') window.closeCalContextMenu();
      setCategories(id2, next);
      return;
    }
    var sw = t.closest('[data-ccat-preset]');
    if (sw) { var nm = document.getElementById('ccat-new-name'); menu.__newName = nm ? nm.value : ''; menu.__newPreset = sw.getAttribute('data-ccat-preset'); render(menu, id2); var n2 = document.getElementById('ccat-new-name'); if (n2) n2.focus(); return; }
    var act = t.closest('[data-ccat-act]');
    if (!act) return;
    var a = act.getAttribute('data-ccat-act');
    if (a === 'new') { menu.__new = true; menu.__newName = menu.__q || ''; render(menu, id2); var n = document.getElementById('ccat-new-name'); if (n) n.focus(); }
    else if (a === 'new-cancel') { menu.__new = false; render(menu, id2); }
    else if (a === 'clear') { close(); if (typeof window.closeCalContextMenu === 'function') window.closeCalContextMenu(); setCategories(id2, []); }
    else if (a === 'manage') {
      close();
      if (typeof window.closeCalContextMenu === 'function') window.closeCalContextMenu();
      var btn = document.querySelector('#cal-legend-wrap button, [onclick*="toggleCalLegend"]');
      if (btn) btn.click();
    }
  }, true);

  // Hovering Categorise opens the list beside the menu, as Outlook does.
  document.addEventListener('mouseover', function (e) {
    var opener = e.target.closest && e.target.closest('[data-ccat-open]');
    if (!opener || opener.classList.contains('ccat-off')) return;
    stay();
    var m = document.getElementById(MENU_ID);
    if (m && m.__id === opener.getAttribute('data-ccat-open')) return;
    open(opener.getAttribute('data-ccat-open'), opener);
  });
  document.addEventListener('mouseover', function (e) {
    // Resting on another item of the right-click menu closes the list. Crossing
    // one on the way into the list does not.
    if (!document.getElementById(MENU_ID) || !e.target.closest) return;
    if (e.target.closest('#' + MENU_ID)) { stay(); return; }
    var item = e.target.closest('#cal-ctx-menu-active .cal-ctx-menu-item');
    if (item && !item.hasAttribute('data-ccat-open') && !leaving) leaving = setTimeout(close, 300);
  });

  document.addEventListener('input', function (e) {
    if (e.target.id !== 'ccat-q') return;
    var menu = document.getElementById(MENU_ID); if (!menu) return;
    menu.__q = e.target.value;
    var pos = e.target.selectionStart;
    render(menu, menu.__id);
    var q = document.getElementById('ccat-q'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (_) { /* search inputs */ } }
  });

  document.addEventListener('submit', async function (e) {
    if (e.target.id !== 'ccat-new-form') return;
    e.preventDefault();
    var menu = document.getElementById(MENU_ID); if (!menu) return;
    var name = String((document.getElementById('ccat-new-name') || {}).value || '').replace(/\s+/g, ' ').trim();
    var msg = document.getElementById('ccat-msg');
    if (!name) { if (msg) msg.textContent = 'Enter a name'; return; }
    var preset = menu.__newPreset || 'preset0';
    var id = menu.__id, s = sessions()[id];
    try {
      await addCustom(name, preset);
      close();
      if (typeof window.closeCalContextMenu === 'function') window.closeCalContextMenu();
      var cur = (s && Array.isArray(s.categories)) ? s.categories : [];
      if (s && !has(cur, name)) await setCategories(id, cur.concat([name]));
    } catch (err) { if (msg) msg.textContent = err.message; }
  });

  document.addEventListener('keydown', function (e) {
    var menu = document.getElementById(MENU_ID);
    if (!menu) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var items = Array.prototype.slice.call(menu.querySelectorAll('.ccat-row'));
      if (!items.length) return;
      e.preventDefault();
      var i = items.indexOf(document.activeElement);
      var n = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
      items[n].focus();
    } else if (e.key === 'Enter' && e.target.id === 'ccat-q') {
      e.preventDefault();
      var first = menu.querySelector('.ccat-row[data-ccat-name]'); if (first) first.click();
    }
  }, true);
  window.addEventListener('resize', close, { passive: true });

  window.CalCategorise = { menuItem: menuItem, open: open, close: close, setCategories: setCategories, customCategories: customCategories };
})();
