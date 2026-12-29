'use strict';

/**
 * Opal Assist opened with no connection: assist-sw.js shows a start page kept
 * on the Mac, and that page leads to the offline AI and back. The real files
 * run here, in a pretend browser. No network, no real data.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const FRONT = path.join(__dirname, '../../frontend/current');
const read = (f) => fs.readFileSync(path.join(FRONT, f), 'utf8');
const ORIGIN = 'https://portal.example.test';
const tick = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });

/** The background file, with a cache and a network that can be watched. */
function worker({ network = async () => 'from the portal' } = {}) {
  const on = {}; const stores = new Map(); const asked = [];
  const pathOf = (r) => { const u = new URL(typeof r === 'string' ? r : r.url, ORIGIN); return u.pathname + u.search; };
  const open = async (n) => {
    if (!stores.has(n)) stores.set(n, new Map());
    const s = stores.get(n);
    return { addAll: async (rs) => rs.forEach((r) => s.set(pathOf(r), 'kept ' + pathOf(r))), match: async (r) => s.get(pathOf(r)) };
  };
  const self = { location: { origin: ORIGIN }, addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim: async () => {} } };
  const timers = [];
  vm.runInNewContext(read('assist-sw.js'), {
    self, URL, Promise, Response: { error: () => 'browser error' },
    Request: function Request(u) { this.url = ORIGIN + u; },
    caches: { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch: (r) => { asked.push(pathOf(r)); return network(r); },
    setTimeout: (f) => timers.push(f), clearTimeout() {},
  });
  const life = (k) => { let p; on[k]({ waitUntil: (x) => { p = x; } }); return p; };
  /** undefined means "left to the browser". */
  const get = (p, { mode = 'navigate', method = 'GET', origin = ORIGIN } = {}) => { let p2; on.fetch({ request: { url: origin + p, mode, method }, respondWith: (x) => { p2 = x; } }); return p2; };
  return { life, get, stores, asked, timers };
}

describe('the background file', () => {
  const down = async () => { throw new TypeError('Failed to fetch'); };

  test('keeps only the start page and its script, and drops its own older copy', async () => {
    const w = worker();
    w.stores.set('opal-assist-away-0', new Map()); w.stores.set('someone-elses', new Map());
    await w.life('install'); await w.life('activate');
    expect([...w.stores.keys()].sort()).toEqual(['opal-assist-away-1', 'someone-elses']);
    expect([...w.stores.get('opal-assist-away-1').keys()]).toEqual(['/assist-away.html', '/assist-away.js?v=1']);
    // The page asks for exactly the script that is kept.
    expect(read('assist-away.html')).toContain('<script src="/assist-away.js?v=1"></script>');
  });

  test('the start page depends on nothing that is not kept, and the font can not hold it up', () => {
    const page = read('assist-away.html');
    expect([...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1])).toEqual(['/assist-away.js?v=1']);
    expect(page.indexOf('rel="stylesheet"')).toBeGreaterThan(page.indexOf('</script>'));
  });

  test('online, Assist comes from the portal, whatever the answer', async () => {
    for (const answer of ['page', 'sign-in redirect', 'error 503']) {
      const w = worker({ network: async () => answer }); await w.life('install');
      expect(await w.get('/assist?source=app')).toBe(answer);
    }
  });

  test('no answer: the start page. Nothing kept yet: the browser’s own error', async () => {
    const w = worker({ network: down });
    expect(await w.get('/assist')).toBe('browser error');
    await w.life('install');
    expect(await w.get('/assist?source=app')).toBe('kept /assist-away.html');
  });

  test('a hanging connection gives the start page, but not to someone it has just sent back', async () => {
    const w = worker({ network: () => new Promise(() => {}) }); await w.life('install');
    const p = w.get('/assist'); w.timers.forEach((f) => f());
    expect(await p).toBe('kept /assist-away.html');
    const n = w.timers.length; w.get('/assist?source=back');
    expect(w.timers.length).toBe(n);
  });

  test('requests, Office panes, other pages and other sites are never touched', async () => {
    const w = worker({ network: down }); await w.life('install');
    const before = w.asked.length;
    for (const [p, o] of [['/api/assist/chat/stream', { mode: 'cors', method: 'POST' }], ['/api/assist/conversations', { mode: 'cors' }], ['/health', { mode: 'cors' }],
      ['/assist', { method: 'POST' }], ['/assist', { mode: 'cors' }], ['/assist?surface=word'], ['/assist.html'], ['/login'], ['/'], ['/assist', { origin: 'https://elsewhere.example' }]]) {
      expect(w.get(p, o)).toBeUndefined();
    }
    expect(w.asked.length).toBe(before);
  });
});

