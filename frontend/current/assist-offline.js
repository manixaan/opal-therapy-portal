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
 * The page never changes mode by itself: a failed send only OFFERS Offline,
 * and getting the connection back does not switch to Online. Nothing typed
 * here is passed to the offline page either.
 *
 * Loaded before every other Assist script so the lock is in place first.
 */
(function (global) {
  'use strict';

  var SAFE = ['/health', '/api/assist/config', '/api/auth/me'];
  var KEY = 'oa.offline'; // this tab only; survives a reload, so a reload can't quietly go back online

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
    link.hidden = !(locked && url);
    if (locked && url) link.href = url; else link.removeAttribute('href');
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
    render();
  }

  /** A send failed. If the portal gives no answer at all, offer Offline. An error or a refusal is an answer. */
  function offer() {
    if (!url || locked) return Promise.resolve(false);
    return send.call(global, '/health', { cache: 'no-store' }).then(function () { return false; }, function () {
      if (locked) return false;
      render('Your text hasn’t been moved anywhere. Try again when the connection is back, or press Use offline to work with the small AI on this Mac.');
      return true;
    });
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('#oa-offline-toggle') : null;
    if (t) choose(!locked);
  });

  global.OpalAssistOffline = {
    isLocked: function () { return locked; },
    attach: function (hooks) { page = hooks; render(); },
    configure: configure, choose: choose, offer: offer,
    dismiss: function () { if (!locked) render(); },
  };
})(typeof window !== 'undefined' ? window : globalThis);
