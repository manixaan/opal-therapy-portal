'use strict';

/**
 * The returned documents on an onboarding record: every press shows at once,
 * before the server has answered, and every document is in exactly one place.
 * The real page script runs in jsdom against a server that answers only when
 * told to. Made-up people and documents only.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SCRIPT = fs.readFileSync(path.join(__dirname, '../../frontend/current/onboarding-journey.js'), 'utf8');
const wait = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const clone = (x) => JSON.parse(JSON.stringify(x));

const item = (id, title, progress, more = {}) => ({ id, code: id, title, progress, status: 'included', itemKind: 'document', employeeReturns: true, required: true, group: 'attachment', canSetAside: true, file: {}, ...more });
const file = (id, packItemId, more = {}) => ({ id, title: `${id}.pdf`, fileName: `${id}.pdf`, status: 'active', packItemId, matchStatus: 'matched', signatureStatus: 'unknown', reading: false, check: null, previewKind: 'pdf', previewUrl: '/p', downloadUrl: '/x/download', ...more });

function record() {
  const can = { assign: true, review: true, verify: true };
  return {
    ok: true, can,
    record: { id: 'rec', applicantName: 'Harper Testwell', employmentType: 'full_time', status: 'documents_received', userId: 'u' },
    journey: { stage: { key: 'documentation' }, next: { actor: 'admin', label: 'Check' }, stages: [{ key: 'offer', state: 'complete', number: 1, label: 'Offer' }, { key: 'documentation', state: 'active', number: 2, label: 'Docs' }, { key: 'induction', state: 'pending', number: 3, label: 'Induction' }], adminReview: [], internalOpen: [], counts: {}, completed: [], waitingOnEmployee: [], summary: { offer: {}, documentation: { done: 0, total: 4, label: '' }, setup: { ready: 0, total: 0, label: '' }, payroll: {}, induction: { done: 0, total: 0, label: '' } } },
    route: 'portal', packageVersion: {}, activation: { ok: false, blockers: [] }, offer: { status: 'not_required', terms: {} }, offerHistory: [], tasks: [], dispatches: [], sections: [], recordDocuments: [], payroll: null, profile: null, invitation: null, releaseCheck: null,
    induction: { items: [], counts: {}, tracking: {} },
    manual: { held: true, missing: [], toCheck: [], optionalMissing: [], suppliedInPortal: [], unplaced: 1, required: 4, complete: 1 },
    pack: { can, counts: {}, email: {}, tracking: { done: 1, total: 4 }, items: [
      item('contract', 'Contract of Employment', 'received'), item('wwcc', 'WWCC clearance', 'received'),
      item('police', 'Police check', 'awaiting_return'), item('super', 'Super form', 'verified')] },
    returnedDocuments: [file('a', 'contract', { signatureStatus: 'missing' }), file('b', 'wwcc'), file('c', 'super'), file('d', null, { matchStatus: 'unrecognised' })],
    attention: [
      { kind: 'missing_signature', severity: 'high', title: 'Missing signature', action: { type: 'request_again', packItemId: 'contract', returnedDocumentId: 'a' } },
      { kind: 'low_confidence', severity: 'normal', title: 'WWCC number needs a check', action: { type: 'confirm_field', fieldId: 'f', returnedDocumentId: 'b' } },
      { kind: 'payroll_approval', severity: 'normal', title: 'Payroll information needs approval', action: { type: 'approve_payroll' } }],
  };
}

async function open(change = () => {}) {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="host"></div></body>', { url: 'https://portal.example.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window; const held = []; const toasts = []; const srv = { record: record() };
  change(srv.record);
  w.APP_USER = { role: 'owner' }; w.portalConfirm = async () => true; w.portalPrompt = async () => 'Wrong one'; w.showToast = (m, bad) => { if (bad) toasts.push(m); };
  const answer = (status, body) => ({ ok: status < 300, status, json: async () => clone(body) });
  w.fetch = (url, init = {}) => {
    if (init.method === 'POST') return new Promise((done) => { held.push({ url, done: (status = 200, body = { ok: true }) => done(answer(status, body)) }); });
    if (/returns\/status$/.test(url)) return Promise.resolve(answer(200, { ok: true, reading: 0, documents: [] }));
    if (/records\/rec$/.test(url)) return Promise.resolve(answer(200, srv.record));
    return Promise.resolve(answer(200, { ok: true }));
  };
  w.eval(SCRIPT);
  w.OnboardingJourney.render(w.document.getElementById('host'), 'record', 'rec');
  await wait(20);
  const d = w.document;
  const row = (t) => [...d.querySelectorAll('.oj-doc')].find((r) => r.querySelector('strong').textContent.startsWith(t));
  return { w, d, held, toasts, srv, row, where: (t) => { const r = row(t); return r && r.closest('.oj-sec').id.replace('oj-sec-', ''); },
    press: (t, label) => [...row(t).querySelectorAll('button')].find((b) => b.textContent.trim() === label).click() };
}

describe('each document is in one place, and each question is asked once', () => {
  test('sections, counts, and the list at the top', async () => {
    const p = await open();
    expect(['d.pdf', 'Contract', 'WWCC', 'Police', 'Super'].map(p.where)).toEqual(['fix', 'fix', 'check', 'wait', 'ok']);
    expect([...p.d.querySelectorAll('.oj-tile b')].map((b) => b.textContent)).toEqual(['2', '1', '1', '1']);
    expect(p.d.getElementById('oj-sec-ok').open).toBe(false);
    expect(p.row('Contract').textContent).toContain('No signature');
    expect(p.row('WWCC').textContent).toContain('1 detail to confirm');
    const top = p.d.getElementById('oj-attention').textContent;
    expect(top).toContain('Payroll information needs approval');
    expect(top).not.toMatch(/signature|WWCC/);
  });
});

describe('a question is never hidden', () => {
  test('once they are invited the documents sit on another tab: the top list asks until that tab is opened', async () => {
    const p = await open((r) => { r.manual.held = false; });
    expect(p.d.getElementById('oj-attention').textContent).toMatch(/Missing signature/);
    p.w.OnboardingJourney.docTab('files');
    expect(p.d.getElementById('oj-attention').textContent).not.toMatch(/Missing signature/);
    expect(p.row('Contract').textContent).toContain('No signature');
  });
});

describe('a press shows before the server answers', () => {
  test('Re-read turns into a wheel in the same spot, once', async () => {
    const p = await open();
    p.press('WWCC', 'Re-read');
    const b = p.row('WWCC').querySelector('[data-oj-reread]');
    expect([b.textContent.trim(), b.disabled, !!b.querySelector('.oj-spin')]).toEqual(['Reading…', true, true]);
    b.click(); await wait();
    expect(p.held).toHaveLength(1);
    p.held[0].done(500, { error: 'No' }); await wait(10);
    expect(p.row('WWCC').querySelector('[data-oj-reread]').textContent).toBe('Re-read');
    expect(p.toasts).toEqual(['No']);
  });

  test('Verify moves it at once, and back again if the server refuses', async () => {
    const p = await open();
    p.press('Contract', 'Verify');
    expect(p.where('Contract')).toBe('ok');
    await wait(); p.held[0].done(409, { error: 'Not yet' }); await wait(20);
    expect(p.where('Contract')).toBe('fix');
    expect(p.toasts).toEqual(['Not yet']);
  });

  test('Not this one, then another press straight after: both show, both are sent, in order', async () => {
    const p = await open();
    p.press('WWCC', 'Not this one'); await wait();
    expect(p.where('WWCC')).toBe('wait');
    expect(p.where('b.pdf')).toBe('fix');
    p.press('Contract', 'Reject'); await wait();
    expect(p.row('Contract').textContent).toContain('Wrong one');
    expect(p.held.map((h) => h.url.split('/').pop())).toEqual(['unassign']);
    p.held[0].done(); await wait(10);
    expect(p.held.map((h) => h.url.split('/').pop())).toEqual(['unassign', 'reject']);
    expect(p.where('WWCC')).toBe('wait');
    // The last answer in: the page is put right from the server.
    p.srv.record.pack.items[1].progress = 'verified'; p.srv.record.attention = [];
    p.held[1].done(); await wait(20);
    expect(p.where('WWCC')).toBe('ok');
  });

  test('a file put in its slot moves there at once', async () => {
    const p = await open();
    p.d.getElementById('oj-place-d').value = 'police';
    p.press('d.pdf', 'Place it');
    expect(p.where('Police')).toBe('check');
    expect(p.where('d.pdf')).toBeUndefined();
  });
});
