'use strict';

/**
 * INVOICE GENERATION — "Complete invoicing" and "Generate Trip Invoices".
 *
 *   calendar events → eligibility → billing profile (payer, NDIS no., MMM)
 *   → rate card on the service date → session lines
 *   → practitioner-day route (day-route) + persisted route facts
 *   → travel allocation (travel-billing) → travel lines
 *   + Splose support activities (report writing…) → activity lines
 *   → group by client + payer → draft invoices
 *
 * Splose (billing/splose-billing-source.js) is read in phase A: it fills
 * blank payers from the client's latest Splose invoice, supplies support
 * activities, and says what Splose has already invoiced, which Opal skips.
 *
 * Two phases:
 *   A. PREPARE (pool, no transaction): read events, create stub profiles,
 *      classify MMM (may geocode), resolve route facts (may call Google once
 *      per new route). All network work happens here.
 *   B. COMMIT (one transaction + per-organisation advisory lock): claims,
 *      lines, invoices, allocations, issues, audit. Two concurrent runs
 *      serialise on the lock, and the partial unique index on
 *      invoice_lines(calendar_event_id, component) makes a duplicate claim
 *      impossible even if the lock were bypassed.
 *
 * Idempotency: a component already claimed on a finalised invoice is skipped
 * and counted; one claimed on a draft is recalculated in place (unless the
 * owner overrode it or removed it); nothing is ever claimed twice.
 */

const { pool: defaultPool } = require('../database');
const M = require('./money');
const S = require('./session-billing');
const NIC = require('./ndis-item-codes');
const EI = require('./early-intervention');
const RC = require('./rate-cards');
const BP = require('./billing-profiles');
const MMM = require('./mmm-classification');
const Loc = require('./mmm-locality');
const NF = require('./nf2f-timer');
const CTM = require('./calendar-travel-minutes');
const T = require('./travel-billing');
const DR = require('./day-route');
const RF = require('./route-facts');
const Settings = require('./billing-settings');
const RunInputs = require('./run-inputs');
const Issues = require('./billing-issues');
const SB = require('./splose-billing-source');
const SO = require('./splose-origin-work');
const PD = require('./payer-directory');
const XP = require('./xero-invoice-push');
const { recordAudit } = require('./billing-audit');

const OPEN_STATUSES = ['DRAFT', 'NEEDS_ATTENTION'];
const RECIPIENT_ISSUES = new Set(['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING']);
const FINAL_STATUSES = ['READY', 'SENT', 'PART_PAID', 'PAID'];
const COMPONENT_WORDS = { SESSION: 'session', NF2F: 'non-face-to-face', TRAVEL_LABOUR: 'travel time', TRAVEL_KM: 'travel km' };

/*
 * The calendar is the truth (owner, 5 Dec 2026): an invoice follows every
 * calendar change by itself until it has gone out — a draft, or a finalised
 * (Ready) invoice not yet emailed / SMSed / copied to Xero / paid. Only a sent
 * invoice is held, and only then does a change raise "no longer matches".
 * The test mirrors invoice-delivery.js revert(): what can be reverted can be updated.
 */
const UPDATABLE_SQL = a => `(${a}.status IN ('DRAFT','NEEDS_ATTENTION') OR (${a}.status = 'READY'
  AND (${a}.sent_status = 'NOT_SENT' OR (${a}.sent_status = 'FAILED' AND COALESCE(${a}.email_send_count, 0) = 0))
  AND COALESCE(${a}.sms_status, 'NOT_SENT') NOT IN ('SENT','SENDING')
  AND COALESCE(${a}.amount_paid, 0) = 0
  AND NOT EXISTS (SELECT 1 FROM xero_invoice_links xl WHERE xl.invoice_id = ${a}.id AND ${XP.HELD_LINK('xl')})))`;
/** A claim's invoice still follows the calendar (loadClaims sets invoice_updatable). */
function isUpdatable(claim) {
  return !!claim && (claim.invoice_updatable === true || (claim.invoice_updatable == null && OPEN_STATUSES.includes(claim.invoice_status)));
}
/** A finalised-but-unsent invoice's line: only a real change is written (no PDF churn). */
function lineChanged(claim, line) {
  return String(claim.item_code || '') !== String(line.itemCode || '')
    || String(claim.description || '') !== String(line.description || '').slice(0, 500)
    || M.toQtyE4(claim.quantity) !== line.quantityE4
    || M.toCents(claim.unit_price) !== line.unitCents
    || M.toCents(claim.amount) !== line.amountCents
    || Number(claim.duration_minutes ?? -1) !== Number(line.durationMinutes ?? -1);
}

/**
 * What an existing line was last computed as: for an owner-edited line, the
 * values the first edit replaced (calculation.overrides[0].from); otherwise
 * the line itself. Null when an edited line has no record of that.
 */
function computedBaseline(claim) {
  if (!claim.is_overridden) return { quantity: claim.quantity, amount: claim.amount };
  const o = claim.calculation && Array.isArray(claim.calculation.overrides) ? claim.calculation.overrides[0] : null;
  return o && o.from && o.from.quantity != null && o.from.amount != null ? { quantity: o.from.quantity, amount: o.from.amount } : null;
}

/** "quantity 0.4000 → 0.5000, amount $77.60 → $97.00", or null when they match. */
function describeDifference(base, line) {
  const bits = [];
  const q0 = M.toQtyE4(base.quantity), a0 = M.toCents(base.amount);
  // Lines made under an earlier rounding rule (2 dp hours, 2–3 Dec 2026) hold
  // a quantity within half a hundredth of an hour of the exact one. Same time,
  // only the rule changed — not the calendar — so nothing to raise. A real
  // change is a minute or more (0.0167 h).
  if (Math.abs(q0 - line.quantityE4) <= 50) return null;
  if (q0 !== line.quantityE4) bits.push(`quantity ${M.qtyToString(q0)} → ${M.qtyToString(line.quantityE4)}`);
  if (a0 !== line.amountCents) bits.push(`amount $${M.fromCents(a0)} → $${M.fromCents(line.amountCents)}`);
  return bits.length ? bits.join(', ') : null;
}

/**
 * A line the run must not change — a line on an invoice that has gone out
 * (sent, in Xero, paid) — whose source the calendar now prices differently
 * (line) or no longer bills (line = null). Raises an issue; never edits the line.
 */
function flagLockedLine(issues, claim, line, who) {
  if (!claim || claim.line_status !== 'ACTIVE') return;
  // An invoice that still follows the calendar was updated instead; a hand-edited
  // line on it is held as edited (owner, 5 Dec 2026) — neither raises anything.
  if (isUpdatable(claim)) return;
  if (!FINAL_STATUSES.includes(claim.invoice_status)) return;
  let diff;
  if (line) {
    const base = computedBaseline(claim);
    if (!base) return;
    diff = describeDifference(base, line);
    // The claim itself changed (e.g. an MDT billed as telehealth, _TH → direct —
    // owner, 6 Dec 2026): raised too. Wording alone is not a billing difference.
    if (!claim.is_overridden && claim.item_code && line.itemCode && String(claim.item_code) !== String(line.itemCode)) {
      diff = [`item code ${claim.item_code} → ${line.itemCode}`, diff].filter(Boolean).join(', ');
    }
    if (!diff) return;
  } else {
    diff = 'the calendar no longer bills it (cancelled, deleted or marked not billable)';
  }
  const what = `${COMPONENT_WORDS[claim.component] || 'line'} line for ${who.clientName || 'the client'} on ${S.displayDate(who.serviceDate)}`;
  const type = 'INVOICED_LINE_DIFFERS';
  const message = `Invoice ${claim.invoice_number || ''} (${String(claim.invoice_status).toLowerCase().replace('_', ' ')}) has a ${what} that no longer matches the calendar: ${diff}. The invoice was not changed; credit or re-bill it if needed.`;
  issues.raise(type, { eventId: who.eventId, clientId: who.clientId, practitionerId: who.practitionerId, serviceDate: who.serviceDate,
    invoiceId: claim.invoice_id, extraKey: claim.id, message,
    fixTarget: { kind: 'invoice', invoiceId: claim.invoice_id, eventId: who.eventId, date: who.serviceDate } });
}

/**
 * Early Intervention (owner, 7 Dec 2026 — supersedes the booking switch):
 * decided per client by age on the session date, or by the event's per-client
 * override (billing/early-intervention.js). EI work bills the same rates under
 * the Early Childhood codes (registration group 0118 in place of 0128, same
 * claim suffix) — see ndis-item-codes.js.
 *
 * isEarlyIntervention(ev) is only what the event was BOOKED as (the retired
 * switch, a `-ei` kind, or a Splose/Outlook title): it decides nothing now. A
 * client with no date of birth is drafted at that code, provisionally, while
 * CLIENT_DOB_MISSING holds the draft.
 */
const EI_TITLE = /early\s*intervention|under\s*9\b/i;
function isEarlyIntervention(ev) {
  const bk = (ev && ev.custom_metadata && ev.custom_metadata.booking) || {};
  return bk.earlyIntervention === true || /-ei$/.test(String(bk.kind || '')) || EI_TITLE.test(String((ev && ev.title) || ''));
}
/** A planned line's EI version: same quantity and price, Early Childhood item code. */
function asEarlyIntervention(line, basis = null) {
  return { ...line, itemCode: NIC.earlyInterventionCode(line.itemCode),
    calculation: { ...(line.calculation || {}), earlyIntervention: true, ...(basis ? { earlyInterventionBasis: basis } : {}) } };
}
/** One client's EI decision on one event (override, else age on the session date, else unknown). */
function eiDecision(ev, clientId, profile, serviceDate) {
  return EI.decide({ dob: profile && profile.date_of_birth, serviceDate, override: EI.overrideFor(ev, clientId) });
}
/** The planned lines under the decided code; an undecided client keeps the booked code, marked provisional. */
function withEi(lines, decision, booked) {
  const ei = decision.ei === null ? !!booked : decision.ei;
  const basis = EI.basisFor(decision, { booked });
  return lines.map(l => (ei ? asEarlyIntervention(l, basis)
    : { ...l, calculation: { ...(l.calculation || {}), earlyIntervention: false, earlyInterventionBasis: basis } }));
}
/** CLIENT_DOB_MISSING: one item per client; it holds the client's open drafts until a date of birth is entered. */
function raiseDobMissing(issues, clientId, name) {
  issues.raise('CLIENT_DOB_MISSING', { clientId,
    message: `${name || 'This client'}'s date of birth is not recorded, so whether their work bills under the early intervention (aged 9 or under) codes cannot be decided. Enter their date of birth.`,
    fixTarget: { kind: 'client', clientId } });
}

function ymd(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  return new Date(v).toISOString().slice(0, 10);
}

/**
 * Can this session location be placed on a map? A WA suburb or postcode in it
 * (the MMM dataset), or the maps provider finds it. The quick fix and the run
 * use the same test, so text typed on the calendar that names no place is
 * treated like no location (audit B6 / B101). Answers are remembered for a
 * while in this process so a run does not ask the geocoder again and again.
 */
const PLACE_CACHE = new Map();   // address key → { ok, at }
const PLACE_OK_MS = 24 * 3600000, PLACE_NO_MS = 10 * 60000;
async function addressIsPlaceable(address) {
  const text = String(address || '').trim();
  if (!text) return false;
  const loc = Loc.lookupAddress(text);
  if (loc && loc.matchedBy && loc.reason !== 'unknown_postcode') return true;
  const key = text.toLowerCase();
  const hit = PLACE_CACHE.get(key);
  if (hit && Date.now() - hit.at < (hit.ok ? PLACE_OK_MS : PLACE_NO_MS)) return hit.ok;
  let ok;
  try { ok = !!(await require('./maps-adapter').getMapsProvider().geocode(text)); }
  catch (_) { ok = false; }   // the provider's own failure: not placed, so asked about — never billed on a guess
  if (PLACE_CACHE.size > 5000) PLACE_CACHE.clear();
  PLACE_CACHE.set(key, { ok, at: Date.now() });
  return ok;
}

function validRange(from, to) {
  return S.isYmd(from) && S.isYmd(to) && from <= to;
}

// ── Phase A ────────────────────────────────────────────────────────────────

// A block booked outside the portal whose booking the portal only guessed
// (block-review.js, migration 086) is not invoiced until a person confirms it.
// A block made outside the portal bills only once a person has reviewed it
// (19 Nov 2026: needs_input is held too — it may carry a Splose client).
//
// Intake (1 Dec 2026), precisely: an event is held when
//   • it has an open review (guessed, needs_input, or client_pending — a
//     client not yet on the caseload), or
//   • it was made in Outlook (created_by_source/source 'outlook' and an
//     outlook_id — a row with no Outlook id never came from Outlook), is not a
//     Splose appointment (no splose_id), and has no CONFIRMED review — so an
//     Outlook "Client Appointment" bills only after a person confirms it, even
//     before the sweep has reached it. Dismissed counts as not confirmed.
// Portal-made events (source 'app') and Splose-linked events are unaffected
// by the second rule.
const HELD_FOR_REVIEW =
  `NOT EXISTS (SELECT 1 FROM event_block_reviews br WHERE br.event_id = e.id AND br.status IN ('guessed', 'needs_input', 'client_pending'))
   AND NOT (COALESCE(e.created_by_source, e.source) = 'outlook' AND e.outlook_id IS NOT NULL AND e.splose_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM event_block_reviews brc WHERE brc.event_id = e.id AND brc.status = 'confirmed'))`;

async function loadCandidateEvents(q, orgId, { from, to, practitionerIds, clientIds, eventIds, tz }) {
  const params = [orgId, from, to, tz];
  const where = [
    'u.organisation_id = $1',
    `((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,
    'COALESCE(e.is_deleted, FALSE) = FALSE',
    `(e.event_type = 'therapy' OR (e.event_type = 'outlook' AND e.client_id IS NOT NULL))`,
    HELD_FOR_REVIEW,
  ];
  if (practitionerIds && practitionerIds.length) { params.push(practitionerIds); where.push(`e.user_id = ANY($${params.length}::uuid[])`); }
  if (clientIds && clientIds.length) { params.push(clientIds); where.push(`e.client_id = ANY($${params.length}::text[])`); }
  if (eventIds && eventIds.length) { params.push(eventIds); where.push(`e.id = ANY($${params.length}::uuid[])`); }
  const { rows } = await q.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.location, e.manual_location, e.event_type,
            e.status, e.splose_id, e.client_id, e.client_name, e.is_teams_meeting, e.is_deleted, e.custom_metadata,
            to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date,
            COALESCE(tp.display_name, u.name) AS practitioner_name,
            u.work_location_schedule, u.default_work_location,
            ceb.attendance, cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source,
            COALESCE(e.created_by_source, e.source) AS origin,
            (SELECT br.status FROM event_block_reviews br WHERE br.event_id = e.id) AS review_status
       FROM events e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id
      WHERE ${where.join(' AND ')}
      ORDER BY e.user_id, e.start_time`, params);
  return rows;
}

/**
 * Non-face-to-face blocks in the period that name clients (migration 076).
 * Their timed work is billed per client as NF2F lines. A block with no timer
 * row is still loaded: if it ended with no time entered and was never
 * resolved (migration 089) its clients are held, never silently billed $0.
 */
async function loadNf2fBlocks(q, orgId, { from, to, practitionerIds, eventIds, tz }) {
  const params = [orgId, from, to, tz];
  const where = [
    'u.organisation_id = $1',
    `((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,
    'COALESCE(e.is_deleted, FALSE) = FALSE',
    `e.custom_metadata->'booking'->>'group' = 'nf2f'`,
    HELD_FOR_REVIEW,
  ];
  if (practitionerIds && practitionerIds.length) { params.push(practitionerIds); where.push(`e.user_id = ANY($${params.length}::uuid[])`); }
  if (eventIds && eventIds.length) { params.push(eventIds); where.push(`e.id = ANY($${params.length}::uuid[])`); }
  const { rows } = await q.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.status, e.custom_metadata,
            to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date,
            COALESCE(tp.display_name, u.name) AS practitioner_name, ceb.attendance,
            t.event_id AS t_event_id, t.status AS t_status, t.run_started_at, t.accumulated_seconds, t.limit_seconds,
            t.auto_stopped, t.stopped_at, t.non_billable_percent, t.allocation, t.resolution, t.client_seconds, d.decision,
            cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source
       FROM events e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id
       LEFT JOIN event_billing_timers t ON t.event_id = e.id
       LEFT JOIN billing_event_decisions d ON d.event_id = e.id
       LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
      WHERE ${where.join(' AND ')}
      ORDER BY e.user_id, e.start_time`, params);
  return rows;
}

/**
 * For a run limited to some clients: the other sessions on each practitioner-day
 * those clients were seen, so the day's route and travel split are the whole
 * day's (see prepare). None for an unscoped or event-scoped run.
 */
async function loadDayContext(q, orgId, opts, events, tz) {
  if (!(opts.clientIds && opts.clientIds.length) || (opts.eventIds && opts.eventIds.length) || !events.length) return [];
  const dayKeys = new Set(events.map(e => `${e.user_id}|${e.local_date}`));
  const own = new Set(events.map(e => e.id));
  const all = await loadCandidateEvents(q, orgId, { from: opts.from, to: opts.to, tz,
    practitionerIds: [...new Set(events.map(e => String(e.user_id)))] });
  return all.filter(e => !own.has(e.id) && dayKeys.has(`${e.user_id}|${e.local_date}`));
}

/**
 * Splose support-activity ids that are Opal's own copies of its reports and
 * non-face-to-face blocks (splose-activity-sync.js — records only). Opal bills
 * that work itself, so a copy is never a second line or a warning.
 */
async function opalActivityIds(q, orgId) {
  const { rows } = await q.query(
    `SELECT a.value->>'id' AS id
       FROM events e
       JOIN users u ON u.id = e.user_id
       CROSS JOIN LATERAL jsonb_each(COALESCE(e.custom_metadata->'sploseActivities', '{}'::jsonb)) a
      WHERE u.organisation_id = $1`, [orgId]);
  return new Set(rows.filter(r => r.id).map(r => String(r.id)));
}

const NF2F_ACTIVITY = { 'case-noting': 'Case noting and documentation', 'case-management': 'Case management', 'resource-prep': 'Resource Preparation',
  emails: 'Emails', 'phone-calls': 'Phone calls' };

/**
 * Evaluate everything that needs no transaction. Returns a plan the commit
 * phase applies. Exposed for tests and for a future "preview" endpoint.
 */
const PAYER_SYNC_EVERY_MS = 10 * 60 * 1000;
const payerSyncedAt = new Map();   // orgId → ms of the last payer-directory sync
function payerSyncDue(orgId, opts) {
  const scoped = !!((opts.practitionerIds && opts.practitionerIds.length) || (opts.clientIds && opts.clientIds.length) || (opts.eventIds && opts.eventIds.length));
  if (!scoped) return true;
  const at = payerSyncedAt.get(String(orgId));
  return !at || Date.now() - at >= PAYER_SYNC_EVERY_MS;
}

/*
 * One saving phase at a time per organisation, in this process. The database
 * advisory lock below still serialises across instances, but a run waiting
 * here holds no pooled connection — before, every queued re-price parked a
 * connection on the lock and a burst ran the pool dry (4 Dec 2026).
 */
const orgTurns = new Map();   // orgId → tail promise
async function inOrgTurn(orgId, fn) {
  const key = String(orgId);
  const prev = orgTurns.get(key) || Promise.resolve();
  let release;
  const mine = new Promise(r => { release = r; });
  const tail = prev.then(() => mine);
  orgTurns.set(key, tail);
  await prev;
  try { return await fn(); }
  finally {
    release();
    if (orgTurns.get(key) === tail) orgTurns.delete(key);
  }
}

