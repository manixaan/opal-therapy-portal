'use strict';

/**
 * BILLING ISSUES — the Needs Attention queue.
 *
 * An issue is keyed by a deterministic `dedupe_key`, so re-running invoicing
 * refreshes an open issue instead of duplicating it. After each run the
 * issues in that run's scope that were NOT raised again are resolved
 * automatically — that is what "fix the record, then Reprocess" relies on.
 */

const ISSUE_TYPES = Object.freeze({
  CLIENT_MISSING_PAYER:      { severity: 'BLOCKING', label: 'Client missing payer' },
  NDIS_NUMBER_MISSING:       { severity: 'BLOCKING', label: 'NDIS number missing' },
  CLIENT_ADDRESS_MISSING:    { severity: 'BLOCKING', label: 'Client address missing' },
  MMM_UNRESOLVED:            { severity: 'BLOCKING', label: 'MMM cannot be resolved' },
  MMM_REVIEW:                { severity: 'BLOCKING', label: 'MMM needs confirmation' },
  SESSION_MMM_UNRESOLVED:    { severity: 'BLOCKING', label: 'Session MMM zone unknown' },
  SESSION_MMM_REVIEW:        { severity: 'BLOCKING', label: 'Session MMM zone needs confirmation' },
  SESSION_MMM_ASSUMED:       { severity: 'WARNING',  label: "Session billed at the client's own zone — address not in the MMM data" },
  // The work location chosen for a day is not in the MMM data: work capped at it is held (G2-1).
  WORK_LOCATION_MMM_UNKNOWN: { severity: 'BLOCKING', label: 'Work location MMM zone unknown' },
  NF2F_TIMER_RUNNING:        { severity: 'WARNING',  label: 'Non-face-to-face timer still running' },
  NF2F_UNTIMED:              { severity: 'BLOCKING', label: 'Non-face-to-face block has no time entered' },
  BLOCK_AWAITING_REVIEW:     { severity: 'WARNING',  label: 'Calendar block not checked yet' },
  CASE_NOTE_MISSING:         { severity: 'WARNING',  label: 'Session has no case noting' },
  REPORT_NOT_BILLED:         { severity: 'WARNING',  label: 'Report writing not billed anywhere' },
  TRAVEL_BLOCK_NO_CLIENT:    { severity: 'WARNING',  label: 'Travel block names no client' },
  FLIGHT_NO_TRIP:            { severity: 'WARNING',  label: 'Flight is not part of a trip' },
  EVENT_NO_CLIENT:           { severity: 'BLOCKING', label: 'Event has no client' },
  EVENT_NO_LOCATION:         { severity: 'BLOCKING', label: 'Event has no location' },
  EVENT_NO_SERVICE_TYPE:     { severity: 'BLOCKING', label: 'Event has no service type' },
  TRAVEL_MIXED_ZONE_DAY:     { severity: 'WARNING',  label: 'Travel day mixes MMM zones — review' },
  TRAVEL_SPLIT_OUTDATED:     { severity: 'BLOCKING', label: 'Adjusted travel no longer fits the day' },
  TRAVEL_MINUTES_IMPLAUSIBLE: { severity: 'BLOCKING', label: 'Calendar travel minutes far from the route' },
  // A past day whose route cannot be looked up and has no frozen travel (fix12 G2-3).
  TRAVEL_DAY_UNPRICED:       { severity: 'BLOCKING', label: 'Past day’s travel cannot be priced' },
  TRAVEL_BLOCK_NOT_INVOICED: { severity: 'WARNING',  label: 'Travel block not billed' },
  WORK_LOCATION_NOT_SET:     { severity: 'WARNING',  label: 'Day work location not set (no start/end travel leg)' },
  TRIP_COST_INCOMPLETE:      { severity: 'BLOCKING', label: 'Trip cost incomplete' },
  TRIP_ALLOCATION_CHANGED:   { severity: 'BLOCKING', label: 'Trip allocation changed after invoice finalised' },
  SOURCE_CHANGED_AFTER_FINALISE: { severity: 'BLOCKING', label: 'Source event changed after invoice finalisation' },
  // Lines the run must not change, flagged instead (1 Dec 2026)
  CALENDAR_CHANGED_SINCE_EDIT: { severity: 'WARNING',  label: 'Calendar changed since this line was edited' },
  INVOICED_LINE_DIFFERS:     { severity: 'BLOCKING', label: 'Invoiced line no longer matches the calendar' },
  // Splose as a billing source (billing/splose-billing-source.js, migration 082)
  SPLOSE_UNAVAILABLE:        { severity: 'WARNING',  label: 'Splose could not be checked' },
  SPLOSE_DOUBLE_BILLED:      { severity: 'BLOCKING', label: 'Invoiced in both Splose and Opal' },
  // A voided invoice's work not re-drafted yet (owner, 6 Dec 2026 — audit A101; billing/voided-redraft.js)
  VOIDED_WORK_NOT_REDRAFTED: { severity: 'WARNING',  label: 'Voided invoice’s work not on a draft yet' },
  // Early intervention by age (owner, 7 Dec 2026; billing/early-intervention.js): with no
  // date of birth the item code cannot be decided, so the client's drafts are held.
  CLIENT_DOB_MISSING:        { severity: 'BLOCKING', label: 'Client date of birth missing (early intervention code)' },
});

