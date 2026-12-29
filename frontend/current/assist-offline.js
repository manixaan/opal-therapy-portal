/**
 * OPAL ASSIST — the "Offline" choice.
 *
 * Two different things, kept apart on purpose:
 *   Online   this page → the portal → the practice's approved AI service.
 *   Offline  a small model on THIS Mac, in its own page at 127.0.0.1
 *            (offline-assist/). It opens only while the portal can't be reached.
 *
 * Choosing Offline LOCKS this page. While locked, every request it could make
 * is refused here, whichever panel, timer or retry asks, except the few in
 * SAFE, which are plain reads that carry nothing the person typed. So text
 * can't reach the portal or the AI service by accident.
 *
 * Losing the portal is handled by itself, on a Mac where the helper has been
 * set up (it says so by opening /assist#opa-offline=ready):
 *   nothing in progress   this tab moves to the offline page, and that page
 *                         moves back once the portal has returned
 *   anything in progress  this tab stays put, so nothing is lost, and offers
 *                         the offline page in a tab of its own
 * Opened with no connection at all, Assist can't load, so assist-sw.js shows a
 * start page kept on this Mac (assist-away.html) that leads to the same place.
 *
 * Text is never passed across: the person copies it. The lock is separate, and
 * is only ever set or lifted by the person.
 *
 * Loaded before every other Assist script so the lock is in place first.
 */