async function prepare(q, orgId, opts) {
  const now = opts.now || new Date();
  // dryRun (the snapshot's preview): no Splose, no maps provider calls (cached
  // routes only, no geocoding). The caller runs it inside a transaction it
  // rolls back (previewPlan), so the stub/settle/fill writes below never persist.
  const dry = !!opts.dryRun;
  const settings = await Settings.ensureSettings(q, orgId);
  await RC.ensureDefaultRateCard(q, orgId);
  const tz = settings.timezone || 'Australia/Perth';
  if (opts.progress) opts.progress('Reading the calendar');
  const events = await loadCandidateEvents(q, orgId, { ...opts, tz });
  // A run limited to some clients (Update from calendar, void & reissue, the
  // stale-draft pass) still prices each day's travel from the practitioner's
  // WHOLE day — every client seen that day — exactly as a whole-practice run
  // does. Before (6 Dec 2026 audit A1/C2) the day route saw only that client,
  // so its travel was re-split as if it were the only client of the day and
  // the next full run undid it. The other clients' sessions are context only:
  // they shape the day's route and split, but raise nothing and write nothing.
  const contextEvents = await loadDayContext(q, orgId, opts, events, tz);
  const issues = new Issues.IssueCollector();
  const summary = {
    eventsExamined: events.length, skipped: {}, sessionsIncluded: 0, nf2fIncluded: 0, travelAllocations: 0,
    alreadyInvoiced: 0, excludedByOwner: 0, invoicesCreated: 0, invoicesUpdated: 0,
    itemsNeedAttention: 0, linesAdded: 0, linesUpdated: 0, totalCents: 0,
    sploseActivitiesIncluded: 0, invoicedInSplose: 0, splose: null,
  };
  const skip = reason => { summary.skipped[reason] = (summary.skipped[reason] || 0) + 1; };
  // Blocks from Outlook / Splose that the calendar's block review still has as a
  // guess are held from invoicing — say so, never drop them silently.
  if (!(opts.eventIds && opts.eventIds.length)) {
    const hp = [orgId, opts.from, opts.to, tz];
    let hw = '';
    if (opts.practitionerIds && opts.practitionerIds.length) { hp.push(opts.practitionerIds); hw += ` AND e.user_id = ANY($${hp.length}::uuid[])`; }
    if (opts.clientIds && opts.clientIds.length) { hp.push(opts.clientIds); hw += ` AND e.client_id = ANY($${hp.length}::text[])`; }
    const { rows: held } = await q.query(
      `SELECT e.id, e.user_id, e.title, e.client_id,
              to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date
         FROM events e JOIN users u ON u.id = e.user_id
         JOIN event_block_reviews br ON br.event_id = e.id AND br.status IN ('guessed', 'needs_input')
        WHERE u.organisation_id = $1 AND COALESCE(e.is_deleted, FALSE) = FALSE AND e.end_time <= NOW()
          AND LOWER(COALESCE(e.status, '')) <> 'cancelled'
          AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date` + hw, hp);
    for (const h of held) {
      issues.raise('BLOCK_AWAITING_REVIEW', { eventId: h.id, clientId: h.client_id || null, practitionerId: h.user_id, serviceDate: h.local_date,
        message: `"${h.title || 'Calendar block'}" on ${S.displayDate(h.local_date)} came from Outlook or Splose and has not been checked in the calendar's block review, so it is not billed yet.`,
        fixTarget: { kind: 'block_review', eventId: h.id, date: h.local_date } });
    }
  }

  // 0. Splose: read once. Anything Splose must judge is held back when it cannot be read.
  if (opts.progress) opts.progress('Checking Splose for what is already invoiced');
  // Billing settings → "Check Splose invoicing" off (the migration to the portal is
  // complete): Splose's invoicing is never read — no skips, numbers or double-billing checks.
  const splose = dry ? { status: 'NOT_READ' } : settings.sploseInvoiceCheck === false ? { status: 'OFF' }
    : await SB.loadForRun({ from: opts.from, to: opts.to });
  summary.splose = splose.status;
  const sploseHeld = splose.status !== 'OK';
  const eventScoped = !!(opts.eventIds && opts.eventIds.length);
  if (splose.status === 'OK') {
    await SB.recordSploseHigh(q, orgId, SB.highestNumber([...splose.invoiceNumbers], settings.invoicePrefix));
    // Keep the payer directory current with every Splose invoice (idempotent).
    // A scoped re-price (one practitioner's week after a calendar change) reuses
    // a sync from the last 10 minutes: it upserts every Splose invoice ever
    // issued, and doing that on every calendar change loaded production (4 Dec 2026).
    if (splose.contactsComplete !== false && payerSyncDue(orgId, opts)) {
      summary.payerDirectory = await PD.syncFromSplose(q, orgId, { invoices: splose.invoices, contacts: splose.contactList }, opts.userId || null);
      payerSyncedAt.set(String(orgId), Date.now());
    }
  }
  // Splose unreadable is not a Needs attention item any more (owner, 4 Dec 2026):
  // there is nothing to do about it — sessions are drafted anyway, and anything
  // Splose also invoiced is flagged (SPLOSE_DOUBLE_BILLED) once it can be read.
  // The reason is in the server log (splose-billing-source.js) and the run summary.
  if (splose.status === 'UNAVAILABLE' && !eventScoped) summary.sploseReason = splose.reason || 'error';
  if (splose.partial && splose.partial.length) summary.splosePartial = splose.partial;
  const sploseInvoicedEventIds = [];
  const sploseInvoicedActivityIds = [];

  // 1b. Non-face-to-face blocks: each client's share of the timed work.
  const nf2fParts = [];
  const notYet = [];          // client blocks (nf2f / report) not over yet — booked, not billable
  const skippedBlocks = [];   // client blocks cancelled / not billable / did not happen
  for (const b of await loadNf2fBlocks(q, orgId, { ...opts, tz })) {
    const clients = NF.blockClients(b);
    if (!clients.length) continue;                                   // no clients = not billable
    if (String(b.status || '').toLowerCase() === 'cancelled' || ['CANCELLED', 'NOT_BILLABLE', 'DID_NOT_ATTEND'].includes(b.attendance)) { skippedBlocks.push({ block: b, group: 'nf2f', reason: 'cancelled' }); continue; }
    if (b.decision === 'NOT_BILLABLE') { skip('not_billable'); skippedBlocks.push({ block: b, group: 'nf2f', reason: 'not_billable' }); continue; }   // answered in Needs attention
    if (new Date(b.end_time) > now) { notYet.push({ block: b, group: 'nf2f' }); continue; }   // not over yet
    summary.eventsExamined++;
    const timer = b.t_event_id ? await NF.settleRow(q, { event_id: b.t_event_id, status: b.t_status, run_started_at: b.run_started_at,
      accumulated_seconds: b.accumulated_seconds, limit_seconds: b.limit_seconds, auto_stopped: b.auto_stopped,
      stopped_at: b.stopped_at, non_billable_percent: b.non_billable_percent, allocation: b.allocation,
      resolution: b.resolution, client_seconds: b.client_seconds }, now) : null;
    if (timer && timer.resolution === 'DID_NOT_HAPPEN') { skip('nf2f_did_not_happen'); skippedBlocks.push({ block: b, group: 'nf2f', reason: 'did_not_happen' }); continue; }
    const blockSecs = NF.blockSeconds(b);
    if (NF.needsResolution(timer, clients, b.end_time, now, blockSecs)) {
      // No time entered: hold each client's draft until the clinician says how to bill it.
      for (const c of clients) {
        if (opts.clientIds && opts.clientIds.length && !opts.clientIds.includes(c.clientId)) continue;
        issues.raise('NF2F_UNTIMED', { eventId: b.id, clientId: c.clientId, practitionerId: b.user_id, serviceDate: b.local_date,
          message: timer && timer.resolution === 'PER_CLIENT'
            ? `"${b.title || 'Non-face-to-face'}" on ${S.displayDate(b.local_date)} changed (clients or length) after each client's minutes were entered. Enter them again.`
            : `"${b.title || 'Non-face-to-face'}" on ${S.displayDate(b.local_date)} ended with no time entered. ${b.practitioner_name || 'The clinician'} must claim the block, enter each client's minutes, or mark it as not done.`,
          fixTarget: { kind: 'nf2f', eventId: b.id, date: b.local_date } });
      }
      continue;
    }
    if (timer && timer.status === 'RUNNING') {
      issues.raise('NF2F_TIMER_RUNNING', { eventId: b.id, practitionerId: b.user_id, serviceDate: b.local_date,
        message: `"${b.title || 'Non-face-to-face'}" on ${S.displayDate(b.local_date)} still has its timer running. Stop it to bill the time.`,
        fixTarget: { kind: 'event', eventId: b.id, date: b.local_date } });
      continue;
    }
    // Never more than the block as it is now (a resized block, a FULL_BLOCK answer).
    const timed = timer && (timer.resolution === 'FULL_BLOCK' || NF.allocatedUntimed(timer)) ? blockSecs : Math.min(Number(timer && timer.accumulated_seconds) || 0, blockSecs);
    if (timed <= 0) continue;
    const alloc = NF.allocationFor(timer, clients);
    for (const part of NF.clientParts(timer, clients, timed, blockSecs)) {
      if (part.seconds <= 0) continue;
      if (opts.clientIds && opts.clientIds.length && !opts.clientIds.includes(part.clientId)) continue;
      nf2fParts.push({ ev: { ...b, client_id: part.clientId, client_name: part.clientName }, block: b, part, timed, alloc,
        clientsOnBlock: clients.length, activity: NF2F_ACTIVITY[(b.custom_metadata.booking || {}).kind] || null });
    }
  }

  // 1. Event-level eligibility
  const evalOne = ev => S.evaluateEvent(ev, { now, completionRule: settings.completionRule, hasLocation: !!DR.eventAddress(ev) });
  const evaluated = events.map(ev => ({ ev, res: evalOne(ev) }))
    .concat(contextEvents.map(ev => ({ ev, res: evalOne(ev), context: true })));
  // 1a. Interim (owner, 4 Dec 2026; Billing settings → "Skip work Splose has
  //     already invoiced"): a session Splose has issued an invoice for is
  //     Splose's; Opal skips it, and a draft line for it leaves the draft.
  //     Matched by its Splose appointment when it has one, else by client and
  //     day. Unknown (Splose unreadable) → drafted, with a warning.
  const sploseCheck = settings.sploseInvoiceCheck !== false;
  const sploseWork = sploseCheck && splose.status === 'OK' ? SB.invoicedWork(splose, { tz }) : null;
  const sploseMatches = [];   // { eventId, clientId|null, number } — lines voided off open drafts
  for (const item of evaluated) {
    const { ev, res } = item;
    if (!sploseCheck || res.state === 'SKIP' || !ev.client_id) continue;
    // Splose unreadable: the portal still drafts the session (it is the invoicer);
    // a double claim with an old Splose invoice is flagged once Splose is readable.
    if (sploseHeld) continue;
    const pt = ev.splose_id ? splose.apptPatients.get(`${ev.splose_id}|${ev.client_id}`) : null;
    const number = ev.splose_id
      ? sploseWork.byAppointment.get(`${ev.splose_id}|${ev.client_id}`) || (pt && pt.invoiceId ? `Splose invoice ${pt.invoiceId}` : null)
      : sploseWork.byClientDay.get(`${ev.client_id}|${ev.local_date}|direct`);
    // Another client's session (day context): left off the day as a full run would, nothing else.
    if (item.context) { if (number || (pt && pt.doNotInvoice)) item.res = { state: 'SKIP', reason: number ? 'invoiced_in_splose' : 'splose_do_not_invoice' }; continue; }
    if (number) {
      item.res = { state: 'SKIP', reason: 'invoiced_in_splose' };
      sploseInvoicedEventIds.push(ev.id); summary.invoicedInSplose++;
      sploseMatches.push({ eventId: ev.id, clientId: null, number });
    } else if (pt && pt.doNotInvoice) item.res = { state: 'SKIP', reason: 'splose_do_not_invoice' };
  }
  // 1b. A Splose appointment nobody has classified never bills as a therapy
  //     session when its service is a report or non-face-to-face one, or cannot
  //     be told (billing/splose-origin-work.js). Said in Needs attention.
  await holdUnclassifiedSploseWork(q, evaluated, splose, issues, opts);
  for (const { ev, res, context } of evaluated) {
    if (context) continue;
    if (res.state === 'SKIP') skip(res.reason);
    if (res.state === 'ISSUE') {
      for (const type of res.issues) {
        issues.raise(type, {
          eventId: ev.id, clientId: ev.client_id || null, practitionerId: ev.user_id, serviceDate: ev.local_date,
          message: issueMessage(type, ev), fixTarget: { kind: 'event', eventId: ev.id, date: ev.local_date },
        });
      }
    }
  }

  // 1c. Splose support activities in the period (not for an event-scoped run).
  // Off since 30 Nov 2026: all billable work is booked in the portal; nothing
  // billable is read from Splose. Open drafts' old activity lines are voided below.
  const activityParts = [];
  if (SPLOSE_ACTIVITIES_BILLED && splose.status === 'OK' && !eventScoped) {
    const pmap = await SB.practitionerMap(q, orgId);
    // Opal's own reports and non-face-to-face blocks are copied to Splose as
    // support activities, records only (splose-activity-sync.js). Opal bills
    // that work itself, so its Splose copy is never a second line or a warning.
    const ownCopies = await opalActivityIds(q, orgId);
    for (const x of SB.activitiesInRange(splose, { from: opts.from, to: opts.to, tz })) {
      if (ownCopies.has(x.id)) { skip('opal_activity_copy'); continue; }
      if (opts.clientIds && opts.clientIds.length && !opts.clientIds.includes(x.clientId)) continue;
      const prac = x.practitionerSploseId ? pmap.get(x.practitionerSploseId) || null : null;
      if (opts.practitionerIds && opts.practitionerIds.length && !(prac && opts.practitionerIds.includes(prac.userId))) continue;
      x.practitioner = prac;
      x.clientName = (splose.patients.get(x.clientId) || {}).fullName || null;
      if (x.skip) {
        skip(x.skip);
        if (x.skip === 'invoiced_in_splose') { sploseInvoicedActivityIds.push(x.id); summary.invoicedInSplose++; }
        continue;
      }
      summary.eventsExamined++;
      const what = `${x.serviceTitle || 'Support activity'} on ${S.displayDate(x.date)}`;
      if (!prac) {
        x.blocked = true;
      } else {
        // Work timed on an Opal non-face-to-face block for the same client at the same time is the same work: Opal's timer wins.
        const start = Date.parse(x.activity.start), end = Date.parse(x.activity.end);
        const dup = nf2fParts.find(n => n.block.user_id === prac.userId && n.part.clientId === x.clientId
          && Date.parse(n.block.start_time) < end && Date.parse(n.block.end_time) > start);
        if (dup) {
          skip('duplicates_nf2f');
          continue;
        }
      }
      activityParts.push(x);
    }
  }

  // 1d. Report-writing blocks (FCA, AT report, progress report, support letter)
  //     are billable work booked in the calendar. Splose usually bills them as a
  //     support activity; a block with no matching Splose activity (same client,
  //     within a week) is asked about once — bill it here, not billable, or Splose
  //     bills it — and the answer is remembered (billing_event_decisions, mig 096).
  await collectReportBlocks(q, orgId, opts, { tz, now, splose, issues, nf2fParts, eventScoped, notYet, skippedBlocks });
  // Interim: case noting / report time Splose invoiced for that client that day (a support activity) is Splose's.
  if (sploseWork) {
    for (let i = nf2fParts.length - 1; i >= 0; i--) {
      const n = nf2fParts[i];
      const kind = n.claimType === 'NDIA_REPORT' ? 'report' : 'nf2f';
      const number = sploseWork.byClientDay.get(`${n.part.clientId}|${n.block.local_date}|${kind}`);
      if (!number) continue;
      nf2fParts.splice(i, 1);
      skip('invoiced_in_splose'); summary.invoicedInSplose++;
      sploseMatches.push({ eventId: n.block.id, clientId: n.part.clientId, number });
    }
  }

  // 1e. A report or non-face-to-face block typed in Splose that looks like one
  //     already booked in the portal is held and asked about, never billed twice
  //     and never dropped quietly (billing/splose-origin-work.js).
  await holdLikelyDuplicates(q, orgId, nf2fParts, { tz, now, issues, skip });

  // 2. Profiles (stub on first sight). Only a telehealth session with no zone set
  //    falls back to the client's own address, so only those profiles are classified (may geocode).
  const clientNames = new Map();
  const profileZoneClients = new Set();
  for (const { ev, res } of evaluated) {
    if (res.state === 'SKIP' || !ev.client_id) continue;
    if (!clientNames.has(ev.client_id)) clientNames.set(ev.client_id, ev.client_name);
    // Every direct service is capped at the client's own zone, so every session client is classified.
    if (ev.mmm_set_zone == null) profileZoneClients.add(ev.client_id);
  }
  // Where each therapist worked each day (their work location, in-person
  // sessions, trips): every activity is capped at it (owner, 6 Dec 2026).
  // Zones the owner already gave for an address (migration 097) are never asked again.
  const addressZones = await loadAddressZones(q, orgId);
  const whereWorking = await workingZones(q, orgId, evaluated, addressZones, opts,
    { tz, now, extraUsers: nf2fParts.map(n => n.block.user_id) });
  // Non-face-to-face work and reports: the client's zone matters only when the
  // therapist worked outside MM1 that day (working from MM1 it is MM1).
  for (const n of nf2fParts) {
    if (!clientNames.has(n.part.clientId)) clientNames.set(n.part.clientId, n.part.clientName);
    if (n.block.mmm_set_zone == null && whereWorking(n.block.user_id, n.block.local_date) !== 1) profileZoneClients.add(n.part.clientId);
  }
  for (const x of activityParts) {
    if (!clientNames.has(x.clientId)) clientNames.set(x.clientId, x.clientName);
  }
  await BP.ensureStubProfiles(q, orgId, [...clientNames].map(([clientId, clientName]) => ({ clientId, clientName })));
  const profiles = await BP.getProfilesByClient(q, orgId, [...clientNames.keys()]);
  // Blank NDIS number / address / management from Splose, and a blank payer from the
  // payer directory's history, which still answers with Splose switched off. Never owner data.
  for (const [cid, p] of profiles) {
    if (SB.needsFill(p)) profiles.set(cid, (await SB.fillProfile(q, orgId, p, splose.status === 'OK' ? splose : null, opts.userId)).profile);
  }
  for (const cid of profileZoneClients) if (profiles.has(cid)) profiles.set(cid, await MMM.ensureClassified(q, profiles.get(cid), { noGeocode: dry }));
  const cards = await RC.loadRateCards(q, orgId);

  // 3. Client-level checks + pricing per event
  const allIssues = issues;
  const sessions = []; // billable or calc-blocked, not skipped
  for (const { ev, res, context } of evaluated) {
    if (res.state === 'SKIP') continue;
    const p = ev.client_id ? profiles.get(ev.client_id) : null;
    const entry = { ev, res, profile: p, blocked: res.state === 'ISSUE', recipientIssues: [], context: !!context };
    // Day context is priced to shape the day; what it would raise belongs to its own client's run.
    const issues = context ? new Issues.IssueCollector() : allIssues;
    if (p) {
      // An event already blocked (no location, no client…) is not zoned — its own issue says why.
      const raw = res.state === 'ISSUE' ? null : sessionZone(ev, res, p, addressZones);
      let zone = res.state === 'ISSUE' ? { mmm: null } : pricedZone(ev, res, p, raw, whereWorking);
      // An in-person session for a metro client is MM1 wherever it is — but only
      // when "wherever" is a place. Text typed on the calendar that names no place
      // (neither a WA suburb or postcode nor anything the map finds) cannot be
      // routed either: it is held like a session with no location, never billed
      // at MM1 with travel to the old address (audit B101). The same for clients
      // outside MM1: a zone question about text that names no place would bill
      // the unplaceable address and keep travel to the old one (audit B302).
      // A preview never calls the geocoder, so it does not judge this.
      if (!dry && raw && raw.mmm == null && !res.online && ev.mmm_set_zone == null
          && !(await addressIsPlaceable(DR.eventAddress(ev)))) {
        const address = DR.eventAddress(ev);
        entry.blocked = true;
        issues.raise('EVENT_NO_LOCATION', { eventId: ev.id, clientId: ev.client_id, practitionerId: ev.user_id, serviceDate: ev.local_date,
          message: `${p.participant_name || ev.client_name || 'Client'}'s in-person session on ${S.displayDate(ev.local_date)} is at "${String(address).slice(0, 120)}", which cannot be found on the map. Enter its address.`,
          fixTarget: { kind: 'event', eventId: ev.id, date: ev.local_date, address } });
        zone = { mmm: null, unplaced: true };
      }
      const mmm = zone.mmm;
      entry.mmm = mmm;
      entry.mmmSnapshot = zone.snapshot || null;
      if (res.state === 'ISSUE' || zone.unplaced) {
        entry.blocked = true;
      } else if (mmm == null) {
        entry.blocked = true;
        if (zone.needsBaseZone) {
          raiseBaseZone(issues, { clientId: ev.client_id, who: p.participant_name || ev.client_name, userId: ev.user_id, date: ev.local_date,
            address: zone.baseAddress, what: 'online session' });
        } else if (zone.issue) {
          issues.raise(zone.issue, { eventId: ev.id, clientId: ev.client_id, practitionerId: ev.user_id, serviceDate: ev.local_date,
            message: sessionZoneMessage(zone, ev, p),
            fixTarget: { kind: 'event', eventId: ev.id, date: ev.local_date, address: DR.eventAddress(ev) || null, zones: (zone.lookup && zone.lookup.zones) || [] } });
        } else {
          const type = !BP.serviceAddressOf(p) ? 'CLIENT_ADDRESS_MISSING' : (p.mmm_zone && p.mmm_confidence === 'REVIEW' ? 'MMM_REVIEW' : 'MMM_UNRESOLVED');
          issues.raise(type, { clientId: ev.client_id, message: issueMessage(type, ev, p),
            fixTarget: { kind: 'client', clientId: ev.client_id, heldFrom: ev.local_date, heldTo: ev.local_date,
              held: [Issues.heldEntry(ev.local_date, ev.user_id)] } });
        }
      } else {
        if (zone.assumed) {
          // Billed at the client's own zone, but the session's address was not in the MMM data:
          // a warning (never holds the invoice) so the owner can confirm or Dismiss (owner, 6 Dec 2026).
          const addr = DR.eventAddress(ev) || null;
          issues.raise('SESSION_MMM_ASSUMED', { eventId: ev.id, clientId: ev.client_id, practitionerId: ev.user_id, serviceDate: ev.local_date,
            message: `${(p && p.participant_name) || ev.client_name || 'Client'}'s session on ${S.displayDate(ev.local_date)}${addr ? ' at ' + addr : ''} is not in the MMM data, so it is billed at their own zone (MM${mmm}). Confirm the zone, or Dismiss to keep MM${mmm}.`,
            fixTarget: { kind: 'event', eventId: ev.id, date: ev.local_date, address: addr, zones: (zone.lookup && zone.lookup.zones) || [] } });
        }
        entry.rate = RC.resolveRule(cards, { serviceDate: ev.local_date, mmm, discipline: 'OT' });
        if (!entry.rate) {
          entry.blocked = true;
        }
      }
      entry.payer = BP.resolvePayer(p);
      if (!entry.payer) {
        entry.recipientIssues.push('CLIENT_MISSING_PAYER');
        issues.raise('CLIENT_MISSING_PAYER', { clientId: ev.client_id, message: issueMessage('CLIENT_MISSING_PAYER', ev, p), fixTarget: { kind: 'client', clientId: ev.client_id } });
      }
      if (BP.ndisNumberRequired(p) && !p.ndis_number) {
        entry.recipientIssues.push('NDIS_NUMBER_MISSING');
        issues.raise('NDIS_NUMBER_MISSING', { clientId: ev.client_id, message: issueMessage('NDIS_NUMBER_MISSING', ev, p), fixTarget: { kind: 'client', clientId: ev.client_id } });
      }
      // Early intervention by age on the session date, or the event's override (owner, 7 Dec 2026).
      entry.ei = eiDecision(ev, ev.client_id, p, ev.local_date);
      if (entry.ei.ei === null && !entry.blocked) raiseDobMissing(issues, ev.client_id, p.participant_name || ev.client_name);
    }
    sessions.push(entry);
  }

  // 3b. Non-face-to-face shares and reports, the client's payer. Never travel.
  //     Every kind: the lower of the therapist's work-location zone that day
  //     and the client's zone (owner, 6 Dec 2026 — replaces "always MM1" and
  //     "case noting / management at the client's own zone").
  const nf2f = [];
  for (const n of nf2fParts) {
    const p = profiles.get(n.part.clientId);
    const entry = { ...n, profile: p, blocked: false, recipientIssues: [] };
    const zone = nf2fZone(n.block, p, whereWorking, n.activity);
    let mmm = zone.mmm;
    entry.mmmSnapshot = zone.snapshot || null;
    if (zone.needsBaseZone) {
      entry.blocked = true;
      raiseBaseZone(issues, { clientId: n.part.clientId, who: (p && p.participant_name) || n.part.clientName, userId: n.block.user_id,
        date: n.block.local_date, address: zone.baseAddress, what: n.activity || 'non-face-to-face work' });
    } else if (zone.needsClientZone) {
      entry.blocked = true;
      // Asked only because the therapist worked outside MM1 THAT day, so the item is
      // that day's (G2-2): a run of another day — where no zone is needed — cannot
      // close it, and it holds the block's line (a share priced before the day
      // turned remote) on the client's draft until the zone is known.
      const type = !BP.serviceAddressOf(p) ? 'CLIENT_ADDRESS_MISSING' : (p.mmm_zone && p.mmm_confidence === 'REVIEW' ? 'MMM_REVIEW' : 'MMM_UNRESOLVED');
      issues.raise(type, { clientId: n.part.clientId, eventId: n.block.id, practitionerId: n.block.user_id, serviceDate: n.block.local_date,
        message: `${issueMessage(type, n.ev, p)} Needed for ${n.activity || 'non-face-to-face work'} on ${S.displayDate(n.block.local_date)}, worked outside MM1.`,
        fixTarget: { kind: 'client', clientId: n.part.clientId, heldFrom: n.block.local_date, heldTo: n.block.local_date,
          held: [Issues.heldEntry(n.block.local_date, n.block.user_id)] } });
    }
    entry.mmm = mmm;
    if (!entry.blocked) {
      entry.rate = RC.resolveRule(cards, { serviceDate: n.block.local_date, mmm, discipline: 'OT' });
      if (!entry.rate) {
        entry.blocked = true;
      }
    }
    entry.payer = BP.resolvePayer(p);
    if (!entry.payer) {
      entry.recipientIssues.push('CLIENT_MISSING_PAYER');
      issues.raise('CLIENT_MISSING_PAYER', { clientId: n.part.clientId, message: issueMessage('CLIENT_MISSING_PAYER', n.ev, p), fixTarget: { kind: 'client', clientId: n.part.clientId } });
    }
    if (BP.ndisNumberRequired(p) && !(p && p.ndis_number)) {
      entry.recipientIssues.push('NDIS_NUMBER_MISSING');
      issues.raise('NDIS_NUMBER_MISSING', { clientId: n.part.clientId, message: issueMessage('NDIS_NUMBER_MISSING', n.ev, p), fixTarget: { kind: 'client', clientId: n.part.clientId } });
    }
    // Each client on the block is decided on their own (owner, 7 Dec 2026).
    entry.ei = eiDecision(n.block, n.part.clientId, p, n.block.local_date);
    if (entry.ei.ei === null && !entry.blocked) raiseDobMissing(issues, n.part.clientId, (p && p.participant_name) || n.part.clientName);
    nf2f.push(entry);
  }

  // 3c. Splose support activities: always the MM1 session rate, Splose's item code, the client's payer.
  const activities = [];
  for (const x of activityParts) {
    const p = profiles.get(x.clientId);
    const entry = { ...x, profile: p, blocked: !!x.blocked, recipientIssues: [] };
    // A support activity is non-face-to-face work: always the MM1 rate.
    const zone = { mmm: NF2F_ZONE, snapshot: { zone: NF2F_ZONE, source: 'non-face-to-face support activity — always the MM1 rate' } };
    entry.mmm = zone.mmm;
    entry.mmmSnapshot = zone.snapshot;
    const ev = { client_name: x.clientName, local_date: x.date };
    {
      entry.rate = RC.resolveRule(cards, { serviceDate: x.date, mmm: zone.mmm, discipline: 'OT' });
      if (!entry.rate) {
        entry.blocked = true;
      } else if (x.activity.itemCode && SB.baseItemCode(x.activity.itemCode) !== entry.rate.rule.sessionItemCode
        // A Splose activity coded at any zone's session item is still the same OT work:
        // non-face-to-face is billed at MM1 whatever zone Splose coded it at.
        && !cards.some(c => (c.rules || []).some(r => r.sessionItemCode === SB.baseItemCode(x.activity.itemCode)))) {
        entry.blocked = true;
      }
    }
    entry.payer = BP.resolvePayer(p);
    if (!entry.payer) {
      entry.recipientIssues.push('CLIENT_MISSING_PAYER');
      issues.raise('CLIENT_MISSING_PAYER', { clientId: x.clientId, message: issueMessage('CLIENT_MISSING_PAYER', ev, p), fixTarget: { kind: 'client', clientId: x.clientId } });
    }
    if (BP.ndisNumberRequired(p) && !(p && p.ndis_number)) {
      entry.recipientIssues.push('NDIS_NUMBER_MISSING');
      issues.raise('NDIS_NUMBER_MISSING', { clientId: x.clientId, message: issueMessage('NDIS_NUMBER_MISSING', ev, p), fixTarget: { kind: 'client', clientId: x.clientId } });
    }
    activities.push(entry);
  }

  // 4. Travel: one route per practitioner-day over its in-person sessions —
  //    except remote (MMM6–7) sessions inside a trip with total travel hours
  //    (migration 093, rule 11): the trip's hours ÷ clients seen on the trip.
  const tripsWithHours = [];
  {
    const { rows } = await q.query(
      `SELECT t.id, t.name, t.travel_hours, to_char(t.start_date,'YYYY-MM-DD') AS start_date, to_char(t.end_date,'YYYY-MM-DD') AS end_date,
              ARRAY(SELECT tp.user_id::text FROM trip_practitioners tp WHERE tp.trip_id = t.id) AS practitioners
         FROM trips t
        WHERE t.organisation_id = $1 AND t.travel_hours IS NOT NULL AND t.start_date <= $3::date AND t.end_date >= $2::date`,
      [orgId, opts.from, opts.to]);
    tripsWithHours.push(...rows);
  }
  const tripOf = s => tripsWithHours.find(t => t.practitioners.includes(String(s.ev.user_id))
    && s.ev.local_date >= t.start_date && s.ev.local_date <= t.end_date) || null;
  const tripPools = new Map();
  const days = new Map();
  for (const s of sessions) {
    // A charged cancellation is not a stop the therapist drove to: it never joins the day's route.
    if (s.res.online || s.res.cancellation || !s.ev.client_id) continue;
    const trip = s.mmm != null && T.zoneGroup(s.mmm) === 'R' ? tripOf(s) : null;
    if (trip) {
      // Billed by its trip (Generate Trip Invoices). A weekly run leaves its travel alone.
      if (opts.trip && String(opts.trip.id) === String(trip.id)) {
        if (!tripPools.has(trip.id)) tripPools.set(trip.id, { trip, list: [] });
        tripPools.get(trip.id).list.push(s);
      } else {
        s.travelByTrip = trip.id;
      }
      continue;
    }
    const key = `${s.ev.user_id}|${s.ev.local_date}`;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(s);
  }
  const dayPlans = [];
  const pairs = [];
  // Which addresses the maps provider could route at all this run [ATTENTION-5]:
  // canon address → { ok, failed } over every lookup that touched it.
  const routeEvidence = new Map();
  const routeSeen = (o, d2, f) => {
    if (!f || (f.status !== 'ok' && f.status !== 'failed')) return;
    for (const a of [o, d2]) {
      const k = RF.canonAddr(a); if (!k) continue;
      const e = routeEvidence.get(k) || { ok: 0, failed: 0 };
      e[f.status === 'ok' ? 'ok' : 'failed']++;
      routeEvidence.set(k, e);
    }
  };
  // Adjust travel (migration 106): the owner's own split for a practitioner-day.
  const manualSplits = new Map();   // `${userId}|${date}` → { clientMinutes, poolMinutes }
  if (days.size) {
    const { rows: adj } = await q.query(
      `SELECT practitioner_user_id::text AS uid, to_char(service_date, 'YYYY-MM-DD') AS d, client_minutes, pool_minutes
         FROM travel_day_adjustments WHERE organisation_id = $1 AND service_date BETWEEN $2::date AND $3::date`,
      [orgId, opts.from, opts.to]);
    for (const a of adj) manualSplits.set(`${a.uid}|${a.d}`, { clientMinutes: a.client_minutes || {}, poolMinutes: a.pool_minutes != null ? Number(a.pool_minutes) : null });
  }
  // Desk work the therapist chose to do "at home" (travel.desk = 'home') is a mid-day detour.
  const deskHome = new Map();
  if (days.size) {
    const users = [...new Set([...days.keys()].map(k => k.split('|')[0]))];
    const { rows: desk } = await q.query(
      `SELECT e.user_id, e.start_time, e.end_time,
              to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date
         FROM events e
        WHERE e.user_id = ANY($1::uuid[]) AND COALESCE(e.is_deleted, FALSE) = FALSE
          AND e.custom_metadata->'travel'->>'desk' = 'home'
          AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,
      [users, opts.from, opts.to, tz]);
    for (const r of desk) {
      const k = `${r.user_id}|${r.local_date}`;
      if (!deskHome.has(k)) deskHome.set(k, []);
      deskHome.get(k).push(r);
    }
  }
  for (const [key, list] of days) {
    const [userId, date] = key.split('|');
    const blocked = list.filter(s => s.blocked);
    // Travel waits (quietly) until every session that day is billable, so it is divided correctly.
    if (blocked.length) continue;
    const ordered = list.map(s => s.ev).sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
    // Facts for a possible trip home decide between chaining and going back to base.
    const cand = DR.candidatePairs({ user: list[0].ev, date, sessions: ordered });
    const candFacts = await RF.resolveRouteFacts(q, orgId, cand, { cacheOnly: dry });
    cand.forEach(c => routeSeen(c.origin, c.destination, candFacts.get(RF.routeKey(c.origin, c.destination))));
    const minutesFor = (o, d2) => { const f = candFacts.get(RF.routeKey(o, d2)); return f && f.status === 'ok' ? f.minutes : null; };
    // Rule book: travel time is client-to-client driving only (mid-day detours billed as the direct drive).
    const route = DR.buildDayLegs({ user: list[0].ev, date, sessions: ordered, minutesFor, clientToClient: true,
      deskHome: deskHome.get(key) || [] });
    if (route.baseUnset) {
      issues.raise('WORK_LOCATION_NOT_SET', { practitionerId: userId, serviceDate: date, extraKey: userId,
        message: `No work location is set for ${list[0].ev.practitioner_name} on ${S.displayDate(date)}, so there is no start or return leg. Set it in My Profile → Work locations, then reprocess.`,
        fixTarget: { kind: 'work_location', userId, date } });
    }
    route.legs.forEach(l => pairs.push({ origin: l.origin, destination: l.destination }));
    (route.detours || []).forEach(dt => dt.legs.forEach(l => pairs.push({ origin: l.origin, destination: l.destination })));
    // Each client's normal commute from the day's base (a mixed-zone day compares against it).
    if (route.base && !route.base.remote && route.base.address) {
      for (const s of list) { const a = DR.eventAddress(s.ev); if (a) pairs.push({ origin: route.base.address, destination: a }, { origin: a, destination: route.base.address }); }
    }
    dayPlans.push({ userId, date, list, route });
  }
  if (opts.progress) opts.progress('Working out travel');
  const facts = await RF.resolveRouteFacts(q, orgId, pairs, { cacheOnly: dry });
  pairs.forEach(pr => routeSeen(pr.origin, pr.destination, facts.get(RF.routeKey(pr.origin, pr.destination))));
  // The calendar's own (traffic-aware) minutes win over the cached lookup, so
  // the invoice bills what the calendar showed (migration 090). Kilometres
  // still come from the route facts — distance does not depend on traffic.
  const calendarMinutes = await CTM.loadForDays(q, dayPlans.map(d => ({ userId: d.userId, date: d.date })));
  for (const d of dayPlans) {
    let failed = false;
    const dayCal = calendarMinutes.get(`${d.userId}|${d.date}`) || null;
    // What the calendar shows for the day (a via-home detour as its own legs), for the snapshot's comparison.
    d.calendarMinutes = 0; d.legsNotOnCalendar = 0; d.failedLegs = 0; d.notLookedUpLegs = 0;
    for (const leg of d.route.legs) {
      const shown = leg.detour ? leg.detour.legs.map(l => CTM.minutesFor(dayCal, l.origin, l.destination)) : [CTM.minutesFor(dayCal, leg.origin, leg.destination)];
      if (shown.some(m => m == null)) d.legsNotOnCalendar++; else d.calendarMinutes += shown.reduce((a, b) => a + b, 0);
    }
    // A past day's travel is fixed (owner, 6 Dec 2026): its frozen minutes AND
    // kilometres (migration 125) are read back, whatever the route lookup now
    // says — or holds no longer (fix12 G2-3).
    const pastDay = d.date < CTM.perthDate(now);
    for (const leg of d.route.legs) {
      const f = facts.get(RF.routeKey(leg.origin, leg.destination));
      const needed = true;            // the trip home is part of the day's total T (rule book)
      let cal = CTM.minutesFor(dayCal, leg.origin, leg.destination);
      const frozenKm = pastDay ? CTM.kmFor(dayCal, leg.origin, leg.destination) : null;
      // A calendar figure far from the route lookup is not trusted blindly (a bug or a tampered client).
      if (cal != null && f && f.status === 'ok' && !CTM.plausible(cal, f.minutes)) {
        if (needed) {
          failed = true; d.failedLegs++;
          issues.raise('TRAVEL_MINUTES_IMPLAUSIBLE', { eventId: leg.toEventId || leg.fromEventId, practitionerId: d.userId, serviceDate: d.date, extraKey: leg.id,
            clientId: (d.list.find(s => s.ev.id === (leg.toEventId || leg.fromEventId)) || {}).ev?.client_id || null,
            message: `The calendar recorded ${cal} min for ${leg.origin} → ${leg.destination} on ${S.displayDate(d.date)}, but the route is about ${f.minutes} min. Check the day on the calendar, then reprocess.`,
            fixTarget: { kind: 'event', eventId: leg.toEventId || leg.fromEventId, date: d.date } });
        }
        cal = null;
      }
      if (f && f.status === 'ok') {
        leg.minutes = cal != null ? cal : f.minutes; leg.km = frozenKm != null ? frozenKm : f.km; leg.provider = f.provider;
        leg.minutesSource = cal != null ? 'calendar' : 'route lookup';
      }
      else if (pastDay && cal != null && frozenKm != null) {
        // The route lookup is gone or failing now, but the day was frozen: bill the frozen leg.
        leg.minutes = cal; leg.km = frozenKm; leg.provider = 'frozen'; leg.minutesSource = 'frozen';
      }
      else if (needed && f && f.status === 'not_cached') {
        // Dry run only: the route was never looked up — a real run would ask the maps provider.
        failed = true; d.notLookedUpLegs++;
      }
      else if (needed) {
        failed = true; d.failedLegs++;
        // A past day with no route and nothing frozen is never billed as "no travel"
        // in silence: it is held and asked (fix12 G2-3).
        if (pastDay) {
          const owner = leg.toEventId || leg.fromEventId;
          issues.raise('TRAVEL_DAY_UNPRICED', { eventId: owner, practitionerId: d.userId, serviceDate: d.date, extraKey: leg.id,
            clientId: (d.list.find(s => s.ev.id === owner) || {}).ev?.client_id || null,
            message: `Travel on ${S.displayDate(d.date)} cannot be priced: no route was found for ${leg.origin} → ${leg.destination} and the day has no frozen travel for it. Enter the drive time and distance, then reprocess.`,
            fixTarget: { kind: 'route', origin: leg.origin, destination: leg.destination, eventId: owner, date: d.date } });
        }
      }
    }
    if (failed && d.failedLegs) {
      // A session address the map cannot find or route holds the whole day's
      // travel back: ask for the address to be corrected, never drop it quietly
      // (owner, 6 Dec 2026 — partly reverses the 3 Dec retirement) [ATTENTION-5].
      // The address to blame is one no lookup could route at all this run.
      const flagged = new Set();
      for (const s of d.list) {
        const addr = DR.eventAddress(s.ev); const k = RF.canonAddr(addr);
        const e = k && routeEvidence.get(k);
        if (!e || e.ok || !e.failed || flagged.has(s.ev.id)) continue;
        flagged.add(s.ev.id);
        const who = s.profile && s.profile.participant_name || s.ev.client_name || 'Client';
        issues.raise('TRAVEL_ROUTE_FAILED', { eventId: s.ev.id, clientId: s.ev.client_id, practitionerId: d.userId, serviceDate: d.date, extraKey: k,
          message: `${who}'s session on ${S.displayDate(d.date)} is at "${addr}", which the map cannot find or route, so ${s.ev.practitioner_name || 'the therapist'}'s travel that day is not billed. Correct the session address — the travel bills once it is found.`,
          fixTarget: { kind: 'event_address', eventId: s.ev.id, date: d.date, address: addr, clientName: who } });
      }
    }
    if (failed) { d.failed = true; continue; }
    // Mid-day detours: bill the LESSER of the direct drive and the detour (owner, 21 Nov 2026).
    d.reviewNotes = [];
    const minsOf = (o, de) => {
      const c = CTM.minutesFor(dayCal, o, de);
      if (c != null) return c;
      const f = facts.get(RF.routeKey(o, de));
      return f && f.status === 'ok' ? f.minutes : null;
    };
    const placeName = a => String(a || '').split(',').slice(-2, -1)[0]?.replace(/\b(WA|NSW|VIC|QLD|SA|TAS|NT|ACT)\b.*$/, '').trim() || String(a || '').split(',')[0];
    for (const dt of d.route.detours || []) {
      const parts = dt.legs.map(l => minsOf(l.origin, l.destination));
      const detourMin = parts.some(m => m == null) ? null : parts.reduce((x, y) => x + y, 0);
      const leg = d.route.legs.find(l => l.detour === dt);
      const directMin = leg ? leg.minutes : 0;
      const via = dt.via === 'home' ? 'home' : (dt.viaLabel || placeName(dt.viaAddress));
      const fromS = d.list.find(x => x.ev.id === dt.fromEventId), toS = d.list.find(x => x.ev.id === dt.toEventId);
      const fromP = placeName(fromS && DR.eventAddress(fromS.ev)), toP = placeName(toS && DR.eventAddress(toS.ev));
      let billed = directMin, chose = 'direct';
      if (detourMin != null && detourMin < directMin) { billed = detourMin; chose = 'detour'; }
      if (leg) { leg.directMinutes = directMin; leg.detourMinutes = detourMin; leg.minutes = billed; leg.billedAs = chose; }
      d.reviewNotes.push(`${S.displayDate(d.date)}: ${fromP} → ${via} → ${toP} = ${detourMin == null ? 'not priced' : detourMin + ' min'}; direct ${directMin} min; billed the lesser (${billed} min, ${chose}).`);
    }
    // Travel frozen once its day has passed (owner, 6 Dec 2026): a leg the
    // calendar never recorded is stored with the minutes billed now, so no
    // later run, calendar view or route-lookup refresh changes it; the
    // calendar shows these minutes for the day from then on (migration 116).
    if (!dry && d.date < CTM.perthDate(now)) {
      const toFreeze = [];
      // With its kilometres (migration 125): a leg the calendar recorded takes its km once.
      const kmOf = (o, de) => { const f = facts.get(RF.routeKey(o, de)); return f && f.status === 'ok' && f.km != null ? f.km : null; };
      const add = (o, de, m, owner, side) => {
        if (!(m > 0)) return;
        const km = kmOf(o, de);
        if (CTM.minutesFor(dayCal, o, de) == null || (CTM.kmFor(dayCal, o, de) == null && km != null)) toFreeze.push({ origin: o, destination: de, minutes: m, km, ownerEventId: owner, side });
      };
      for (const leg of d.route.legs) {
        const owner = leg.kind === 'RETURN' ? leg.fromEventId : (leg.toEventId || leg.fromEventId);
        const side = leg.kind === 'RETURN' ? 'after' : 'before';
        const direct = leg.detour ? leg.directMinutes : leg.minutes;
        add(leg.origin, leg.destination, direct, owner, side);
        if (leg.detour) for (const l of leg.detour.legs) add(l.origin, l.destination, minsOf(l.origin, l.destination), owner, side);
      }
      // Written with the invoices (freezeTravel): it is for good, so a run that ends up
      // saving nothing must not leave an older drive time behind for the next one to bill.
      if (toFreeze.length) d.toFreeze = toFreeze;
    }
    const inOrder = [...d.list].sort((a, b) => new Date(a.ev.start_time) - new Date(b.ev.start_time));
    d.allocation = T.allocateDay({
      practitionerId: d.userId, date: d.date, legs: d.route.legs,
      manualSplit: manualSplits.get(`${d.userId}|${d.date}`) || null,
      sessions: inOrder.map(s => ({ eventId: s.ev.id, clientId: s.ev.client_id, clientName: s.ev.client_name || null, mmm: s.mmm, address: DR.eventAddress(s.ev),
        commuteMinutes: d.route.base && d.route.base.address && !d.route.base.remote ? minsOf(d.route.base.address, DR.eventAddress(s.ev)) : null,
        commuteHomeMinutes: d.route.base && d.route.base.address && !d.route.base.remote ? minsOf(DR.eventAddress(s.ev), d.route.base.address) : null, rule: {
        travelRateCents: s.rate.travelRateCents, travelCapMinutesEachWay: s.rate.travelCapMinutesEachWay,
        rateCardId: s.rate.card.id, rateCardVersion: s.rate.card.version } })),
    });
    for (const a of d.allocation.allocations) {
      a.reviewNotes = [...(d.reviewNotes || []), ...(d.allocation.reviewNotes || [])];
      const s = d.list.find(x => x.ev.id === a.eventId);
      s.travel = { allocation: a, legs: d.allocation.legs, dayPlan: d };
    }
    // A client's second session that day carries no travel of its own (the client
    // counts once); mark it judged so an old travel line on it is cleared.
    for (const s of d.list) if (!s.travel) s.travel = { allocation: null, legs: d.allocation.legs, dayPlan: d };
    const rep = d.allocation.report;
    summary.travelUnbilledMinutes = (summary.travelUnbilledMinutes || 0) + Number(rep.unbilledMinutes || 0);
    if (rep.manualSplit && !rep.manualSplit.applied) {
      const why = { clients_changed: 'the clients seen that day have changed', over_day_pool: `the day's billable travel is now ${rep.manualSplit.poolMinutes} min, less than the split`,
        over_client_cap: 'a client is now over their travel cap', invalid_minutes: 'it holds an invalid number' }[rep.manualSplit.reason] || 'the day has changed';
      issues.raise('TRAVEL_SPLIT_OUTDATED', { eventId: d.list[0].ev.id, practitionerId: d.userId, serviceDate: d.date, extraKey: `${d.userId}|${d.date}`,
        message: `Your adjusted travel for ${S.displayDate(d.date)} (${d.list[0].ev.practitioner_name}) no longer fits the day — ${why} — so the rule book's split is used for now. Adjust travel for that day again.`,
        fixTarget: { kind: 'travel_day', date: d.date, practitionerId: d.userId } });
    }
    if (rep.mixedZones) {
      // Rule 10 (owner decision): draft it, but leave it for review with a note.
      for (const s of d.list) {
        if (s.context) continue;
        issues.raise('TRAVEL_MIXED_ZONE_DAY', { eventId: s.ev.id, clientId: s.ev.client_id, practitionerId: d.userId, serviceDate: d.date,
          message: `${S.displayDate(d.date)} (${d.list[0].ev.practitioner_name}) mixes MMM zones (${rep.zoneGroups.map(g => ({ A: 'MMM1–3', B: 'MMM4–5', R: 'MMM6–7' })[g]).join(', ')}). Travel was drafted with each metro client at the lesser of the drive in and their normal commute — see the reviewer notes on the travel line before sending.`,
          fixTarget: { kind: 'event', eventId: s.ev.id, date: d.date } });
      }
    }
  }

  // 4b. Remote trips with total travel hours: all of it ÷ clients seen on the trip (rule 11).
  for (const { trip, list } of tripPools.values()) {
    if (list.some(s => s.blocked)) continue;
    const inOrder = [...list].sort((a, b) => new Date(a.ev.start_time) - new Date(b.ev.start_time));
    const minutes = Math.round(Number(trip.travel_hours) * 6000) / 100;
    const pool = T.allocateDay({
      legs: [{ id: `trip:${trip.id}`, kind: 'OUTBOUND', toEventId: inOrder[0].ev.id, minutes, minutesSource: 'trip travel hours' }],
      sessions: inOrder.map(s => ({ eventId: s.ev.id, clientId: s.ev.client_id, clientName: s.ev.client_name || null, mmm: s.mmm,
        address: DR.eventAddress(s.ev), rule: { travelRateCents: s.rate.travelRateCents, travelCapMinutesEachWay: s.rate.travelCapMinutesEachWay,
          rateCardId: s.rate.card.id, rateCardVersion: s.rate.card.version } })),
    });
    const note = `Trip "${trip.name}": ${trip.travel_hours} h of travel (flying + driving) ÷ ${pool.report.clients} client${pool.report.clients === 1 ? '' : 's'} seen on the trip (rule 11).`;
    for (const a of pool.allocations) {
      a.reviewNotes = [note];
      const s = list.find(x => x.ev.id === a.eventId);
      s.travel = { allocation: a, legs: pool.legs, dayPlan: null };
    }
    for (const s of list) if (!s.travel) s.travel = { allocation: null, legs: pool.legs, dayPlan: null };
  }

  // 5. Travel blocks (Smart Booking "Travel", event_type 'travel') are not
  //    priced automatically yet: they could repeat a leg the day route
  //    already bills. Each one with a client is surfaced so it is added by
  //    hand (a manual line) rather than silently left off.
  if (!eventScoped) {
    const tparams = [orgId, opts.from, opts.to, tz];
    let tw = '';
    if (opts.practitionerIds && opts.practitionerIds.length) { tparams.push(opts.practitionerIds); tw = ' AND e.user_id = ANY($5::uuid[])'; }
    const { rows: tblocks } = await q.query(
      `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.custom_metadata,
              to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date,
              COALESCE(tp.display_name, u.name) AS practitioner_name
         FROM events e JOIN users u ON u.id = e.user_id LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
        WHERE u.organisation_id = $1 AND e.event_type = 'travel' AND COALESCE(e.is_deleted, FALSE) = FALSE
          AND ${HELD_FOR_REVIEW}
          AND LOWER(COALESCE(e.status, '')) <> 'cancelled' AND e.end_time <= NOW()
          AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date
          AND NOT EXISTS (SELECT 1 FROM billing_event_decisions d WHERE d.event_id = e.id)` + tw, tparams);
    for (const t of tblocks) {
      const b = (t.custom_metadata && t.custom_metadata.booking) || {};
      const clientId = b.clientId != null ? String(b.clientId) : null;
      const mins = Math.round((new Date(t.end_time) - new Date(t.start_time)) / 60000);
      const isFlight = /^flight/.test(String(b.kind || ''));
      if (!clientId) {
        if (!b.kind) continue;                                       // an auto travel leg, not a booked block
        // Flights belong to a trip (its travel hours); a travel block with no client
        // cannot be billed until someone says whose it is — asked, not dropped.
        if (opts.clientIds && opts.clientIds.length) continue;
        if (isFlight) {
          const inTrip = tripsWithHours.some(tr => tr.practitioners.includes(String(t.user_id)) && t.local_date >= tr.start_date && t.local_date <= tr.end_date);
          if (inTrip) continue;
          issues.raise('FLIGHT_NO_TRIP', { eventId: t.id, practitionerId: t.user_id, serviceDate: t.local_date,
            message: `Flight "${t.title || 'Flight'}" on ${S.displayDate(t.local_date)} (${t.practitioner_name}) is not on a trip with travel hours, so its travel is not billed.`,
            fixTarget: { kind: 'flight', eventId: t.id, date: t.local_date, minutes: mins } });
          continue;
        }
        issues.raise('TRAVEL_BLOCK_NO_CLIENT', { eventId: t.id, practitionerId: t.user_id, serviceDate: t.local_date,
          message: `Travel block "${t.title || 'Travel'}" on ${S.displayDate(t.local_date)} (${t.practitioner_name}, ${mins} min) names no client.`,
          fixTarget: { kind: 'travel_block', eventId: t.id, date: t.local_date, minutes: mins, needsClient: true } });
        continue;
      }
      if (opts.clientIds && opts.clientIds.length && !opts.clientIds.includes(clientId)) continue;
      // Travel is billable only beside a face-to-face session with this client that
      // day; travel for an online session (or no session) is never offered for billing.
      const faceToFace = sessions.some(s => String(s.ev.client_id) === clientId && String(s.ev.user_id) === String(t.user_id)
        && s.ev.local_date === t.local_date && !s.res.online);
      if (!faceToFace) continue;
      issues.raise('TRAVEL_BLOCK_NOT_INVOICED', { eventId: t.id, clientId, practitionerId: t.user_id, serviceDate: t.local_date,
        message: `Travel block "${t.title || 'Travel'}" on ${S.displayDate(t.local_date)} (${t.practitioner_name}, ${mins} min) for ${b.clientName || 'the client'} is not billed yet.`,
        fixTarget: { kind: 'travel_block', eventId: t.id, clientId, clientName: b.clientName || null, date: t.local_date, minutes: mins } });
    }
  }

  // 6. Every session should carry its case noting: a case-noting block naming the
  //    client on the session's day or within the following week, or a case-noting
  //    line added on the invoice. Missing → a warning with a quick fix (never blocks).
  if (opts.progress) opts.progress('Checking case notes');
  const ownSessions = sessions.filter(s => !s.context);
  await checkCaseNotes(q, orgId, ownSessions, issues, { tz, practitionerIds: opts.practitionerIds });

  const skippedEvents = evaluated.filter(x => !x.context && x.res.state === 'SKIP').map(x => ({ ev: x.ev, reason: x.res.reason }));
  return { settings, tz, now, sessions: ownSessions, nf2f, activities, issues, summary, profiles, dayPlans, skippedEvents, notYet, skippedBlocks, deferredDays: [...days.keys()].filter(k => !dayPlans.some(d => `${d.userId}|${d.date}` === k)),
    splose: { status: splose.status, invoicedEventIds: sploseInvoicedEventIds, invoicedActivityIds: sploseInvoicedActivityIds, matches: sploseMatches,
      activitiesJudged: SPLOSE_ACTIVITIES_BILLED ? splose.status === 'OK' && !eventScoped : !eventScoped } };
}

