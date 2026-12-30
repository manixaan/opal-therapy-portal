'use strict';

/**
 * REFERRAL PROGRAM — vocabulary, validation, duplicate review and priority.
 *
 * Pure functions, no I/O. This file never sees client-derived data: priority
 * is worked out only from what is on the business profile itself, so a
 * restricted signal cannot leak into a list order somebody else can read.
 */

const crypto = require('crypto');
const { normName, normEmail, fuzzyNameMatch } = require('./contact-matching');

// ── Regions ──────────────────────────────────────────────────────────────────

/**
 * The practice's own working areas. `search` is a phrase for a public search
 * engine, NOT a boundary: no polygon, postcode range or MMM level is recorded
 * or implied anywhere in this module.
 *
 * `locality` is set only where the region IS a named town, so an address in
 * that town can be placed without anybody drawing a line.
 */
const REGIONS = Object.freeze([
  { key: 'north_of_river',   label: 'North of river',   search: 'Perth northern suburbs WA' },
  { key: 'south_of_river',   label: 'South of river',   search: 'Perth southern suburbs WA' },
  { key: 'central_perth',    label: 'Central Perth',    search: 'Perth CBD WA' },
  { key: 'kununurra',        label: 'Kununurra',        search: 'Kununurra WA', locality: 'kununurra' },
  { key: 'halls_creek',      label: 'Halls Creek',      search: 'Halls Creek WA', locality: 'halls creek' },
  { key: 'derby',            label: 'Derby',            search: 'Derby WA', locality: 'derby' },
  { key: 'broome',           label: 'Broome',           search: 'Broome WA', locality: 'broome' },
  { key: 'fitzroy_crossing', label: 'Fitzroy Crossing', search: 'Fitzroy Crossing WA', locality: 'fitzroy crossing' },
  { key: 'wheatbelt',        label: 'Wheatbelt',        search: 'Wheatbelt WA' },
  { key: 'peel',             label: 'Peel',             search: 'Peel region Mandurah WA' },
  { key: 'albany',           label: 'Albany',           search: 'Albany WA', locality: 'albany' },
  { key: 'south_west',       label: 'South West',       search: 'South West region Bunbury WA' },
  { key: 'goldfields',       label: 'Goldfields',       search: 'Goldfields Kalgoorlie WA' },
  { key: 'mid_west',         label: 'Mid West',         search: 'Mid West region Geraldton WA' },
  { key: 'pilbara',          label: 'Pilbara',          search: 'Pilbara WA' },
]);
const REGION_KEYS = Object.freeze(REGIONS.map((r) => r.key));
/** Never stored. An empty region list IS "unknown / unmapped". */
const UNMAPPED = 'unmapped';

const VIEWS = Object.freeze({
  waitlist: 'Reached out via the waitlist',
  existing: 'Existing relationship',
  prospect: 'New avenue',
});

/** Business roles only. A participant or family member is never one of these. */
const ROLE_TYPES = Object.freeze({
  support_coordinator: 'Support coordinator',
  specialist_support_coordinator: 'Specialist support coordinator',
  recovery_coach: 'Psychosocial recovery coach',
  local_area_coordinator: 'Local area coordinator',
  plan_manager: 'Plan manager',
  gp: 'GP',
  medical_specialist: 'Medical specialist',
  allied_health: 'Allied health',
  health_service: 'Hospital or health service',
  education: 'School or education',
  disability_provider: 'Disability service provider',
  community: 'Community organisation',
  referrer: 'Other referrer',
  other: 'Other business contact',
});

/** What an imported row might say when the person is NOT a business contact. */
const PRIVATE_ROLE_RE = /\b(participants?|clients?|patients?|self|myself|famil(y|ies)|parents?|mother|father|mum|dad|carers?|guardians?|nominees?|sibling|partner|spouse|child)\b/i;

