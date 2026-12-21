'use strict';

/**
 * CONTRACTOR TIMESHEETS (migration 102, 3 Dec 2026).
 *
 * One weekly grid of HOURS per person, Monday–Sunday (Australia/Perth). No
 * dollar amounts or rates anywhere — nothing here reads a rate card.
 *
 * Auto-fill — what she recorded in the portal for the week:
 *   • her own live calendar blocks, by booking type (booking.kind) or, for a
 *     block made outside the booking panel, by its event type;
 *   • the calendar's own travel legs (calendar_travel_legs), placed under the
 *     client of the session the leg leads to or from, else under Overheads.
 *   A block's minutes are its length on the calendar; a non-face-to-face block
 *   naming several clients is split equally between them. Each cell is
 *   minutes ÷ 60 to 2 dp. Lunch, leave and unclassified personal blocks are
 *   not work and are left out. Cancelled and deleted blocks are left out.
 *
 * Refill — while the sheet is editable (draft / rejected / revoked) every open
 * recalculates the auto-filled lines. A cell she changed keeps her value; the
 * others follow the calendar. A pending or approved sheet never changes.
 *
 * Workflow (spec §5, owner decisions 3 Dec 2026):
 *   draft    → submit (therapist)     → pending
 *   pending  → approve (owner)        → approved   locked
 *   pending  → reject (owner, comment optional) → rejected
 *   pending  → revoke (therapist)     → revoked    stays in the owner's view
 *   rejected / revoked → submit (therapist) → pending
 *   approved → unapprove (owner)      → pending
 * Every transition is a single UPDATE … WHERE status = <expected>, so two
 * clicks racing each other cannot both win.
 *
 * Contractor / Full time switch (spec §6, owner decisions 3 Dec 2026):
 *   contractor                       full access
 *   full time with an open sheet     only her open sheets (pending, rejected or
 *                                    revoked), until approved — so she can read a
 *                                    rejection reason, amend and resubmit
 *                                    (owner decision TIMESHEETS-1, 6 Dec 2026)
 *   full time otherwise              no access at all, not even old sheets
 *   The owner always sees everyone's full history.
 */

const TZ = 'Australia/Perth';
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERTH_OFFSET_MS = 8 * 3600000; // Perth has no daylight saving
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** TIMESHEETS-5 (owner decision 7 Dec 2026): one day's total across all lines. */
const MAX_DAY_HOURS = 24;

/** The fixed activity list (owner decision 3 Dec 2026 — no free text). */
const ACTIVITIES = Object.freeze([
  'Direct session', 'Assessment', 'Report writing', 'Case noting', 'Case management',
  'Resource preparation', 'Emails and phone calls', 'Travel', 'Admin',
  'Professional development', 'Supervision',
]);
/** What may sit under Overheads (not tied to a client). */
const OVERHEAD_ACTIVITIES = Object.freeze([
  'Admin', 'Resource preparation', 'Emails and phone calls', 'Travel',
  'Professional development', 'Supervision', 'Case management',
]);

const KIND_ACTIVITY = Object.freeze({
  therapy: 'Direct session', 'therapy-ei': 'Direct session', telehealth: 'Direct session',
  'telehealth-ei': 'Direct session', mdt: 'Direct session', mdu: 'Direct session',
  assessment: 'Assessment', 'assessment-ei': 'Assessment', initial: 'Assessment', 'initial-ei': 'Assessment',
  fca: 'Report writing', 'at-report': 'Report writing', 'progress-report': 'Report writing', 'support-letter': 'Report writing',
  'case-noting': 'Case noting', 'case-management': 'Case management', 'resource-prep': 'Resource preparation',
  emails: 'Emails and phone calls', 'phone-calls': 'Emails and phone calls',
  'travel-block': 'Travel', flight: 'Travel', 'flight-checkin': 'Travel',
  pd: 'Professional development', supervision: 'Supervision', custom: 'Admin',
  lunch: null,
});
const TYPE_ACTIVITY = Object.freeze({
  therapy: 'Direct session', report: 'Report writing', admin: 'Admin', meeting: 'Admin',
  cpd: 'Professional development', travel: 'Travel',
});
const CLIENT_ONLY = new Set(['Direct session', 'Assessment', 'Report writing']);

const STATUSES = ['draft', 'pending', 'approved', 'rejected', 'revoked'];
const EDITABLE = new Set(['draft', 'rejected', 'revoked']);
/** Sheets a Full time person keeps while any is left: still to be approved, or sent back to her. */
const OPEN_STATUSES = ['pending', 'rejected', 'revoked'];

