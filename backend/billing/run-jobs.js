'use strict';

/**
 * RUN JOBS — invoicing runs off the request path.
 *
 * 1. Background runs. "Create drafts" starts a run and returns at once; the
 *    page polls the job for its stage ("Checking Splose…", "Working out
 *    travel…") and its summary. Most of a run is spent reading Splose, which
 *    allows about two requests a second, so the owner should never wait on it.
 *    Jobs live in this process only: after a restart a poll gets 404 and the
 *    page says to look at the drafts (the run itself either committed or
 *    rolled back as one transaction).
 *
 * 2. Nightly drafts (migration 096). After AUTO_DRAFTS_HOUR local time each
 *    day, every organisation with auto drafts on gets a run for the current
 *    week so far (Monday → today), all practitioners. It is the same
 *    idempotent run the owner presses, so by Monday the week's drafts already
 *    exist and pressing "Create drafts" only tops up what changed. The night is
 *    marked done only once its run has succeeded, so a restart or a failure is
 *    picked up by a later tick the same night (every 15 minutes until midnight).
 */

const { pool: defaultPool } = require('../database');
const Gen = require('./invoice-generation');

const MAX_JOBS = 50;
const JOB_TTL_MS = 6 * 60 * 60 * 1000;
const jobs = new Map(); // jobId → job
let seq = 0;

function newId() {
  seq = (seq + 1) % 1e6;
  return `run-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function prune() {
  const cut = Date.now() - JOB_TTL_MS;
  for (const [id, j] of jobs) if (j.startedAt < cut && j.state !== 'RUNNING') jobs.delete(id);
  while (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.values()].filter(j => j.state !== 'RUNNING').sort((a, b) => a.startedAt - b.startedAt)[0];
    if (!oldest) break;
    jobs.delete(oldest.id);
  }
}

function publicJob(j) {
  return { jobId: j.id, state: j.state, stage: j.stage, from: j.from, to: j.to, startedAt: new Date(j.startedAt).toISOString(),
    finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : null, result: j.result || null, error: j.error || null };
}

/** Start a run in the background. Returns the job at once. */
function startRun({ pool = defaultPool, orgId, userId, from, to, practitionerIds = null, clientIds = null, run = Gen.runInvoicing }) {
  prune();
  // One run per organisation at a time: a second press joins the running one.
  for (const j of jobs.values()) {
    if (j.orgId === orgId && j.state === 'RUNNING' && j.from === from && j.to === to
        && JSON.stringify(j.practitionerIds) === JSON.stringify(practitionerIds) && JSON.stringify(j.clientIds) === JSON.stringify(clientIds)) {
      return publicJob(j);
    }
  }
  const j = { id: newId(), orgId, userId, from, to, practitionerIds, clientIds, state: 'RUNNING', stage: 'Starting', startedAt: Date.now() };
  jobs.set(j.id, j);
  Promise.resolve()
    .then(() => run({ pool, orgId, userId, from, to, practitionerIds, clientIds, kind: 'NORMAL', progress: s => { j.stage = s; } }))
    .then(result => { j.state = 'DONE'; j.stage = 'Done'; j.result = result; })
    .catch(e => {
      j.state = 'FAILED'; j.stage = 'Failed';
      // A 4xx is a message for the owner; anything else stays generic (no internals).
      j.error = e && e.status && e.status < 500 ? String(e.message) : 'The run could not finish. Nothing was half-saved; try again.';
      console.error('invoicing background run failed:', e && e.message);
    })
    .finally(() => { j.finishedAt = Date.now(); });
  return publicJob(j);
}

function getJob(orgId, jobId) {
  const j = jobs.get(String(jobId));
  return j && j.orgId === orgId ? publicJob(j) : null;
}

/** The newest job for the organisation (running first), for a page that reopens. */
function latestJob(orgId) {
  const mine = [...jobs.values()].filter(j => j.orgId === orgId).sort((a, b) => b.startedAt - a.startedAt);
  const running = mine.find(j => j.state === 'RUNNING');
  return running ? publicJob(running) : (mine[0] ? publicJob(mine[0]) : null);
}

// ── Nightly drafts ──────────────────────────────────────────────────────────

const AUTO_DRAFTS_HOUR = Number(process.env.INVOICING_AUTO_DRAFTS_HOUR || 21);
const CHECK_EVERY_MS = 15 * 60 * 1000;

function localParts(now, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: p.weekday };
}

/** Monday of the week holding `ymd` (weeks run Monday → Sunday). */
function mondayOf(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
}

/**
 * Open "line no longer matches the calendar" items from before this week are
 * re-checked each night (owner, 4 Dec 2026): the nightly run covers only the
 * current week, so an older item — e.g. one raised under a rounding rule that
 * has since changed — otherwise stayed open for ever. Re-pricing the event
 * re-runs its practitioner's week, which raises it again if the difference is
 * real and closes it if not. A few events a night; never fails the nightly run.
 */
async function recheckLockedLineItems({ pool, orgId, before, run, now }) {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT calendar_event_id::text AS id FROM billing_issues
        WHERE organisation_id = $1 AND status = 'OPEN' AND calendar_event_id IS NOT NULL
          AND issue_type IN ('INVOICED_LINE_DIFFERS', 'CALENDAR_CHANGED_SINCE_EDIT')
          AND (service_date IS NULL OR service_date < $2::date)
        LIMIT 20`, [orgId, before]);
    if (rows.length) await repriceNow({ pool, orgId, eventIds: rows.map(x => x.id), run, now });
  } catch (e) {
    console.error('invoicing nightly re-check of invoiced lines:', e && e.message);
  }
}

