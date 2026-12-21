'use strict';

// Pure rules of billing/splose-billing-source.js (no database, no Splose).
const SB = require('../billing/splose-billing-source');

const PD = require('../billing/payer-directory');
const PM = { id: 1, type: 'Plan manager', name: 'NDSP', email: 'invoices@ndsp.com.au' };
const PM_DUP = { id: 4, type: 'Plan manager', name: 'N.D.S.P ', email: null };
const MUM = { id: 2, type: 'Mother', name: 'Jo Parent', email: 'jo@parent.test' };
const ME = { id: 3, type: 'Client', name: 'Sam Self', email: 'not-an-email' };
const inv = (id, n, contactId, issueDate, extra = {}) => ({ id, invoiceNumber: n, patientId: 9, contactId, issueDate, ...extra });

describe('fund management', () => {
  test.each([['Plan-managed', 'PLAN_MANAGED'], ['Self-managed', 'SELF_MANAGED'], ['NDIA-managed', 'NDIA_MANAGED'],
    ['Agency managed', 'NDIA_MANAGED'], ['', null], [null, null], ['Something else', null]])('%s → %s', (f, out) => {
    expect(SB.managementFromFund(f)).toBe(out);
  });
});

describe('payer directory from Splose invoices', () => {
  test('same type + name is one payer, whatever the spelling; email from the most recent invoiced contact', () => {
    const { payers, records } = PD.buildFromSplose(
      [inv(1, 'INV-1', 4, '2026-01-01'), inv(2, 'INV-2', 1, '2026-05-01'), inv(3, 'INV-3', 2, '2026-09-01', { isArchived: true }),
        inv(4, 'INV-4', null, '2026-09-02'), inv(5, 'INV-5', 99, '2026-09-03')], [PM, PM_DUP, MUM]);
    expect([...payers.values()].map(p => [p.type, p.nameKey, p.email, p.invoiceCount, [...p.contactIds].sort()]))
      .toEqual([['PLAN_MANAGER', 'ndsp', 'invoices@ndsp.com.au', 2, ['1', '4']]]);   // Jo's only invoice is archived: not a payer
    expect(records.map(r => r.invoiceNumber)).toEqual(['INV-2', 'INV-1']);   // archived, contact-less and unknown-contact invoices left out
  });
  test('name keys', () => {
    expect(PD.nameKey('  NDSP ')).toBe('ndsp');
    expect(PD.nameKey('My Care Plan-Manager')).toBe('my care plan manager');
    expect(PD.nameKey('')).toBe('');
  });
  test('contact type → payer type', () => {
    expect([PM, MUM, ME, { type: 'Support Coordinator' }, {}].map(PD.payerTypeForContact)).toEqual(['PLAN_MANAGER', 'NOMINEE', 'PARTICIPANT', 'OTHER', 'OTHER']);
  });
  test('a payer must fit the plan management — fail-closed', () => {
    expect(PD.fitsManagement('PLAN_MANAGER', 'PLAN_MANAGED')).toBe(true);
    expect(PD.fitsManagement('NOMINEE', 'PLAN_MANAGED')).toBe(false);
    expect(PD.fitsManagement('NOMINEE', 'SELF_MANAGED')).toBe(true);
    expect(PD.fitsManagement('PLAN_MANAGER', 'SELF_MANAGED')).toBe(false);
    expect(PD.fitsManagement('PLAN_MANAGER', 'NDIA_MANAGED')).toBe(false);
    expect(PD.fitsManagement('PLAN_MANAGER', null)).toBe(false);
  });
  test('Splose\'s UTC midnight is the Perth calendar date', () => {
    expect(PD.isoDay('2026-10-28T16:00:00.000Z')).toBe('2026-10-29');
    expect(PD.isoDay('2026-10-28')).toBe('2026-10-28');
    expect(PD.isoDay(null)).toBeNull();
  });
  test('validation', () => {
    expect(PD.validatePayer({ name: ' ', payerType: 'PLAN_MANAGER' }).errors).toContain('A payer name is required');
    expect(PD.validatePayer({ name: 'X', payerType: 'BANK' }).errors).toContain('payerType is invalid');
    expect(PD.validatePayer({ name: 'X', payerType: 'OTHER', email: 'nope' }).errors).toContain('email is invalid');
    expect(PD.validatePayer({ email: '' }, { partial: true })).toEqual({ errors: [], values: { email: null } });
  });
});

