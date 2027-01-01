'use strict';

/**
 * HOW A HIDDEN PERSON READS ONCE THEIR NAME IS PUT BACK.
 *
 * The model sees one token per person, so restoring the full name every time
 * gave "Bob Dylan did this. Bob Dylan did that." Two halves to the fix:
 *   NAME_USE — tells the model to use pronouns and not repeat the token;
 *   shortNamer — restores the first name, except where that would mislead:
 *     two different people share it (both keep their full names), or a title
 *     sits in front ("Mr [CLIENT]" reads "Mr Dylan", never "Mr Bob").
 * Contact details and places are not people and are always restored whole.
 */

const PEOPLE = new Set(['client', 'contact', 'therapist', 'staff', 'person']);
const TITLE = /^(?:mr|mrs|ms|mx|miss|dr|doctor|prof|professor)\.?$/i;
const TITLE_BEFORE = /\b(?:mr|mrs|ms|mx|miss|dr|doctor|prof|professor)\.?\s+$/i;

const NAME_USE = 'Write about people the way a person would: use the token when someone is first mentioned, then a pronoun, and the token again only at a new section, '
  + 'after a gap, or where a pronoun could mean someone else. Do not start sentence after sentence with the same token. '
  + 'Use he, she or they only as the material itself does for that person; if it does not say, use "they" or reword the sentence, and never guess a person\'s gender. '
  + 'Never let a pronoun blur who did or said something.';

const words = (name) => String(name || '').trim().split(/\s+/).filter(Boolean);
const key = (name) => words(name).join(' ').toLowerCase();

/** @param {Array<{role, name}>} people everyone who can appear in this text
 *  @returns {(entry: {role, name}, before?: string) => string} */
function shortNamer(people) {
  const byFirst = new Map(); // first name → the different people who have it
  for (const p of people || []) {
    if (!PEOPLE.has(p.role)) continue;
    const first = (words(p.name)[0] || '').toLowerCase();
    if (!byFirst.has(first)) byFirst.set(first, new Set());
    byFirst.get(first).add(key(p.name));
  }
  return ({ role, name }, before = '') => {
    const w = words(name);
    if (!PEOPLE.has(role) || w.length < 2 || TITLE.test(w[0]) || w[0].endsWith(',')) return name;
    if (TITLE_BEFORE.test(before)) return w[w.length - 1];
    const sharing = byFirst.get(w[0].toLowerCase());
    return sharing && sharing.size > 1 ? name : w[0];
  };
}

module.exports = { NAME_USE, shortNamer };