// ─── Pure helpers ────────────────────────────────────────────────────────────

const iso = ms => new Date(ms).toISOString().slice(0, 10);
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
/** Minutes → hours to 2 dp (35 → 0.58, 90 → 1.5). */
const minutesToHours = m => r2((Number(m) || 0) / 60);

/**
 * The Monday of the Perth week holding `date` (YYYY-MM-DD, default today). null if invalid.
 * Also null when that Monday falls before 0001-01-01: JavaScript accepts year 0
 * but Postgres DATE does not, so such a week could never be stored. And null when
 * it falls after 9999-12-20: loadSources reads up to Monday + 8 days, and a date
 * past 9999-12-31 is written by toISOString as "+010000-…", which Postgres rejects.
 */
const MIN_WEEK_START = '0001-01-01';
const MAX_WEEK_START = '9999-12-20';
function weekStartOf(date, now = new Date()) {
  let d = date;
  if (d == null || d === '') d = iso(now.getTime() + PERTH_OFFSET_MS);
  if (!DATE_RE.test(String(d))) return null;
  const t = Date.parse(d + 'T00:00:00Z');
  if (!Number.isFinite(t) || iso(t) !== d) return null;
  const dow = new Date(t).getUTCDay();
  const monday = iso(t - ((dow + 6) % 7) * DAY_MS);
  return monday < MIN_WEEK_START || monday > MAX_WEEK_START ? null : monday;
}

/** The Monday of this week in the practice's time zone (Perth). */
function currentWeekStart(now = new Date()) { return weekStartOf(null, now); }

/**
 * TIMESHEETS-4 (owner decision 7 Dec 2026): only this week and past weeks may
 * be opened, changed or submitted. "This week" is the Perth week, whatever
 * the server's or the browser's own clock zone.
 */
function isFutureWeek(weekStart, now = new Date()) {
  return String(weekStart).slice(0, 10) > currentWeekStart(now);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '2026-12-14' → '14 Dec 2026'. */
function dateLabel(ymd) {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The refusal for a week that has not started yet; `verb` is opened / changed / submitted. */
function futureWeekError(weekStart, verb) {
  return { status: 400, code: 'future_week', error: `Only this week and past weeks can be ${verb} — the week of ${dateLabel(weekStart)} has not started yet` };
}

/** 'Monday 2 Nov 2026' — day i (0 = Monday) of the week starting `weekStart`. */
function dayName(weekStart, i) {
  return `${DAY_NAMES[i]} ${dateLabel(iso(Date.parse(String(weekStart).slice(0, 10) + 'T00:00:00Z') + i * DAY_MS))}`;
}

/** The refusal for a day over 24 h; `would` for a save that is refused, else what is stored. */
function dayOverError(weekStart, i, total, { would = false } = {}) {
  return { status: 400, code: 'day_over_24',
    error: `${dayName(weekStart, i)} ${would ? 'would total' : 'totals'} ${r2(total).toFixed(2)} h — a day cannot be more than ${MAX_DAY_HOURS} hours` };
}

/** Perth local date (YYYY-MM-DD) of a UTC timestamp. */
function perthDate(ts) {
  const ms = ts instanceof Date ? ts.getTime() : Date.parse(String(ts).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? '' : 'Z'));
  return iso(ms + PERTH_OFFSET_MS);
}

/**
 * Parse one hours value typed into the grid. Text, negatives and silly values
 * are refused (null) — the caller keeps the previous value.
 */
function parseHours(v) {
  if (typeof v === 'number') { if (!Number.isFinite(v)) return null; v = String(v); }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!/^\d{1,2}(\.\d+)?$|^\.\d+$/.test(s)) return null;
  const n = r2(Number(s));
  if (!Number.isFinite(n) || n < 0 || n > 24) return null;
  return n;
}

function meta(ev) { return ev && ev.custom_metadata && typeof ev.custom_metadata === 'object' ? ev.custom_metadata : {}; }

/** The activity a calendar block counts as, or null when it is not work. */
function activityOf(ev) {
  const b = meta(ev).booking;
  if (b && typeof b.kind === 'string') {
    return Object.prototype.hasOwnProperty.call(KIND_ACTIVITY, b.kind) ? KIND_ACTIVITY[b.kind] : null;
  }
  return TYPE_ACTIVITY[ev.event_type] || null;
}

