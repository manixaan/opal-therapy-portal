'use strict';

/**
 * CALENDAR FINALISATION (migration 128) — a practitioner checks their own
 * calendar for a date range and submits the billable hours, by client, for the
 * owner to invoice.
 *
 * What counts as billable is invoicing's own answer (previewPlan, the dry run
 * the Snapshot uses), so the two never disagree about a session. A round holds
 * only the difference from what the practitioner last submitted:
 *
 *   NEW      billable, never submitted (or submitted, removed, and back)
 *   CHANGED  submitted before with a different length or date
 *   REMOVED  submitted before, no longer billable work in this range
 *
 * seconds − previous_seconds summed over every round is always the current
 * total, so a re-submission never counts the same time twice.
 *
 * Work already on an invoice that has gone out is left out when the invoice
 * says the same thing, and flagged `alreadyInvoiced` when it does not: that is
 * a correction for the owner. This file never writes to an invoice.
 *
 * Travel is not included. Its split depends on the whole day and on route
 * look-ups, so it can move without the practitioner changing anything;
 * invoicing works it out from the calendar as before.
 */

const crypto = require('crypto');
const { pool: defaultPool } = require('../database');
const IG = require('./invoice-generation');
const S = require('./session-billing');
const Settings = require('./billing-settings');
const Start = require('./invoicing-start');
const { recordAudit } = require('./billing-audit');

const MAX_DAYS = 93;
const DAY_MS = 86400000;
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const mondayOf = ymd => addDays(ymd, -((new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7));
const later = (a, b) => (a && b ? (a > b ? a : b) : a || b);
const bad = (status, message, code) => Object.assign(new Error(message), { status, code });
const keyOf = x => `${x.eventId}|${x.clientId}|${x.kind}`;

function checkRange(from, to) {
  if (!S.isYmd(from) || !S.isYmd(to)) throw bad(400, 'Choose a valid date or date range');
  if (from > to) throw bad(400, 'The end date is before the start date');
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS >= MAX_DAYS) throw bad(400, `Choose at most ${MAX_DAYS} days`);
}

/**
 * PURE — a prepared plan → this practitioner's billable work, and what is not ready.
 * A session held only by a billing detail the owner fixes (zone, rate, payer)
 * is still work done, so it counts; one the practitioner must fix does not.
 */
function workFromPlan(plan, userId) {
  const mine = id => String(id) === String(userId);
  const items = [], held = new Map();
  const hold = (id, date, clientName, reason) => { if (id && !held.has(String(id))) held.set(String(id), { eventId: id, date, clientName: clientName || null, reason }); };
  for (const s of plan.sessions) {
    if (!mine(s.ev.user_id)) continue;
    if (s.res.state === 'ISSUE') { hold(s.ev.id, s.ev.local_date, s.ev.client_name, s.res.issues[0]); continue; }
    items.push({ eventId: s.ev.id, clientId: String(s.ev.client_id), clientName: s.ev.client_name || null, kind: 'SESSION',
      date: s.ev.local_date, seconds: s.res.minutes * 60 });
  }
  for (const n of plan.nf2f) {
    if (!mine(n.block.user_id)) continue;
    items.push({ eventId: n.block.id, clientId: String(n.part.clientId), clientName: n.part.clientName || null,
      kind: n.claimType === 'NDIA_REPORT' ? 'REPORT' : 'NF2F', date: n.block.local_date, seconds: Math.round(n.part.seconds) });
  }
  for (const { ev, reason } of plan.skippedEvents || []) {
    if (mine(ev.user_id) && reason === 'awaiting_completion') hold(ev.id, ev.local_date, ev.client_name, 'AWAITING_COMPLETION');
  }
  for (const i of plan.issues.list()) {
    if (mine(i.practitionerId) && ['BLOCK_AWAITING_REVIEW', 'LIKELY_DUPLICATE', 'NF2F_UNTIMED', 'NF2F_TIMER_RUNNING'].includes(i.type)) hold(i.eventId, i.serviceDate, null, i.type);
  }
  const notOver = (plan.skippedEvents || []).filter(x => mine(x.ev.user_id) && x.reason === 'not_yet_delivered').length
    + (plan.notYet || []).filter(x => mine(x.block.user_id)).length;
  return { items: items.filter(i => i.seconds > 0), held: [...held.values()], notOver };
}

