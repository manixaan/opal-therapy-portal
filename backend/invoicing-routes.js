'use strict';

/**
 * INVOICING ROUTES — Owner Portal › Invoicing.
 *
 * Calendar → travel → MMM + rate card → invoice → PDF → audit trail.
 * Architecture: docs/accounting/INVOICING_ARCHITECTURE.md
 *
 * Guard: every route requires authentication and the `manage_billing`
 * permission (owner by default; grantable per user for a future finance
 * role). A practitioner never gains access by owning the source event.
 * Tenant boundary: every query is scoped to req.user.organisation_id; a user
 * with no organisation is refused.
 *
 * All money is computed server-side (billing/*); the browser only displays.
 */

const express = require('express');
const router = express.Router();
const { pool } = require('./database');
const { requireAuth, requirePermission, requireRole } = require('./permissions');
const log = require('./logger').createLogger('invoicing');
const { contentDisposition } = require('./content-disposition');

const Gen = require('./billing/invoice-generation');
const Life = require('./billing/invoice-lifecycle');
const Trips = require('./billing/trips');
const Settings = require('./billing/billing-settings');
const RC = require('./billing/rate-cards');
const BP = require('./billing/billing-profiles');
const MMM = require('./billing/mmm-classification');
const SessionMmm = require('./billing/session-mmm-store');
const RF = require('./billing/route-facts');
const DR = require('./billing/day-route');
const Issues = require('./billing/billing-issues');
const SB = require('./billing/splose-billing-source');
const PD = require('./billing/payer-directory');
const XP = require('./billing/xero-invoice-push');
const RJ = require('./billing/run-jobs');
const Start = require('./billing/invoicing-start');
const QF = require('./billing/quick-fix');
const Approval = require('./billing/owner-approval');
const ClientAddr = require('./client-addresses');
const { recordAudit, listAudit } = require('./billing/billing-audit');
const Delivery = require('./billing/invoice-delivery');
const storage = require('./storage');

/**
 * "View your invoice online" (migration 098) — the link in an invoice email/SMS.
 * Public by design: the bearer of an unguessable, expiring, revocable token
 * (only its SHA-256 is stored) sees that one final PDF, nothing else. Unknown,
 * expired, revoked, voided or reverted → 404. Outside /api/invoicing so the
 * staff guard below does not apply.
 */
router.get('/invoice/view/:token', async (req, res) => {
  try {
    const hit = await require('./billing/invoice-delivery').resolveViewLink(pool, req.params.token);
    if (!hit) return res.status(404).type('text/plain').send('This invoice link is not valid. Please contact Opal Therapy.');
    const pdf = await Life.currentPdf({ pool, orgId: hit.orgId, userId: null, invoiceId: hit.invoiceId, store: false });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Disposition', contentDisposition('inline', pdf.fileName));
    res.send(pdf.bytes);
  } catch (e) {
    log.error('invoice view link failed', { code: e && e.code });
    res.status(500).type('text/plain').send('Something went wrong.');
  }
});

const guard = [requireAuth, requirePermission('manage_billing')];
router.use('/api/invoicing', ...guard);

/**
 * MMM zone for a session address — the Smart Booking panel's auto-fill.
 * Any signed-in user may book, so this is requireAuth only: it reads the
 * built-in public MMM 2023 table, touches no database row and returns no
 * client data. POST so the address never sits in a URL or access log.
 */
router.post('/api/mmm-zone/lookup', requireAuth, async (req, res) => {
  const address = typeof (req.body || {}).address === 'string' ? req.body.address.slice(0, 500) : '';
  const d = address ? SessionMmm.describe({ address, telehealth: false }) : { effectiveZone: null, lookup: { confident: false, zones: [] } };
  // Today's hourly session rate per zone, so the booking's "Charge at" shows dollars.
  const rates = {};
  try {
    if (req.user && req.user.organisation_id) {
      const cards = await RC.loadRateCards(pool, req.user.organisation_id);
      const today = new Date().toISOString().slice(0, 10);
      for (let z = 1; z <= 7; z++) { const r = RC.resolveRule(cards, { serviceDate: today, mmm: z }); if (r) rates[z] = r.rule.sessionHourlyRate; }
    }
  } catch (_) { /* rates are a label only */ }
  res.json({ zone: d.effectiveZone, ...d.lookup, rates });
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const S = require('./billing/session-billing');   // S.isYmd: a real calendar day

function orgId(req) { return req.user && req.user.organisation_id ? req.user.organisation_id : null; }

const safe = (fn) => (req, res) => {
  if (!orgId(req)) return res.status(403).json({ error: 'Your account is not linked to an organisation' });
  return Promise.resolve(fn(req, res)).catch((err) => {
    if (err && err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message, code: err.code || undefined });
    }
    // Xero and mail failures carry an owner-readable message built for this (never upstream detail).
    if (err && err.status >= 500 && /^(XERO_|SEND_FAILED$|FINALISE_FAILED$)/.test(String(err.code || ''))) {
      return res.status(502).json({ error: err.message, code: err.code });
    }
    if (err && err.code === '23505') return res.status(409).json({ error: 'That change conflicts with an existing billing record' });
    log.error('invoicing route error', { error: err, path: req.path });
    if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
  });
};

function uuidParam(...names) {
  return (req, res, next) => {
    for (const n of names) if (!UUID_RE.test(String(req.params[n] || ''))) return res.status(404).json({ error: 'Not found' });
    next();
  };
}

async function tz(req) {
  const s = await Settings.ensureSettings(pool, orgId(req));
  return s.timezone || 'Australia/Perth';
}

// ── Overview ──────────────────────────────────────────────────────────────

router.get('/api/invoicing/overview', safe(async (req, res) => {
  const t = await tz(req);
  const [counts, runs, practitioners] = await Promise.all([
    Life.invoiceCounts(pool, orgId(req), { tz: t }),
    pool.query(`SELECT r.id, r.kind, to_char(r.period_start,'YYYY-MM-DD') AS period_start, to_char(r.period_end,'YYYY-MM-DD') AS period_end,
                       r.status, r.summary, r.created_at, u.name AS created_by, t.name AS trip_name
                  FROM invoice_runs r LEFT JOIN users u ON u.id = r.created_by_user_id LEFT JOIN trips t ON t.id = r.trip_id
                 WHERE r.organisation_id = $1 ORDER BY r.created_at DESC LIMIT 10`, [orgId(req)]),
    practitionersFor(orgId(req)),
  ]);
  const st = await Settings.ensureSettings(pool, orgId(req));
  // Opening the tab reads payments from Xero in the background (throttled), so statuses are current.
  RJ.syncPaymentsFor(orgId(req), { pool }).catch(() => {});
  // …and warms the shared Splose copy, so the next draft run needs no Splose calls.
  { const d = new Date().toISOString().slice(0, 10); SB.loadForRun({ from: d, to: d }).catch(() => {}); }
  res.json({ counts, runs: runs.rows, practitioners, timezone: t, job: RJ.latestJob(orgId(req)),
    autoDrafts: { enabled: st.autoDraftsEnabled !== false, lastAt: st.autoDraftsLastAt, lastPeriod: st.autoDraftsLastPeriod, lastError: st.autoDraftsLastError },
    live: RJ.liveStatusFor(orgId(req)),
    invoicingStart: { date: await Start.get(pool, orgId(req)), canChange: req.user.role === 'owner' } });
}));

// Calendar → invoicing, at once (migration 105): which invoices the calendar
// changed since `after` (a sequence number). The page asks every few seconds
// while the Invoicing or Calendar tab is open. Behind the manage_billing guard.
router.get('/api/invoicing/live', safe(async (req, res) => {
  res.json(RJ.livePushes(orgId(req), req.query.after == null ? -1 : req.query.after));
}));

// The split screen: re-price the events just moved or edited beside an invoice, now.
// Every calendar save does the same (owner, 7 Dec 2026: invoices follow the calendar
// instantly), sent with source 'calendar': then the auto-drafts switch is honoured
// and work that has not happened yet is skipped, as the background worker does.
router.post('/api/invoicing/reprice-events', safe(async (req, res) => {
  const ids = Array.isArray(req.body && req.body.eventIds) ? req.body.eventIds : [];
  const fromCalendar = req.body && req.body.source === 'calendar';
  if (fromCalendar) {
    const st = await Settings.ensureSettings(pool, orgId(req));
    if (st.autoDraftsEnabled === false) return res.json({ invoices: [], flagged: [], skipped: 'auto_drafts_off' });
  }
  res.json(await RJ.repriceNow({ pool, orgId: orgId(req), eventIds: ids, onlyStarted: fromCalendar }));
}));

// Adjust travel (migration 106): one day — its calendar, its invoices, and the
// owner's split of the day's billable travel across its clients.
const TA = require('./billing/travel-adjust');
router.get('/api/invoicing/travel-day', safe(async (req, res) => {
  res.json(await TA.getDay(pool, orgId(req), req.query.date, { tz: await tz(req) }));
}));
router.put('/api/invoicing/travel-day', safe(async (req, res) => {
  const b = req.body || {};
  res.json(await TA.saveSplit({ pool, orgId: orgId(req), userId: req.user.id, date: b.date, practitionerId: b.practitionerId,
    clientMinutes: b.clientMinutes, reason: b.reason, run: Gen.runInvoicing, tz: await tz(req) }));
}));
router.delete('/api/invoicing/travel-day', safe(async (req, res) => {
  const b = req.body && Object.keys(req.body).length ? req.body : req.query;
  res.json(await TA.clearSplit({ pool, orgId: orgId(req), userId: req.user.id, date: b.date, practitionerId: b.practitionerId,
    run: Gen.runInvoicing, tz: await tz(req) }));
}));

/** Everyone who treats here, plus anyone whose work is on an invoice or was finalised (they may have left since). */
async function practitionersFor(org) {
  const { rows } = await pool.query(
    `SELECT u.id, COALESCE(tp.display_name, u.name, u.email) AS name
       FROM users u LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
      WHERE u.organisation_id = $1
        AND ((COALESCE(u.is_active, TRUE) AND (u.is_treating_therapist OR tp.id IS NOT NULL OR u.role IN ('owner','therapist')))
          OR u.id IN (SELECT l.practitioner_user_id FROM invoice_lines l WHERE l.organisation_id = $1)
          OR u.id IN (SELECT f.practitioner_user_id FROM billing_finalisations f WHERE f.organisation_id = $1))
      ORDER BY 2, 1`, [org]);
  return rows;
}

router.get('/api/invoicing/practitioners', safe(async (req, res) => {
  res.json({ practitioners: await practitionersFor(orgId(req)) });
}));

// The letterhead logo for the on-screen invoice preview (same file the PDF embeds).
router.get('/api/invoicing/logo', safe(async (req, res) => {
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(require('path').join(__dirname, 'assets', 'opal-therapy-logo.png'));
}));

// ── Sync now ──────────────────────────────────────────────────────────────
// Pull the latest from Splose (fresh, not the shared copy) and bring every draft
// from the start of last week to today up to date, in the background.
router.post('/api/invoicing/sync-now', safe(async (req, res) => {
  const t = await tz(req);
  const today = RJ.localParts(new Date(), t).date;
  const from = RJ.mondayOf(new Date(Date.parse(today + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10));
  try { require('./splose-api').invalidateCache(); } catch (_) { /* Splose not configured */ }
  res.status(202).json({ job: RJ.startRun({ pool, orgId: orgId(req), userId: req.user.id, from, to: today }) });
}));

// ── Complete invoicing ────────────────────────────────────────────────────

router.post('/api/invoicing/runs', safe(async (req, res) => {
  const { from, to, practitionerId } = req.body || {};
  if (!S.isYmd(from) || !S.isYmd(to) || from > to) return res.status(400).json({ error: 'Choose a valid date range' });
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days > 93) return res.status(400).json({ error: 'An invoicing run covers at most three months' });
  let practitionerIds = null;
  if (practitionerId) {
    if (!UUID_RE.test(practitionerId)) return res.status(400).json({ error: 'Invalid practitioner' });
    const { rows } = await pool.query(`SELECT 1 FROM users WHERE id = $1 AND organisation_id = $2`, [practitionerId, orgId(req)]);
    if (!rows.length) return res.status(400).json({ error: 'Invalid practitioner' });
    practitionerIds = [practitionerId];
  }
  // Background (the page's default): return at once and let the page poll the job.
  if ((req.body || {}).background) {
    return res.status(202).json(RJ.startRun({ pool, orgId: orgId(req), userId: req.user.id, from, to, practitionerIds }));
  }
  const result = await Gen.runInvoicing({ pool, orgId: orgId(req), userId: req.user.id, from, to, practitionerIds, kind: 'NORMAL' });
  res.status(201).json(result);
}));

