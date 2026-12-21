'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Users & Roles frontend regressions.
 *
 * ACCOUNTS-8: a panel action whose request never gets an answer (offline,
 *   proxy reset) must restore the button and show an error toast — it used
 *   to stay disabled on "Saving…" with an unhandled rejection.
 * ACCOUNTS-9: the invite modal must never show the previous invite's
 *   register link when it is reopened, edited or re-submitted.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'current');
const PEOPLE_JS = fs.readFileSync(path.join(FRONT, 'people.js'), 'utf8');
const HTML = fs.readFileSync(path.join(FRONT, 'mockup_v3.html'), 'utf8');

const flush = () => new Promise((r) => setTimeout(r, 0));

function sliceFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + name);
}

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

describe('ACCOUNTS-9 invite modal never shows the previous invite link', () => {
  let document;
  function setup() {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const window = dom.window; document = window.document;
    document.body.innerHTML = `
      <div id="invite-modal-overlay" style="display:none">
        <input id="invite-email"><input id="invite-name"><select id="invite-role"><option value="therapist">t</option></select>
        <select id="invite-expires"><option value="7">7</option></select>
        <div id="invite-modal-msg"></div><button id="invite-submit-btn"></button>
        <div id="invite-link-box" style="display:none"><span id="invite-link-why"></span><input id="invite-link-url"></div>
      </div>`;
    const src = [sliceFunction(HTML, 'clearInviteLinkBox'), sliceFunction(HTML, 'showInviteModal'), sliceFunction(HTML, 'closeInviteModal')].join('\n');
    window.eval(src + '\nwindow.__invite = { showInviteModal, closeInviteModal, clearInviteLinkBox };');
    return window.__invite;
  }

  test.each([1, 2, 3])('reopening hides and clears the link box (run %i)', () => {
    const fns = setup();
    document.getElementById('invite-link-box').style.display = '';
    document.getElementById('invite-link-url').value = 'https://portal.test/register?invite=AAA';
    fns.closeInviteModal();
    fns.showInviteModal();
    expect(document.getElementById('invite-link-box').style.display).toBe('none');
    expect(document.getElementById('invite-link-url').value).toBe('');
  });

  test('editing the email and submitting both clear the link box', () => {
    expect(HTML).toMatch(/id="invite-email"[^>]*oninput="clearInviteLinkBox\(\)"/);
    const submit = sliceFunction(HTML, 'submitInvite');
    expect(submit.indexOf('clearInviteLinkBox()')).toBeGreaterThan(-1);
    expect(submit.indexOf('clearInviteLinkBox()')).toBeLessThan(submit.indexOf("fetch('/api/invites'"));
  });
});

describe('DECISION ACCOUNTS-12 the Contractor switch shows only for therapists', () => {
  const BASE = {
    kind: 'user', id: '22222222-2222-4222-8222-222222222222', email: 'p@x.test', name: 'Pat',
    role: 'therapist', accountStatus: 'active', isActive: true, emailVerified: true,
    therapistProfile: { exists: true }, splosePractitionerId: null, employmentType: 'full_time',
    pendingTimesheets: 0, outlook: { connected: false }, invite: null, isMe: false,
  };
  async function panelFor(over) {
    const person = { ...BASE, ...over };
    const dom = new JSDOM('<!doctype html><body><div id="people-root"></div></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    const window = dom.window;
    window.APP_USER = { role: 'owner', id: 'owner-1' };
    window.showToast = jest.fn();
    window.portalConfirm = jest.fn(() => Promise.resolve(true));
    window.fetch = jest.fn((url) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(
      String(url).includes('/api/admin/people') ? { people: [person] } : { data: [] }) }));
    window.eval(PEOPLE_JS);
    await window.People.load();
    window.People.open(person.id);
    await flush();
    const doc = window.document;
    return {
      contractorBtn: doc.querySelector('[data-act="employment"][data-type="contractor"]'),
      fullTimeBtn: doc.querySelector('[data-act="employment"][data-type="full_time"]'),
    };
  }

  test('an active therapist gets the Contractor button', async () => {
    const r = await panelFor({});
    expect(r.contractorBtn).not.toBeNull();
  });

  test.each(['admin', 'read_only', 'pre_employee'])('a full-time %s gets no Employment section', async (role) => {
    const r = await panelFor({ role });
    expect(r.contractorBtn).toBeNull();
    expect(r.fullTimeBtn).toBeNull();
  });

  test('a deactivated therapist gets no Contractor button', async () => {
    const r = await panelFor({ accountStatus: 'deactivated', isActive: false });
    expect(r.contractorBtn).toBeNull();
  });

  test.each(['admin', 'read_only'])('an existing %s Contractor is offered only the move to Full time', async (role) => {
    const r = await panelFor({ role, employmentType: 'contractor' });
    expect(r.contractorBtn).toBeNull();
    expect(r.fullTimeBtn).not.toBeNull();
  });
});

