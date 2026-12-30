'use strict';

/**
 * REFERRAL PROGRAM — suburbs. Pure functions, no I/O beyond the name list.
 *
 * Where an office is and what a contact covers are separate facts. Nothing in
 * this file turns one into the other, or a broad area into suburbs: a broad or
 * unknown contact is reported as broad or unknown.
 */

const LIST = require('./data/wa-suburbs.json');

const SUBURBS = new Map(LIST.suburbs.map(([code, name, councils, region]) => [code, { code, name, councils, region }]));
const KINDS = Object.freeze(['office', 'coverage']);
const STATES = Object.freeze(['confirmed', 'to_check']);
const MAX_SUBURBS = 2000; // more than WA has

/** How well a contact's coverage is known, for the filter and the review list. */
const DETAILS = Object.freeze({
  confirmed: 'Suburbs confirmed',
  to_check: 'Suburbs to check',
  broad: 'Broad area only',
  unknown: 'Not known',
});

const nameOf = (code) => SUBURBS.get(code)?.name || code;

function codeList(v) {
  const list = [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean))];
  return { value: list.filter((c) => SUBURBS.has(c)), bad: list.find((c) => !SUBURBS.has(c)) || null };
}

const has = (p, kind, state) => ((p.suburbs || {})[kind] || {})[state] || [];
const isBroad = (p, kind) => (kind === 'office' ? !!(p.office_regions || []).length : !!((p.coverage_regions || []).length || p.coverage_note));

/** One word for how well this contact's coverage is known. Anything still to check comes first. */
function detail(p) {
  if (has(p, 'coverage', 'to_check').length) return 'to_check';
  if (has(p, 'coverage', 'confirmed').length) return 'confirmed';
  return isBroad(p, 'coverage') ? 'broad' : 'unknown';
}

/**
 * How a contact stands against the chosen suburbs:
 *   confirmed / to_check  one of these suburbs is recorded for them
 *   broad                 only a broad area is recorded, so it might include them
 *   unknown               nothing is recorded
 *   elsewhere             other suburbs are recorded, and nothing broad
 */
function standing(p, kind, chosen) {
  const any = (list) => list.some((c) => chosen.has(c));
  if (any(has(p, kind, 'confirmed'))) return 'confirmed';
  if (any(has(p, kind, 'to_check'))) return 'to_check';
  if (isBroad(p, kind)) return 'broad';
  return has(p, kind, 'confirmed').length || has(p, kind, 'to_check').length ? 'elsewhere' : 'unknown';
}

/**
 * Contacts per suburb, per council and per region of the map. A contact counts
 * once in each, as confirmed when any of it is. A suburb across a council line
 * belongs to the council holding most of it, the same way the map draws it.
 */
function tally(profiles) {
  const out = Object.fromEntries(KINDS.map((k) => [k, { suburbs: {}, councils: {}, regions: {} }]));
  for (const p of profiles) for (const kind of KINDS) {
    const best = { suburbs: {}, councils: {}, regions: {} };
    STATES.forEach((state, i) => {
      for (const c of has(p, kind, state)) {
        const s = SUBURBS.get(c);
        if (!s) continue;
        for (const [level, key] of [['suburbs', c], ['councils', s.councils[0]], ['regions', s.region]]) if (best[level][key] !== 0) best[level][key] = i;
      }
    });
    for (const [level, places] of Object.entries(best)) for (const [key, i] of Object.entries(places)) (out[kind][level][key] || (out[kind][level][key] = [0, 0]))[i] += 1;
  }
  return out;
}

/** Check one save: { coverage: [{code, state}], office: [...] }. */
function cleanSave(input = {}) {
  const errors = [], value = {};
  for (const kind of KINDS) {
    const rows = input[kind];
    if (!Array.isArray(rows) || rows.length > MAX_SUBURBS) { errors.push({ field: kind, message: 'Send the whole list of suburbs.' }); continue; }
    const seen = new Map();
    for (const r of rows) {
      const code = String(r?.code || '');
      if (!SUBURBS.has(code)) { errors.push({ field: kind, message: 'One of those suburbs is not in the WA list.' }); break; }
      if (!STATES.includes(r.state)) { errors.push({ field: kind, message: 'Each suburb is either confirmed or to check.' }); break; }
      seen.set(code, r.state);
    }
    value[kind] = seen;
  }
  return { value, errors };
}

// ── Names already written down ───────────────────────────────────────────────

const BY_NAME = new Map([...SUBURBS.values()].map((s) => [s.name.toLowerCase(), s]));
/** Usually the whole city or a whole region, so naming one says nothing about the suburb. */
const TOO_BROAD = new Set(['perth', 'kimberley', 'pilbara', 'peel', 'wheatbelt', 'gascoyne']);

/** WA suburb names written with capitals, longest first: "Halls Creek", not "Creek". */
function namesIn(text) {
  const words = [...String(text || '').matchAll(/[A-Za-z][A-Za-z'’-]*/g)].map((m) => ({ w: m[0], at: m.index, end: m.index + m[0].length }));
  const out = [];
  for (let i = 0; i < words.length; i += 1) {
    if (!/^[A-Z]/.test(words[i].w)) continue;
    for (let n = Math.min(4, words.length - i); n > 0; n -= 1) {
      const run = String(text).slice(words[i].at, words[i + n - 1].end);
      const s = /^[A-Za-z'’-]+( [A-Za-z'’-]+)*$/.test(run) && BY_NAME.get(run.replace(/’/g, "'").toLowerCase());
      if (!s) continue;
      if (!TOO_BROAD.has(s.name.toLowerCase())) out.push({ code: s.code, at: words[i].at });
      i += n - 1;
      break;
    }
  }
  return out;
}

const around = (text, at) => {
  const from = Math.max(0, at - 60), to = Math.min(text.length, at + 90);
  return `${from ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`;
};

/**
 * Suburb names already in this contact's own details, each with the words it
 * came from. Suggestions only: a mention may be an address, a surname or a
 * place they do not cover, so nothing is saved until a person says so.
 */
function mentions(profile, sources = []) {
  const texts = [['coverage', profile.coverage_note, null], ['coverage', profile.blurb, null], ['office', profile.branch, null]];
  for (const s of sources) for (const e of s.evidence || []) {
    if (['coverage_regions', 'blurb'].includes(e.field)) texts.push(['coverage', e.quote, e.url]);
    if (['office_regions', 'branch'].includes(e.field)) texts.push(['office', e.quote, e.url]);
  }
  const recorded = Object.fromEntries(KINDS.map((k) => [k, new Set([...has(profile, k, 'confirmed'), ...has(profile, k, 'to_check')])]));
  const out = [], seen = new Set();
  for (const [kind, text, url] of texts) for (const hit of namesIn(text)) {
    const key = `${kind}:${hit.code}`;
    if (seen.has(key) || recorded[kind].has(hit.code)) continue;
    seen.add(key);
    out.push({ kind, code: hit.code, name: nameOf(hit.code), quote: around(String(text), hit.at), url: url || null });
  }
  return out.slice(0, 60);
}

module.exports = { SOURCE: LIST.source, SUBURBS, KINDS, STATES, DETAILS, nameOf, codeList, detail, standing, tally, cleanSave, namesIn, mentions };