/**
 * The zone work with no session address (a Splose support activity) is priced
 * at: the client profile's zone (manual override or confident classification),
 * else the WA locality table on the client's service address. Never a guess.
 */
function clientZone(p) {
  const mmm = MMM.effectiveMmm(p);
  if (mmm != null) return { mmm, snapshot: { ...MMM.mmmSnapshot(p), source: 'client profile (support activity)' } };
  const address = BP.serviceAddressOf(p);
  if (address) {
    const r = Loc.lookupAddress(address);
    if (r.confident) {
      return { mmm: r.zone, snapshot: { zone: r.zone, source: 'client address (support activity)', locality: r.locality,
        postcode: r.postcode, matchedBy: r.matchedBy, datasetVersion: r.datasetVersion } };
    }
  }
  return { mmm: null, snapshot: null };
}

/**
 * The MMM zone a session is priced at — where it is delivered:
 *   1. a zone set by hand for this session (Smart Booking or the owner), else
 *   2. the WA MMM 2023 locality table on the session's address, else
 *   3. telehealth only: the client's own zone from their billing profile.
 * In person with no confident lookup → a SESSION_MMM_* issue; nothing is guessed.
 */
/** "12 Smith St, Byford WA 6122" and "12 smith st byford wa 6122" are one address. */
function addressKey(a) {
  return String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 400);
}