/** Hours on an invoice are kept to 4 dp, so compare at that precision. */
const sameHours = (line, seconds) => line.overridden || Math.abs(line.quantity - seconds / 3600) < 0.00011;

/**
 * PURE — this round: what differs from the last submission.
 * @param work    workFromPlan()
 * @param ledger  Map key → the newest submitted item { …, date, seconds, change }
 * @param sent    Map key → { quantity, date, overridden } on an invoice that has gone out
 */
function diffWork(work, ledger, sent, { from, to }) {
  const out = [], seen = new Set();
  let unchanged = 0, alreadyInvoiced = 0;
  for (const w of work.items) {
    const key = keyOf(w);
    seen.add(key);
    const line = sent.get(key) || null;
    let prev = ledger.get(key) || null;
    if (prev && prev.change === 'REMOVED') prev = null;
    if (prev && prev.seconds === w.seconds && prev.date === w.date) { unchanged++; continue; }
    if (line && line.date === w.date && sameHours(line, w.seconds)) { alreadyInvoiced++; continue; }
    // Invoiced before it was ever finalised, and different now: what was invoiced is the baseline.
    const base = prev || (line ? { seconds: Math.round(line.quantity * 3600), date: line.date } : null);
    out.push({ ...w, change: base ? 'CHANGED' : 'NEW', previousSeconds: base ? base.seconds : 0,
      previousDate: base ? base.date : null, alreadyInvoiced: !!line });
  }
  const held = new Set(work.held.map(h => String(h.eventId)));
  for (const [key, p] of ledger) {
    if (seen.has(key) || p.change === 'REMOVED' || p.date < from || p.date > to || held.has(String(p.eventId))) continue;
    out.push({ eventId: p.eventId, clientId: p.clientId, clientName: p.clientName, kind: p.kind, date: p.date, seconds: 0,
      change: 'REMOVED', previousSeconds: p.seconds, previousDate: p.date, alreadyInvoiced: sent.has(key) });
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || String(a.clientName || '').localeCompare(String(b.clientName || '')) || keyOf(a).localeCompare(keyOf(b)));
  return { items: out, unchanged, alreadyInvoiced };
}

const hours = seconds => (seconds / 3600).toFixed(2);

/** PURE — items → net hours by client, corrections to invoices already sent kept apart. */
function summarise(items) {
  const by = new Map();
  const blank = () => ({ seconds: 0, correctionSeconds: 0, new: 0, changed: 0, removed: 0, corrections: 0 });
  const total = blank();
  for (const i of items) {
    if (!by.has(i.clientId)) by.set(i.clientId, { clientId: i.clientId, clientName: i.clientName || null, ...blank() });
    const c = by.get(i.clientId);
    if (!c.clientName && i.clientName) c.clientName = i.clientName;
    for (const t of [c, total]) {
      t[i.alreadyInvoiced ? 'correctionSeconds' : 'seconds'] += i.seconds - i.previousSeconds;
      if (i.alreadyInvoiced) t.corrections++;
      t[i.change.toLowerCase()]++;
    }
  }
  const show = t => ({ ...t, hours: hours(t.seconds), correctionHours: hours(t.correctionSeconds) });
  return { clients: [...by.values()].map(show).sort((a, b) => String(a.clientName || '').localeCompare(String(b.clientName || ''))), total: show(total) };
}

