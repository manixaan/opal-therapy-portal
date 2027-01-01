'use strict';
/** billing/splose-origin-work.js — the pure rules (no database). */
const SO = require('../billing/splose-origin-work');

const at = (d, h, m = 0) => `2026-12-${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
const block = (id, over = {}, booking = {}) => ({ id, user_id: 'u1', origin: 'app', splose_id: null, local_date: '2026-12-14',
  start_time: at(14, 2), end_time: at(14, 3), custom_metadata: { booking: { group: 'report', kind: 'fca', clientId: '9', ...booking } }, ...over });
const imp = (id, over = {}, booking = {}) => block(id, { origin: 'splose', splose_id: 'S' + id, ...over }, booking);

describe('serviceWork', () => {
  test.each([
    [{ name: 'Assessment Report', code: '15_617_0128_1_3_RR' }, 'report'],
    [{ name: 'Case Management', code: '15_617_0128_1_3_NF' }, 'nf2f'],
    [{ name: 'Assessment Report' }, 'report'],
    [{ name: 'Telehealth Video Call (Occupational Therapy)', code: '15_617_0128_1_3' }, 'direct'],
    [{ name: 'Mystery', code: '15_617_0128_1_3' }, 'direct'],
    [{ name: 'Assessment Report', code: '15_617_0128_1_3' }, null],     // name and code disagree
    [{ name: 'Mystery (Occupational Therapy)' }, null],
    [{}, null],
  ])('%j is %s', (svc, want) => expect(SO.serviceWork(svc)).toBe(want));
  test("every one of the practice's direct services stays a session, by id alone or by name", () => {
    const known = require('../block-review').KNOWN_SPLOSE_SERVICES;
    expect(Object.keys(known).length).toBeGreaterThan(0);
    for (const id of Object.keys(known)) expect([id, SO.serviceWork({ id })]).toEqual([id, 'direct']);
  });
});

describe('holdReason', () => {
  const bare = over => ({ id: 'e', origin: 'splose', splose_id: 'S1', custom_metadata: {}, ...over });
  test('unknown service: held only when the block was made in Splose', () => {
    expect(SO.holdReason(bare(), null)).toBe('unknown');
    expect(SO.holdReason(bare({ origin: 'outlook' }), null)).toBeNull();
    expect(SO.holdReason(bare({ origin: 'app' }), null)).toBeNull();
    expect(SO.holdReason(bare({ splose_id: null }), null)).toBeNull();
  });
  test('a portal session linked to Splose, and any classified block, are never held', () => {
    const splose = { serviceByAppointment: new Map([['S1', 5]]), services: new Map([['5', { title: 'Assessment Report', code: 'x_RR' }]]) };
    expect(SO.holdReason(bare(), splose)).toBe('report');
    expect(SO.holdReason(bare({ origin: 'app' }), splose)).toBeNull();
    expect(SO.holdReason(bare({ custom_metadata: { booking: { group: 'direct' } } }), splose)).toBeNull();
  });
});

describe('findDuplicates', () => {
  const held = (...a) => SO.findDuplicates(...a).map(d => d.held.id);
  test('overlapping, or same type and length on the day: the Splose one is held', () => {
    expect(held([block('p'), imp('i')])).toEqual(['i']);
    expect(held([block('p'), imp('i', { start_time: at(14, 6), end_time: at(14, 7) })])).toEqual(['i']);
    expect(held([block('p'), imp('i', { start_time: at(14, 2, 30), end_time: at(14, 5) }, { kind: 'at-report' })])).toEqual(['i']);
  });
  test.each([
    ['another client', {}, { clientId: '10' }],
    ['another therapist', { user_id: 'u2' }, {}],
    ['another day', { local_date: '2026-12-15', start_time: at(15, 2), end_time: at(15, 3) }, {}],
    ['another kind of report later that day', { start_time: at(14, 6), end_time: at(14, 7) }, { kind: 'at-report' }],
    ['another length later that day', { start_time: at(14, 6), end_time: at(14, 8) }, {}],
    ['back to back, another length', { start_time: at(14, 3), end_time: at(14, 5) }, {}],
    ['non-face-to-face beside a report', {}, { group: 'nf2f', kind: 'case-noting' }],
  ])('not a duplicate: %s', (_n, over, bk) => expect(held([block('p'), imp('i', over, bk)])).toEqual([]));
  test('two portal blocks, or two Splose ones, are never compared', () => {
    expect(held([block('a'), block('b')])).toEqual([]);
    expect(held([imp('a'), imp('b')])).toEqual([]);
  });
  test('already on a sent invoice: the other side is held; both sent: neither', () => {
    expect(held([block('p'), imp('i')], new Set(['i|9']))).toEqual(['p']);
    expect(held([block('p'), imp('i')], new Set(['i|9', 'p|9']))).toEqual([]);
  });
  test('an answer covers that pair and client only', () => {
    const i = imp('i'); i.custom_metadata.distinctWork = { 9: ['p'] };
    expect(held([block('p'), i])).toEqual([]);
    expect(SO.findDuplicates([block('p'), block('q'), i])[0].others.map(o => o.id)).toEqual(['q']);
  });
  test('a block for several clients is compared client by client', () => {
    const c = ids => ({ group: 'nf2f', kind: 'case-noting', clientId: undefined, clients: ids.map(clientId => ({ clientId })) });
    expect(SO.findDuplicates([block('p', {}, c(['9', '10'])), imp('i', {}, c(['9', '11']))]).map(d => d.clientId)).toEqual(['9']);
  });
});

describe('the question in Needs attention', () => {
  const JS = require('fs').readFileSync(require('path').join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');
  const cut = name => { const i = JS.indexOf(name); expect(i).toBeGreaterThan(-1); return JS.slice(i, JS.indexOf('\n  }\n', i) + 4); };
  const draw = async fixTarget => {
    const issue = { id: 'x', issue_type: 'LIKELY_DUPLICATE', message: 'A <b>FCA</b> looks like the same work', client_name: 'Harper Testwell', fix_target: fixTarget };
    const host = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
    const open = new Function('state', 'esc', 'dmy', 'modal', 'window', 'document', `${cut('function qfButtons(')}\n${cut('async function openQuickFix(')}\nreturn openQuickFix;`)(
      { issueCache: { x: issue } }, esc, d => d, () => host, {}, { getElementById: () => null, querySelector: () => null });
    await open('x', host);
    return host.innerHTML;
  };
  test('one client: same work, or both real; the message is escaped', async () => {
    const h = await draw({ date: '2026-12-14' });
    expect(h).toContain('data-answer="NOT_BILLABLE"');
    expect(h).toContain('data-answer="BOTH"');
    expect(h).not.toContain('<b>FCA</b>');
  });
  test('a block for several clients cannot be marked not billable from here', async () => {
    const h = await draw({ date: '2026-12-14', severalClients: true });
    expect(h).not.toContain('data-answer="NOT_BILLABLE"');
    expect(h).toContain('data-answer="calendar"');
    expect(h).toContain('data-answer="BOTH"');
  });
  test('it opens from the list, and its answers are sent as decisions', () => {
    expect(JS).toMatch(/QUICK_FIX = \[[^\]]*'LIKELY_DUPLICATE'/);
    expect(cut('async function saveQuickFix(')).toContain("case 'TRAVEL_BLOCK_NOT_INVOICED': case 'LIKELY_DUPLICATE':");
  });
});