async function loadAddressZones(q, orgId) {
  const { rows } = await q.query(`SELECT address_key, mmm_zone FROM billing_address_zones WHERE organisation_id = $1`, [orgId]);
  return new Map(rows.map(r => [r.address_key, Number(r.mmm_zone)]));
}

/** evaluateEvent's online flag (older callers pass only telehealth). */
function onlineRes(res) { return !!(res && (res.online != null ? res.online : res.telehealth)); }

function sessionZone(ev, res, profile, addressZones = new Map()) {
  if (ev.mmm_set_zone != null) {
    const zone = Number(ev.mmm_set_zone);
    return { mmm: zone, snapshot: { zone, source: ev.mmm_set_source === 'OWNER' ? 'set by owner' : 'set at booking' } };
  }
  if (!onlineRes(res)) {
    const address = DR.eventAddress(ev);
    const remembered = address ? addressZones.get(addressKey(address)) : null;
    if (remembered) return { mmm: remembered, snapshot: { zone: remembered, source: 'owner answer for this address' } };
    const r = Loc.lookupAddress(address);
    if (r.confident) {
      return { mmm: r.zone, snapshot: { zone: r.zone, source: 'session address', locality: r.locality, postcode: r.postcode,
        matchedBy: r.matchedBy, datasetVersion: r.datasetVersion } };
    }
    return { mmm: null, lookup: r, issue: r.zones.length ? 'SESSION_MMM_REVIEW' : 'SESSION_MMM_UNRESOLVED' };
  }
  const mmm = MMM.effectiveMmm(profile);
  return { mmm, snapshot: mmm == null ? null : { ...MMM.mmmSnapshot(profile), source: 'client profile (telehealth)' } };
}

/** Splose support activities (not billed — SPLOSE_ACTIVITIES_BILLED) would price at MM1. */
const NF2F_ZONE = 1;
/** Splose support activities are not a source of billable work (the portal is the master). */
const SPLOSE_ACTIVITIES_BILLED = false;

/**
 * Where each clinician is working each day — the zone of their work location
 * (owner, 6 Dec 2026: the day's location dropdown, users.work_location_schedule),
 * raised by the in-person sessions they actually did that day (the highest
 * zone), or "in the region" (7) on a trip covering the day. Nothing known →
 * their metro base (1). Every activity's rate is capped at this.
 *
 * The in-person sessions are read from the practitioner's WHOLE day, not only
 * the run's own events, so a run scoped to one client or to non-face-to-face
 * blocks sees the same day as a whole-practice run.
 *
 * Returns whereWorking(userId, date) → zone, with .detail(userId, date) →
 * { zone, source, baseZone, sessionZone }.
 */
async function workingZones(q, orgId, evaluated, addressZones, opts, { tz = 'Australia/Perth', now = new Date(), extraUsers = [] } = {}) {
  const day = new Map();
  const seen = new Set();
  const users = new Map();   // userId → users row bits (work_location_schedule, default_work_location)
  const take = (ev, res) => {
    if (seen.has(ev.id)) return;
    seen.add(ev.id);
    if (!users.has(String(ev.user_id)) && ev.work_location_schedule !== undefined) users.set(String(ev.user_id), ev);
    // A charged cancellation is billed, but the therapist never went there: like
    // the day route (day-route.js), it is not where they worked that day (G2-4).
    if (!res || res.state === 'SKIP' || onlineRes(res) || res.cancellation) return;
    const z = sessionZone(ev, res, null, addressZones).mmm;
    if (z == null) return;
    const k = `${ev.user_id}|${ev.local_date}`;
    day.set(k, Math.max(day.get(k) || 1, z));
  };
  for (const { ev, res } of evaluated) take(ev, res);
  const practitioners = [...new Set([...evaluated.map(x => String(x.ev.user_id)), ...extraUsers.map(String)])];
  if (practitioners.length && opts.from && opts.to) {
    const whole = await loadCandidateEvents(q, orgId, { from: opts.from, to: opts.to, tz, practitionerIds: practitioners });
    for (const ev of whole) take(ev, S.evaluateEvent(ev, { now }));
  }
  const missing = practitioners.filter(u => !users.has(u));
  if (missing.length) {
    const { rows } = await q.query(`SELECT id::text AS user_id, work_location_schedule, default_work_location FROM users WHERE id = ANY($1::uuid[])`, [missing]);
    for (const r of rows) users.set(r.user_id, r);
  }
  const { rows: trips } = await q.query(
    `SELECT tp.user_id::text AS user_id, to_char(t.start_date,'YYYY-MM-DD') AS s, to_char(t.end_date,'YYYY-MM-DD') AS e
       FROM trips t JOIN trip_practitioners tp ON tp.trip_id = t.id
      WHERE t.organisation_id = $1 AND t.end_date >= $2::date AND t.start_date <= $3::date`, [orgId, opts.from, opts.to]);
  // The day's work location: { address, zone } — zone null when the location
  // chosen that day is not in the MMM data and the owner has not said its zone.
  const baseOf = (userId, date) => {
    const base = DR.dayBase(users.get(String(userId)), date);
    if (!base || base.remote || !base.address) return null;
    const remembered = addressZones.get(addressKey(base.address));
    if (remembered) return { address: base.address, zone: remembered };
    const r = Loc.lookupAddress(base.address);
    return { address: base.address, zone: r.confident ? r.zone : null };
  };
  const detail = (userId, date) => {
    if (trips.some(t => t.user_id === String(userId) && date >= t.s && date <= t.e)) {
      return { zone: 7, source: 'on a trip in the region' };
    }
    const base = baseOf(userId, date);
    const baseZone = base ? base.zone : null;
    const sessionZ = day.get(`${userId}|${date}`) || null;
    // A work location that cannot be placed is not "no work location" (G2-1): the
    // day's zone is unknown — only an in-person session in the most remote zone
    // settles it. Never guessed as metro.
    if (base && baseZone == null && sessionZ !== 7) {
      return { zone: null, source: 'work location not in the MMM data', baseZone: null, sessionZone: sessionZ,
        baseUnknown: true, baseAddress: base.address };
    }
    const zone = Math.max(baseZone || 1, sessionZ || 1);
    const source = sessionZ && sessionZ >= (baseZone || 1) && sessionZ > 1 ? 'in-person sessions that day'
      : baseZone ? "the day's work location" : 'no work location known — metro base';
    return { zone, source, baseZone, sessionZone: sessionZ };
  };
  const whereWorking = (userId, date) => detail(userId, date).zone;
  whereWorking.detail = detail;
  return whereWorking;
}

/**
 * The day's work location is not in the MMM data (G2-1): the owner says its
 * zone once (remembered for the address, like a session's), and the work it
 * prices is held until then — never billed as metro.
 */
function raiseBaseZone(issues, { clientId, who, userId, date, address, what }) {
  issues.raise('WORK_LOCATION_MMM_UNKNOWN', { clientId, practitionerId: userId, serviceDate: date, extraKey: 'base',
    message: `${who || 'Client'}'s ${what} on ${S.displayDate(date)} cannot be priced: the work location chosen that day${address ? ` ("${String(address).slice(0, 120)}")` : ''} is not in the MMM data. Choose its zone.`,
    fixTarget: { kind: 'work_location', address: address || null, userId, date } });
}

/**
 * The zone non-face-to-face work and reports are priced at (owner, 6 Dec 2026):
 * the LOWER of the therapist's work-location zone that day and the client's
 * zone — as for every other activity. A "Charge at" set on the block stands.
 * Working from a metro (MM1) location it is MM1 whoever the client is, so no
 * client zone is needed; working remotely, an unknown client zone is asked
 * about (held), never guessed. Returns { mmm, snapshot } or { mmm: null, needsClientZone: true }.
 */