router.get('/api/invoicing/runs/jobs/:jobId', safe(async (req, res) => {
  const j = RJ.getJob(orgId(req), String(req.params.jobId).slice(0, 80));
  if (!j) return res.status(404).json({ error: 'That run is no longer tracked. Open the drafts to see what it made.' });
  res.json(j);
}));

router.get('/api/invoicing/runs', safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT r.id, r.kind, to_char(r.period_start,'YYYY-MM-DD') AS period_start, to_char(r.period_end,'YYYY-MM-DD') AS period_end,
            r.status, r.summary, r.created_at, u.name AS created_by, t.name AS trip_name
       FROM invoice_runs r LEFT JOIN users u ON u.id = r.created_by_user_id LEFT JOIN trips t ON t.id = r.trip_id
      WHERE r.organisation_id = $1 ORDER BY r.created_at DESC LIMIT 100`, [orgId(req)]);
  res.json({ runs: rows });
}));

// Run before an invoice is emailed: the Xero copy (xero-invoice-push.js) when switched on.
function sendHooks() { return { beforeEmail: XP.beforeEmail }; }

// ── Invoices ──────────────────────────────────────────────────────────────

router.get('/api/invoicing/invoices', safe(async (req, res) => {
  const f = { ...req.query };
  if (f.practitionerId && !UUID_RE.test(f.practitionerId)) delete f.practitionerId;
  if (f.tripId && !UUID_RE.test(f.tripId)) delete f.tripId;
  // A date filter that is not a real day is refused, never dropped silently or sent to the database (audit E8).
  if (['from', 'to', 'sessionFrom', 'sessionTo', 'dueFrom', 'dueTo'].some(k => f[k] && !S.isYmd(f[k]))) return res.status(400).json({ error: 'Choose a valid date' });
  if (['minTotal', 'maxTotal'].some(k => f[k] != null && f[k] !== '' && !/^\d+(\.\d{1,2})?$/.test(String(f[k])))) return res.status(400).json({ error: 'Amounts must be a number of dollars' });
  if (f.limit != null && !(/^\d+$/.test(String(f.limit)) && Number(f.limit) >= 1)) return res.status(400).json({ error: 'limit must be a whole number of at least 1' });
  if (f.offset != null && !/^\d+$/.test(String(f.offset))) return res.status(400).json({ error: 'offset must be a whole number' });
  if (f.mmm && !/^[1-7]$/.test(String(f.mmm))) delete f.mmm;
  res.json(await Life.listInvoices(pool, orgId(req), f, { tz: await tz(req) }));
}));

router.get('/api/invoicing/invoices/:id', uuidParam('id'), safe(async (req, res) => {
  // Settings are read once (business profile + timezone together), then the invoice.
  const business = await Settings.businessProfile(pool, orgId(req));
  const d = await Life.getInvoiceDetail(pool, orgId(req), req.params.id, { tz: business.timezone || 'Australia/Perth' });
  if (!d) return res.status(404).json({ error: 'Invoice not found' });
  delete business.timezone;
  const undo = await Life.undoInfo(pool, orgId(req), req.params.id);
  // An open draft is likely to be finalised next: read Splose's numbers now, in the background (9 Dec 2026).
  if (Life.EDITABLE_STATUSES.includes(d.invoice.status)) warmSploseNumbers(orgId(req));
  res.json({ ...d, business, undo });
}));

router.patch('/api/invoicing/invoices/:id', uuidParam('id'), safe(async (req, res) => {
  const body = { ...(req.body || {}) };
  const remember = body.remember === true; delete body.remember;
  const RECIPIENT = ['payerName', 'payerEmail', 'payerReference', 'payerType'];
  if (!(remember && RECIPIENT.some(k => k in body))) {
    return res.json(await Life.updateDraftHeader({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, patch: body }));
  }
  // "remember" (audit A3): the recipient is saved on the client AND on this invoice in
  // one transaction, recorded as ONE step — so one Undo puts both back, and the next
  // run cannot bring an undone edit back from the profile. The client's other open
  // drafts follow the profile.
  const out = await Life.withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(`SELECT client_id FROM invoices WHERE id = $1 AND organisation_id = $2`, [req.params.id, orgId(req)]);
    if (!inv) throw Object.assign(new Error('Invoice not found'), { status: 404 });
    if (!inv.client_id) return Life.updateDraftHeaderTx(tx, { orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, patch: body });
    const profileBody = Object.fromEntries(RECIPIENT.filter(k => k in body).map(k => [k, body[k]]));
    const before = await BP.getProfile(tx, orgId(req), inv.client_id);
    await saveClientProfile(tx, req, inv.client_id, profileBody, null);
    const r = await Life.updateDraftHeaderTx(tx, { orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, patch: body,
      profileBefore: Life.profileSnapshot(before) });
    const applied = await QF.applyProfileToDrafts(tx, { orgId: orgId(req), userId: req.user.id, clientId: inv.client_id });
    return { ...r, applied };
  });
  res.json(out);
}));

router.post('/api/invoicing/invoices/:id/regenerate', uuidParam('id'), safe(async (req, res) => {
  const { rows: [inv] } = await pool.query(
    `SELECT id, status, client_id, trip_id, to_char(period_start,'YYYY-MM-DD') AS ps, to_char(period_end,'YYYY-MM-DD') AS pe
       FROM invoices WHERE id = $1 AND organisation_id = $2`, [req.params.id, orgId(req)]);
  if (!inv) return res.status(404).json({ error: 'Invoice not found' });
  if (!Life.EDITABLE_STATUSES.includes(inv.status)) return res.status(409).json({ error: 'Only a draft can be regenerated', code: 'INVOICE_LOCKED' });
  // From the invoice page: catch a changed draft up in the background (no waiting).
  if ((req.body || {}).background && !inv.trip_id) {
    return res.status(202).json({ job: RJ.startRun({ pool, orgId: orgId(req), userId: req.user.id, from: inv.ps, to: inv.pe, clientIds: [inv.client_id] }) });
  }
  const result = inv.trip_id
    ? await Trips.generateTripInvoices({ pool, orgId: orgId(req), userId: req.user.id, tripId: inv.trip_id })
    : await Gen.runInvoicing({ pool, orgId: orgId(req), userId: req.user.id, from: inv.ps, to: inv.pe, clientIds: [inv.client_id], kind: 'NORMAL' });
  res.json(result);
}));

// A draft that was never finalised can be deleted (audited). Its sessions come back on the next run.
router.delete('/api/invoicing/invoices/:id', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.withTx(pool, tx => QF.deleteDraft(tx, { orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id })));
}));

router.post('/api/invoicing/invoices/:id/finalise', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.finalise({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id }));
}));

function warmSploseNumbers(org) {
  Settings.ensureSettings(pool, org)
    .then(st => { if (st.sploseInvoiceCheck !== false) SB.warmNumberCheck(org); })
    .catch(() => {});
}

// Voiding an invoice that is in Xero voids the Xero copy first; if Xero says no, nothing changes.
async function voidInXeroFirst(req, invoiceId = req.params.id) {
  // Everything Opal would refuse is refused before Xero is touched.
  await Life.assertVoidable({ pool, orgId: orgId(req), invoiceId, reason: (req.body || {}).reason });
  await XP.beforeVoid({ pool, orgId: orgId(req), userId: req.user.id, invoiceId });
}

/** Void one invoice: Xero copy first, then Opal (the single Void button and bulk Void). */
async function voidOne(req, invoiceId) {
  await voidInXeroFirst(req, invoiceId);
  return Life.voidInvoice({ pool, orgId: orgId(req), userId: req.user.id, invoiceId, reason: (req.body || {}).reason });
}

router.post('/api/invoicing/invoices/:id/void', uuidParam('id'), safe(async (req, res) => {
  const r = await voidOne(req, req.params.id);
  res.json({ status: r.status, notOnDraft: r.notOnDraft });
}));

/**
 * Bulk actions on the invoice list (9 Dec 2026): Finalise, Delete or Void the
 * ticked invoices, one at a time through the SAME code as the single-invoice
 * buttons — each invoice is accepted or refused on its own, by exactly the
 * rules its own button has, and every result is reported. An invoice that is
 * refused leaves the others alone. One bulk action per organisation at a time.
 */
const BULK_ACTIONS = {
  finalise: (req, id) => Life.finalise({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: id }).then(() => 'READY'),
  delete: (req, id) => Life.withTx(pool, tx => QF.deleteDraft(tx, { orgId: orgId(req), userId: req.user.id, invoiceId: id })).then(() => 'DELETED'),
  void: (req, id) => voidOne(req, id).then(r => r.status),
};
const BULK_MAX = 100;
const bulkRunning = new Set();
router.post('/api/invoicing/invoices/bulk', safe(async (req, res) => {
  const b = req.body || {};
  const run = Object.prototype.hasOwnProperty.call(BULK_ACTIONS, b.action) ? BULK_ACTIONS[b.action] : null;
  if (!run) return res.status(400).json({ error: 'Choose Finalise, Delete or Void', code: 'BAD_ACTION' });
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))] : [];
  if (!ids.length || ids.some(id => !UUID_RE.test(id))) return res.status(400).json({ error: 'Choose at least one invoice' });
  if (ids.length > BULK_MAX) return res.status(400).json({ error: `Choose at most ${BULK_MAX} invoices at a time`, code: 'TOO_MANY' });
  if (b.action === 'void' && !(typeof b.reason === 'string' && b.reason.trim())) return res.status(400).json({ error: 'Give a reason for voiding', code: 'REASON_REQUIRED' });
  const org = orgId(req);
  if (bulkRunning.has(org)) return res.status(409).json({ error: 'Another bulk action is still running', code: 'BULK_RUNNING' });
  bulkRunning.add(org);
  const results = [];
  try {
    const { rows } = await pool.query(`SELECT id, invoice_number, client_name FROM invoices WHERE id = ANY($1::uuid[]) AND organisation_id = $2`, [ids, org]);
    const known = new Map(rows.map(r => [r.id, r]));
    for (const id of ids) {
      const inv = known.get(id);
      const base = { id, number: inv ? inv.invoice_number : null, client: inv ? inv.client_name : null };
      if (!inv) { results.push({ ...base, ok: false, code: 'NOT_FOUND', message: 'Invoice not found' }); continue; }
      try {
        const status = await run(req, id);
        results.push({ ...base, ok: true, status });
      } catch (e) {
        const own = (e && e.status && e.status < 500) || /^(XERO_|FINALISE_FAILED$)/.test(String((e && e.code) || ''));
        if (!own) log.error('bulk invoice action failed', { action: b.action, error: e });
        results.push({ ...base, ok: false, code: (e && e.code) || 'ERROR', message: own ? e.message : `Could not ${b.action} this invoice` });
      }
    }
  } finally { bulkRunning.delete(org); }
  const done = results.filter(r => r.ok).length;
  res.json({ action: b.action, done, failed: results.length - done, results });
}));

// Restore a voided invoice as a draft (owner, 3 Dec 2026). Audited.
router.post('/api/invoicing/invoices/:id/restore', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.restoreVoided({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, reason: (req.body || {}).reason }));
}));

router.post('/api/invoicing/invoices/:id/reissue', uuidParam('id'), safe(async (req, res) => {
  await voidInXeroFirst(req);
  res.json(await Life.voidAndReissue({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, reason: (req.body || {}).reason }));
}));

router.post('/api/invoicing/invoices/:id/payments', uuidParam('id'), safe(async (req, res) => {
  // An invoice copied to Xero is paid in Xero (bank feed); payments come back with "Update payments from Xero".
  if (await XP.isLinked(pool, req.params.id)) {
    return res.status(409).json({ error: 'This invoice is in Xero. Record the payment in Xero, then use "Update payments from Xero".', code: 'PAID_IN_XERO' });
  }
  res.status(201).json(await Life.recordPayment({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, input: req.body || {} }));
}));

router.post('/api/invoicing/invoices/:id/mark-sent', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.markSent({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, sentTo: (req.body || {}).sentTo, via: 'manual' }));
}));

router.post('/api/invoicing/invoices/:id/email', uuidParam('id'), safe(async (req, res) => {
  const b = req.body || {};
  const str = v => (typeof v === 'string' && v.trim() ? v : null);
  res.json(await Life.emailInvoice({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, to: str(b.to),
    subject: str(b.subject), body: str(b.body), resend: b.resend === true, hooks: sendHooks() }));
}));

// ── Lifecycle (migration 098): revert, email draft, SMS, manual payment overrides ──

router.post('/api/invoicing/invoices/:id/revert', uuidParam('id'), safe(async (req, res) => {
  res.json(await Delivery.revertToDraft({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, reason: (req.body || {}).reason }));
}));

router.get('/api/invoicing/invoices/:id/email-draft', uuidParam('id'), safe(async (req, res) => {
  res.json({ ...(await Delivery.emailDraft(pool, orgId(req), req.params.id)), sms: { enabled: Delivery.smsEnabled(), available: Delivery.smsAvailable() } });
}));

router.post('/api/invoicing/invoices/:id/sms', uuidParam('id'), safe(async (req, res) => {
  const b = req.body || {};
  res.json(await Delivery.sendSms({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, to: b.to, text: typeof b.text === 'string' ? b.text : null, hooks: sendHooks() }));
}));

router.post('/api/invoicing/invoices/:id/mark-paid', uuidParam('id'), safe(async (req, res) => {
  const b = req.body || {};
  res.json(await Delivery.markPaid({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, reason: b.reason, paidOn: b.paidOn }));
}));

router.post('/api/invoicing/invoices/:id/cancel-payment', uuidParam('id'), safe(async (req, res) => {
  res.json(await Delivery.cancelPayment({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, reason: (req.body || {}).reason }));
}));

// Bulk send: every finalised invoice not yet sent (the popup's list).
router.get('/api/invoicing/bulk-send/candidates', safe(async (req, res) => {
  res.json({ invoices: await Delivery.unsentFinal(pool, orgId(req)) });
}));

// Copy one final invoice to Xero now (catch-up for invoices sent before the copy was on).
router.post('/api/invoicing/invoices/:id/xero', uuidParam('id'), safe(async (req, res) => {
  res.json(await XP.pushInvoice({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id }));
}));

// Payments: read from Xero onto every open invoice copied there.
router.post('/api/invoicing/xero/sync-payments', safe(async (req, res) => {
  if (!XP.isEnabled()) return res.status(409).json({ error: 'Copying invoices to Xero is switched off', code: 'XERO_PUSH_DISABLED' });
  res.json(await XP.syncPayments({ pool, orgId: orgId(req), userId: req.user.id }));
}));

// "Send selected": finalise, copy to Xero (when on), email — each invoice once.
router.post('/api/invoicing/invoices/send-batch', safe(async (req, res) => {
  const ids = Array.isArray((req.body || {}).ids) ? req.body.ids : [];
  if (!ids.length || ids.some(id => !UUID_RE.test(String(id)))) return res.status(400).json({ error: 'Choose at least one invoice' });
  res.json(await Life.sendBatch({ pool, orgId: orgId(req), userId: req.user.id, ids, hooks: sendHooks() }));
}));

function sendPdf(req, res, bytes, fileName) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', contentDisposition(req.query.disposition === 'inline' ? 'inline' : 'attachment', fileName));
  res.send(bytes);
}

router.get('/api/invoicing/invoices/:id/pdf', uuidParam('id'), safe(async (req, res) => {
  const { rows } = await pool.query(`SELECT 1 FROM invoices WHERE id = $1 AND organisation_id = $2`, [req.params.id, orgId(req)]);
  if (!rows.length) return res.status(404).json({ error: 'Invoice not found' });
  // Previews are rendered without storing a version; an explicit download stores the draft version.
  const out = await Life.currentPdf({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, store: req.query.disposition !== 'inline' });
  sendPdf(req, res, out.bytes, out.fileName);
}));

router.get('/api/invoicing/documents/:docId', uuidParam('docId'), safe(async (req, res) => {
  const r = await Life.readDocument(pool, orgId(req), req.params.docId);
  if (!r) return res.status(404).json({ error: 'Document not found' });
  sendPdf(req, res, r.bytes, r.doc.file_name);
}));

router.get('/api/invoicing/invoices/:id/audit', uuidParam('id'), safe(async (req, res) => {
  const { rows } = await pool.query(`SELECT 1 FROM invoices WHERE id = $1 AND organisation_id = $2`, [req.params.id, orgId(req)]);
  if (!rows.length) return res.status(404).json({ error: 'Invoice not found' });
  res.json({ events: await listAudit(pool, orgId(req), { invoiceId: req.params.id }) });
}));

/** The NDIS support items the line editor offers (standard and Early Intervention, every claim type). */
router.get('/api/invoicing/item-codes', (req, res) => {
  res.json({ groups: require('./billing/ndis-item-codes').ITEM_CODE_GROUPS });
});

router.patch('/api/invoicing/invoices/:id/lines/:lineId', uuidParam('id', 'lineId'), safe(async (req, res) => {
  res.json(await Life.editLine({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, lineId: req.params.lineId, patch: req.body || {} }));
}));

router.post('/api/invoicing/invoices/:id/lines/:lineId/remove', uuidParam('id', 'lineId'), safe(async (req, res) => {
  res.json(await Life.setLineStatus({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, lineId: req.params.lineId, remove: true, reason: (req.body || {}).reason }));
}));

router.post('/api/invoicing/invoices/:id/lines/:lineId/restore', uuidParam('id', 'lineId'), safe(async (req, res) => {
  res.json(await Life.setLineStatus({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, lineId: req.params.lineId, remove: false, reason: (req.body || {}).reason }));
}));

// Undo the latest hand edit on a draft (owner, 3 Dec 2026). Audited; press again to step further back.
router.post('/api/invoicing/invoices/:id/undo', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.undoLastEdit({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id }));
}));

// Throw away the manual line changes on one draft and follow the calendar again (owner, 31 Dec 2026).
router.post('/api/invoicing/invoices/:id/resync', uuidParam('id'), safe(async (req, res) => {
  res.json(await Life.resyncToCalendar({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id }));
}));

router.post('/api/invoicing/invoices/:id/lines', uuidParam('id'), safe(async (req, res) => {
  res.status(201).json(await Life.addManualLine({ pool, orgId: orgId(req), userId: req.user.id, invoiceId: req.params.id, input: req.body || {} }));
}));

// ── Calendar integration ──────────────────────────────────────────────────

// Calendar billing icon status: GET /api/invoicing/event-billing-status (event-billing-status-routes.js).

/** Invoice numbers + billing marks for a set of calendar events (badges). */
router.post('/api/invoicing/events/links', safe(async (req, res) => {
  const ids = Array.isArray((req.body || {}).eventIds) ? req.body.eventIds.filter(id => UUID_RE.test(String(id))).slice(0, 500) : [];
  if (!ids.length) return res.json({ links: {} });
  const { rows } = await pool.query(
    `SELECT e.id AS event_id, ceb.attendance, e.location, e.manual_location, e.is_teams_meeting, e.event_type,
            cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source, cem.reason AS mmm_set_reason,
            (SELECT json_agg(json_build_object('invoiceId', i.id, 'invoiceNumber', i.invoice_number, 'status', i.status,
                                               'component', l.component, 'lineStatus', l.line_status) ORDER BY i.created_at)
               FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
              WHERE l.calendar_event_id = e.id AND l.line_status IN ('ACTIVE','REMOVED')) AS invoices
       FROM events e JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id
      WHERE e.id = ANY($1::uuid[]) AND u.organisation_id = $2`, [ids, orgId(req)]);
  const links = {};
  for (const r of rows) {
    if (r.invoices || r.attendance) links[r.event_id] = { attendance: r.attendance, invoices: r.invoices || [] };
  }
  // The session's MMM zone is only described for a single event (the block-detail panel), not for badge batches.
  if (ids.length === 1 && rows[0]) {
    const r = rows[0];
    links[r.event_id] = links[r.event_id] || { attendance: null, invoices: [] };
    links[r.event_id].mmm = mmmFor(r);
  }
  res.json({ links });
}));

router.get('/api/invoicing/events/:eventId', uuidParam('eventId'), safe(async (req, res) => {
  const { rows: [ev] } = await pool.query(
    `SELECT e.id, e.title, e.start_time, e.end_time, e.client_id, e.client_name, e.location, e.manual_location, e.status,
            e.event_type, e.is_deleted, e.is_teams_meeting, u.name AS practitioner_name, ceb.attendance, ceb.reason AS attendance_reason,
            cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source, cem.reason AS mmm_set_reason,
            e.custom_metadata->'booking'->>'group' AS booking_group
       FROM events e JOIN users u ON u.id = e.user_id LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id
      WHERE e.id = $1 AND u.organisation_id = $2`, [req.params.eventId, orgId(req)]);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  ev.mmm = mmmFor(ev);
  const { rows: lines } = await pool.query(
    `SELECT l.id, l.component, l.line_status, l.amount, l.description, i.id AS invoice_id, i.invoice_number, i.status
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE l.calendar_event_id = $1 ORDER BY l.created_at`, [ev.id]);
  res.json({ event: ev, lines });
}));

router.put('/api/invoicing/events/:eventId/attendance', uuidParam('eventId'), safe(async (req, res) => {
  const { attendance, reason } = req.body || {};
  if (attendance != null && !['COMPLETED', 'DID_NOT_ATTEND', 'CANCELLED', 'NOT_BILLABLE'].includes(attendance)) {
    return res.status(400).json({ error: 'Invalid attendance' });
  }
  const { rows: [ev] } = await pool.query(
    `SELECT e.id FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND u.organisation_id = $2`, [req.params.eventId, orgId(req)]);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  await Life.withTx(pool, async tx => {
    await Approval.setAttendance(tx, { orgId: orgId(req), userId: req.user.id, eventId: ev.id, attendance: attendance == null ? null : attendance, reason });
  });
  res.json({ ok: true });
}));

function mmmFor(r) {
  return SessionMmm.describe({ setZone: r.mmm_set_zone, setSource: r.mmm_set_source, setReason: r.mmm_set_reason,
    address: DR.eventAddress(r), telehealth: !!r.is_teams_meeting || r.event_type === 'teams_meeting' });
}

/** Owner sets (1–7, reason required) or clears (null) the MMM zone one session is billed at. */
router.put('/api/invoicing/events/:eventId/mmm', uuidParam('eventId'), safe(async (req, res) => {
  const body = req.body || {};
  const zone = body.zone == null || body.zone === '' ? null : SessionMmm.validZone(body.zone);
  if (body.zone != null && body.zone !== '' && zone == null) return res.status(400).json({ error: 'Zone must be MM1–MM7' });
  const reason = String(body.reason || '').trim().slice(0, 1000);
  if (zone != null && reason.length < 3) return res.status(400).json({ error: 'A reason is required to set a session\'s MMM zone' });
  const { rows: [ev] } = await pool.query(
    `SELECT e.id FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND u.organisation_id = $2`, [req.params.eventId, orgId(req)]);
  if (!ev) return res.status(404).json({ error: 'Event not found' });
  await Life.withTx(pool, async tx => {
    await SessionMmm.setOwnerZone(tx, { orgId: orgId(req), eventId: ev.id, zone, reason: reason || null, userId: req.user.id });
    // Drafts holding this session are recalculated on the next run; finalised ones are flagged like any source change.
    await tx.query(`SELECT billing_flag_event_change_for($1, $2)`, [ev.id, zone == null ? 'MMM zone cleared' : `MMM zone set to MM${zone}`]);
  });
  const { rows: [r] } = await pool.query(
    `SELECT e.location, e.manual_location, e.is_teams_meeting, e.event_type, cem.mmm_zone AS mmm_set_zone, cem.source AS mmm_set_source,
            cem.reason AS mmm_set_reason FROM events e LEFT JOIN calendar_event_mmm cem ON cem.event_id = e.id WHERE e.id = $1`, [ev.id]);
  res.json({ ok: true, mmm: mmmFor(r) });
}));

// ── Needs attention ───────────────────────────────────────────────────────

router.get('/api/invoicing/issues', safe(async (req, res) => {
  const status = ['OPEN', 'RESOLVED', 'DISMISSED'].includes(req.query.status) ? req.query.status : 'OPEN';
  res.json({ issues: await Issues.listIssues(pool, orgId(req), { status, type: req.query.type || null, clientId: req.query.clientId || null }) });
}));

router.post('/api/invoicing/issues/:id/dismiss', uuidParam('id'), safe(async (req, res) => {
  // One click, no note (owner, 29 Nov 2026); a dismissed item is never raised again for
  // the work it held — a client zone item covers only the sessions held now [ATTENTION-3].
  const reason = String((req.body || {}).reason || '').trim() || 'Dismissed';
  // A charge waiting for an owner is approved or taken off, never waved away.
  const { rows: [held] } = await pool.query(
    `SELECT 1 FROM billing_issues WHERE id = $1 AND organisation_id = $2 AND status = 'OPEN' AND severity = 'BLOCKING' AND issue_type = ANY($3::text[])`,
    [req.params.id, orgId(req), Approval.TYPES]);
  if (held) return res.status(409).json({ error: 'An owner must approve this charge or take it off', code: 'NEEDS_APPROVAL' });
  const r = await Life.withTx(pool, async tx => {
    const { rows: [it] } = await tx.query(
      `UPDATE billing_issues SET status = 'DISMISSED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = $4
        WHERE id = $1 AND organisation_id = $2 AND status = 'OPEN' RETURNING id, issue_type, invoice_id, client_id`,
      [req.params.id, orgId(req), req.user.id, reason.slice(0, 1000)]);
    if (!it) return null;
    if (it.issue_type === 'SOURCE_CHANGED_AFTER_FINALISE' && it.invoice_id) {
      const { rows: [{ n }] } = await tx.query(
        `SELECT COUNT(*)::int AS n FROM billing_issues WHERE invoice_id = $1 AND status = 'OPEN' AND issue_type = 'SOURCE_CHANGED_AFTER_FINALISE'`, [it.invoice_id]);
      if (!n) await tx.query(`UPDATE invoices SET source_changed_after_finalise = FALSE, updated_at = NOW() WHERE id = $1`, [it.invoice_id]);
    }
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'issue.dismissed', entityType: 'billing_issue',
      entityId: it.id, invoiceId: it.invoice_id, after: { issueType: it.issue_type }, reason });
    // A recipient item that is the reason a draft is held comes straight back
    // (same transaction): the draft is never held with no item to say why (fix12 G1-1).
    if (['CLIENT_MISSING_PAYER', 'NDIS_NUMBER_MISSING'].includes(it.issue_type) && it.client_id) {
      await Gen.reraiseDismissedRecipients(tx, orgId(req), req.user.id, { clientId: it.client_id });
      const { rows: [again] } = await tx.query(`SELECT status FROM billing_issues WHERE id = $1`, [it.id]);
      it.reraised = !!again && again.status === 'OPEN';
    }
    // A missing date of birth leaves the item code undecided: while it is still
    // missing the item stays open (same row) — a Dismiss never makes a provisional
    // draft finalisable (master review; early intervention by age, 7 Dec 2026).
    if (it.issue_type === 'CLIENT_DOB_MISSING' && it.client_id) {
      const p = await BP.getProfile(tx, orgId(req), it.client_id);
      if (!(p && p.date_of_birth)) {
        await tx.query(`UPDATE billing_issues SET status = 'OPEN', resolved_at = NULL, resolved_by_user_id = NULL, resolution_note = NULL WHERE id = $1`, [it.id]);
        it.reraised = true;
      }
    }
    // A likely duplicate keeps work off the invoice until it is answered: a
    // Dismiss is not an answer, so it stays open.
    if (it.issue_type === 'LIKELY_DUPLICATE') {
      await tx.query(`UPDATE billing_issues SET status = 'OPEN', resolved_at = NULL, resolved_by_user_id = NULL, resolution_note = NULL WHERE id = $1`, [it.id]);
      it.reraised = true;
    }
    return it;
  });
  if (!r) {
    // Already closed (a second press of Dismiss, or fixed meanwhile): say what it is now,
    // not "not found" — the item is no longer open either way (audit B203).
    const { rows: [now] } = await pool.query(
      `SELECT status FROM billing_issues WHERE id = $1 AND organisation_id = $2`, [req.params.id, orgId(req)]);
    if (!now) return res.status(404).json({ error: 'Attention item not found' });
    return res.json({ ok: true, already: now.status });
  }
  if (r.reraised) return res.json({ ok: true, reraised: true, message: r.issue_type === 'LIKELY_DUPLICATE'
    ? 'This work is not billed until you say whether it is a duplicate, so it stays open.'
    : 'This holds the draft until the client’s details are filled in, so it stays open.' });
  res.json({ ok: true });
}));

/** Reprocess: re-run invoicing over the issue's scope after the record was fixed. */
/**
 * Quick fix for one attention item (no full run):
 *  - payer / NDIS number: the pop-up saved the client's profile first (remembered for
 *    every later run); this copies it onto the client's open drafts at once.
 *  - case noting missing: { minutes } adds a case-noting line after the session,
 *    or { leaveOff: true } leaves it off (remembered: not raised again).
 *  - address / MMM: the profile or session zone was saved; the client's drafts are
 *    recalculated in the background.
 */
// "Check Splose invoicing" → Check now: one look at Splose straight away (6 Dec 2026).
router.post('/api/invoicing/splose-watch/run', safe(async (req, res) => {
  const out = await require('./billing/splose-watch').watchOrg({ pool, orgId: orgId(req), reprice: RJ.repriceNow, fresh: true });
  res.json(out);
}));

router.post('/api/invoicing/issues/:id/quick-fix', uuidParam('id'), safe(async (req, res) => {
  const { rows: [it] } = await pool.query(
    `SELECT b.*, b.calendar_event_id::text AS event_id, to_char(b.service_date,'YYYY-MM-DD') AS sd FROM billing_issues b
      WHERE b.id = $1 AND b.organisation_id = $2`, [req.params.id, orgId(req)]);
  if (!it) return res.status(404).json({ error: 'Attention item not found' });
  const body = req.body || {};
  const o = orgId(req); const u = req.user.id;
  // A fix that writes the answer onto the session, the address memory or the
  // item itself is only taken while the item is still open: a list loaded before
  // the calendar (or someone else) fixed it must not overwrite that fix [ATTENTION-1].
  const ALREADY_FIXED = { error: 'This item is already fixed — reload Needs attention', code: 'ALREADY_FIXED' };
  const writesFromForm = ['EVENT_NO_LOCATION', 'TRAVEL_ROUTE_FAILED', 'SESSION_MMM_UNRESOLVED', 'SESSION_MMM_REVIEW', 'LIKELY_DUPLICATE'].includes(it.issue_type)
    || (it.issue_type === 'CASE_NOTE_MISSING' && body.leaveOff);
  if (writesFromForm && it.status !== 'OPEN') return res.status(409).json(ALREADY_FIXED);
  if (QF.RECIPIENT_ISSUES.includes(it.issue_type)) {
    if (!it.client_id) return res.status(409).json({ error: 'This item has no client' });
    // Only a real answer fixes it (audit B1): the client must now have what this item asks for.
    const p = await BP.getProfile(pool, o, it.client_id);
    if (it.issue_type === 'CLIENT_MISSING_PAYER' && !BP.resolvePayer(p)) return res.status(400).json({ error: 'Enter the payer’s name', code: 'STILL_MISSING' });
    if (it.issue_type === 'NDIS_NUMBER_MISSING' && BP.ndisNumberRequired(p) && !(p && p.ndis_number)) return res.status(400).json({ error: 'Enter the NDIS number', code: 'STILL_MISSING' });
    return res.json(await Life.withTx(pool, tx => QF.applyProfileToDrafts(tx, { orgId: o, userId: u, clientId: it.client_id })));
  }
  // A no-show, or travel on a cancelled session (owner, 31 Dec 2026): approve it, or take it off.
  if (Approval.TYPES.includes(it.issue_type)) {
    if (it.status !== 'OPEN') return res.status(409).json(ALREADY_FIXED);
    if (body.decision === 'APPROVE') {
      if (req.user.role !== 'owner') return res.status(403).json({ error: 'Only an owner can approve this charge', code: 'OWNER_ONLY' });
      await Life.withTx(pool, tx => Approval.approve(tx, { orgId: o, userId: u, issueId: it.id }));
      return res.json({ ok: true, approved: true });
    }
    if (body.decision !== 'DO_NOT_CHARGE') return res.status(400).json({ error: 'Choose an answer' });
    if (it.issue_type === 'CANCELLED_TRAVEL_CHARGED') {
      return res.json({ ok: true, ...await Life.withTx(pool, tx => Approval.removeTravel(tx, { orgId: o, userId: u, issue: it })) });
    }
    await Life.withTx(pool, tx => Approval.setAttendance(tx, { orgId: o, userId: u, eventId: it.event_id, attendance: 'NOT_BILLABLE', reason: 'No-show not charged' }));
    return res.status(202).json({ ok: true, job: RJ.startRun({ pool, orgId: o, userId: u, from: it.sd, to: it.sd, clientIds: [it.client_id] }) });
  }
  if (it.issue_type === 'CASE_NOTE_MISSING') {
    if (body.leaveOff) {
      const done = await Life.withTx(pool, async tx => {
        const { rowCount } = await tx.query(
          `UPDATE billing_issues SET status = 'DISMISSED', resolved_at = NOW(), resolved_by_user_id = $3, resolution_note = 'No case noting for this session'
            WHERE id = $1 AND organisation_id = $2 AND status = 'OPEN'`, [it.id, o, u]);
        if (!rowCount) return false;
        await recordAudit(tx, { orgId: o, actorUserId: u, action: 'billing_issue.dismissed', entityType: 'billing_issue', entityId: it.id,
          after: { issueType: it.issue_type }, reason: 'No case noting for this session' });
        return true;
      });
      if (!done) return res.status(409).json(ALREADY_FIXED);
      return res.json({ ok: true, dismissed: true });
    }
    // Case noting is billed only from a case-noting block on the calendar — never typed in here (owner, 1 Dec 2026).
    return res.status(400).json({ error: 'Book a case-noting block on the calendar, or choose No case noting', code: 'BOOK_ON_CALENDAR' });
  }
  // One answer for a calendar block (remembered): report writing, travel blocks, flights.
  if (it.issue_type === 'REPORT_NOT_BILLED') {
    const decision = String(body.decision || '');
    await Life.withTx(pool, tx => QF.decideEvent(tx, { orgId: o, userId: u, eventId: it.event_id, decision }));
    if (decision !== 'BILL') return res.json({ ok: true, decision });
    // Bill it: the client's drafts for that day pick the block up in the background.
    return res.status(202).json({ ok: true, decision, job: RJ.startRun({ pool, orgId: o, userId: u, from: it.sd, to: it.sd, clientIds: [it.client_id] }) });
  }
  // Made in Splose beside a portal block like it: both real, or the same work (billing/splose-origin-work.js).
  if (it.issue_type === 'LIKELY_DUPLICATE') {
    const decision = String(body.decision || '');
    await Life.withTx(pool, tx => QF.answerDuplicate(tx, { orgId: o, userId: u, issue: it, decision }));
    return res.status(202).json({ ok: true, decision, job: RJ.startRun({ pool, orgId: o, userId: u, from: it.sd, to: it.sd, clientIds: [it.client_id] }) });
  }
  if (it.issue_type === 'TRAVEL_BLOCK_NOT_INVOICED') {
    // Travel is billed only from the day's route — a travel block is never added as a line (owner, 1 Dec 2026).
    if (body.decision === 'BILL') return res.status(400).json({ error: 'Travel is billed from the day’s route, not from a travel block', code: 'BILLED_FROM_ROUTE' });
    return res.json(await Life.withTx(pool, tx => QF.decideEvent(tx, { orgId: o, userId: u, eventId: it.event_id, decision: 'NOT_BILLABLE' })));
  }
  if (it.issue_type === 'TRAVEL_BLOCK_NO_CLIENT' || it.issue_type === 'FLIGHT_NO_TRIP') {
    if (body.decision !== 'NOT_BILLABLE') return res.status(400).json({ error: 'Choose an answer' });
    return res.json(await Life.withTx(pool, tx => QF.decideEvent(tx, { orgId: o, userId: u, eventId: it.event_id, decision: 'NOT_BILLABLE' })));
  }
  // A session with no location (owner, 6 Dec 2026): the address goes on the
  // session itself — the calendar, its travel and its invoice all read it there —
  // and, when the client has no address yet, becomes the client's address too
  // (which their other sessions with no location take). The calendar → invoicing
  // trigger re-prices the changed sessions within seconds.
  if (it.issue_type === 'EVENT_NO_LOCATION') {
    const address = String(body.address || '').trim().slice(0, 500);
    if (address.length < 5) return res.status(400).json({ error: 'Enter the session address' });
    // An address nobody can place is refused, never billed as if it were somewhere (audit B6):
    // it must name a WA suburb or postcode, or the maps lookup must find it.
    if (!(await addressIsPlaceable(address))) {
      return res.status(400).json({ error: 'That address could not be found. Enter the street, suburb and postcode (e.g. 12 Smith St, Perth WA 6000).', code: 'ADDRESS_NOT_FOUND' });
    }
    const out = await Life.withTx(pool, async tx => {
      const { rows: [cur] } = await tx.query(
        `SELECT e.id, e.location, e.manual_location FROM events e JOIN users u ON u.id = e.user_id
          WHERE e.id = $1 AND u.organisation_id = $2 AND COALESCE(e.is_deleted, FALSE) = FALSE FOR UPDATE OF e`, [it.event_id, o]);
      if (!cur) return null;
      // The session got its address meanwhile (on the calendar, or a double-submit): keep it [ATTENTION-1].
      // An item raised about text that names no place (main's B101/B302) records that text: the
      // session still holding exactly it is what this fix is for, so only a different address counts.
      const curAddr = String(DR.eventAddress(cur) || '').trim();
      const raisedAbout = String((it.fix_target && it.fix_target.address) || '').trim();
      if (curAddr && curAddr !== raisedAbout) return { conflict: true };
      // A location typed on the calendar is kept as its manual override
      // (manual_location), which billing reads first: the answer replaces that
      // too, or the run would keep reading the old text and raise the item again
      // (audit B201). Its old pin was for the old text, so it goes.
      const { rows: [ev] } = await tx.query(
        `UPDATE events e SET location = $3::text,
                manual_location = CASE WHEN e.manual_location IS NULL OR e.manual_location::text IN ('', 'null', '""', '{}') THEN e.manual_location
                                       ELSE jsonb_build_object('address', $3::text, 'lat', NULL, 'lng', NULL) END
           FROM users u
          WHERE u.id = e.user_id AND e.id = $1 AND u.organisation_id = $2 AND COALESCE(e.is_deleted, FALSE) = FALSE
          RETURNING e.id::text AS id, e.client_id`, [it.event_id, o, address]);
      if (!ev) return null;
      let clientSessions = [];
      if (body.saveForClient !== false && ev.client_id) {
        const p = await BP.getProfile(tx, o, String(ev.client_id));
        if (!(p && p.service_address && String(p.service_address).trim())) {
          await BP.upsertProfile(tx, o, String(ev.client_id), u, { serviceAddress: address });
          clientSessions = await ClientAddr.applyToClientEvents(tx, { orgId: o, clientId: String(ev.client_id), address });
        }
      }
      await recordAudit(tx, { orgId: o, actorUserId: u, action: 'event.location_set', entityType: 'event', entityId: ev.id,
        after: { address, savedForClient: clientSessions.length > 0 || body.saveForClient !== false, otherSessions: clientSessions.length },
        reason: 'Needs attention fix' });
      return { eventId: ev.id, otherSessions: clientSessions.length };
    });
    if (!out) return res.status(404).json({ error: 'Session not found' });
    if (out.conflict) return res.status(409).json({ error: 'This session already has an address — reload Needs attention', code: 'ALREADY_FIXED' });
    return res.json({ ok: true, ...out });
  }
  // A session address the map cannot route (owner, 6 Dec 2026) [ATTENTION-5]:
  // the corrected address replaces it on the session (pinned, so an Outlook
  // re-sync does not bring the old text back) and, when the client's own address
  // was the same unroutable one, on the client too. The calendar → invoicing
  // trigger re-prices the day; the item clears once the route is found.
  if (it.issue_type === 'TRAVEL_ROUTE_FAILED') {
    const address = String(body.address || '').trim().slice(0, 500);
    if (address.length < 5) return res.status(400).json({ error: 'Enter the session address' });
    const bad = String((it.fix_target || {}).address || '');
    if (RF.canonAddr(address) === RF.canonAddr(bad)) return res.status(400).json({ error: 'That is the address the map could not find — enter the corrected one', code: 'SAME_ADDRESS' });
    const out = await Life.withTx(pool, async tx => {
      const { rows: [cur] } = await tx.query(
        `SELECT e.id, e.location, e.manual_location, e.client_id FROM events e JOIN users u ON u.id = e.user_id
          WHERE e.id = $1 AND u.organisation_id = $2 AND COALESCE(e.is_deleted, FALSE) = FALSE FOR UPDATE OF e`, [it.event_id, o]);
      if (!cur) return null;
      // The address was already changed (on the calendar, or a double-submit): keep that change [ATTENTION-1].
      if (RF.canonAddr(DR.eventAddress(cur)) !== RF.canonAddr(bad)) return { conflict: true };
      await tx.query(
        `UPDATE events SET location = $2::text, manual_location = jsonb_build_object('address', $2::text, 'source', 'needs_attention'),
                is_manual_location_override = TRUE, updated_at = NOW() WHERE id = $1`, [cur.id, address]);
      let clientUpdated = false;
      if (body.saveForClient !== false && cur.client_id) {
        const p = await BP.getProfile(tx, o, String(cur.client_id));
        if (p && p.service_address && RF.canonAddr(p.service_address) === RF.canonAddr(bad)) {
          await BP.upsertProfile(tx, o, String(cur.client_id), u, { serviceAddress: address });
          clientUpdated = true;
        }
      }
      await recordAudit(tx, { orgId: o, actorUserId: u, action: 'event.location_set', entityType: 'event', entityId: String(cur.id),
        before: { address: bad }, after: { address, clientAddressUpdated: clientUpdated }, reason: 'Needs attention fix: address not found on the map' });
      return { eventId: String(cur.id), clientAddressUpdated: clientUpdated };
    });
    if (!out) return res.status(404).json({ error: 'Session not found' });
    if (out.conflict) return res.status(409).json(ALREADY_FIXED);
    return res.json({ ok: true, ...out });
  }
  // A session's zone: set it, and remember it for the address (migration 097).
  if (it.issue_type === 'SESSION_MMM_UNRESOLVED' || it.issue_type === 'SESSION_MMM_REVIEW' || it.issue_type === 'SESSION_MMM_ASSUMED') {
    const zone = SessionMmm.validZone(body.zone);
    if (zone == null) return res.status(400).json({ error: 'Choose the zone (MM1–MM7)' });
    const { rows: [ev] } = await pool.query(
      `SELECT e.id, e.location, e.manual_location FROM events e JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND u.organisation_id = $2`, [it.event_id, o]);
    if (!ev) return res.status(404).json({ error: 'Session not found' });
    const address = DR.eventAddress(ev);
    // A zone is never remembered for text that names no place (audit B302): enter the address instead.
    if (address && !(await Gen.addressIsPlaceable(address))) {
      return res.status(400).json({ error: `"${String(address).slice(0, 80)}" cannot be found on the map. Enter the session's address on the calendar instead.`, code: 'ADDRESS_NOT_PLACEABLE' });
    }
    await Life.withTx(pool, async tx => {
      // The answer is where the address is, not a rate exception: remembered for the
      // address and still capped at the client's own zone. Only a session with no
      // address keeps it as the session's zone.
      if (!address) await SessionMmm.setOwnerZone(tx, { orgId: o, eventId: ev.id, zone, reason: 'Needs attention fix', userId: u });
      if (address) {
        await tx.query(
          `INSERT INTO billing_address_zones (organisation_id, address_key, address, mmm_zone, set_by_user_id) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (organisation_id, address_key) DO UPDATE SET mmm_zone = EXCLUDED.mmm_zone, address = EXCLUDED.address,
             set_by_user_id = EXCLUDED.set_by_user_id, set_at = NOW()`, [o, Gen.addressKey(address), address.slice(0, 500), zone, u]);
      }
      await recordAudit(tx, { orgId: o, actorUserId: u, action: 'billing.session_zone_set', entityType: 'event', entityId: ev.id,
        after: { zone, rememberedForAddress: !!address }, reason: 'Needs attention fix' });
    });
    return res.status(202).json({ job: RJ.startRun({ pool, orgId: o, userId: u, from: it.sd, to: it.sd,
      practitionerIds: it.practitioner_user_id ? [it.practitioner_user_id] : null }) });
  }
  // A day's work location that is not in the MMM data (G2-1): its zone, remembered
  // for the address, and every day held on it priced again.
  if (it.issue_type === 'WORK_LOCATION_MMM_UNKNOWN') {
    const zone = SessionMmm.validZone(body.zone);
    if (zone == null) return res.status(400).json({ error: 'Choose the zone (MM1–MM7)' });
    const address = it.fix_target && it.fix_target.address ? String(it.fix_target.address) : '';
    if (!address) return res.status(409).json({ error: 'This item names no work location. Set the day’s work location in My Profile.' });
    const key = Gen.addressKey(address);
    const range = await Life.withTx(pool, async tx => {
      await tx.query(
        `INSERT INTO billing_address_zones (organisation_id, address_key, address, mmm_zone, set_by_user_id) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (organisation_id, address_key) DO UPDATE SET mmm_zone = EXCLUDED.mmm_zone, address = EXCLUDED.address,
           set_by_user_id = EXCLUDED.set_by_user_id, set_at = NOW()`, [o, key, address.slice(0, 500), zone, u]);
      await recordAudit(tx, { orgId: o, actorUserId: u, action: 'billing.work_location_zone_set', entityType: 'address', entityId: key,
        after: { address: address.slice(0, 500), zone }, reason: 'Needs attention fix' });
      // Every open item about the same location, whichever day or client.
      const { rows: [r] } = await tx.query(
        `SELECT to_char(MIN(service_date),'YYYY-MM-DD') AS f, to_char(MAX(service_date),'YYYY-MM-DD') AS t,
                array_agg(DISTINCT practitioner_user_id::text) FILTER (WHERE practitioner_user_id IS NOT NULL) AS users
           FROM billing_issues WHERE organisation_id = $1 AND status = 'OPEN' AND issue_type = 'WORK_LOCATION_MMM_UNKNOWN'
            AND (id = $2 OR fix_target->>'address' = $3)`, [o, it.id, address]);
      return r;
    });
    return res.status(202).json({ job: RJ.startRun({ pool, orgId: o, userId: u, from: range.f || it.sd, to: range.t || it.sd,
      practitionerIds: range.users && range.users.length ? range.users : null }) });
  }
  if (it.issue_type === 'CLIENT_ADDRESS_MISSING') {
    const p = it.client_id ? await BP.getProfile(pool, o, it.client_id) : null;
    if (!(p && p.service_address && String(p.service_address).trim())) return res.status(400).json({ error: 'Enter the address', code: 'STILL_MISSING' });
  }
  // Early intervention by age (owner, 7 Dec 2026): only a date of birth on the profile fixes it.
  if (it.issue_type === 'CLIENT_DOB_MISSING') {
    const p = it.client_id ? await BP.getProfile(pool, o, it.client_id) : null;
    if (!(p && p.date_of_birth)) return res.status(400).json({ error: 'Enter the date of birth', code: 'STILL_MISSING' });
  }
  if (['CLIENT_ADDRESS_MISSING', 'MMM_UNRESOLVED', 'MMM_REVIEW', 'CLIENT_DOB_MISSING'].includes(it.issue_type)) {
    // The period of the run that raised it (a client whose sessions were all held has no draft yet).
    const { rows: [p] } = await pool.query(
      `SELECT to_char(period_start,'YYYY-MM-DD') AS f, to_char(period_end,'YYYY-MM-DD') AS t FROM invoice_runs
        WHERE id = $1 AND organisation_id = $2`, [it.run_id, o]);
    // A dated item (a share asked about only on the day it was worked outside MM1 — G2-2):
    // every day the client has the same open item is priced again, not only this one.
    const { rows: [span] } = it.sd && it.client_id ? await pool.query(
      `SELECT to_char(MIN(service_date),'YYYY-MM-DD') AS f, to_char(MAX(service_date),'YYYY-MM-DD') AS t FROM billing_issues
        WHERE organisation_id = $1 AND status = 'OPEN' AND issue_type = $2 AND client_id = $3 AND service_date IS NOT NULL`,
      [o, it.issue_type, it.client_id]) : { rows: [null] };
    // Every session the item holds (heldFrom..heldTo), so the run can vouch for all of them [ATTENTION-2].
    const ft = it.fix_target || {};
    const held = YMD_RE.test(String(ft.heldFrom || '')) && YMD_RE.test(String(ft.heldTo || ''));
    const lows = [it.sd, span && span.f, held && ft.heldFrom].filter(Boolean).sort();
    const highs = [it.sd, span && span.t, held && ft.heldTo].filter(Boolean).sort();
    const from = lows[0] || (p && p.f) || RJ.mondayOf(new Date().toISOString().slice(0, 10));
    const to = highs.pop() || (p && p.t) || new Date().toISOString().slice(0, 10);
    const job = RJ.startRun({ pool, orgId: o, userId: u, from: from <= to ? from : to, to: from <= to ? to : from,
      clientIds: it.client_id ? [it.client_id] : null });
    return res.status(202).json({ job });
  }
  return res.status(400).json({ error: 'This item has no quick fix; use its own button.' });
}));