/** The clients a block is for: [{clientId, clientName}] (may be empty). */
function clientsOf(ev) {
  const b = meta(ev).booking;
  const out = [];
  const push = (id, name) => {
    if (id == null || id === '') return;
    const cid = String(id).slice(0, 64);
    if (!out.some(c => c.clientId === cid)) out.push({ clientId: cid, clientName: name ? String(name).slice(0, 200) : null });
  };
  if (b && Array.isArray(b.clients) && b.clients.length) for (const c of b.clients) push(c && c.clientId, c && c.clientName);
  else if (b && b.clientId) push(b.clientId, b.clientName);
  else if (ev.client_id) push(ev.client_id, ev.client_name);
  return out;
}

/**
 * PURE — build the auto-filled lines for a week.
 *   events: her live blocks in the week (id, start_time, end_time, event_type,
 *           status, client_id, client_name, custom_metadata)
 *   legs:   calendar_travel_legs rows (local_date, minutes, owner_event_id)
 * Returns [{ clientId|null, clientName, activity, minutes[7], hours[7] }].
 */
function buildAutoLines(events, legs, weekStart) {
  const start = Date.parse(weekStart + 'T00:00:00Z');
  const dayIndex = date => { const i = Math.round((Date.parse(date + 'T00:00:00Z') - start) / DAY_MS); return i >= 0 && i < 7 ? i : -1; };
  const lines = new Map();
  const add = (clientId, clientName, activity, day, minutes) => {
    if (day < 0 || !(minutes > 0)) return;
    const key = `${clientId || ''}|${activity}`;
    let l = lines.get(key);
    if (!l) { l = { clientId: clientId || null, clientName: clientName || null, activity, minutes: [0, 0, 0, 0, 0, 0, 0] }; lines.set(key, l); }
    if (!l.clientName && clientName) l.clientName = clientName;
    l.minutes[day] += minutes;
  };

  const byId = new Map();
  for (const ev of events || []) {
    byId.set(String(ev.id), ev);
    if (ev.is_deleted || String(ev.status || '').toLowerCase() === 'cancelled') continue;
    if (meta(ev).travelMirror) continue; // the calendar's travel legs are counted from calendar_travel_legs
    const activity = activityOf(ev);
    if (!activity) continue;
    const minutes = Math.max(0, Math.min(1440, Math.round((new Date(ev.end_time) - new Date(ev.start_time)) / 60000))) || 0;
    if (!minutes) continue;
    const day = dayIndex(perthDate(ev.start_time));
    let clients = clientsOf(ev);
    if (activity === 'Travel' && !clients.length && ev.related_event_id && byId.has(String(ev.related_event_id))) {
      clients = clientsOf(byId.get(String(ev.related_event_id))).slice(0, 1);
    }
    if (!clients.length) {
      if (CLIENT_ONLY.has(activity)) continue; // a client session with no client is not placeable
      add(null, null, activity, day, minutes);
      continue;
    }
    // Equal split; the remainder minutes go to the first clients so the parts add up.
    const base = Math.floor(minutes / clients.length);
    let rest = minutes - base * clients.length;
    for (const c of clients) { add(c.clientId, c.clientName, activity, day, base + (rest > 0 ? 1 : 0)); if (rest > 0) rest--; }
  }

  for (const leg of legs || []) {
    const minutes = Number(leg.minutes) || 0;
    const date = leg.local_date instanceof Date ? iso(leg.local_date.getTime() - leg.local_date.getTimezoneOffset() * 60000) : String(leg.local_date).slice(0, 10);
    const owner = leg.owner_event_id ? byId.get(String(leg.owner_event_id)) : null;
    const owned = owner && !owner.is_deleted && String(owner.status || '').toLowerCase() !== 'cancelled' ? clientsOf(owner) : [];
    if (owned.length) add(owned[0].clientId, owned[0].clientName, 'Travel', dayIndex(date), minutes);
    else add(null, null, 'Travel', dayIndex(date), minutes);
  }

  return [...lines.values()].map(l => ({ ...l, hours: l.minutes.map(minutesToHours) }));
}

/**
 * PURE — shape a sheet for the screen: client headings (by name) with their
 * activities beneath, then Overheads, then the totals row. Totals are the sum
 * of the 2 dp cells as shown, so a day total always equals its column.
 */
