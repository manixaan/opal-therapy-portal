'use strict';

/**
 * ADJUST TRAVEL (owner, 4 Dec 2026; migration 106).
 *
 * One practitioner-day at a time: what happened that day (a simple calendar),
 * the invoices it is on (travel lines highlighted), the day's travel in
 * minutes, and the owner's own split of the billable travel across the day's
 * clients — e.g. moved off a client whose funding is running low.
 *
 * The limits are the NDIS rule book's, never more than was travelled:
 *   - the split adds up to no more than the day's billable pool (the rule
 *     book's total after caps and the daily ceiling — itself never more than
 *     the minutes actually driven);
 *   - no client carries more than its own cap each way (rule 7: CAP in plus a
 *     return of at most CAP); MMM6–7 has no cap.
 * The split is saved per practitioner-day and every later run prices the
 * travel lines from it (travel-billing.js allocateDay), so a re-sync never
 * puts the rule book's split back. "Use the rule book" deletes it.
 * Finalised, sent or paid invoices are never changed (a difference is flagged).
 */

const { pool: defaultPool } = require('../database');
const M = require('./money');
const { recordAudit } = require('./billing-audit');

const S_isYmd = require('./session-billing').isYmd;   // a real day, not just its shape (audit E8)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }
const r2 = n => Math.round(Number(n) * 100) / 100;

/** The day, for every practitioner with something on it. */
async function getDay(q, orgId, date, { tz = 'Australia/Perth' } = {}) {
  if (!S_isYmd(date)) throw err(400, 'Pick a day');
  const { rows: events } = await q.query(
    `SELECT e.id::text, e.user_id::text, e.title, e.start_time, e.end_time, e.client_id, e.client_name, e.event_type, e.status,
            e.location, e.custom_metadata->'booking'->>'kind' AS kind, e.custom_metadata->'booking'->>'group' AS grp,
            COALESCE(tp.display_name, u.name) AS practitioner_name
       FROM events e JOIN users u ON u.id = e.user_id LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
      WHERE u.organisation_id = $1 AND COALESCE(e.is_deleted, FALSE) = FALSE
        AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $3)::date = $2::date
      ORDER BY e.user_id, e.start_time`, [orgId, date, tz]);
  const { rows: lines } = await q.query(
    `SELECT l.id::text, l.invoice_id::text, l.component, l.description, l.quantity, l.unit_price, l.amount, l.line_status,
            l.client_id, l.practitioner_user_id::text AS uid, l.calendar_event_id::text AS event_id, l.duration_minutes, l.calculation,
            i.invoice_number, i.status AS invoice_status, i.client_name
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.organisation_id = $1 AND l.service_date = $2::date AND i.status <> 'VOID' AND l.line_status <> 'VOIDED'
      ORDER BY i.invoice_number, l.sort_order, l.created_at`, [orgId, date]);
  const { rows: saved } = await q.query(
    `SELECT a.practitioner_user_id::text AS uid, a.client_minutes, a.pool_minutes, a.reason, a.updated_at, u.name AS updated_by
       FROM travel_day_adjustments a LEFT JOIN users u ON u.id = a.updated_by_user_id
      WHERE a.organisation_id = $1 AND a.service_date = $2::date`, [orgId, date]);

  const uids = [...new Set(events.map(e => e.user_id).concat(lines.map(l => l.uid).filter(Boolean)))];
  const practitioners = uids.map(uid => {
    const evs = events.filter(e => e.user_id === uid);
    const mine = lines.filter(l => l.uid === uid);
    const travel = mine.filter(l => l.component === 'TRAVEL_LABOUR' && l.line_status === 'ACTIVE');
    // The day's split as the latest run left it (every travel line carries the whole day's report).
    const report = travel.map(l => l.calculation && l.calculation.dayReport).find(Boolean) || null;
    const byClient = new Map(travel.map(l => [String(l.client_id), l]));
    const clients = report && Array.isArray(report.clientSplit) ? report.clientSplit.map(c => {
      const l = byClient.get(String(c.clientId));
      return { clientId: String(c.clientId), clientName: c.clientName || (l && l.client_name) || null, mmm: c.mmm,
        ruleBookMinutes: Number(c.ruleBookMinutes), minutes: Number(c.minutes), maxMinutes: c.maxMinutes == null ? null : Number(c.maxMinutes),
        travelRate: c.travelRateCents != null ? M.fromCents(c.travelRateCents) : null,
        lineId: l ? l.id : null, amount: l ? l.amount : '0.00', invoiceId: l ? l.invoice_id : null, invoiceNumber: l ? l.invoice_number : null,
        invoiceStatus: l ? l.invoice_status : null };
    }) : [];
    const invoiceIds = [...new Set(mine.map(l => l.invoice_id))];
    const invoices = invoiceIds.map(id => {
      const ls = mine.filter(l => l.invoice_id === id);
      return { id, number: ls[0].invoice_number, status: ls[0].invoice_status, clientName: ls[0].client_name,
        lines: ls.map(l => ({ id: l.id, component: l.component, description: l.description, quantity: l.quantity, unitPrice: l.unit_price,
          amount: l.amount, status: l.line_status, eventId: l.event_id, travel: l.component === 'TRAVEL_LABOUR' || l.component === 'TRAVEL_KM' })) };
    });
    const s = saved.find(x => x.uid === uid) || null;
    return {
      userId: uid, name: (evs[0] && evs[0].practitioner_name) || null,
      events: evs.map(e => ({ id: e.id, title: e.title, start: e.start_time, end: e.end_time, clientId: e.client_id, clientName: e.client_name,
        type: e.event_type, kind: e.kind, group: e.grp, status: e.status, location: e.location })),
      travel: report ? {
        totalMinutes: Number(report.totalMinutes), poolMinutes: Number(report.poolMinutes ?? report.billedMinutes),
        billedMinutes: Number(report.billedMinutes), unbilledMinutes: Number(report.unbilledMinutes), cap: report.cap, rule: report.rule,
        manual: report.manualSplit || null, clients,
      } : null,
      adjustment: s ? { clientMinutes: s.client_minutes, poolMinutes: s.pool_minutes != null ? Number(s.pool_minutes) : null,
        reason: s.reason, updatedAt: s.updated_at, updatedBy: s.updated_by } : null,
      invoices,
    };
  });
  return { date, practitioners };
}