function nf2fZone(block, p, whereWorking, activity) {
  if (block.mmm_set_zone != null) {
    const zone = Number(block.mmm_set_zone);
    return { mmm: zone, snapshot: { zone, source: block.mmm_set_source === 'OWNER' ? 'set by owner' : 'set at booking' } };
  }
  const here = whereWorking.detail ? whereWorking.detail(block.user_id, block.local_date) : { zone: whereWorking(block.user_id, block.local_date), source: null };
  const what = activity || 'non-face-to-face work';
  if (here.zone == null) {
    // Where the therapist worked is not known (G2-1). The lower of the two is
    // still certain when the client's zone is at or below every zone the day
    // could be (the day is at least its in-person sessions' zone).
    const cz0 = MMM.effectiveMmm(p);
    if (cz0 != null && cz0 <= (here.sessionZone || 1)) {
      return { mmm: cz0, snapshot: { ...MMM.mmmSnapshot(p), zone: cz0, clientZone: cz0, workingFromZone: null, workingFromSource: here.source,
        source: `${what} — the client's zone (MM${cz0}); the day's work location is not in the MMM data but cannot be lower` } };
    }
    return { mmm: null, needsBaseZone: true, baseAddress: here.baseAddress };
  }
  if (here.zone === 1) {
    return { mmm: 1, snapshot: { zone: 1, workingFromZone: 1, workingFromSource: here.source,
      source: `${what} — working from MM1, the MM1 rate` } };
  }
  const cz = MMM.effectiveMmm(p);
  if (cz == null) return { mmm: null, needsClientZone: true };
  const z = Math.min(cz, here.zone);
  return { mmm: z, snapshot: { ...MMM.mmmSnapshot(p), zone: z, clientZone: cz, workingFromZone: here.zone, workingFromSource: here.source,
    source: z === cz ? `${what} — the client's zone (MM${cz}), the lower of the two` : `${what} — working from MM${here.zone}, the lower of the two` } };
}

/**
 * The zone a direct service is priced at (Antony's rule, 30 Nov 2026):
 *   - a rate chosen at booking or by the owner always stands (the exceptions);
 *   - never above the client's own zone: a metro client is always MM1, wherever
 *     the session happens;
 *   - in person: the zone where it is delivered, capped at the client's zone;
 *   - online: the client's zone only while the clinician is working in that
 *     region that day; from the metro base it is MM1.
 */
function pricedZone(ev, res, p, raw, whereWorking) {
  if (ev.mmm_set_zone != null) return raw;
  const cz = MMM.effectiveMmm(p);
  if (!onlineRes(res)) {
    if (raw.mmm == null) {
      // Not in the MMM data: priced at the client's own zone, and the owner is told so (6 Dec 2026).
      if (cz === 1) return { mmm: 1, assumed: true, lookup: raw.lookup, snapshot: { zone: 1, source: 'client based in MM1 — always the MM1 rate' } };
      // Every zone the address could be is at or above the client's: the cap decides, nothing to ask.
      const cands = (raw.lookup && raw.lookup.zones) || [];
      if (cz != null && cands.length && Math.min(...cands) >= cz) {
        return { mmm: cz, assumed: true, lookup: raw.lookup, snapshot: { zone: cz, candidateZones: cands, source: `capped at the client's own zone (MM${cz})` } };
      }
      return raw;
    }
    if (cz != null && cz < raw.mmm) {
      return { mmm: cz, snapshot: { ...(raw.snapshot || {}), zone: cz, deliveredZone: raw.mmm, source: `capped at the client's own zone (MM${cz})` } };
    }
    // Above metro with the client's own zone unknown: the cap might lower it,
    // so the client's address is asked for (in person only — owner, 3 Dec 2026).
    if (cz == null && raw.mmm > 1) return { mmm: null };
    return raw;
  }
  const hereDetail = whereWorking.detail ? whereWorking.detail(ev.user_id, ev.local_date) : null;
  const here = hereDetail ? hereDetail.zone : whereWorking(ev.user_id, ev.local_date);
  // Online, the client's address is never needed (owner, 3 Dec 2026): unknown zone → metro rate.
  if (cz == null) return { mmm: 1, snapshot: { zone: 1, source: "online, client's zone not known — MM1 rate" } };
  if (here == null) {
    // The day's work location is not in the MMM data (G2-1): settled only when the client's zone cannot be beaten.
    const floor = (hereDetail && hereDetail.sessionZone) || 1;
    if (cz <= floor) {
      return { mmm: cz, snapshot: { ...(raw.snapshot || {}), zone: cz, clientZone: cz, workingFromZone: null, workingFromSource: hereDetail ? hereDetail.source : null,
        source: `online — the client's zone (MM${cz}), the lower of the two` } };
    }
    return { mmm: null, needsBaseZone: true, baseAddress: hereDetail ? hereDetail.baseAddress : null };
  }
  const z = Math.min(cz, here);
  // G2-7: "in the client's region" only when both are the same zone; a lower client zone says so.
  const source = z === cz && cz === here ? "online while working in the client's region"
    : z === cz ? `online — the client's zone (MM${cz}), the lower of the two (working from MM${here})`
    : `online from MM${here} — capped at MM${z}`;
  return { mmm: z, snapshot: { ...(raw.snapshot || {}), zone: z, clientZone: cz, workingFromZone: here, workingFromSource: hereDetail ? hereDetail.source : null,
    source } };
}

function sessionZoneMessage(zone, ev, p) {
  const who = (p && p.participant_name) || ev.client_name || 'Client';
  const r = zone.lookup;
  const where = r.locality ? `${r.locality}${r.postcode ? ` ${r.postcode}` : ''}` : (r.postcode || DR.eventAddress(ev) || 'no address');
  const zones = r.zones.length ? ` (could be ${r.zones.map(z => `MM${z}`).join(' or ')})` : '';
  return `${who}'s session on ${S.displayDate(ev.local_date)} at ${where}: no MMM zone — ${Loc.reasonText(r.reason)}${zones}. Set the session's zone.`;
}

function issueMessage(type, ev, p, mmm) {
  const who = (p && p.participant_name) || (ev && ev.client_name) || 'Client';
  const when = ev && ev.local_date ? S.displayDate(ev.local_date) : '';
  switch (type) {
    case 'EVENT_NO_CLIENT': return `"${ev.title || 'Event'}" on ${when} has no client linked.`;
    case 'EVENT_NO_SERVICE_TYPE': return `${who}'s event on ${when} has no service type (not categorised as a Client Appointment).`;
    case 'EVENT_NO_LOCATION': return `${who}'s in-person session on ${when} has no location.`;
    case 'CLIENT_ADDRESS_MISSING': return `${who} has no service address, so the MMM zone cannot be determined.`;
    case 'MMM_REVIEW': return `${who}'s address sits near an MMM boundary (computed MM${p.mmm_zone}). Confirm or override the zone.`;
    case 'MMM_UNRESOLVED': return `${who}'s MMM zone could not be resolved from their address${p && p.mmm_review_reason ? ` (${p.mmm_review_reason.replace(/_/g, ' ')})` : ''}.`;
    case 'CLIENT_MISSING_PAYER': return `${who} has no invoice recipient (plan manager / payer). The draft will not be addressed until one is set.`;
    case 'NDIS_NUMBER_MISSING': return `${who} has no NDIS number on their billing profile.`;
    default: return type;
  }
}

// ── Phase B ────────────────────────────────────────────────────────────────

/** One live claim per event per component — and, for non-face-to-face, per client. */
function claimKey(eventId, component, clientId) {
  return component === 'NF2F' ? `${eventId}|NF2F|${clientId}` : `${eventId}|${component}`;
}

async function loadClaims(tx, eventIds) {
  if (!eventIds.length) return new Map();
  const { rows } = await tx.query(
    `SELECT l.*, i.status AS invoice_status, i.invoice_number, ${UPDATABLE_SQL('i')} AS invoice_updatable,
            to_char(l.service_date, 'YYYY-MM-DD') AS service_ymd
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.calendar_event_id = ANY($1::uuid[]) AND l.line_status IN ('ACTIVE','REMOVED')`, [eventIds]);
  const map = new Map(rows.map(r => [claimKey(r.calendar_event_id, r.component, r.client_id), r]));
  // An owner-edited line that left a draft because its session was briefly not
  // billable (moved into the future, Not billable, cancelled without charge) is
  // brought back with the edit when the session bills again, never re-made
  // unedited (audit C301). Only on an invoice that still follows the calendar.
  const { rows: parked } = await tx.query(
    `SELECT DISTINCT ON (l.calendar_event_id, l.component, l.client_id)
            l.*, i.status AS invoice_status, i.invoice_number, ${UPDATABLE_SQL('i')} AS invoice_updatable,
            to_char(l.service_date, 'YYYY-MM-DD') AS service_ymd
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.calendar_event_id = ANY($1::uuid[]) AND l.line_status = 'VOIDED' AND l.is_overridden
        AND l.removed_reason = 'Source calendar event is no longer billable' AND ${UPDATABLE_SQL('i')}
      ORDER BY l.calendar_event_id, l.component, l.client_id, l.removed_at DESC NULLS LAST`, [eventIds]);
  for (const r of parked) {
    const k = claimKey(r.calendar_event_id, r.component, r.client_id);
    if (!map.has(k)) map.set(k, r);
  }
  return map;
}

class DraftBook {
  constructor(tx, orgId, userId, runId, ctx) {
    Object.assign(this, { tx, orgId, userId, runId, ctx });
    this.byKey = new Map();
    this.touched = new Map(); // invoiceId → {created:boolean}
  }

  async forClient(clientId, profile, payer, { from, to, tripId }) {
    const key = `${clientId}|${BP.payerKey(payer)}`;
    if (this.byKey.has(key)) return this.byKey.get(key);
    const pk = BP.payerKey(payer);
    const params = [this.orgId, clientId, pk, from, to];
    // One open draft per client and payer, whatever dates the run covers
    // (owner, 3 Dec 2026): matching by the run's dates split a client across
    // drafts whenever two runs' ranges did not overlap. A trip keeps its own.
    const overlaps = 'period_start <= $5::date AND period_end >= $4::date';
    let tripClause = `AND (trip_id IS NULL OR (${overlaps}))`;
    if (tripId) { params.push(tripId); tripClause = `AND (trip_id = $${params.length} OR trip_id IS NULL) AND ${overlaps}`; }
    const { rows: [existing] } = await this.tx.query(
      `SELECT id FROM invoices
        WHERE organisation_id = $1 AND client_id = $2 AND status IN ('DRAFT','NEEDS_ATTENTION')
          AND (payer_key = $3 OR payer_key = 'MISSING' OR $3 = 'MISSING') ${tripClause}
        ORDER BY (payer_key = $3) DESC, (${overlaps}) DESC, created_at LIMIT 1 FOR UPDATE`, params);
    let invoiceId;
    if (existing) {
      invoiceId = existing.id;
      await this.tx.query(
        `UPDATE invoices SET period_start = LEAST(period_start, $2::date), period_end = GREATEST(period_end, $3::date),
                trip_id = COALESCE(trip_id, $4), run_id = $5, updated_at = NOW() WHERE id = $1`,
        [invoiceId, from, to, tripId || null, this.runId]);
      if (!this.touched.has(invoiceId)) this.touched.set(invoiceId, { created: false });
    } else {
      const number = await Settings.allocateInvoiceNumber(this.tx, this.orgId);
      const issue = S.todayInTz(this.ctx.tz, this.ctx.now);
      // Due 7 days after issue, always (owner, 7 Dec 2026): payment terms no longer move it.
      // Sending it re-issues it that day (invoice-lifecycle stampSendDates).
      const terms = 7;
      const { rows: [inv] } = await this.tx.query(
        `INSERT INTO invoices (organisation_id, invoice_number, run_id, trip_id, client_id, billing_profile_id, payer_key,
            issue_date, due_date, period_start, period_end, status, tax_treatment, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'DRAFT',$12,$13) RETURNING id`,
        [this.orgId, number, this.runId, tripId || null, clientId, profile ? profile.id : null, pk, issue,
          S.addDays(issue, terms), from, to, this.ctx.settings.defaultTaxTreatment, this.userId || null]);
      invoiceId = inv.id;
      this.touched.set(invoiceId, { created: true, number });
      await recordAudit(this.tx, { orgId: this.orgId, actorUserId: this.userId, action: 'invoice.generated',
        entityType: 'invoice', entityId: invoiceId, invoiceId, after: { invoiceNumber: number, clientId, runId: this.runId } });
    }
    this.byKey.set(key, invoiceId);
    return invoiceId;
  }

  touch(invoiceId) { if (!this.touched.has(invoiceId)) this.touched.set(invoiceId, { created: false }); }

  /**
   * One open draft per client and payer (owner, 3 Dec 2026). Drafts made
   * before then were matched by the run's dates, so two runs could each
   * start one for the same client. A touched draft that has such a twin takes
   * its lines (and open issues) and the emptied twin is deleted, audited.
   * Only plain drafts: never a trip draft, one that was finalised, linked
   * to Xero, paid or shared.
   */
  async mergeSplits() {
    for (const invoiceId of [...this.touched.keys()]) {
      if (!this.touched.has(invoiceId)) continue;              // merged away earlier in this pass
      const { rows: [me] } = await this.tx.query(
        `SELECT client_id, payer_key FROM invoices WHERE id = $1 AND trip_id IS NULL AND status IN ('DRAFT','NEEDS_ATTENTION')`, [invoiceId]);
      if (!me || !me.client_id) continue;
      const { rows: twins } = await this.tx.query(
        `SELECT i.id, i.invoice_number, i.total, to_char(i.period_start,'YYYY-MM-DD') AS ps, to_char(i.period_end,'YYYY-MM-DD') AS pe
           FROM invoices i
          WHERE i.organisation_id = $1 AND i.client_id = $2 AND i.payer_key = $3 AND i.trip_id IS NULL
            AND i.status IN ('DRAFT','NEEDS_ATTENTION') AND i.finalised_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM xero_invoice_links x WHERE x.invoice_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id)
            AND NOT EXISTS (SELECT 1 FROM invoice_view_links v WHERE v.invoice_id = i.id)
          ORDER BY i.created_at, i.invoice_number FOR UPDATE`, [this.orgId, me.client_id, me.payer_key]);
      if (twins.length < 2) continue;
      const [keep, ...rest] = twins;
      for (const t of rest) {
        await this.tx.query(`UPDATE invoice_lines SET invoice_id = $2, updated_at = NOW() WHERE invoice_id = $1`, [t.id, keep.id]);
        await this.tx.query(`UPDATE billing_issues SET invoice_id = $2 WHERE invoice_id = $1`, [t.id, keep.id]);
        await this.tx.query(
          `UPDATE invoices SET period_start = LEAST(period_start, $2::date), period_end = GREATEST(period_end, $3::date), updated_at = NOW() WHERE id = $1`,
          [keep.id, t.ps, t.pe]);
        await recordAudit(this.tx, { orgId: this.orgId, actorUserId: this.userId, action: 'invoice.draft_merged', entityType: 'invoice', entityId: t.id,
          invoiceId: keep.id, before: { invoiceNumber: t.invoice_number, total: t.total },
          after: { mergedInto: keep.invoice_number, runId: this.runId }, reason: 'One draft per client and payer' });
        await this.tx.query(`DELETE FROM invoices WHERE id = $1`, [t.id]);
        this.touched.delete(t.id);
        for (const [k, v] of this.byKey) if (v === t.id) this.byKey.set(k, keep.id);
      }
      this.touch(keep.id);
    }
  }
}

/**
 * A recipient item (no payer / no NDIS number) that was dismissed hides it
 * "for now": it comes back on the next update while the client's details are
 * still missing (audit E301). Every run — the live calendar re-price included,
 * whichever clients it read — looks for a draft held for its recipient with no
 * open recipient item, and raises the item again tied to it; a draft whose
 * client has since been filled in stops being held. Never a held draft with
 * nothing to say why. The Dismiss route runs it for the one client too, in the
 * same transaction (fix12 G1-1), so a dismissal never leaves the draft held
 * with no item even until the next update.
 */
async function reraiseDismissedRecipients(tx, orgId, userId, { clientId = null } = {}) {
  const { rows } = await tx.query(
    `SELECT i.id, i.client_id, i.client_name FROM invoices i
      WHERE i.organisation_id = $1 AND i.status = 'NEEDS_ATTENTION' AND i.client_id IS NOT NULL
        AND ($2::text IS NULL OR i.client_id = $2::text)
        AND NOT EXISTS (SELECT 1 FROM billing_issues b WHERE b.organisation_id = i.organisation_id AND b.status = 'OPEN'
                          AND b.issue_type IN ('CLIENT_MISSING_PAYER','NDIS_NUMBER_MISSING')
                          AND (b.invoice_id = i.id OR (b.invoice_id IS NULL AND b.client_id = i.client_id)))
      ORDER BY i.created_at FOR UPDATE OF i`, [orgId, clientId == null ? null : String(clientId)]);
  for (const inv of rows) {
    const p = await BP.getProfile(tx, orgId, inv.client_id);
    const missing = [];
    if (!BP.resolvePayer(p)) missing.push('CLIENT_MISSING_PAYER');
    if (BP.ndisNumberRequired(p) && !(p && p.ndis_number)) missing.push('NDIS_NUMBER_MISSING');
    if (!missing.length) {
      await tx.query(`UPDATE invoices SET status = 'DRAFT', updated_at = NOW() WHERE id = $1 AND status = 'NEEDS_ATTENTION'`, [inv.id]);
      await recordAudit(tx, { orgId, actorUserId: userId || null, action: 'invoice.recipient_from_profile', entityType: 'invoice', entityId: inv.id,
        invoiceId: inv.id, before: { status: 'NEEDS_ATTENTION' }, after: { status: 'DRAFT' }, reason: 'The client\'s billing details are complete' });
      continue;
    }
    const c = new Issues.IssueCollector();
    for (const type of missing) {
      c.raise(type, { clientId: inv.client_id, invoiceId: inv.id, message: issueMessage(type, { client_name: inv.client_name }, p),
        fixTarget: { kind: 'client', clientId: inv.client_id } });
    }
    for (const it of c.list()) await Issues.upsertIssue(tx, orgId, null, it);
  }
}