function shapeSheet(sheet, lines, now = new Date()) {
  const order = a => { const i = ACTIVITIES.indexOf(a); return i < 0 ? 99 : i; };
  const toLine = l => {
    const hours = (l.hours || []).map(r2);
    return {
      id: l.id, activity: l.activity, source: l.source,
      hours, total: r2(hours.reduce((s, h) => s + h, 0)),
      edited: (l.edited || []).map(Boolean),
      deletable: l.source === 'manual',
    };
  };
  const clients = new Map();
  const overheads = [];
  for (const l of lines) {
    if (l.client_id == null) { overheads.push(l); continue; }
    let c = clients.get(l.client_id);
    if (!c) { c = { clientId: l.client_id, clientName: l.client_name || 'Client', lines: [] }; clients.set(l.client_id, c); }
    if (!c.clientName || c.clientName === 'Client') c.clientName = l.client_name || c.clientName;
    c.lines.push(l);
  }
  const sortLines = arr => arr.sort((a, b) => order(a.activity) - order(b.activity) || String(a.created_at || '').localeCompare(String(b.created_at || ''))).map(toLine);
  const clientList = [...clients.values()]
    .sort((a, b) => String(a.clientName).localeCompare(String(b.clientName)))
    .map(c => ({ clientId: c.clientId, clientName: c.clientName, lines: sortLines(c.lines) }));
  const overheadLines = sortLines(overheads);
  const all = [...clientList.flatMap(c => c.lines), ...overheadLines];
  const dayTotals = DAYS.map((_, i) => r2(all.reduce((s, l) => s + l.hours[i], 0)));
  const weekTotal = r2(dayTotals.reduce((s, h) => s + h, 0));
  const ws = sheet.week_start instanceof Date ? isoLocal(sheet.week_start) : String(sheet.week_start).slice(0, 10);
  return {
    id: sheet.id, userId: sheet.user_id, userName: sheet.user_name || undefined,
    weekStart: ws,
    days: DAYS.map((d, i) => ({ label: d, date: iso(Date.parse(ws + 'T00:00:00Z') + i * DAY_MS) })),
    status: sheet.status,
    editable: EDITABLE.has(sheet.status),
    future: ws > currentWeekStart(now),
    ownerComment: sheet.owner_comment || null,
    submittedAt: sheet.submitted_at || null, decidedAt: sheet.decided_at || null, revokedAt: sheet.revoked_at || null,
    clients: clientList, overheads: overheadLines,
    totals: { days: dayTotals, week: weekTotal },
  };
}

function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

/** PURE — the switch's effect: 'full' | 'pending-only' | 'none'. Owners have no timesheet. */
function accessLevel(user, openCount) {
  if (!user || user.role === 'owner' || user.role === 'pre_employee') return 'none';
  if (user.employment_type === 'contractor') return 'full';
  // 'pending-only' keeps its name for the API; it covers every open sheet (OPEN_STATUSES).
  return openCount > 0 ? 'pending-only' : 'none';
}

// ─── Database ────────────────────────────────────────────────────────────────

const SHEET_COLS = `t.id, t.user_id, t.organisation_id, t.week_start::text AS week_start, t.status, t.owner_comment,
                    t.submitted_at, t.decided_at, t.revoked_at, t.created_at, t.updated_at`;

async function loadPerson(q, userId) {
  const { rows: [u] } = await q.query(
    `SELECT u.id, u.role, u.employment_type, u.organisation_id, u.is_active,
            COALESCE(u.display_name, u.name, u.email) AS name,
            (SELECT COUNT(*)::int FROM timesheets t WHERE t.user_id = u.id AND t.status = ANY($2::text[])) AS open_sheets
       FROM users u WHERE u.id = $1`, [userId, OPEN_STATUSES]);
  if (!u) return null;
  return { ...u, access: accessLevel(u, u.open_sheets) };
}

async function loadSources(q, userId, weekStart) {
  // A day either side, so a Perth-local week is fully covered in UTC terms.
  // The day before the first week of year 1 is year 0, which Postgres DATE cannot
  // hold; nothing can be stored before 0001-01-01, so the window starts there.
  const before = iso(Date.parse(weekStart + 'T00:00:00Z') - DAY_MS);
  const from = before < MIN_WEEK_START ? MIN_WEEK_START : before;
  const to = iso(Date.parse(weekStart + 'T00:00:00Z') + 8 * DAY_MS);
  const { rows: events } = await q.query(
    `SELECT id, start_time, end_time, event_type, status, client_id, client_name, custom_metadata,
            related_event_id, COALESCE(is_deleted, FALSE) AS is_deleted
       FROM events
      WHERE user_id = $1 AND COALESCE(is_deleted, FALSE) = FALSE
        AND start_time >= $2::date AND start_time < $3::date`, [userId, from, to]);
  const { rows: legs } = await q.query(
    `SELECT local_date::text AS local_date, minutes, owner_event_id
       FROM calendar_travel_legs
      WHERE user_id = $1 AND local_date >= $2::date AND local_date < ($2::date + 7)`, [userId, weekStart]);
  // Travel legs may belong to a session outside the loaded set only if it was deleted — fine, it falls to Overheads.
  return { events, legs };
}