/** A WA suburb or postcode in it, or the maps provider can place it — the run's own test (audit B101). */
const addressIsPlaceable = address => require('./billing/invoice-generation').addressIsPlaceable(address);

router.post('/api/invoicing/issues/:id/reprocess', uuidParam('id'), safe(async (req, res) => {
  const { rows: [it] } = await pool.query(
    `SELECT b.*, to_char(b.service_date,'YYYY-MM-DD') AS sd FROM billing_issues b WHERE b.id = $1 AND b.organisation_id = $2`,
    [req.params.id, orgId(req)]);
  if (!it) return res.status(404).json({ error: 'Attention item not found' });
  if (it.trip_id) {
    return res.json(await Trips.generateTripInvoices({ pool, orgId: orgId(req), userId: req.user.id, tripId: it.trip_id }));
  }
  let from = it.sd, to = it.sd;
  if (!from) {
    // Client-level issue: re-run the periods of the client's open drafts, else the issue's last 31 days.
    const { rows: [p] } = await pool.query(
      `SELECT to_char(MIN(period_start),'YYYY-MM-DD') AS f, to_char(MAX(period_end),'YYYY-MM-DD') AS t FROM invoices
        WHERE organisation_id = $1 AND client_id = $2 AND status IN ('DRAFT','NEEDS_ATTENTION')`, [orgId(req), it.client_id]);
    const end = new Date(it.last_seen_at).toISOString().slice(0, 10);
    from = (p && p.f) || new Date(Date.parse(end) - 31 * 86400000).toISOString().slice(0, 10);
    to = (p && p.t) || end;
    // A client-level item that held sessions: cover every one of them [ATTENTION-2].
    const ft = it.fix_target || {};
    if (YMD_RE.test(String(ft.heldFrom || '')) && YMD_RE.test(String(ft.heldTo || ''))) {
      if (ft.heldFrom < from) from = ft.heldFrom;
      if (ft.heldTo > to) to = ft.heldTo;
    }
  }
  const result = await Gen.runInvoicing({ pool, orgId: orgId(req), userId: req.user.id, from, to,
    clientIds: it.client_id && !it.sd ? [it.client_id] : null,
    practitionerIds: it.sd && it.practitioner_user_id ? [it.practitioner_user_id] : null, kind: 'NORMAL' });
  const { rows: [after] } = await pool.query(`SELECT status FROM billing_issues WHERE id = $1`, [it.id]);
  res.json({ ...result, issueStatus: after ? after.status : null });
}));

