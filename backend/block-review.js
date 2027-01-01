'use strict';

/**
 * BLOCK REVIEW — making sense of blocks booked outside the portal.
 *
 * Someone books straight into Outlook ("Assessment – Jane Citizen") or Splose
 * ("Client Appointment (booked in Splose)"). The row arrives with no booking
 * type, usually no client and often no place, so billing and travel skip it.
 * This module guesses the booking the way Smart Booking would have made it:
 *
 *   kind      from Splose's service when the block is a Splose appointment,
 *             otherwise from words in the title (and Teams/Zoom in the place)
 *   client    Splose's patient when there is one, otherwise a caseload client
 *             named in the title, or whose address is the block's location
 *   location  the block's own place, else the client's address for a
 *             face-to-face service (never for telehealth or MDT/MDU)
 *
 * Each field carries a confidence (high / medium / low) and where it came
 * from. When every field the booking type needs is high, the guess is applied
 * to the event and the review row says 'guessed' — the event is then held out
 * of invoicing until a person confirms it (billing/invoice-generation.js).
 * Anything short of that is 'needs_input': nothing is applied and the review
 * panel asks. A guess made only from Splose's own ids is 'confirmed' outright.
 *
 * Rules only — no model is called. Nothing is written to Outlook or Splose.
 * Audit and logs carry ids and counts, never titles, names or addresses.
 */

const { bookingGroup, CLIENT_RULE, validateBooking } = require('./booking-rules');
const { applyBooking } = require('./booking-apply');
const { buildCancellation } = require('./event-cancel');

// Bumping this re-guesses every unconfirmed (guessed / needs_input) row on the
// next sweep; confirmed and dismissed rows are never re-guessed.
//   2 (1 Dec 2026): Teams join links, Outlook "Travel", travel kinds, intake filters.
const CLASSIFIER_VERSION = 2;

// Splose service ids the practice books (mockup_v3.html BOOKING_LEAVES) — the
// fallback when the live service list cannot be read.
const KNOWN_SPLOSE_SERVICES = Object.freeze({
  '131003': 'assessment', '125821': 'initial', '166733': 'mdt',
  '487597': 'telehealth', '125320': 'therapy',
});

// Face-to-face kinds that never take the client's address by default
// (BOOKING_LEAVES noDefaultAddress): they can happen from anywhere.
const NO_DEFAULT_ADDRESS = new Set(['mdt', 'mdu', 'telehealth', 'telehealth-ei']);

// event_type the rest of the portal keys off, per booking group/kind.
function eventTypeFor(kind) {
  const group = bookingGroup(kind);
  if (group === 'direct') return 'therapy';
  if (group === 'report' || group === 'nf2f') return 'report';
  if (group === 'travel') return 'travel';
  if (kind === 'pd') return 'cpd';
  if (kind === 'lunch') return 'lunch';
  if (kind === 'supervision') return 'meeting';
  return 'admin';
}

const VIRTUAL_PLACE = /\b(teams|zoom|google meet|webex|skype|telehealth|online|virtual|phone)\b|https?:\/\//i;

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function hasWord(hay, word) {
  if (!word) return false;
  return (' ' + hay + ' ').includes(' ' + word + ' ');
}

/** PURE — booking kind for a Splose service name (direct ones mirror directLeafForService). */
function leafForServiceName(name) {
  const t = String(name || '').toLowerCase();
  // Reports and non-face-to-face work are appointment services too (23 Dec 2026).
  const n = norm(t);
  const indirect = KIND_RULES.find(([re, k]) => ['report', 'nf2f'].includes(bookingGroup(k)) && re.test(n));
  if (indirect) return indirect[1];
  if (/\breport\b/.test(n)) return null;   // "Assessment Report": a report, but which kind is asked
  const ei = /early\s*intervention|under\s*9|\bu9\b/.test(t) ? '-ei' : '';
  if (/\bmd[tu]\b/.test(t)) return ei ? null : 'mdt';   // MDU retired 2 Dec 2026: an MDT
  if (/telehealth/.test(t)) return 'telehealth' + ei;
  if (/initial/.test(t)) return 'initial' + ei;
  if (/assessment/.test(t)) return 'assessment' + ei;
  if (/therapy/.test(t)) return 'therapy' + ei;
  return null;
}

// Title words → booking kind. First match wins, so the specific come first.
const KIND_RULES = [
  [/\bfca\b|functional capacity/, 'fca'],
  [/assistive tech|\bat (report|assessment|trial)\b/, 'at-report'],
  [/progress report/, 'progress-report'],
  [/support letter|letter of support/, 'support-letter'],
  [/case ?not(e|es|ing)\b/, 'case-noting'],
  [/case management|case mgmt/, 'case-management'],
  [/resource|session prep|\bprep\b/, 'resource-prep'],
  [/\bemails?\b/, 'emails'],
  [/phone call|\bcalls?\b/, 'phone-calls'],
  [/\bflight\b.*\bcheck ?in\b|\bcheck ?in\b.*\bflight\b/, 'flight-checkin'],
  [/\bflight\b|\bflying\b/, 'flight'],
  [/\btravel\b|\bdriv(e|ing) to\b/, 'travel-block'],
  [/supervision/, 'supervision'],
  [/\bpd\b|\bcpd\b|professional development|training|webinar|conference/, 'pd'],
  [/\blunch\b/, 'lunch'],
  [/\bmd[tu]\b|multi ?disciplinary/, 'mdt'],   // MDU retired 2 Dec 2026
  [/telehealth|video (call|session)/, 'telehealth'],
  [/\binitial\b|\bintake\b/, 'initial'],
  [/assessment|\bwhodas\b/, 'assessment'],
  [/therapy|\bsession\b|\bot\b|appointment|\bappt\b|home visit|school visit/, 'therapy'],
];
const EI_RE = /early intervention|under 9|\bu9\b|\bei\b/;
const EI_KINDS = new Set(['assessment', 'initial', 'telehealth', 'therapy']);