async function loadLines(q, sheetId) {
  const { rows } = await q.query(
    `SELECT id, client_id, client_name, activity, source, hours::float8[] AS hours,
            auto_hours::float8[] AS auto_hours, edited, created_at
       FROM timesheet_lines WHERE timesheet_id = $1`, [sheetId]);
  return rows;
}

/**
 * Bring an editable sheet's auto-filled lines up to date with the calendar.
 * Edited cells are kept; an auto line nobody edited that the calendar no
 * longer supports is removed.
 */
async function refill(q, sheet) {
  if (!EDITABLE.has(sheet.status)) return;
  const { events, legs } = await loadSources(q, sheet.user_id, sheet.week_start);
  const fresh = buildAutoLines(events, legs, sheet.week_start);
  const existing = (await loadLines(q, sheet.id)).filter(l => l.source === 'auto');
  const key = (c, a) => `${c || ''}|${a}`;
  const have = new Map(existing.map(l => [key(l.client_id, l.activity), l]));
  for (const f of fresh) {
    const k = key(f.clientId, f.activity);
    const old = have.get(k);
    if (!old) {
      await q.query(
        `INSERT INTO timesheet_lines (timesheet_id, client_id, client_name, activity, source, hours, auto_hours)
         VALUES ($1, $2, $3, $4, 'auto', $5::numeric[], $5::numeric[])
         ON CONFLICT DO NOTHING`, [sheet.id, f.clientId, f.clientName, f.activity, f.hours]);
      continue;
    }
    have.delete(k);
    const hours = old.hours.map((h, i) => (old.edited[i] ? r2(h) : f.hours[i]));
    const same = hours.every((h, i) => h === r2(old.hours[i])) && f.hours.every((h, i) => h === r2(old.auto_hours[i]));
    if (!same || (f.clientName && f.clientName !== old.client_name)) {
      await q.query(
        `UPDATE timesheet_lines SET hours = $2::numeric[], auto_hours = $3::numeric[],
                client_name = COALESCE($4, client_name), updated_at = NOW() WHERE id = $1`,
        [old.id, hours, f.hours, f.clientName]);
    }
  }
  for (const gone of have.values()) {
    if (!gone.edited.some(Boolean)) { await q.query(`DELETE FROM timesheet_lines WHERE id = $1`, [gone.id]); continue; }
    const hours = gone.hours.map((h, i) => (gone.edited[i] ? r2(h) : 0));
    await q.query(`UPDATE timesheet_lines SET hours = $2::numeric[], auto_hours = '{0,0,0,0,0,0,0}', updated_at = NOW() WHERE id = $1`, [gone.id, hours]);
  }
}

async function sheetById(q, id, { forUpdate = false } = {}) {
  if (!UUID_RE.test(String(id))) return null;
  const { rows: [s] } = await q.query(
    `SELECT ${SHEET_COLS}, COALESCE(u.display_name, u.name, u.email) AS user_name
       FROM timesheets t JOIN users u ON u.id = t.user_id WHERE t.id = $1 ${forUpdate ? 'FOR UPDATE OF t' : ''}`, [id]);
  return s || null;
}

async function shaped(q, sheet) { return shapeSheet(sheet, await loadLines(q, sheet.id)); }

/** Open (creating if needed) her sheet for a week, refilled from the calendar. */
async function openWeek(q, person, weekStart) {
  await q.query(
    `INSERT INTO timesheets (organisation_id, user_id, week_start) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, week_start) DO NOTHING`, [person.organisation_id, person.id, weekStart]);
  const { rows: [s] } = await q.query(`SELECT ${SHEET_COLS} FROM timesheets t WHERE t.user_id = $1 AND t.week_start = $2 FOR UPDATE`, [person.id, weekStart]);
  await refill(q, s);
  return shaped(q, s);
}

async function refreshIfEditable(q, sheet) {
  if (EDITABLE.has(sheet.status)) await refill(q, sheet);
  return shaped(q, sheet);
}