/** PURE — check a split against the day's limits; returns the cleaned { clientId: minutes } or throws. */
function checkSplit(travel, clientMinutes) {
  if (!travel || !travel.clients || !travel.clients.length) throw err(409, 'No travel was billed that day, so there is nothing to adjust', 'NO_TRAVEL');
  const want = clientMinutes && typeof clientMinutes === 'object' ? clientMinutes : {};
  const out = {};
  let sum = 0;
  for (const c of travel.clients) {
    const v = r2(want[c.clientId]);
    if (!(v >= 0) || !Number.isFinite(v)) throw err(400, `Enter minutes for ${c.clientName || 'each client'} (0 or more)`);
    if (c.maxMinutes != null && v > c.maxMinutes) throw err(400, `${c.clientName || 'A client'} can carry at most ${c.maxMinutes} min (the ${c.maxMinutes / 2}-min cap each way)`, 'OVER_CLIENT_CAP');
    out[c.clientId] = v;
    sum = r2(sum + v);
  }
  const extra = Object.keys(want).filter(k => !travel.clients.some(c => c.clientId === String(k)));
  if (extra.length) throw err(400, 'That client was not seen that day');
  if (sum > travel.poolMinutes + 1e-9) throw err(400, `The split adds up to ${sum} min — more than the ${travel.poolMinutes} min of billable travel that day`, 'OVER_DAY_POOL');
  return { clientMinutes: out, sum };
}

async function saveSplit({ pool = defaultPool, orgId, userId, date, practitionerId, clientMinutes, reason, run, tz }) {
  if (!UUID_RE.test(String(practitionerId || ''))) throw err(400, 'Choose the practitioner');
  const day = await getDay(pool, orgId, date, { tz });
  const p = day.practitioners.find(x => x.userId === String(practitionerId));
  if (!p) throw err(404, 'Nothing on that day for that practitioner');
  const { clientMinutes: clean, sum } = checkSplit(p.travel, clientMinutes);
  await pool.query(
    `INSERT INTO travel_day_adjustments (organisation_id, practitioner_user_id, service_date, client_minutes, pool_minutes, reason, updated_by_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (organisation_id, practitioner_user_id, service_date) DO UPDATE
       SET client_minutes = EXCLUDED.client_minutes, pool_minutes = EXCLUDED.pool_minutes, reason = EXCLUDED.reason,
           updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = NOW()`,
    [orgId, practitionerId, date, JSON.stringify(clean), p.travel.poolMinutes, reason ? String(reason).slice(0, 1000) : null, userId || null]);
  await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.travel_adjusted', entityType: 'travel_day', entityId: `${practitionerId}|${date}`,
    before: { clients: p.travel.clients.map(c => ({ clientId: c.clientId, minutes: c.minutes, ruleBookMinutes: c.ruleBookMinutes })) },
    after: { clientMinutes: clean, totalMinutes: sum, poolMinutes: p.travel.poolMinutes }, reason: reason || 'Adjust travel' });
  // Apply it now: the same run the calendar sync makes, for that practitioner and day.
  await run({ pool, orgId, userId, from: date, to: date, practitionerIds: [String(practitionerId)], kind: 'NORMAL' });
  return getDay(pool, orgId, date, { tz });
}

async function clearSplit({ pool = defaultPool, orgId, userId, date, practitionerId, run, tz }) {
  if (!UUID_RE.test(String(practitionerId || '')) || !S_isYmd(date)) throw err(400, 'Choose the practitioner and day');
  const { rows } = await pool.query(
    `DELETE FROM travel_day_adjustments WHERE organisation_id = $1 AND practitioner_user_id = $2 AND service_date = $3::date RETURNING client_minutes`,
    [orgId, practitionerId, date]);
  if (rows.length) {
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.travel_adjust_cleared', entityType: 'travel_day', entityId: `${practitionerId}|${date}`,
      before: { clientMinutes: rows[0].client_minutes }, reason: 'Back to the rule book' });
  }
  await run({ pool, orgId, userId, from: date, to: date, practitionerIds: [String(practitionerId)], kind: 'NORMAL' });
  return getDay(pool, orgId, date, { tz });
}

module.exports = { getDay, checkSplit, saveSplit, clearSplit };
