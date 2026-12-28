'use strict';

/**
 * CALENDAR TRAVEL MINUTES (migration 090, 21 Nov 2026).
 *
 * The calendar prices each travel leg with traffic at departure time
 * (frontend travel.js). Invoicing bills those same minutes, so the invoice
 * matches the calendar the therapist saw (owner decision 21 Nov 2026).
 *
 *   recordDays(q, userId, days, now)  the calendar's legs for up to 7 days
 *   loadForDays(q, keys)              Map "<userId>|<date>" → Map "<o>|<d>" → minutes
 *
 * Rules (fail-closed):
 *   • a leg must belong to one of the user's own live events on that date;
 *   • today or later: the day's set replaces what was stored (live traffic) —
 *     except a leg already driven: once its arrival has passed (a leg into a
 *     stop arrives at the stop's start; a leg after a stop at its end plus the
 *     drive) it keeps its stored minutes and km, like a past day (owner,
 *     12 Dec 2026). A leg with no side, or whose stop is later moved into the
 *     future, stays live;
 *   • a past day is FROZEN (owner, 6 Dec 2026; migration 116): written only
 *     when nothing is stored for it yet, so a later redraw (with different
 *     traffic) never changes billed minutes. When one of its events was edited
 *     afterwards, the day is recomputed once: the frozen legs that still apply
 *     keep their minutes, only legs for changed stops take the calendar's new
 *     figure — and the change is audited (billing_audit_events);
 *   • invoicing fills a past day's legs the calendar never recorded from the
 *     route lookup the first time it prices that day (freezeLegs), and the
 *     calendar shows those minutes from then on (loadFrozen);
 *   • a day already on a finalised invoice is never rewritten;
 *   • at most 60 days back and 14 ahead. Rows hold addresses and minutes only.
 */

const { canonAddr } = require('./route-facts');
const { recordAudit } = require('./billing-audit');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TZ = 'Australia/Perth';
const MAX_DAYS = 7, MAX_LEGS = 40, BACK_DAYS = 60, AHEAD_DAYS = 14;

function perthDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
/* SQL: the leg `l` has been driven by $N (its owner event `e`, joined). No side → never. */
const arrivedSql = (nowParam) => `(COALESCE(e.is_deleted, FALSE) = FALSE AND CASE l.side
    WHEN 'before' THEN (e.start_time AT TIME ZONE 'UTC')
    WHEN 'after'  THEN (e.end_time AT TIME ZONE 'UTC') + l.minutes * INTERVAL '1 minute' END <= ${nowParam}::timestamptz)`;

function text(v, max) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : ''; }

/** PURE — validate one day. Returns { ok, date, legs } or { ok:false, error }. */
function validateDay(body, now = new Date()) {
  const date = body && body.date;
  if (!DATE_RE.test(String(date))) return { ok: false, error: 'date must be YYYY-MM-DD' };
  const today = perthDate(now);
  if (date < perthDate(new Date(now.getTime() - BACK_DAYS * 86400e3)) || date > perthDate(new Date(now.getTime() + AHEAD_DAYS * 86400e3))) {
    return { ok: false, error: 'date out of range' };
  }
  const raw = Array.isArray(body.legs) ? body.legs : null;
  if (!raw || raw.length > MAX_LEGS) return { ok: false, error: 'legs must be a list of up to 40' };
  const legs = [], seen = new Set();
  for (const l of raw) {
    const origin = text(l && l.origin, 300), destination = text(l && l.destination, 300);
    const minutes = Number(l && l.minutes);
    if (!origin || !destination || !Number.isInteger(minutes) || minutes <= 0 || minutes > 1440) return { ok: false, error: 'each leg needs origin, destination and whole minutes' };
    if (!UUID_RE.test(String(l.ownerEventId || ''))) return { ok: false, error: 'each leg needs its event' };
    const oc = canonAddr(origin), dc = canonAddr(destination);
    if (!oc || !dc || oc === dc) continue;
    const k = oc + '|' + dc;
    if (seen.has(k)) continue;                     // the same drive twice in a day: first one wins
    seen.add(k);
    legs.push({ origin, destination, originCanon: oc, destinationCanon: dc, minutes,
      ownerEventId: String(l.ownerEventId), side: l.side === 'before' || l.side === 'after' ? l.side : null });
  }
  return { ok: true, date, legs, past: date < today };
}