// ── Client billing profiles ───────────────────────────────────────────────

router.get('/api/invoicing/clients', safe(async (req, res) => {
  res.json({ clients: await BP.listProfiles(pool, orgId(req), { search: req.query.q || null }) });
}));

router.get('/api/invoicing/clients/:clientId', safe(async (req, res) => {
  const p = await BP.getProfile(pool, orgId(req), String(req.params.clientId));
  if (!p) return res.status(404).json({ error: 'Client billing profile not found' });
  const ds = await MMM.activeDataset(pool);
  res.json({ profile: p, effectiveMmm: MMM.effectiveMmm(p), mmmDataset: ds ? { version: ds.version, source: ds.source } : null,
    payerHistory: await PD.historyForClient(pool, orgId(req), p.client_id) });
}));

router.put('/api/invoicing/clients/:clientId', safe(async (req, res) => {
  const clientId = String(req.params.clientId).slice(0, 255);
  const body = { ...(req.body || {}) };
  // Picking a payer from the directory copies its details onto the profile.
  let chosen = null;
  if (body.payerId) {
    chosen = UUID_RE.test(String(body.payerId)) ? await PD.getPayer(pool, orgId(req), String(body.payerId)) : null;
    if (!chosen || chosen.archived) return res.status(404).json({ error: 'Payer not found' });
    Object.assign(body, { payerType: chosen.payer_type, payerName: chosen.name, payerEmail: chosen.email,
      payerAddress: chosen.address, payerReference: chosen.reference });
  }
  const { out, applied, dobChanged } = await Life.withTx(pool, async tx => {
    // A run saving this client's first draft right now finishes first, so the new recipient reaches it.
    await Life.holdRuns(tx, orgId(req));
    const before = await BP.getProfile(tx, orgId(req), clientId);
    const after = await saveClientProfile(tx, req, clientId, body, chosen);
    // A changed recipient or NDIS number reaches the client's open drafts in the
    // same step, as the quick fix and the invoice's own edit do: a draft
    // finalised right after never carries what the profile no longer says (audit E101).
    const applied = recipientChanged(before, after)
      ? await QF.applyProfileToDrafts(tx, { orgId: orgId(req), userId: req.user.id, clientId }) : null;
    // Compared as plain dates: a row read straight from pg carries a Date object.
    const dobOf = r => String((r && BP.normaliseProfile({ ...r }).date_of_birth) || '');
    return { out: after, applied, dobChanged: dobOf(before) !== dobOf(after) };
  });
  // Classify now (may geocode) so the owner sees the zone immediately.
  const classified = BP.normaliseProfile(await MMM.ensureClassified(pool, out));
  // A changed date of birth changes the item code the client's work bills under
  // (early intervention by age, owner 7 Dec 2026): their drafts are re-priced now.
  const job = dobChanged ? await repriceClientDrafts(orgId(req), req.user.id, clientId) : null;
  res.json({ profile: classified, effectiveMmm: MMM.effectiveMmm(classified), draftsUpdated: applied ? applied.draftsUpdated : 0,
    ...(job ? { job } : {}) });
}));