describe('client fields from the Splose patient record', () => {
  const data = { patients: new Map([['9', { id: 9, fullName: 'R W', ndisNumber: '431876925', fundManagement: 'Plan-managed', formattedAddress: 'X' }]]) };
  test('blanks only; never owner data; no payer (that comes from the directory)', () => {
    expect(SB.sploseProfileFill(data, { client_id: '9', participant_name: 'Owner', ndis_number: '111111111', management_type: 'SELF_MANAGED', service_address: 'Owner St' })).toEqual({});
    expect(SB.sploseProfileFill(data, { client_id: '9' })).toEqual({ participantName: 'R W', ndisNumber: '431876925', serviceAddress: 'X', managementType: 'PLAN_MANAGED' });
    expect(SB.sploseProfileFill(null, { client_id: '9' })).toEqual({});
  });
});

describe('numbering and item codes', () => {
  test('highest number counts only exact prefix + digits', () => {
    expect(SB.highestNumber(['INV-2006', 'INV-99', 'INV - 9999', 'INV-12a', 'X-5000'], 'INV-')).toBe(2006);
    expect(SB.highestNumber([], 'INV-')).toBe(0);
  });
  test('Splose\'s claim-type suffix is stripped to the support item', () => {
    expect(SB.baseItemCode('15_617_0128_1_3_RR')).toBe('15_617_0128_1_3');
    expect(SB.baseItemCode('15_617_0128_1_3')).toBe('15_617_0128_1_3');
    expect(SB.baseItemCode('15_617_0118_1_3_NF')).toBe('15_617_0118_1_3');
  });
});

describe('support activities in range', () => {
  const services = new Map([['127253', { id: 127253, title: 'FCA', type: 'Report Writing' }]]);
  const act = (o) => ({ id: 1, start: '2026-10-28T04:30:00.000Z', end: '2026-10-28T07:00:00.000Z', patientId: 5, practitionerId: 19521,
    serviceId: 127253, itemCode: '15_617_0128_1_3_RR', invoiceId: null, doNotInvoice: false, archived: false, deletedAt: null, ...o });
  const run = (acts) => SB.activitiesInRange({ activities: acts, services }, { from: '2026-10-28', to: '2026-10-28', tz: 'Australia/Perth' });
  test('local date, minutes and service title', () => {
    expect(run([act({})])[0]).toMatchObject({ id: '1', clientId: '5', date: '2026-10-28', minutes: 150, serviceTitle: 'FCA (Report Writing)', skip: null });
  });
  test('invoiced, do-not-invoice and bad durations are skipped; archived, deleted and out-of-range are not candidates', () => {
    expect(run([act({ invoiceId: 7 })])[0].skip).toBe('invoiced_in_splose');
    expect(run([act({ doNotInvoice: true })])[0].skip).toBe('splose_do_not_invoice');
    expect(run([act({ end: '2026-10-28T04:30:00.000Z' })])[0].skip).toBe('invalid_duration');
    expect(run([act({ archived: true }), act({ deletedAt: 'x' }), act({ start: '2026-10-28T17:00:00.000Z', end: '2026-10-28T18:00:00.000Z' })])).toEqual([]);
  });
});