(function (global) {
  'use strict';

  var SAFE = ['/health', '/api/assist/config', '/api/auth/me'];
  var KEY = 'oa.offline'; // this tab only; survives a reload, so a reload can't quietly go back online
  var HELPER = 'oa.offlineHelper'; // this browser: the helper has been here, so it is set up on this Mac
  var PORT = 'oa.offlinePort'; // for assist-away.js, which can't ask the portal
  var STILL_HERE_MS = 2500;
  var CHECK_MS = 20000; var RECHECK_MS = 2000; var TIMEOUT_MS = 5000; var FAILS = 3;

  /** Only a Mac (an iPad also calls itself one, but has a touch screen), only a whole-number port, only 127.0.0.1. */
  function offlineUrl(offline, nav) {
    if (!offline || offline.enabled !== true || !nav || !/^Mac/i.test(String(nav.platform || '')) || nav.maxTouchPoints > 1) return null;
    var port = offline.port;
    if (typeof port !== 'number' || port % 1 !== 0 || port < 1024 || port > 65535) return null;
    return 'http://127.0.0.1:' + port + '/';
  }

  /** May this request go out while Offline is chosen? Exact paths, reads only, no body. */
  function allowedWhileLocked(input, init) {
    if (typeof input !== 'string') return false;
    init = init || {};
    return String(init.method || 'GET').toUpperCase() === 'GET' && init.body == null && SAFE.indexOf(input) >= 0;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { offlineUrl: offlineUrl, allowedWhileLocked: allowedWhileLocked };
  if (!global.document) return;

  var web = !new URLSearchParams(global.location.search).get('surface');
  var locked = false;
  try { locked = web && global.sessionStorage.getItem(KEY) === '1'; } catch (e) { /* storage blocked */ }
  var url = null;
  var configured = false; // has the portal told us whether offline is offered?
  var page = null;        // hooks from assist.js
  var fails = 0;          // checks in a row with no answer at all
  var down = false;       // enough of them to call it an outage
  var timer = null; var checking = false;
  if (web && global.location.hash === '#opa-offline=ready') {
    try { global.localStorage.setItem(HELPER, '1'); } catch (e) { /* no automatic move */ }
    global.history.replaceState(null, '', global.location.pathname + global.location.search);
  }
  function helperHere() { try { return global.localStorage.getItem(HELPER) === '1'; } catch (e) { return false; } }

  /** An app made with Safari keeps its own storage, so the helper can't leave word there. */
  function ownStorage() { return /^Apple/.test(global.navigator.vendor || '') && !!global.matchMedia && global.matchMedia('(display-mode: standalone)').matches; }

  /** So Assist can open with no connection. Taken away again when the practice switches offline off. */
  function keepStartPage() {
    try { if (url) global.localStorage.setItem(PORT, String(new URL(url).port)); else global.localStorage.removeItem(PORT); } catch (e) { /* storage blocked */ }
    var sw = global.navigator.serviceWorker;
    if (!sw) return;
    if (url) { sw.register('/assist-sw.js', { scope: '/assist', updateViaCache: 'none' }).catch(function () { /* online use is unaffected */ }); return; }
    sw.getRegistrations().then(function (all) {
      all.forEach(function (r) { var w = r.active || r.waiting || r.installing; if (w && new URL(w.scriptURL).pathname === '/assist-sw.js') r.unregister(); });
    }).catch(function () { /* nothing to remove */ });
  }

  var send = global.fetch;
  global.fetch = function (input, init) {
    if (locked && !allowedWhileLocked(input, init)) {
      var err = new Error('Offline is selected, so nothing was sent.');
      err.code = 'OFFLINE_SELECTED';
      return Promise.reject(err);
    }
    return send.call(global, input, init);
  };

  var $ = function (id) { return document.getElementById(id); };

  function render(note) {
    var toggle = $('oa-offline-toggle'); var card = $('oa-offline-card');
    if (!toggle || !card) return;
    toggle.hidden = !url && !locked;
    toggle.textContent = locked ? 'Use online' : 'Use offline';
    toggle.title = locked ? 'Go back to Opal Assist, which works through the portal' : 'Stop this page sending anything, and use the small AI on this Mac';
    document.body.classList.toggle('oa-offline', locked);
    $('oa-input').readOnly = locked;
    card.hidden = !locked && !note;
    if (card.hidden) return;
    $('oa-offline-title').textContent = locked ? 'Offline is selected' : 'Opal Portal can’t be reached';
    $('oa-offline-text').textContent = note || (url
      ? 'This page won’t send anything you’ve typed. Opa offline opens in its own tab and runs on this Mac. It only works while the portal can’t be reached, and it’s a smaller AI, so check every line.'
      : configured ? 'This page won’t send anything you’ve typed. Opa offline isn’t available here right now. Choose Use online to go back to Opal Assist.'
        : 'This page won’t send anything you’ve typed.');
    var link = $('oa-offline-open');
    var offer = !!url && (locked || (down && helperHere()));
    link.hidden = !offer;
    if (offer) link.href = url; else link.removeAttribute('href');
    link.textContent = down && !locked && draft() ? 'Copy my text and open Opa offline' : 'Open Opa offline';
  }

  function choose(offline) {
    if (offline === locked) return;
    if (offline && (!url || (page && page.isBusy()))) return;
    locked = offline;
    try { if (locked) global.sessionStorage.setItem(KEY, '1'); else global.sessionStorage.removeItem(KEY); } catch (e) { /* this load only */ }
    render(!locked && $('oa-input').value.trim() ? 'You’re back online. Your text is still in the box and hasn’t been sent. It goes to the portal only if you press Send.' : '');
    if (!locked) $('oa-offline-title').textContent = 'Online is selected';
    if (page) page.onChange(locked);
  }

  /** The portal's answer about offline use. Never unlocks: only the person does that. */
  function configure(offline) {
    configured = true;
    url = web ? offlineUrl(offline, global.navigator) : null;
    if (web) keepStartPage();
    render();
    plan(CHECK_MS);
  }

  function draft() { return page && page.draft ? page.draft() : ''; }

  /** One plain question to the portal. Any answer, even an error, means it is there. */
  function reachable() {
    var ctrl = new global.AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    return send.call(global, '/health', { cache: 'no-store', signal: ctrl.signal })
      .then(function () { return true; }, function () { return false; })
      .then(function (ok) { clearTimeout(t); return ok; });
  }

  function plan(ms) {
    clearTimeout(timer); timer = null;
    if (url && helperHere()) timer = setTimeout(look, ms);
  }

  function look() {
    clearTimeout(timer); timer = null;
    if (checking || !url || !helperHere()) return;
    // A tab nobody is looking at must not move, nor keep asking.
    if (document.visibilityState === 'hidden') return;
    checking = true;
    reachable().then(function (ok) {
      checking = false;
      fails = ok ? 0 : fails + 1;
      if (ok && down) {
        down = false;
        if (!locked) { render('Your text is still here and hasn’t been sent. Press Send when you’re ready.'); $('oa-offline-title').textContent = 'Opal Portal is back'; }
      } else if (!down && fails >= FAILS) { down = true; swap(); }
      plan(fails ? RECHECK_MS : CHECK_MS);
    });
  }

  /** The outage is real. Locked means the person already chose, so leave them be. */
  function swap() {
    if (locked) return;
    if (page && page.isIdle && page.isIdle()) {
      // An app made with Safari hands the page to the browser and stays here.
      setTimeout(function () { if (down && !locked) render('The offline AI opens in your browser. If you can’t see it, press the button. This page is ready again when the connection returns.'); }, STILL_HERE_MS);
      go(url + 'assist'); return;
    }
    render('Nothing here has been lost or sent. Opa offline is a smaller AI that runs on this Mac. It opens in its own tab, so this page stays as it is.');
  }
  // Replaced in tests: jsdom cannot leave the page.
  function go(to) { (global.OpalAssistOffline.leave || function (u) { global.location.assign(u); })(to); }

  /** A send failed. If the portal gives no answer at all, offer Offline. An error or a refusal is an answer. */
  function offer() {
    if (!url || locked) return Promise.resolve(false);
    if (helperHere()) { look(); return Promise.resolve(true); }
    return send.call(global, '/health', { cache: 'no-store' }).then(function () { return false; }, function () {
      if (locked) return false;
      render('Your text hasn’t been moved anywhere. Try again when the connection is back, or press Use offline to work with the small AI on this Mac.');
      return true;
    });
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('#oa-offline-toggle') : null;
    if (t) { choose(!locked); return; }
    var open = e.target.closest ? e.target.closest('#oa-offline-open') : null;
    if (open && ownStorage()) { try { global.localStorage.setItem(HELPER, '1'); } catch (err) { /* no automatic move */ } }
    // Copied by their own click, never handed over by the page.
    if (open && !locked && draft() && global.navigator.clipboard) global.navigator.clipboard.writeText(draft()).catch(function () {});
  });
  global.addEventListener('offline', look);
  global.addEventListener('online', look);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { fails = 0; look(); } });

  global.OpalAssistOffline = {
    isLocked: function () { return locked; },
    attach: function (hooks) { page = hooks; render(); },
    configure: configure, choose: choose, offer: offer,
    dismiss: function () { if (!locked) render(); },
    check: look, leave: null,
  };
})(typeof window !== 'undefined' ? window : globalThis);