const STATUSES = Object.freeze({
  new: 'New',
  ready_to_contact: 'Ready to contact',
  contacted: 'Contacted',
  in_conversation: 'In conversation',
  active: 'Active relationship',
  on_hold: 'On hold',
  do_not_contact: 'Do not contact',
});

/** Quick tags. The first four say Opal has been in touch. */
const TAGS = Object.freeze({
  called: 'Called',
  emailed: 'Emailed',
  message_left: 'Left a message',
  met: 'Met up',
  waiting: 'Waiting to hear',
  keen: 'Keen',
});
const CONTACT_TAGS = Object.freeze(['called', 'emailed', 'message_left', 'met']);

/**
 * One quick change: a tag on or off, favourite, or not relevant. Returns the
 * columns to set, or null when the request is not one of those.
 *
 * The first contact tag moves an untouched contact to Contacted, and taking the
 * last one off moves it back, so a slip leaves nothing behind. Any other
 * status was chosen by a person and is left alone.
 */
function applyMark(p, input) {
  const { mark, on } = input || {};
  if (typeof on !== 'boolean') return null;
  if (mark === 'favourite' || mark === 'not_relevant') return { [mark]: on };
  if (!Object.prototype.hasOwnProperty.call(TAGS, mark)) return null;
  const tags = Object.keys(TAGS).filter((t) => (t === mark ? on : (p.tags || []).includes(t)));
  const out = { tags };
  if (CONTACT_TAGS.includes(mark)) {
    const reached = tags.some((t) => CONTACT_TAGS.includes(t));
    if (reached && ['new', 'ready_to_contact'].includes(p.status)) out.status = 'contacted';
    if (!reached && p.status === 'contacted') out.status = 'new';
  }
  return out;
}

const OT_STATUSES = Object.freeze({
  reported_none: 'Reported no in-house OT',
  offered: 'OT offered',
  unknown: 'Unknown',
});

const SOURCE_QUALITY = Object.freeze({
  own_website: 'Organisation’s own website',
  practice_system: 'Practice system',
  staff_list: 'Staff-supplied list',
  staff_entered: 'Entered by staff',
});

// ── Small parsers ────────────────────────────────────────────────────────────

const text = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/\0/g, '').trim();
  return s ? s.slice(0, max) : null;
};

function isoDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s;
}

/** Today in Perth: a due date is a local calendar day, not a UTC instant. */
function today(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** http(s) only, no credentials. Returns a canonical string or null. */
function webUrl(v) {
  const s = text(v, 1000);
  if (!s) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/:]+\.[^/:]+:\d+/.test(s);
    const u = new URL(hasScheme ? s : `https://${s}`);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    if (!u.hostname.includes('.')) return null;
    u.hash = '';
    return u.toString();
  } catch (_) { return null; }
}

const hostOf = (v) => {
  const u = webUrl(v);
  return u ? new URL(u).hostname.toLowerCase().replace(/^www\./, '') : '';
};

/** National digits: "+61 8 9000 1111" and "(08) 9000 1111" are one number. */
function phoneKey(v) {
  const d = String(v || '').replace(/\D/g, '');
  return d.replace(/^(0011)?61/, '').replace(/^0/, '');
}

/**
 * An NDIS participant number: nine digits starting 43. Not a complete privacy
 * filter — nothing automatic is — but it is the one client identifier with a
 * recognisable shape, and it has no business in any of these fields.
 */
const NDIS_NUMBER_RE = /(?<![\d+])(?<!61[\s-]?)43\d[\s-]?\d{3}[\s-]?\d{3}(?!\d)/;

const looksLikeNdisNumber = (v) => NDIS_NUMBER_RE.test(String(v || ''));

