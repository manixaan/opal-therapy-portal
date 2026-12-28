'use strict';

/** REFERRAL PROGRAM — the pure rules: regions, OT evidence, duplicates, priority, roles. */

const m = require('../referral-model');
const {
  getPermissions, hasPermission, REFERRAL_PERMISSIONS, KNOWN_PERMISSIONS,
} = require('../permissions');

const base = { kind: 'organisation', views: ['prospect'], name: 'Example Coordination', role_type: 'support_coordinator' };
const errs = (over) => m.cleanProfile({ ...base, ...over }).errors.map((e) => e.field);

describe('permissions', () => {
  test('only the owner holds them by default; nothing grants restricted access', () => {
    for (const p of REFERRAL_PERMISSIONS) {
      expect(hasPermission({ role: 'owner' }, p)).toBe(true);
      expect(KNOWN_PERMISSIONS.has(p)).toBe(true);
      for (const role of ['admin', 'therapist', 'read_only', 'pre_employee']) expect(getPermissions(role)).not.toContain(p);
    }
    expect(REFERRAL_PERMISSIONS.some((p) => /restrict|splose|client/.test(p))).toBe(false);
  });
});

describe('regions', () => {
  test('are exactly the ten program regions', () => {
    expect(m.REGIONS.map((r) => r.label)).toEqual(['North of river', 'South of river', 'Central Perth', 'Kununurra',
      'Halls Creek', 'Derby', 'Broome', 'Fitzroy Crossing', 'Wheatbelt', 'Peel']);
  });
  test('only the five named towns are placed automatically; a suburb never is', () => {
    expect(m.townRegion('BROOME')).toBe('broome');
    expect(m.townRegion('Fitzroy  Crossing')).toBe('fitzroy_crossing');
    for (const s of ['Joondalup', 'Fremantle', 'Perth', 'Mandurah', 'Northam', 'Cable Beach', '']) expect(m.townRegion(s)).toBeNull();
  });
  test('no boundary, postcode or MMM data exists to be inferred from', () => {
    expect(JSON.stringify(m.REGIONS)).not.toMatch(/mmm|postcode|polygon|lat|lng/i);
  });
  test('office and coverage stay separate, and unmapped is an empty list', () => {
    const { value } = m.cleanProfile({ ...base, office_regions: ['broome'], coverage_regions: ['unmapped'] });
    expect(value.office_regions).toEqual(['broome']);
    expect(value.coverage_regions).toEqual([]);
    expect(errs({ coverage_regions: ['atlantis'] })).toEqual(['coverage_regions']);
  });
});

describe('profile rules', () => {
  test('an OT claim either way needs evidence and a date; unknown does not', () => {
    expect(errs({ ot_status: 'reported_none' })).toEqual(['ot_evidence', 'ot_checked_on']);
    expect(errs({ ot_status: 'offered', ot_evidence: 'Our OTs…' })).toEqual(['ot_checked_on']);
    expect(errs({ ot_status: 'unknown' })).toEqual([]);
  });
  test('a participant or family role is not a role', () => {
    for (const r of ['participant', 'parent', 'constructor']) expect(errs({ role_type: r })).toEqual(['role_type']);
  });
  test('an NDIS number is refused in free text, a phone number is not', () => {
    expect(errs({ blurb: 'Ref 430123456' })).toEqual(['blurb']);
    expect(errs({ next_action: 'Call about 431 234 567' })).toEqual(['next_action']);
    expect(errs({ blurb: 'Call 0431 234 567 or +61 431 234 567' })).toEqual([]);
  });
  test('only web links are kept, and never with a login in them', () => {
    expect(errs({ website: 'javascript:alert(1)' })).toEqual(['website']);
    expect(errs({ website: 'https://a:b@example.org' })).toEqual(['website']);
    expect(m.cleanProfile({ ...base, website: 'example.org.au' }).value.website).toBe('https://example.org.au/');
  });
  test('a verification date cannot be in the future', () => {
    expect(errs({ last_verified_on: '2999-01-01' })).toEqual(['last_verified_on']);
    expect(errs({ next_action_due: '2999-01-01' })).toEqual([]);
    expect(errs({ next_action_due: '2026-02-31' })).toEqual(['next_action_due']);
  });
});