/**
 * Do `work` while holding this organisation's nightly lock; null when another
 * instance holds it. The lock lives on its own connection, so Postgres frees it
 * by itself if this process dies. Losing that connection mid-run is harmless:
 * runs are idempotent and take turns on saveRun's own lock.
 */
async function withNightlyLock(pool, orgId, work) {
  const c = await pool.connect();
  let broken = null;
  const onError = (e) => { broken = e; };
  c.on('error', onError);
  try {
    const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(hashtext('opal-invoicing-nightly:' || $1::text)) AS ok`, [orgId]);
    if (!l.ok) return null;
    try { return await work(); }
    finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('opal-invoicing-nightly:' || $1::text))`, [orgId]).catch((e) => { broken = broken || e; });
    }
  } finally {
    c.removeListener('error', onError);
    c.release(broken || undefined); // a broken connection is closed, never returned to the pool still locked
  }
}

/**
 * One pass: run every organisation that is due. Exposed for tests.
 * Due = auto drafts on, past the hour locally, and not yet finished today.
 */
async function autoDraftsTick({ pool = defaultPool, now = new Date(), run = Gen.runInvoicing } = {}) {
  const { rows } = await pool.query(
    `SELECT organisation_id, COALESCE(timezone, 'Australia/Perth') AS tz, to_char(auto_drafts_last_date, 'YYYY-MM-DD') AS last_date
       FROM billing_settings WHERE auto_drafts_enabled = TRUE`);
  const done = [];
  for (const r of rows) {
    try {
      const local = localParts(now, r.tz); // throws on an unusable time zone: that practice only
      if (local.hour < AUTO_DRAFTS_HOUR || r.last_date === local.date) continue;
      const out = await withNightlyLock(pool, r.organisation_id, () => nightlyRun({ pool, orgId: r.organisation_id, date: local.date, now, run }));
      if (out) done.push(out);
    } catch (e) {
      console.error('invoicing nightly drafts could not start:', e && e.message);
    }
  }
  return done;
}

