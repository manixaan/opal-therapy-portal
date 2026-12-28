/**
 * Opa AI Phase 1 — shell geometry (pure helpers, node).
 * The panel must never escape the viewport, never shrink below usable
 * dimensions, and default to a sensible bottom-right position.
 */

'use strict';

const { opaClampRect, opaDefaultRect, opaOfflineUrl } = require('../../frontend/current/opa.js');

const VP = { w: 1440, h: 900 };

describe('opa panel clamping', () => {
  test('a sane rect passes through unchanged', () => {
    const r = opaClampRect({ x: 900, y: 200, w: 440, h: 640 }, VP);
    expect(r).toEqual({ x: 900, y: 200, w: 440, h: 640 });
  });

  test('cannot be dragged fully off the right edge', () => {
    const r = opaClampRect({ x: 5000, y: 200, w: 440, h: 640 }, VP);
    expect(r.x).toBeLessThanOrEqual(VP.w - 68); // header corner stays reachable
  });

  test('cannot be dragged fully off the left edge', () => {
    const r = opaClampRect({ x: -2000, y: 200, w: 440, h: 640 }, VP);
    expect(r.x + r.w).toBeGreaterThanOrEqual(60);
  });

  test('cannot be dragged above or below the viewport', () => {
    expect(opaClampRect({ x: 100, y: -500, w: 440, h: 640 }, VP).y).toBe(8);
    expect(opaClampRect({ x: 100, y: 5000, w: 440, h: 640 }, VP).y).toBeLessThanOrEqual(VP.h - 48);
  });

  test('enforces minimum usable size', () => {
    const r = opaClampRect({ x: 100, y: 100, w: 50, h: 50 }, VP);
    expect(r.w).toBeGreaterThanOrEqual(320);
    expect(r.h).toBeGreaterThanOrEqual(400);
  });

  test('cannot outgrow the viewport', () => {
    const r = opaClampRect({ x: 0, y: 0, w: 4000, h: 4000 }, VP);
    expect(r.w).toBeLessThanOrEqual(Math.floor(VP.w * 0.92));
    expect(r.h).toBeLessThanOrEqual(Math.floor(VP.h * 0.92));
  });

  test('shrunken browser window keeps a saved rect reachable', () => {
    const laptop = { w: 1280, h: 800 };
    const saved = { x: 1300, y: 850, w: 480, h: 700 };
    const r = opaClampRect(saved, laptop);
    expect(r.x).toBeLessThanOrEqual(laptop.w - 68);
    expect(r.y).toBeLessThanOrEqual(laptop.h - 48);
  });
});

describe('opa default position', () => {
  test('defaults to bottom-right with margins', () => {
    const r = opaDefaultRect(VP);
    expect(r.x + r.w).toBeLessThanOrEqual(VP.w);
    expect(r.y + r.h).toBeLessThanOrEqual(VP.h);
    expect(r.w).toBeLessThanOrEqual(448);
    expect(r.h).toBeLessThanOrEqual(640);
  });

  test('adapts to small viewports', () => {
    const small = { w: 800, h: 600 };
    const r = opaDefaultRect(small);
    expect(r.w).toBeLessThanOrEqual(Math.floor(small.w * 0.9));
    expect(r.h).toBeLessThanOrEqual(Math.floor(small.h * 0.85));
  });
});

/**
 * Send wiring — regression for the 19 Aug 2026 staging incident.
 *
 * `#opa-send` was registered as `addEventListener('click', sendMessage)`, so
 * the click Event arrived as `retryText`: truthy, it replaced the input text,
 * skipped the push-and-clear block, and JSON-serialised to {} — every
 * BUTTON-click send reached the backend as an empty message and bounced with
 * "Please send a message between 1 and 2000 characters", while Enter-key
 * sends (which call sendMessage() bare) worked. Invisible until the day AI
 * was actually enabled, because every environment answered 'unavailable'
 * before the validation ran.
 *
 * The DOM path is not executable in this node harness, so the wiring is
 * pinned at the source level — the same approach the stage-3 frontend guards
 * use.
 */