/** What was reviewed, as a fingerprint: submitting anything else is refused. */
function tokenFor(from, to, items) {
  return crypto.createHash('sha256').update(JSON.stringify([from, to, items.map(i =>
    [i.eventId, i.clientId, i.kind, i.change, i.date, i.seconds, i.previousDate, i.previousSeconds, i.alreadyInvoiced])])).digest('hex');
}

async function loadLedger(q, orgId, userId) {
  const { rows } = await q.query(
    `SELECT DISTINCT ON (i.event_id, i.client_id, i.kind)
            i.event_id, i.client_id, i.client_name, i.kind, i.change_type, i.seconds, to_char(i.service_date, 'YYYY-MM-DD') AS date
       FROM billing_finalisation_items i JOIN billing_finalisations f ON f.id = i.finalisation_id
      WHERE f.organisation_id = $1 AND f.practitioner_user_id = $2
      ORDER BY i.event_id, i.client_id, i.kind, f.seq DESC`, [orgId, userId]);
  return new Map(rows.map(r => {
    const x = { eventId: r.event_id, clientId: r.client_id, clientName: r.client_name, kind: r.kind, change: r.change_type, seconds: r.seconds, date: r.date };
    return [keyOf(x), x];
  }));
}

/** Live lines for these events on invoices that have gone out (an unsent one still follows the calendar). */
async function loadSent(q, orgId, eventIds) {
  if (!eventIds.length) return new Map();
  const { rows } = await q.query(
    `SELECT l.calendar_event_id, l.client_id, l.component, l.calculation->>'claimType' AS claim_type,
            l.quantity, l.is_overridden, to_char(l.service_date, 'YYYY-MM-DD') AS date
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE i.organisation_id = $1 AND l.calendar_event_id = ANY($2::uuid[]) AND l.line_status = 'ACTIVE'
        AND l.component IN ('SESSION', 'NF2F') AND i.status <> 'VOID' AND NOT billing_invoice_follows_calendar(i.id)`, [orgId, eventIds]);
  const out = new Map();
  for (const r of rows) {
    const v = { quantity: Number(r.quantity), date: r.date, overridden: r.is_overridden };
    const kind = r.component === 'SESSION' ? 'SESSION' : r.claim_type === 'NDIA_REPORT' ? 'REPORT' : 'NF2F';
    out.set(keyOf({ eventId: r.calendar_event_id, clientId: r.client_id, kind }), v);
  }
  return out;
}

/** The range with anything before "Invoicing starts from" taken off (that work was invoiced in Splose). */
async function clamp(q, orgId, from) { return later(from, await Start.get(q, orgId)); }

async function readWork(pool, { orgId, userId, from, to, now }) {
  const plan = await IG.previewPlan(orgId, { from, to, practitionerIds: [userId], now }, pool);
  return workFromPlan(plan, userId);
}

async function compare(q, { orgId, userId, from, to }, work) {
  const ledger = await loadLedger(q, orgId, userId);
  const ids = new Set(work.items.map(i => i.eventId));
  for (const p of ledger.values()) if (p.date >= from && p.date <= to) ids.add(p.eventId);
  return diffWork(work, ledger, await loadSent(q, orgId, [...ids]), { from, to });
}

/** The checkpoint: what would be submitted for this range. Writes nothing. */
async function preview({ pool = defaultPool, orgId, userId, from, to, now = new Date() }) {
  checkRange(from, to);
  const start = await clamp(pool, orgId, from);
  if (start > to) return { from, to, startsFrom: start, items: [], ...summarise([]), held: [], notOver: 0, unchanged: 0, alreadyInvoiced: 0, token: tokenFor(from, to, []) };
  const work = await readWork(pool, { orgId, userId, from: start, to, now });
  const d = await compare(pool, { orgId, userId, from: start, to }, work);
  return { from, to, startsFrom: start > from ? start : null, items: d.items, ...summarise(d.items), held: work.held, notOver: work.notOver,
    unchanged: d.unchanged, alreadyInvoiced: d.alreadyInvoiced, token: tokenFor(from, to, d.items) };
}

