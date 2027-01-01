'use strict';

/** How a hidden person reads once their name is put back. Synthetic names only. */

const { NAME_USE, shortNamer } = require('../ai/short-names');
const { buildSystemPrompt } = require('../assist/assist-prompt');
const opa = require('../opa-prompt');

const bob = { role: 'client', name: 'Bob Testwell' };

test('people read as their first name; contact details stay whole', () => {
  const n = shortNamer([bob]);
  expect(n(bob)).toBe('Bob');
  expect(n({ role: 'address', name: '12 Example Street, Perth' })).toBe('12 Example Street, Perth');
  expect(n({ role: 'school', name: 'Riverbank Primary' })).toBe('Riverbank Primary');
});

test('two different people with one first name both keep their full names; the same person listed twice does not clash', () => {
  const other = { role: 'staff', name: 'Bob Sample' };
  const n = shortNamer([bob, other]);
  expect([n(bob), n(other)]).toEqual(['Bob Testwell', 'Bob Sample']);
  expect(shortNamer([bob, { role: 'staff', name: 'Bob Testwell' }])(bob)).toBe('Bob');
});

test('titles never leave "Mr Bob" or a bare "Dr"', () => {
  const n = shortNamer([bob]);
  expect(n(bob, 'We met Mr ')).toBe('Testwell');
  expect(n({ role: 'person', name: 'Dr Shah' })).toBe('Dr Shah');
});

test('both prompts ask for pronouns without guessing gender, and a client chat no longer insists on the name', () => {
  expect(NAME_USE).toMatch(/never guess a person's gender/);
  const p = buildSystemPrompt({ surface: 'web', clientChat: true });
  expect(p).toContain(NAME_USE);
  expect(p).not.toContain('never as "the client"');
  expect(opa.buildSystemPrompt({})).toContain('then a pronoun');
});
