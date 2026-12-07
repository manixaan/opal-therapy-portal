'use strict';

// Early intervention decided by age, per client (owner, 7 Dec 2026).
const EI = require('../billing/early-intervention');
const BP = require('../billing/billing-profiles');

describe('age on the session date', () => {
  test('9 or under is early intervention; the 10th birthday itself is not', () => {
    expect(EI.decide({ dob: '2016-12-08', serviceDate: '2026-12-07' })).toEqual({ ei: true, source: 'age', age: 9 });
    expect(EI.decide({ dob: '2016-12-07', serviceDate: '2026-12-07' })).toEqual({ ei: false, source: 'age', age: 10 });
    expect(EI.decide({ dob: '2024-01-01', serviceDate: '2026-12-07' }).ei).toBe(true);
    expect(EI.decide({ dob: '1980-05-05', serviceDate: '2026-12-07' }).ei).toBe(false);
  });
  test('the same client changes code across their 10th birthday', () => {
    expect(EI.decide({ dob: '2016-03-10', serviceDate: '2026-03-09' }).ei).toBe(true);
    expect(EI.decide({ dob: '2016-03-10', serviceDate: '2026-03-10' }).ei).toBe(false);
  });
  test('a pg DATE (local-midnight Date) reads as the same day', () => {
    expect(EI.ageOn(new Date(2016, 11, 8), '2026-12-07')).toBe(9);
    expect(EI.ymdOf(new Date(2016, 0, 31))).toBe('2016-01-31');
  });
});

describe('unknown date of birth is never guessed', () => {
  test('no date, an unreadable date or a birth after the session decides nothing', () => {
    for (const dob of [null, '', 'soon', '2019-02-30', '2027-01-01']) {
      expect(EI.decide({ dob, serviceDate: '2026-12-07' })).toEqual({ ei: null, source: 'unknown_dob', age: null });
    }
  });
  test('the basis marks an undecided line provisional and says what it was booked as', () => {
    expect(EI.basisFor({ ei: null, source: 'unknown_dob', age: null }, { booked: true }))
      .toEqual({ source: 'unknown_dob', age: null, provisional: true, booked: true });
    expect(EI.basisFor({ ei: true, source: 'age', age: 4 })).toEqual({ source: 'age', age: 4 });
  });
});

describe('per-event, per-client override wins', () => {
  const ev = { custom_metadata: { eiOverrides: { 7: true, 8: false, 9: 'yes' } } };
  test('true / false win over the age rule, and over an unknown date of birth', () => {
    expect(EI.decide({ dob: '1980-01-01', serviceDate: '2026-12-07', override: EI.overrideFor(ev, '7') }))
      .toMatchObject({ ei: true, source: 'override' });
    expect(EI.decide({ dob: '2022-01-01', serviceDate: '2026-12-07', override: EI.overrideFor(ev, 8) }))
      .toMatchObject({ ei: false, source: 'override' });
    expect(EI.decide({ dob: null, serviceDate: '2026-12-07', override: EI.overrideFor(ev, '7') }).ei).toBe(true);
  });
  test('anything but a boolean, another client, or no metadata is no override', () => {
    expect(EI.overrideFor(ev, '9')).toBeNull();
    expect(EI.overrideFor(ev, '10')).toBeNull();
    expect(EI.overrideFor({}, '7')).toBeNull();
    expect(EI.overrideFor(null, '7')).toBeNull();
  });
});

describe('billing profile date of birth', () => {
  test('a real past date is saved; a future, impossible or malformed one is refused', () => {
    expect(BP.validateProfilePatch({ dateOfBirth: '2019-02-28' })).toEqual({ errors: [], values: { dateOfBirth: '2019-02-28' } });
    expect(BP.validateProfilePatch({ dateOfBirth: '' }).values).toEqual({ dateOfBirth: null });
    for (const bad of ['2019-02-30', '3000-01-01', '28/02/2019', '1850-01-01']) {
      expect(BP.validateProfilePatch({ dateOfBirth: bad }).errors).toHaveLength(1);
    }
  });
  test('Splose fills a blank date of birth only, and only with a real date', () => {
    expect(BP.fieldsFromSplosePatient({ dateOfBirth: '2018-06-01T00:00:00' }, { participant_name: 'x', date_of_birth: null }).dateOfBirth).toBe('2018-06-01');
    expect(BP.fieldsFromSplosePatient({ dateOfBirth: '2018-06-01' }, { participant_name: 'x', date_of_birth: '2017-01-01' }).dateOfBirth).toBeUndefined();
    expect(BP.fieldsFromSplosePatient({ dateOfBirth: 'unknown' }, { participant_name: 'x' }).dateOfBirth).toBeUndefined();
  });
});

describe('master — the date of birth Splose really sends', () => {
  test('Splose\'s lower-case `birthdate` is read (as the portal\'s own patient views read it)', () => {
    const { patientDateOfBirth } = require('../splose-api');
    expect(patientDateOfBirth({ firstname: 'Ava', lastname: 'Young', birthdate: '2019-03-04' })).toBe('2019-03-04');
    expect(patientDateOfBirth({ dateOfBirth: '1980-01-01' })).toBe('1980-01-01');
    expect(patientDateOfBirth({ birthDate: '1981-02-02' })).toBe('1981-02-02');
    expect(patientDateOfBirth({ firstname: 'No', lastname: 'Date' })).toBeNull();
    expect(patientDateOfBirth(null)).toBeNull();
  });
});