describe('opa send wiring', () => {
  const fs = require('fs');
  const path = require('path');
  const SRC = fs.readFileSync(
    path.join(__dirname, '../../frontend/current/opa.js'), 'utf8');

  test('sendMessage is never registered directly as an event listener', () => {
    // A direct registration hands the Event object to the retryText
    // parameter. Handlers must wrap: function () { sendMessage(); }
    expect(SRC).not.toMatch(/addEventListener\(\s*'[a-z]+'\s*,\s*sendMessage\s*[,)]/);
  });

  test('sendMessage refuses a non-string retryText', () => {
    // Belt to the wiring's braces: even a future direct registration cannot
    // turn an Event into the message body.
    expect(SRC).toMatch(/typeof retryText !== 'string'/);
  });

  test('the send button handler is a wrapper that passes no arguments', () => {
    expect(SRC).toMatch(/#opa-send'\)\.addEventListener\('click',\s*function \(\) \{ sendMessage\(\); \}\)/);
  });
});

describe('the offline link', () => {
  test('only a Mac, only when switched on, only 127.0.0.1', () => {
    expect(opaOfflineUrl({ enabled: true, port: 4317 }, 'MacIntel')).toBe('http://127.0.0.1:4317/');
    expect(opaOfflineUrl({ enabled: true, port: 4317 }, 'MacIntel', 5)).toBeNull(); // an iPad
    for (const [offline, platform] of [
      [undefined, 'MacIntel'],
      [{ enabled: false, port: 4317 }, 'MacIntel'],
      [{ enabled: 'true', port: 4317 }, 'MacIntel'],
      [{ enabled: true, port: 4317 }, 'Win32'],
      [{ enabled: true, port: 4317 }, 'iPhone'],
      [{ enabled: true, port: null }, 'MacIntel'],
      [{ enabled: true, port: 80 }, 'MacIntel'],
      [{ enabled: true, port: '4317@evil.example' }, 'MacIntel'],
    ]) expect(opaOfflineUrl(offline, platform)).toBeNull();
  });
});

/**
 * The page's own script, run in a browser stand-in. Offline Opa is offered
 * only when the portal gives NO answer. Any answer, however unwelcome, stays
 * with the ordinary Bedrock-backed Opa.
 */
describe('offline Opa never takes over from the portal', () => {
  const fs = require('fs');
  const path = require('path');
  const { JSDOM } = require('jsdom');
  const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/opa.js'), 'utf8');
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const answer = (status, body) => async () => ({
    ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body,
  });
  const silence = async () => { throw new TypeError('Load failed'); };

  /** Sends one message; returns what the panel shows and every address used. */
  async function send({ offline, chat, health }) {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://portal.example.test/', runScripts: 'outside-only' });
    const { window } = dom;
    const calls = [];
    Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel' });
    window.fetch = (url, opts) => {
      calls.push(url);
      if (url === '/api/opa/config') return answer(200, { enabled: true, offline })();
      if (url === '/health') return health();
      if (url.startsWith('/api/opa/chat')) return chat();
      return answer(200, {})();
    };
    window.eval(SRC);
    if (!window.document.getElementById('opa-fab')) window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await settle();
    window.document.getElementById('opa-fab').click();
    window.document.querySelector('#opa-input').value = 'Synthetic question';
    window.document.querySelector('#opa-send').click();
    await settle();
    const link = window.document.querySelector('.opa-offline');
    const result = { link: link && link.href, text: window.document.querySelector('#opa-body').textContent, calls };
    window.close();
    return result;
  }
  const ON = { enabled: true, port: 4317 };
  const UP = answer(200, {});

  test.each([
    ['an ordinary answer', answer(200, { answer: 'From Bedrock.' }), /From Bedrock\./],
    ['AI switched off', answer(200, { answer: 'Opa is switched off.' }), /switched off/],
    ['a policy refusal', answer(403, {}), /couldn't retrieve/],
    ['too many messages', answer(429, {}), /wait a moment/],
    ['a Bedrock failure', answer(503, {}), /couldn't retrieve/],
    ['an answer that broke off, with the portal still up', silence, /couldn't retrieve/],
  ])('%s: no offline link', async (_name, chat, text) => {
    const r = await send({ offline: ON, chat, health: UP });
    expect(r.link).toBeNull();
    expect(r.text).toMatch(text);
  });

  test('no answer from the portal at all: the link is offered, and carries nothing typed', async () => {
    const r = await send({ offline: ON, chat: silence, health: silence });
    expect(r.link).toBe('http://127.0.0.1:4317/');
  });

  test('switched off (the default): an outage looks exactly as it did before', async () => {
    const r = await send({ offline: { enabled: false, port: null }, chat: silence, health: silence });
    expect(r.link).toBeNull();
    expect(r.text).toMatch(/couldn't retrieve/);
    expect(r.calls).not.toContain('/health');
  });

  test('the page itself never calls the offline helper', async () => {
    const r = await send({ offline: ON, chat: silence, health: silence });
    expect(r.calls.every((u) => u.startsWith('/'))).toBe(true);
  });
});