/** PURE — booking kind from a block's title (and place). */
function kindFromText(title, location) {
  const t = ' ' + norm(title) + ' ';
  let kind = null;
  for (const [re, k] of KIND_RULES) { if (re.test(t)) { kind = k; break; } }
  if (!kind) return null;
  // A Teams/Zoom place turns a plain session into telehealth.
  if (kind === 'therapy' && location && VIRTUAL_PLACE.test(location)) kind = 'telehealth';
  if (EI_KINDS.has(kind) && EI_RE.test(t)) kind += '-ei';
  return kind;
}

function streetOf(address) {
  // "12 Example St, Applecross WA 6153" → "12 example st"
  const first = String(address || '').split(',')[0];
  const n = norm(first);
  return /\d/.test(n) && n.length >= 6 ? n : null;
}

/**
 * PURE — which caseload client a block is for, from its title and location.
 * Returns { client, confidence, source, candidates } or null.
 */
function clientFromText(title, location, clients) {
  const t = norm(title);
  const full = [];
  const initial = [];
  const firstOnly = [];
  for (const c of clients || []) {
    const parts = norm(c.fullName).split(' ').filter(Boolean);
    if (parts.length < 2) continue;
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (hasWord(t, first) && hasWord(t, last)) full.push(c);
    else if (hasWord(t, last) && hasWord(t, first[0])) initial.push(c);
    else if (first.length >= 3 && hasWord(t, first)) firstOnly.push(c);
  }
  const loc = norm(location);
  const byAddress = loc ? (clients || []).filter(c => { const s = streetOf(c.formattedAddress); return s && loc.includes(s); }) : [];

  const pick = (list, confidence, source) => {
    if (list.length === 1) return { client: list[0], confidence, source, candidates: list };
    return { client: null, confidence: 'low', source, candidates: list.slice(0, 5) };
  };
  if (full.length) {
    if (full.length === 1) return pick(full, 'high', 'title');
    // Several clients named — the address may say which.
    const both = full.filter(c => byAddress.includes(c));
    return both.length === 1 ? pick(both, 'high', 'title+address') : pick(full, 'low', 'title');
  }
  if (byAddress.length === 1) {
    const corroborated = initial.includes(byAddress[0]) || firstOnly.includes(byAddress[0]);
    return pick(byAddress, corroborated ? 'high' : 'medium', 'address');
  }
  if (initial.length) return pick(initial, initial.length === 1 ? 'medium' : 'low', 'title');
  if (firstOnly.length) return pick(firstOnly, 'low', 'title');
  return null;
}

/**
 * PURE — the whole guess for one block.
 *
 * @param {object} ev        events row (title, location, event_type, client_id,
 *                           client_name, splose_id, is_teams_meeting, custom_metadata)
 * @param {object} ctx
 * @param {Array}  ctx.clients       caseload clients {id, fullName, formattedAddress}
 * @param {string} [ctx.serviceName] the Splose appointment's service name, if known
 * @param {string} [ctx.serviceId]   the Splose appointment's service id, if known
 * @returns {{ status, kind, group, client, location, fields, missing, eventType }}
 */
