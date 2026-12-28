'use strict';

/**
 * Carries offline-use records from this Mac to the portal, using the person's
 * own signed-in session. The two pages take turns in one tab, because Safari
 * blocks a secure page from calling a program on the same Mac:
 *
 *   1. here            make a one-time code, go to the helper's page
 *   2. helper's page   come back with the code and the waiting records
 *   3. here            check the code, save the records, go to the helper
 *   4. helper's page   delete the saved copies
 *
 * The one-time code is why another website cannot push made-up records
 * through someone's session: it cannot know the code. If any step fails, the
 * Mac still has its copies and tries again later.
 */
(function () {
  var KEY = 'opaOfflineSync';
  var params = new URLSearchParams(location.hash.slice(1));
  // Out of the address bar and this history entry straight away.
  history.replaceState(null, '', location.pathname);

  function say(text, href, label) {
    document.getElementById('status').textContent = text;
    var a = document.getElementById('next');
    a.hidden = !href;
    if (href) { a.href = href; a.textContent = label; }
  }

  function call(path, options) {
    return fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options)).then(function (r) {
      if (r.ok) return r.json();
      throw new Error(String(r.status));
    });
  }

  function failed(err) {
    if (err.message === '401') {
      return say('Sign in to send the records. They are safe on this Mac until then.', '/login?next=/opa-offline-sync.html', 'Sign in');
    }
    if (err.message === '403') return say('Your account can’t send these records. They are still on this Mac. Please tell your administrator.');
    return say('The records couldn’t be sent. They are still on this Mac and will be tried again later.', location.pathname, 'Try again');
  }

  function helperUrl(port) { return 'http://127.0.0.1:' + port + '/sync'; }

  call('/api/opa/offline-usage/helper').then(function (config) {
    if (!config.port) return say('Opa offline isn’t set up correctly. Please tell your administrator.');

    if (!params.has('state')) {
      var state = crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16))).join('-');
      sessionStorage.setItem(KEY, state);
      return location.replace(helperUrl(config.port) + '#state=' + encodeURIComponent(state));
    }

    var expected = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY); // good for one use
    if (!expected || params.get('state') !== expected) {
      return say('That link has expired. Nothing was sent.', location.pathname, 'Start again');
    }
    var records = JSON.parse(params.get('records'));
    return call('/api/opa/offline-usage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ records: records }),
    }).then(function () {
      location.replace(helperUrl(config.port) + '#saved=' + encodeURIComponent(params.get('batch')));
    });
  }).catch(failed);
}());