async function insertLine(tx, orgId, invoiceId, line, extra) {
  const gst = S.gstFor(line.amountCents, extra.taxTreatment);
  const { rows: [r] } = await tx.query(
    `INSERT INTO invoice_lines (invoice_id, organisation_id, component, calendar_event_id, client_id, practitioner_user_id,
        travel_allocation_id, trip_id, trip_allocation_id, rate_card_id, rate_card_version, mmm_zone, service_date,
        item_code, description, duration_minutes, quantity, unit_price, gst_rate, gst_amount, amount, calculation, sort_order,
        splose_activity_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
    [invoiceId, orgId, line.component, extra.eventId || null, extra.clientId || null, extra.practitionerId || null,
      extra.travelAllocationId || null, extra.tripId || null, extra.tripAllocationId || null, line.rateCardId || null,
      line.rateCardVersion ?? null, line.mmm ?? null, line.serviceDate || null, line.itemCode || null,
      line.description.slice(0, 500), line.durationMinutes ?? null, M.qtyToString(line.quantityE4),
      M.fromCents(line.unitCents), gst.rate, M.fromCents(gst.cents), M.fromCents(line.amountCents),
      JSON.stringify(line.calculation || {}), extra.sortOrder || 0, extra.sploseActivityId || null]);
  return r.id;
}

async function updateLine(tx, lineId, line, extra) {
  const gst = S.gstFor(line.amountCents, extra.taxTreatment);
  await tx.query(
    `UPDATE invoice_lines SET travel_allocation_id = $2, rate_card_id = $3, rate_card_version = $4, mmm_zone = $5,
            service_date = $6, item_code = $7, description = $8, duration_minutes = $9, quantity = $10,
            unit_price = $11, gst_rate = $12, gst_amount = $13, amount = $14, calculation = $15,
            practitioner_user_id = $16, sort_order = $17, updated_at = NOW()
      WHERE id = $1`,
    [lineId, extra.travelAllocationId || null, line.rateCardId || null, line.rateCardVersion ?? null, line.mmm ?? null,
      line.serviceDate || null, line.itemCode || null, line.description.slice(0, 500), line.durationMinutes ?? null,
      M.qtyToString(line.quantityE4), M.fromCents(line.unitCents), gst.rate, M.fromCents(gst.cents),
      M.fromCents(line.amountCents), JSON.stringify(line.calculation || {}), extra.practitionerId || null, extra.sortOrder || 0]);
}

/*
 * A hand-edited line is held as edited (owner, 5 Dec 2026): the calendar no
 * longer re-prices it (the 4 Dec 2026 re-price-after-edit rule is retired).
 * Its work leaving the calendar (cancelled, deleted, no longer billable)
 * still takes it off the invoice; the owner can restore it.
 */

/**
 * Write the calendar's version of a claimed line. On a draft it is always
 * written; on a finalised-but-unsent invoice only when something on the line
 * changed — that invoice is then re-totalled and its final PDF made again.
 * Returns true when the line was written.
 */
/**
 * A hand-edited line is held as edited, but it stays on the day its work is
 * on: when the session moved, only the date (and order) follow the calendar —
 * the edited quantity, price and wording stay. Otherwise a run over the week
 * the session left would see a line dated outside its session and take it
 * off (audit C103).
 */
/**
 * Edited wording follows a moved session's date: the old date in it becomes
 * the new one, and the rest stays (audit C202). Whole dates only: "6 Nov 2026"
 * inside "16 Nov 2026" is not it.
 */
function followDateInWords(description, oldYmd, newYmd) {
  if (!oldYmd || !newYmd || oldYmd === newYmd) return description;
  const oldDate = S.displayDate(oldYmd);
  const dateRe = new RegExp(`(^|[^0-9])${oldDate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
  return String(description || '').replace(dateRe, (m, pre) => pre + S.displayDate(newYmd)).slice(0, 500);
}

async function holdEditedLine(tx, book, claim, line, extra) {
  if (claim.invoice_status !== 'READY') book.touch(claim.invoice_id);
  if (!line || !line.serviceDate || claim.service_ymd === line.serviceDate) return false;
  // The client reads the date in the line's wording too (audit C202).
  const description = claim.service_ymd ? followDateInWords(claim.description, claim.service_ymd, line.serviceDate) : claim.description;
  await tx.query(`UPDATE invoice_lines SET service_date = $2::date, sort_order = $3, description = $4, updated_at = NOW() WHERE id = $1`,
    [claim.id, line.serviceDate, extra.sortOrder || 0, description]);
  book.touch(claim.invoice_id);
  return true;
}

/**
 * A line whose wording the owner edited — and nothing else (no quantity, price
 * or item: those hold the whole line, is_overridden) — keeps that wording when
 * the calendar re-prices it (audit C303): quantity and price still follow the
 * calendar, the description does not, and its edit record stays on the line
 * (so Undo still finds it). Returns the line to write.
 */
function descriptionEdited(claim) {
  const o = claim && claim.calculation && Array.isArray(claim.calculation.overrides) ? claim.calculation.overrides : [];
  return o.filter(x => x && x.from && x.to && String(x.from.description ?? '') !== String(x.to.description ?? ''));
}
function keepEditedWording(claim, line) {
  if (claim.is_overridden || !descriptionEdited(claim).length) return line;
  const description = claim.service_ymd && line.serviceDate ? followDateInWords(claim.description, claim.service_ymd, line.serviceDate) : claim.description;
  return { ...line, description, calculation: { ...(line.calculation || {}), overrides: claim.calculation.overrides, descriptionEdited: true } };
}

async function writeClaimLine(tx, book, claim, line, extra) {
  line = keepEditedWording(claim, line);
  if (claim.invoice_status === 'READY') {
    if (!lineChanged(claim, line)) return false;
  }
  book.touch(claim.invoice_id);
  await updateLine(tx, claim.id, line, extra);
  return true;
}

function sortKey(ev, component) {
  const t = Math.floor(new Date(ev.start_time).getTime() / 60000);
  return (t % 100000000) * 10 + ({ SESSION: 1, NF2F: 2, TRAVEL_LABOUR: 3, TRAVEL_KM: 4 }[component] || 5);
}

/**
 * Where a client's non-face-to-face share sits on the invoice: straight after
 * the session it belongs to (the client's latest session at or before the
 * block, else their first one after it), so each session reads
 * session → case noting → travel. With no session in the run it keeps its own time.
 */
function nf2fAnchor(sessions, clientId, block) {
  const t = new Date(block.start_time).getTime();
  let before = null; let after = null;
  for (const s of sessions) {
    if (s.blocked || String(s.ev.client_id) !== String(clientId)) continue;
    const st = new Date(s.ev.start_time).getTime();
    if (st <= t) { if (!before || st > new Date(before.start_time).getTime()) before = s.ev; }
    else if (!after || st < new Date(after.start_time).getTime()) after = s.ev;
  }
  return before || after || block;
}

async function insertAllocation(tx, orgId, runId, s, settings) {
  const a = s.travel.allocation;
  const { rows: [r] } = await tx.query(
    `INSERT INTO travel_billing_allocations (organisation_id, run_id, practitioner_user_id, service_date, calendar_event_id,
        client_id, day_total_minutes, day_total_km, sessions_in_day, directions, allocated_minutes_before_cap, cap_minutes,
        cap_applied, claimable_minutes, travel_rate, labour_amount, allocated_km, vehicle_rate_per_km, vehicle_amount,
        return_payable, mmm_zone, rate_card_id, rate_card_version, legs)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,
    [orgId, runId, s.ev.user_id, s.ev.local_date, s.ev.id, s.ev.client_id, a.dayTotalMinutes, a.dayTotalKm,
      a.sessionsInDay, a.directions, a.allocatedMinutesBeforeCap, a.capMinutes, a.capApplied, a.claimableMinutes,
      M.fromCents(a.travelRateCents), M.fromCents(a.labourCents || 0), a.allocatedKm, M.fromCents(a.vehicleRateCents),
      M.fromCents(a.vehicleCents || 0), a.directions === 2, a.mmm, a.rateCardId, a.rateCardVersion,
      JSON.stringify(s.travel.legs.map(l => ({ id: l.id, kind: l.kind, origin: l.origin, destination: l.destination,
        minutes: l.minutes ?? null, km: l.km ?? null, provider: l.provider || null, included: l.included, reason: l.reason })))]);
  return r.id;
}

/** Recompute totals, practitioner names, recipient snapshot and status for a draft. */
async function refreshDraft(tx, invoiceId, { profile, payer, recipientIssues }) {
  const { rows: lines } = await tx.query(
    `SELECT l.amount, l.gst_amount, l.line_status, u.name AS practitioner_name
       FROM invoice_lines l LEFT JOIN users u ON u.id = l.practitioner_user_id WHERE l.invoice_id = $1`, [invoiceId]);
  const t = S.invoiceTotals(lines);
  const practitioners = [...new Set(lines.filter(l => l.line_status === 'ACTIVE' && l.practitioner_name).map(l => l.practitioner_name))];
  // A finalised, unsent invoice the calendar changed (owner, 5 Dec 2026): it stays
  // Ready with its number and recipient; totals follow, and its old final PDF is
  // kept as history (the caller makes a new one after commit). With no work left
  // on it, it goes back to a draft.
  const { rows: [cur] } = await tx.query(`SELECT status FROM invoices WHERE id = $1`, [invoiceId]);
  if (cur && cur.status === 'READY') {
    const active = lines.some(l => l.line_status === 'ACTIVE');
    await tx.query(
      `UPDATE invoices SET subtotal = $2, gst_total = $3, total = $4, practitioner_names = COALESCE($5, practitioner_names),
              is_stale = FALSE, stale_reason = NULL, source_changed_after_finalise = FALSE,
              status = CASE WHEN $6 THEN 'READY' ELSE 'DRAFT' END,
              finalised_at = CASE WHEN $6 THEN finalised_at END, finalised_by_user_id = CASE WHEN $6 THEN finalised_by_user_id END,
              updated_at = NOW()
        WHERE id = $1 AND status = 'READY'`,
      [invoiceId, M.fromCents(t.subtotalCents), M.fromCents(t.gstCents), M.fromCents(t.totalCents), practitioners.join(', ') || null, active]);
    await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [invoiceId]);
    return { ...t, followedCalendar: active ? 'READY' : 'DRAFT' };
  }
  const status = recipientIssues && recipientIssues.length ? 'NEEDS_ATTENTION' : 'DRAFT';
  await tx.query(
    `UPDATE invoices SET subtotal = $2, gst_total = $3, total = $4, practitioner_names = $5,
            practitioner_user_id = COALESCE((SELECT l.practitioner_user_id FROM invoice_lines l WHERE l.invoice_id = $1
                                              AND l.line_status = 'ACTIVE' AND l.practitioner_user_id IS NOT NULL
                                              GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1), practitioner_user_id),
            status = $6, is_stale = FALSE, stale_reason = NULL,
            client_name = $7, ndis_number = $8, management_type = $9, payer_type = $10, payer_name = $11,
            payer_email = $12, payer_reference = $13, payer_address = $14, payer_key = $15,
            billing_profile_id = COALESCE($16, billing_profile_id), updated_at = NOW()
      WHERE id = $1 AND status IN ('DRAFT','NEEDS_ATTENTION')`,
    [invoiceId, M.fromCents(t.subtotalCents), M.fromCents(t.gstCents), M.fromCents(t.totalCents),
      practitioners.join(', ') || null, status,
      profile ? profile.participant_name : null, profile ? profile.ndis_number : null, profile ? profile.management_type : null,
      payer ? payer.type : null, payer ? payer.name : null, payer ? payer.email : null, payer ? payer.reference : null,
      payer ? payer.address : null, BP.payerKey(payer), profile ? profile.id : null]);
  return t;
}

const REPORT_KINDS = { fca: 'FCA report', 'at-report': 'AT report', 'progress-report': 'Progress report', 'support-letter': 'Support letter' };

const UNCLASSIFIED = {
  report: 'is a report in Splose',
  nf2f: 'is non-face-to-face work in Splose',
  unknown: 'came from Splose and its Splose service could not be read',
};

/** Step 1b: imported Splose blocks that may not bill as a session yet leave the run, with an item saying why. */
async function holdUnclassifiedSploseWork(q, evaluated, splose, issues, { from, to }) {
  const judge = facts => evaluated.filter(item => item.res.state !== 'SKIP')
    .map(item => ({ item, why: SO.holdReason(item.ev, facts) })).filter(h => h.why);
  let held = judge(splose.services ? splose : { services: SB.knownServices() });
  // Not read this run (the invoicing check is off, or the invoice list failed):
  // ask only which service it is, so an ordinary session is never held for it.
  if (['OFF', 'UNAVAILABLE'].includes(splose.status) && held.some(h => h.why === 'unknown')) held = judge(await SB.serviceFacts({ from, to }));
  // Billed before (a draft or a sent invoice has it) and its service merely
  // cannot be read this time (Splose off or down, or a preview, which never
  // reads Splose): left exactly as it is.
  const unsure = held.filter(h => h.why === 'unknown').map(h => h.item.ev.id);
  const billed = new Set();
  if (unsure.length) {
    const { rows } = await q.query(
      `SELECT DISTINCT l.calendar_event_id::text AS id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE l.calendar_event_id = ANY($1::uuid[]) AND l.component = 'SESSION' AND l.line_status = 'ACTIVE' AND i.status <> 'VOID'`, [unsure]);
    for (const r of rows) billed.add(r.id);
  }
  for (const { item, why } of held) {
    const { ev } = item;
    if (why === 'unknown' && billed.has(String(ev.id))) continue;
    item.res = { state: 'SKIP', reason: 'awaiting_block_review' };
    if (item.context) continue;
    const dismissed = ev.review_status === 'dismissed';
    issues.raise('BLOCK_AWAITING_REVIEW', { eventId: ev.id, clientId: ev.client_id || null, practitionerId: ev.user_id, serviceDate: ev.local_date,
      message: `"${ev.title || 'Calendar block'}" on ${S.displayDate(ev.local_date)} ${UNCLASSIFIED[why]}, so it is not billed as a session. `
        + (dismissed ? 'It was dismissed in Blocks to review: to bill it, open the event on the calendar and choose its type; otherwise mark it Not billable.'
          : 'Confirm it in Blocks to review, or open the event on the calendar and choose its type.'),
      fixTarget: { kind: dismissed ? 'event' : 'block_review', eventId: ev.id, date: ev.local_date } });
  }
}

/** Step 1e: hold one side of each likely duplicate and raise it. */
async function holdLikelyDuplicates(q, orgId, nf2fParts, { tz, now, issues, skip }) {
  if (!nf2fParts.length) return;
  const dates = nf2fParts.map(n => n.block.local_date).sort();
  // Every settled report / non-face-to-face block of those therapists on those
  // days, whatever this run is limited to: the other half may be outside it.
  const { rows: blocks } = await q.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.splose_id, e.custom_metadata,
            COALESCE(e.created_by_source, e.source) AS origin,
            to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $5)::date, 'YYYY-MM-DD') AS local_date
       FROM events e JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN billing_event_decisions d ON d.event_id = e.id
       LEFT JOIN event_billing_timers t ON t.event_id = e.id
      WHERE u.organisation_id = $1 AND e.user_id = ANY($2::uuid[]) AND COALESCE(e.is_deleted, FALSE) = FALSE
        AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $5)::date BETWEEN $3::date AND $4::date
        AND e.custom_metadata->'booking'->>'group' IN ('report', 'nf2f')
        AND LOWER(COALESCE(e.status, '')) <> 'cancelled' AND (e.end_time AT TIME ZONE 'UTC') <= $6::timestamptz
        AND COALESCE(ceb.attendance, '') NOT IN ('CANCELLED', 'NOT_BILLABLE', 'DID_NOT_ATTEND')
        AND COALESCE(d.decision, '') <> 'NOT_BILLABLE' AND COALESCE(t.resolution, '') <> 'DID_NOT_HAPPEN'
        AND ${HELD_FOR_REVIEW}`,
    [orgId, [...new Set(nf2fParts.map(n => String(n.block.user_id)))], dates[0], dates[dates.length - 1], tz, now]);
  if (!blocks.some(SO.fromSplose)) return;
  const { rows: sent } = await q.query(
    `SELECT l.calendar_event_id::text AS id, l.client_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.calendar_event_id = ANY($1::uuid[]) AND l.component = 'NF2F' AND l.line_status = 'ACTIVE'
        AND i.status <> 'VOID' AND NOT ${UPDATABLE_SQL('i')}`, [blocks.map(b => b.id)]);
  for (const dup of SO.findDuplicates(blocks, new Set(sent.map(r => `${r.id}|${r.client_id}`)))) {
    const at = nf2fParts.findIndex(n => String(n.block.id) === String(dup.held.id) && String(n.part.clientId) === dup.clientId);
    if (at < 0) continue;   // not this run's work, or nothing to bill for it
    const [n] = nf2fParts.splice(at, 1);
    skip('likely_duplicate');
    const o = dup.others[0], day = S.displayDate(n.block.local_date);
    const what = b => `"${b.title || 'Calendar block'}"`;
    issues.raise('LIKELY_DUPLICATE', { eventId: n.block.id, clientId: dup.clientId, practitionerId: n.block.user_id, serviceDate: n.block.local_date,
      message: `${what(n.block)} on ${day} for ${n.part.clientName || 'the client'} looks like the same work as ${what(o)}, `
        + (dup.heldIsImported ? 'which is booked in the portal. The one made in Splose is not billed until you say.'
          : 'which was made in Splose and is on an invoice that has gone out. The portal one is not billed until you say.'),
      fixTarget: { kind: 'duplicate', eventId: n.block.id, clientId: dup.clientId, clientName: n.part.clientName || null, date: n.block.local_date,
        minutes: Math.round(n.part.seconds / 60), severalClients: SO.clientsOf(n.block).length > 1, otherTitle: o.title || null,
        otherStart: new Date(o.start_time).toISOString(), otherEventId: o.id,
        pairs: dup.others.map(x => (dup.heldIsImported ? { importedId: n.block.id, otherId: x.id } : { importedId: x.id, otherId: n.block.id })) } });
  }
}

async function collectReportBlocks(q, orgId, opts, { tz, now, splose, issues, nf2fParts, eventScoped, notYet = [], skippedBlocks = [] }) {
  const params = [orgId, opts.from, opts.to, tz];
  const where = [
    'u.organisation_id = $1',
    `((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,
    'COALESCE(e.is_deleted, FALSE) = FALSE',
    `e.custom_metadata->'booking'->>'group' = 'report'`,
    `e.custom_metadata->'booking'->>'clientId' IS NOT NULL`,
    HELD_FOR_REVIEW,
  ];
  if (opts.practitionerIds && opts.practitionerIds.length) { params.push(opts.practitionerIds); where.push(`e.user_id = ANY($${params.length}::uuid[])`); }
  if (opts.eventIds && opts.eventIds.length) { params.push(opts.eventIds); where.push(`e.id = ANY($${params.length}::uuid[])`); }
  const { rows } = await q.query(
    `SELECT e.id, e.user_id, e.title, e.start_time, e.end_time, e.status, e.custom_metadata,
            to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date,
            COALESCE(tp.display_name, u.name) AS practitioner_name, ceb.attendance, d.decision,
            cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source
       FROM events e JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id
       LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN billing_event_decisions d ON d.event_id = e.id
      WHERE ${where.join(' AND ')} ORDER BY e.start_time`, params);
  for (const b of rows) {
    const bk = b.custom_metadata.booking || {};
    const clientId = String(bk.clientId);
    if (opts.clientIds && opts.clientIds.length && !opts.clientIds.includes(clientId)) continue;
    if (String(b.status || '').toLowerCase() === 'cancelled' || ['CANCELLED', 'NOT_BILLABLE', 'DID_NOT_ATTEND'].includes(b.attendance)) { skippedBlocks.push({ block: b, group: 'report', reason: 'cancelled' }); continue; }
    if (new Date(b.end_time) > now) { notYet.push({ block: b, group: 'report' }); continue; }
    // The portal bills every report block with a client (owner, 4 Dec 2026): a
    // report is billable work, so it bills without being asked about. Only an
    // explicit "Not billable" (or a cancelled block) keeps it off an invoice.
    if (b.decision === 'NOT_BILLABLE') { skippedBlocks.push({ block: b, group: 'report', reason: 'not_billable' }); continue; }
    const label = REPORT_KINDS[bk.kind] || 'Report writing';
    const secs = NF.blockSeconds(b);
    // Billed like non-face-to-face work: the block's length, at the MM1 session rate.
    nf2fParts.push({ ev: { ...b, client_id: clientId, client_name: bk.clientName || null }, block: b,
      part: { clientId, clientName: bk.clientName || null, seconds: secs, percent: 100 }, timed: secs,
      alloc: { nonBillablePercent: 0 }, clientsOnBlock: 1, activity: label,
      // Every report (FCA, AT, progress report, support letter) bills under the
      // NDIA-requested-report claim, _RR (owner, 1 Dec 2026).
      claimType: 'NDIA_REPORT' });
  }
}

const CASE_NOTE_WINDOW_DAYS = 7;
const plusDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

async function checkCaseNotes(q, orgId, sessions, issues, { tz, practitionerIds }) {
  const billable = sessions.filter(s => !s.blocked && s.ev.client_id && s.ev.local_date);
  if (!billable.length) return;
  const dates = billable.map(s => s.ev.local_date).sort();
  const params = [orgId, dates[0], plusDays(dates[dates.length - 1], CASE_NOTE_WINDOW_DAYS), tz];
  let extra = '';
  if (practitionerIds && practitionerIds.length) { params.push(practitionerIds); extra = ` AND e.user_id = ANY($${params.length}::uuid[])`; }
  const { rows: blocks } = await q.query(
    `SELECT e.id, e.custom_metadata, to_char(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS local_date
       FROM events e JOIN users u ON u.id = e.user_id
      WHERE u.organisation_id = $1 AND COALESCE(e.is_deleted, FALSE) = FALSE
        AND e.custom_metadata->'booking'->>'group' = 'nf2f' AND e.custom_metadata->'booking'->>'kind' = 'case-noting'
        AND LOWER(COALESCE(e.status, '')) <> 'cancelled'
        AND NOT EXISTS (SELECT 1 FROM calendar_event_billing cb WHERE cb.event_id = e.id AND cb.attendance IN ('CANCELLED','NOT_BILLABLE','DID_NOT_ATTEND'))
        AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date` + extra, params);
  const noted = new Map(); // clientId → [local dates of case-noting blocks]
  for (const b of blocks) {
    for (const c of NF.blockClients(b)) {
      const k = String(c.clientId);
      if (!noted.has(k)) noted.set(k, []);
      noted.get(k).push(b.local_date);
    }
  }
  const { rows: manual } = await q.query(
    `SELECT calculation->>'caseNoteFor' AS event_id FROM invoice_lines
      WHERE organisation_id = $1 AND line_status = 'ACTIVE' AND calculation->>'caseNoteFor' = ANY($2::text[])`,
    [orgId, billable.map(s => String(s.ev.id))]);
  const manualFor = new Set(manual.map(r => r.event_id));
  // "Leave it off" (dismissed) is remembered: the warning is not raised again for that session.
  const { rows: dismissed } = await q.query(
    `SELECT DISTINCT calendar_event_id::text AS event_id FROM billing_issues
      WHERE organisation_id = $1 AND issue_type = 'CASE_NOTE_MISSING' AND status = 'DISMISSED' AND calendar_event_id = ANY($2::uuid[])`,
    [orgId, billable.map(s => s.ev.id)]);
  for (const r of dismissed) manualFor.add(r.event_id);
  // A session already on a finalised invoice is settled: nothing to add to it.
  const { rows: settled } = await q.query(
    `SELECT DISTINCT l.calendar_event_id::text AS event_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.organisation_id = $1 AND l.component = 'SESSION' AND l.line_status = 'ACTIVE'
        AND i.status NOT IN ('DRAFT','NEEDS_ATTENTION','VOID') AND l.calendar_event_id = ANY($2::uuid[])`,
    [orgId, billable.map(s => s.ev.id)]);
  for (const r of settled) manualFor.add(r.event_id);
  for (const s of billable) {
    const ev = s.ev;
    if (manualFor.has(String(ev.id))) continue;
    const end = plusDays(ev.local_date, CASE_NOTE_WINDOW_DAYS);
    if ((noted.get(String(ev.client_id)) || []).some(d => d >= ev.local_date && d <= end)) continue;
    issues.raise('CASE_NOTE_MISSING', { eventId: ev.id, clientId: ev.client_id, practitionerId: ev.user_id, serviceDate: ev.local_date,
      message: `${ev.client_name || 'Client'}'s session on ${S.displayDate(ev.local_date)} has no case noting in the calendar. Book a case-noting block on the calendar, or choose No case noting.`,
      fixTarget: { kind: 'case_note', eventId: ev.id, clientId: ev.client_id, date: ev.local_date } });
  }
}

/**
 * Run invoicing.
 * @param {object} opts
 * @param {string} opts.orgId
 * @param {string} opts.userId
 * @param {string} opts.from  YYYY-MM-DD
 * @param {string} opts.to    YYYY-MM-DD
 * @param {string[]} [opts.practitionerIds]
 * @param {string[]} [opts.clientIds]      restrict (regenerate one invoice)
 * @param {string}   [opts.kind]           NORMAL | TRIP | REISSUE
 * @param {object}   [opts.trip]           trip row (trip runs)
 * @param {Function} [opts.extraPhase]     async (tx, ctx) → extra lines (trip costs)
 * @param {Date}     [opts.now]
 */
/**
 * The lines a run plans for one billable (non-blocked) session: the session
 * line, plus its travel lines. runInvoicing and the snapshot both use this,
 * so the snapshot's hours are the invoice's quantities by construction.
 */
function sessionPlannedLines(s, settings) {
  const ev = s.ev;
  const planned = [S.buildSessionLine({ serviceDate: ev.local_date, minutes: s.res.minutes, rate: s.rate, mmm: s.mmm,
    sessionLabel: S.sessionKindLabel(ev, settings.sessionDescription), telehealth: s.res.telehealth, mmmSnapshot: s.mmmSnapshot, cancellation: !!s.res.cancellation, noShow: !!s.res.noShow })];
  // Travel is billed only with a face-to-face session — never an online one,
  // and never with a charged cancellation (travel there is the owner's call).
  if (s.travel && s.travel.allocation && !s.res.online && !s.res.cancellation) {
    planned.push(...S.buildTravelLines({ serviceDate: ev.local_date, allocation: s.travel.allocation, rate: s.rate,
      practitionerName: ev.practitioner_name, legs: s.travel.legs }));
  }
  return withEi(planned, s.ei || eiDecision(ev, ev.client_id, s.profile, ev.local_date), isEarlyIntervention(ev));
}

/** The one NF2F (or report, claimType NDIA_REPORT) line for a client's share of a block. */
function nf2fPlannedLine(n) {
  const line = S.buildNf2fLine({ serviceDate: n.block.local_date, seconds: n.part.seconds, rate: n.rate, mmm: n.mmm,
    activity: n.activity, sharePercent: n.part.percent, timedSeconds: n.timed, clientsOnBlock: n.clientsOnBlock,
    nonBillablePercent: n.alloc.nonBillablePercent, mmmSnapshot: n.mmmSnapshot, claimType: n.claimType });
  return withEi([line], n.ei || eiDecision(n.block, n.part.clientId, n.profile, n.block.local_date), isEarlyIntervention(n.block))[0];
}

/**
 * prepare() as a pure preview: dryRun (no Splose, no maps calls) inside a
 * transaction that is always rolled back, so nothing it touches persists
 * (stub profiles, timer auto-stop, default rate card, settings row).
 */
async function previewPlan(orgId, opts, q = defaultPool) {
  const c = await q.connect();
  try {
    await c.query('BEGIN');
    return await prepare(c, orgId, { ...opts, dryRun: true, progress: null });
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    c.release();
  }
}

/*
 * What a run saves is true at the moment it saves. If the calendar, a client's
 * details, the rates or anything else it read has changed since (run-inputs.js),
 * it saves nothing and works everything out again from the newer values. If that
 * keeps happening it gives up with a message: background runs come back by
 * themselves, a person can press again. A change landing in the instant of the
 * save itself is seen just after it, and the run is done again on top.
 */
const RUN_ATTEMPTS = 4;
class ChangedDuringRun extends Error {
  constructor(parts, saved = false) {
    super(saved ? 'The drafts were saved, but the calendar or billing details changed again as they were, so some may already be out of date. Try again in a moment.'
      : 'The calendar or billing details kept changing while the invoices were being worked out, so nothing was saved. Try again in a moment.');
    Object.assign(this, { status: 409, code: 'CHANGED_DURING_RUN', parts });
  }
}

/** `given`: the run's options, or (a trip's run) a function reading them afresh for each try. */
async function runInvoicing(given) {
  let swept = null, saved = null;
  for (let attempt = 1; ; attempt++) {
    try {
      const out = await runOnce(typeof given === 'function' ? await given() : given);
      const late = out.changedAtCommit || [];
      delete out.changedAtCommit;
      if (saved) {
        // What an earlier try of this run already saved is this run's doing too.
        out.summary.invoicesCreated += saved.invoicesCreated;
        out.summary.invoicesUpdated = Math.max(out.summary.invoicesUpdated, saved.invoicesUpdated);
        out.summary.invoiceIds = [...new Set([...(saved.invoiceIds || []), ...(out.summary.invoiceIds || [])])];
      }
      if (late.length) { swept = swept || out.summary.sweptBeforeStart || null; saved = out.summary; throw new ChangedDuringRun(late, true); }
      // Work an earlier try took off invoices (it is saved on its own) is still this run's doing.
      if (swept && out.summary && !out.summary.sweptBeforeStart) out.summary.sweptBeforeStart = swept;
      return out;
    } catch (e) {
      // Two saves that each held what the other needed: the database undid this one whole, so it is safe to redo.
      if (e && e.code === '40P01' && attempt < RUN_ATTEMPTS) continue;
      if (!(e instanceof ChangedDuringRun)) throw saved ? Object.assign(e, { summary: saved }) : e;   // what an earlier try saved stands
      swept = swept || e.swept || null;
      console.warn(`invoicing: ${e.parts.join(', ')} changed during a run; ${attempt < RUN_ATTEMPTS ? 'working it out again' : 'gave up'}`);
      if (attempt >= RUN_ATTEMPTS) throw saved ? Object.assign(new ChangedDuringRun(e.parts, true), { summary: saved }) : e;
      await new Promise(res => setTimeout(res, 150 * attempt)); // a drag or a burst of saves settles
    }
  }
}

async function runOnce(opts) {
  const q = opts.pool || defaultPool;
  const { orgId, from, to } = opts;
  if (!validRange(from, to)) throw Object.assign(new Error('from/to must be YYYY-MM-DD with from <= to'), { status: 400 });
  // "Invoicing starts from" (owner, 7 Dec 2026; billing/invoicing-start.js): every
  // path runs through here, so work dated before it is never drafted, re-priced
  // or flagged — the range starts on that day, and a range wholly before it does nothing.
  const Start = require('./invoicing-start');
  let startsFrom = await Start.get(q, orgId);
  let read = null;
  if (!startsFrom || to >= startsFrom) {
    // A new practice's defaults are made before the stamp, or making them would look like an edit.
    await Settings.ensureSettings(q, orgId);
    await RC.ensureDefaultRateCard(q, orgId);
    read = { scope: { from, to, practitionerIds: opts.practitionerIds } };
    read.stamp = await RunInputs.stamp(q, orgId, read.scope);
    startsFrom = await Start.get(q, orgId);   // as of the stamp
  }
  // Work that is now dated before it (a session moved there on the calendar)
  // comes off unsent invoices first — whichever range this run covers (G4-1).
  const sweptBeforeStart = startsFrom ? await Start.sweepBeforeStart({ pool: q, orgId, userId: opts.userId, date: startsFrom }) : null;
  if (startsFrom && to < startsFrom) {
    const r = beforeStartResult(startsFrom, from, to);
    if (sweptBeforeStart) r.summary.sweptBeforeStart = sweptBeforeStart;
    return r;
  }
  if (startsFrom && from < startsFrom) opts = { ...opts, from: startsFrom, requestedFrom: from };
  const plan = await prepare(q, orgId, opts);
  if (opts.requestedFrom) plan.summary.invoicingStartsFrom = startsFrom;
  if (sweptBeforeStart) plan.summary.sweptBeforeStart = sweptBeforeStart;
  if (opts.preparePhase) await opts.preparePhase(q, plan);
  plan.read = read;
  try { return await inOrgTurn(orgId, () => saveRun(q, opts, plan)); }
  catch (e) { if (e instanceof ChangedDuringRun) e.swept = sweptBeforeStart; throw e; }
}

/** A run whose whole range is before the invoicing start date: nothing read, nothing written. */
function beforeStartResult(startsFrom, from, to) {
  return { runId: null, beforeInvoicingStart: true,
    summary: { eventsExamined: 0, skipped: {}, sessionsIncluded: 0, nf2fIncluded: 0, travelAllocations: 0,
      alreadyInvoiced: 0, excludedByOwner: 0, invoicesCreated: 0, invoicesUpdated: 0,
      itemsNeedAttention: 0, linesAdded: 0, linesUpdated: 0, totalCents: 0,
      sploseActivitiesIncluded: 0, invoicedInSplose: 0, splose: null, invoiceIds: [],
      invoicingStartsFrom: startsFrom, beforeInvoicingStart: true, requested: { from, to } } };
}

/** The past days this run priced for the first time keep the travel it billed (migration 116). */
async function freezeTravel(tx, opts, plan) {
  for (const d of plan.dayPlans || []) {
    if (!d.toFreeze) continue;
    const stored = await require('./calendar-travel-minutes').freezeLegs(tx, d.userId, d.date, d.toFreeze, plan.now, plan.newLegs = plan.newLegs || []);
    if (!stored) continue;
    await recordAudit(tx, { orgId: opts.orgId, actorUserId: opts.userId || null, action: 'travel.day_frozen', entityType: 'travel_day',
      entityId: `${d.userId}|${d.date}`, after: { legs: d.toFreeze.map(l => ({ origin: l.origin, destination: l.destination, minutes: l.minutes, km: l.km })) },
      reason: 'Past day priced for the first time: travel the calendar never recorded is frozen at the route lookup' });
  }
}

async function saveRun(q, opts, plan) {
  const { orgId, userId, from, to } = opts;
  const { settings, sessions, nf2f, activities, issues, summary, profiles } = plan;
  const tx = await q.connect();
  const changed = async (c) => (plan.read ? RunInputs.changedSinceRead(c, orgId, plan.read.scope, plan.read.stamp, plan.profiles) : []);
  const stillTrue = async () => {
    const parts = await changed(tx);
    if (parts.length) throw new ChangedDuringRun(parts);
  };
  try {
    if (opts.progress) opts.progress('Saving drafts');
    await tx.query('BEGIN');
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('opal-invoicing:' || $1::text))`, [orgId]);
    // Every invoice this save may change is held before its lines are read, the way
    // a person's edit holds it (invoice-lifecycle lockInvoice): their edit is either
    // already there to be respected, or waits and lands on top. Never lost between.
    await tx.query(`SELECT i.id FROM invoices i WHERE i.organisation_id = $1 AND ${UPDATABLE_SQL('i')} ORDER BY i.id FOR UPDATE OF i`, [orgId]);
    await stillTrue();
    await freezeTravel(tx, opts, plan);
    await Issues.closeRetired(tx, orgId);   // retired checks (3 Dec 2026) leave Needs attention
    const { rows: [run] } = await tx.query(
      `INSERT INTO invoice_runs (organisation_id, kind, trip_id, period_start, period_end, practitioner_user_id, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [orgId, opts.kind || 'NORMAL', opts.trip ? opts.trip.id : null, from, to,
        opts.practitionerIds && opts.practitionerIds.length === 1 ? opts.practitionerIds[0] : null, userId || null]);
    const runId = run.id;
    const book = new DraftBook(tx, orgId, userId, runId, plan);
    // Interim: work Splose has issued an invoice for leaves an open draft, saying
    // which Splose invoice has it — every line of that session (its travel too),
    // or that client's share of a case-noting / report block. Hand-edited lines
    // stay (and are flagged below if finalised); nothing sent is touched.
    for (const m of plan.splose.matches || []) {
      const { rows: gone } = await tx.query(
        `UPDATE invoice_lines l SET line_status = 'VOIDED', removed_reason = $3, removed_at = NOW(), updated_at = NOW()
           FROM invoices i
          WHERE i.id = l.invoice_id AND i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
            AND l.calendar_event_id = $2 AND l.line_status = 'ACTIVE' AND l.is_overridden IS NOT TRUE
            AND ($4::text IS NULL OR l.client_id = $4::text)
        RETURNING l.invoice_id, l.id, l.component, l.amount`, [orgId, m.eventId, `Invoiced in Splose (${m.number})`, m.clientId]);
      for (const d of gone) {
        book.touch(d.invoice_id);
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: d.id,
          invoiceId: d.invoice_id, before: { component: d.component, amount: d.amount }, reason: `Invoiced in Splose (${m.number})` });
      }
    }

    const claims = await loadClaims(tx, [...new Set(sessions.map(s => s.ev.id).concat(nf2f.map(n => n.block.id)))]);
    const alreadyCounted = new Set();
    const clientRecipient = new Map(); // clientId → {profile, payer, recipientIssues}

    for (const s of sessions) {
      if (s.blocked) continue;
      const ev = s.ev;
      clientRecipient.set(ev.client_id, { profile: s.profile, payer: s.payer, recipientIssues: s.recipientIssues });
      const planned = sessionPlannedLines(s, settings);
      let allocationId = null;
      let sessionCounted = false;
      // A session's travel goes on the invoice its session line is on while that
      // invoice still follows the calendar — a finalised, unsent one included —
      // never on a separate new draft beside it (audit C201).
      const sessionClaim = claims.get(`${ev.id}|SESSION`);
      let sessionInvoiceId = sessionClaim && sessionClaim.line_status === 'ACTIVE' && isUpdatable(sessionClaim) ? sessionClaim.invoice_id : null;
      const plannedComponents = new Set(planned.map(l => l.component));
      for (const line of planned) {
        const claim = claims.get(`${ev.id}|${line.component}`);
        const extra = { eventId: ev.id, clientId: ev.client_id, practitionerId: ev.user_id, taxTreatment: settings.defaultTaxTreatment,
          tripId: opts.trip ? opts.trip.id : null, sortOrder: sortKey(ev, line.component) };
        if (line.component !== 'SESSION' && !allocationId && (!claim || isUpdatable(claim))) {
          allocationId = await insertAllocation(tx, orgId, runId, s, settings);
          summary.travelAllocations++;
        }
        extra.travelAllocationId = line.component === 'SESSION' ? null : allocationId;
        const who = { eventId: ev.id, clientId: ev.client_id, clientName: ev.client_name, practitionerId: ev.user_id, serviceDate: ev.local_date };
        if (claim) {
          if (!isUpdatable(claim)) {
            if (!alreadyCounted.has(ev.id)) { alreadyCounted.add(ev.id); summary.alreadyInvoiced++; }
            flagLockedLine(issues, claim, line, who); // a sent line is never changed, only flagged
            continue;
          }
          if (claim.line_status === 'REMOVED') { summary.excludedByOwner++; continue; }
          if (claim.line_status === 'VOIDED') {   // an edited line parked while its session was not billable (audit C301)
            await tx.query(`UPDATE invoice_lines SET line_status = 'ACTIVE', removed_reason = NULL, removed_at = NULL, updated_at = NOW() WHERE id = $1`, [claim.id]);
            claim.line_status = 'ACTIVE';
            if (line.component === 'SESSION') sessionInvoiceId = claim.invoice_id;
            book.touch(claim.invoice_id);
            await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_restored', entityType: 'invoice_line', entityId: claim.id,
              invoiceId: claim.invoice_id, after: { component: claim.component, quantity: claim.quantity, amount: claim.amount },
              reason: 'The session bills again; the edited line comes back as edited' });
          }
          if (claim.is_overridden) { await holdEditedLine(tx, book, claim, line, extra); continue; }   // held as edited
          if (await writeClaimLine(tx, book, claim, line, extra)) summary.linesUpdated++;
        } else {
          let invoiceId = line.component !== 'SESSION' ? sessionInvoiceId : null;
          if (invoiceId) book.touch(invoiceId);
          else invoiceId = await book.forClient(ev.client_id, s.profile, s.payer, { from, to, tripId: opts.trip ? opts.trip.id : null });
          if (line.component === 'SESSION') sessionInvoiceId = invoiceId;
          await insertLine(tx, orgId, invoiceId, line, extra);
          summary.linesAdded++;
        }
        if (line.component === 'SESSION' && !sessionCounted) { summary.sessionsIncluded++; sessionCounted = true; }
      }
      // A travel component this run no longer produces (e.g. the day's route now has no km) leaves a draft.
      // (Only when this run could judge travel: a computed day, or a session now marked telehealth.)
      const travelWho = { eventId: ev.id, clientId: ev.client_id, clientName: ev.client_name, practitionerId: ev.user_id, serviceDate: ev.local_date };
      if (s.travel || s.res.online) {
        for (const comp of ['TRAVEL_LABOUR', 'TRAVEL_KM']) {
          const claim = claims.get(`${ev.id}|${comp}`);
          if (claim && !plannedComponents.has(comp) && !s.travelByTrip && !isUpdatable(claim)) {
            flagLockedLine(issues, claim, null, travelWho); // sent: flagged, never changed
          }
          // On an invoice that follows the calendar it leaves, edited or not (owner, 4–5 Dec 2026).
          if (claim && !plannedComponents.has(comp) && isUpdatable(claim)
              && claim.line_status === 'ACTIVE') {
            await tx.query(`UPDATE invoice_lines SET line_status = 'VOIDED', removed_reason = $2, removed_at = NOW(), updated_at = NOW() WHERE id = $1`,
              [claim.id, 'Recalculation produced no claimable amount for this component']);
            book.touch(claim.invoice_id);
          }
        }
      }
      // The day's route could not be worked out this run: draft travel lines
      // from an earlier run are kept as they are (no notice — owner, 3 Dec 2026)
      // — but only travel for the day the session is still on. A session moved
      // onto a day whose travel waits has no travel on its old day any more:
      // that line leaves the invoice, and the new day's travel is billed once
      // the day can be routed (audit C101).
      if (!s.travel && !s.res.online && !s.travelByTrip) {
        for (const comp of ['TRAVEL_LABOUR', 'TRAVEL_KM']) {
          const claim = claims.get(`${ev.id}|${comp}`);
          if (!claim || claim.line_status !== 'ACTIVE' || claim.service_ymd === ev.local_date) continue;
          if (!isUpdatable(claim)) { flagLockedLine(issues, claim, null, travelWho); continue; }
          const reason = `Session moved to ${S.displayDate(ev.local_date)}; that day's travel is billed once the day can be routed`;
          await tx.query(`UPDATE invoice_lines SET line_status = 'VOIDED', removed_reason = $2, removed_at = NOW(), updated_at = NOW() WHERE id = $1`,
            [claim.id, reason]);
          book.touch(claim.invoice_id);
          await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: claim.id,
            invoiceId: claim.invoice_id, before: { component: comp, amount: claim.amount, serviceDate: claim.service_ymd }, reason });
        }
      }
    }

    // Non-face-to-face: one line per client share, claimed per block per client.
    for (const n of nf2f) {
      if (n.blocked) continue;
      const clientId = n.part.clientId;
      clientRecipient.set(clientId, { profile: n.profile, payer: n.payer, recipientIssues: n.recipientIssues });
      const line = nf2fPlannedLine(n);
      const claim = claims.get(claimKey(n.block.id, 'NF2F', clientId));
      const extra = { eventId: n.block.id, clientId, practitionerId: n.block.user_id, taxTreatment: settings.defaultTaxTreatment,
        tripId: null, sortOrder: sortKey(nf2fAnchor(sessions, clientId, n.block), 'NF2F') };
      const nfWho = { eventId: n.block.id, clientId, clientName: n.part.clientName, practitionerId: n.block.user_id, serviceDate: n.block.local_date };
      if (claim) {
        if (!isUpdatable(claim)) { summary.alreadyInvoiced++; flagLockedLine(issues, claim, line, nfWho); continue; }
        if (claim.line_status === 'REMOVED') { summary.excludedByOwner++; continue; }
        if (claim.is_overridden) { await holdEditedLine(tx, book, claim, line, extra); continue; }   // held as edited
        if (await writeClaimLine(tx, book, claim, line, extra)) summary.linesUpdated++;
      } else {
        const invoiceId = await book.forClient(clientId, n.profile, n.payer, { from, to, tripId: null });
        await insertLine(tx, orgId, invoiceId, line, extra);
        summary.linesAdded++;
      }
      summary.nf2fIncluded++;
    }

    // Draft NF2F lines whose block / client share no longer bills (timer reset,
    // client removed, block cancelled or deleted) leave the draft.
    const nf2fKeep = nf2f.map(n => `${n.block.id}|${n.part.clientId}`);
    const nfParams = [orgId, from, to, nf2fKeep];
    let nfScope = '';
    if (opts.practitionerIds && opts.practitionerIds.length) { nfParams.push(opts.practitionerIds); nfScope += ` AND l.practitioner_user_id = ANY($${nfParams.length}::uuid[])`; }
    if (opts.clientIds && opts.clientIds.length) { nfParams.push(opts.clientIds); nfScope += ` AND l.client_id = ANY($${nfParams.length}::text[])`; }
    if (opts.eventIds && opts.eventIds.length) { nfParams.push(opts.eventIds); nfScope += ` AND l.calendar_event_id = ANY($${nfParams.length}::uuid[])`; }
    const { rows: nfDropped } = await tx.query(
      `UPDATE invoice_lines l SET line_status = 'VOIDED', removed_reason = 'Non-face-to-face time no longer billable for this client',
              removed_at = NOW(), updated_at = NOW()
         FROM invoices i
        WHERE i.id = l.invoice_id AND i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
          AND l.line_status = 'ACTIVE' AND l.component = 'NF2F'
          AND l.service_date BETWEEN $2::date AND $3::date
          AND NOT ((l.calendar_event_id::text || '|' || l.client_id) = ANY($4::text[]))${nfScope}
      RETURNING l.invoice_id, l.id, l.amount`, nfParams);
    for (const d of nfDropped) {
      book.touch(d.invoice_id);
      await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: d.id,
        invoiceId: d.invoice_id, before: { component: 'NF2F', amount: d.amount }, reason: 'Non-face-to-face time no longer billable for this client' });
    }
    // Sent/finalised lines the sweep above may not touch: flagged instead.
    const { rows: nfLocked } = await tx.query(
      `SELECT l.*, i.status AS invoice_status, i.invoice_number, to_char(l.service_date,'YYYY-MM-DD') AS sd, bp.participant_name AS client_name
         FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
         LEFT JOIN billing_profiles bp ON bp.organisation_id = l.organisation_id AND bp.client_id = l.client_id
        WHERE i.organisation_id = $1 AND l.line_status = 'ACTIVE' AND l.component = 'NF2F' AND l.calendar_event_id IS NOT NULL
          AND i.status IN ('READY','SENT','PART_PAID','PAID') AND NOT ${UPDATABLE_SQL('i')}
          AND l.service_date BETWEEN $2::date AND $3::date
          AND NOT ((l.calendar_event_id::text || '|' || l.client_id) = ANY($4::text[]))${nfScope}`, nfParams);
    for (const c of nfLocked) {
      flagLockedLine(issues, c, null, { eventId: c.calendar_event_id, clientId: c.client_id, clientName: c.client_name,
        practitionerId: c.practitioner_user_id, serviceDate: c.sd });
    }

    // A case-noting block booked after a quick-fix case-noting line: the calendar's
    // block is billed, the typed-in line steps aside (never both).
    for (const n of nf2f) {
      if (n.blocked || n.activity !== NF2F_ACTIVITY['case-noting']) continue;
      const { rows: replaced } = await tx.query(
        `UPDATE invoice_lines l SET line_status = 'REMOVED', removed_reason = 'Replaced by the calendar case-noting block', removed_at = NOW(), updated_at = NOW()
           FROM invoices i, invoice_lines s
          WHERE i.id = l.invoice_id AND i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
            AND l.line_status = 'ACTIVE' AND l.client_id = $2 AND l.calculation->>'method' = 'case_note'
            AND s.calendar_event_id::text = l.calculation->>'caseNoteFor' AND s.component = 'SESSION'
            AND s.service_date BETWEEN $3::date - 7 AND $3::date
        RETURNING l.invoice_id, l.id, l.amount`, [orgId, n.part.clientId, n.block.local_date]);
      for (const d of replaced) {
        book.touch(d.invoice_id);
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: d.id,
          invoiceId: d.invoice_id, before: { component: 'MANUAL', amount: d.amount }, reason: 'Replaced by the calendar case-noting block' });
      }
    }

    // Splose support activities: one line each, claimed by the Splose activity id.
    const actIds = [...new Set(activities.map(a => a.id).concat(plan.splose.invoicedActivityIds))];
    const actClaims = new Map();
    if (actIds.length) {
      const { rows } = await tx.query(
        `SELECT l.*, i.status AS invoice_status, i.invoice_number, ${UPDATABLE_SQL('i')} AS invoice_updatable
           FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.organisation_id = $1 AND l.splose_activity_id = ANY($2::text[]) AND l.line_status IN ('ACTIVE','REMOVED')`, [orgId, actIds]);
      for (const r of rows) actClaims.set(r.splose_activity_id, r);
    }
    for (const a of activities) {
      if (a.blocked) continue;
      clientRecipient.set(a.clientId, { profile: a.profile, payer: a.payer, recipientIssues: a.recipientIssues });
      const line = S.buildSploseActivityLine({ serviceDate: a.date, minutes: a.minutes, rate: a.rate, mmm: a.mmm,
        // Splose's own code only when it is the MM1 item; otherwise the MM1 rule's code (billed at MM1).
        itemCode: a.activity.itemCode && SB.baseItemCode(a.activity.itemCode) === a.rate.rule.sessionItemCode ? a.activity.itemCode : null,
        serviceTitle: a.serviceTitle, sploseActivityId: a.id,
        splosePricing: a.activity.pricing ?? null, mmmSnapshot: a.mmmSnapshot });
      const claim = actClaims.get(a.id);
      const extra = { clientId: a.clientId, practitionerId: a.practitioner.userId, taxTreatment: settings.defaultTaxTreatment,
        tripId: null, sortOrder: sortKey({ start_time: a.activity.start }, 'SPLOSE_ACTIVITY'), sploseActivityId: a.id };
      if (claim) {
        if (!isUpdatable(claim)) { summary.alreadyInvoiced++; continue; }
        if (claim.line_status === 'REMOVED') { summary.excludedByOwner++; continue; }
        if (claim.is_overridden) { if (claim.invoice_status !== 'READY') book.touch(claim.invoice_id); continue; }
        if (await writeClaimLine(tx, book, claim, line, extra)) summary.linesUpdated++;
      } else {
        const invoiceId = await book.forClient(a.clientId, a.profile, a.payer, { from, to, tripId: null });
        await insertLine(tx, orgId, invoiceId, line, extra);
        summary.linesAdded++;
      }
      summary.sploseActivitiesIncluded++;
    }
    // Draft activity lines whose activity no longer bills (invoiced in Splose, do-not-invoice, deleted, moved) leave the draft.
    // Only when this run read Splose completely; otherwise nothing is judged.
    if (plan.splose.activitiesJudged) {
      const keep = activities.map(a => a.id);
      const aParams = [orgId, from, to, keep];
      let aScope = '';
      if (opts.practitionerIds && opts.practitionerIds.length) { aParams.push(opts.practitionerIds); aScope += ` AND l.practitioner_user_id = ANY($${aParams.length}::uuid[])`; }
      if (opts.clientIds && opts.clientIds.length) { aParams.push(opts.clientIds); aScope += ` AND l.client_id = ANY($${aParams.length}::text[])`; }
      const { rows: aDropped } = await tx.query(
        `UPDATE invoice_lines l SET line_status = 'VOIDED', removed_reason = 'Splose support activity no longer billable here',
                removed_at = NOW(), updated_at = NOW()
           FROM invoices i
          WHERE i.id = l.invoice_id AND i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
            AND l.line_status = 'ACTIVE' AND l.component = 'SPLOSE_ACTIVITY' AND l.is_overridden IS NOT TRUE
            AND l.service_date BETWEEN $2::date AND $3::date
            AND NOT (l.splose_activity_id = ANY($4::text[]))${aScope}
        RETURNING l.invoice_id, l.id, l.amount`, aParams);
      for (const d of aDropped) {
        book.touch(d.invoice_id);
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: d.id,
          invoiceId: d.invoice_id, before: { component: 'SPLOSE_ACTIVITY', amount: d.amount }, reason: 'Splose support activity no longer billable here' });
      }
    }

    // Work Splose has invoiced that is also on a finalised Opal invoice: billed twice. Flag it; never rewrite either.
    const doubleClaims = [];
    if (plan.splose.invoicedEventIds.length) {
      const { rows } = await tx.query(
        `SELECT l.invoice_id, l.client_id, l.service_date, l.calendar_event_id::text AS source_id, i.invoice_number
           FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
          WHERE l.calendar_event_id = ANY($1::uuid[]) AND l.line_status = 'ACTIVE' AND i.status <> 'VOID' AND NOT ${UPDATABLE_SQL('i')}`,
        [plan.splose.invoicedEventIds]);
      doubleClaims.push(...rows);
    }
    for (const id of plan.splose.invoicedActivityIds) {
      const c = actClaims.get(id);
      if (c && c.line_status === 'ACTIVE' && !isUpdatable(c) && c.invoice_status !== 'VOID') {
        doubleClaims.push({ invoice_id: c.invoice_id, client_id: c.client_id, service_date: c.service_date, source_id: id, invoice_number: c.invoice_number });
      }
    }
    for (const d of doubleClaims) {
      issues.raise('SPLOSE_DOUBLE_BILLED', { clientId: d.client_id, invoiceId: d.invoice_id, serviceDate: ymd(d.service_date), extraKey: d.source_id,
        message: `Work on ${S.displayDate(ymd(d.service_date))} is on Opal invoice ${d.invoice_number} and has also been invoiced in Splose. Void one of them.`,
        fixTarget: { kind: 'invoice', invoiceId: d.invoice_id } });
    }

    // Draft lines whose source event is no longer billable (cancelled, not billable, deleted, not yet started) leave the draft.
    // A line is judged by the date its event is on NOW: a session moved out of
    // this range is the business of the run that covers its new date (which
    // updates, holds or removes its line), and a line left on a date in another
    // range is judged here when its event moved into this one (audit C102/C103).
    const billableIds = sessions.filter(s => !s.blocked).map(s => s.ev.id);
    const blockedIds = sessions.filter(s => s.blocked).map(s => s.ev.id);
    const dropParams = [orgId, from, to, billableIds.concat(blockedIds)];
    let dropScope = '';
    if (opts.practitionerIds && opts.practitionerIds.length) { dropParams.push(opts.practitionerIds); dropScope += ` AND l.practitioner_user_id = ANY($${dropParams.length}::uuid[])`; }
    if (opts.clientIds && opts.clientIds.length) { dropParams.push(opts.clientIds); dropScope += ` AND l.client_id = ANY($${dropParams.length}::text[])`; }
    const { rows: dropped } = await tx.query(
      `UPDATE invoice_lines l SET line_status = 'VOIDED', removed_reason = 'Source calendar event is no longer billable',
              removed_at = NOW(), updated_at = NOW()
         FROM invoices i
        WHERE i.id = l.invoice_id AND i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
          AND l.line_status = 'ACTIVE' AND l.component IN ('SESSION','TRAVEL_LABOUR','TRAVEL_KM')
          AND COALESCE((SELECT ((ev.start_time AT TIME ZONE 'UTC') AT TIME ZONE $${dropParams.length + 1})::date FROM events ev
                         WHERE ev.id = l.calendar_event_id AND COALESCE(ev.is_deleted, FALSE) = FALSE),
                       l.service_date) BETWEEN $2::date AND $3::date
          AND (l.calendar_event_id IS NULL OR NOT (l.calendar_event_id = ANY($4::uuid[])))${dropScope}
      RETURNING l.invoice_id, l.id, l.component, l.amount`, [...dropParams, plan.tz]);
    for (const d of dropped) {
      book.touch(d.invoice_id);
      await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: d.id,
        invoiceId: d.invoice_id, before: { component: d.component, amount: d.amount }, reason: 'Source calendar event is no longer billable' });
    }
    // Sent lines whose event no longer bills: flagged, never changed.
    if (!opts.eventIds || !opts.eventIds.length) {
      const { rows: locked } = await tx.query(
        `SELECT l.*, i.status AS invoice_status, i.invoice_number, to_char(l.service_date,'YYYY-MM-DD') AS sd, bp.participant_name AS client_name
           FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
           LEFT JOIN billing_profiles bp ON bp.organisation_id = l.organisation_id AND bp.client_id = l.client_id
          WHERE i.organisation_id = $1 AND l.line_status = 'ACTIVE' AND l.component IN ('SESSION','TRAVEL_LABOUR','TRAVEL_KM')
            AND i.status IN ('READY','SENT','PART_PAID','PAID') AND NOT ${UPDATABLE_SQL('i')}
            AND l.service_date BETWEEN $2::date AND $3::date
            AND l.calendar_event_id IS NOT NULL AND NOT (l.calendar_event_id = ANY($4::uuid[]))${dropScope}`, dropParams);
      for (const c of locked) {
        flagLockedLine(issues, c, null, { eventId: c.calendar_event_id, clientId: c.client_id, clientName: c.client_name,
          practitionerId: c.practitioner_user_id, serviceDate: c.sd });
      }
    }

    // Extra phase (trip costs) runs inside the same transaction.
    if (opts.extraPhase) await opts.extraPhase(tx, { runId, book, plan, summary, clientRecipient, profiles });

    // Totals, status and recipient snapshot for every touched draft.
    // Who a draft is addressed to: this run's answer for the client, else their profile now.
    const recipientOf = async (clientId) => {
      const known = clientRecipient.get(clientId);
      if (known) return known;
      const p = profiles.get(clientId) || await BP.getProfile(tx, orgId, clientId);
      const recipientIssues = [];
      if (!BP.resolvePayer(p)) recipientIssues.push('CLIENT_MISSING_PAYER');
      if (BP.ndisNumberRequired(p) && !(p && p.ndis_number)) recipientIssues.push('NDIS_NUMBER_MISSING');
      return { profile: p, payer: BP.resolvePayer(p), recipientIssues };
    };
    const refinal = [];   // finalised, unsent invoices the calendar changed: a new final PDF after commit
    await book.mergeSplits();
    for (const [invoiceId, info] of book.touched) {
      // The stated service period always covers every line on it: a session moved
      // to a date outside it widens it, never sits outside it (audit C3).
      await tx.query(
        `UPDATE invoices i SET period_start = LEAST(i.period_start, x.lo), period_end = GREATEST(i.period_end, x.hi)
           FROM (SELECT MIN(service_date) AS lo, MAX(service_date) AS hi FROM invoice_lines WHERE invoice_id = $1 AND line_status = 'ACTIVE') x
          WHERE i.id = $1 AND x.lo IS NOT NULL AND (x.lo < i.period_start OR x.hi > i.period_end)
            AND i.status IN ('DRAFT','NEEDS_ATTENTION','READY')`, [invoiceId]);
      const { rows: [inv] } = await tx.query(`SELECT client_id, total FROM invoices WHERE id = $1`, [invoiceId]);
      const rec = await recipientOf(inv.client_id);
      const before = M.toCents(inv.total);
      const t = await refreshDraft(tx, invoiceId, rec);
      if (t.followedCalendar === 'READY') refinal.push(invoiceId);
      if (t.followedCalendar) {
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.followed_calendar', entityType: 'invoice', entityId: invoiceId,
          invoiceId, before: { status: 'READY', total: M.fromCents(before) }, after: { status: t.followedCalendar, total: M.fromCents(t.totalCents), runId },
          reason: t.followedCalendar === 'READY' ? 'Finalised but not sent: updated from the calendar; final PDF made again'
            : 'Finalised but not sent: none of its calendar work bills any more, so it is a draft again' });
      }
      if (info.created) summary.invoicesCreated++;
      else summary.invoicesUpdated++;
      summary.totalCents += t.totalCents;
      if (!info.created && before !== t.totalCents) {
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.recalculated', entityType: 'invoice', entityId: invoiceId,
          invoiceId, before: { total: M.fromCents(before) }, after: { total: M.fromCents(t.totalCents), runId } });
      }
    }

    // Link recipient issues to the invoices they hold up.
    const invoiceByClient = new Map();
    for (const [key, invoiceId] of book.byKey) invoiceByClient.set(key.split('|')[0], invoiceId);
    // A recipient item for a client whose open draft this run did not touch still
    // points at that draft, so its card offers "Go to invoice" (audit B4, 6 Dec 2026).
    for (const it of issues.list()) {
      if (!RECIPIENT_ISSUES.has(it.type) || !it.clientId || invoiceByClient.has(it.clientId)) continue;
      const { rows: [d] } = await tx.query(
        `SELECT id FROM invoices WHERE organisation_id = $1 AND client_id = $2 AND status IN ('DRAFT','NEEDS_ATTENTION') AND trip_id IS NULL
          ORDER BY created_at LIMIT 1`, [orgId, it.clientId]);
      if (d) invoiceByClient.set(it.clientId, d.id);
    }
    // An item about a session already on an invoice that follows the calendar — an
    // open draft, or a finalised one not sent yet (audit E102) — (its location or
    // client was removed after it was drafted, its zone is unknown…) holds that
    // invoice: the line stays as it was, and the item is tied to it (audit B3).
    const heldByEvent = new Map();
    for (const s of sessions) {
      if (!s.blocked) continue;
      const c = claims.get(`${s.ev.id}|SESSION`);
      if (c && c.line_status === 'ACTIVE' && isUpdatable(c)) heldByEvent.set(s.ev.id, c.invoice_id);
    }
    // This run has judged every held session (its line stays, held by the item
    // tied to its draft), so the draft is no longer "changed since calculated":
    // re-total it, which clears that notice, or Update from calendar could never
    // clear it (audit B202). A finalised one is not re-made for this.
    const heldDrafts = [...new Set(heldByEvent.values())].filter(id => !book.touched.has(id));
    if (heldDrafts.length) {
      const { rows: stale } = await tx.query(
        `SELECT i.id, i.client_id, i.total FROM invoices i WHERE i.id = ANY($1::uuid[]) AND i.status IN ('DRAFT','NEEDS_ATTENTION') AND i.is_stale`, [heldDrafts]);
      for (const d of stale) {
        await refreshDraft(tx, d.id, await recipientOf(d.client_id));
        summary.invoicesUpdated++;
      }
    }
    for (const it of issues.list()) {
      if (RECIPIENT_ISSUES.has(it.type) && invoiceByClient.has(it.clientId)) it.invoiceId = invoiceByClient.get(it.clientId);
      if (!it.invoiceId && it.eventId && heldByEvent.has(it.eventId)) it.invoiceId = heldByEvent.get(it.eventId);
      await Issues.upsertIssue(tx, orgId, runId, it, { from, to, practitionerIds: opts.practitionerIds, timezone: plan.tz,
        onlyClientIds: opts.clientIds && opts.clientIds.length ? opts.clientIds : null });
    }
    await Issues.resolveStale(tx, orgId, {
      runId, from, to, practitionerIds: opts.practitionerIds, tripId: opts.trip ? opts.trip.id : null,
      onlyClientIds: opts.clientIds && opts.clientIds.length ? opts.clientIds : null,
      raisedKeys: issues.list().map(i => i.dedupeKey), clientIds: [...new Set(sessions.map(s => s.ev.client_id).concat(nf2f.map(n => n.part.clientId), activities.map(a => a.clientId)).filter(Boolean))],
    });
    await reraiseDismissedRecipients(tx, orgId, userId);
    // No-shows and cancelled-session travel an owner must approve (31 Dec 2026).
    const approvals = await require('./owner-approval').sync(tx, orgId, { runId });
    // Voided invoices whose work this run put back on a draft: their item updates or closes (audit A101).
    await require('./voided-redraft').sync(tx, orgId, { userId });
    summary.itemsNeedAttention = issues.list().concat(approvals).filter(i => i.severity === 'BLOCKING').length;
    summary.warnings = issues.list().filter(i => i.severity === 'WARNING').length;
    summary.total = M.fromCents(summary.totalCents);
    summary.invoiceIds = [...book.touched.keys()];

    await tx.query(`UPDATE invoice_runs SET status = 'COMPLETED', summary = $2, completed_at = NOW() WHERE id = $1`,
      [runId, JSON.stringify(summary)]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice_run.created', entityType: 'invoice_run', entityId: runId,
      after: { kind: opts.kind || 'NORMAL', from, to, practitionerIds: opts.practitionerIds || 'all',
        invoicesCreated: summary.invoicesCreated, invoicesUpdated: summary.invoicesUpdated, total: summary.total } });
    // Once more: an edit that landed while this was being written.
    await stillTrue();
    await tx.query('COMMIT');
    // And one that landed between that look and the commit: everything committed
    // before this run is visible now, so nothing slips between the two (runInvoicing
    // works it out again). An edit after this is simply made after the run.
    const changedAtCommit = await changed(tx).catch(() => ['(could not be checked)']);
    // A drive time typed in then: the older one this save fixed for the day must not
    // outlive it. Undone, so working it out again bills (and fixes) what was typed.
    if (changedAtCommit.includes('typed_routes') && (plan.newLegs || []).length) {
      await require('./calendar-travel-minutes').unfreezeLegs(tx, plan.newLegs);
    }
    summary.refinalised = await remakeFinalPdfs(q, orgId, userId, refinal);
    return { runId, summary, changedAtCommit };
  } catch (err) {
    await tx.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    tx.release();
  }
}

/**
 * A new final PDF for each finalised, unsent invoice the run just updated.
 * After the commit (rendering is slow); a failure leaves the invoice Ready
 * without a final PDF, and the next view/send makes one (lifecycle.currentPdf
 * → ensureFinalPdf). Never fails the run.
 */
async function remakeFinalPdfs(q, orgId, userId, invoiceIds) {
  if (!invoiceIds.length) return 0;
  const Life = require('./invoice-lifecycle');
  let n = 0;
  for (const id of invoiceIds) {
    try { if (await Life.ensureFinalPdf({ pool: q, orgId, userId, invoiceId: id })) n++; }
    catch (e) { console.error('invoicing: final PDF not remade after a calendar change:', e && e.message); }
  }
  return n;
}

module.exports = {
  ChangedDuringRun,
  addressIsPlaceable,
  UPDATABLE_SQL, isUpdatable, lineChanged,
  pricedZone, isEarlyIntervention, eiDecision, addressKey, runInvoicing, reraiseDismissedRecipients, prepare, previewPlan, sessionPlannedLines, nf2fPlannedLine, loadCandidateEvents, opalActivityIds, refreshDraft, insertLine, issueMessage, sessionZone, clientZone, ymd, validRange };