function classifyBlock(ev, ctx = {}) {
  const clients = ctx.clients || [];
  const fields = {};
  const location = String(ev.location || '').trim();
  const virtual = !!ev.is_teams_meeting || !!ev.teams_join_link || ev.event_type === 'teams_meeting' || (location && VIRTUAL_PLACE.test(location));

  // ── Kind ─────────────────────────────────────────────────────────────────
  let kind = null;
  const svcLeaf = ctx.serviceName ? leafForServiceName(ctx.serviceName)
    : (ctx.serviceId != null ? KNOWN_SPLOSE_SERVICES[String(ctx.serviceId)] || null : null);
  if (svcLeaf) {
    kind = svcLeaf;
    fields.kind = { value: kind, confidence: 'high', source: 'splose' };
  } else {
    // The portal's own placeholder title for a Splose import says nothing.
    let k = /booked in splose/i.test(ev.title || '') ? null : kindFromText(ev.title, location);
    // A Teams / online meeting turns a plain session into telehealth.
    if (k && virtual && /^therapy/.test(k)) k = k.replace('therapy', 'telehealth');
    if (k) {
      kind = k;
      fields.kind = { value: kind, confidence: 'high', source: 'title' };
    } else if (ev.event_type === 'travel') {
      // Outlook's "Travel" category: a travel block, from where to where is asked.
      kind = 'travel-block';
      fields.kind = { value: kind, confidence: 'medium', source: 'category' };
    } else if (ev.splose_id || ev.event_type === 'therapy') {
      // A Splose appointment, or Outlook's "Client Appointments" category:
      // a client session of some sort, but which one is a guess.
      kind = virtual ? 'telehealth' : 'therapy';
      fields.kind = { value: kind, confidence: 'medium', source: ev.splose_id ? 'splose' : 'category' };
    } else if (virtual) {
      kind = 'telehealth';
      fields.kind = { value: kind, confidence: 'low', source: 'location' };
    } else {
      fields.kind = { value: null, confidence: 'none', source: null };
    }
  }
  const group = kind ? bookingGroup(kind) : null;
  const clientRule = group ? CLIENT_RULE[group] : 'optional';

  // ── Client ───────────────────────────────────────────────────────────────
  let client = null;
  if (ev.client_id) {
    const known = clients.find(c => String(c.id) === String(ev.client_id));
    client = { id: String(ev.client_id), fullName: (known && known.fullName) || ev.client_name || null,
      formattedAddress: (known && known.formattedAddress) || null };
    fields.client = { value: client.id, confidence: 'high', source: ev.splose_id ? 'splose' : 'event' };
  } else if (clientRule !== 'none') {
    const m = clientFromText(ev.title, location, clients);
    if (m && m.client) {
      client = { id: String(m.client.id), fullName: m.client.fullName || null, formattedAddress: m.client.formattedAddress || null };
      fields.client = { value: client.id, confidence: m.confidence, source: m.source };
    } else {
      fields.client = { value: null, confidence: 'none', source: m ? m.source : null,
        candidates: m ? m.candidates.map(c => String(c.id)) : [] };
    }
  } else {
    fields.client = { value: null, confidence: 'n/a', source: null };
  }

  // ── Location ─────────────────────────────────────────────────────────────
  let place = null;
  const needsPlace = group === 'direct' && !NO_DEFAULT_ADDRESS.has(kind) && !virtual;
  if (location && !VIRTUAL_PLACE.test(location)) {
    place = location;
    fields.location = { value: place, confidence: 'high', source: 'event' };
  } else if (needsPlace && client && client.formattedAddress) {
    place = client.formattedAddress;
    fields.location = { value: place, confidence: fields.client.confidence === 'high' ? 'high' : 'medium', source: 'client_address' };
  } else if (needsPlace) {
    fields.location = { value: null, confidence: 'none', source: null };
  } else {
    fields.location = { value: null, confidence: 'n/a', source: virtual ? 'virtual' : null };
  }

  // ── Verdict ──────────────────────────────────────────────────────────────
  const missing = [];
  const unsure = [];
  if (!kind) missing.push('kind');
  else if (fields.kind.confidence !== 'high') unsure.push('kind');
  if (clientRule === 'required') {
    if (!client) missing.push('client');
    else if (fields.client.confidence !== 'high') unsure.push('client');
  }
  if (needsPlace) {
    if (!place) missing.push('location');
    else if (fields.location.confidence !== 'high') unsure.push('location');
  }
  // A travel block is its start and end; a flight its number and time — asked.
  if (kind === 'travel-block') missing.push('route');
  else if (kind === 'flight' || kind === 'flight-checkin') missing.push('flight');
  // Every block made outside the portal waits for a person (19 Nov 2026):
  // even one Splose fully describes still needs where the clinician came from
  // and went to, so nothing is settled outright any more. A confident guess is
  // applied (and held out of invoicing); anything short asks first.
  const status = (missing.length || unsure.length) ? 'needs_input' : 'guessed';

  return {
    status, kind, group, eventType: kind ? eventTypeFor(kind) : null,
    client: client && clientRule !== 'none' ? client : null,
    location: place, virtual, fields, missing, unsure,
    needsTravel: group === 'travel' ? false : needsTravel(place, virtual),
  };
}

/** PURE — a block at a real place (not online) moves the clinician, so travel needs before/after. */
function needsTravel(location, virtual) {
  const l = String(location || '').trim();
  return !!l && !virtual && !VIRTUAL_PLACE.test(l);
}

const TRAVEL_SIDES = ['before', 'after'];
/**
 * "As the day runs" — the answer bulk confirm gives a block at a place. It
 * resolves to nothing (day-route.js resolveSpec / travel.js resolveTravelPoint
 * return null for it) and is not a review answer between stops, so the day's
 * legs are exactly what billing's day route draws with no answer: the day's
 * base at the ends, a direct drive between stops. It follows the day as it
 * changes, so a moved block needs nothing re-derived.
 */
function routeDefault() { return { kind: 'route', purpose: 'route', source: 'day_route_default' }; }
function isRouteDefault(spec) { return !!(spec && spec.source === 'day_route_default'); }
/**
 * PURE — validate one before/after answer from the review and turn it into
 * the travel spec Smart Booking stores (custom_metadata.travel.before/after,
 * read by travel.js sessionTravelOverride / resolveTravelPoint):
 *   { mode: 'home', homeAddress? }              → purpose 'home' (the day's home base)
 *   { mode: 'address', address, placeId?, lat?, lng?, label? } → purpose 'elsewhere'
 * Returns { spec } or { error }.
 */
function travelSpecFrom(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'missing' };
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  if (raw.mode === 'route') return { spec: routeDefault() };
  if (raw.mode === 'home') {
    const spec = { kind: 'address', address: str(raw.homeAddress, 300), label: 'Home', purpose: 'home', source: 'block_review' };
    return { spec };
  }
  if (raw.mode === 'address') {
    const address = str(raw.address, 300);
    if (address.length < 3) return { error: 'address' };
    const spec = { kind: 'address', address, label: str(raw.label, 120) || address.split(',')[0], purpose: 'elsewhere', source: 'block_review' };
    const placeId = str(raw.placeId, 300); if (placeId) spec.placeId = placeId;
    const lat = num(raw.lat), lng = num(raw.lng);
    if (lat !== undefined && lng !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { spec.lat = lat; spec.lng = lng; }
    return { spec };
  }
  return { error: 'mode' };
}

