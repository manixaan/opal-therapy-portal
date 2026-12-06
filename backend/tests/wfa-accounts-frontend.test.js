'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Users & Roles frontend regressions.
 *
 * ACCOUNTS-8: a panel action whose request never gets an answer (offline,
 *   proxy reset) must restore the button and show an error toast — it used
 *   to stay disabled on "Saving…" with an unhandled rejection.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'current');
const PEOPLE_JS = fs.readFileSync(path.join(FRONT, 'people.js'), 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('ACCOUNTS-8 people panel action on a network failure', () => {
  const PERSON = {
    kind: 'user', id: '11111111-1111-4111-8111-111111111111', email: 't@x.test', name: 'Tess',
    role: 'therapist', accountStatus: 'active', isActive: true, emailVerified: true,
    therapistProfile: { exists: true }, splosePractitionerId: null, employmentType: 'full_time',
    pendingTimesheets: 0, outlook: { connected: false }, invite: null, isMe: false,
  };

  let window; let document;
  async function openPanel(fetchImpl) {
    const dom = new JSDOM('<!doctype html><body><div id="people-root"></div></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    window = dom.window; document = window.document;
    window.APP_USER = { role: 'owner', id: 'owner-1' };
    window.showToast = jest.fn();
    window.portalConfirm = jest.fn(() => Promise.resolve(true));
    window.fetch = jest.fn(fetchImpl);
    window.eval(PEOPLE_JS);
    await window.People.load();
    window.People.open(PERSON.id);
    await flush();
  }

  const listOk = (url) => {
    if (String(url).includes('/api/admin/people')) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ people: [PERSON] }) });
    }
    if (String(url).includes('/api/splose/practitioners')) {
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data: [] }) });
    }
    return Promise.reject(new TypeError('Failed to fetch'));
  };

  test.each([1, 2, 3])('Save role: button restored and an error toast shown (run %i)', async () => {
    await openPanel(listOk);
    const sel = document.getElementById('ppl-role');
    sel.value = 'admin';
    sel.dispatchEvent(new window.Event('change'));
    const btn = document.getElementById('ppl-role-save');
    btn.disabled = false;
    btn.click();
    for (let i = 0; i < 5; i++) await flush();
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Save');
    expect(window.showToast).toHaveBeenCalledWith(expect.stringMatching(/could not reach/i), true);
  });

  test.each([1, 2, 3])('Deactivate: button restored and an error toast shown (run %i)', async () => {
    await openPanel(listOk);
    const btn = document.querySelector('[data-act="deactivate"]');
    const label = btn.textContent;
    btn.click();
    for (let i = 0; i < 5; i++) await flush();
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe(label);
    expect(window.showToast).toHaveBeenCalledWith(expect.stringMatching(/could not reach/i), true);
  });
});