function regionList(v) {
  if (v === undefined || v === null) return { value: [], bad: null };
  const list = Array.isArray(v) ? v : String(v).split(',');
  const keys = [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
  const bad = keys.find((k) => k !== UNMAPPED && !REGION_KEYS.includes(k)) || null;
  return { value: keys.filter((k) => REGION_KEYS.includes(k)), bad };
}

/** A locality that IS one of the named towns → its region. Nothing else. */
function townRegion(locality) {
  const n = normName(locality);
  const hit = REGIONS.find((r) => r.locality && r.locality === n);
  return hit ? hit.key : null;
}

// ── Profile validation ───────────────────────────────────────────────────────

const PROFILE_FIELDS = Object.freeze([
  'kind', 'views', 'name', 'role_type', 'parent_id', 'affiliation', 'branch', 'specialty', 'blurb',
  'business_email', 'business_phone', 'website', 'office_regions', 'coverage_regions', 'coverage_note',
  'ot_status', 'ot_evidence', 'ot_source_url', 'ot_checked_on',
  'status', 'next_action', 'next_action_due', 'last_verified_on',
]);

/**
 * Validate a COMPLETE profile (the route merges a partial edit onto the stored
 * row first, so the cross-field rules always see the whole record).
 * @returns {{ value: object, errors: Array<{field, message}> }}
 */
function cleanProfile(input = {}) {
  const errors = [];
  const fail = (field, message) => errors.push({ field, message });
  const v = {};

  v.kind = ['person', 'organisation'].includes(input.kind) ? input.kind : null;
  if (!v.kind) fail('kind', 'Choose person or organisation.');

  const views = Array.isArray(input.views) ? [...new Set(input.views)] : [];
  if (!views.length || views.some((x) => !VIEWS[x])) fail('views', 'Choose at least one view.');
  v.views = views;

  v.name = text(input.name, 200);
  if (!v.name) fail('name', 'A name is required.');

  v.role_type = input.role_type || 'other';
  if (!Object.prototype.hasOwnProperty.call(ROLE_TYPES, v.role_type)) {
    fail('role_type', 'Choose a business role. Participants and family members are not referral contacts.');
  }

  v.parent_id = input.parent_id || null;
  if (v.parent_id && v.kind !== 'person') fail('parent_id', 'Only a person can belong to an organisation.');

  v.affiliation = text(input.affiliation, 200);
  v.branch = text(input.branch, 200);
  v.specialty = text(input.specialty, 300);
  v.blurb = text(input.blurb, 2000);
  v.next_action = text(input.next_action, 500);
  v.coverage_note = text(input.coverage_note, 300);

  v.business_email = text(input.business_email, 255);
  if (v.business_email && !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v.business_email)) {
    fail('business_email', 'That does not look like an email address.');
  }
  v.business_phone = text(input.business_phone, 40);
  if (v.business_phone && !/^[\d\s()+.-]{6,40}$/.test(v.business_phone)) {
    fail('business_phone', 'Use digits, spaces, brackets and + only.');
  }

  for (const f of ['website', 'ot_source_url']) {
    v[f] = input[f] ? webUrl(input[f]) : null;
    if (input[f] && String(input[f]).trim() && !v[f]) fail(f, 'Use a full http or https web address.');
  }
  for (const f of ['office_regions', 'coverage_regions']) {
    const r = regionList(input[f]);
    if (r.bad) fail(f, `Unknown region: ${r.bad}`);
    v[f] = r.value;
  }
  for (const f of ['ot_checked_on', 'next_action_due', 'last_verified_on']) {
    v[f] = input[f] ? isoDate(input[f]) : null;
    if (input[f] && !v[f]) fail(f, 'Use a valid date.');
    if (v[f] && f !== 'next_action_due' && v[f] > today()) fail(f, 'This date cannot be in the future.');
  }

  v.status = input.status || 'new';
  if (!Object.prototype.hasOwnProperty.call(STATUSES, v.status)) fail('status', 'Unknown status.');

  v.ot_status = input.ot_status || 'unknown';
  if (!Object.prototype.hasOwnProperty.call(OT_STATUSES, v.ot_status)) fail('ot_status', 'Unknown OT status.');
  v.ot_evidence = text(input.ot_evidence, 2000);
  if (v.ot_status !== 'unknown') {
    if (!v.ot_evidence) fail('ot_evidence', 'Record what the source said. No mention of OT is not evidence of no OT.');
    if (!v.ot_checked_on) fail('ot_checked_on', 'Record the date this was checked.');
  }

  for (const f of ['name', 'affiliation', 'branch', 'specialty', 'blurb', 'next_action', 'ot_evidence', 'coverage_note']) {
    if (v[f] && NDIS_NUMBER_RE.test(v[f])) {
      fail(f, 'This looks like it contains an NDIS number. Client details do not belong on a referral profile.');
    }
  }
  return { value: v, errors };
}