async function recordDay(q, userId, day, now = new Date()) {
  const owners = [...new Set(day.legs.map(l => l.ownerEventId))];
  if (owners.length) {
    const { rows } = await q.query(
      `SELECT id FROM events WHERE id = ANY($1::uuid[]) AND user_id = $2 AND COALESCE(is_deleted, FALSE) = FALSE
          AND ((start_time AT TIME ZONE 'UTC') AT TIME ZONE '${TZ}')::date = $3::date`, [owners, userId, day.date]);
    if (rows.length !== owners.length) return { date: day.date, status: 409, body: { error: 'A leg does not belong to your calendar on this day' } };
  }
  const { rows: fin } = await q.query(
    `SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id JOIN events e ON e.id = l.calendar_event_id
      WHERE e.user_id = $1 AND l.component IN ('TRAVEL_LABOUR','TRAVEL_KM') AND l.line_status = 'ACTIVE'
        AND l.service_date = $2::date AND i.status NOT IN ('DRAFT','NEEDS_ATTENTION','VOID') LIMIT 1`, [userId, day.date]);
  if (fin.length) return { date: day.date, status: 200, body: { kept: true, reason: 'invoiced', legs: await storedLegsOf(q, userId, day.date) } };
  let frozen = null;   // a past day's stored legs, when it is being recomputed after an edit
  let arrived = 0;     // today: legs already driven, kept at their stored minutes
  if (!day.past) {
    const { rows: done } = await q.query(
      `SELECT l.origin_canon, l.destination_canon, l.minutes, l.km, l.source
         FROM calendar_travel_legs l JOIN events e ON e.id = l.owner_event_id
        WHERE l.user_id = $1 AND l.local_date = $2 AND ${arrivedSql('$3')}`, [userId, day.date, now.toISOString()]);
    const held = new Map(done.map(r => [`${r.origin_canon}|${r.destination_canon}`, r]));
    for (const l of day.legs) {
      const f = held.get(`${l.originCanon}|${l.destinationCanon}`);
      if (f) { l.minutes = Number(f.minutes); l.km = f.km == null ? null : Number(f.km); l.source = f.source; arrived += 1; }
    }
  }
  if (day.past) {
    // A past day keeps what was recorded — unless one of its events changed
    // since (a session moved, added or edited later): then it is recomputed
    // once, keeping the frozen minutes of every leg that still applies.
    const { rows: stored } = await q.query(
      `SELECT origin_canon, destination_canon, origin, destination, minutes, km, source, recorded_at
         FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2`, [userId, day.date]);
    // Kept: the calendar adopts the server's frozen legs (fix12 G2-2), so an
    // open calendar never shows its own figure beside a different invoice.
    const keptBody = () => ({ kept: true, reason: 'past', legs: stored.map(legOut) });
    if (stored.length) {
      const at = stored.reduce((m, r) => (r.recorded_at > m ? r.recorded_at : m), stored[0].recorded_at);
      const { rows: changed } = await q.query(
        `SELECT 1 FROM events WHERE user_id = $1 AND updated_at > $3
            AND ((start_time AT TIME ZONE 'UTC') AT TIME ZONE '${TZ}')::date = $2::date LIMIT 1`, [userId, day.date, at]);
      if (!changed.length) return { date: day.date, status: 200, body: keptBody() };
      frozen = new Map(stored.map(r => [`${r.origin_canon}|${r.destination_canon}`, r]));
      for (const l of day.legs) {
        const f = frozen.get(`${l.originCanon}|${l.destinationCanon}`);
        if (f) { l.minutes = Number(f.minutes); l.km = f.km == null ? null : Number(f.km); l.source = f.source; l.kept = true; }
      }
      const same = day.legs.length === stored.length && day.legs.every(l => l.kept);
      if (same) return { date: day.date, status: 200, body: keptBody() };
    }
  }
  await q.query(`DELETE FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2`, [userId, day.date]);
  for (const l of day.legs) {
    await q.query(
      `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side, source, km)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (user_id, local_date, origin_canon, destination_canon) DO NOTHING`,
      [userId, day.date, l.originCanon, l.destinationCanon, l.origin, l.destination, l.minutes, l.ownerEventId, l.side, l.source || 'calendar', l.km == null ? null : l.km]);
  }
  if (frozen) {
    const { rows: [u] } = await q.query(`SELECT organisation_id FROM users WHERE id = $1`, [userId]);
    const legView = l => ({ origin: l.origin, destination: l.destination, minutes: Number(l.minutes) });
    await recordAudit(q, { orgId: u && u.organisation_id, actorUserId: userId, action: 'travel.frozen_day_recomputed',
      entityType: 'travel_day', entityId: `${userId}|${day.date}`,
      before: { legs: [...frozen.values()].map(legView) },
      after: { legs: day.legs.map(legView), keptLegs: day.legs.filter(l => l.kept).length, newLegs: day.legs.filter(l => !l.kept).length },
      reason: 'An event on a past day changed: frozen legs that still apply kept their minutes; legs for changed stops are new' });
  }
  // Travel is divided across the whole day: every session's draft that day is recalculated.
  for (const id of owners) await q.query(`SELECT billing_flag_event_change_for($1, $2)`, [id, 'calendar travel minutes changed']);
  return { date: day.date, status: 200, body: arrived ? { recorded: day.legs.length, arrived } : { recorded: day.legs.length } };
}

