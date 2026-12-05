'use strict';

/**
 * One address per client, everywhere (owner, 6 Dec 2026).
 *
 * Client records come from Splose (read-only here). When Splose has no address
 * for a client, the address the owner enters in the portal — on the client's
 * billing profile, e.g. from a Needs attention fix — is the client's address:
 *
 *   - overlayAddresses()  fills it into the client lists the calendar, booking
 *     sheet, travel planner and phone app read (only where Splose has none —
 *     a Splose address is never overridden);
 *   - applyToClientEvents() puts it on that client's sessions that have no
 *     location, so the calendar tiles, the day's travel and invoicing agree.
 *     Each changed event is re-priced by the calendar → invoicing trigger.
 *
 * Nothing here writes to Splose.
 */

const { pool: defaultPool } = require('./database');

function hasAddress(p) {
  return !!(p && ((p.formattedAddress && String(p.formattedAddress).trim()) || (p.addressL1 && String(p.addressL1).trim())));
}

/** The portal's address for each of these clients (billing profiles), by client id. */
async function portalAddresses(q, orgId, clientIds) {
  const ids = [...new Set((clientIds || []).map(String).filter(Boolean))];
  if (!orgId || !ids.length) return new Map();
  const { rows } = await q.query(
    `SELECT client_id, service_address FROM billing_profiles
      WHERE organisation_id = $1 AND client_id = ANY($2::text[])
        AND service_address IS NOT NULL AND btrim(service_address) <> ''`, [orgId, ids]);
  return new Map(rows.map(r => [String(r.client_id), String(r.service_address).trim()]));
}

/**
 * Patients (Splose shape) with the portal's address filled in where Splose has
 * none. Returns new objects; never throws — a failed read leaves the list as it was.
 */
async function overlayAddresses(patients, orgId, { q = defaultPool } = {}) {
  const list = Array.isArray(patients) ? patients : [];
  const missing = list.filter(p => p && p.id != null && !hasAddress(p)).map(p => String(p.id));
  if (!missing.length || !orgId) return list;
  let byId;
  try { byId = await portalAddresses(q, orgId, missing); } catch (_) { return list; }
  if (!byId.size) return list;
  return list.map(p => {
    const a = p && !hasAddress(p) ? byId.get(String(p.id)) : null;
    return a ? { ...p, formattedAddress: a, address: p.address && String(p.address).trim() ? p.address : a, addressL1: a, addressSource: 'portal' } : p;
  });
}

/**
 * Put the client's address on their in-person sessions that have none
 * (in-person client sessions only: not telehealth/online, not desk work, travel or
 * other blocks, not deleted). Returns the event ids changed.
 */
async function applyToClientEvents(q, { orgId, clientId, address }) {
  const a = String(address || '').trim();
  if (!orgId || !clientId || !a) return [];
  const { rows } = await q.query(
    `UPDATE events e SET location = $3
       FROM users u
      WHERE u.id = e.user_id AND u.organisation_id = $1 AND e.client_id = $2
        AND COALESCE(e.is_deleted, FALSE) = FALSE AND COALESCE(e.is_teams_meeting, FALSE) = FALSE
        AND e.event_type IN ('therapy', 'outlook')
        AND COALESCE(e.custom_metadata->'booking'->>'group', 'direct') = 'direct'
        AND COALESCE(e.custom_metadata->'booking'->>'kind', '') NOT LIKE 'telehealth%'
        AND COALESCE(e.custom_metadata->'travel'->>'online', 'false') <> 'true'
        AND (e.location IS NULL OR btrim(e.location) = '')
        AND (e.manual_location IS NULL OR e.manual_location::text IN ('', 'null', '""', '{}'))
    RETURNING e.id::text AS id`, [orgId, String(clientId), a.slice(0, 500)]);
  return rows.map(r => r.id);
}

module.exports = { overlayAddresses, applyToClientEvents, portalAddresses, hasAddress };