/** PURE — { before, after } answers → { travel } or { error: side }. Both sides required. */
function travelFrom(raw) {
  const out = {};
  for (const side of TRAVEL_SIDES) {
    const r = travelSpecFrom(raw && raw[side]);
    if (r.error) return { error: side };
    out[side] = r.spec;
  }
  return { travel: out };
}

/** PURE — what a guess was made from; a change means look again. */
function fingerprintOf(ev) {
  const t = (v) => (v instanceof Date ? v.toISOString() : String(v || ''));
  return [norm(ev.title), norm(ev.location), t(ev.start_time), t(ev.end_time), String(ev.client_id || ''),
    (ev.is_teams_meeting || ev.teams_join_link) ? 'online' : ''].join('|');
}

/**
 * PURE — the booking a portal booking would carry, through Smart Booking's own
 * validator (booking-rules.validateBooking): one rule for both. Returns
 * { booking } or { error }.
 *   extra.clients  [{id, fullName}] — nf2f (several or none), MDT/MDU (several)
 *   extra.route    { from, to } — travel block
 *   extra.flight   { number, depUtc, … } — flight / check-in
 */
function buildBooking(kind, client, extra = {}) {
  const group = bookingGroup(kind);
  if (!group) return { error: 'Unknown booking type' };
  const list = (extra.clients || []).filter(Boolean).map(c => ({ clientId: String(c.id), clientName: c.fullName || null }));
  const first = client ? { clientId: String(client.id), clientName: client.fullName || null } : (list[0] || null);
  const b = { kind, clientId: first ? first.clientId : null, clientName: first ? first.clientName : null };
  if (group === 'nf2f') b.clients = list.length ? list : (first ? [first] : []);
  if ((kind === 'mdt' || kind === 'mdu') && list.length > 1) b.clients = list;
  if (extra.route) b.route = extra.route;
  if (extra.flight) b.flight = extra.flight;
  // "Client to be added": a report/direct service whose client is not on the
  // caseload yet is held — validated as if it had one, then the id is dropped.
  if (extra.pendingClientName && !b.clientId && CLIENT_RULE[group] === 'required') b.clientId = 'pending';
  const v = validateBooking({ booking: b });
  if (!v.ok) return { error: v.error };
  const booking = v.booking;
  if (extra.pendingClientName && booking.clientId === 'pending') {
    booking.clientId = null; booking.clientName = null; booking.pendingClientName = String(extra.pendingClientName).slice(0, 120);
  }
  return { booking };
}

/** PURE — kept for older callers: the booking, or a bare one when the validator refuses. */
function bookingFor(kind, client) {
  const r = buildBooking(kind, client);
  if (r.booking) return r.booking;
  const group = bookingGroup(kind);
  return { kind, group, clientId: null, clientName: null };
}

/** PURE — intake filter: why an Outlook event is not an appointment to review, or null. */
function intakeSkipReason(ev) {
  if ((ev.origin || ev.source) === 'splose') return null;
  if (ev.outlook_is_all_day === true) return 'all_day';
  if (String(ev.outlook_show_as || '').toLowerCase() === 'free') return 'free';
  const resp = String(ev.outlook_response || '').toLowerCase();
  if (resp === 'declined') return 'declined';
  if (ev.outlook_is_organizer === false && ['tentativelyaccepted', 'notresponded', 'none'].includes(resp)) return 'invitee';
  return null;
}

// ── Service: sweep, apply, confirm, dismiss ─────────────────────────────────

const SWEEP_LIMIT = 300;
const SPLOSE_LOOKUPS_PER_SWEEP = 25;
const OPEN_STATUSES = ['guessed', 'needs_input', 'client_pending'];