/** What the calendar is told about a frozen leg (it draws minutes; km stay with billing). */
function legOut(r) {
  return { origin: r.origin, destination: r.destination, minutes: Number(r.minutes), source: r.source };
}
async function storedLegsOf(q, userId, date) {
  const { rows } = await q.query(
    `SELECT origin, destination, minutes, source FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2 ORDER BY recorded_at`, [userId, date]);
  return rows.map(legOut);
}

/** Record up to 7 days for a user, each in its own transaction. */
async function recordDays(pool, userId, days, now = new Date()) {
  if (!Array.isArray(days) || !days.length || days.length > MAX_DAYS) return { status: 400, body: { error: 'Send 1–7 days' } };
  const results = [];
  for (let i = 0, attempt = 1; i < days.length; i++, attempt = 1) for (;; attempt++) {
    const d = days[i];
    const v = validateDay(d, now);   // afresh each time: recordDay fills in its legs
    if (!v.ok) { results.push({ date: d && d.date, status: 400, body: { error: v.error } }); break; }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`ctl:${userId}:${v.date}`]);
      const r = await recordDay(client, userId, v, now);
      await client.query(r.status === 200 ? 'COMMIT' : 'ROLLBACK');
      results.push(r);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if (e.code === '40P01' && attempt < 3) continue;   // met an invoicing run fixing the same day: undone whole, so done again
      console.error('Calendar travel minutes error:', e.message);
      results.push({ date: v.date, status: 500, body: { error: 'Could not record travel minutes' } });
    } finally { client.release(); }
    break;
  }
  return { status: 200, body: { results } };
}

/** keys: [{ userId, date }]. Returns Map "<userId>|<date>" → Map "<originCanon>|<destCanon>" → minutes (its `.km` Map: the frozen km). */
async function loadForDays(q, keys) {
  const out = new Map();
  if (!keys.length) return out;
  const { rows } = await q.query(
    `SELECT user_id, to_char(local_date, 'YYYY-MM-DD') AS d, origin_canon, destination_canon, minutes, km
       FROM calendar_travel_legs
      WHERE (user_id, local_date) IN (SELECT * FROM unnest($1::uuid[], $2::date[]))`,
    [keys.map(k => k.userId), keys.map(k => k.date)]);
  for (const r of rows) {
    const k = `${r.user_id}|${r.d}`;
    if (!out.has(k)) { const m = new Map(); m.km = new Map(); out.set(k, m); }
    out.get(k).set(`${r.origin_canon}|${r.destination_canon}`, Number(r.minutes));
    // The leg's frozen kilometres (migration 125), when invoicing has stored them.
    if (r.km != null) out.get(k).km.set(`${r.origin_canon}|${r.destination_canon}`, Number(r.km));
  }
  return out;
}

/**
 * The frozen legs of a user's PAST days in [from, to] — what the calendar
 * shows for a day once it has ended (owner, 6 Dec 2026) — plus today's legs
 * already driven (owner, 12 Dec 2026). The rest of today and later days are
 * live and not returned. Returns { 'YYYY-MM-DD': [{ origin, destination, minutes, source }] }.
 */
