'use strict';

/**
 * REFERRAL PROGRAM — the restricted, client-derived side.
 *
 * Read-only over the existing splose-api.js. Everything here is computed on
 * request for the Owner and returned; nothing is written to the database, to
 * Splose, or to a log. referral-discovery.js must never import this file
 * (tests/referral-discovery.test.js fails if it does).
 *
 * WHAT THE PROJECT'S SOURCES ACTUALLY SAY
 *   relationship  a Splose case carries `contactId`. The NDIS Cases tab labels
 *                 that contact "plan manager"; Splose does not say what role
 *                 they play. So this reports "linked on an open case" and
 *                 never "is the coordinator for".
 *   dormant       the Dormant Cases tab means: no appointment that has started
 *                 in the last 42 days, looking back twelve months. It includes
 *                 people never booked, and it ignores future bookings. Reports
 *                 and non-face-to-face work are not the client being seen, so
 *                 they do not count as an appointment, there or here. Here a
 *                 client with a future booking is NOT counted, and an
 *                 incomplete read produces no prompt at all.
 *   waitlist      held by the portal, not Splose. See referral-routes.js.
 */

const splose = require('./splose-api');
const model = require('./referral-model');
const { normName } = require('./contact-matching');
const { workKind } = require('./billing/splose-billing-source');

const DORMANT_DAYS = 42;
const LOOKBACK_DAYS = 365;
const LOOKAHEAD_DAYS = 365;
const SMALL = 5;

/** Counts under five are not shown: in a small town they can identify someone. */
const band = (n) => (n <= 0 ? '0' : n < SMALL ? 'fewer than 5' : String(n));

const complete = (list) => list && list._fetchComplete === true;

class SploseUnavailable extends Error {
  constructor(reason) { super(reason); this.code = 'SPLOSE_UNAVAILABLE'; }
}

/** Never forwards Splose's own message: it can carry request detail. */
async function read(fn) {
  if (!splose.isConfigured()) throw new SploseUnavailable('not_configured');
  try { return await fn(); } catch (_) { throw new SploseUnavailable('read_failed'); }
}

/** Opal-served zones, by region, from current client localities. */
async function servedZones(localityMap) {
  const patients = await read(() => splose.getPatients());
  const counts = Object.fromEntries(model.REGION_KEYS.map((k) => [k, 0]));
  const unmapped = new Set();
  let unmappedCount = 0;
  let noLocality = 0;
  for (const p of patients) {
    const locality = normName(p.suburb);
    const state = String(p.state || '').trim().toUpperCase();
    const inWa = !state || state === 'WA' || state === 'WESTERN AUSTRALIA';
    if (!locality) { noLocality += 1; continue; }
    const region = inWa ? (localityMap.get(locality) || model.townRegion(locality)) : null;
    if (region) counts[region] += 1;
    else { unmappedCount += 1; if (inWa) unmapped.add(locality); }
  }
  return {
    complete: complete(patients),
    checkedAt: new Date().toISOString(),
    zones: model.REGION_KEYS.map((key) => ({ region: key, served: counts[key] > 0, clients: band(counts[key]) })),
    unmapped: { clients: band(unmappedCount + noLocality), localities: [...unmapped].sort() },
  };
}

/** Splose contact type → business role. Anything else is left in Splose. */
const TYPE_ROLES = {
  'plan manager': 'plan_manager', referrer: 'referrer', gp: 'gp', specialist: 'medical_specialist',
};

/**
 * Business contacts, as proposals for the review queue. Contacts without one
 * of the four business types are counted and not returned: an untyped Splose
 * contact may be a parent, guardian or nominee.
 */
async function businessContacts() {
  const contacts = await read(() => splose.getContacts());
  const proposals = [];
  let withheld = 0;
  for (const c of contacts) {
    if (c.archived || c.deletedAt) continue;
    const role = TYPE_ROLES[normName(c.type)];
    const company = model.text(c.companyName, 200);
    const person = model.text(c.name || [c.firstName, c.lastName].filter(Boolean).join(' '), 200);
    if (!role || c.id === undefined || c.id === null || (!company && !person)) { withheld += 1; continue; }
    const isPerson = !!person && normName(person) !== normName(company);
    const { value, errors } = model.cleanProfile({
      kind: isPerson ? 'person' : 'organisation',
      views: ['existing'],
      name: isPerson ? person : company || person,
      affiliation: isPerson ? company : null,
      role_type: role,
      business_email: c.email,
      business_phone: c.phoneNumbers?.[0]?.phoneNumber,
    });
    if (errors.some((e) => !['business_email', 'business_phone'].includes(e.field))) { withheld += 1; continue; }
    for (const e of errors) value[e.field] = null;
    proposals.push({ ref: String(c.id), proposed: model.compact(value) });
  }
  return { complete: complete(contacts), proposals, withheld };
}

/**
 * For a set of Splose contact ids: is this contact on an open case now, and
 * is there a client among those cases a clinician might want to look at?
 *
 * The prompt is a yes/no with no name, count or date. It says "look at the
 * Dormant Cases tab", not "sessions dropped" and not "this contact stopped
 * referring".
 */
async function relationshipSignals(contactRefs, now = new Date()) {
  const day = (offset) => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  const [patients, cases, appts, services] = await read(() => Promise.all([
    splose.getPatients(),
    splose.fetchAllCases(),
    splose.getAppointments(day(-LOOKBACK_DAYS), day(LOOKAHEAD_DAYS)),
    splose.getServices(),
  ]));
  const dormancyKnown = complete(patients) && complete(cases) && complete(appts);
  const active = new Set(patients.map((p) => String(p.id)));

  const cutoff = now.getTime() - DORMANT_DAYS * 86400000;
  const indirect = new Set(services.filter((s) => workKind(s.code) !== 'direct').map((s) => String(s.id)));
  const recentOrBooked = new Set();
  for (const a of appts) {
    const t = a.start ? new Date(a.start).getTime() : NaN;
    if (!(t >= cutoff) || indirect.has(String(a.serviceId))) continue;
    for (const ap of a.patients || a.appointmentPatients || []) {
      const id = ap.patientId || ap.id;
      if (id) recentOrBooked.add(String(id));
    }
  }

  const wanted = new Set(contactRefs.map(String));
  const clientsBy = new Map();
  for (const c of cases) {
    const ref = c.contactId === undefined || c.contactId === null ? null : String(c.contactId);
    if (!ref || !wanted.has(ref) || c.isOpen === false || c.archived || c.deletedAt) continue;
    if (!active.has(String(c.patientId))) continue;
    if (!clientsBy.has(ref)) clientsBy.set(ref, new Set());
    clientsBy.get(ref).add(String(c.patientId));
  }

  const out = new Map();
  for (const ref of wanted) {
    const clients = clientsBy.get(ref) || new Set();
    out.set(ref, {
      // An unread page could hold the open case, so "no" needs a full read.
      openCase: clients.size > 0 ? true : (complete(cases) && complete(patients) ? false : null),
      reviewPrompt: dormancyKnown ? [...clients].some((id) => !recentOrBooked.has(id)) : null,
    });
  }
  return { complete: dormancyKnown, checkedAt: now.toISOString(), thresholdDays: DORMANT_DAYS, signals: out };
}

module.exports = { servedZones, businessContacts, relationshipSignals, SploseUnavailable, band, DORMANT_DAYS };
