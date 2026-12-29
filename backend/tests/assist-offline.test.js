'use strict';

/**
 * Opal Assist — the Offline choice. The point: once Offline is chosen, nothing
 * the person typed can leave the page, whichever part of it asks. The real
 * page scripts run in jsdom and every request that gets out is recorded.
 * Fictional text only.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONT = path.join(__dirname, '../../frontend/current');
const read = (f) => fs.readFileSync(path.join(FRONT, f), 'utf8');
const { offlineUrl, allowedWhileLocked } = require('../../frontend/current/assist-offline.js');

const MAC = { platform: 'MacIntel', maxTouchPoints: 0 };
const ON = { enabled: true, port: 4317 };
const SECRET = 'Fictional client Wattle Fernsby practised transfers.';
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });

/** The Assist page with its own scripts, in the order assist.html loads them. */
async function openPage({ nav = MAC, offline = ON, stored = null, search = '', down = false, helper = false, sw = null, safariApp = false } = {}) {
  const html = read('assist.html');
  const files = [...html.matchAll(/^ {2}<script src="\/(assist[\w-]*\.js)\?v=\d+"><\/script>$/gm)].map((m) => m[1]);
  expect(files[0]).toBe('assist-offline.js');
  expect(files[files.length - 1]).toBe('assist.js');
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ''), { url: 'https://portal.example.test/assist' + search, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const net = { down, calls: [] };
  Object.defineProperty(w.navigator, 'platform', { value: nav.platform });
  Object.defineProperty(w.navigator, 'maxTouchPoints', { value: nav.maxTouchPoints });
  if (helper) w.localStorage.setItem('oa.offlineHelper', '1');
  if (sw) Object.defineProperty(w.navigator, 'serviceWorker', { value: sw });
  if (safariApp) { Object.defineProperty(w.navigator, 'vendor', { value: 'Apple Computer, Inc.' }); w.matchMedia = () => ({ matches: true }); }
  if (stored) w.sessionStorage.setItem('oa.offline', stored);
  w.fetch = async (url, init = {}) => {
    net.calls.push({ url, method: init.method || 'GET', body: init.body || '' });
    if (net.down) throw new TypeError('Failed to fetch');
    const body = url === '/api/assist/config' ? { enabled: true, offline, maxMessageChars: 30000 }
      : url === '/api/assist/check' ? { text: JSON.parse(init.body).text, hidden: [], candidates: [], known: [], cautions: [] }
        : url === '/api/assist/chat/stream' ? { status: 'ok', answer: 'Reply.', conversationId: 'c1' }
          : { conversations: [], clients: [] };
    const res = { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body };
    res.clone = () => res;
    return res;
  };
  files.forEach((f) => w.eval(read(f)));
  await tick(20);
  const $ = (id) => w.document.getElementById(id);
  const moved = [];
  w.OpalAssistOffline.leave = (u) => moved.push(u);
  /** Enough checks with no answer to call it an outage. */
  const lose = async (times = 3) => { net.down = true; for (let i = 0; i < times; i += 1) { w.OpalAssistOffline.check(); await tick(5); } };
  return { w, net, moved, lose, $, sent: () => JSON.stringify(net.calls), close: () => w.close() };
}