/** Submit exactly what was reviewed (its token). One round at a time per practitioner. */
async function submit({ pool = defaultPool, orgId, userId, from, to, token, now = new Date() }) {
  checkRange(from, to);
  const start = await clamp(pool, orgId, from);
  // Read before the lock: the plan takes its own connection.
  const work = start > to ? { items: [], held: [] } : await readWork(pool, { orgId, userId, from: start, to, now });
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('billing_finalisation'), hashtext($1))`, [String(userId)]);
    const { items } = await compare(tx, { orgId, userId, from: start, to }, work);
    if (!items.length) throw bad(409, 'There is nothing new to finalize for these dates.', 'NOTHING_TO_FINALISE');
    if (tokenFor(from, to, items) !== token) throw bad(409, 'Your calendar changed since you reviewed it. Check the updated summary, then submit.', 'CHANGED_SINCE_REVIEW');
    const { rows: [f] } = await tx.query(
      `INSERT INTO billing_finalisations (organisation_id, practitioner_user_id, practitioner_name, period_from, period_to)
       SELECT u.organisation_id, u.id, COALESCE(tp.display_name, u.name, u.email), $3, $4
         FROM users u LEFT JOIN therapist_profiles tp ON tp.user_id = u.id WHERE u.id = $2 AND u.organisation_id = $1
       LIMIT 1 RETURNING id, submitted_at`, [orgId, userId, from, to]);
    if (!f) throw bad(403, 'Your account is not linked to this practice');
    await tx.query(
      `INSERT INTO billing_finalisation_items (finalisation_id, organisation_id, event_id, client_id, client_name, kind, change_type,
              service_date, seconds, previous_seconds, previous_service_date, already_invoiced)
       SELECT $1, $2, x."eventId", x."clientId", x."clientName", x.kind, x.change, x.date, x.seconds, x."previousSeconds", x."previousDate", x."alreadyInvoiced"
         FROM jsonb_to_recordset($3::jsonb) AS x("eventId" uuid, "clientId" text, "clientName" text, kind text, change text, date date,
              seconds int, "previousSeconds" int, "previousDate" date, "alreadyInvoiced" boolean)`, [f.id, orgId, JSON.stringify(items)]);
    const sum = summarise(items);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'finalisation.submitted', entityType: 'finalisation', entityId: f.id,
      after: { from, to, hours: sum.total.hours, correctionHours: sum.total.correctionHours, new: sum.total.new, changed: sum.total.changed, removed: sum.total.removed } });
    await tx.query('COMMIT');
    return { id: f.id, submittedAt: f.submitted_at, from, to, ...sum };
  } catch (e) {
    await tx.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { tx.release(); }
}

/** Finished weeks (Monday–Sunday) that still hold work to finalise. */
async function status({ pool = defaultPool, orgId, userId, now = new Date() }) {
  const st = await Settings.ensureSettings(pool, orgId);
  const { rows: [r] } = await pool.query(`SELECT to_char(finalisation_warns_from, 'YYYY-MM-DD') AS d FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  const thisMonday = mondayOf(S.todayInTz(st.timezone, now));
  const to = addDays(thisMonday, -1);
  const from = await clamp(pool, orgId, later((r && r.d) || thisMonday, addDays(to, 1 - MAX_DAYS)));
  const weeks = new Map();
  if (from <= to) {
    const work = await readWork(pool, { orgId, userId, from, to, now });
    for (const i of (await compare(pool, { orgId, userId, from, to }, work)).items) {
      const m = mondayOf(i.date);
      if (!weeks.has(m)) weeks.set(m, { from: m, to: addDays(m, 6), items: 0 });
      weeks.get(m).items++;
    }
  }
  return { overdue: weeks.size > 0, weeks: [...weeks.values()].sort((a, b) => a.from.localeCompare(b.from)) };
}