// ── Duplicate review ─────────────────────────────────────────────────────────

/** Two offices of one provider share these; on their own they prove little. */
const SHARED_HOSTS = new Set(['facebook.com', 'linkedin.com', 'instagram.com', 'linktr.ee', 'sites.google.com']);

/**
 * Possible duplicates of `subject` among `profiles`, each with its reasons.
 * Suggestions only: every caller leaves the decision to a person.
 */
function findDuplicates(subject, profiles) {
  const name = normName(subject.name);
  const email = normEmail(subject.business_email);
  const phone = phoneKey(subject.business_phone);
  const host = hostOf(subject.website);
  const out = [];
  for (const p of profiles || []) {
    if (subject.id && p.id === subject.id) continue;
    const reasons = [];
    if (email && email === normEmail(p.business_email)) reasons.push('same email');
    if (phone && phone.length >= 8 && phone === phoneKey(p.business_phone)) reasons.push('same phone');
    if (name && name === normName(p.name)) reasons.push('same name');
    else if (fuzzyNameMatch(name, normName(p.name))) reasons.push('similar name');
    // A coordinator and their employer share a website by design.
    if (host && !SHARED_HOSTS.has(host) && p.kind === subject.kind && p.kind === 'organisation'
        && host === hostOf(p.website)) reasons.push('same website');
    if (reasons.length) {
      out.push({ id: p.id, name: p.name, kind: p.kind, branch: p.branch || null,
        archived: !!p.archived_at, reasons });
    }
  }
  return out.sort((a, b) => b.reasons.length - a.reasons.length).slice(0, 10);
}

// ── Priority ─────────────────────────────────────────────────────────────────

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const STALE_DAYS = 180;

/**
 * Who to look at first, and why. Every point is a sentence the reader can
 * check; there is no hidden score. A profile marked do-not-contact or on hold
 * is never recommended, whatever else is true.
 */
function priority(p, { regions = [], suburb = null, now = new Date() } = {}) {
  const day = today(now);
  if (p.not_relevant) return { score: 0, band: 'none', reasons: ['Not relevant'] };
  if (p.status === 'do_not_contact') return { score: 0, band: 'none', reasons: ['Do not contact'] };
  if (p.status === 'on_hold') return { score: 0, band: 'none', reasons: ['On hold'] };

  let score = 0;
  const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };

  const due = isoDate(p.next_action_due);
  if (due && due < day) add(40, 'Next action overdue');
  else if (due && daysBetween(day, due) <= 7) add(20, 'Next action due this week');

  const views = p.views || [];
  if (views.includes('waitlist') && ['new', 'ready_to_contact'].includes(p.status)) add(30, 'Reached out and not yet contacted');
  if (views.includes('existing')) add(10, 'Existing relationship');

  if (p.ot_status === 'reported_none') add(30, 'Reported no in-house OT');
  else if (p.ot_status === 'offered') add(-15, 'Already offers OT');

  if (suburb) add(suburb === 'office' ? 5 : 15, suburb === 'office' ? 'Office in a selected suburb' : 'Covers a selected suburb');
  else if (regions.length) {
    if (regions.some((r) => (p.coverage_regions || []).includes(r))) add(15, 'Covers a selected region');
    else if (regions.some((r) => (p.office_regions || []).includes(r))) add(5, 'Office in a selected region');
  }
  if (!p.business_email && !p.business_phone) add(-10, 'No contact details yet');

  const verified = isoDate(p.last_verified_on);
  if (!verified) add(-5, 'Never verified');
  else if (daysBetween(verified, day) > STALE_DAYS) add(-5, 'Not verified for six months');

  return { score, band: score >= 40 ? 'high' : score >= 15 ? 'medium' : 'low', reasons };
}