/**
 * Re-price one client's open invoices (drafts, and finalised ones not sent) in
 * the background over their periods. Used when their date of birth changes.
 * A client with none has nothing to re-price (the Needs attention quick fix
 * re-runs the held period itself); returns null then.
 */
async function repriceClientDrafts(o, userId, clientId) {
  const { rows: [p] } = await pool.query(
    `SELECT to_char(MIN(period_start),'YYYY-MM-DD') AS f, to_char(MAX(period_end),'YYYY-MM-DD') AS t FROM invoices
      WHERE organisation_id = $1 AND client_id = $2 AND status IN ('DRAFT','NEEDS_ATTENTION','READY')`, [o, clientId]);
  if (p && p.f && p.t) return RJ.startRun({ pool, orgId: o, userId, from: p.f, to: p.t, clientIds: [clientId] });
  // No open invoice, but an open "date of birth missing" item (e.g. the date was
  // cleared after the invoice went out): the periods that raised it are run again,
  // so the item is judged on the date now entered and a sent invoice's code
  // change is flagged — never left open until some later run (G3-8).
  const { rows: [r] } = await pool.query(
    `SELECT to_char(MIN(COALESCE(b.service_date, ir.period_start)),'YYYY-MM-DD') AS f,
            to_char(MAX(COALESCE(b.service_date, ir.period_end)),'YYYY-MM-DD') AS t
       FROM billing_issues b LEFT JOIN invoice_runs ir ON ir.id = b.run_id
      WHERE b.organisation_id = $1 AND b.client_id = $2 AND b.status = 'OPEN' AND b.issue_type = 'CLIENT_DOB_MISSING'`, [o, clientId]);
  if (!r || !r.f || !r.t) return null;
  return RJ.startRun({ pool, orgId: o, userId, from: r.f, to: r.t, clientIds: [clientId] });
}