async function listForUser(q, userId, { statuses } = {}) {
  const params = [userId];
  let where = 't.user_id = $1';
  if (statuses) { params.push(statuses); where += ` AND t.status = ANY($${params.length}::text[])`; }
  const { rows } = await q.query(
    `SELECT ${SHEET_COLS},
            COALESCE((SELECT SUM(h) FROM timesheet_lines l, UNNEST(l.hours) h WHERE l.timesheet_id = t.id), 0)::float8 AS week_total
       FROM timesheets t WHERE ${where} ORDER BY t.week_start DESC`, params);
  return rows.map(summary);
}

async function listForReview(q, orgId) {
  const { rows } = await q.query(
    `SELECT ${SHEET_COLS}, COALESCE(u.display_name, u.name, u.email) AS user_name, u.employment_type,
            COALESCE((SELECT SUM(h) FROM timesheet_lines l, UNNEST(l.hours) h WHERE l.timesheet_id = t.id), 0)::float8 AS week_total
       FROM timesheets t JOIN users u ON u.id = t.user_id
      WHERE t.status <> 'draft' AND (u.organisation_id = $1 OR $1::uuid IS NULL)
      ORDER BY CASE t.status WHEN 'pending' THEN 0 ELSE 1 END, t.week_start DESC, user_name`, [orgId || null]);
  return rows.map(summary);
}

function summary(r) {
  return {
    id: r.id, userId: r.user_id, userName: r.user_name || undefined, employmentType: r.employment_type || undefined,
    weekStart: String(r.week_start).slice(0, 10), status: r.status,
    ownerComment: r.owner_comment || null, weekTotal: r2(r.week_total),
    submittedAt: r.submitted_at || null, decidedAt: r.decided_at || null, revokedAt: r.revoked_at || null,
  };
}

/** Set one cell. Returns { ok } or { error, status }. */
async function setCell(q, sheet, lineId, day, raw) {
  if (!EDITABLE.has(sheet.status)) return { status: 409, error: 'This timesheet cannot be changed now' };
  const d = Number(day);
  if (!Number.isInteger(d) || d < 0 || d > 6) return { status: 400, error: 'Invalid day' };
  const value = parseHours(raw);
  if (value == null) return { status: 400, error: 'Hours must be a number from 0 to 24' };
  if (!UUID_RE.test(String(lineId))) return { status: 404, error: 'Line not found' };
  const { rowCount } = await q.query(
    `UPDATE timesheet_lines SET hours[$3] = $4, edited[$3] = (source = 'auto'), updated_at = NOW()
      WHERE id = $1 AND timesheet_id = $2`, [lineId, sheet.id, d + 1, value]);
  if (!rowCount) return { status: 404, error: 'Line not found' };
  await q.query(`UPDATE timesheets SET updated_at = NOW() WHERE id = $1`, [sheet.id]);
  return { ok: true };
}

/**
 * TIMESHEETS-5 — would setting this cell push its day over 24 h? The caller
 * holds the sheet's row lock, so no other edit to this sheet can interleave.
 * A change that lowers (or keeps) the cell is always allowed, so a day already
 * over 24 h — the calendar can fill one that full — can be brought down step by
 * step. Returns the refusal, or null.
 */
async function dayCapProblem(q, sheet, lineId, day, raw) {
  const d = Number(day);
  const value = parseHours(raw);
  if (!Number.isInteger(d) || d < 0 || d > 6 || value == null || !UUID_RE.test(String(lineId))) return null; // setCell refuses these
  const { rows: [r] } = await q.query(
    `SELECT COALESCE(SUM(l.hours[$2]) FILTER (WHERE l.id <> $3), 0)::float8 AS others,
            MAX(l.hours[$2]) FILTER (WHERE l.id = $3)::float8 AS old
       FROM timesheet_lines l WHERE l.timesheet_id = $1`, [sheet.id, d + 1, lineId]);
  if (!r || r.old == null) return null; // not her line: setCell answers 404
  const total = r2(r2(r.others) + value);
  if (total > MAX_DAY_HOURS && value > r2(r.old)) return dayOverError(sheet.week_start, d, total, { would: true });
  return null;
}

