'use strict';

/**
 * Links this Mac so it can keep an encrypted copy of the person's Assist chats.
 * The two pages take turns in one tab (see opa-offline-sync.js for why):
 *
 *   1. here            on a click, make a one-time code, go to the helper
 *   2. helper's page   makes its own secret; returns the code and a hash of it
 *   3. here            check the code, register the hash, go to the helper
 *   4. helper's page   the person chooses a PIN
 *
 * The code is why a link sent by someone else can't register THEIR secret
 * against this account: only this tab knows it.
 */
(function () {
  var KEY = 'opaOfflineLink';
  var params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  var $ = function (id) { return document.getElementById(id); };
  function say(text, href, label) {
    $('status').textContent = text; $('next').hidden = !href;
    if (href) { $('next').href = href; $('next').textContent = label; }
  }
  function call(method, path, body) {
    return fetch('/api/assist-offline/devices' + path, { method: method, credentials: 'same-origin', cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { if (r.ok) return r.json(); throw new Error(String(r.status)); });
  }
  function failed(err) {
    if (err.message === '401') return say('Sign in first.', '/login?next=/opa-offline-link.html', 'Sign in');
    if (err.message === '403') return say('Saved chats aren’t available for your account.');
    if (err.message === '409') return say('This Mac couldn’t be linked. You may have 5 linked already: unlink one below, then try again.');
    return say('That didn’t work. Please try again.', location.pathname, 'Try again');
  }
  function helper(port, hash) { return 'http://127.0.0.1:' + port + '/chats#' + hash; }
  function when(iso) { return new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }); }

  function list(devices) {
    $('macs').hidden = !devices.length;
    $('list').replaceChildren.apply($('list'), devices.map(function (d) {
      var li = document.createElement('li'); var words = document.createElement('span'); var small = document.createElement('small'); var b = document.createElement('button');
      words.textContent = d.label || 'Mac'; small.textContent = 'Linked ' + when(d.linkedAt) + ' · last connected ' + when(d.lastSeenAt); words.append(small);
      b.type = 'button'; b.className = 'quiet'; b.textContent = 'Unlink';
      b.addEventListener('click', function () {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Unlink and delete its copy?'; return; }
        b.disabled = true;
        call('DELETE', '/' + encodeURIComponent(d.id)).then(function () { li.remove(); say('Unlinked. The copy is deleted the next time that Mac connects, or after 7 days.'); }, failed);
      });
      li.append(words, b); return li;
    }));
  }

  call('GET', '').then(function (config) {
    list(config.devices);
    if (!config.enabled) return say('Saved chats aren’t switched on for this portal.');
    if (!/^Mac/i.test(navigator.platform || '') || navigator.maxTouchPoints > 1) return say('Open this page on the Mac you want to set up.');
    if (params.has('state')) {
      var expected = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY); // good for one use
      if (!expected || params.get('state') !== expected) return say('That link has expired. Nothing was set up.', location.pathname, 'Start again');
      say('Linking this Mac…');
      return call('POST', '', { id: params.get('id'), hash: params.get('hash'), label: params.get('label') }).then(function () {
        location.replace(helper(config.port, 'pin=' + encodeURIComponent(params.get('id'))));
      });
    }
    say('This Mac needs Opal Assist Anywhere installed.');
    $('set-up').hidden = false;
    $('set-up').addEventListener('click', function () {
      var state = Array.from(crypto.getRandomValues(new Uint8Array(16))).join('-');
      sessionStorage.setItem(KEY, state);
      location.assign(helper(config.port, 'setup=' + encodeURIComponent(state)));
    });
  }).catch(failed);
}());
