'use strict';

/**
 * WORK THAT CAME INTO THE CALENDAR FROM SPLOSE (23 Dec 2026).
 *
 * Reports and non-face-to-face work are appointment services in Splose now, so
 * one typed there is imported like a client session: event_type 'therapy', with
 * its client. Two rules keep it off an invoice until a person has settled it:
 *
 *   1. holdReason()     a Splose block nobody has classified (not swept yet, or
 *                       dismissed in the review) never bills as a therapy
 *                       session when its Splose service is a report or
 *                       non-face-to-face service, or cannot be told.
 *   2. findDuplicates() a confirmed one that looks like work already booked in
 *                       the portal is held and asked about: the same work, or
 *                       both real. Nothing is deleted and nothing is dropped
 *                       without an open Needs attention item.
 *
 * Ordinary sessions are untouched: a direct Splose service, any event made in
 * the portal, and any block a person has classified (it carries a booking).
 */

// The practice's direct services (KNOWN_SPLOSE_SERVICES), for when Splose's list cannot be read.
const { leafForServiceName, KNOWN_SPLOSE_SERVICES } = require('../block-review');
const { bookingGroup } = require('../booking-rules');
const { workKind } = require('./splose-billing-source');

const DIRECT_WORDS = /telehealth|therapy|session|initial|consultation|\bmd[tu]\b/i;

/**
 * PURE — what a Splose service is: 'direct' | 'report' | 'nf2f', or null when
 * its name and code do not say (or contradict each other).
 */
function serviceWork({ id = null, name = null, code = null } = {}) {
  const byCode = code ? workKind(code) : null;
  if (byCode === 'report' || byCode === 'nf2f') return byCode;
  // "(Occupational Therapy)" is the discipline on every service, not a session word.
  const n = String(name || '').replace(/\(\s*occupational therapy\s*\)/ig, ' ').trim();
  if (n) {
    // A session code and a session name agree ("Telehealth Video Call" is a session).
    if (byCode === 'direct' && DIRECT_WORDS.test(n)) return 'direct';
    const leaf = leafForServiceName(n);
    const g = leaf ? bookingGroup(leaf) : null;
    if (g === 'direct') return 'direct';
    if (g === 'report' || g === 'nf2f') return byCode === 'direct' ? null : g;
    if (/\breport\b/i.test(n)) return byCode === 'direct' ? null : 'report';
  }
  if (byCode === 'direct') return 'direct';   // nothing in the name says otherwise
  if (id != null && KNOWN_SPLOSE_SERVICES[String(id)]) return 'direct';
  return null;
}

/** PURE — is this event a Splose appointment that was not booked in the portal? */
function fromSplose(ev) {
  return ev.origin === 'splose' || (!!ev.splose_id && ev.origin !== 'app');
}

/** The Splose service of an event: the live appointment, else what the import kept on it. */
function serviceOf(ev, splose) {
  const meta = ev.custom_metadata || {};
  const appt = splose && splose.serviceByAppointment ? splose.serviceByAppointment.get(String(ev.splose_id)) : null;
  const id = appt != null ? String(appt) : meta.splose_service_id != null ? String(meta.splose_service_id) : null;
  const live = id != null && splose && splose.services ? splose.services.get(id) : null;
  const kept = id != null && String(meta.splose_service_id) === id ? meta.splose_service_name || null : null;
  return { id, name: live ? live.title || live.name || null : kept, code: live ? live.code || null : null };
}

/**
 * PURE — why an imported block may not bill as a session, or null when it may:
 *   'report' | 'nf2f'  its Splose service is that kind of work
 *   'unknown'          its Splose service cannot be told (only for a block that
 *                      was made in Splose)
 * A block with a booking was classified (by the review, by Swap type, or in the
 * portal) and is judged by that instead.
 */
function holdReason(ev, splose) {
  if (!ev.splose_id || !fromSplose(ev)) return null;
  if (ev.custom_metadata && ev.custom_metadata.booking) return null;
  const work = serviceWork(serviceOf(ev, splose));
  if (work === 'direct') return null;
  if (work) return work;
  return ev.origin === 'splose' ? 'unknown' : null;
}

// ── Likely duplicates ──────────────────────────────────────────────────────