// ── Candidates ───────────────────────────────────────────────────────────────

/**
 * Which waiting candidate this one is. A Splose contact and a website each have
 * one current state, so a newer read replaces an unread older one. A row from
 * somebody's list has no such identity: two people may share a mailbox and two
 * branches a website, so only an identical row is "already seen", and anything
 * else reaches the reviewer. Holds no name or address.
 */
function queueKey({ origin, proposed, sourceRef, siteKey, contentHash: hash }) {
  if (sourceRef) return `ref:${sourceRef}`.slice(0, 300);
  if (origin === 'discovery') return `web:${siteKey || hostOf(proposed.website)}`.slice(0, 300);
  return `row:${hash}`;
}

/** Spacing, case and accents are not a difference between two names. */
const fold = (v) => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

function contentHash(proposed, evidence) {
  // The day we looked is not a change in what the source says.
  const stable = Object.keys(proposed).filter((k) => k !== 'ot_checked_on').sort()
    .map((k) => [k, typeof proposed[k] === 'string' ? fold(proposed[k]) : proposed[k]]);
  const quotes = (evidence || []).map((e) => [e.field, e.quote]);
  return crypto.createHash('sha256').update(JSON.stringify([stable, quotes])).digest('hex');
}

const IMPORT_FIELDS = Object.freeze([
  'name', 'organisation', 'role', 'email', 'phone', 'website', 'branch', 'specialty', 'reached_out_on',
]);

function roleFromText(raw) {
  const s = normName(raw);
  if (!s) return null;
  if (PRIVATE_ROLE_RE.test(s)) return null;
  const key = s.replace(/ /g, '_');
  if (ROLE_TYPES[key]) return key;
  if (/recovery coach/.test(s)) return 'recovery_coach';
  if (/specialist support coord/.test(s)) return 'specialist_support_coordinator';
  if (/\blac\b|local area coord/.test(s)) return 'local_area_coordinator';
  if (/support coord|^sc$|^coordinator$/.test(s)) return 'support_coordinator';
  if (/plan manage/.test(s)) return 'plan_manager';
  if (/^gp$|general practi/.test(s)) return 'gp';
  if (/^specialist$|paediatrician|psychiatrist|neurologist/.test(s)) return 'medical_specialist';
  if (/hospital|health service/.test(s)) return 'health_service';
  if (/school|teacher|education/.test(s)) return 'education';
  if (/allied health|physio|speech|psycholog/.test(s)) return 'allied_health';
  if (/provider|sil\b/.test(s)) return 'disability_provider';
  if (/referrer/.test(s)) return 'referrer';
  if (/community|charity/.test(s)) return 'community';
  return null;
}

/**
 * One row of a staff-supplied list → a proposal, or a reason it was left out.
 * A row whose role is a participant, a family member or simply unstated is
 * left out: a waitlist is mostly made of the people waiting on it.
 */
function proposalFromRow(row, view) {
  const role = roleFromText(row.role);
  if (!role) {
    return { skip: PRIVATE_ROLE_RE.test(String(row.role || '')) ? 'private_person' : 'no_business_role' };
  }
  const person = text(row.name, 200);
  const org = text(row.organisation, 200);
  if (!person && !org) return { skip: 'no_name' };
  const { value, errors } = cleanProfile({
    kind: person ? 'person' : 'organisation',
    views: [view],
    name: person || org,
    affiliation: person ? org : null,
    role_type: role,
    business_email: row.email, business_phone: row.phone, website: row.website,
    branch: row.branch, specialty: row.specialty,
  });
  if (errors.length) return { skip: `invalid_${errors[0].field}` };
  return { proposed: compact(value) };
}