/**
 * Checks the owner retired from Needs attention (3 Dec 2026). They are no
 * longer raised; any still open from before are closed at the next run.
 */
const RETIRED_ISSUE_TYPES = Object.freeze(['CLIENT_PROFILE_MISSING', 'EARLY_INTERVENTION_CODE_PENDING', 'INVALID_DURATION', 'RATE_UNAVAILABLE', 'TRAVEL_ROUTE_FAILED', 'TRAVEL_DAY_DEFERRED', 'TRAVEL_MINUTES_NOT_FROM_CALENDAR', 'ALREADY_BILLED_CONFLICT', 'TRAVEL_NOT_RECOMPUTED', 'SPLOSE_ACTIVITY_PRACTITIONER_UNMAPPED', 'SPLOSE_ACTIVITY_ITEM_UNSUPPORTED', 'SPLOSE_ACTIVITY_DUPLICATES_NF2F',
  // Report blocks bill automatically (owner, 4 Dec 2026) — nothing left to ask.
  'REPORT_NOT_BILLED',
  // Splose unreadable is logged, not shown (owner, 4 Dec 2026) — nothing to act on.
  'SPLOSE_UNAVAILABLE',
  // A hand-edited line is held as edited (owner, 5 Dec 2026): a calendar change no longer asks about it.
  'CALENDAR_CHANGED_SINCE_EDIT']);

