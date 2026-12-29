/**
 * Opal Assist — the side panel: pinned chats, a folder per client, general chats.
 *
 * Works like a modern chat list. Each chat has a menu (pin, rename, move,
 * delete); each client is a folder with a + for starting something about them.
 * assist.js owns the open chat and hands in what is needed through init().
 *
 * NAMES. Titles arrive with tokens and are filled in here for display, so
 * searching happens in this browser and is never sent. What this file keeps in
 * localStorage is which folders are shut or were added: client references,
 * never names. Whether a chat may move is the server's decision
 * (backend/assist/chat-list.js); this only avoids offering what it would refuse.
 *
 * arrange() and moveChoice() are pure and exported for node tests.
 */
(function (global) {
  'use strict';

  /** True when every typed word is somewhere in the text. */
  function matches(text, q) {
    var hay = String(text || '').toLowerCase();
    return String(q || '').toLowerCase().split(/\s+/).filter(Boolean).every(function (w) { return hay.indexOf(w) >= 0; });
  }

  /**
   * What the panel shows.
   *   opts.query    typed search: keeps chats whose title or client matches, and every matching client
   *   opts.current  ref of the client on screen: always has a folder
   *   opts.added    { ref: ms } folders added before their first chat
   *   opts.titleOf  (chat, clientName) → title with names filled in
   * Folders run newest activity first. A pinned chat is listed under Pinned only.
   * @returns {{ pinned: [chat], folders: [{ref, name, suburb, chats, pinned, latest}], general: [chat] }}
   */
  function arrange(threads, clients, opts) {
    opts = opts || {};
    var q = String(opts.query || '').trim();
    var titleOf = opts.titleOf || function (c) { return c.title || ''; };
    var added = opts.added || {};
    var byRef = {}; (clients || []).forEach(function (c) { byRef[c.ref] = c; });
    var folders = {}; var pinned = []; var general = [];
    var ms = function (v) { return new Date(v).getTime() || 0; };
    var folder = function (ref) {
      if (!folders[ref]) {
        var c = byRef[ref] || {};
        folders[ref] = { ref: ref, name: c.name || 'Former client', suburb: c.suburb || '', chats: [], pinned: 0, latest: 0 };
      }
      return folders[ref];
    };
    (threads || []).slice().sort(function (a, b) { return ms(b.updated_at) - ms(a.updated_at); }).forEach(function (c) {
      var f = c.client_ref ? folder(c.client_ref) : null;
      if (f) f.latest = Math.max(f.latest, ms(c.updated_at));
      if (q && !matches(titleOf(c, f ? f.name : '') + ' ' + (f ? f.name + ' ' + f.suburb : ''), q)) return;
      if (c.pinned_at) { pinned.push(c); if (f) f.pinned += 1; } else if (f) f.chats.push(c); else general.push(c);
    });
    if (q) (clients || []).forEach(function (c) { if (matches(c.name + ' ' + (c.suburb || ''), q)) folder(c.ref); });
    else {
      Object.keys(added).forEach(function (ref) { if (byRef[ref]) { var f = folder(ref); f.latest = Math.max(f.latest, added[ref]); } });
      if (opts.current) folder(opts.current);
    }
    var list = Object.keys(folders).map(function (k) { return folders[k]; });
    if (q) list = list.filter(function (f) { return f.chats.length || matches(f.name + ' ' + f.suburb, q); });
    // Nothing jumps when a chat is opened; only a client just picked, with nothing yet, comes first.
    var fresh = function (f) { return !q && f.ref === opts.current && !f.latest; };
    list.sort(function (a, b) { return (fresh(b) - fresh(a)) || (b.latest - a.latest) || a.name.localeCompare(b.name); });
    return { pinned: pinned, folders: list, general: general };
  }

  /**
   * What the menu may offer for moving a chat.
   * @param known  this browser's [{token, ref}] for the chat
   * @returns {{ to: 'any' } | { to: ref } | { to: null, why: string }}
   */
  function moveChoice(chat, clients, known) {
    var nameOf = function (ref) { var c = (clients || []).filter(function (x) { return x.ref === ref; })[0]; return c ? c.name : ''; };
    if (!chat.names_client) return { to: 'any' };
    if (chat.client_ref) return { to: null, why: 'Stays here: it mentions ' + (nameOf(chat.client_ref) || 'this client') };
    var who = (known || []).filter(function (k) { return k.token === 'CLIENT_1'; })[0];
    if (who && nameOf(who.ref)) return { to: who.ref };
    return { to: null, why: 'It mentions a client who isn’t in your list here' };
  }

  var pure = { arrange: arrange, moveChoice: moveChoice, matches: matches };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!global.document) return;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var icon = function (d, size) { return '<svg class="oa-ic" viewBox="0 0 24 24" width="' + (size || 16) + '" height="' + (size || 16) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
  var ICONS = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    folderOpen: '<path d="M3 17V7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V11"/><path d="M5.5 11H22l-2.6 7a1.5 1.5 0 0 1-1.4 1H4.5A1.5 1.5 0 0 1 3 17.4z"/>',
    caret: '<path d="M9 6l6 6-6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    more: '<circle cx="5.5" cy="12" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="18.5" cy="12" r=".9" fill="currentColor"/>',
    pin: '<path d="M9 4h6l-.8 6 3.3 3.5h-11L9.8 10zM12 13.5V20"/>',
    pen: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
    move: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 13.5h6M12.5 11l2.5 2.5-2.5 2.5"/>',
    bin: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>',
    chat: '<path d="M4 5h16v11H9.5L5 20v-4H4z"/>',
    clip: '<path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7"/>',
    file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
    note: '<path d="M5 4h14v16H5zM8.5 9h7M8.5 13h7M8.5 17h4"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
  };

  var H = null;              // hooks from assist.js
  var PREVIEW = 5;           // chats shown in a folder before "Show more"
  var PREVIEW_GENERAL = 15;
  var showAll = {};
  var read = function (k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } };
  var write = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked: this load only */ } };
  var chatById = function (id) { return (H.state.threads || []).filter(function (c) { return c.id === id; })[0]; };
  var clientByRef = function (ref) { return H.state.clients.filter(function (c) { return c.ref === ref; })[0]; };
  var titleOf = function (c) { var cl = c.client_ref ? clientByRef(c.client_ref) : null; return H.titleOf(c, cl ? cl.name : ''); };
  var day = function (v) { return new Date(v).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }); };

  // ── Drawing ───────────────────────────────────────────────────────────────
  function chatRow(c, withClient) {
    var on = c.id === H.state.conversationId;
    var t = titleOf(c);
    var who = withClient && c.client_ref ? (clientByRef(c.client_ref) || { name: 'Former client' }).name : '';
    return '<li class="oa-row' + (on ? ' active' : '') + '">'
      + '<button class="oa-thread" type="button" data-open="' + esc(c.id) + '"' + (on ? ' aria-current="page"' : '') + ' title="' + esc(t + '\nLast used ' + day(c.updated_at) + (c.expires_at ? ' · deleted ' + day(c.expires_at) + ' if not used again' : '')) + '">'
      + '<span class="oa-thread-title">' + esc(t) + '</span>' + (who ? '<small>' + esc(who) + '</small>' : '') + '</button>'
      + '<button class="oa-row-btn" type="button" data-chat-menu="' + esc(c.id) + '" aria-haspopup="menu" aria-label="Options for ' + esc(t) + '" title="Options">' + icon(ICONS.more) + '</button></li>';
  }
  function chatList(chats, key, limit, searching, withClient) {
    var some = searching || showAll[key] ? chats : chats.slice(0, limit);
    // The open chat is never hidden behind "Show more".
    chats.slice(some.length).forEach(function (c) { if (c.id === H.state.conversationId) some = some.concat([c]); });
    var left = chats.length - some.length;
    return '<ul class="oa-list">' + some.map(function (c) { return chatRow(c, withClient); }).join('') + '</ul>'
      + (left > 0 ? '<button class="oa-group-more" type="button" data-more="' + esc(key) + '">Show ' + left + ' more</button>' : '');
  }
  function section(key, label, body, action, shut) {
    return '<section class="oa-sec" aria-label="' + esc(label) + '"><div class="oa-sec-head">'
      + '<button class="oa-sec-toggle" type="button" data-toggle="' + key + '" aria-expanded="' + !shut + '"><span>' + esc(label) + '</span>' + icon(ICONS.caret, 12) + '</button>' + (action || '') + '</div>'
      + (shut ? '' : body) + '</section>';
  }
  function folderHtml(f, shut, searching) {
    var current = H.state.client && H.state.client.ref === f.ref;
    return '<div class="oa-folder' + (current ? ' current' : '') + '"><div class="oa-row oa-folder-head">'
      + '<button class="oa-folder-toggle" type="button" data-toggle="' + esc(f.ref) + '" aria-expanded="' + !shut + '" title="' + esc(f.name + (f.suburb ? ' · ' + f.suburb : '')) + '">'
      + icon(shut ? ICONS.folder : ICONS.folderOpen) + '<span class="oa-folder-name">' + esc(f.name) + '</span>' + icon(ICONS.caret, 12) + '</button>'
      + (clientByRef(f.ref) ? '<button class="oa-row-btn" type="button" data-folder-menu="' + esc(f.ref) + '" aria-haspopup="menu" aria-label="Start something for ' + esc(f.name) + '" title="Start something for ' + esc(f.name) + '">' + icon(ICONS.plus) + '</button>' : '')
      + '</div>'
      + (shut ? '' : f.chats.length ? chatList(f.chats, f.ref, PREVIEW, searching) : '<p class="oa-side-empty">' + (f.pinned ? 'Pinned at the top.' : 'No chats yet. Press + to start.') + '</p>') + '</div>';
  }

  function render() {
    var el = $('oa-threads'); if (!el || !H) return;
    var S = H.state;
    if (S.surface !== 'web') { el.innerHTML = ''; return; } // Office panes and the phone have no side panel
    var q = $('oa-client-search').value.trim();
    var shut = read('oa.collapsed');
    var isShut = function (k) { return !q && !!shut[k]; };
    var a = arrange(S.threads, S.clients, { query: q, current: S.client ? S.client.ref : '', added: read('oa.folders'), titleOf: H.titleOf });
    var html = '';
    if (a.pinned.length) html += section('pinned', 'Pinned', chatList(a.pinned, 'pinned', 50, !!q, true), '', isShut('pinned'));
    if (!q || a.folders.length || S.clientsError) {
      html += section('clients', 'Clients',
        (S.clientsError ? '<p class="oa-side-empty">' + esc(S.clientsError) + '</p>' : '')
          + (a.folders.map(function (f) { return folderHtml(f, isShut(f.ref), !!q); }).join('')
            || (S.clientsError ? '' : S.clientsLoaded ? '<button class="oa-side-add" type="button" data-add-folder>' + icon(ICONS.plus) + 'Add a client folder</button>' : '<p class="oa-side-empty">Loading your clients…</p>')),
        '<button class="oa-row-btn show" type="button" data-add-folder aria-label="Add a client folder" title="Add a client folder">' + icon(ICONS.plus) + '</button>', isShut('clients'));
    }
    if (!q || a.general.length) {
      html += section('general', 'General chats', a.general.length ? chatList(a.general, 'general', PREVIEW_GENERAL, !!q) : '<p class="oa-side-empty">Chats that aren’t about one client show here.</p>', '', isShut('general'));
    }
    if (q && !a.pinned.length && !a.folders.length && !a.general.length) html = '<p class="oa-side-empty">Nothing matches “' + esc(q) + '”.</p>';
    // Redrawing must not drop keyboard focus.
    var f = document.activeElement; var keep = null;
    if (f && el.contains(f)) ['data-open', 'data-chat-menu', 'data-toggle', 'data-folder-menu'].forEach(function (k) { if (f.hasAttribute(k)) keep = [k, f.getAttribute(k)]; });
    el.innerHTML = html;
    if (keep) { var back = find(keep[0], keep[1]); if (back) back.focus({ preventScroll: true }); }
  }
  function find(attr, value) { return Array.prototype.filter.call($('oa-threads').querySelectorAll('[' + attr + ']'), function (b) { return b.getAttribute(attr) === value; })[0] || null; }
  function setShut(key, on) {
    var shut = read('oa.collapsed');
    if (on) shut[key] = true; else delete shut[key];
    write('oa.collapsed', shut); render();
  }
  function addFolder(ref) { var a = read('oa.folders'); a[ref] = Date.now(); write('oa.folders', a); }

  // ── A small menu ──────────────────────────────────────────────────────────
  var open = null; // { el, anchor, top }
  function closeMenu(refocus) {
    if (!open) return;
    var o = open; open = null; o.el.remove();
    if (o.anchor.isConnected) { o.anchor.setAttribute('aria-expanded', 'false'); if (refocus) o.anchor.focus(); }
  }
  /** items: [{ label, icon, run, danger, why }]. `why` shows the item switched off, with the reason. */
  function menu(anchor, items, at) {
    var again = open && open.anchor === anchor;
    closeMenu(); if (again) return;
    var el = document.createElement('div'); el.className = 'oa-menu'; el.setAttribute('role', 'menu');
    items.filter(Boolean).forEach(function (it) {
      var b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.tabIndex = -1;
      if (it.danger) b.className = 'danger';
      if (it.why) b.setAttribute('aria-disabled', 'true');
      b.innerHTML = icon(ICONS[it.icon]) + '<span>' + esc(it.label) + (it.why ? '<small>' + esc(it.why) + '</small>' : '') + '</span>';
      b.addEventListener('click', function () { if (it.why) return; closeMenu(true); it.run(); });
      el.appendChild(b);
    });
    document.body.appendChild(el); anchor.setAttribute('aria-expanded', 'true');
    var r = at || anchor.getBoundingClientRect();
    var x = at ? at.left : r.left; var y = (at ? at.top : r.bottom) + 4;
    if (y + el.offsetHeight > global.innerHeight - 8) y = Math.max(8, r.top - el.offsetHeight - 4);
    el.style.left = Math.max(8, Math.min(x, global.innerWidth - el.offsetWidth - 8)) + 'px'; el.style.top = y + 'px';
    open = { el: el, anchor: anchor, top: anchor.getBoundingClientRect().top };
    el.addEventListener('keydown', function (e) {
      var all = Array.prototype.slice.call(el.children); var i = all.indexOf(document.activeElement);
      var to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); all[to].focus(); } else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    });
    el.children[0].focus();
  }

  // ── A small dialog ────────────────────────────────────────────────────────
  /** Shares the panels' backdrop class, so "is anything open?" (assist.js isIdle) covers it. */
  function dialog(title, body, actions) {
    var from = document.activeElement;
    var el = document.createElement('div'); el.className = 'oa-cf-backdrop oa-dlg-back';
    el.innerHTML = '<form class="oa-dlg" role="dialog" aria-modal="true" aria-labelledby="oa-dlg-title" novalidate><h2 id="oa-dlg-title">' + esc(title) + '</h2><div class="oa-dlg-body">' + body + '</div>'
      + '<p class="oa-dlg-error" role="alert" hidden></p><div class="oa-dlg-foot"><button class="oa-btn" type="button" data-close>Cancel</button>' + (actions || '') + '</div></form>';
    document.body.appendChild(el);
    var D = { el: el, form: el.firstChild, close: function () { el.remove(); if (from && from.isConnected) from.focus(); },
      error: function (text) { var p = el.querySelector('.oa-dlg-error'); p.hidden = !text; p.textContent = text || ''; } };
    var down = null;
    el.addEventListener('mousedown', function (e) { down = e.target; });
    el.addEventListener('click', function (e) { if ((e.target === el && down === el) || e.target.closest('[data-close]')) D.close(); });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); D.close(); return; }
      if (e.key !== 'Tab') return;
      var f = Array.prototype.filter.call(el.querySelectorAll('button, input'), function (x) { return !x.disabled && x.offsetParent; });
      var edge = e.shiftKey ? f[0] : f[f.length - 1];
      if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
    });
    D.form.addEventListener('submit', function (e) { e.preventDefault(); });
    return D;
  }

  /** Ask the server; a refusal becomes an Error carrying the server's own words. */
  function ask(path, opts) {
    return H.api('/api/assist/conversations/' + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.answer || 'That didn’t work just now. Please try again.'); return j; });
    }, function (err) { throw new Error(err && err.code === 'OFFLINE_SELECTED' ? 'Offline is selected, so nothing can be changed here.' : 'The portal can’t be reached just now.'); });
  }

  /** Pick a client by name. `extra` is an optional first choice, e.g. General. */
  function pickClient(title, lede, extra, skip, choose) {
    var D = dialog(title, '<p>' + esc(lede) + '</p><input class="oa-field" type="search" placeholder="Search your clients" aria-label="Search your clients" autocomplete="off"><div class="oa-pick"></div>');
    var input = D.el.querySelector('input'); var box = D.el.querySelector('.oa-pick');
    var draw = function () {
      var list = H.state.clients.filter(function (c) { return c.ref !== skip && matches(c.name + ' ' + (c.suburb || ''), input.value); });
      var top = extra && matches(extra, input.value) ? '<button type="button" data-ref="">' + icon(ICONS.chat) + '<span>' + esc(extra) + '</span></button>' : '';
      box.innerHTML = top + list.slice(0, 100).map(function (c) { return '<button type="button" data-ref="' + esc(c.ref) + '">' + icon(ICONS.folder) + '<span>' + esc(c.name) + '</span><small>' + esc(c.suburb || '') + '</small></button>'; }).join('')
        + (list.length > 100 ? '<p>Type to find more clients.</p>' : '')
        + (!top && !list.length ? '<p>' + esc(H.state.clientsError || (input.value ? 'No client matches that.' : 'You have no clients yet.')) + '</p>' : '');
    };
    input.addEventListener('input', draw);
    D.form.addEventListener('submit', function () { var b = box.querySelector('button'); if (b && input.value.trim()) b.click(); });
    D.el.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var all = [input].concat(Array.prototype.slice.call(box.querySelectorAll('button')));
      var to = all[all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (to) { e.preventDefault(); to.focus(); }
    });
    box.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) choose(b.dataset.ref || null, D); });
    draw(); input.focus();
  }

  // ── What a chat can do ────────────────────────────────────────────────────
  function pin(c) {
    return ask(c.id, { method: 'PATCH', body: { pinned: !c.pinned_at } }).then(H.reload, function (err) { H.status(err.message, 'warn'); });
  }
  function rename(c) {
    var D = dialog('Rename chat', '<input class="oa-field" type="text" maxlength="80" aria-label="Chat name" autocomplete="off"><div class="oa-names"></div>', '<button class="oa-btn primary" type="submit">Save</button>');
    var input = D.el.querySelector('input'); var box = D.el.querySelector('.oa-names'); var save = D.el.querySelector('[type=submit]');
    var words = null; // [{ word, hide }] once the server has asked
    input.value = H.titleOf(c, c.client_ref ? (clientByRef(c.client_ref) || {}).name || '' : '', 'full').slice(0, 80); input.focus(); input.select();
    var drawWords = function (note) {
      box.innerHTML = (words && words.length ? '<p>Is any of these a person? Names are kept as codes on the server.</p>' + words.map(function (w, i) {
        return '<div class="oa-cand">' + esc(w.word) + ' <button class="oa-btn sm" type="button" data-w="' + i + '" data-v="1" aria-pressed="' + (w.hide === true) + '">A person</button><button class="oa-btn sm" type="button" data-w="' + i + '" data-v="" aria-pressed="' + (w.hide === false) + '">Not a person</button></div>';
      }).join('') : '') + (note ? '<p>' + esc(note) + '</p>' : '');
      save.disabled = !!words && words.some(function (w) { return w.hide === undefined; });
    };
    input.addEventListener('input', function () { words = null; drawWords(''); D.error(''); });
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-w]'); if (!b) return; words[+b.dataset.w].hide = !!b.dataset.v; drawWords(''); (save.disabled ? box.querySelector('[aria-pressed=false]') : save).focus(); });
    D.form.addEventListener('submit', function () {
      if (save.disabled) return;
      var title = input.value.trim(); if (!title) { D.error('Type a name for this chat.'); return; }
      var map = H.mapOf(c.id); D.error(''); save.disabled = true;
      var pickWords = function (v) { return (words || []).filter(function (w) { return w.hide === v; }).map(function (w) { return w.word; }); };
      ask(c.id + '/title', { method: 'PUT', body: { title: title, known: map.known, confirmedNames: pickWords(true), ignoredWords: (map.ignoredWords || []).concat(pickWords(false)), reviewed: !!words } }).then(function (j) {
        if (j.status === 'review') {
          words = j.words.map(function (w) { return { word: w.word }; });
          drawWords(j.listMissing ? 'Part of the practice’s name list could not be loaded, so check for names yourself.' : (j.notFound || []).length ? 'A name you marked was not found. Check the spelling.' : '');
          var first = box.querySelector('button'); (first || save).focus();
          return;
        }
        H.renamed(c, j); D.close();
      }).catch(function (err) { save.disabled = false; D.error(err.message); });
    });
  }
  function move(c, ref, D) {
    return ask(c.id + '/move', { body: { clientRef: ref, known: H.mapOf(c.id).known.map(function (k) { return { token: k.token, ref: k.ref }; }) } }).then(function () {
      if (D) D.close();
      if (ref) { var shut = read('oa.collapsed'); delete shut[ref]; delete shut.clients; write('oa.collapsed', shut); }
      H.moved(c, ref);
    }, function (err) { if (D) D.error(err.message); else H.status(err.message, 'warn'); });
  }
  function remove(c) {
    var D = dialog('Delete this chat?', '<p><b>' + esc(titleOf(c)) + '</b> will be deleted now. This can’t be undone.</p>', '<button class="oa-btn danger" type="submit">Delete</button>');
    var go = D.el.querySelector('[type=submit]'); go.focus();
    D.form.addEventListener('submit', function () {
      go.disabled = true;
      ask(c.id, { method: 'DELETE' }).then(function () { D.close(); H.deleted(c); }, function (err) { go.disabled = false; D.error(err.message); });
    });
  }
  function chatMenu(id, anchor, at) {
    var c = chatById(id); if (!c) return;
    var m = H.state.busy && id === H.state.conversationId ? { to: null, why: 'Wait for the reply to finish' } : moveChoice(c, H.state.clients, H.mapOf(id).known);
    menu(anchor, [
      { label: c.pinned_at ? 'Unpin' : 'Pin', icon: 'pin', run: function () { pin(c); } },
      { label: 'Rename', icon: 'pen', run: function () { rename(c); } },
      m.to === 'any' ? { label: 'Move to…', icon: 'move', run: function () {
        pickClient('Move chat', 'Choose a folder for “' + titleOf(c) + '”.', c.client_ref ? 'General chats' : '', c.client_ref, function (ref, D) { move(c, ref, D); });
      } } : m.to ? { label: 'Move to ' + clientByRef(m.to).name, icon: 'move', run: function () { move(c, m.to); } } : { label: 'Move to…', icon: 'move', why: m.why },
      { label: 'Delete', icon: 'bin', danger: true, run: function () { remove(c); } },
    ], at);
  }
  function folderMenu(ref, anchor, at) {
    var go = function (what) { return function () { H.start(ref, what); narrowClose(); }; };
    var empty = !(H.state.threads || []).some(function (c) { return c.client_ref === ref; }) && read('oa.folders')[ref];
    menu(anchor, [
      { label: 'New chat', icon: 'chat', run: go('') },
      { label: 'Attach a file or picture', icon: 'clip', run: go('attach') },
      { label: 'Use their client file', icon: 'file', run: go('file') },
      { label: 'Write a case note', icon: 'note', run: go('note') },
      { label: 'Draft a report', icon: 'pen', run: go('report') },
      empty && { label: 'Remove this empty folder', icon: 'x', run: function () {
        var a = read('oa.folders'); delete a[ref]; write('oa.folders', a);
        if (H.state.client && H.state.client.ref === ref && !H.state.conversationId) H.start('', ''); else render();
      } },
    ], at);
  }
  function newFolder() {
    pickClient('Add a client folder', 'Choose one of your clients. Their name stays hidden from the AI.', '', null, function (ref, D) {
      D.close(); addFolder(ref); $('oa-client-search').value = '';
      var shut = read('oa.collapsed'); delete shut[ref]; delete shut.clients; write('oa.collapsed', shut);
      H.start(ref, ''); narrowClose();
    });
  }

  // ── Showing and hiding the panel ──────────────────────────────────────────
  var narrow = function () { return !!(global.matchMedia && global.matchMedia('(max-width: 760px)').matches); };
  function drawer(on) {
    document.body.classList.toggle('oa-drawer', on);
    document.querySelector('.oa-main').inert = on;
    $('oa-menu').setAttribute('aria-expanded', String(on));
    if (on) $('oa-side-toggle').focus(); else if ($('oa-side').contains(document.activeElement)) $('oa-menu').focus();
  }
  function narrowClose() { if (document.body.classList.contains('oa-drawer')) { drawer(false); var i = $('oa-input'); if (!document.querySelector('.oa-cf-backdrop')) i.focus(); } }
  function toggleSide() {
    if (narrow()) return drawer(!document.body.classList.contains('oa-drawer'));
    var hide = !document.body.classList.contains('oa-side-hidden');
    document.body.classList.toggle('oa-side-hidden', hide);
    try { localStorage.setItem('oa.side', hide ? 'hidden' : ''); } catch (e) { /* this load only */ }
    (hide ? $('oa-menu') : $('oa-side-toggle')).focus();
  }

  // ── Events ────────────────────────────────────────────────────────────────
  function onListKey(e) {
    var b = e.target.closest('button'); if (!b) return;
    var rows = Array.prototype.slice.call($('oa-threads').querySelectorAll('.oa-sec-toggle, .oa-folder-toggle, .oa-thread, .oa-group-more, .oa-side-add'));
    var row = rows.indexOf(b) >= 0 ? b : (b.parentNode.querySelector('.oa-thread, .oa-folder-toggle, .oa-sec-toggle') || b);
    var i = rows.indexOf(row);
    var to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); if (to < 0) $('oa-client-search').focus(); else if (rows[to]) rows[to].focus(); return; }
    var key = row.dataset.toggle;
    if (key && b === row && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); setShut(key, e.key === 'ArrowLeft'); return; }
    if (e.key === 'ArrowRight' && b === row) { var next = row.parentNode.querySelector('.oa-row-btn'); if (next) { e.preventDefault(); next.focus(); } return; }
    if (e.key === 'ArrowLeft' && b !== row) { e.preventDefault(); row.focus(); return; }
    var c = row.dataset.open && chatById(row.dataset.open);
    if (c && e.key === 'F2') { e.preventDefault(); rename(c); }
    if (c && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(c); }
  }

  function init(hooks) {
    H = hooks;
    if (H.state.surface !== 'web') return;
    try { document.body.classList.toggle('oa-side-hidden', localStorage.getItem('oa.side') === 'hidden'); } catch (e) { /* shown */ }
    var mac = /^Mac|iP/.test(navigator.platform || '');
    $('oa-new').title = 'New chat (' + (mac ? '⇧⌘O' : 'Ctrl+Shift+O') + ')';
    $('oa-client-search').title = 'Search (' + (mac ? '⌘K' : 'Ctrl+K') + ')';
    $('oa-client-search').addEventListener('input', render);
    $('oa-client-search').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { var f = $('oa-threads').querySelector('button'); if (f) { e.preventDefault(); f.focus(); } }
      if (e.key === 'Escape' && this.value) { e.preventDefault(); e.stopPropagation(); this.value = ''; render(); }
    });
    $('oa-threads').addEventListener('keydown', onListKey);
    $('oa-threads').addEventListener('click', function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.dataset.open) { H.open(t.dataset.open); narrowClose(); }
      else if (t.dataset.chatMenu) chatMenu(t.dataset.chatMenu, t);
      else if (t.dataset.folderMenu) folderMenu(t.dataset.folderMenu, t);
      else if (t.dataset.toggle) setShut(t.dataset.toggle, t.getAttribute('aria-expanded') === 'true');
      else if (t.dataset.more) { showAll[t.dataset.more] = true; render(); }
      else if (t.hasAttribute('data-add-folder')) newFolder();
    });
    // Right-click, or the keyboard's menu key.
    $('oa-threads').addEventListener('contextmenu', function (e) {
      var row = e.target.closest('.oa-row'); var b = row && row.querySelector('.oa-row-btn'); if (!b) return;
      e.preventDefault();
      var at = e.clientX || e.clientY ? { left: e.clientX, top: e.clientY } : null;
      if (b.dataset.chatMenu) chatMenu(b.dataset.chatMenu, b, at); else folderMenu(b.dataset.folderMenu, b, at);
    });
    $('oa-new').addEventListener('click', function () { H.start('', ''); narrowClose(); });
    $('oa-menu').addEventListener('click', toggleSide);
    $('oa-side-toggle').addEventListener('click', toggleSide);
    $('oa-scrim').addEventListener('click', function () { drawer(false); });
    ['oa-owing', 'oa-plans'].forEach(function (id) { $(id).addEventListener('click', narrowClose); });
    document.addEventListener('mousedown', function (e) { if (open && !open.el.contains(e.target) && !open.anchor.contains(e.target)) closeMenu(); });
    $('oa-threads').addEventListener('scroll', function () { if (open && Math.abs(open.anchor.getBoundingClientRect().top - open.top) > 4) closeMenu(); });
    global.addEventListener('resize', function () { closeMenu(); if (!narrow() && document.body.classList.contains('oa-drawer')) drawer(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('oa-drawer') && !document.querySelector('.oa-cf-backdrop')) { drawer(false); return; }
      if (!(mac ? e.metaKey : e.ctrlKey) || e.altKey || document.querySelector('.oa-cf-backdrop')) return;
      var k = e.key.toLowerCase();
      if (k === 'k' && !e.shiftKey) {
        e.preventDefault();
        if (narrow() ? !document.body.classList.contains('oa-drawer') : document.body.classList.contains('oa-side-hidden')) toggleSide();
        $('oa-client-search').focus(); $('oa-client-search').select();
      } else if (k === 'o' && e.shiftKey) { e.preventDefault(); H.start('', ''); narrowClose(); }
    });
  }

  global.OpalAssistSidebar = Object.assign({ init: init, render: render }, pure);
})(typeof window !== 'undefined' ? window : globalThis);