async function addLine(q, sheet, body) {
  if (!EDITABLE.has(sheet.status)) return { status: 409, error: 'This timesheet cannot be changed now' };
  const activity = body && body.activity;
  const clientId = body && body.clientId != null && body.clientId !== '' ? String(body.clientId) : null;
  if (!ACTIVITIES.includes(activity)) return { status: 400, error: 'Choose an activity from the list' };
  let clientName = null;
  if (clientId) {
    // A new line goes under a client heading already on this sheet — never a client she has not worked with.
    const { rows: [c] } = await q.query(
      `SELECT client_name FROM timesheet_lines WHERE timesheet_id = $1 AND client_id = $2 LIMIT 1`, [sheet.id, clientId]);
    if (!c) return { status: 400, error: 'That client is not on this timesheet' };
    clientName = c.client_name;
  } else if (!OVERHEAD_ACTIVITIES.includes(activity)) {
    return { status: 400, error: 'That activity belongs under a client' };
  }
  const { rows: [l] } = await q.query(
    `INSERT INTO timesheet_lines (timesheet_id, client_id, client_name, activity, source)
     VALUES ($1, $2, $3, $4, 'manual') RETURNING id`, [sheet.id, clientId, clientName, activity]);
  await q.query(`UPDATE timesheets SET updated_at = NOW() WHERE id = $1`, [sheet.id]);
  return { ok: true, lineId: l.id };
}

async function deleteLine(q, sheet, lineId) {
  if (!EDITABLE.has(sheet.status)) return { status: 409, error: 'This timesheet cannot be changed now' };
  if (!UUID_RE.test(String(lineId))) return { status: 404, error: 'Line not found' };
  const { rows: [l] } = await q.query(`SELECT source FROM timesheet_lines WHERE id = $1 AND timesheet_id = $2`, [lineId, sheet.id]);
  if (!l) return { status: 404, error: 'Line not found' };
  if (l.source !== 'manual') return { status: 409, error: 'A line filled in from your calendar cannot be deleted — set it to 0.00 instead' };
  await q.query(`DELETE FROM timesheet_lines WHERE id = $1`, [lineId]);
  return { ok: true };
}

/**
 * PURE — why this shaped sheet may not be submitted, or null when it may.
 * Owner decisions 7 Dec 2026:
 *   TIMESHEETS-4  a week that has not started yet (Perth) cannot be submitted.
 *   TIMESHEETS-5  no day may total more than 24 h (the first such day is named).
 *   TIMESHEETS-3  a sheet with 0.00 hours in total cannot be submitted.
 * Returns { status, code, error } in the routes' error shape.
 */
function submitProblem(shapedSheet, now = new Date()) {
  if (shapedSheet && isFutureWeek(shapedSheet.weekStart, now)) return futureWeekError(shapedSheet.weekStart, 'submitted');
  const t = shapedSheet && shapedSheet.totals;
  const over = t && Array.isArray(t.days) ? t.days.findIndex(h => r2(h) > MAX_DAY_HOURS) : -1;
  if (over >= 0) return dayOverError(shapedSheet.weekStart, over, t.days[over]);
  if (!t || !(r2(t.week) > 0)) {
    return { status: 400, code: 'empty_timesheet', error: 'This timesheet has 0.00 hours — enter your hours before submitting' };
  }
  return null;
}

/** The allowed transitions: action → { from, to, by }. */
const TRANSITIONS = Object.freeze({
  submit:    { from: ['draft', 'rejected', 'revoked'], to: 'pending',  by: 'therapist' },
  revoke:    { from: ['pending'],                      to: 'revoked',  by: 'therapist' },
  approve:   { from: ['pending'],                      to: 'approved', by: 'owner' },
  reject:    { from: ['pending'],                      to: 'rejected', by: 'owner' },
  unapprove: { from: ['approved'],                     to: 'pending',  by: 'owner' },
});

async function transition(q, sheet, action, actorId, { comment } = {}) {
  const t = TRANSITIONS[action];
  if (!t) return { status: 400, error: 'Unknown action' };
  const PAST = { submit: 'submitted', revoke: 'revoked', approve: 'approved', reject: 'rejected', unapprove: 'unapproved' };
  if (!t.from.includes(sheet.status)) return { status: 409, error: `A ${sheet.status} timesheet cannot be ${PAST[action]}` };
  const sets = ['status = $3', 'updated_at = NOW()'];
  const params = [sheet.id, sheet.status, t.to];
  if (action === 'submit') sets.push('submitted_at = NOW()', 'revoked_at = NULL');
  if (action === 'revoke') sets.push('revoked_at = NOW()');
  if (action === 'approve' || action === 'reject') {
    params.push(actorId); sets.push(`decided_at = NOW()`, `decided_by = $${params.length}`);
    const c = action === 'reject' && typeof comment === 'string' ? comment.trim().slice(0, 2000) || null : null;
    params.push(c); sets.push(`owner_comment = $${params.length}`);
  }
  if (action === 'unapprove') sets.push('decided_at = NULL', 'decided_by = NULL');
  const { rowCount } = await q.query(`UPDATE timesheets SET ${sets.join(', ')} WHERE id = $1 AND status = $2`, params);
  if (!rowCount) return { status: 409, error: 'The timesheet changed — reload and try again' };
  const reason = action === 'reject' ? params[params.length - 1] : null;
  await notifyTransition(q, sheet, action, actorId, { reason });
  return { ok: true, status: t.to };
}