/** Did a profile save change what an invoice carries for its recipient (payer, NDIS number, plan type, name)? */
function recipientChanged(before, after) {
  if (!before) return true;
  const cols = ['ndis_number', 'management_type', 'participant_name'];
  if (cols.some(c => String(before[c] ?? '') !== String(after[c] ?? ''))) return true;
  return JSON.stringify(BP.resolvePayer(before) || null) !== JSON.stringify(BP.resolvePayer(after) || null);
}

/**
 * Save a client's billing profile (validated, the payer remembered in the
 * directory, audited, the address given to sessions with none). Throws 400
 * with a readable message on a bad value. Returns the saved profile.
 */
async function saveClientProfile(tx, req, clientId, body, chosen) {
  const { errors, values } = BP.validateProfilePatch(body);
  if (errors.length) throw Object.assign(new Error(errors.join('; ')), { status: 400, code: 'INVALID' });
  {
    let r = await BP.upsertProfile(tx, orgId(req), clientId, req.user.id, values);
    // Remember the payer: link the profile to its directory entry, adding a new
    // payer to the directory the first time it is entered.
    if (['payerType', 'payerName', 'payerEmail'].some(k => k in values)) {
      const a = r.after;
      const payer = a.payer_name && a.payer_type
        ? chosen || await PD.ensurePayer(tx, orgId(req), { payerType: a.payer_type, name: a.payer_name, email: a.payer_email,
          address: a.payer_address, reference: a.payer_reference }, req.user.id)
        : null;
      const { rows: [linked] } = await tx.query(
        `UPDATE billing_profiles SET payer_id = $3, payer_source = CASE WHEN $3::uuid IS NULL THEN NULL ELSE 'OWNER' END, payer_source_detail = NULL
          WHERE organisation_id = $1 AND client_id = $2 RETURNING *`, [orgId(req), clientId, payer ? payer.id : null]);
      r = { ...r, after: BP.normaliseProfile(linked) };
    }
    const changed = Object.keys(values).reduce((acc, k) => {
      const col = BP.EDITABLE[k];
      if (String(r.before ? r.before[col] ?? '' : '') !== String(r.after[col] ?? '')) acc[k] = { from: r.before ? r.before[col] : null, to: r.after[col] };
      // A date of birth identifies a person: the audit says it was set / changed / cleared, never the date.
      if (acc[k] && k === 'dateOfBirth') acc[k] = { from: acc[k].from ? 'recorded' : null, to: acc[k].to ? 'recorded' : null };
      return acc;
    }, {});
    if (Object.keys(changed).length) {
      await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'billing_profile.updated', entityType: 'billing_profile',
        entityId: clientId, before: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.from])),
        after: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.to])) });
    }
    // One address everywhere (owner, 6 Dec 2026): the client's sessions with no
    // location take it too, so the calendar, travel and invoicing agree.
    if (changed.serviceAddress && r.after.service_address) {
      const ids = await ClientAddr.applyToClientEvents(tx, { orgId: orgId(req), clientId, address: r.after.service_address });
      if (ids.length) {
        await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'client.address_applied_to_sessions', entityType: 'billing_profile',
          entityId: clientId, after: { sessions: ids.length }, reason: 'Sessions with no location took the client address' });
      }
    }
    return r.after;
  }
}

