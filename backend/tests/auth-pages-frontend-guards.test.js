'use strict';

/**
 * THE SIGN-IN AND PASSWORD PAGES — two ways they could betray a user.
 *
 *  1. login.html follows ?next= after sign-in. Unchecked, that is an open
 *     redirect, and with javascript: it is script in the portal's origin.
 *  2. A password form with no method falls back to GET. If it is submitted
 *     before its script has attached a handler, the password lands in the URL
 *     — and from there in history and proxy logs.
 *
 * Each test runs the page's own shipped inline script against its own markup.
 * Only the location, the timers and the network are stand-ins. Synthetic data.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'current');
const ORIGIN = 'https://portal.example.test';

const read = (file) => fs.readFileSync(path.join(FRONTEND, file), 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));

/** The page as parsed, its script not yet run: the early-submit window. */
function load(file) {
  const dom = new JSDOM(read(file), { url: ORIGIN + '/' });
  const { document } = dom.window;

  /** Run the page's inline script; returns the navigations it makes. */
  const run = ({ search = '', fetch } = {}) => {
    const visited = [];
    const window = {
      location: { search, origin: ORIGIN, pathname: '/', replace: (to) => visited.push(to) },
      history: { replaceState() {} },
      setTimeout() {},
    };
    const source = document.querySelector('script:not([src])').textContent;
    new Function('window', 'document', 'fetch', 'sessionStorage', 'setTimeout', source)(
      window, document, fetch || (async () => ({ ok: false, status: 401, json: async () => ({}) })),
      dom.window.sessionStorage, () => 0);
    return visited;
  };
  return { dom, document, run };
}

// ── 1. ?next= ───────────────────────────────────────────────────────────────

const REJECTED = [
  'https://other-site.example',
  'http://portal.example.test/',            // same host, downgraded scheme
  'https://portal.example.test.evil.example/',
  'https://portal.example.test@evil.example/',
  'https://portal.example.test:8443/',
  '//evil.example',
  '///evil.example',
  '/\\evil.example',
  '\\\\evil.example',
  '/\t/evil.example',
  ' //evil.example',
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' java\nscript:alert(1)',
  'javascript://portal.example.test/%0aalert(1)',
  'data:text/html,<script>alert(1)</script>',
  'blob:https://portal.example.test/0000',  // .origin IS the portal's
  'http://[',
];

const ACCEPTED = [
  ['/', '/'],
  ['/opa-offline-sync.html', '/opa-offline-sync.html'],
  ['/onboarding?step=2#tax', '/onboarding?step=2#tax'],
  [ORIGIN + '/onboarding', '/onboarding'],
  ['/?back=https://other-site.example', '/?back=https://other-site.example'],
];

/** The two places login.html navigates to ?next=. */
const ENTRY_POINTS = {
  'an existing session': async (search) => {
    const visited = load('login.html').run({ search, fetch: async () => ({ ok: true }) });
    await flush();
    return visited;
  },
  'a successful sign-in': async (search) => {
    const page = load('login.html');
    const visited = page.run({
      search,
      fetch: async (url) => (url === '/api/auth/login'
        ? { ok: true, json: async () => ({ ok: true }) }
        : { ok: false }),
    });
    page.document.getElementById('email').value = 'test.user@example.test';
    page.document.getElementById('password').value = 'Synthetic-Pass-1';
    page.document.getElementById('login-btn').click();
    await flush();
    return visited;
  },
};

describe.each(Object.entries(ENTRY_POINTS))('?next= after %s', (_name, navigate) => {
  test.each(REJECTED)('%j falls back to /', async (next) => {
    expect(await navigate('?next=' + encodeURIComponent(next))).toEqual(['/']);
  });

  test.each(ACCEPTED)('%j is followed', async (next, expected) => {
    expect(await navigate('?next=' + encodeURIComponent(next))).toEqual([ORIGIN + expected]);
  });

  // These do resolve to this origin; what must hold is that they stay on it.
  test.each(['/.//evil.example', 'https:evil.example'])('%j cannot leave the site', async (next) => {
    const [to] = await navigate('?next=' + encodeURIComponent(next));
    expect(new URL(to, ORIGIN).origin).toBe(ORIGIN);
  });

  test.each(['', '?next=', '?expired=1'])('with %j it goes to the portal root', async (search) => {
    expect(await navigate(search)).toEqual([ORIGIN + '/']);
  });
});

// ── 2. Submitting before the script is ready ────────────────────────────────

const PASSWORD_FORMS = [
  ['login.html', 'login-form'],
  ['register.html', 'register-form'],
  ['reset-password.html', 'reset-form'],
  ['create-password.html', 'pw-form'],
  ['onboarding-invite.html', 'form'],
];

describe('an early submit never puts a password in the URL', () => {
  test('every page with a password form is covered below', () => {
    const found = fs.readdirSync(FRONTEND)
      .filter((f) => f.endsWith('.html') && /type=["']?password/i.test(read(f)))
      .flatMap((f) => [...new JSDOM(read(f)).window.document.forms]
        .filter((form) => form.querySelector('input[type="password"]'))
        .map((form) => [f, form.id]));
    expect(found.sort()).toEqual([...PASSWORD_FORMS].sort());
  });

  test.each(PASSWORD_FORMS)('%s: inert, and POST, until its handler is attached', (file, id) => {
    const { document, run } = load(file);
    const form = document.getElementById(id);
    const button = form.querySelector('button[type="submit"]');

    // Before the script: nothing to press, and a forced submit is not a GET.
    expect(form.method).toBe('post');
    expect(button.disabled).toBe(true);

    // The button must still be disabled at the moment the handler goes on.
    let disabledWhenAttached = null;
    const attach = form.addEventListener.bind(form);
    form.addEventListener = (type, ...rest) => {
      if (type === 'submit') disabledWhenAttached = button.disabled;
      attach(type, ...rest);
    };
    run({ search: '?token=synthetic' });
    expect(disabledWhenAttached).toBe(true);
    expect(button.disabled).toBe(false);
  });
});
