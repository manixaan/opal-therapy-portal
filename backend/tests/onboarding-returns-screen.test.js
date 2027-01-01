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

async function open(change = () => {}, before = () => {}) {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="host"></div></body>', { url: 'https://portal.example.test/', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window; const held = []; const toasts = []; const srv = { record: record() };
  change(srv.record);
  w.APP_USER = { role: 'owner' }; w.portalConfirm = async () => true; w.portalPrompt = async () => 'Wrong one'; w.showToast = (m, bad) => { if (bad) toasts.push(m); };
  w.Element.prototype.scrollIntoView = () => {};
  const answer = (status, body) => ({ ok: status < 300, status, json: async () => clone(body) });
  w.fetch = (url, init = {}) => {
    if (init.method && init.method !== 'GET') return new Promise((done) => { held.push({ url, method: init.method, body: init.body && JSON.parse(init.body), done: (status = 200, body = { ok: true }) => done(answer(status, body)) }); });
    if (/returns\/status$/.test(url)) return Promise.resolve(answer(200, { ok: true, reading: 0, documents: [] }));
    if (/\/reading$/.test(url)) return Promise.resolve(answer(200, { ok: true, reading: srv.reading }));
    if (/records\/rec$/.test(url)) return Promise.resolve(answer(200, srv.record));
    return Promise.resolve(answer(200, { ok: true }));
  };
  before(w);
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
    expect([...['fix', 'check', 'wait', 'ok'].map((k) => p.d.querySelector(`#oj-sec-${k} .oj-sec-n`))].map((b) => b.textContent)).toEqual(['2', '1', '1', '1']);
    expect(p.d.getElementById('oj-sec-in-ok').hidden).toBe(true);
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

describe('verifying', () => {
  test('a document with something to settle leads with "Check it"; the rest is behind More', async () => {
    const p = await open((r) => { r.attention = r.attention.filter((a) => a.kind !== 'low_confidence'); });
    const lead = (t) => p.row(t).querySelector('.oj-doc-acts > button').textContent;
    expect(lead('Contract')).toBe('Check it');
    expect(lead('WWCC')).toBe('Verify');
    expect([...p.row('Contract').querySelectorAll('.oj-doc-acts .oj-rowmore button')].map((b) => b.textContent)).toEqual(['Verify', 'Reject', 'Re-read', 'Not this one']);
  });
  test('verifying over something outstanding names it first; going back leaves it where it was', async () => {
    const p = await open(); const asked = []; let answer = false;
    p.w.portalConfirm = async (m) => { asked.push(m); return answer; };
    p.press('Contract', 'Verify'); await wait();
    p.held[0].done(409, { error: 'x', code: 'confirm_needed', outstanding: ['No signature was found'] }); await wait(20);
    expect(asked[0]).toContain('No signature was found');
    expect([p.where('Contract'), p.held.length, p.toasts]).toEqual(['fix', 1, []]);
    answer = true;
    p.press('Contract', 'Verify'); await wait();
    p.held[1].done(409, { error: 'x', code: 'confirm_needed', outstanding: ['No signature was found'] }); await wait(20);
    expect(p.held[2].body).toEqual({ confirmed: true });
  });
  test('a register look-up is recorded with its reference', async () => {
    const p = await open((r) => { r.attention.push({ kind: 'register_check', severity: 'normal', title: 'Check', action: { type: 'verify_item', packItemId: 'wwcc', returnedDocumentId: 'b' } }); });
    p.press('WWCC', 'Checked on the register'); await wait(10);
    expect(p.held[0].body).toEqual({ registerChecked: true, reference: 'Wrong one' });
  });
});

describe('beside an open document', () => {
  const reading = () => ({ document: { id: 'b', title: 'b', textSourceLabel: '', issues: ['WWCC expiry: not read'], notes: [], signature: 'unknown', packItem: { id: 'wwcc', title: 'WWCC', verification: 'attention' }, canVerify: true },
    fields: [{ key: 'middle_name', label: 'Middle name', kind: 'text', fieldId: 'f', read: 'Q', status: 'proposed', outcome: 'conflict', canEdit: true, sources: [] }],
    missing: [{ key: 'wwcc_expiry', label: 'WWCC expiry', kind: 'date', canEdit: true }], notProvided: [] });
  test('every detail has "Not provided"; a press takes it away at once and it can be added back', async () => {
    const p = await open();
    p.srv.reading = reading();
    const el = p.d.createElement('div'); p.d.body.appendChild(el);
    p.w.DocPreview = { open: (o) => o.side.render(el) };
    p.w.OnboardingJourney.previewReturn('b'); await wait(10);
    expect(el.querySelectorAll('.oj-rd-np')).toHaveLength(2);
    el.querySelectorAll('.oj-rd-np')[1].click();
    expect(el.textContent).not.toContain('WWCC expiry: not read');
    expect(el.querySelector('.oj-rd-off').textContent).toContain('Not provided (1)');
    el.querySelector('.oj-rd-np').click();
    expect(el.querySelectorAll('.oj-rd-row')).toHaveLength(0);
    await wait(); expect(p.held).toHaveLength(1);
    expect(p.held[0].url).toMatch(/not-provided$/);
    const after = reading(); after.fields = []; after.missing = []; after.notProvided = [{ key: 'wwcc_expiry', label: 'WWCC expiry', canEdit: true }];
    p.held[0].done(200, { ok: true, reading: after }); await wait(10); p.held[1].done(200, { ok: true, reading: after }); await wait(10);
    [...el.querySelectorAll('.oj-rd-off button')][0].click();
    expect(el.querySelector('.oj-rd-off')).toBeNull();
    expect(el.textContent).toContain('WWCC expiry');
  });
});

describe('manual onboarding has no letter of offer', () => {
  const steps = (p) => [...p.d.querySelectorAll('.oj-stepper-step')].map((x) => x.textContent.trim());
  test('two steps, counted from the documents', async () => {
    const p = await open();
    expect(steps(p)).toEqual(['1Onboarding Documentation', '2Internal Induction']);
    expect(p.d.querySelector('.oj-stage-n').textContent).toBe('1');
    expect(p.d.getElementById('host').textContent).not.toMatch(/Letter of Offer/i);
  });
  test('once the documents are complete the induction opens', async () => {
    const p = await open((r) => { r.manual.held = false; r.journey.stages[1].state = 'complete'; r.journey.stages[2].state = 'active'; });
    expect(steps(p)).toEqual(['✓Onboarding Documentation', '2Internal Induction']);
    expect(p.d.querySelector('.oj-stepper-step.is-viewing').textContent).toContain('Internal Induction');
  });
  test('the portal route keeps its letter', async () => {
    const p = await open((r) => { r.manual = null; });
    expect(steps(p)).toHaveLength(3);
  });
});

describe('sections minimise, say so, and stay that way', () => {
  const act = (p, k) => p.d.querySelector(`#oj-sec-${k} .oj-sec-act`).textContent;
  test('one, all, and through a redraw', async () => {
    const p = await open();
    const shut = (k) => p.d.getElementById(`oj-sec-in-${k}`).hidden;
    p.d.querySelector('#oj-sec-fix .oj-sec-btn').click();
    expect([shut('fix'), shut('check'), act(p, 'fix'), act(p, 'check')]).toEqual([true, false, '+ Show', '– Minimise']);
    expect(p.d.querySelector('#oj-sec-fix .oj-sec-n').textContent).toBe('2'); // what is inside is still counted
    p.press('WWCC', 'Verify'); // the lists are redrawn
    expect(shut('fix')).toBe(true);
    p.d.querySelector('#oj-sec-fix .oj-sec-btn').click();
    expect(shut('fix')).toBe(false);
    const [all, none] = p.d.querySelectorAll('.oj-sec-all button');
    all.click(); expect(['fix', 'wait', 'ok'].map(shut)).toEqual([true, true, true]);
    none.click(); expect(['fix', 'wait', 'ok'].map(shut)).toEqual([false, false, false]);
  });
  test('the contract and position description are open fields, and a chosen file shows at once', async () => {
    const p = await open((r) => { r.can.assign = true; r.recordDocuments = [{ kind: 'contract', label: 'Employment contract', document: null }, { kind: 'position_description', label: 'Position description', document: null }]; });
    expect(p.d.getElementById('oj-sec-in-own').hidden).toBe(false);
    expect(p.d.querySelectorAll('.oj-own-pick input[type=file]')).toHaveLength(2);
    expect(p.d.querySelector('#oj-sec-own details')).toBeNull();
    p.w.OnboardingJourney.attachRecordDoc('contract', { files: [new p.w.File(['x'], 'Contract.pdf')], value: '' });
    expect(p.d.getElementById('oj-own-contract').textContent).toContain('Uploading Contract.pdf');
    for (let i = 0; i < 20 && !p.held.length; i += 1) await wait(10);
    p.held[0].done(400, { error: 'No' }); await wait(20);
    expect(p.d.querySelector('#oj-own-contract .oj-own-pick')).not.toBeNull();
  });
});

describe('the internal setup checklist', () => {
  const setup = (r) => {
    r.can.review = true; r.record.status = 'activated'; r.journey.stages[2].state = 'active';
    r.tasks = [['work_email', 'Create work email'], ['equipment', 'Issue equipment']].map(([code, title]) => ({ code, title, status: 'pending', detail: {}, notes: null, own: false, assigneeUserId: null, dueAt: null }));
  };
  const openSetup = async () => {
    const p = await open(setup);
    if (!p.d.querySelector('[data-oj-setup]')) { p.w.OnboardingJourney.docTab('setup'); await wait(10); }
    return { ...p, li: (c) => p.d.getElementById(`oj-task-${c}`), tick: (c) => p.d.querySelector(`#oj-task-${c} input[type=checkbox]`).click(), type: (el, v) => { el.value = v; el.dispatchEvent(new p.w.Event('input', { bubbles: true })); } };
  };
  test('two ticks in a row both show at once and both are saved, in order', async () => {
    const p = await openSetup();
    p.tick('work_email'); p.tick('equipment');
    expect(['work_email', 'equipment'].map((c) => p.li(c).className)).toEqual(['oj-task is-done', 'oj-task is-done']);
    expect(p.d.querySelector('.oj-tasks-count').textContent).toBe('2 of 2 ready');
    await wait(5); expect(p.held.map((h) => h.url.split('/tasks/')[1])).toEqual(['work_email/complete']);
    p.srv.record.tasks.forEach((t) => { t.status = 'done'; });
    const half = clone(p.srv.record); half.tasks[1].status = 'pending';
    p.held[0].done(200, half); await wait(5);
    expect(p.li('equipment').className).toBe('oj-task is-done'); // an answer from half way never undoes the second tick
    p.held[1].done(200, p.srv.record); await wait(10);
    expect(p.d.querySelectorAll('.oj-task.is-done')).toHaveLength(2);
  });
  test('a tick that is refused goes back and says why', async () => {
    const p = await openSetup();
    p.tick('work_email'); await wait(5); p.held[0].done(500, { error: 'Not saved' }); await wait(20);
    expect(p.li('work_email').className).toBe('oj-task is-open'); expect(p.toasts).toEqual(['Not saved']);
  });
  test('an item of your own shows at once, can be ticked at once, and comes back to the box if refused', async () => {
    const p = await openSetup();
    p.type(p.d.getElementById('oj-task-new'), 'Order a <b>uniform</b>');
    p.d.querySelector('.oj-task-add button').click();
    const own = [...p.d.querySelectorAll('.oj-task')].pop();
    expect(own.querySelector('.oj-task-title').textContent).toBe('Order a <b>uniform</b>');
    expect(p.d.getElementById('oj-task-new').value).toBe('');
    own.querySelector('input[type=checkbox]').click(); await wait(5);
    expect(p.held).toHaveLength(1); expect(p.held[0].body.code).toMatch(/^own_[a-z0-9]{16}$/);
    p.held[0].done(409, { error: 'Closed' }); await wait(5); p.held[1].done(404, { error: 'Gone' }); await wait(20);
    expect(p.d.querySelectorAll('.oj-task')).toHaveLength(2);
    expect(p.d.getElementById('oj-task-new').value).toBe('Order a <b>uniform</b>');
  });
  test('notes: what is being typed survives a tick, and saved notes show at once', async () => {
    const p = await openSetup();
    p.w.OnboardingJourney.openTaskNotes('equipment');
    p.type(p.d.getElementById('oj-tn-equipment'), '\nLaptop 4\nReturn the old one');
    p.tick('work_email'); await wait(5);
    p.srv.record.tasks[0].status = 'done'; p.held[0].done(200, p.srv.record); await wait(10);
    expect(p.d.getElementById('oj-tn-equipment').value).toBe('\nLaptop 4\nReturn the old one');
    p.w.OnboardingJourney.saveTaskNotes('equipment');
    expect(p.d.querySelector('[data-oj-setup]').closest('.oj-stage').querySelector('.oj-stage-n').textContent).toBe('⚙');
    expect(p.li('equipment').querySelector('.oj-task-notes p').textContent).toBe('Laptop 4\nReturn the old one');
    await wait(5); expect(p.held[1]).toMatchObject({ method: 'PUT', body: { notes: 'Laptop 4\nReturn the old one' } });
  });
});

describe('every button answers the press', () => {
  const button = (p, call) => { const b = p.d.createElement('button'); b.textContent = 'Go'; b.onclick = call; p.d.body.appendChild(b); return b; };
  test('a wheel while the server works, off when it answers, and a second press does nothing', async () => {
    const p = await open(); const b = button(p, () => p.w.OnboardingJourney.markSent());
    b.click(); await wait(5);
    expect([b.disabled, !!b.querySelector('.oj-spin'), p.held.length]).toEqual([true, true, 1]);
    b.click(); await wait(5); expect(p.held).toHaveLength(1);
    p.held[0].done(500, { error: 'No' }); await wait(10);
    expect([b.disabled, b.textContent]).toEqual([false, 'Go']);
  });
  test('no wheel while a question is being asked, nor after No', async () => {
    const p = await open(); let say; p.w.portalConfirm = () => new Promise((r) => { say = r; });
    const b = button(p, () => p.w.OnboardingJourney.repinPackage());
    b.click(); await wait(5); expect(b.disabled).toBe(false);
    say(true); await wait(5); expect(b.disabled).toBe(true);
    p.held[0].done(500, { error: 'No' }); await wait(10); expect(b.disabled).toBe(false);
    b.click(); await wait(5); say(false); await wait(5);
    expect([b.disabled, p.held.length]).toEqual([false, 1]);
  });
  test('a press while another is being saved is kept, not dropped', async () => {
    const p = await open();
    button(p, () => p.w.OnboardingJourney.repinPackage()).click(); button(p, () => p.w.OnboardingJourney.generateContract()).click();
    await wait(5); p.held[0].done(200, { ok: true }); await wait(10);
    expect(p.held.map((h) => h.url.split('/rec/')[1]).sort()).toEqual(['documents/contract/generate', 'package-version']);
  });
  test('the older onboarding screens too, and a file chosen', async () => {
    let done; const p = await open(undefined, (w) => { w.Onboarding = { submitWaive: () => new Promise((r) => { done = r; }) }; });
    const b = button(p, () => p.w.Onboarding.submitWaive());
    b.click(); await wait(5); expect(b.disabled).toBe(true); done(); await wait(5); expect(b.disabled).toBe(false);
    p.d.body.insertAdjacentHTML('beforeend', '<label id="l">Upload<input type="file"></label>');
    const l = p.d.getElementById('l'); const i = l.querySelector('input'); i.onchange = () => p.w.Onboarding.submitWaive();
    i.dispatchEvent(new p.w.Event('change', { bubbles: true })); await wait(5);
    expect([l.classList.contains('is-working'), l.querySelector('input') === i]).toEqual([true, true]);
    done(); await wait(5); expect(l.className + l.textContent).toBe('Upload');
  });
});