describe('where offline is offered', () => {
  test('only a Mac, only when switched on, only 127.0.0.1', () => {
    expect(offlineUrl(ON, MAC)).toBe('http://127.0.0.1:4317/');
    for (const [o, n] of [
      [undefined, MAC], [{ enabled: false, port: 4317 }, MAC], [{ enabled: 'true', port: 4317 }, MAC],
      [{ enabled: true, port: 80 }, MAC], [{ enabled: true, port: '4317@evil.example' }, MAC], [{ enabled: true, port: null }, MAC],
      [ON, { platform: 'Win32', maxTouchPoints: 0 }], [ON, { platform: 'iPhone', maxTouchPoints: 5 }],
      [ON, { platform: 'MacIntel', maxTouchPoints: 5 }], // an iPad
    ]) expect(offlineUrl(o, n)).toBeNull();
  });

  test('switched off (the default): no button, and Assist works as before', async () => {
    const p = await openPage({ offline: { enabled: false, port: null } });
    expect(p.$('oa-offline-toggle').hidden).toBe(true);
    p.$('oa-input').value = 'Reword this.';
    p.$('oa-send').click(); await tick(20);
    p.$('oa-review-send').click(); await tick(20);
    expect(p.net.calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/assist/check', '/api/assist/chat/stream']);
    p.close();
  });

  test('not offered on an iPhone or inside Office', async () => {
    for (const o of [{ nav: { platform: 'iPhone', maxTouchPoints: 5 } }, { search: '?surface=mobile' }]) {
      const p = await openPage(o);
      expect(p.$('oa-offline-toggle').hidden).toBe(true);
      p.close();
    }
  });
});

describe('Offline chosen', () => {
  test('no way of sending on the page gets a request out', async () => {
    const p = await openPage();
    p.$('oa-input').value = SECRET;
    p.$('oa-offline-toggle').click();
    const before = p.net.calls.length;
    p.$('oa-send').click();
    p.$('oa-input').dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    for (const f of [
      () => p.w.fetch('/api/assist/check', { method: 'POST', body: SECRET }),
      () => p.w.fetch('/api/assist/client-file?q=' + encodeURIComponent(SECRET)),
      () => p.w.fetch('/api/assist/read-image', { method: 'POST', body: SECRET }),
      () => p.w.fetch('/health?x=' + encodeURIComponent(SECRET)),
      () => p.w.fetch('/health', { method: 'POST', body: SECRET }),
      () => p.w.fetch('http://127.0.0.1:4317/api/ask', { method: 'POST', body: SECRET }),
      () => p.w.fetch({ url: '/health' }),
    ]) await expect(f()).rejects.toMatchObject({ code: 'OFFLINE_SELECTED' });
    await tick(30);
    expect(p.net.calls.length).toBe(before);
    expect(p.sent()).not.toMatch(/Wattle/);
    expect(p.$('oa-input').value).toBe(SECRET);
    expect(p.$('oa-input').readOnly).toBe(true);
    expect(p.$('oa-status').textContent).toBe('Offline selected');
    expect(p.$('oa-offline-open').href).toBe('http://127.0.0.1:4317/');
    expect(p.$('oa-offline-open').rel).toBe('noopener noreferrer');
    p.close();
  });

  test('an open review card is dropped, so its Send can not be pressed afterwards', async () => {
    const p = await openPage();
    p.$('oa-input').value = 'Reword this.';
    p.$('oa-send').click(); await tick(20);
    expect(p.$('oa-review-send')).not.toBeNull();
    p.$('oa-offline-toggle').click();
    expect(p.$('oa-review-send')).toBeNull();
    expect(p.sent()).not.toMatch(/chat\/stream/);
    p.close();
  });

  test('a reload stays offline, and only plain reads go out while the page starts', async () => {
    const p = await openPage({ stored: '1' });
    expect(p.w.OpalAssistOffline.isLocked()).toBe(true);
    expect([...new Set(p.net.calls.map((c) => c.url))].sort()).toEqual(['/api/assist/config', '/api/auth/me']);
    p.close();
  });

  test('switched off by the practice while chosen: stays locked, offers no link, sends nothing', async () => {
    const p = await openPage({ stored: '1', offline: { enabled: false, port: null } });
    expect(p.w.OpalAssistOffline.isLocked()).toBe(true);
    expect(p.$('oa-offline-open').hidden).toBe(true);
    expect(p.$('oa-offline-text').textContent).toMatch(/isn’t available here right now/);
    expect(p.$('oa-offline-toggle').hidden).toBe(false);
    p.close();
  });

  test('going back online keeps the text and sends it only when Send is pressed', async () => {
    const p = await openPage();
    p.$('oa-input').value = SECRET;
    p.$('oa-offline-toggle').click();
    p.$('oa-offline-toggle').click(); await tick(30);
    expect(p.sent()).not.toMatch(/Wattle/);
    expect(p.$('oa-input').value).toBe(SECRET);
    expect(p.$('oa-offline-text').textContent).toMatch(/hasn’t been sent/);
    p.$('oa-send').click(); await tick(20);
    expect(p.sent()).toMatch(/Wattle/);
    p.close();
  });
});

describe('the connection drops while Online is chosen', () => {
  test('Offline is offered, never switched to, and the text stays put', async () => {
    const p = await openPage();
    p.net.down = true;
    p.$('oa-input').value = 'Reword this.';
    p.$('oa-send').click(); await tick(30);
    expect(p.$('oa-offline-title').textContent).toMatch(/can’t be reached/);
    expect(p.$('oa-offline-open').hidden).toBe(true);
    expect(p.w.OpalAssistOffline.isLocked()).toBe(false);
    expect(p.$('oa-input').value).toBe('Reword this.');
    p.close();
  });

  test('a portal that answers, even with an error, never leads to Offline', async () => {
    const p = await openPage();
    expect(await p.w.OpalAssistOffline.offer()).toBe(false);
    expect(p.$('oa-offline-card').hidden).toBe(true);
    p.close();
  });
});

describe('losing the portal on a Mac where the helper is set up', () => {
  const OFFLINE_PAGE = 'http://127.0.0.1:4317/assist';

  test('nothing in progress: this tab moves to the offline page, once, after three checks', async () => {
    const p = await openPage({ helper: true });
    await p.lose(2);
    expect(p.moved).toEqual([]);
    await p.lose(3);
    expect(p.moved).toEqual([OFFLINE_PAGE]);
    p.close();
  });

  test('one answer in between, even an error page, starts the count again', async () => {
    const p = await openPage({ helper: true });
    await p.lose(2);
    p.net.down = false; p.w.OpalAssistOffline.check(); await tick(5);
    await p.lose(2);
    expect(p.moved).toEqual([]);
    p.close();
  });

  test.each([
    ['a draft', (p) => { p.$('oa-input').value = SECRET; }],
    ['an open panel', (p) => { const d = p.w.document.createElement('div'); d.className = 'oa-cf-backdrop'; p.w.document.body.append(d); }],
    ['a document, whose last edit may not have saved', (p) => { p.w.OpalAssist._state.messages.push({ role: 'assistant', text: 'x', doc: { blocks: [] } }); }],
    ['an answer on its way', (p) => { p.w.OpalAssist._state.busy = true; }],
    ['dictation', (p) => { p.w.OpalAssistComposer.isDictating = () => true; }],
  ])('%s: this tab stays, and offers the offline page in its own tab', async (_, setUp) => {
    const p = await openPage({ helper: true });
    setUp(p);
    await p.lose();
    expect(p.moved).toEqual([]);
    const link = p.$('oa-offline-open');
    expect([link.hidden, link.href, link.target]).toEqual([false, 'http://127.0.0.1:4317/', '_blank']);
    expect(p.w.OpalAssistOffline.isLocked()).toBe(false);
    p.close();
  });

  test('the draft goes to the clipboard only on their click, never in an address or a request', async () => {
    const p = await openPage({ helper: true });
    const copied = [];
    Object.defineProperty(p.w.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } } });
    p.$('oa-input').value = SECRET;
    await p.lose();
    expect(copied).toEqual([]);
    expect(p.$('oa-offline-open').textContent).toBe('Copy my text and open Opa offline');
    p.$('oa-offline-open').addEventListener('click', (e) => e.preventDefault());
    p.$('oa-offline-open').click();
    expect(copied).toEqual([SECRET]);
    expect(p.$('oa-offline-open').href).not.toMatch(/Wattle/);
    expect(p.sent()).not.toMatch(/Wattle/);
    p.close();
  });

  test('a send that fails keeps the question, and it can be taken along', async () => {
    const p = await openPage({ helper: true });
    p.$('oa-input').value = 'Reword this.';
    p.$('oa-send').click(); await tick(20);
    p.net.down = true;
    p.$('oa-review-send').click(); await tick(30);
    await p.lose();
    expect(p.moved).toEqual([]);
    expect(p.$('oa-offline-open').textContent).toBe('Copy my text and open Opa offline');
    p.close();
  });

  test('the portal returns: says so, sends nothing', async () => {
    const p = await openPage({ helper: true });
    p.$('oa-input').value = SECRET;
    await p.lose();
    p.net.down = false; p.w.OpalAssistOffline.check(); await tick(5);
    expect(p.$('oa-offline-title').textContent).toBe('Opal Portal is back');
    expect(p.$('oa-offline-open').hidden).toBe(true);
    expect(p.$('oa-input').value).toBe(SECRET);
    expect(p.sent()).not.toMatch(/Wattle/);
    p.close();
  });

  test('never moves without the helper, when switched off, on another device, or when Offline was chosen', async () => {
    for (const o of [{}, { helper: true, offline: { enabled: false, port: null } }, { helper: true, nav: { platform: 'Win32', maxTouchPoints: 0 } },
      { helper: true, search: '?surface=mobile' }, { helper: true, stored: '1' }]) {
      const p = await openPage(o);
      await p.lose();
      expect(p.moved).toEqual([]);
      p.close();
    }
  });

  test('the helper announcing itself is remembered, and leaves the address clean', async () => {
    const p = await openPage({ search: '#opa-offline=ready' });
    expect(p.w.localStorage.getItem('oa.offlineHelper')).toBe('1');
    expect(p.w.location.href).toBe('https://portal.example.test/assist');
    await p.lose();
    expect(p.moved).toEqual([OFFLINE_PAGE]);
    p.close();
  });
});