const ms = d => new Date(d).getTime();
const lengthMin = b => Math.round((ms(b.end_time) - ms(b.start_time)) / 60000);
const bookingOf = b => (b.custom_metadata && b.custom_metadata.booking) || {};

/** PURE — the clients a report or non-face-to-face block names. */
function clientsOf(block) {
  const b = bookingOf(block);
  const list = b.group === 'nf2f' && Array.isArray(b.clients) ? b.clients.filter(c => c && c.clientId).map(c => String(c.clientId)) : [];
  return list.length ? list : b.clientId != null ? [String(b.clientId)] : [];
}

/**
 * PURE — do two blocks look like the same work for this client? Same
 * therapist and same sort of work, and either their times overlap (one person
 * cannot do both), or they are the same type and length on the same day.
 */
function looksSame(a, b, clientId) {
  if (String(a.user_id) !== String(b.user_id)) return false;
  const ba = bookingOf(a), bb = bookingOf(b);
  if (!ba.group || ba.group !== bb.group) return false;
  if (!clientsOf(a).includes(String(clientId)) || !clientsOf(b).includes(String(clientId))) return false;
  if (ms(a.start_time) < ms(b.end_time) && ms(b.start_time) < ms(a.end_time)) return true;
  return a.local_date === b.local_date && ba.kind === bb.kind && Math.abs(lengthMin(a) - lengthMin(b)) <= 1;
}

/** PURE — did someone already say these two are different work for this client? */
function saidDistinct(imported, otherId, clientId) {
  const d = (imported.custom_metadata || {}).distinctWork;
  const ids = d && typeof d === 'object' ? d[String(clientId)] : null;
  return Array.isArray(ids) && ids.map(String).includes(String(otherId));
}

/**
 * PURE — pairs of a Splose-made block and a portal block that look like the
 * same work and nobody has answered. Splose's side is held; when Splose's side
 * is already on an invoice that has gone out and the portal's is not, the
 * portal's is held instead. Both gone out: nothing left to hold.
 * @param blocks  report / non-face-to-face blocks (with origin, splose_id)
 * @param gone    Set of `${eventId}|${clientId}` on an invoice that no longer follows the calendar
 * @returns [{ held, clientId, imported, others: [block] }] — one per held block and client
 */
function findDuplicates(blocks, gone = new Set()) {
  const imported = blocks.filter(fromSplose), portal = blocks.filter(b => !fromSplose(b));
  const out = new Map();
  for (const i of imported) {
    for (const clientId of new Set(clientsOf(i))) {
      for (const p of portal) {
        if (!looksSame(i, p, clientId) || saidDistinct(i, p.id, clientId)) continue;
        const iGone = gone.has(`${i.id}|${clientId}`), pGone = gone.has(`${p.id}|${clientId}`);
        if (iGone && pGone) continue;
        const held = iGone ? p : i, other = iGone ? i : p;
        const k = `${held.id}|${clientId}`;
        if (!out.has(k)) out.set(k, { held, clientId, heldIsImported: held === i, others: [] });
        out.get(k).others.push(other);
      }
    }
  }
  return [...out.values()];
}

/**
 * Remember "both are real" for one client: kept on the Splose-made event, per
 * portal block, so a different look-alike later still asks.
 * `pairs` = [{ importedId, otherId }]
 */
async function markDistinct(tx, { orgId, clientId, pairs }) {
  for (const { importedId, otherId } of pairs) {
    await tx.query(
      `UPDATE events e SET custom_metadata = jsonb_set(COALESCE(e.custom_metadata, '{}'::jsonb), '{distinctWork}',
              COALESCE(e.custom_metadata->'distinctWork', '{}'::jsonb) || jsonb_build_object($3::text,
                (SELECT COALESCE(jsonb_agg(DISTINCT x), '[]'::jsonb) FROM jsonb_array_elements_text(
                   COALESCE(e.custom_metadata->'distinctWork'->($3::text), '[]'::jsonb) || jsonb_build_array($4::text)) x)), true),
              updated_at = NOW()
         FROM users u WHERE u.id = e.user_id AND e.id = $1::uuid AND u.organisation_id = $2`,
      [importedId, orgId, String(clientId), String(otherId)]);
  }
}

module.exports = { serviceWork, serviceOf, fromSplose, holdReason, clientsOf, looksSame, findDuplicates, markDistinct };