function createBlockReview({ db, sploseApi, log = () => {} }) {
  const pool = db.pool;

  /**
   * Write a booking onto the event (booking-apply.js, the writer Smart Booking
   * uses) and keep what it replaced. client_id is set only for a direct
   * service — a report/nf2f client lives in `booking`, as a portal booking's
   * does: client_id marks a Splose appointment.
   */
  async function applyToEvent(q, ev, { kind, client, clients = null, route = null, flight = null, location, travel = null,
    clearPlace = false, pendingClientName = null, booking = null }) {
    if (!booking) {
      const built = buildBooking(kind, client, { clients, route, flight, pendingClientName });
      if (built.error) { const e = new Error(built.error); e.code = 'BOOKING_INVALID'; throw e; }
      booking = built.booking;
    }
    const group = booking.group;
    const before = {
      event_type: ev.event_type, client_id: ev.client_id ?? null, client_name: ev.client_name ?? null,
      booking: (ev.custom_metadata && ev.custom_metadata.booking) || null,
      travel: (ev.custom_metadata && ev.custom_metadata.travel) || null,
      location: ev.location ?? null, manual_location: ev.manual_location ?? null,
      is_manual_location_override: !!ev.is_manual_location_override,
      is_teams_meeting: !!ev.is_teams_meeting,
    };
    const linkId = booking.clientId;
    const setClient = group === 'direct' && linkId && !ev.client_id;
    await applyBooking(q, ev.id, {
      booking, eventType: eventTypeFor(kind), telehealth: /^telehealth/.test(kind),
      clientLink: setClient ? { id: linkId, name: booking.clientName || null } : null, clientNameKeep: false,
    });
    const setPlace = location && location !== String(ev.location || '').trim();
    if (setPlace) {
      await q.query(
        `UPDATE events SET location = $2::text, manual_location = jsonb_build_object('address', $2::text, 'source', 'block_review'),
                is_manual_location_override = TRUE, updated_at = NOW() WHERE id = $1`, [ev.id, location]);
    }
    if (clearPlace && !location) {
      // The person cleared the place ("at my desk / online"): the block stops
      // being a stop on the day's route. Its Outlook text is kept in `before`.
      await q.query(
        `UPDATE events SET location = '', manual_location = NULL, is_manual_location_override = TRUE, updated_at = NOW() WHERE id = $1`, [ev.id]);
    }
    if (travel) {
      // Where the clinician came from and went to: merged into the event's
      // travel the way Smart Booking stores it. A between-stops choice made
      // earlier (travel.next) and moved legs stay as they were.
      await q.query(
        `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb)
            || jsonb_build_object('travel', COALESCE(custom_metadata->'travel', '{}'::jsonb) || $2::jsonb)
          WHERE id = $1`,
        [ev.id, JSON.stringify({ before: travel.before, after: travel.after })]);
    }
    return before;
  }

  async function restoreEvent(q, eventId, before) {
    if (!before) return;
    await q.query(
      `UPDATE events SET
          event_type = $2,
          custom_metadata = CASE WHEN $3::jsonb IS NULL THEN COALESCE(custom_metadata, '{}'::jsonb) - 'booking'
                                 ELSE COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('booking', $3::jsonb) END,
          client_id = $4, client_name = $5, location = $6, manual_location = $7::jsonb,
          is_manual_location_override = $8,
          is_teams_meeting = CASE WHEN $9::boolean IS NULL THEN is_teams_meeting ELSE $9 END,
          updated_at = NOW()
        WHERE id = $1`,
      [eventId, before.event_type, before.booking ? JSON.stringify(before.booking) : null,
        before.client_id, before.client_name, before.location,
        before.manual_location ? JSON.stringify(before.manual_location) : null, !!before.is_manual_location_override,
        before.is_teams_meeting === undefined ? null : !!before.is_teams_meeting]);
  }

  /** The Splose service of a Splose-sourced block, read once and kept on the event. */
  async function serviceFor(ev, budget, serviceNames) {
    const meta = ev.custom_metadata || {};
    let id = meta.splose_service_id != null ? String(meta.splose_service_id) : null;
    if (!id && ev.splose_id && sploseApi && budget.left > 0) {
      budget.left -= 1;
      try {
        const appt = await sploseApi.getAppointment(ev.splose_id);
        if (appt && appt.serviceId != null) {
          id = String(appt.serviceId);
          await pool.query(
            `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('splose_service_id', $2::text) WHERE id = $1`,
            [ev.id, id]);
        }
      } catch (_) { /* Splose unreachable: the kind stays a guess */ }
    }
    const serviceName = id && serviceNames ? serviceNames.get(id) || null : null;
    if (serviceName && meta.splose_service_name !== serviceName) {
      // Kept with the id: invoicing can tell a report from a session with Splose
      // switched off or unreadable (billing/splose-origin-work.js).
      await pool.query(
        `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('splose_service_name', $2::text) WHERE id = $1`,
        [ev.id, serviceName]);
    }
    return { serviceId: id, serviceName };
  }

  async function loadServiceNames() {
    if (!sploseApi || typeof sploseApi.getServices !== 'function') return null;
    try {
      const list = await sploseApi.getServices();
      const m = new Map();
      for (const s of (Array.isArray(list) ? list : (list && list.data) || [])) {
        if (s && s.id != null) m.set(String(s.id), s.name || s.title || '');
      }
      return m;
    } catch (_) { return null; }
  }

  async function writeReview(q, ev, userId, status, guess, before, extra = {}) {
    await q.query(
      `INSERT INTO event_block_reviews (event_id, user_id, status, guess, before, fingerprint, classifier_version, classified_at, reason)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, NOW(), $8)
       ON CONFLICT (event_id) DO UPDATE SET status = EXCLUDED.status, guess = EXCLUDED.guess,
         before = COALESCE(event_block_reviews.before, EXCLUDED.before), fingerprint = EXCLUDED.fingerprint,
         classifier_version = EXCLUDED.classifier_version, classified_at = NOW(), reason = EXCLUDED.reason`,
      [ev.id, userId, status, JSON.stringify(guess), before ? JSON.stringify(before) : null,
        fingerprintOf(ev), CLASSIFIER_VERSION, extra.reason || null]);
  }

  /**
   * Classify the caller's outside-the-portal blocks from `since` onward:
   *   • new blocks are classified (or auto-dismissed by the intake filters:
   *     all-day, shown free, declined, invited and not accepted);
   *   • guessed / needs_input blocks whose title, place, time or online facts
   *     changed — or that were classified by an older CLASSIFIER_VERSION — are
   *     guessed again (an applied guess is undone first);
   *   • a confirmed block that moved keeps the person's kind and client; only
   *     a defaulted travel answer ("as the day runs") is re-derived.
   * Dismissed rows are left alone.
   */
  async function sweep(userId, { since, clients }) {
    const { rows } = await pool.query(
      `SELECT e.id, e.title, e.start_time, e.end_time, e.location, e.event_type, e.client_id, e.client_name,
              e.splose_id, e.outlook_id, e.is_teams_meeting, e.teams_join_link, e.custom_metadata, e.manual_location,
              e.is_manual_location_override, COALESCE(e.created_by_source, e.source) AS origin,
              e.outlook_is_all_day, e.outlook_show_as, e.outlook_response, e.outlook_is_organizer,
              br.status AS review_status, br.fingerprint AS review_fingerprint, br.before AS review_before,
              br.classifier_version AS review_version
         FROM events e
         LEFT JOIN event_block_reviews br ON br.event_id = e.id
        WHERE e.user_id = $1
          AND COALESCE(e.is_deleted, FALSE) = FALSE
          AND COALESCE(e.created_by_source, e.source) IN ('outlook', 'splose')
          AND e.start_time >= ($2::date)
          AND e.start_time <  NOW() + INTERVAL '60 days'
          AND COALESCE(e.event_type, '') <> 'leave'
          AND (
                (br.event_id IS NULL AND e.custom_metadata->'booking' IS NULL)
             OR br.status IN ('guessed', 'needs_input')
             OR br.status = 'confirmed'
          )
        ORDER BY (br.event_id IS NULL) DESC, e.start_time
        LIMIT ${SWEEP_LIMIT * 2}`,
      [userId, since]);
    const fresh = (r) => r.review_fingerprint !== fingerprintOf(r);
    const pending = rows.filter(r => !r.review_status
      || ((r.review_status === 'guessed' || r.review_status === 'needs_input') && (fresh(r) || Number(r.review_version) < CLASSIFIER_VERSION)))
      .slice(0, SWEEP_LIMIT);
    const moved = rows.filter(r => r.review_status === 'confirmed' && fresh(r));
    const counts = { guessed: 0, needs_input: 0, confirmed: 0, skipped: 0, reguessed: 0, retimed: 0 };

    const budget = { left: SPLOSE_LOOKUPS_PER_SWEEP };
    const serviceNames = pending.some(r => r.splose_id) ? await loadServiceNames() : null;
    for (const ev of pending) {
      const skip = intakeSkipReason(ev);
      const svc = !skip && ev.splose_id ? await serviceFor(ev, budget, serviceNames) : {};
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        let base = ev;
        if (ev.review_status === 'guessed' && ev.review_before) {
          // Outlook changed a guessed block: undo the old guess, guess again.
          await restoreEvent(client, ev.id, ev.review_before);
          base = { ...ev, ...(await client.query('SELECT * FROM events WHERE id = $1', [ev.id])).rows[0], origin: ev.origin };
          counts.reguessed += 1;
        }
        if (skip) {
          await writeReview(client, base, userId, 'dismissed', { skipped: skip }, null, { reason: skip });
          counts.skipped += 1;
        } else {
          const g = classifyBlock(base, { clients, serviceId: svc.serviceId, serviceName: svc.serviceName });
          let before = null;
          if (g.status === 'guessed') before = await applyToEvent(client, base, { kind: g.kind, client: g.client, location: g.location });
          await writeReview(client, base, userId, g.status, storedGuess(g), before);
          counts[g.status] += 1;
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        log(`block-review: event ${ev.id} not classified (${err.code || 'error'})`);
      } finally { client.release(); }
    }
    for (const ev of moved) {
      // The person's classification stands; a defaulted travel answer follows the day.
      const t = (ev.custom_metadata && ev.custom_metadata.travel) || {};
      const patch = {};
      for (const side of TRAVEL_SIDES) if (isRouteDefault(t[side])) patch[side] = routeDefault();
      if (Object.keys(patch).length) {
        await pool.query(
          `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb)
              || jsonb_build_object('travel', COALESCE(custom_metadata->'travel', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
          [ev.id, JSON.stringify(patch)]);
      }
      await pool.query(
        `UPDATE event_block_reviews SET fingerprint = $2, guess = guess || jsonb_build_object('retimedAt', NOW()::text) WHERE event_id = $1`,
        [ev.id, fingerprintOf(ev)]);
      counts.retimed += 1;
    }
    return { classified: pending.length, ...counts };
  }

  function storedGuess(g) {
    return { kind: g.kind, group: g.group, clientId: g.client ? g.client.id : null,
      clientName: g.client ? g.client.fullName : null, location: g.location, virtual: g.virtual,
      fields: g.fields, missing: g.missing, unsure: g.unsure, needsTravel: !!g.needsTravel };
  }

  /** The caller's open reviews (guessed, needs_input, client to be added), oldest first. */
  async function list(userId, { since }) {
    const { rows } = await pool.query(
      `SELECT br.event_id, br.status, br.guess, br.classified_at,
              e.title, e.start_time, e.end_time, e.location, e.client_id, e.client_name,
              e.splose_id, e.outlook_id, e.outlook_series_master_id, e.is_teams_meeting,
              COALESCE(e.created_by_source, e.source) AS origin
         FROM event_block_reviews br
         JOIN events e ON e.id = br.event_id
        WHERE br.user_id = $1 AND br.status = ANY($3::text[])
          AND COALESCE(e.is_deleted, FALSE) = FALSE
          AND e.start_time >= ($2::date)
        ORDER BY e.start_time
        LIMIT ${SWEEP_LIMIT}`,
      [userId, since, OPEN_STATUSES]);
    return rows;
  }

  /** Unresolved counts for the calendar badge — no sweep, one cheap query. */
  async function counts(userId, { since }) {
    const { rows } = await pool.query(
      `SELECT br.status, COUNT(*)::int AS n
         FROM event_block_reviews br JOIN events e ON e.id = br.event_id
        WHERE br.user_id = $1 AND br.status = ANY($3::text[])
          AND COALESCE(e.is_deleted, FALSE) = FALSE AND e.start_time >= ($2::date)
        GROUP BY br.status`, [userId, since, OPEN_STATUSES]);
    const by = Object.fromEntries(rows.map(r => [r.status, r.n]));
    const guessed = by.guessed || 0, needsInput = by.needs_input || 0, clientPending = by.client_pending || 0;
    return { guessed, needsInput, clientPending, unresolved: guessed + needsInput + clientPending };
  }

  async function lockOwn(q, userId, eventId) {
    const { rows } = await q.query(
      `SELECT e.*, br.status AS review_status, br.before AS review_before
         FROM events e JOIN event_block_reviews br ON br.event_id = e.id
        WHERE e.id = $1 AND e.user_id = $2 AND br.user_id = $2
        FOR UPDATE OF br`, [eventId, userId]);
    return rows[0] || null;
  }

  /** Billing sees the change at once: drafts holding the event go stale, the live-draft pass sees updated_at. */
  async function touchForBilling(q, eventId, what) {
    await q.query(`UPDATE events SET updated_at = NOW() WHERE id = $1`, [eventId]);
    await q.query(`SELECT billing_flag_event_change_for($1, $2)`, [eventId, what]).catch(() => {});
  }

  function isVirtualFor(kind, ev) {
    return /^telehealth/.test(kind) || NO_DEFAULT_ADDRESS.has(kind) || bookingGroup(kind) === 'travel'
      || !!ev.is_teams_meeting || !!ev.teams_join_link || ev.event_type === 'teams_meeting';
  }

  /** One block, inside the caller's transaction. Returns { ok } or { error }. */
  async function confirmOne(q, userId, ev, choice) {
    const { kind, client, clients, route, flight, location, clearPlace = false, outcome = null, pendingClientName = null } = choice;
    let { travel = null } = choice;
    let base = ev;
    if (ev.review_status === 'guessed' && ev.review_before) {
      await restoreEvent(q, ev.id, ev.review_before);
      base = (await q.query('SELECT * FROM events WHERE id = $1', [ev.id])).rows[0];
    }
    // In person at a real place: where the clinician was before and after is
    // required — an answer, or "as the day runs" (travel === 'default').
    const place = clearPlace ? location : (location || base.location);
    const physical = needsTravel(place, isVirtualFor(kind, base));
    if (travel === 'default') travel = physical ? { before: routeDefault(), after: routeDefault() } : null;
    if (physical && !travel) return { error: 'travel_required' };
    const built = buildBooking(kind, client, { clients, route, flight, pendingClientName });
    if (built.error) return { error: 'invalid', message: built.error };
    const before = await applyToEvent(q, base, { kind, client, location, travel, clearPlace, booking: built.booking });
    if (outcome === 'cancelled' || outcome === 'late_cancellation') {
      // event-cancel.js semantics: the session stays, status 'cancelled' with
      // its cancellation record; a late cancellation is charged (billed _CA).
      const cur = (await q.query('SELECT start_time, client_id FROM events WHERE id = $1', [ev.id])).rows[0];
      const record = buildCancellation({ startTime: cur.start_time, cancelledAt: new Date(), by: userId,
        reasonLabel: outcome === 'late_cancellation' ? 'Late cancellation (from block review)' : 'Cancelled (from block review)',
        charge: outcome === 'late_cancellation', clientId: cur.client_id });
      record.source = 'block_review';
      await q.query(
        `UPDATE events SET status = 'cancelled',
                custom_metadata = jsonb_set(COALESCE(custom_metadata, '{}'::jsonb), '{cancellation}', $2::jsonb, true), updated_at = NOW()
          WHERE id = $1`, [ev.id, JSON.stringify(record)]);
    }
    const status = built.booking.pendingClientName ? 'client_pending' : 'confirmed';
    await q.query(
      `UPDATE event_block_reviews SET status = $7, resolved_by = CASE WHEN $7 = 'confirmed' THEN $2::uuid END,
              resolved_at = CASE WHEN $7 = 'confirmed' THEN NOW() END,
              before = COALESCE(before, $3::jsonb),
              guess = guess || jsonb_build_object('confirmed', jsonb_build_object('kind', $4::text, 'clientId', $5::text, 'location', $6::text,
                        'clients', $8::jsonb, 'outcome', $9::text, 'pendingClientName', $10::text))
        WHERE event_id = $1`,
      [ev.id, userId, JSON.stringify(before), kind, built.booking.clientId || null, location || null, status,
        JSON.stringify(built.booking.clients || null), outcome, built.booking.pendingClientName || null]);
    await touchForBilling(q, ev.id, 'reviewed');
    return { ok: true, status };
  }

  /**
   * A person settles a block: { kind, client?, clients?, route?, flight?,
   * location?, travel?, outcome?, pendingClientName?, applyToSeries? }.
   * A guessed block's earlier guess is undone first, so the event ends up
   * exactly as chosen. applyToSeries copies the choice onto this block's later
   * occurrences in the same Outlook series that nobody has settled yet.
   */
  async function confirm(userId, eventId, choice) {
    const q = await pool.connect();
    try {
      await q.query('BEGIN');
      const ev = await lockOwn(q, userId, eventId);
      if (!ev) { await q.query('ROLLBACK'); return { error: 'not_found' }; }
      if (!OPEN_STATUSES.includes(ev.review_status)) { await q.query('ROLLBACK'); return { error: 'already_resolved' }; }
      const out = await confirmOne(q, userId, ev, choice);
      if (out.error) { await q.query('ROLLBACK'); return out; }
      const eventIds = [ev.id];
      if (choice.applyToSeries && ev.outlook_series_master_id) {
        const { rows: sibs } = await q.query(
          `SELECT e.id FROM events e LEFT JOIN event_block_reviews br ON br.event_id = e.id
            WHERE e.user_id = $1 AND e.outlook_series_master_id = $2 AND e.id <> $3 AND e.start_time > $4
              AND COALESCE(e.is_deleted, FALSE) = FALSE
              AND (br.event_id IS NULL OR br.status IN ('guessed', 'needs_input'))
            ORDER BY e.start_time LIMIT 200`,
          [userId, ev.outlook_series_master_id, ev.id, ev.start_time]);
        for (const s of sibs) {
          // An occurrence never classified yet gets its review row first.
          await q.query(
            `INSERT INTO event_block_reviews (event_id, user_id, status, guess, classifier_version)
             VALUES ($1, $2, 'needs_input', '{}'::jsonb, $3) ON CONFLICT (event_id) DO NOTHING`, [s.id, userId, CLASSIFIER_VERSION]);
          const sev = await lockOwn(q, userId, s.id);
          if (!sev || !['guessed', 'needs_input'].includes(sev.review_status)) continue;
          // Each occurrence is its own trip: a typed before/after is copied, else "as the day runs".
          const r = await confirmOne(q, userId, sev, { ...choice, travel: choice.travel || 'default' });
          if (r.ok) eventIds.push(s.id);
        }
      }
      await q.query('COMMIT');
      return { ok: true, status: out.status, eventIds, series: eventIds.length - 1 };
    } catch (err) {
      await q.query('ROLLBACK').catch(() => {});
      if (err && err.code === 'BOOKING_INVALID') return { error: 'invalid', message: err.message };
      throw err;
    } finally { q.release(); }
  }

  /** Leave a block as it came in; an applied guess is undone. */
  async function dismiss(userId, eventId) {
    const q = await pool.connect();
    try {
      await q.query('BEGIN');
      const ev = await lockOwn(q, userId, eventId);
      if (!ev) { await q.query('ROLLBACK'); return { error: 'not_found' }; }
      if (!OPEN_STATUSES.includes(ev.review_status)) { await q.query('ROLLBACK'); return { error: 'already_resolved' }; }
      if (ev.review_status === 'guessed' || ev.review_status === 'client_pending') await restoreEvent(q, ev.id, ev.review_before);
      await q.query(`UPDATE event_block_reviews SET status = 'dismissed', resolved_by = $2, resolved_at = NOW() WHERE event_id = $1`, [ev.id, userId]);
      await touchForBilling(q, ev.id, 'dismissed in review');
      await q.query('COMMIT');
      return { ok: true, eventIds: [ev.id] };
    } catch (err) { await q.query('ROLLBACK').catch(() => {}); throw err; } finally { q.release(); }
  }

  /**
   * Accept every applied guess as it stands. A block at a real place takes
   * "as the day runs" for before/after (the day route billing already draws),
   * unless it already carries an answer — so bulk confirm no longer stalls.
   */
  async function confirmAllGuessed(userId, eventIds) {
    const q = await pool.connect();
    try {
      await q.query('BEGIN');
      const { rows } = await q.query(
        `SELECT br.event_id, br.guess, e.location, e.is_teams_meeting, e.teams_join_link, e.event_type, e.custom_metadata
           FROM event_block_reviews br JOIN events e ON e.id = br.event_id
          WHERE br.user_id = $1 AND br.status = 'guessed' AND br.event_id = ANY($2::uuid[]) FOR UPDATE OF br`, [userId, eventIds]);
      let defaultedTravel = 0;
      for (const r of rows) {
        const g = r.guess || {};
        const physical = needsTravel(g.location || r.location, !!g.virtual || isVirtualFor(g.kind || '', r));
        const t = (r.custom_metadata && r.custom_metadata.travel) || {};
        if (physical && !(t.before && t.after)) {
          await q.query(
            `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb)
                || jsonb_build_object('travel', COALESCE(custom_metadata->'travel', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
            [r.event_id, JSON.stringify({ before: t.before || routeDefault(), after: t.after || routeDefault() })]);
          defaultedTravel += 1;
        }
      }
      const ids = rows.map(r => r.event_id);
      let confirmed = 0;
      if (ids.length) {
        const upd = await q.query(
          `UPDATE event_block_reviews SET status = 'confirmed', resolved_by = $1, resolved_at = NOW()
            WHERE user_id = $1 AND status = 'guessed' AND event_id = ANY($2::uuid[]) RETURNING event_id`, [userId, ids]);
        confirmed = upd.rows.length;
        for (const id of ids) await touchForBilling(q, id, 'reviewed');
      }
      await q.query('COMMIT');
      return { confirmed, defaultedTravel, needTravel: 0, eventIds: ids };
    } catch (err) { await q.query('ROLLBACK').catch(() => {}); throw err; } finally { q.release(); }
  }

  /** "Confirm all for this day": every guessed block of the caller's local day. */
  async function confirmDay(userId, date, tz = 'Australia/Perth') {
    const { rows } = await pool.query(
      `SELECT br.event_id FROM event_block_reviews br JOIN events e ON e.id = br.event_id
        WHERE br.user_id = $1 AND br.status = 'guessed' AND COALESCE(e.is_deleted, FALSE) = FALSE
          AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $3)::date = $2::date`, [userId, date, tz]);
    if (!rows.length) return { confirmed: 0, defaultedTravel: 0, needTravel: 0, eventIds: [] };
    return confirmAllGuessed(userId, rows.map(r => r.event_id));
  }

  return { sweep, list, counts, confirm, dismiss, confirmAllGuessed, confirmDay };
}

module.exports = {
  CLASSIFIER_VERSION, KNOWN_SPLOSE_SERVICES,
  classifyBlock, kindFromText, clientFromText, leafForServiceName, eventTypeFor, intakeSkipReason,
  fingerprintOf, bookingFor, buildBooking, createBlockReview, needsTravel, travelSpecFrom, travelFrom, routeDefault,
};