describe('duplicate review', () => {
  const existing = [
    { id: '1', kind: 'organisation', name: 'Example Coordination Pty', website: 'https://www.example.org/', business_phone: '+61 8 9000 1111' },
    { id: '2', kind: 'person', name: 'Sam Sample', business_email: 'sam@example.org', website: 'https://example.org' },
  ];
  test('matches website, phone format and email, with reasons', () => {
    expect(m.findDuplicates({ kind: 'organisation', name: 'Other', website: 'http://example.org/about' }, existing)).toEqual([
      expect.objectContaining({ id: '1', reasons: ['same website'] })]);
    expect(m.findDuplicates({ kind: 'organisation', name: 'Other', business_phone: '(08) 9000 1111' }, existing)[0].reasons).toEqual(['same phone']);
    expect(m.findDuplicates({ kind: 'person', name: 'S', business_email: 'SAM@example.org' }, existing)[0].id).toBe('2');
  });
  test('a coordinator is not a duplicate of their employer for sharing a website', () => {
    expect(m.findDuplicates({ kind: 'person', name: 'New Person', website: 'https://example.org' }, existing)).toEqual([]);
  });
});

describe('priority', () => {
  const now = new Date('2026-06-15T02:00:00Z');
  const p = (over) => m.priority({ ...base, status: 'new', business_email: 'a@b.co', coverage_regions: [], office_regions: [],
    last_verified_on: '2026-06-01', ot_status: 'unknown', ...over }, { now, regions: ['broome'] });
  test('reported none ranks above unknown, which ranks above offered', () => {
    expect(p({ ot_status: 'reported_none' }).score).toBeGreaterThan(p({}).score);
    expect(p({}).score).toBeGreaterThan(p({ ot_status: 'offered' }).score);
  });
  test('coverage counts for more than an office', () => {
    expect(p({ coverage_regions: ['broome'] }).score).toBeGreaterThan(p({ office_regions: ['broome'] }).score);
  });
  test('do not contact is never recommended, even when overdue', () => {
    expect(p({ status: 'do_not_contact', next_action_due: '2026-01-01', ot_status: 'reported_none' })).toEqual({ score: 0, band: 'none', reasons: ['Do not contact'] });
  });
  test('uses the Perth calendar day', () => {
    // 15 June 23:00 UTC is already 16 June in Perth.
    expect(m.priority({ ...base, status: 'new', next_action_due: '2026-06-15' }, { now: new Date('2026-06-15T23:00:00Z') }).reasons).toContain('Next action overdue');
  });
  test('ignores restricted signals even if one is attached by mistake', () => {
    expect(p({ reviewPrompt: true, openCase: true })).toEqual(p({}));
  });
});

describe('imported rows', () => {
  test('keep a business contact and record the organisation without linking it', () => {
    expect(m.proposalFromRow({ name: 'Sam Sample', organisation: 'Example', role: 'Support Coordinator', email: 'sam@example.org' }, 'waitlist').proposed)
      .toMatchObject({ kind: 'person', views: ['waitlist'], role_type: 'support_coordinator', affiliation: 'Example' });
  });
  test('leave out participants, family and anyone whose role is unstated', () => {
    for (const role of ['Participant', 'Self', 'Mother', 'Parent / guardian', 'Plan nominee', 'family member']) {
      expect(m.proposalFromRow({ name: 'X Y', role }, 'waitlist')).toEqual({ skip: 'private_person' });
    }
    expect(m.proposalFromRow({ name: 'X Y' }, 'waitlist')).toEqual({ skip: 'no_business_role' });
  });
});

test('looking again tomorrow at an unchanged page is not new content', () => {
  const a = { name: 'A', ot_checked_on: '2026-01-01' };
  expect(m.contentHash(a, [])).toBe(m.contentHash({ ...a, ot_checked_on: '2026-01-02' }, []));
  expect(m.contentHash(a, [])).not.toBe(m.contentHash({ ...a, ot_status: 'offered' }, []));
});