// ACCOUNTS-10 (owner decision 7 Dec 2026): a leaver's side panel lists their
// unreviewed case notes with Approve / Hand over / Archive; each button ends
// in a toast and a reload of the list, success or refusal.
describe('ACCOUNTS-10 leaver\'s unreviewed case notes in the people panel', () => {
  const LEAVER = {
    kind: 'user', id: '22222222-2222-4222-8222-222222222222', email: 'l@x.test', name: 'Lea',
    role: 'therapist', accountStatus: 'deactivated', isActive: false, emailVerified: true,
    therapistProfile: { exists: true }, splosePractitionerId: null, employmentType: 'full_time',
    pendingTimesheets: 0, outlook: { connected: false }, invite: null, isMe: false,
  };
  const DRAFT = { id: '33333333-3333-4333-8333-333333333333', header: { clientName: 'Cli <b>Ent</b>' }, noteBody: 'Note <script>x</script>', reviewStatus: 'review_required', createdAt: '2026-12-01T00:00:00Z' };
  const NINA = { id: '44444444-4444-4444-8444-444444444444', name: 'Nina', role: 'therapist' };
  const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

  let window; let document; let actionReply;
  async function openPanel() {
    const dom = new JSDOM('<!doctype html><body><div id="people-root"></div></body>', { runScripts: 'outside-only', url: 'http://localhost/' });
    window = dom.window; document = window.document;
    window.APP_USER = { role: 'owner', id: 'owner-1' };
    // The shell's escaper (mockup_v3.html) — people.js relies on it for every value.
    window.escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    window.showToast = jest.fn();
    window.portalConfirm = jest.fn(() => Promise.resolve(true));
    window.fetch = jest.fn((url) => {
      const u = String(url);
      if (u.includes('/api/admin/people')) return json(200, { people: [LEAVER] });
      if (u.includes('/api/splose/practitioners')) return json(200, { data: [] });
      if (u.includes('/api/admin/leaver-case-notes?userId=')) return json(200, { drafts: [DRAFT], assignees: [NINA] });
      if (u.includes('/api/admin/leaver-case-notes/')) return actionReply(u);
      return json(200, {});
    });
    window.eval(PEOPLE_JS);
    await window.People.load();
    window.People.open(LEAVER.id);
    for (let i = 0; i < 5; i++) await flush();
  }

  test('lists the draft escaped, with the eligible assignee', async () => {
    actionReply = () => json(200, { ok: true });
    await openPanel();
    const box = document.getElementById('ppl-leaver-notes');
    expect(box.textContent).toContain('Cli <b>Ent</b>');
    expect(box.querySelector('script')).toBeNull();
    expect([...box.querySelectorAll('[data-leaver-to] option')].map((o) => o.value)).toEqual(['', NINA.id]);
    expect(box.querySelector('[data-leaver-act="reassign"]').disabled).toBe(true);
  });

  test('Hand over posts toUserId and toasts success', async () => {
    actionReply = () => json(200, { caseNoteDraft: {} });
    await openPanel();
    const sel = document.querySelector('[data-leaver-to]');
    sel.value = NINA.id; sel.dispatchEvent(new window.Event('change'));
    document.querySelector('[data-leaver-act="reassign"]').click();
    for (let i = 0; i < 5; i++) await flush();
    const call = window.fetch.mock.calls.find((c) => String(c[0]).endsWith('/reassign'));
    expect(JSON.parse(call[1].body)).toEqual({ toUserId: NINA.id });
    expect(window.showToast).toHaveBeenCalledWith('Case note handed to Nina', false);
  });

  test('a refusal restores the button and shows the server message', async () => {
    actionReply = () => json(403, { error: 'This therapist is still active', code: 'author_active' });
    await openPanel();
    const btn = document.querySelector('[data-leaver-act="approve"]');
    btn.click();
    for (let i = 0; i < 5; i++) await flush();
    expect(window.showToast).toHaveBeenCalledWith('This therapist is still active', true);
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('Approve');
  });

  test('a network failure restores the button with the unknown-outcome toast', async () => {
    actionReply = () => Promise.reject(new Error('offline'));
    await openPanel();
    const btn = document.querySelector('[data-leaver-act="archive"]');
    btn.click();
    for (let i = 0; i < 5; i++) await flush();
    expect(btn.disabled).toBe(false);
    expect(window.showToast.mock.calls.pop()[1]).toBe(true);
  });
});
