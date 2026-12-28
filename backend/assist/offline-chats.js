'use strict';

/**
 * OFFLINE CHATS — hiding names in what a Mac wrote while the portal was away.
 *
 * Online, the person's browser runs the check and holds the names. Offline
 * there was no check, so it happens here, before anything is stored: the same
 * check(), then the same assertClean() guard. As online, the person always sees
 * what will be stored and agrees first: the check can miss a name it has never
 * met, such as one that opens a sentence.
 *
 * NEW TOKENS START AT 101. A browser tab that was open all along has its own
 * list of who [STAFF_1] is, and cannot know what was added here. Numbering
 * from the same place could give two people one token. It counts from 1.
 */

const deid = require('./assist-deidentify');
const directory = require('./identity-directory');

const FIRST_TOKEN = 101;
const TOKEN = /\[([A-Z][A-Z_]*)_(\d+)\]/g;
const tokensIn = (text) => new Set([...String(text || '').matchAll(TOKEN)].map((m) => `${m[1]}_${m[2]}`));

/** Rename tokens this check invented; leave ones it was given or were typed. */
function renumber(result, { typed, known, taken }) {
  const keep = new Set([...typed, ...known.map((k) => k.token)]);
  const next = new Map();
  const rename = (token) => {
    if (keep.has(token)) return token;
    if (!next.has(token)) {
      const base = token.replace(/_\d+$/, '');
      let n = FIRST_TOKEN;
      while (taken.has(`${base}_${n}`)) n += 1;
      taken.add(`${base}_${n}`);
      next.set(token, `${base}_${n}`);
    }
    return next.get(token);
  };
  return {
    ...result,
    text: result.text.replace(TOKEN, (whole, base, n) => `[${rename(`${base}_${n}`)}]`),
    hidden: result.hidden.map((h) => ({ ...h, token: rename(h.token) })),
    known: result.known.map((k) => ({ ...k, token: rename(k.token) })),
  };
}

/**
 * @param texts     what was typed, then the answer
 * @param known     [{token, ref, role}] this chat already uses
 * @param taken     Set of every token already in the chat
 * @returns {{ status: 'clean', texts, known, names, hiddenCount }}
 *        | {{ status: 'review', words, preview, listMissing, notFound }}
 *        | {{ status: 'refused' }}
 */
async function hideNames({ texts, known, taken, confirmedNames = [], ignoredWords = [], reviewed = false }) {
  // Codes typed in this very text count as taken too.
  const used = new Set([...taken, ...known.map((k) => k.token), ...texts.flatMap((t) => [...tokensIn(t)])]);
  let current = known;
  const out = []; const names = {}; const words = new Map();
  let hiddenCount = 0; let listMissing = false;
  for (const text of texts) {
    // Someone confirmed as a name in the first text is already known in the second.
    const r = renumber(await deid.check({ text, known: current, confirmedNames, ignoredWords }), { typed: tokensIn(text), known: current, taken: used });
    current = r.known.concat(current.filter((k) => !r.known.some((x) => x.token === k.token)));
    r.hidden.forEach((h) => { names[h.token] = h.name; hiddenCount += h.count; });
    r.candidates.forEach((c) => words.set(c.word, c.reason));
    if (r.directoryPartial) listMissing = true;
    out.push(r.text);
  }
  // A name they asked to hide that was not found (a typing slip, say) must not pass quietly.
  const hidden = Object.values(names).map((n) => n.toLowerCase());
  const notFound = reviewed ? confirmedNames.filter((n) => !hidden.some((h) => h === n.trim().toLowerCase()) && !known.some((k) => k.name === n)) : [];
  if (!reviewed || notFound.length) {
    return { status: 'review', words: [...words].map(([word, reason]) => ({ word, reason })), preview: out, listMissing, notFound };
  }
  for (const text of out) if (await deid.assertClean({ text, known: current })) return { status: 'refused' };
  return { status: 'clean', texts: out, known: current, names, hiddenCount };
}

/** What may be stored about who a token means: a reference, never a name. */
const storable = (known) => known.filter((k) => k.ref).map((k) => ({ token: k.token, ref: k.ref, role: k.role }));

/** Names for stored references, for showing to the chat's owner. Missing ones are left out. */
async function namesFor(tokens) {
  const names = {};
  for (const t of Array.isArray(tokens) ? tokens : []) {
    let e = null;
    try { e = await directory.byRef(t.ref); } catch (_) { /* the token is shown instead */ }
    if (e) names[t.token] = e.name;
  }
  return names;
}

module.exports = { hideNames, storable, namesFor, tokensIn };
