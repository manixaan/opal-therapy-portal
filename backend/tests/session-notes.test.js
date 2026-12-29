'use strict';
/** Session notes with no request come back as a case note; a question or another request never does. Made-up people only. */
const { looksLikeSessionNotes } = require('../assist/session-notes');
const { formatInstruction, FORMATS } = require('../assist/assist-document');
const load = (f) => require(`../../local-ai-bench/fixtures/${f}.json`).fixtures;
const CASES = [...load('synthetic'), ...load('quality')];
const NOTES = 'Saw [CLIENT_1] at home, mum was there. We practised shoes, he needed two prompts for the velcro. Mum said mornings are hard. Next visit look at the bathroom.';

test('every made-up session note is recognised with no request at all', () => {
  const missed = CASES.filter((c) => c.workflow === 'case_note' && !looksLikeSessionNotes(c.source)).map((c) => c.id);
  expect(missed).toEqual([]);
  expect(looksLikeSessionNotes(NOTES)).toBe(true);
});
test.each([
  `Write a case note: ${NOTES}`, `case note please\n${NOTES}`, `${NOTES}\nCan you turn this into a case note?`, `Can you tidy up my session note. ${NOTES}`,
])('asked for in words: %#', (t) => expect(looksLikeSessionNotes(t)).toBe(true));
test.each([
  `Write an email to the school about this. ${NOTES}`, `${NOTES} Can you make this into a letter for the family?`, `Turn this case note into an email. ${NOTES}`,
  `Summarise this: ${NOTES}`, `${NOTES} What should I try next?`, `Rephrase this. ${NOTES}`, `${NOTES}\nRewrite this for the family.`,
  `Hi Jo,\n${NOTES}\nKind regards`, 'Write a case note for today', 'How do I write a case note for a session where the client refused to take part and mum said she wanted to stop early that day?',
  'What does graded exposure mean?', 'Give me a weekly home program table for a client whose mum helps in the morning, with prompts and what to do next week if he needed more help.',
  'We need a policy on session cancellations. Staff said the current one is unclear and it should cover late notice, fees and who to call.',
])('left alone: %#', (t) => expect(looksLikeSessionNotes(t)).toBe(false));
test('online, the model is told that bare notes mean a case note', () => {
  expect(formatInstruction(FORMATS.auto)).toMatch(/pastes rough session notes[^\n]*without saying what they want/);
});