/** One organisation's night, under its lock. Marked done only after the run has succeeded. */
async function nightlyRun({ pool, orgId, date, now, run }) {
  // Another instance may have finished it since the list was read.
  const { rows: [due] } = await pool.query(
    `SELECT to_char(auto_drafts_last_date, 'YYYY-MM-DD') AS last_date FROM billing_settings WHERE organisation_id = $1 AND auto_drafts_enabled = TRUE
        AND (auto_drafts_last_date IS NULL OR auto_drafts_last_date < $2::date)`, [orgId, date]);
  if (!due) return null;
  // Monday to today. When last Sunday was never finished (a failure, a crash, the
  // portal down), last week too: nothing else goes back for it. One week at most.
  const monday = mondayOf(date), dayBefore = n => new Date(Date.parse(monday + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  const missed = !!due.last_date && due.last_date < dayBefore(1);
  const from = missed ? dayBefore(7) : monday;
  const to = date;
  try {
    const out = await run({ pool, orgId, userId: null, from, to, kind: 'NORMAL', now });
    await pool.query(
      `UPDATE billing_settings SET auto_drafts_last_date = $3::date, auto_drafts_last_at = NOW(), auto_drafts_last_error = NULL,
              auto_drafts_last_period = $2 WHERE organisation_id = $1`,
      [orgId, JSON.stringify({ from, to, runId: out && out.runId,
        invoicesCreated: out && out.summary ? out.summary.invoicesCreated : null,
        invoicesUpdated: out && out.summary ? out.summary.invoicesUpdated : null,
        itemsNeedAttention: out && out.summary ? out.summary.itemsNeedAttention : null }), date]);
  } catch (e) {
    // Retried until midnight, then the next night, which goes back for it — unless no
    // night has ever finished here, when a lost Sunday is left to a person.
    const lost = !due.last_date && new Date(date + 'T00:00:00Z').getUTCDay() === 0;
    await pool.query(`UPDATE billing_settings SET auto_drafts_last_error = $2 WHERE organisation_id = $1`,
      [orgId, 'The overnight drafts could not finish. They will be tried again automatically'
        + (lost ? ' until midnight. If this message is still here on Monday, run last week, Monday to Sunday, with "Complete invoicing".' : '.')]).catch(() => {});
    console.error('invoicing nightly drafts failed:', e && e.message);
    return { orgId, from, to, ok: false };
  }
  await recheckLockedLineItems({ pool, orgId, before: from, run, now });
  return { orgId, from, to, ok: true };
}

// ── Live drafts: follow the calendar (29 Nov 2026) ─────────────────────────
// Every few minutes, find what changed on the calendar since the last look —
// an event moved, cancelled, deleted, its travel changed, or a session that has
// just finished (now billable) — and re-run invoicing for only those
// practitioners and only the dates touched. Same idempotent run as the button,
// so drafts are always current and nobody waits for "Create drafts".
// Every calendar write (portal, Outlook sync, Splose sync) bumps events.updated_at.
const LIVE_EVERY_MS = Number(process.env.INVOICING_LIVE_EVERY_MS || 3 * 60 * 1000);
const LIVE_LOOKBACK_DAYS = 60;          // older changes are left to the owner
const liveMarks = new Map();            // orgId → Date of the last look
const LIVE_TRIES = 5;                   // a pass that had to stop because things kept changing is tried again, this often in all
const liveAgain = new Map();            // orgId → [{ userId | clientId, from, to, tries }] still to do
const liveStatus = new Map();           // orgId → { at, ok, updated } — shown on the Invoicing tab

/** When drafts last caught up by themselves, for "how do I know it is in sync". */
function liveStatusFor(orgId) {
  const s = liveStatus.get(orgId);
  return { everyMinutes: Math.round(LIVE_EVERY_MS / 60000), lastAt: s ? s.at.toISOString() : null, lastOk: s ? s.ok : null,
    lastUpdated: s ? s.updated : 0 };
}

/**
 * Drafts flagged stale by something that is not a calendar edit (a timer, an
 * allocation, a quick fix, a client change): their client and period. Exposed for tests.
 */
async function staleDrafts(q, orgId) {
  const { rows } = await q.query(
    `SELECT id, updated_at::text AS v, client_id, to_char(period_start,'YYYY-MM-DD') AS from_date, to_char(period_end,'YYYY-MM-DD') AS to_date
       FROM invoices WHERE organisation_id = $1 AND is_stale AND trip_id IS NULL AND client_id IS NOT NULL
        AND status IN ('DRAFT','NEEDS_ATTENTION') AND period_start IS NOT NULL AND period_end IS NOT NULL`, [orgId]);
  return rows.map(r => ({ invoiceId: r.id, version: r.v, clientId: String(r.client_id), from: r.from_date, to: r.to_date }));
}
const STALE_PER_PASS = 6;
const staleTried = new Map();           // invoiceId → updated_at already retried (a draft a run cannot clear is not retried every pass)

/** What changed for one organisation since `since`: [{userId, from, to}]. Exposed for tests. */
async function changedSince(q, orgId, since, now, tz) {
  const { rows } = await q.query(
    `SELECT e.user_id,
            to_char(MIN(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date), 'YYYY-MM-DD') AS from_date,
            to_char(MAX(((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date), 'YYYY-MM-DD') AS to_date
       FROM events e JOIN users u ON u.id = e.user_id
      WHERE u.organisation_id = $1
        AND e.end_time > $2 AND e.end_time <= $3
        AND e.start_time <= $3 AND e.start_time >= $3::timestamptz - make_interval(days => $5)
      GROUP BY e.user_id`,
    [orgId, since, now, tz, LIVE_LOOKBACK_DAYS]);
  return rows.map(r => ({ userId: r.user_id, from: r.from_date, to: r.to_date }));
}

/**
 * Refresh the drafts for the weeks these events fall in, for their
 * practitioner — right after a block review confirm/dismiss (1 Dec 2026), so
 * Needs attention clears at once instead of on the next live pass. Only for
 * organisations with auto drafts on (the same switch as the live pass).
 */
async function refreshDraftsForEvents(eventIds, { pool = defaultPool, now = new Date(), run = Gen.runInvoicing } = {}) {
  if (!eventIds || !eventIds.length) return [];
  const { rows } = await pool.query(
    `SELECT u.organisation_id, e.user_id,
            to_char(MIN(date_trunc('week', ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date), 'YYYY-MM-DD') AS from_date,
            to_char(MAX(date_trunc('week', ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date + 6), 'YYYY-MM-DD') AS to_date
       FROM events e JOIN users u ON u.id = e.user_id
       JOIN billing_settings bs ON bs.organisation_id = u.organisation_id AND bs.auto_drafts_enabled = TRUE
      WHERE e.id = ANY($1::uuid[])
      GROUP BY u.organisation_id, e.user_id`, [eventIds]);
  const done = [];
  for (const r of rows) {
    if ([...jobs.values()].some(j => j.orgId === r.organisation_id && j.state === 'RUNNING')) continue; // a run in progress covers it
    try {
      await run({ pool, orgId: r.organisation_id, userId: null, from: r.from_date, to: r.to_date, practitionerIds: [r.user_id], kind: 'NORMAL', now });
      done.push({ orgId: r.organisation_id, userId: r.user_id, from: r.from_date, to: r.to_date, ok: true });
    } catch (e) {
      console.error('invoicing review refresh failed:', e && e.message);
      done.push({ orgId: r.organisation_id, userId: r.user_id, ok: false });
    }
  }
  return done;
}

/** One pass over every organisation with auto drafts on. Exposed for tests. */
async function liveDraftsTick({ pool = defaultPool, now = new Date(), run = Gen.runInvoicing } = {}) {
  const { rows } = await pool.query(
    `SELECT organisation_id, COALESCE(timezone, 'Australia/Perth') AS tz FROM billing_settings WHERE auto_drafts_enabled = TRUE`);
  const done = [];
  for (const r of rows) {
    const orgId = r.organisation_id;
    // First look after a start: the last LIVE_EVERY_MS*2 (a restart misses nothing recent).
    const since = liveMarks.get(orgId) || new Date(now.getTime() - LIVE_EVERY_MS * 2);
    // An owner's run in progress already covers it; look again next time.
    if ([...jobs.values()].some(j => j.orgId === orgId && j.state === 'RUNNING')) continue;
    const changes = await changedSince(pool, orgId, since, now, r.tz);
    liveMarks.set(orgId, now);
    for (const a of liveAgain.get(orgId) || []) {
      const c = a.userId && changes.find(x => x.userId === a.userId);
      if (c) Object.assign(c, { from: a.from < c.from ? a.from : c.from, to: a.to > c.to ? a.to : c.to });   // new work in it: its own full number of tries
      else changes.push(a);
    }
    liveAgain.delete(orgId);
    const again = (c) => liveAgain.set(orgId, [...(liveAgain.get(orgId) || []), c]);
    let ok = true, updated = 0;
    for (const c of changes) {
      try {
        await run({ pool, orgId, userId: null, from: c.from, to: c.to, ...(c.clientId ? { clientIds: [c.clientId] } : { practitionerIds: [c.userId] }), kind: 'NORMAL', now });
        done.push({ orgId, ...c, ok: true }); updated++;
      } catch (e) {
        ok = false;
        console.error('invoicing live drafts failed:', e && e.message);
        done.push({ orgId, ...c, ok: false });
        const tries = (c.tries || 0) + 1;
        if (e && e.code === 'CHANGED_DURING_RUN' && tries < LIVE_TRIES) again({ ...c, tries });
      }
    }
    // Then anything still marked stale (timer, allocation, quick fix, client change),
    // a few per pass: a migration that marks every draft stale must not turn
    // one pass into dozens of back-to-back runs (4 Dec 2026).
    let staleRuns = changes.filter(c => c.clientId).length;
    for (const d of await staleDrafts(pool, orgId)) {
      if (staleRuns >= STALE_PER_PASS) break;
      if (staleTried.get(d.invoiceId) === d.version) continue;
      staleTried.set(d.invoiceId, d.version);
      staleRuns++;
      try {
        await run({ pool, orgId, userId: null, from: d.from, to: d.to, clientIds: [d.clientId], kind: 'NORMAL', now });
        done.push({ orgId, ...d, ok: true }); updated++;
      } catch (e) {
        ok = false;
        // By client and period: what was saved is no longer marked stale, though it may be out of date again.
        if (e && e.code === 'CHANGED_DURING_RUN') again({ clientId: d.clientId, from: d.from, to: d.to, tries: 1 });
        console.error('invoicing live drafts (stale) failed:', e && e.message);
        done.push({ orgId, ...d, ok: false });
      }
    }
    liveStatus.set(orgId, { at: now, ok, updated });
  }
  return done;
}

// ── Payments from Xero ──────────────────────────────────────────────────────
// Xero is where the CommBank feed is reconciled against each invoice. Opal reads
// every copied invoice's paid amount from Xero (billing/xero-invoice-push.js
// syncPayments) and sets its status (Sent → Part paid → Paid) — nobody enters
// payments twice. Hourly in the background, and when the Invoicing tab opens
// (at most every 5 minutes).
// Xero is the primary source of payment status: poll every 15 minutes (webhooks, when on, sync at once).
const PAYMENTS_EVERY_MS = 15 * 60 * 1000;
const PAYMENTS_ON_OPEN_MS = 5 * 60 * 1000;
const lastPaymentsSync = new Map(); // orgId → ms

async function syncPaymentsFor(orgId, { pool = defaultPool, minGapMs = PAYMENTS_ON_OPEN_MS, XP = require('./xero-invoice-push') } = {}) {
  if (!XP.isEnabled()) return null;
  const last = lastPaymentsSync.get(orgId) || 0;
  if (Date.now() - last < minGapMs) return null;
  lastPaymentsSync.set(orgId, Date.now());
  try { return await XP.syncPayments({ pool, orgId, userId: null }); }
  catch (e) { console.error('invoicing: payments from Xero failed:', e && e.code ? e.code : 'error'); return null; }
}

async function paymentsTick({ pool = defaultPool } = {}) {
  const { rows } = await pool.query(`SELECT DISTINCT organisation_id FROM xero_invoice_links WHERE state = 'PUSHED'`);
  for (const r of rows) await syncPaymentsFor(r.organisation_id, { pool, minGapMs: PAYMENTS_EVERY_MS - 60000 });
}

/* ── Calendar → invoicing, at once (migration 105, owner 4 Dec 2026) ────────
   A trigger queues every changed event in invoicing_dirty_events and sends
   NOTIFY invoicing_dirty. dirtyTick re-prices, per practitioner, each week a
   queued event is in (and the week it moved out of), once edits have settled
   for DIRTY_SETTLE_MS, then tells the screens which invoices changed. */
// 0.7 s (owner, 7 Dec 2026: instant): long enough to fold one drag's few writes into one re-price.
const DIRTY_SETTLE_MS = Number(process.env.INVOICING_DIRTY_SETTLE_MS || 700);
const DIRTY_MAX_ATTEMPTS = 5;
let notifier = null;
/** Tests may listen in: fn({ orgId, practitionerId, invoices, flagged }). */
function setNotifier(fn) { notifier = typeof fn === 'function' ? fn : null; }

/* What the screens are told (the shell has no socket client — it polls
   GET /api/invoicing/live). In memory, the last few per organisation, each
   with a sequence number; single instance, like the rest of this file. */
const PUSH_KEEP = 50;
const pushes = new Map();   // orgId → [{ seq, at, practitionerId, invoices, flagged }]
let pushSeq = 0;
function recordPush(orgId, item) {
  const list = pushes.get(orgId) || [];
  list.push({ seq: ++pushSeq, at: new Date().toISOString(), ...item });
  while (list.length > PUSH_KEEP) list.shift();
  pushes.set(orgId, list);
}
/** Notices after `after` (a seq); after < 0 → none, just the current seq (a page's first look). */
function livePushes(orgId, after) {
  const list = pushes.get(String(orgId)) || [];
  const a = Number(after);
  return { seq: pushSeq, pushes: Number.isFinite(a) && a >= 0 ? list.filter(p => p.seq > a) : [] };
}

/**
 * Take changes off the queue once billed — each only as it was when read. An
 * edit's time stamp is when it began, not when it was saved, so "everything up
 * to now" also crossed off an edit that was slow to save and never billed.
 */
async function crossOff(pool, seen) {
  if (!seen.length) return;
  await pool.query(
    `DELETE FROM invoicing_dirty_events d USING unnest($1::uuid[], $2::timestamptz[]) AS s(id, seen)
      WHERE d.event_id = s.id AND d.changed_at = s.seen`, [seen.map(x => x.id), seen.map(x => x.seen)]);
}

/** Exposed for tests. Returns [{ orgId, userId, weeks, ok, invoices, flagged }]. */
async function dirtyTick({ pool = defaultPool, now = new Date(), run = Gen.runInvoicing, notify = null } = {}) {
  const tell = notify || notifier;
  const settled = new Date(now.getTime() - DIRTY_SETTLE_MS);
  const lookback = new Date(now.getTime() - LIVE_LOOKBACK_DAYS * 86400000);
  // Changes for organisations that switched auto drafts off are not acted on (the owner's run covers them).
  // No settings row yet = the default, on.
  await pool.query(
    `DELETE FROM invoicing_dirty_events d USING users u, billing_settings bs
      WHERE u.id = d.user_id AND bs.organisation_id = u.organisation_id AND bs.auto_drafts_enabled = FALSE`);
  const { rows } = await pool.query(
    `SELECT d.event_id::text AS event_id, d.user_id::text AS user_id, d.changed_at::text AS seen, u.organisation_id::text AS org_id,
            to_char(date_trunc('week', ((d.start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date, 'YYYY-MM-DD') AS wk,
            to_char(date_trunc('week', ((d.old_start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date, 'YYYY-MM-DD') AS old_wk,
            (d.start_time AT TIME ZONE 'UTC') <= $1::timestamptz OR (d.old_start_time AT TIME ZONE 'UTC') <= $1::timestamptz AS started
       FROM invoicing_dirty_events d
       JOIN users u ON u.id = d.user_id
       LEFT JOIN billing_settings bs ON bs.organisation_id = u.organisation_id
      WHERE COALESCE(bs.auto_drafts_enabled, TRUE) AND u.organisation_id IS NOT NULL AND d.changed_at <= $2 AND d.attempts < $3
        AND ((d.start_time AT TIME ZONE 'UTC') >= $4::timestamptz OR (d.old_start_time AT TIME ZONE 'UTC') >= $4::timestamptz)`,
    [now, settled, DIRTY_MAX_ATTEMPTS, lookback]);
  // An event that has not started (and did not move from the past) bills nothing yet: nothing to re-price.
  const later = rows.filter(r => !r.started);
  if (later.length) {
    await crossOff(pool, later.map(r => ({ id: r.event_id, seen: r.seen })));
  }
  const groups = new Map();   // `${org}|${user}` → { orgId, userId, weeks:Set, events:[] }
  for (const r of rows.filter(x => x.started)) {
    const k = `${r.org_id}|${r.user_id}`;
    if (!groups.has(k)) groups.set(k, { orgId: r.org_id, userId: r.user_id, weeks: new Set(), events: [], seen: [] });
    const g = groups.get(k);
    if (r.wk) g.weeks.add(r.wk);
    if (r.old_wk) g.weeks.add(r.old_wk);
    g.events.push(r.event_id);
    g.seen.push({ id: r.event_id, seen: r.seen });
  }
  const done = [];
  for (const g of groups.values()) {
    // An owner's run in progress covers it; the rows stay for the next tick.
    if ([...jobs.values()].some(j => j.orgId === g.orgId && j.state === 'RUNNING')) continue;
    const invoiceIds = new Set();
    let ok = true, error = null;
    for (const wk of [...g.weeks].sort()) {
      const to = new Date(Date.parse(`${wk}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
      try {
        const out = await run({ pool, orgId: g.orgId, userId: null, from: wk, to, practitionerIds: [g.userId], kind: 'NORMAL', now });
        for (const id of (out && out.summary && out.summary.invoiceIds) || (out && out.invoiceIds) || []) invoiceIds.add(id);
      } catch (e) {
        ok = false; error = (e && e.message) || 'failed';
        console.error('invoicing calendar sync failed:', error);
      }
    }
    if (ok) {
      await crossOff(pool, g.seen);
    } else {
      await pool.query(`UPDATE invoicing_dirty_events SET attempts = attempts + 1, last_error = $2 WHERE event_id = ANY($1::uuid[])`, [g.events, String(error).slice(0, 500)]);
    }
    const { rows: invoices } = invoiceIds.size ? await pool.query(
      `SELECT id::text, invoice_number, total, status FROM invoices WHERE id = ANY($1::uuid[]) ORDER BY invoice_number`, [[...invoiceIds]]) : { rows: [] };
    // A finalised or hand-edited line this change no longer matches: never changed, only flagged — say so.
    const { rows: flagged } = await pool.query(
      `SELECT b.id::text, b.issue_type, b.message, i.id::text AS invoice_id, i.invoice_number
         FROM billing_issues b LEFT JOIN invoices i ON i.id = b.invoice_id
        WHERE b.calendar_event_id = ANY($1::uuid[]) AND b.status = 'OPEN'
          AND b.issue_type IN ('INVOICED_LINE_DIFFERS', 'CALENDAR_CHANGED_SINCE_EDIT')`, [g.events]);
    const item = { orgId: g.orgId, userId: g.userId, weeks: [...g.weeks].sort(), ok, invoices, flagged };
    liveStatus.set(g.orgId, { at: now, ok, updated: invoices.length });
    // Every finished re-price is a notice — even one that changed no invoice
    // can clear a Needs attention item (a fix), which the list must show at once.
    if (ok) recordPush(g.orgId, { practitionerId: g.userId, invoices, flagged, events: g.events });
    if (invoices.length || flagged.length) {
      if (tell) { try { await tell({ orgId: g.orgId, practitionerId: g.userId, invoices, flagged }); } catch (_) { /* a listener's failure is not a failed sync */ } }
    }
    done.push(item);
  }
  return done;
}

/**
 * Re-price these events NOW (the invoicing split screen, owner 4 Dec 2026):
 * a move or edit made in the calendar beside an invoice shows on the invoice
 * at once, not after the background worker's settle time. The week each event
 * is in — and the week it moved out of, from the queue — for its practitioner;
 * their queue rows are then done. Runs whatever the auto-drafts switch says:
 * someone is watching this invoice. Returns { invoices, flagged }.
 */
async function repriceNow({ pool = defaultPool, orgId, eventIds, run = Gen.runInvoicing, now = new Date(), onlyStarted = false }) {
  const ids = [...new Set((eventIds || []).map(String))].filter(x => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
  if (!ids.length) return { invoices: [], flagged: [] };
  const { rows } = await pool.query(
    `SELECT e.id::text AS event_id, e.user_id::text AS user_id,
            to_char(date_trunc('week', ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date, 'YYYY-MM-DD') AS wk,
            to_char(date_trunc('week', ((d.old_start_time AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(bs.timezone, 'Australia/Perth')))::date, 'YYYY-MM-DD') AS old_wk,
            d.changed_at::text AS seen,
            (e.start_time AT TIME ZONE 'UTC') <= $3::timestamptz OR (d.old_start_time AT TIME ZONE 'UTC') <= $3::timestamptz AS started
       FROM events e JOIN users u ON u.id = e.user_id
       LEFT JOIN billing_settings bs ON bs.organisation_id = u.organisation_id
       LEFT JOIN invoicing_dirty_events d ON d.event_id = e.id
      WHERE e.id = ANY($1::uuid[]) AND u.organisation_id = $2`, [ids, orgId, now]);
  const groups = new Map();
  for (const r of rows) {
    // A calendar save of work that has not happened (and did not move out of the past)
    // bills nothing yet: no run for it (the worker drops its queue row the same way).
    if (onlyStarted && !r.started) continue;
    if (!groups.has(r.user_id)) groups.set(r.user_id, { weeks: new Set(), events: [], seen: [] });
    const g = groups.get(r.user_id);
    if (r.wk) g.weeks.add(r.wk);
    if (r.old_wk) g.weeks.add(r.old_wk);
    g.events.push(r.event_id);
    if (r.seen) g.seen.push({ id: r.event_id, seen: r.seen });
  }
  const invoiceIds = new Set();
  for (const [userId, g] of groups) {
    for (const wk of [...g.weeks].sort()) {
      const to = new Date(Date.parse(`${wk}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
      const out = await run({ pool, orgId, userId: null, from: wk, to, practitionerIds: [userId], kind: 'NORMAL', now });
      for (const id of (out && out.summary && out.summary.invoiceIds) || []) invoiceIds.add(id);
    }
    // Done: the worker need not run these again (a change made since stays queued).
    await crossOff(pool, g.seen);
  }
  const { rows: invoices } = invoiceIds.size ? await pool.query(
    `SELECT id::text, invoice_number, total, status FROM invoices WHERE id = ANY($1::uuid[]) ORDER BY invoice_number`, [[...invoiceIds]]) : { rows: [] };
  const { rows: flagged } = await pool.query(
    `SELECT b.id::text, b.issue_type, b.message, i.id::text AS invoice_id, i.invoice_number
       FROM billing_issues b LEFT JOIN invoices i ON i.id = b.invoice_id
      WHERE b.calendar_event_id = ANY($1::uuid[]) AND b.status = 'OPEN'
        AND b.issue_type IN ('INVOICED_LINE_DIFFERS', 'CALENDAR_CHANGED_SINCE_EDIT')`, [ids]);
  recordPush(String(orgId), { practitionerId: null, invoices, flagged, events: ids });
  return { invoices, flagged };
}

/**
 * How long until the earliest queued change that has not settled yet does
 * settle (ms, plus a small margin), or null when none is waiting (audit C302).
 * A tick only takes changes older than DIRTY_SETTLE_MS (by this process's
 * clock); one made while the tick's timer was already running — or stamped
 * by a database clock a little ahead — is left for the next wake-up, which
 * used to be the 20 s fallback. The worker now wakes again exactly when it
 * settles.
 */
async function nextDirtyWakeMs({ pool = defaultPool, now = new Date() } = {}) {
  const settled = new Date(now.getTime() - DIRTY_SETTLE_MS);
  const { rows: [r] } = await pool.query(
    `SELECT MIN(changed_at) AS next FROM invoicing_dirty_events WHERE changed_at > $1 AND attempts < $2`, [settled, DIRTY_MAX_ATTEMPTS]);
  if (!r || !r.next) return null;
  const ms = new Date(r.next).getTime() + DIRTY_SETTLE_MS - now.getTime() + 250;
  return Math.min(Math.max(ms, 250), DIRTY_FALLBACK_MS);
}
const DIRTY_FALLBACK_MS = 20000;

/**
 * Wake dirtyTick as soon as the calendar changes: LISTEN on one pooled
 * connection, debounce, run under an advisory lock (one instance at a time).
 * After each tick, a change that arrived meanwhile and has not settled yet
 * gets its own wake-up when it settles (audit C302). A fallback interval
 * covers a lost connection or a missed notify. `tick` is injectable for tests.
 */
function startCalendarSync({ pool = defaultPool, tick = dirtyTick, fallbackMs = DIRTY_FALLBACK_MS } = {}) {
  let busy = false, again = false, timerId = null, timerAt = 0, listener = null;
  const runTick = async () => {
    timerId = null;
    if (busy) { again = true; return; }
    busy = true;
    let wake = null;
    const c = await pool.connect().catch(() => null);
    try {
      if (!c) return;
      const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(hashtext('opal-invoicing-dirty')) AS ok`);
      if (!l.ok) return;
      try { await tick({ pool }); }
      finally { await c.query(`SELECT pg_advisory_unlock(hashtext('opal-invoicing-dirty'))`).catch(() => {}); }
      wake = await nextDirtyWakeMs({ pool });
    } catch (e) { console.error('invoicing calendar sync tick:', e && e.message); }
    finally {
      if (c) c.release();
      busy = false;
      if (again) { again = false; schedule(); }
      if (wake != null) schedule(wake);
    }
  };
  // One timer; a sooner wake-up replaces a later one, never the other way round.
  const schedule = (delay = DIRTY_SETTLE_MS + 250) => {
    const at = Date.now() + delay;
    if (timerId && timerAt <= at) return;
    if (timerId) clearTimeout(timerId);
    timerAt = at;
    timerId = setTimeout(runTick, delay);
  };
  const lost = () => {
    const l = listener; listener = null;   // first, so the 'end' a release emits is not a second loss
    if (l) { try { l.release(true); } catch (_) { /* gone */ } }
    const t = setTimeout(listen, 30000); if (t.unref) t.unref();
  };
  const listen = async () => {
    try {
      listener = await pool.connect();
      listener.on('notification', (m) => { if (m.channel === 'invoicing_dirty') schedule(); });
      listener.on('error', lost);
      listener.on('end', () => { if (listener) lost(); });   // a dropped connection that raised no error
      await listener.query('LISTEN invoicing_dirty');
    } catch (e) {
      console.error('invoicing calendar sync: LISTEN failed, retrying:', e && e.message);
      lost();
    }
  };
  listen();
  const fb = setInterval(() => schedule(), fallbackMs);   // fallback: a missed notify waits at most ~20 s
  if (fb.unref) fb.unref();
  schedule();                             // anything queued while the app was down
  return true;
}

const SPLOSE_WATCH_EVERY_MS = Number(process.env.INVOICING_SPLOSE_WATCH_EVERY_MS || 5 * 60 * 1000);

let timer = null;
function startAutoDrafts({ pool = defaultPool } = {}) {
  if (timer || process.env.NODE_ENV === 'test') return false;
  // Payments from Xero run whatever the nightly-drafts switch says.
  setInterval(() => { paymentsTick({ pool }).catch(() => {}); }, PAYMENTS_EVERY_MS).unref();
  // Splose invoicing watch (owner, 6 Dec 2026): only for organisations with
  // "Check Splose invoicing" on; one instance at a time.
  let watchBusy = false;
  setInterval(async () => {
    if (watchBusy) return;
    watchBusy = true;
    const c = await pool.connect().catch(() => null);
    try {
      if (!c) return;
      const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(hashtext('opal-splose-watch')) AS ok`);
      if (!l.ok) return;
      try { await require('./splose-watch').watchTick({ pool, reprice: repriceNow }); }
      finally { await c.query(`SELECT pg_advisory_unlock(hashtext('opal-splose-watch'))`).catch(() => {}); }
    } catch (e) { console.error('Splose watch tick:', e && e.message); }
    finally { if (c) c.release(); watchBusy = false; }
  }, SPLOSE_WATCH_EVERY_MS).unref();
  if (process.env.INVOICING_AUTO_DRAFTS === 'off') return false;
  startCalendarSync({ pool });
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    autoDraftsTick({ pool }).catch(e => console.error('invoicing nightly drafts tick:', e && e.message)).finally(() => { busy = false; });
  };
  timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
  // Live drafts: one instance at a time (advisory lock), never overlapping itself.
  let liveBusy = false;
  setInterval(async () => {
    if (liveBusy) return;
    liveBusy = true;
    const c = await pool.connect().catch(() => null);
    try {
      if (!c) return;
      const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(hashtext('opal-invoicing-live')) AS ok`);
      if (!l.ok) return;
      try { await liveDraftsTick({ pool }); }
      finally { await c.query(`SELECT pg_advisory_unlock(hashtext('opal-invoicing-live'))`).catch(() => {}); }
    } catch (e) { console.error('invoicing live drafts tick:', e && e.message); }
    finally { if (c) c.release(); liveBusy = false; }
  }, LIVE_EVERY_MS).unref();
  return true;
}

module.exports = { DIRTY_SETTLE_MS, nextDirtyWakeMs, dirtyTick, repriceNow, setNotifier, livePushes, _pushes: pushes, startCalendarSync, refreshDraftsForEvents, liveDraftsTick, changedSince, staleDrafts, liveStatusFor, _liveMarks: liveMarks, _liveStatus: liveStatus, syncPaymentsFor, paymentsTick, startRun, getJob, latestJob, autoDraftsTick, startAutoDrafts, mondayOf, localParts, _jobs: jobs };
