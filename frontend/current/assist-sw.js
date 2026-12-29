'use strict';

/**
 * Lets Opal Assist OPEN with no connection. A browser runs this small file
 * itself, so it is there when the portal is not.
 *
 * It does one thing: if /assist gets no answer at all, it shows a start page
 * kept on this computer (assist-away.html), which leads to the offline AI. An
 * answer of any kind, a refusal or an error page included, is passed on as is.
 *
 * It keeps only the two files below, which are the same for everyone. It never
 * keeps, reads or changes a chat, a note, a request to the portal or a reply.
 * Registered by assist-offline.js, only where offline use is switched on.
 * Changing either file below means a new CACHE name.
 */

var CACHE = 'opal-assist-away-1';
var PAGE = '/assist-away.html';
var FILES = [PAGE, '/assist-away.js?v=1'];
var WAIT_MS = 8000; // Wi-Fi with no internet behind it can hang for minutes

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n.indexOf('opal-assist-away-') === 0 && n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

function away() {
  return caches.open(CACHE).then(function (c) { return c.match(PAGE); }).then(function (r) { return r || Response.error(); });
}

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // The start page's own script. Everything else is left to the browser.
  if (url.pathname + url.search === FILES[1]) {
    e.respondWith(caches.open(CACHE).then(function (c) { return c.match(FILES[1]); }).then(function (r) { return r || fetch(e.request); }));
    return;
  }
  if (e.request.mode !== 'navigate' || url.pathname !== '/assist' || url.searchParams.has('surface')) return;
  var answer = fetch(e.request);
  // The start page has just heard from the portal, so a slow answer is worth
  // waiting for. Without this the two could send each other back and forth.
  if (url.searchParams.get('source') === 'back') { e.respondWith(answer.catch(away)); return; }
  var timer;
  var late = new Promise(function (resolve) { timer = setTimeout(function () { resolve(null); }, WAIT_MS); });
  e.respondWith(Promise.race([answer, late]).then(function (r) { clearTimeout(timer); return r || away(); }, function () { clearTimeout(timer); return away(); }));
});
