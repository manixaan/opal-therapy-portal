/**
 * The page Opal Assist opens to with no connection (assist-sw.js). It goes on
 * to the offline AI on this Mac, and back to Assist once the portal answers.
 *
 * It holds nothing and sends nothing. It reads two notes assist-offline.js left
 * in this browser while online: the helper's port, there only while the
 * practice allows offline use, and whether this Mac has the helper. Whether the
 * AI may answer, the PIN and the review before sending are the helper's.
 */
(function (global) {
  'use strict';

  var PORT = 'oa.offlinePort'; var HELPER = 'oa.offlineHelper'; var TRIED = 'oa.awayTried';
  var CHECK_MS = 3000; var TIMEOUT_MS = 5000; var STILL_HERE_MS = 2500;
  var $ = function (id) { return document.getElementById(id); };
  function get(store, key) { try { return global[store].getItem(key); } catch (e) { return null; } }
  function set(store, key, value) { try { if (value === null) global[store].removeItem(key); else global[store].setItem(key, value); } catch (e) { /* storage blocked */ } }

  /** Only a Mac, only a plain port number, only 127.0.0.1, as in assist-offline.js. */
  function helperUrl() {
    var nav = global.navigator; var port = get('localStorage', PORT);
    if (!/^Mac/i.test(String(nav.platform || '')) || nav.maxTouchPoints > 1 || !/^\d{4,5}$/.test(port || '') || +port < 1024 || +port > 65535) return null;
    return 'http://127.0.0.1:' + port + '/assist';
  }
  // Replaced in tests: jsdom cannot leave the page.
  function go(to, instead) { (global.OpalAssistAway.leave || function (u, r) { if (r) global.location.replace(u); else global.location.assign(u); })(to, instead); }

  function show(text) {
    var url = helperUrl();
    if ($('away-status').textContent !== text) $('away-status').textContent = text;
    $('away-open').hidden = !url;
    if (url) $('away-open').href = url; else $('away-open').removeAttribute('href');
    $('away-stop').hidden = !url || get('localStorage', HELPER) !== '1';
  }

  var GONE = 'The portal can’t be reached.';
  function away() {
    var url = helperUrl();
    if (!url) return show(GONE + ' The offline AI hasn’t been set up in this app, so Opal Assist has to wait for the connection.');
    // Once per outage and window: if the helper isn't there, Back must not lead straight to it again.
    if (get('localStorage', HELPER) !== '1' || get('sessionStorage', TRIED) === '1') return show(GONE + ' You can carry on with the smaller AI on this Mac.');
    set('sessionStorage', TRIED, '1');
    show(GONE + ' Opening the offline AI…');
    // An app made with Safari hands the page to the browser and stays here.
    setTimeout(function () { show('The offline AI opens in your browser. If you can’t see it, press the button.'); }, STILL_HERE_MS);
    return go(url, false);
  }

  var shown = false; var busy = false; var timer = null;
  function look() {
    if (busy) return Promise.resolve();
    busy = true; clearTimeout(timer);
    var ctrl = new global.AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    return global.fetch('/health', { cache: 'no-store', signal: ctrl.signal }).then(function () { return true; }, function () { return false; }).then(function (up) {
      clearTimeout(t); busy = false;
      if (up) { set('sessionStorage', TRIED, null); go('/assist?source=back', true); return; }
      if (!shown) { shown = true; away(); }
      timer = setTimeout(look, CHECK_MS);
    });
  }

  $('away-open').addEventListener('click', function () {
    // In an app made with Safari nothing else can tell us the helper is here:
    // it keeps its own storage. Their click does, so next time is automatic.
    if (global.OpalAssistAway.ownStorage()) { set('localStorage', HELPER, '1'); set('sessionStorage', TRIED, '1'); show($('away-status').textContent); }
  });
  $('away-stop').addEventListener('click', function () { set('localStorage', HELPER, null); show(GONE + ' Opal Assist won’t open the offline AI by itself until you choose it again.'); });
  global.addEventListener('online', look);
  global.OpalAssistAway = {
    look: look, leave: null,
    ownStorage: function () { return /^Apple/.test(global.navigator.vendor || '') && !!global.matchMedia && global.matchMedia('(display-mode: standalone)').matches; },
  };
  look();
})(window);