async function closeRetired(q, orgId) {
  await q.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(), resolution_note = 'Check retired'
      WHERE organisation_id = $1 AND status = 'OPEN' AND issue_type = ANY($2)`, [orgId, RETIRED_ISSUE_TYPES]);
}

/**
 * Collects issues during a run, then flushes them in one pass.
 */
class IssueCollector {
  constructor() { this.items = new Map(); }
  raise(type, fields) {
    const def = ISSUE_TYPES[type];
    if (!def) throw new Error(`Unknown billing issue type ${type}`);
    const key = [type, fields.clientId || '', fields.eventId || '', fields.tripId || '',
      fields.serviceDate || '', fields.extraKey || ''].join('|');
    if (!this.items.has(key)) {
      this.items.set(key, { type, severity: fields.severity || def.severity, dedupeKey: key, ...fields });
    }
    return key;
  }
  list() { return [...this.items.values()]; }
  count() { return this.items.size; }
  forClient(clientId) { return this.list().filter(i => i.clientId === clientId); }
}

// Raised again whatever a dismissal said: they hold the invoice until the client's details are in.
const ALWAYS_RAISED = Object.freeze(['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING', 'CLIENT_DOB_MISSING']);

async function upsertIssue(q, orgId, runId, it) {
  if (ALWAYS_RAISED.includes(it.type)) {
    // Raised again after a dismissal: the same row opens again — never one more
    // DISMISSED row for each dismiss-and-return cycle (fix12 G1-1).
    const { rows: [re] } = await q.query(
      `UPDATE billing_issues SET status = 'OPEN', resolved_at = NULL, resolved_by_user_id = NULL, resolution_note = NULL,
              last_seen_at = NOW(), run_id = $3::uuid, message = $4, invoice_id = COALESCE($5::uuid, invoice_id), fix_target = $6::jsonb
        WHERE id = (SELECT d.id FROM billing_issues d WHERE d.organisation_id = $1 AND d.dedupe_key = $2 AND d.status = 'DISMISSED'
                     ORDER BY d.resolved_at DESC NULLS LAST, d.created_at DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM billing_issues o WHERE o.organisation_id = $1 AND o.dedupe_key = $2 AND o.status = 'OPEN')
        RETURNING id`,
      [orgId, it.dedupeKey, runId || null, it.message, it.invoiceId || null, JSON.stringify(it.fixTarget || {})]);
    if (re) return re.id;
  }
  const { rows } = await q.query(
    // A dismissed item stays dismissed: the next run does not raise it again
    // (except a missing payer / NDIS number / date of birth, which still holds the invoice).
    `INSERT INTO billing_issues (organisation_id, run_id, issue_type, severity, calendar_event_id, client_id,
        practitioner_user_id, trip_id, invoice_id, service_date, message, fix_target, dedupe_key)
     SELECT $1::uuid, $2::uuid, $3::text, $4::text, $5::uuid, $6::text, $7::uuid, $8::uuid, $9::uuid, $10::date, $11::text, $12::jsonb, $13::text
      WHERE ($3::text IN ('CLIENT_MISSING_PAYER','NDIS_NUMBER_MISSING','CLIENT_DOB_MISSING')
         OR NOT EXISTS (SELECT 1 FROM billing_issues d WHERE d.organisation_id = $1 AND d.dedupe_key = $13 AND d.status = 'DISMISSED'))
     -- Never about work before the invoicing start date (migration 121, billing/invoicing-start.js).
       AND NOT EXISTS (SELECT 1 FROM billing_settings bs WHERE bs.organisation_id = $1::uuid
                          AND bs.invoicing_starts_from IS NOT NULL AND $10::date < bs.invoicing_starts_from)
     ON CONFLICT (organisation_id, dedupe_key) WHERE status = 'OPEN'
     DO UPDATE SET last_seen_at = NOW(), run_id = EXCLUDED.run_id, message = EXCLUDED.message,
                   invoice_id = COALESCE(EXCLUDED.invoice_id, billing_issues.invoice_id),
                   fix_target = EXCLUDED.fix_target
     RETURNING id`,
    [orgId, runId || null, it.type, it.severity, it.eventId || null, it.clientId || null,
      it.practitionerId || null, it.tripId || null, it.invoiceId || null, it.serviceDate || null,
      it.message, JSON.stringify(it.fixTarget || {}), it.dedupeKey]);
  return rows[0] ? rows[0].id : null;
}

/**
 * Resolve open issues in scope that this run did not raise again.
 * Scope: service_date within [from, to] (and practitioner when filtered), the
 * trip for a trip run, and client-level issues of the clients the run examined. SOURCE_CHANGED_AFTER_FINALISE is never auto-resolved.
 */
async function resolveStale(q, orgId, { runId, from, to, practitionerIds, tripId, raisedKeys, clientIds = [], onlyClientIds = null }) {
  const params = [orgId, raisedKeys, runId || null, clientIds];
  // Client-level issues (no service date) are in scope for the clients this run looked at.
  let scope;
  if (tripId) { params.push(tripId, from, to); scope = `(trip_id = $5 OR service_date BETWEEN $6 AND $7 OR (service_date IS NULL AND trip_id IS NULL AND client_id = ANY($4::text[])))`; }
  else { params.push(from, to); scope = `(service_date BETWEEN $5 AND $6 OR (service_date IS NULL AND trip_id IS NULL AND client_id = ANY($4::text[])))`; }
  // A run limited to some clients (quick fix, stale-draft catch-up, reprocess) can
  // only vouch for those clients' items: other clients' items stay as they are.
  let only = '';
  if (onlyClientIds && onlyClientIds.length) {
    params.push(onlyClientIds.map(String));
    only = ` AND client_id = ANY($${params.length}::text[])`;
  }
  // A run limited to some practitioners can only vouch for their items; a dated
  // item with no practitioner (e.g. an unlinked Splose practitioner) stays open.
  let prac = '';
  if (practitionerIds && practitionerIds.length) {
    params.push(practitionerIds);
    prac = ` AND (practitioner_user_id = ANY($${params.length}::uuid[]) OR (service_date IS NULL AND practitioner_user_id IS NULL))`;
  }
  const { rowCount } = await q.query(
    `UPDATE billing_issues SET status = 'RESOLVED', resolved_at = NOW(),
            resolution_note = 'Not raised again by run ' || COALESCE($3::text, '')
      WHERE organisation_id = $1 AND status = 'OPEN' AND issue_type NOT IN ('SOURCE_CHANGED_AFTER_FINALISE', 'TRIP_ALLOCATION_CHANGED', 'VOIDED_WORK_NOT_REDRAFTED')
        AND NOT (dedupe_key = ANY($2::text[])) AND ${scope}${only}${prac}`, params);
  return rowCount;
}

/**
 * The calendar event an item is about — its own event, else the one its Fix
 * points at, else (an item about a client: payer, NDIS number, address, MMM
 * zone — owner, 6 Dec 2026) the client's most recent session, so every item
 * leads to something on the calendar.
 */
const ISSUE_EVENT_JOIN = `LEFT JOIN LATERAL (
      SELECT ce.id FROM events ce JOIN users cu ON cu.id = ce.user_id
       WHERE b.calendar_event_id IS NULL AND NOT (COALESCE(b.fix_target->>'eventId', '') ~ '^[0-9a-fA-F-]{36}$')
         AND b.client_id IS NOT NULL AND ce.client_id = b.client_id AND cu.organisation_id = b.organisation_id
         AND COALESCE(ce.is_deleted, FALSE) = FALSE AND ce.event_type IN ('therapy', 'outlook')
       ORDER BY (ce.start_time <= NOW()) DESC, ce.start_time DESC LIMIT 1) ice ON TRUE
    LEFT JOIN events ie ON ie.id = COALESCE(b.calendar_event_id,
    CASE WHEN b.fix_target->>'eventId' ~ '^[0-9a-fA-F-]{36}$' THEN (b.fix_target->>'eventId')::uuid END, ice.id)`;
const ISSUE_EVENT_COLUMNS = 'ie.id::text AS event_id, ie.title AS event_title, ie.start_time AS event_start, ie.is_deleted AS event_deleted';

async function listIssues(q, orgId, { status = 'OPEN', type, clientId, limit = 500 } = {}) {
  const params = [orgId];
  const where = ['b.organisation_id = $1'];
  if (status) { params.push(status); where.push(`b.status = $${params.length}`); }
  if (type) { params.push(type); where.push(`b.issue_type = $${params.length}`); }
  if (clientId) { params.push(clientId); where.push(`b.client_id = $${params.length}`); }
  params.push(Math.min(Number(limit) || 500, 2000));
  const { rows } = await q.query(
    `SELECT b.*, i.invoice_number, t.name AS trip_name, u.name AS practitioner_name,
            bp.participant_name AS client_name, ${ISSUE_EVENT_COLUMNS}
       FROM billing_issues b ${ISSUE_EVENT_JOIN}
       LEFT JOIN invoices i ON i.id = b.invoice_id
       LEFT JOIN trips t ON t.id = b.trip_id
       LEFT JOIN users u ON u.id = b.practitioner_user_id
       LEFT JOIN billing_profiles bp ON bp.organisation_id = b.organisation_id AND bp.client_id = b.client_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE b.severity WHEN 'BLOCKING' THEN 0 ELSE 1 END, b.created_at DESC
      LIMIT $${params.length}`, params);
  return rows.map(r => ({ ...r, label: (ISSUE_TYPES[r.issue_type] || {}).label || r.issue_type }));
}

module.exports = { ISSUE_EVENT_JOIN, ISSUE_EVENT_COLUMNS, ISSUE_TYPES, RETIRED_ISSUE_TYPES, closeRetired, IssueCollector, upsertIssue, resolveStale, listIssues };