describe('opening Assist with no connection (assist-sw.js, assist-away.js)', () => {
  const fakeWorker = () => {
    const log = []; const reg = (f) => ({ active: { scriptURL: 'https://portal.example.test' + f }, unregister: () => log.push('removed ' + f) });
    return { log, register: async (f, o) => { log.push(['added', f, o]); }, getRegistrations: async () => [reg('/assist-sw.js'), reg('/other-sw.js')] };
  };

  test('switched on: made ready, for /assist only', async () => {
    const sw = fakeWorker(); const p = await openPage({ sw });
    expect(sw.log).toEqual([['added', '/assist-sw.js', { scope: '/assist', updateViaCache: 'none' }]]);
    expect(p.w.localStorage.getItem('oa.offlinePort')).toBe('4317');
    p.close();
  });

  test('switched off, or not a Mac: taken away, and nothing else is', async () => {
    for (const o of [{ offline: { enabled: false, port: null } }, { nav: { platform: 'Win32', maxTouchPoints: 0 } }]) {
      const sw = fakeWorker(); const p = await openPage({ sw, ...o }); await tick(5);
      expect(sw.log).toEqual(['removed /assist-sw.js']);
      expect(p.w.localStorage.getItem('oa.offlinePort')).toBeNull();
      p.close();
    }
  });

  test('never inside Office', async () => {
    const sw = fakeWorker(); const p = await openPage({ sw, search: '?surface=mobile' });
    expect(sw.log).toEqual([]);
    p.close();
  });

  test('an app made with Safari learns from one click that the helper is here', async () => {
    for (const [safariApp, kept] of [[true, '1'], [false, null]]) {
      const p = await openPage({ safariApp });
      p.$('oa-offline-toggle').click();
      p.$('oa-offline-open').addEventListener('click', (e) => e.preventDefault());
      p.$('oa-offline-open').click();
      expect(p.w.localStorage.getItem('oa.offlineHelper')).toBe(kept);
      p.close();
    }
  });
});

test('only exact, bodyless reads are allowed while locked', () => {
  expect(allowedWhileLocked('/health')).toBe(true);
  expect(allowedWhileLocked('/api/assist/config', { method: 'GET' })).toBe(true);
  expect(allowedWhileLocked('/api/assist/config', { method: 'GET', body: 'x' })).toBe(false);
  expect(allowedWhileLocked('/api/assist/conversations')).toBe(false);
});

test('the lock covers fetch, so no Assist script may send any other way', () => {
  const other = /XMLHttpRequest|sendBeacon|WebSocket|EventSource|RTCPeerConnection|window\.open|global\.open\(|\.submit\(/;
  const scripts = fs.readdirSync(FRONT).filter((f) => /^assist[\w-]*\.js$/.test(f));
  expect(scripts.length).toBeGreaterThan(10);
  expect(scripts.filter((f) => other.test(read(f)))).toEqual([]);
  // Dictation is the one thing with its own connection: on this computer only, and stopped by the lock.
  expect(read('assist-composer.js')).toMatch(/processLocally !== true\) throw/);
  expect(read('assist.js')).toMatch(/if \(locked\) \{ COMPOSER\(\)\.stopDictation\(\)/);
});