async function loadFrozen(q, userId, from, to, now = new Date()) {
  const today = perthDate(now);
  const { rows } = await q.query(
    `SELECT to_char(l.local_date, 'YYYY-MM-DD') AS d, l.origin, l.destination, l.minutes, l.source
       FROM calendar_travel_legs l LEFT JOIN events e ON e.id = l.owner_event_id
      WHERE l.user_id = $1 AND l.local_date BETWEEN $2::date AND $3::date
        AND (l.local_date < $4::date OR (l.local_date = $4::date AND ${arrivedSql('$5')}))
      ORDER BY l.local_date, l.recorded_at`, [userId, from, to, today, now.toISOString()]);
  const out = {};
  for (const r of rows) (out[r.d] = out[r.d] || []).push(legOut(r));
  return out;
}

/**
 * Freeze legs invoicing priced for a PAST day the calendar never recorded
 * (route lookup): stored once, never overwritten, so every later run and the
 * calendar read the same minutes. legs: [{ origin, destination, minutes, km,
 * ownerEventId, side }]. The kilometres are frozen with them (migration 125):
 * a leg the calendar recorded (minutes, no km) takes its km once and keeps
 * its minutes; a frozen km is never changed. Returns how many rows changed;
 * legs stored here for the first time go into `added` (unfreezeLegs).
 */
async function freezeLegs(q, userId, date, legs, now = new Date(), added = []) {
  if (!(date < perthDate(now))) return 0;              // on the day it is still live
  let n = 0;
  for (const l of legs) {
    const oc = canonAddr(l.origin), dc = canonAddr(l.destination);
    const minutes = Math.round(Number(l.minutes));
    const km = l.km != null && Number.isFinite(Number(l.km)) && Number(l.km) >= 0 && Number(l.km) < 100000 ? Math.round(Number(l.km) * 100) / 100 : null;
    if (!oc || !dc || oc === dc || !(minutes > 0) || minutes > 1440) continue;
    const r = await q.query(
      `INSERT INTO calendar_travel_legs (user_id, local_date, origin_canon, destination_canon, origin, destination, minutes, owner_event_id, side, source, km)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'invoicing', $10)
       ON CONFLICT (user_id, local_date, origin_canon, destination_canon)
       DO UPDATE SET km = EXCLUDED.km WHERE calendar_travel_legs.km IS NULL AND EXCLUDED.km IS NOT NULL
       RETURNING (xmax = 0) AS is_new`,
      [userId, date, oc, dc, String(l.origin).slice(0, 300), String(l.destination).slice(0, 300), minutes,
        UUID_RE.test(String(l.ownerEventId || '')) ? l.ownerEventId : null, l.side === 'before' || l.side === 'after' ? l.side : null,
        km]);
    n += r.rowCount || 0;
    if (r.rows && r.rows[0] && r.rows[0].is_new) added.push({ userId, date, oc, dc });
  }
  return n;
}

/** Undo what freezeLegs stored for the first time (`added`): a drive time was typed in as it was saved. */
async function unfreezeLegs(q, added) {
  for (const l of added) {
    await q.query(`DELETE FROM calendar_travel_legs WHERE user_id = $1 AND local_date = $2 AND origin_canon = $3 AND destination_canon = $4 AND source = 'invoicing'`,
      [l.userId, l.date, l.oc, l.dc]);
  }
}

/**
 * Is a calendar figure believable next to the route lookup (no traffic)?
 * Traffic can double a drive; it does not make it 3x, nor halve it.
 */
function plausible(calendarMinutes, lookupMinutes) {
  const c = Number(calendarMinutes), l = Number(lookupMinutes);
  if (!(l > 0)) return true;
  return c <= l * 2.5 + 20 && c >= l * 0.4 - 5;
}

/** The frozen kilometres of a leg (migration 125), or null. */
function kmFor(dayMap, origin, destination) {
  if (!dayMap || !dayMap.km) return null;
  const v = dayMap.km.get(`${canonAddr(origin)}|${canonAddr(destination)}`);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

function minutesFor(dayMap, origin, destination) {
  if (!dayMap) return null;
  const v = dayMap.get(`${canonAddr(origin)}|${canonAddr(destination)}`);
  return Number.isInteger(v) && v > 0 ? v : null;
}

module.exports = { validateDay, recordDays, loadForDays, loadFrozen, freezeLegs, unfreezeLegs, minutesFor, kmFor, plausible, perthDate };