const ITEM_COLS = `json_agg(json_build_object('eventId', x.event_id, 'clientId', x.client_id, 'clientName', x.client_name, 'kind', x.kind, 'change', x.change_type,
  'date', to_char(x.service_date, 'YYYY-MM-DD'), 'seconds', x.seconds, 'previousSeconds', x.previous_seconds,
  'previousDate', to_char(x.previous_service_date, 'YYYY-MM-DD'), 'alreadyInvoiced', x.already_invoiced) ORDER BY x.service_date, x.client_name, x.id)`;

/** Rounds, newest first. `userId` limits to one practitioner's own. */
async function list(q, orgId, { userId = null, from = null, to = null, limit = 50, offset = 0 } = {}) {
  const { rows } = await q.query(
    `SELECT f.id, f.practitioner_user_id, COALESCE(tp.display_name, u.name, f.practitioner_name) AS practitioner_name, f.submitted_at,
            to_char(f.period_from, 'YYYY-MM-DD') AS period_from, to_char(f.period_to, 'YYYY-MM-DD') AS period_to,
            (SELECT ${ITEM_COLS} FROM billing_finalisation_items x WHERE x.finalisation_id = f.id) AS items,
            COUNT(*) OVER()::int AS total
       FROM billing_finalisations f LEFT JOIN users u ON u.id = f.practitioner_user_id LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
      WHERE f.organisation_id = $1 AND ($2::uuid IS NULL OR f.practitioner_user_id = $2)
        AND ($3::date IS NULL OR f.period_to >= $3) AND ($4::date IS NULL OR f.period_from <= $4)
      ORDER BY f.seq DESC LIMIT $5 OFFSET $6`, [orgId, userId, from, to, limit, offset]);
  return { total: rows.length ? rows[0].total : 0, finalisations: rows.map(r => ({ id: r.id, practitionerId: r.practitioner_user_id, practitionerName: r.practitioner_name,
    submittedAt: r.submitted_at, from: r.period_from, to: r.period_to, ...summarise(r.items || []) })) };
}

/** One round for the owner, each item with the invoice its work is on now. */
async function detail(q, orgId, id) {
  const { rows: [f] } = await q.query(
    `SELECT f.id, f.practitioner_user_id, f.practitioner_name, f.submitted_at, to_char(f.period_from, 'YYYY-MM-DD') AS period_from,
            to_char(f.period_to, 'YYYY-MM-DD') AS period_to, (SELECT ${ITEM_COLS} FROM billing_finalisation_items x WHERE x.finalisation_id = f.id) AS items
       FROM billing_finalisations f WHERE f.id = $1 AND f.organisation_id = $2`, [id, orgId]);
  if (!f) return null;
  const items = f.items || [];
  const { rows: lines } = await q.query(
    `SELECT DISTINCT ON (l.calendar_event_id, l.client_id, l.component) l.calendar_event_id, l.client_id, l.component, i.id, i.invoice_number, i.status
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE i.organisation_id = $1 AND l.calendar_event_id = ANY($2::uuid[]) AND l.line_status = 'ACTIVE' AND i.status <> 'VOID'
      ORDER BY l.calendar_event_id, l.client_id, l.component, i.created_at DESC`, [orgId, [...new Set(items.map(i => i.eventId))]]);
  const on = new Map(lines.map(l => [`${l.calendar_event_id}|${l.client_id}|${l.component}`, { id: l.id, number: l.invoice_number, status: l.status }]));
  return { id: f.id, practitionerId: f.practitioner_user_id, practitionerName: f.practitioner_name, submittedAt: f.submitted_at, from: f.period_from, to: f.period_to,
    ...summarise(items), items: items.map(i => ({ ...i, invoice: on.get(`${i.eventId}|${i.clientId}|${i.kind === 'SESSION' ? 'SESSION' : 'NF2F'}`) || null })) };
}

module.exports = { preview, submit, status, list, detail, workFromPlan, diffWork, summarise, tokenFor, checkRange, mondayOf };
