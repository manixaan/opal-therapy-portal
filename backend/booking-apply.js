'use strict';

/**
 * APPLY A BOOKING — one writer for "this event is this booking" (1 Dec 2026).
 *
 * Smart Booking (routes.js createBookingCore) and the block review's confirm
 * (block-review.js) both end with the same facts on the event:
 *
 *   custom_metadata.booking   the validated booking (booking-rules.js shape)
 *   client_id / client_name   the direct-service client link (a report or
 *                             nf2f client lives only in `booking`)
 *   event_type                when the caller derives one (block review);
 *                             Smart Booking keeps the one its categories gave
 *   is_teams_meeting          set (never cleared) for an online booking
 *   calendar_event_mmm        the session's MMM zone, when one was chosen
 *
 * `tolerant: true` (Smart Booking) logs and carries on when a step fails, as
 * the booking route always has; otherwise a failure throws (block review runs
 * inside a transaction).
 */

async function step(tolerant, label, fn) {
  if (!tolerant) return fn();
  try { return await fn(); } catch (e) { console.warn(`⚠️  ${label} (non-fatal):`, e.message); return null; }
}

/**
 * @param {object} q          pg client or pool
 * @param {string} eventId
 * @param {object} p
 * @param {object|null} p.booking      validated booking, or null (legacy caller: nothing written)
 * @param {object|null} [p.clientLink] { id, name } — the direct-service client
 * @param {boolean} [p.clientNameKeep] keep an existing client_name (COALESCE), as Smart Booking does
 * @param {string}  [p.eventType]
 * @param {boolean} [p.telehealth]
 * @param {object}  [p.mmm]           { zone, address, userId, explicit }
 * @param {boolean} [p.tolerant]
 */
async function applyBooking(q, eventId, { booking, clientLink = null, clientNameKeep = true, eventType = null, telehealth = false, mmm = null, tolerant = false } = {}) {
  if (booking) {
    await step(tolerant, 'Booking type not stored', () => q.query(
      `UPDATE events SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('booking', $2::jsonb) WHERE id = $1`,
      [eventId, JSON.stringify(booking)]));
  }
  if (eventType) {
    await step(tolerant, 'Event type not stored', () => q.query(
      `UPDATE events SET event_type = $2, updated_at = NOW() WHERE id = $1`, [eventId, eventType]));
  }
  if (clientLink && clientLink.id != null) {
    await step(tolerant, 'Client link not stored', () => q.query(
      clientNameKeep
        ? `UPDATE events SET client_id = $2, client_name = COALESCE(client_name, $3) WHERE id = $1`
        : `UPDATE events SET client_id = $2, client_name = $3 WHERE id = $1`,
      [eventId, String(clientLink.id), clientLink.name || null]));
  }
  if (telehealth) {
    await step(tolerant, 'Online flag not stored', () => q.query(
      `UPDATE events SET is_teams_meeting = TRUE WHERE id = $1 AND COALESCE(is_teams_meeting, FALSE) = FALSE`, [eventId]));
  }
  if (mmm && mmm.zone != null) {
    await step(tolerant, 'Session MMM zone not stored', () => require('./billing/session-mmm-store').recordBookingZone(q, {
      eventId, zone: mmm.zone, address: mmm.address || '', userId: mmm.userId, explicit: mmm.explicit === true,
    }));
  }
}

module.exports = { applyBooking };