// Finalise's invoice-number check (9 Dec 2026): one base list, then only what Splose made since.
describe('invoice number check — base list + fresh tail by id', () => {
  const q = { query: jest.fn(async () => ({ rows: [] })) };
  function fakeSplose(list, { failTail = false, incompleteTail = false } = {}) {
    const calls = [];
    const src = {
      isConfigured: () => true,
      async getInvoices(params = {}, opts = {}) {
        calls.push({ params, fresh: !!opts.fresh });
        if (params.id_gt != null) {
          if (failTail) throw new Error('Splose down');
          const tail = list.filter(i => i.id > params.id_gt);
          if (incompleteTail) Object.defineProperty(tail, '_fetchComplete', { value: false });
          return tail;
        }
        return list.slice();
      },
    };
    SB.setSploseSource(src);
    return { calls, src };
  }
  afterAll(() => SB.setSploseSource(null));

  test('the whole list is read once; each later check reads fresh only ids above the newest it has', async () => {
    const list = [{ id: 10, invoiceNumber: 'INV-0001' }, { id: 11, invoiceNumber: 'INV-0002' }];
    const { calls } = fakeSplose(list);
    expect(await SB.checkNumber(q, 'org-a', 'INV-0003', 'INV-')).toMatchObject({ status: 'FREE', high: 2 });
    expect(calls).toEqual([{ params: {}, fresh: false }, { params: { id_gt: 11 }, fresh: true }]);
    // Splose issues INV-0003 meanwhile: the fresh tail sees it, so the number is TAKEN — no full read again.
    list.push({ id: 12, invoiceNumber: 'INV-0003' });
    expect(await SB.checkNumber(q, 'org-a', 'INV-0003', 'INV-')).toMatchObject({ status: 'TAKEN', high: 3 });
    expect(calls.slice(2)).toEqual([{ params: { id_gt: 11 }, fresh: true }]);
    expect(await SB.checkNumber(q, 'org-a', 'INV-0004', 'INV-')).toMatchObject({ status: 'FREE' });
    expect(calls.slice(3)).toEqual([{ params: { id_gt: 12 }, fresh: true }]);
  });

  test('a tail that fails or is incomplete is UNAVAILABLE, never FREE', async () => {
    fakeSplose([{ id: 1, invoiceNumber: 'INV-0001' }], { failTail: true });
    expect(await SB.checkNumber(q, 'org-b', 'INV-0002', 'INV-')).toEqual({ status: 'UNAVAILABLE' });
    fakeSplose([{ id: 1, invoiceNumber: 'INV-0001' }], { incompleteTail: true });
    expect(await SB.checkNumber(q, 'org-b', 'INV-0002', 'INV-')).toEqual({ status: 'UNAVAILABLE' });
  });

  test('an incomplete base is UNAVAILABLE and is not kept', async () => {
    const list = [{ id: 1, invoiceNumber: 'INV-0001' }];
    Object.defineProperty(list, '_fetchComplete', { value: false });
    const { calls } = fakeSplose([]);
    SB.setSploseSource({ isConfigured: () => true, getInvoices: async (p) => { calls.push(p); return p.id_gt != null ? [] : list; } });
    expect(await SB.checkNumber(q, 'org-c', 'INV-0001', 'INV-')).toEqual({ status: 'UNAVAILABLE' });
    expect(await SB.checkNumber(q, 'org-c', 'INV-0001', 'INV-')).toEqual({ status: 'UNAVAILABLE' });
    expect(calls.filter(p => p.id_gt == null)).toHaveLength(2);   // read again, not cached
  });

  test('warming reads the base in the background; a new Splose source starts afresh', async () => {
    const { calls } = fakeSplose([{ id: 5, invoiceNumber: 'INV-0005' }]);
    SB.warmNumberCheck('org-d');
    await new Promise(r => setImmediate(r));
    expect(calls).toEqual([{ params: {}, fresh: false }]);
    expect(await SB.checkNumber(q, 'org-d', 'INV-0005', 'INV-')).toMatchObject({ status: 'TAKEN' });
    expect(calls.slice(1)).toEqual([{ params: { id_gt: 5 }, fresh: true }]);
    const again = fakeSplose([]);
    expect(await SB.checkNumber(q, 'org-d', 'INV-0005', 'INV-')).toMatchObject({ status: 'FREE' });
    expect(again.calls[0]).toEqual({ params: {}, fresh: false });
  });
});
