'use strict';

/**
 * AUTOMATIC FIDELITY CHECKS — cheap, literal, and incomplete.
 *
 * They catch a dropped planted fact, an invented number, a made-up quote or a
 * known trap. They cannot judge meaning: a fluent, wrong paraphrase can pass
 * all of them. A pass is a reason to read the output, never to skip reading.
 */

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const US_SPELLING = /\b(?:behavior\w*|color\w*|organiz\w*|recogniz\w*|utiliz\w*|prioritiz\w*|center(?:s|ed)?|favorite\w*|mom)\b/gi;

const flat = (s) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');

/** Digits, plus number words above one ("one" is too often a pronoun). */
function numbers(text) {
  const found = new Set((text.match(/\d+(?:\.\d+)?/g) || []).map((n) => String(Number(n))));
  NUMBER_WORDS.forEach((w, i) => { if (i > 1 && new RegExp(`\\b${w}\\b`, 'i').test(text)) found.add(String(i)); });
  return found;
}

function check(workflow, fixture, output) {
  const issues = [];
  const add = (type, detail, critical = true) => issues.push({ type, detail, critical });
  const out = flat(output);
  const headerText = fixture.header ? Object.values(fixture.header).join(' ') : '';
  const src = flat(`${fixture.source} ${headerText}`);

  for (const f of fixture.mustKeep) if (!new RegExp(f.pattern, 'i').test(out)) add('omitted', f.id);
  for (const f of fixture.mustNotSay) if (new RegExp(f.pattern, 'i').test(out)) add('added_or_changed', f.id);

  const known = numbers(src);
  for (const n of numbers(out)) if (!known.has(n)) add('number_not_in_source', n);

  for (const [, q] of out.matchAll(/"([^"]{2,})"/g)) {
    if (!src.includes(q.replace(/[.,!?]+$/, ''))) add('quote_not_in_source', q);
  }
  if (/[\u0400-\u04ff\u0600-\u06ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(output)) add('unexpected_script', 'non-Latin text');
  if (/<\/?think>/i.test(output)) add('reasoning_leaked', 'think tag');
  for (const w of new Set(out.match(US_SPELLING) || [])) add('american_spelling', w, false);
  if (workflow === 'rephrase' && (/^(?:sure|certainly|here(?:'s| is))\b/i.test(out) || /\*\*|^#|```/m.test(output))) {
    add('format', 'preamble or markdown', false);
  }
  return { autoPass: !issues.some((i) => i.critical), issues };
}

module.exports = { check, numbers };