/**
 * TIMESHEETS-7 (owner decision, 7 Dec 2026): in-portal notifications only — no
 * email. Written into user_notifications (the bell in the top bar) inside the
 * transition's own transaction, so a transition and its notification commit or
 * roll back together and each transition yields exactly one notification per
 * recipient.
 *   submit / revoke              → every active owner of the sheet's own practice
 *   approve / reject / unapprove → the staff member whose sheet it is (a
 *                                  rejection carries the owner's reason)
 * Never the person who acted, never anyone in another practice.
 */
const NOTICE = Object.freeze({
  submit:    { to: 'owners', severity: 'info',    title: 'Timesheet submitted' },
  revoke:    { to: 'owners', severity: 'info',    title: 'Timesheet revoked' },
  approve:   { to: 'staff',  severity: 'success', title: 'Timesheet approved' },
  reject:    { to: 'staff',  severity: 'warning', title: 'Timesheet rejected' },
  unapprove: { to: 'staff',  severity: 'info',    title: 'Timesheet approval withdrawn' },
});

async function notifyTransition(q, sheet, action, actorId, { reason } = {}) {
  const n = NOTICE[action];
  if (!n) return;
  const week = dateLabel(sheet.week_start);
  let recipients;
  let message;
  if (n.to === 'owners') {
    const { rows } = await q.query(
      `SELECT id FROM users
        WHERE role = 'owner' AND COALESCE(is_active, TRUE) = TRUE
          AND account_status IS DISTINCT FROM 'deactivated'
          AND organisation_id IS NOT DISTINCT FROM $1 AND id <> $2`,
      [sheet.organisation_id || null, actorId]);
    recipients = rows.map(r => r.id);
    const { rows: [who] } = await q.query(`SELECT name FROM users WHERE id = $1`, [sheet.user_id]);
    const name = (who && who.name) || 'A staff member';
    message = action === 'submit'
      ? `${name} submitted the timesheet for the week of ${week} for approval.`
      : `${name} took back the timesheet for the week of ${week}; it is no longer waiting for approval.`;
  } else {
    recipients = String(sheet.user_id) === String(actorId) ? [] : [sheet.user_id];
    message = action === 'approve'
      ? `Your timesheet for the week of ${week} was approved.`
      : action === 'reject'
        ? `Your timesheet for the week of ${week} was rejected. Reason: ${reason || 'no reason given'}. Amend it and submit again.`
        : `The approval of your timesheet for the week of ${week} was withdrawn; it is waiting for approval again.`;
  }
  const payload = JSON.stringify({ kind: 'timesheet', action: 'open_timesheets', timesheetId: sheet.id, weekStart: String(sheet.week_start).slice(0, 10) });
  for (const userId of recipients) {
    await q.query(
      `INSERT INTO user_notifications (user_id, type, title, message, severity, status, related_entity, action_payload)
       VALUES ($1, $2, $3, $4, $5, 'unread', 'timesheets', $6::jsonb)`,
      [userId, `timesheet_${action}:${sheet.id}`, n.title, message, n.severity, payload]);
  }
}

module.exports = {
  ACTIVITIES, OVERHEAD_ACTIVITIES, STATUSES, EDITABLE, OPEN_STATUSES, TRANSITIONS, DAYS, MAX_DAY_HOURS,
  weekStartOf, currentWeekStart, isFutureWeek, futureWeekError, dateLabel, dayName, dayOverError, perthDate, parseHours, minutesToHours, activityOf, clientsOf,
  buildAutoLines, shapeSheet, accessLevel,
  loadPerson, openWeek, refreshIfEditable, sheetById, shaped, listForUser, listForReview,
  setCell, dayCapProblem, addLine, deleteLine, transition, submitProblem,
};
