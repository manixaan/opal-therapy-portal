'use strict';

/**
 * Has anything an invoicing run read changed since it read it?
 *
 * A run reads the calendar, client details and rates first (that can take a
 * while: Splose, maps), then saves under a lock. Saving without looking again
 * put older amounts over newer ones. So a run takes a stamp before it reads,
 * and saves only if the stamp is still the same once it holds the lock and
 * again just before it commits; it looks a last time just after, and starts
 * over if something slipped in between (invoice-generation.js runInvoicing).
 *
 * Left out of the stamp: sync bookkeeping, and what a run writes itself —
 * otherwise every run would see its own work as somebody's edit. Everything
 * else in these rows counts, so a new column is watched without being listed.
 */

// Same list as the calendar → invoicing trigger (migration 107).
const EVENT_BOOKKEEPING = ['updated_at', 'synced_at', 'last_synced_to_outlook', 'last_synced_to_splose', 'sync_status',
  'last_modified_at', 'last_modified_by', 'outlook_change_key', 'outlook_last_modified_at', 'write_error', 'last_write_attempt_at',
  'outlook_push_attempts', 'outlook_push_next_at', 'outlook_push_notified', 'sync_correlation_id', 'splose_sync_ignored_at',
  'splose_sync_ignored_by', 'outlook_id', 'outlook_ical_uid', 'teams_meeting_id', 'created_at', 'deleted_at'];
const SETTINGS_BOOKKEEPING = ['updated_at', 'updated_by_user_id', 'next_invoice_number', 'splose_invoice_number_high', 'splose_numbers_checked_at',
  'auto_drafts_last_date', 'auto_drafts_last_at', 'auto_drafts_last_period', 'auto_drafts_last_error',
  'splose_watch_last_invoice_id', 'splose_watch_last_at', 'splose_watch_last_result', 'splose_watch_seen_ids'];
const DAYS_AFTER = 8;   // case noting is looked for up to a week after a session