router.post('/api/invoicing/clients/:clientId/mmm/refresh', safe(async (req, res) => {
  const p = await BP.getProfile(pool, orgId(req), String(req.params.clientId));
  if (!p) return res.status(404).json({ error: 'Client billing profile not found' });
  const after = await MMM.ensureClassified(pool, p, { force: true });
  await recordAudit(pool, { orgId: orgId(req), actorUserId: req.user.id, action: 'billing_profile.mmm_reclassified', entityType: 'billing_profile',
    entityId: p.client_id, before: { mmm: p.mmm_zone, confidence: p.mmm_confidence }, after: { mmm: after.mmm_zone, confidence: after.mmm_confidence, dataset: after.mmm_dataset_version } });
  res.json({ profile: after, effectiveMmm: MMM.effectiveMmm(after) });
}));

router.put('/api/invoicing/clients/:clientId/mmm-override', safe(async (req, res) => {
  const { zone, reason } = req.body || {};
  const z = zone === null || zone === '' || zone === undefined ? null : Number(zone);
  if (z != null && !(Number.isInteger(z) && z >= 1 && z <= 7)) return res.status(400).json({ error: 'zone must be 1–7 or empty to clear' });
  if (z != null && String(reason || '').trim().length < 3) return res.status(400).json({ error: 'A reason is required for an MMM override' });
  const r = await Life.withTx(pool, async tx => {
    const out = await BP.setMmmOverride(tx, orgId(req), String(req.params.clientId), req.user.id, { zone: z, reason: reason ? String(reason).slice(0, 1000) : null });
    if (out.error) return out;
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'billing_profile.mmm_override', entityType: 'billing_profile',
      entityId: String(req.params.clientId), before: { override: out.before.mmm_manual_override, computed: out.before.mmm_zone },
      after: { override: z }, reason: reason || 'Override cleared' });
    return out;
  });
  if (r.error) return res.status(404).json({ error: 'Client billing profile not found' });
  res.json({ profile: r.after, effectiveMmm: MMM.effectiveMmm(r.after) });
}));

router.post('/api/invoicing/clients/:clientId/import-splose', safe(async (req, res) => {
  const clientId = String(req.params.clientId).slice(0, 255);
  const data = await SB.loadForClient(clientId);
  if (data.status === 'UNAVAILABLE') return res.status(502).json({ error: 'Could not read the client from Splose' });
  const connected = data.status === 'OK';
  if (connected && !data.patients.has(clientId)) return res.status(404).json({ error: 'Client not found in Splose' });
  await BP.ensureStubProfiles(pool, orgId(req), [{ clientId, clientName: connected ? data.patients.get(clientId).fullName || null : null }]);
  const existing = await BP.getProfile(pool, orgId(req), clientId);
  // Fills blanks only: name, NDIS number, address and plan management from
  // Splose; the payer from the payer directory (the client's latest invoice,
  // which this also imports). Owner data is never replaced. Without Splose
  // the directory alone still answers.
  const out = await Life.withTx(pool, async tx => {
    if (connected) await PD.syncFromSplose(tx, orgId(req), { invoices: data.invoices, contacts: data.contactList }, req.user.id);
    return SB.fillProfile(tx, orgId(req), existing, connected ? data : null, req.user.id);
  });
  const classified = await MMM.ensureClassified(pool, out.profile);
  res.json({ profile: classified, imported: out.fields, splose: data.status });
}));

// ── Payer directory (migration 083) ──────────────────────────────────────

router.get('/api/invoicing/payers', safe(async (req, res) => {
  res.json({ payers: await PD.listPayers(pool, orgId(req), { search: req.query.q || null, includeArchived: req.query.archived === '1' }) });
}));

router.post('/api/invoicing/payers', safe(async (req, res) => {
  const { errors, values } = PD.validatePayer(req.body || {});
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const existing = (await pool.query(`SELECT id FROM billing_payers WHERE organisation_id = $1 AND payer_type = $2 AND name_key = $3`,
    [orgId(req), values.payerType, PD.nameKey(values.name)])).rows[0];
  if (existing) return res.status(409).json({ error: 'A payer with this name and type is already in the directory', payerId: existing.id });
  const payer = await Life.withTx(pool, tx => PD.ensurePayer(tx, orgId(req), { payerType: values.payerType, name: values.name,
    email: values.email, address: values.address, reference: values.reference }, req.user.id));
  res.status(201).json({ payer });
}));

router.put('/api/invoicing/payers/:id', uuidParam('id'), safe(async (req, res) => {
  const { errors, values } = PD.validatePayer(req.body || {}, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const save = () => Life.withTx(pool, async tx => {
    await Life.holdRuns(tx, orgId(req));   // as a client save: a draft being made right now gets it too
    const out = await PD.updatePayer(tx, orgId(req), req.params.id, values, req.user.id);
    if (out.linkedUpdated) {
      const { rows } = await tx.query(
        `SELECT DISTINCT p.client_id FROM billing_profiles p JOIN invoices i ON i.organisation_id = p.organisation_id AND i.client_id = p.client_id
          WHERE p.organisation_id = $1 AND p.payer_id = $2 AND i.status IN ('DRAFT','NEEDS_ATTENTION') ORDER BY 1`, [orgId(req), req.params.id]);
      for (const c of rows) await QF.applyProfileToDrafts(tx, { orgId: orgId(req), userId: req.user.id, clientId: c.client_id });
    }
    return out;
  });
  let r;
  for (let attempt = 1; ; attempt++) {
    // Crossing an undo or a finalise of one of those drafts can deadlock: undone whole, so done again.
    try { r = await save(); break; } catch (e) { if (!e || e.code !== '40P01' || attempt >= 3) throw e; }
  }
  if (r.error === 'NOT_FOUND') return res.status(404).json({ error: 'Payer not found' });
  if (r.error === 'DUPLICATE') return res.status(409).json({ error: 'Another payer already has this name and type' });
  res.json({ payer: r.after, linkedProfilesUpdated: r.linkedUpdated });
}));

/** Read every Splose invoice into the directory (also happens on every invoicing run). */
router.post('/api/invoicing/payers/import-splose', safe(async (req, res) => {
  const src = await SB.loadDirectorySource();
  if (src.status === 'NOT_CONNECTED') return res.status(409).json({ error: 'Splose is not connected' });
  if (src.status !== 'OK') return res.status(502).json({ error: 'Splose could not be read completely; nothing was imported' });
  const result = await Life.withTx(pool, tx => PD.syncFromSplose(tx, orgId(req), src, req.user.id));
  res.json(result);
}));

// ── Route facts (manual entry when Google cannot route a leg) ─────────────

router.post('/api/invoicing/routes/manual', safe(async (req, res) => {
  const { origin, destination, minutes, km, reason } = req.body || {};
  if (!origin || !destination) return res.status(400).json({ error: 'origin and destination are required' });
  const mins = Number(minutes), kms = Number(km);
  if (!(mins >= 0 && mins <= 1440) || !(kms >= 0 && kms <= 3000)) return res.status(400).json({ error: 'minutes (0–1440) and km (0–3000) are required' });
  if (String(reason || '').trim().length < 3) return res.status(400).json({ error: 'A reason is required' });
  await Life.withTx(pool, async tx => {
    const r = await RF.setManualRouteFact(tx, orgId(req), req.user.id, { origin: String(origin).slice(0, 1000), destination: String(destination).slice(0, 1000), minutes: mins, km: kms, reason: String(reason).slice(0, 1000) });
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'route_fact.manual', entityType: 'route_fact', entityId: r.key,
      before: r.before, after: { minutes: mins, km: kms }, reason });
  });
  res.json({ ok: true });
}));

// ── Settings + rate cards ─────────────────────────────────────────────────

router.get('/api/invoicing/settings', safe(async (req, res) => {
  const settings = await Settings.ensureSettings(pool, orgId(req));
  await RC.ensureDefaultRateCard(pool, orgId(req));
  const [org, cards, ds] = await Promise.all([Settings.loadOrgProfile(pool, orgId(req)), RC.loadRateCards(pool, orgId(req)), MMM.activeDataset(pool)]);
  res.json({ settings, organisation: org, defaults: Settings.businessFallbacks(org), rateCards: cards, mmmDataset: ds,
    nextInvoiceNumberPreview: Settings.formatInvoiceNumber(settings.invoicePrefix,
      Math.max(settings.nextInvoiceNumber, (settings.sploseInvoiceNumberHigh || 0) + 1), settings.invoiceNumberPadding),
    emailConfigured: require('./email').isEmailConfigured(), mapsConfigured: !!process.env.GOOGLE_MAPS_API_KEY });
}));

router.put('/api/invoicing/settings', safe(async (req, res) => {
  const { errors, values } = Settings.validateSettingsPatch(req.body || {});
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const out = await Life.withTx(pool, async tx => {
    await Settings.assertNotStale(tx, orgId(req), values, (req.body || {}).expected);
    const before = await Settings.ensureSettings(tx, orgId(req));
    const after = await Settings.updateSettings(tx, orgId(req), req.user.id, values);
    const diff = Object.keys(values).filter(k => String(before[k] ?? '') !== String(after[k] ?? ''));
    if (diff.length) {
      await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'billing_settings.updated', entityType: 'billing_settings',
        entityId: orgId(req), before: Object.fromEntries(diff.map(k => [k, before[k]])), after: Object.fromEntries(diff.map(k => [k, after[k]])) });
    }
    return after;
  });
  res.json({ settings: out });
}));

// ── Invoicing starts from (owner, 7 Dec 2026; migration 121) ─────────────
// Work before this day is never drafted, re-priced or flagged. Anyone with
// manage_billing sees it and what a change would do; only the owner changes it.

router.get('/api/invoicing/invoicing-start', safe(async (req, res) => {
  res.json({ date: await Start.get(pool, orgId(req)), canChange: req.user.role === 'owner' });
}));

router.post('/api/invoicing/invoicing-start/preview', safe(async (req, res) => {
  const date = Start.parseDate((req.body || {}).date);
  res.json(await Start.preview(pool, orgId(req), date, { tz: await tz(req) }));
}));

router.put('/api/invoicing/invoicing-start', requireRole('owner'), safe(async (req, res) => {
  const b = req.body || {};
  if (!('date' in b)) return res.status(400).json({ error: 'Send a date, or null for no start date' });
  try {
    res.json(await Start.setStart({ pool, orgId: orgId(req), userId: req.user.id, date: b.date, confirm: b.confirm === true, tz: await tz(req) }));
  } catch (e) {
    // A later date that takes lines off unsent invoices asks first: the counts come back with the refusal.
    if (e && e.code === 'CONFIRM_REQUIRED') return res.status(409).json({ error: e.message, code: e.code, preview: e.preview });
    throw e;
  }
}));

router.get('/api/invoicing/rate-cards', safe(async (req, res) => {
  await RC.ensureDefaultRateCard(pool, orgId(req));
  res.json({ rateCards: await RC.loadRateCards(pool, orgId(req)) });
}));

router.post('/api/invoicing/rate-cards', safe(async (req, res) => {
  const errors = RC.validateCardInput(req.body);
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const card = await Life.withTx(pool, async tx => {
    const c = await RC.createRateCard(tx, orgId(req), req.user.id, req.body);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'rate_card.created', entityType: 'rate_card', entityId: c.id,
      after: { name: req.body.name, version: c.version, effectiveFrom: req.body.effectiveFrom, effectiveTo: req.body.effectiveTo || null, rules: req.body.rules } });
    return c;
  });
  res.status(201).json({ id: card.id, version: card.version });
}));

router.put('/api/invoicing/rate-cards/:id', uuidParam('id'), safe(async (req, res) => {
  const body = req.body || {};
  if (body.rules || body.effectiveFrom || body.name) {
    const current = (await RC.loadRateCards(pool, orgId(req))).find(c => c.id === req.params.id);
    if (!current) return res.status(404).json({ error: 'Rate card not found' });
    const errors = RC.validateCardInput({ ...current, ...body, rules: body.rules || current.rules });
    if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  }
  const r = await Life.withTx(pool, async tx => {
    const before = (await RC.loadRateCards(tx, orgId(req))).find(c => c.id === req.params.id) || null;
    const out = await RC.updateRateCard(tx, orgId(req), req.params.id, body);
    if (out.ok) {
      await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'rate_card.updated', entityType: 'rate_card', entityId: req.params.id,
        before, after: body });
    }
    return out;
  });
  if (r.error === 'NOT_FOUND') return res.status(404).json({ error: 'Rate card not found' });
  if (r.error === 'RATE_CARD_IN_USE') return res.status(409).json({ error: 'This rate card has priced finalised invoices. Create a new version with a new effective date instead.', code: 'RATE_CARD_IN_USE' });
  res.json({ ok: true });
}));