/** A plan manager in the payer directory → a proposal, or null when it has no usable name. */
function proposalFromPlanManager({ name, email }) {
  const { value, errors } = cleanProfile({
    kind: 'organisation', views: ['existing'], name, role_type: 'plan_manager', business_email: email,
  });
  if (errors.some((e) => e.field !== 'business_email')) return null;
  if (errors.length) value.business_email = null;
  return compact(value);
}

const nameTokens = (v) => fold(v).replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((w) => w.length > 1);

const words = (s) => new Set(s.split(' '));
/** Family, whatever else is written beside it: "Mum (school teacher)". */
const KIN = words('mum mom mummy mother dad daddy father daughter brother sister sibling siblings spouse husband wife fiance fiancee '
  + 'aunt aunty auntie uncle cousin niece nephew nana nanna grandma grandpa grandmother grandfather grandparent grandson granddaughter '
  + 'stepmother stepmum stepfather stepdad stepson stepdaughter carer caregiver retired friend neighbour');
/** The same, but also somebody's name or part of an organisation's. */
const MAYBE_KIN = words('son nan partner parent parents child children family families carers guardian guardians nominee self myself himself herself '
  + 'client clients participant participants patient person people member relative private');
/** Say "organisation" even beside a word above: "Family Support Services". */
const SURE_ORG = words('pty ltd limited inc incorporated association foundation council department government institute society services solutions '
  + 'coordination hospital clinic clinics centre center university tafe');
const LIKELY_ORG = words('trust agency authority alliance network group service support supports coordinator coordinators management managers consulting '
  + 'consultants consultancy medical health healthcare care disability allied therapy therapies physio physiotherapy psychology practice practitioners school '
  + 'college church mission provider providers company corporation enterprises partnership collective cooperative org organisation organization shop '
  + 'connections pathways nursing community');
const FREE_MAIL = /^(?:gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|bigpond|optusnet|iinet|westnet|tpg|aol|proton|protonmail)$/;
/** An answer to the question, not a name: "No company", "Plan managed". */
const NOT_AN_ANSWER = /^\W*(?:no|not|none|nil|without)(?: an?| any)?(?: (?:service|company|organi[sz]ation|provider|agency|applicable|known|sure|one|yet))*\W*$|\b(?:agency|plan|self)[- ]managed\W*$/i;

/**
 * Whether the company box names an organisation. It has to look like one: a
 * list of everything a family might write there would never be finished, and
 * proposing a relative costs more than leaving a coordinator for a person to add.
 */
function namesOrganisation(company, email, ...people) {
  const w = nameTokens(company);
  if (NOT_AN_ANSWER.test(company) || w.some((x) => KIN.has(x))) {
    if (!(w.includes('carer') && w.some((x) => SURE_ORG.has(x)))) return false;
  }
  if (w.some((x) => SURE_ORG.has(x))) return true;
  const site = FREE_MAIL.test((email.split('@')[1] || '').split('.')[0]) ? '' : (email.split('@')[1] || '').split('.')[0].replace(/[^a-z0-9]/g, '');
  // "Guardian Care" could be a person's description; the same name in their work address settles it.
  if (w.some((x) => MAYBE_KIN.has(x))) return w.length > 1 && site === w.join('');
  if (w.some((x) => LIKELY_ORG.has(x))) return true;
  const known = new Set(people.flatMap(nameTokens));
  return site.length > 2 && w.some((x) => x.length > 2 && !known.has(x) && site.includes(x));
}