/** One read, so one moment. `{ part: hash }` — hashes only, never the data. */
async function stamp(q, orgId, { from, to, practitionerIds }) {
  const only = practitionerIds && practitionerIds.length ? practitionerIds : null;
  const { rows: [r] } = await q.query(
    `WITH who AS (
       SELECT u.id, u.name, u.work_location_schedule, u.default_work_location, tp.display_name, tp.splose_practitioner_id
         FROM users u LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
        WHERE u.organisation_id = $1 AND ($4::uuid[] IS NULL OR u.id = ANY($4::uuid[]))),
     ev AS (
       SELECT e.* FROM events e
        WHERE e.user_id IN (SELECT id FROM who)
          AND e.start_time >= $2::date - 1 AND e.start_time < $3::date + $5::int)
     SELECT
       (SELECT md5(string_agg((to_jsonb(e) - $6::text[])::text, '|' ORDER BY e.id)) FROM ev e) AS calendar,
       (SELECT md5(string_agg((to_jsonb(t) - 'updated_at')::text, '|' ORDER BY t.event_id)) FROM event_billing_timers t WHERE t.event_id IN (SELECT id FROM ev)) AS timers,
       (SELECT md5(string_agg((to_jsonb(b) - 'set_at')::text, '|' ORDER BY b.event_id)) FROM calendar_event_billing b WHERE b.event_id IN (SELECT id FROM ev)) AS attendance,
       (SELECT md5(string_agg((to_jsonb(m) - 'set_at')::text, '|' ORDER BY m.event_id)) FROM calendar_event_mmm m WHERE m.event_id IN (SELECT id FROM ev)) AS session_zones,
       (SELECT md5(string_agg((to_jsonb(v) - ARRAY['updated_at', 'classified_at'])::text, '|' ORDER BY v.event_id)) FROM event_block_reviews v WHERE v.event_id IN (SELECT id FROM ev)) AS block_reviews,
       (SELECT md5(string_agg((to_jsonb(d) - 'set_at')::text, '|' ORDER BY d.event_id)) FROM billing_event_decisions d WHERE d.event_id IN (SELECT id FROM ev)) AS decisions,
       (SELECT md5(string_agg(to_jsonb(w)::text, '|' ORDER BY w.id)) FROM who w) AS practitioners,
       (SELECT md5((to_jsonb(s) - $7::text[])::text) FROM billing_settings s WHERE s.organisation_id = $1) AS settings,
       (SELECT md5(string_agg((to_jsonb(c) - 'updated_at')::text || to_jsonb(rr)::text, '|' ORDER BY c.id, rr.id))
          FROM billing_rate_cards c LEFT JOIN billing_rate_rules rr ON rr.rate_card_id = c.id WHERE c.organisation_id = $1) AS rates,
       (SELECT md5(string_agg((to_jsonb(z) - 'set_at')::text, '|' ORDER BY z.address_key)) FROM billing_address_zones z WHERE z.organisation_id = $1) AS address_zones,
       (SELECT md5(string_agg((to_jsonb(a) - 'updated_at')::text, '|' ORDER BY a.practitioner_user_id, a.service_date))
          FROM travel_day_adjustments a WHERE a.organisation_id = $1 AND a.service_date BETWEEN $2::date AND $3::date) AS travel_splits,
       (SELECT md5(string_agg((to_jsonb(t) - ARRAY['updated_at', 'status'])::text || COALESCE(p.user_id::text, ''), '|' ORDER BY t.id, p.user_id))
          FROM trips t LEFT JOIN trip_practitioners p ON p.trip_id = t.id
         WHERE t.organisation_id = $1 AND t.end_date >= $2::date AND t.start_date <= $3::date) AS trips,
       (SELECT md5(string_agg((to_jsonb(c) - ARRAY['updated_at', 'receipt_file_data', 'receipt_storage_key', 'receipt_storage_backend', 'receipt_file_name', 'receipt_mime'])::text, '|' ORDER BY c.id))
          FROM trip_costs c JOIN trips t ON t.id = c.trip_id
         WHERE t.organisation_id = $1 AND t.end_date >= $2::date AND t.start_date <= $3::date) AS trip_costs,
       -- A run adds the clients it finds, as included at the usual weight; only a person's choice counts.
       (SELECT md5(string_agg(concat_ws(' ', c.trip_id, c.client_id, c.included, c.weight), '|' ORDER BY c.trip_id, c.client_id))
          FROM trip_clients c JOIN trips t ON t.id = c.trip_id
         WHERE t.organisation_id = $1 AND t.end_date >= $2::date AND t.start_date <= $3::date AND (c.included IS NOT TRUE OR c.weight <> 1)) AS trip_clients,
       -- (Generating a trip's invoices marks it INVOICED itself; no status changes what is billed.)
       -- The calendar's own minutes; a leg a run froze itself ('invoicing') and the km it fills in are its own work.
       (SELECT md5(string_agg(concat_ws(' ', l.user_id, l.local_date, l.origin_canon, l.destination_canon, l.minutes), '|'
                              ORDER BY l.user_id, l.local_date, l.origin_canon, l.destination_canon))
          FROM calendar_travel_legs l WHERE l.user_id IN (SELECT id FROM who) AND l.local_date BETWEEN $2::date AND $3::date
           AND l.source IS DISTINCT FROM 'invoicing') AS calendar_travel,
       (SELECT md5(string_agg(concat_ws(' ', f.route_key, f.minutes, f.km), '|' ORDER BY f.route_key))
          FROM travel_route_facts f WHERE f.organisation_id = $1 AND f.provider = 'manual') AS typed_routes`,
    [orgId, from, to, only, DAYS_AFTER, EVENT_BOOKKEEPING, SETTINGS_BOOKKEEPING]);
  return r;
}

/**
 * Client details are compared with what the run ended up using, not with a
 * stamp: a run fills in blanks (Splose, the map) in them itself.
 */
async function changedClients(q, orgId, profiles) {
  const ids = [...profiles.keys()];
  if (!ids.length) return false;
  const BP = require('./billing-profiles');
  const now = await BP.getProfilesByClient(q, orgId, ids);
  const text = v => JSON.stringify(v == null ? null : v);
  return ids.some(id => {
    const used = BP.normaliseProfile(profiles.get(id)), is = now.get(id);
    if (!used || !is) return !!used !== !!is;
    return Object.keys(is).some(k => k !== 'updated_at' && k in used && text(used[k]) !== text(is[k]));
  });
}

/** The parts that differ, by name ([] = nothing changed). */
async function changedSinceRead(q, orgId, scope, before, profiles) {
  const now = await stamp(q, orgId, scope);
  const parts = Object.keys(now).filter(k => now[k] !== before[k]);
  if (await changedClients(q, orgId, profiles)) parts.push('client_details');
  return parts;
}

module.exports = { stamp, changedSinceRead };