/** The start page in jsdom. */
async function startPage({ port = '4317', helper = true, tried = false, up = false, nav = {}, standalone = false } = {}) {
  const dom = new JSDOM(read('assist-away.html').replace(/<script[\s\S]*?<\/script>/g, ''), { url: ORIGIN + '/assist', runScripts: 'outside-only' });
  const w = dom.window; const net = { up, calls: [] };
  for (const [k, v] of Object.entries({ platform: 'MacIntel', maxTouchPoints: 0, vendor: 'Google Inc.', ...nav })) Object.defineProperty(w.navigator, k, { value: v });
  w.matchMedia = () => ({ matches: standalone });
  if (port) w.localStorage.setItem('oa.offlinePort', port);
  if (helper) w.localStorage.setItem('oa.offlineHelper', '1');
  if (tried) w.sessionStorage.setItem('oa.awayTried', '1');
  w.fetch = async (u, o) => { net.calls.push([u, o.method, o.body]); if (!net.up) throw new TypeError('Failed to fetch'); return { status: 503 }; };
  const moved = [];
  // Set before the first check can finish.
  w.eval(read('assist-away.js')); w.OpalAssistAway.leave = (u, r) => moved.push([u, r]);
  await tick();
  const $ = (id) => w.document.getElementById(id);
  return { w, net, moved, $, text: () => $('away-status').textContent, close: () => w.close() };
}
const HELPER_PAGE = 'http://127.0.0.1:4317/assist';

describe('the start page', () => {
  test('goes to the offline AI once, and asks the portal only /health', async () => {
    const p = await startPage();
    expect(p.moved).toEqual([[HELPER_PAGE, false]]);
    await p.w.OpalAssistAway.look(); await tick();
    expect(p.moved.length).toBe(1);
    expect(p.net.calls).toEqual([['/health', undefined, undefined], ['/health', undefined, undefined]]);
    p.close();
  });

  test('coming Back to it does not bounce: it waits with a button', async () => {
    const p = await startPage({ tried: true });
    expect(p.moved).toEqual([]);
    expect([p.$('away-open').hidden, p.$('away-open').href]).toEqual([false, HELPER_PAGE]);
    p.close();
  });

  test('any answer from the portal leads back to Assist, ready for the next outage', async () => {
    const p = await startPage({ tried: true });
    p.net.up = true; await p.w.OpalAssistAway.look();
    expect(p.moved).toEqual([['/assist?source=back', true]]);
    expect(p.w.sessionStorage.getItem('oa.awayTried')).toBeNull();
    p.close();
  });

  test('not offered: switched off by the practice, a bad port, not a Mac, an iPad', async () => {
    for (const o of [{ port: null }, { port: '80' }, { port: '4317@evil.example' }, { port: '99999' }, { nav: { platform: 'Win32' } }, { nav: { maxTouchPoints: 5 } }]) {
      const p = await startPage(o);
      expect(p.moved).toEqual([]);
      expect(p.$('away-open').hidden).toBe(true);
      expect(p.text()).toMatch(/has to wait/);
      p.close();
    }
  });

  test('an app made with Safari: one click, then automatic, and it can be undone', async () => {
    const o = { helper: false, standalone: true, nav: { vendor: 'Apple Computer, Inc.' } };
    const p = await startPage(o);
    expect(p.moved).toEqual([]);
    p.$('away-open').addEventListener('click', (e) => e.preventDefault());
    p.$('away-open').click();
    expect(p.w.localStorage.getItem('oa.offlineHelper')).toBe('1');
    expect(p.$('away-stop').hidden).toBe(false);
    p.$('away-stop').click();
    expect(p.w.localStorage.getItem('oa.offlineHelper')).toBeNull();
    p.close();
  });

  test('elsewhere a click proves nothing, so it is not remembered', async () => {
    const p = await startPage({ helper: false });
    p.$('away-open').addEventListener('click', (e) => e.preventDefault());
    p.$('away-open').click();
    expect(p.w.localStorage.getItem('oa.offlineHelper')).toBeNull();
    p.close();
  });
});