/** "Mum", "Pat (friend)", "The family"; but Son Tran and Nan Black are names. */
function describedAsFamily(name) {
  const alsoNames = ['friend', 'neighbour'];
  const always = ['parent', 'parents', 'guardian', 'guardians'];
  if (nameTokens(name).some((x) => (KIN.has(x) && !alsoNames.includes(x)) || always.includes(x))) return true;
  const says = (part) => nameTokens(part).some((x) => MAYBE_KIN.has(x) || alsoNames.includes(x));
  const [first, ...rest] = String(name).split(/[(/]| [-–—] |,/);
  const whole = nameTokens(first).filter((x) => !['the', 'of', 'my', 'his', 'her', 'their'].includes(x));
  return rest.some(says) || (whole.length <= 1 && says(first));
}

/** Last word, or the part before the comma: "Tom Jones", "Jones, Tom". */
function surnames(v) {
  const [before, after] = String(v || '').split(',');
  const t = nameTokens(after && after.trim() ? before : v);
  return t.slice(-1);
}
/** Either surname anywhere in the other name, so word order cannot hide it. */
function shareSurname(a, b) {
  const [ta, tb] = [nameTokens(a), nameTokens(b)];
  return surnames(a).some((s) => tb.includes(s)) || surnames(b).some((s) => ta.includes(s));
}
const samePerson = (a, b) => {
  const [x, y] = [a, b].map((v) => nameTokens(v).sort().join(' '));
  return !!x && x === y;
};

/** What the waitlist's email import writes when it finds no client name. */
const CLIENT_UNKNOWN = 'imported contact';

/**
 * Referrers named on the portal's waitlist → proposals.
 *
 * A waitlist row names two people. contact_* is the person waiting, and is
 * read here for one purpose: to recognise a referrer who is that same person,
 * or probably family, and leave them on the waitlist. It is never returned.
 * So a proposal needs an organisation, and says nothing about which row, area
 * or date it came from.
 */
function referrersFromWaitlist(rows) {
  const proposals = new Map();
  const left = { noReferrer: 0, noOrganisation: 0, sameAsClient: 0, sameSurname: 0, family: 0, clientUnknown: 0, unusable: 0 };
  for (const r of rows) {
    const person = text(r.referrer_name, 200);
    const org = text(r.referrer_company, 200);
    const email = normEmail(r.referrer_email);
    if (!person && !org && !email) { left.noReferrer += 1; continue; }
    if (samePerson(person, r.contact_name) || (email && email === normEmail(r.contact_email))) {
      left.sameAsClient += 1; continue;
    }
    if (person && describedAsFamily(person)) { left.family += 1; continue; }
    if (!org || !namesOrganisation(org, email || '', person, r.contact_name)) { left.noOrganisation += 1; continue; }
    // One name is not enough to tell a relative from a stranger.
    if (person && (nameTokens(r.contact_name).length < 2 || fold(r.contact_name) === CLIENT_UNKNOWN)) { left.clientUnknown += 1; continue; }
    if (person && shareSurname(person, r.contact_name)) { left.sameSurname += 1; continue; }
    const { value, errors } = cleanProfile({
      kind: person ? 'person' : 'organisation', views: ['waitlist'], name: person || org,
      affiliation: person ? org : null, role_type: 'referrer', business_email: r.referrer_email,
    });
    if (errors.length) { left.unusable += 1; continue; }
    const proposed = compact(value);
    const key = JSON.stringify([proposed.kind, fold(proposed.name), fold(proposed.affiliation), email]);
    if (!proposals.has(key)) proposals.set(key, proposed);
  }
  return { proposals: [...proposals.values()], left };
}

/** Drop empty values, so a proposal lists only what the source actually said. */
function compact(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) =>
    v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
}

module.exports = {
  REGIONS, REGION_KEYS, UNMAPPED, VIEWS, ROLE_TYPES, STATUSES, TAGS, applyMark, OT_STATUSES, SOURCE_QUALITY,
  PROFILE_FIELDS, IMPORT_FIELDS, SHARED_HOSTS, STALE_DAYS,
  text, isoDate, today, webUrl, hostOf, phoneKey, regionList, townRegion,
  looksLikeNdisNumber, cleanProfile, findDuplicates, priority, queueKey, contentHash,
  roleFromText, proposalFromRow, proposalFromPlanManager, referrersFromWaitlist, compact,
};
