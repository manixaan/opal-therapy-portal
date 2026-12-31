'use strict';

/**
 * HOW WELL SCANS ARE READ: made-up documents put through the real recogniser,
 * not a stand-in, so an upgrade or a new rule that reads worse is caught here.
 * A wrong value is never acceptable; everything listed must be found.
 */

const reader = require('../onboarding-document-reader');
const { DOCS, FORMS, scan, scanForm } = require('./fixtures/onboarding-scans');

jest.setTimeout(90000);
const values = (r) => Object.fromEntries(((r.reading && r.reading.candidates) || []).map((c) => [c.key, c.value]));

test.each([
  ['wwcc', 'sideways'], ['drivers_licence', 'photo'], ['passport', 'crooked'], ['ahpra', 'photo'], ['ndis_screening', 'clean'], ['police_check', 'crooked'],
  ['first_aid', 'clean'], ['first_aid_issued', 'clean'], ['visa', 'clean'], ['insurance', 'crooked'],
])('%s, %s: read in full', async (kind, how) => {
  const r = await reader.readDocument(await scan(kind, how));
  expect(values(r)).toMatchObject(DOCS[kind].want);
  expect(r.reading.candidates.every((c) => c.confidence === 'medium')).toBe(true);
});

test.each(Object.keys(FORMS))('%s: a crooked scan of its ruled tables is read, lines and all', async (kind) => {
  const r = await reader.readDocument(scanForm(kind));
  expect(r.reading.kind).toBe(kind);
  expect(values(r)).toMatchObject(FORMS[kind].want);
});