router.get('/api/invoicing/audit', safe(async (req, res) => {
  res.json({ events: await listAudit(pool, orgId(req), { entityType: req.query.entityType || null, entityId: req.query.entityId || null, limit: req.query.limit }) });
}));

// ── Trips ─────────────────────────────────────────────────────────────────

router.get('/api/invoicing/trips', safe(async (req, res) => {
  res.json({ trips: await Trips.listTrips(pool, orgId(req)) });
}));

router.post('/api/invoicing/trips', safe(async (req, res) => {
  const { errors, values } = Trips.validateTrip(req.body || {});
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  if (!values.allocationMethod) values.allocationMethod = (await Settings.ensureSettings(pool, orgId(req))).defaultTripAllocationMethod;
  const trip = await Life.withTx(pool, async tx => {
    const t = await Trips.createTrip(tx, orgId(req), req.user.id, values);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.created', entityType: 'trip', entityId: t.id, after: values });
    return t;
  });
  res.status(201).json({ trip });
}));

router.get('/api/invoicing/trips/:id', uuidParam('id'), safe(async (req, res) => {
  const trip = await Trips.getTrip(pool, orgId(req), req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  const t = await tz(req);
  const sessions = await Trips.tripSessions(pool, orgId(req), trip, t);
  await Trips.syncTripClients(pool, trip, sessions);
  const [clients, costs, allocation, invoices, current] = await Promise.all([
    Trips.tripClients(pool, orgId(req), trip.id),
    Trips.listCosts(pool, trip.id),
    Trips.computeAllocation(pool, orgId(req), trip, { tz: t }),
    Life.listInvoices(pool, orgId(req), { tripId: trip.id, limit: 500 }, { tz: t }),
    pool.query(`SELECT client_id, amount, method, calculation, created_at FROM trip_allocations WHERE trip_id = $1 AND is_current`, [trip.id]),
  ]);
  const { rows: travel } = await pool.query(
    `SELECT tba.*, to_char(tba.service_date,'YYYY-MM-DD') AS service_date FROM travel_billing_allocations tba
       JOIN invoice_lines l ON l.travel_allocation_id = tba.id AND l.line_status = 'ACTIVE' AND l.trip_id = $1
      GROUP BY tba.id ORDER BY tba.service_date`, [trip.id]);
  const { raw, ...preview } = allocation;
  res.json({
    trip, clients, costs, allocationPreview: preview, currentAllocations: current.rows, invoices: invoices.invoices, travel,
    sessions: sessions.map(s => ({ id: s.id, title: s.title, clientId: s.client_id, clientName: s.client_name, start: s.start_time,
      end: s.end_time, date: s.local_date, practitioner: s.practitioner_name, status: s.status, attendance: s.attendance,
      location: s.location, invoice: s.invoice })),
  });
}));

router.put('/api/invoicing/trips/:id', uuidParam('id'), safe(async (req, res) => {
  const { errors, values } = Trips.validateTrip(req.body || {}, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const r = await Life.withTx(pool, async tx => {
    const before = await Trips.getTrip(tx, orgId(req), req.params.id);
    if (!before) return null;
    await Trips.updateTrip(tx, orgId(req), req.params.id, values);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.updated', entityType: 'trip', entityId: req.params.id,
      before: { name: before.name, start: before.start_date, end: before.end_date, method: before.allocation_method, status: before.status }, after: values });
    return true;
  });
  if (!r) return res.status(404).json({ error: 'Trip not found' });
  res.json({ ok: true });
}));

router.post('/api/invoicing/trips/:id/clients', uuidParam('id'), safe(async (req, res) => {
  const { clientId, clientName } = req.body || {};
  if (!clientId) return res.status(400).json({ error: 'clientId is required' });
  const trip = await Trips.getTrip(pool, orgId(req), req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  await pool.query(
    `INSERT INTO trip_clients (trip_id, client_id, client_name, added_manually) VALUES ($1,$2,$3,TRUE)
     ON CONFLICT (trip_id, client_id) DO UPDATE SET included = TRUE`, [trip.id, String(clientId).slice(0, 255), clientName ? String(clientName).slice(0, 255) : null]);
  await recordAudit(pool, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.client_added', entityType: 'trip', entityId: trip.id, after: { clientId } });
  res.status(201).json({ ok: true });
}));

router.put('/api/invoicing/trips/:id/clients/:clientId', uuidParam('id'), safe(async (req, res) => {
  const { included, weight, reason } = req.body || {};
  const trip = await Trips.getTrip(pool, orgId(req), req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  if (weight != null && !(Number(weight) >= 0 && Number(weight) <= 1000)) return res.status(400).json({ error: 'weight must be 0–1000' });
  if (String(reason || '').trim().length < 3) return res.status(400).json({ error: 'A reason is required to change a trip allocation input' });
  const r = await Life.withTx(pool, async tx => {
    const { rows: [before] } = await tx.query(`SELECT included, weight FROM trip_clients WHERE trip_id = $1 AND client_id = $2 FOR UPDATE`, [trip.id, req.params.clientId]);
    if (!before) return null;
    await tx.query(`UPDATE trip_clients SET included = COALESCE($3, included), weight = COALESCE($4, weight) WHERE trip_id = $1 AND client_id = $2`,
      [trip.id, req.params.clientId, typeof included === 'boolean' ? included : null, weight != null ? Number(weight) : null]);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.allocation_input_changed', entityType: 'trip', entityId: trip.id,
      before: { clientId: req.params.clientId, ...before }, after: { included, weight }, reason });
    return true;
  });
  if (!r) return res.status(404).json({ error: 'Client is not on this trip' });
  res.json({ ok: true });
}));

const RECEIPT_MIME = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/heic', 'image/webp']);
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

router.post('/api/invoicing/trips/:id/costs', uuidParam('id'), safe(async (req, res) => {
  const trip = await Trips.getTrip(pool, orgId(req), req.params.id);
  if (!trip) return res.status(404).json({ error: 'Trip not found' });
  const { errors, values } = Trips.validateCost(req.body || {});
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const cost = await Life.withTx(pool, async tx => {
    const { rows: [c] } = await tx.query(
      `INSERT INTO trip_costs (trip_id, organisation_id, category, description, cost_date, supplier, amount, billable_mode, notes, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'UNCLASSIFIED'),$9,$10) RETURNING id`,
      [trip.id, orgId(req), values.category, values.description || null, values.costDate || null, values.supplier || null, values.amount,
        values.billableMode || null, values.notes || null, req.user.id]);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.cost_added', entityType: 'trip_cost', entityId: c.id, after: { tripId: trip.id, ...values } });
    return c;
  });
  res.status(201).json({ id: cost.id });
}));

router.put('/api/invoicing/trips/:id/costs/:costId', uuidParam('id', 'costId'), safe(async (req, res) => {
  const { errors, values } = Trips.validateCost(req.body || {}, { partial: true });
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  const r = await Life.withTx(pool, async tx => {
    const { rows: [before] } = await tx.query(
      `SELECT c.* FROM trip_costs c JOIN trips t ON t.id = c.trip_id WHERE c.id = $1 AND c.trip_id = $2 AND t.organisation_id = $3 AND c.deleted_at IS NULL FOR UPDATE`,
      [req.params.costId, req.params.id, orgId(req)]);
    if (!before) return null;
    const map = { category: 'category', description: 'description', costDate: 'cost_date', supplier: 'supplier', amount: 'amount', billableMode: 'billable_mode', notes: 'notes' };
    const sets = []; const params = [req.params.costId];
    for (const [k, col] of Object.entries(map)) if (k in values) { params.push(values[k]); sets.push(`${col} = $${params.length}`); }
    if (sets.length) await tx.query(`UPDATE trip_costs SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, params);
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.cost_updated', entityType: 'trip_cost', entityId: req.params.costId,
      before: { category: before.category, amount: before.amount, billableMode: before.billable_mode, description: before.description }, after: values });
    return true;
  });
  if (!r) return res.status(404).json({ error: 'Cost not found' });
  res.json({ ok: true });
}));

router.delete('/api/invoicing/trips/:id/costs/:costId', uuidParam('id', 'costId'), safe(async (req, res) => {
  const r = await Life.withTx(pool, async tx => {
    const { rows: [c] } = await tx.query(
      `UPDATE trip_costs c SET deleted_at = NOW() FROM trips t WHERE t.id = c.trip_id AND c.id = $1 AND c.trip_id = $2
         AND t.organisation_id = $3 AND c.deleted_at IS NULL RETURNING c.id, c.amount, c.billable_mode, c.category`,
      [req.params.costId, req.params.id, orgId(req)]);
    if (!c) return null;
    await recordAudit(tx, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.cost_removed', entityType: 'trip_cost', entityId: c.id,
      before: { amount: c.amount, billableMode: c.billable_mode, category: c.category } });
    return c;
  });
  if (!r) return res.status(404).json({ error: 'Cost not found' });
  res.json({ ok: true });
}));

router.post('/api/invoicing/trips/:id/costs/:costId/receipt', uuidParam('id', 'costId'), safe(async (req, res) => {
  const { fileName, mime, base64 } = req.body || {};
  if (!RECEIPT_MIME.has(mime)) return res.status(400).json({ error: 'Receipts must be PDF or an image' });
  const bytes = Buffer.from(String(base64 || ''), 'base64');
  if (!bytes.length || bytes.length > MAX_RECEIPT_BYTES) return res.status(400).json({ error: 'Receipt must be under 8 MB' });
  const { rows: [c] } = await pool.query(
    `SELECT c.id FROM trip_costs c JOIN trips t ON t.id = c.trip_id WHERE c.id = $1 AND c.trip_id = $2 AND t.organisation_id = $3 AND c.deleted_at IS NULL`,
    [req.params.costId, req.params.id, orgId(req)]);
  if (!c) return res.status(404).json({ error: 'Cost not found' });
  const clean = String(fileName || 'receipt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 200);
  const put = await storage.getBackend(storage.getBackendName()).put({ userId: `trip-receipts-${orgId(req)}`, docId: c.id, fileName: clean, mime, base64: bytes.toString('base64') });
  await pool.query(
    `UPDATE trip_costs SET receipt_file_name = $2, receipt_mime = $3, receipt_storage_backend = $4, receipt_storage_key = $5, receipt_file_data = $6, updated_at = NOW() WHERE id = $1`,
    [c.id, clean, mime, put.backend, put.storageKey || null, put.inlineData || null]);
  await recordAudit(pool, { orgId: orgId(req), actorUserId: req.user.id, action: 'trip.cost_receipt_attached', entityType: 'trip_cost', entityId: c.id, after: { fileName: clean, bytes: bytes.length } });
  res.json({ ok: true });
}));

router.get('/api/invoicing/trips/:id/costs/:costId/receipt', uuidParam('id', 'costId'), safe(async (req, res) => {
  const { rows: [c] } = await pool.query(
    `SELECT c.* FROM trip_costs c JOIN trips t ON t.id = c.trip_id WHERE c.id = $1 AND c.trip_id = $2 AND t.organisation_id = $3 AND c.receipt_file_name IS NOT NULL`,
    [req.params.costId, req.params.id, orgId(req)]);
  if (!c) return res.status(404).json({ error: 'Receipt not found' });
  const got = await storage.getBackend(c.receipt_storage_backend).get({ backend: c.receipt_storage_backend, storageKey: c.receipt_storage_key, fileData: c.receipt_file_data });
  res.setHeader('Content-Type', c.receipt_mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', contentDisposition(req.query.disposition === 'inline' ? 'inline' : 'attachment', c.receipt_file_name));
  res.send(Buffer.from(got.base64 || '', 'base64'));
}));

router.post('/api/invoicing/trips/:id/generate', uuidParam('id'), safe(async (req, res) => {
  const result = await Trips.generateTripInvoices({ pool, orgId: orgId(req), userId: req.user.id, tripId: req.params.id });
  res.status(201).json(result);
}));

module.exports = router;
