'use strict';

/**
 * WATCH SPLOSE INVOICING while both systems invoice (owner, 6 Dec 2026).
 *
 * Billing settings → "Check Splose invoicing" (splose_invoice_check). On, every
 * few minutes, per organisation:
 *   1. Numbers. Splose's highest number is remembered (new portal numbers
 *      continue after it), and any open portal invoice — a draft, or a
 *      finalised one not yet sent — whose number Splose has since used is
 *      given the next free number at once (a finalised one gets a new final PDF).
 *   2. Work Splose has invoiced. Each Splose invoice issued since the last look
 *      re-prices the portal work it may cover — the client's sessions on open
 *      portal invoices in the month up to its issue date, and any session that
 *      is the Splose appointment it bills — so the run (which matches exactly,
 *      by appointment or client and day) takes that work off the drafts.
 * Off (the migration to the portal is complete): nothing here runs, and runs
 * and finalising never read Splose's invoicing either.
 *
 * Read-only towards Splose. Never fails the caller; one organisation's failure
 * does not stop the others.
 */

const { pool: defaultPool } = require('../database');
const SB = require('./splose-billing-source');
const Settings = require('./billing-settings');
const { UPDATABLE_SQL } = require('./invoice-generation');
const { recordAudit } = require('./billing-audit');

const LOOKBACK_DAYS = 31;          // a Splose invoice covers work up to a month before it is issued
const MAX_EVENTS_PER_PASS = 200;

function ymd(v) {
  if (!v) return null;
  const s = typeof v === 'string' ? v : new Date(v).toISOString();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** Give every open portal invoice whose number Splose now uses the next free number. */
async function renumberClashes(pool, orgId, numbers) {
  if (!numbers.size) return [];
  const { rows } = await pool.query(
    `SELECT i.id, i.invoice_number, i.status FROM invoices i
      WHERE i.organisation_id = $1 AND i.invoice_number = ANY($2::text[]) AND ${UPDATABLE_SQL('i')}`,
    [orgId, [...numbers]]);
  const Life = require('./invoice-lifecycle');
  const done = [];
  for (const r of rows) {
    const out = await Life.withTx(pool, async tx => {
      const { rows: [inv] } = await tx.query(
        `SELECT i.id, i.invoice_number, i.status, ${UPDATABLE_SQL('i')} AS updatable FROM invoices i WHERE i.id = $1 FOR UPDATE`, [r.id]);
      if (!inv || !inv.updatable || inv.invoice_number !== r.invoice_number) return null;
      const number = await Settings.allocateInvoiceNumber(tx, orgId);
      await tx.query(`UPDATE invoices SET invoice_number = $2, updated_at = NOW() WHERE id = $1`, [inv.id, number]);
      // A finalised one's PDF carries the old number: kept as history, a new one is made below.
      if (inv.status === 'READY') await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [inv.id]);
      await recordAudit(tx, { orgId, actorUserId: null, action: 'invoice.renumbered', entityType: 'invoice', entityId: inv.id, invoiceId: inv.id,
        before: { invoiceNumber: inv.invoice_number }, after: { invoiceNumber: number }, reason: 'Number already used in Splose (Splose watch)' });
      return { id: inv.id, from: inv.invoice_number, to: number, ready: inv.status === 'READY' };
    });
    if (!out) continue;
    if (out.ready) await Life.ensureFinalPdf({ pool, orgId, userId: null, invoiceId: out.id }).catch(() => {});
    done.push(out);
  }
  return done;
}

/** Portal sessions on open invoices that a Splose invoice may cover. */
async function eventsCoveredBy(pool, orgId, sploseInvoices) {
  const ids = new Set();
  const apptIds = new Set();
  for (const inv of sploseInvoices) {
    for (const it of Array.isArray(inv.invoiceItems) ? inv.invoiceItems : []) {
      if (it && it.typeId != null && String(it.type || '').toLowerCase().replace(/[^a-z]/g, '') === 'appointment') apptIds.add(String(it.typeId));
    }
    const day = ymd(inv.issueDate) || ymd(inv.createdAt);
    if (inv.patientId == null || !day) continue;
    const { rows } = await pool.query(
      `SELECT DISTINCT l.calendar_event_id::text AS id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.organisation_id = $1 AND l.client_id = $2 AND l.line_status = 'ACTIVE' AND l.calendar_event_id IS NOT NULL
          AND l.service_date BETWEEN $3::date - $4::int AND $3::date AND ${UPDATABLE_SQL('i')}
          AND l.service_date >= COALESCE((SELECT invoicing_starts_from FROM billing_settings WHERE organisation_id = $1), '-infinity'::date)`,
      [orgId, String(inv.patientId), day, LOOKBACK_DAYS]);
    rows.forEach(r => ids.add(r.id));
  }
  if (apptIds.size) {
    const { rows } = await pool.query(
      `SELECT DISTINCT e.id::text AS id FROM events e JOIN users u ON u.id = e.user_id
         JOIN invoice_lines l ON l.calendar_event_id = e.id AND l.line_status = 'ACTIVE'
         JOIN invoices i ON i.id = l.invoice_id
        WHERE u.organisation_id = $1 AND e.splose_id = ANY($2::text[]) AND ${UPDATABLE_SQL('i')}`,
      [orgId, [...apptIds]]);
    rows.forEach(r => ids.add(r.id));
  }
  return [...ids].slice(0, MAX_EVENTS_PER_PASS);
}

/**
 * One look at Splose for one organisation. `reprice` is run-jobs' repriceNow
 * (passed in to avoid a require cycle). Returns what it did.
 */
async function watchOrg({ pool = defaultPool, orgId, reprice, now = new Date(), fresh = false }) {
  const settings = await Settings.ensureSettings(pool, orgId);
  if (settings.sploseInvoiceCheck === false) return { skipped: 'off' };
  if (!SB.isConnected()) return { skipped: 'not_connected' };
  const read = await SB.readInvoices({ fresh });
  if (!read.ok) return { skipped: 'unavailable', reason: read.reason };
  const list = read.list;
  const numbers = new Set(list.map(i => i.invoiceNumber).filter(Boolean));
  await SB.recordSploseHigh(pool, orgId, SB.highestNumber([...numbers], settings.invoicePrefix));
  const renumbered = await renumberClashes(pool, orgId, numbers);

  // Splose invoices issued since the last look: every issued id not handled yet
  // (first look: the last month's). Ids are not issued in order — a Splose
  // draft issued later keeps its lower id — so no watermark (audit D5).
  const { rows: [w] } = await pool.query(
    `SELECT splose_watch_last_invoice_id AS last, splose_watch_seen_ids AS seen FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  const seen = w && Array.isArray(w.seen) ? new Set(w.seen.map(String)) : null;
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86400000).toISOString().slice(0, 10);
  const issuedList = list.filter(SB.issued).filter(i => i.id != null);
  const isNew = i => (seen ? !seen.has(String(i.id)) : (ymd(i.issueDate) || '') >= since);
  const fresh_ = issuedList.filter(isNew);
  // Each new Splose invoice is handled on its own: only one whose work was all
  // re-priced is marked handled. A failure is recorded and retried next look (audit D6).
  let repriced = 0, budget = MAX_EVENTS_PER_PASS;
  const handled = new Set(), failures = [];
  let deferred = 0;
  for (const inv of fresh_) {
    const eventIds = await eventsCoveredBy(pool, orgId, [inv]);
    if (eventIds.length > budget && handled.size) { deferred++; continue; }   // next look
    let ok = true;
    for (let k = 0; k < eventIds.length; k += 20) {
      const batch = eventIds.slice(k, k + 20);
      try { await reprice({ pool, orgId, eventIds: batch, now }); repriced += batch.length; }
      catch (e) {
        ok = false;
        console.error('Splose watch: re-pricing after a new Splose invoice failed:', e && e.message);
        failures.push(String(inv.invoiceNumber || inv.id));
        break;
      }
    }
    if (ok) { handled.add(String(inv.id)); budget -= eventIds.length; }
  }
  // Handled from now on: what was handled before (still listed), every issued
  // invoice that was not new, and the new ones handled now.
  const nextSeen = issuedList.filter(i => !isNew(i) || handled.has(String(i.id))).map(i => String(i.id));
  const maxId = issuedList.reduce((m, i) => (Number.isFinite(Number(i.id)) ? Math.max(m, Number(i.id)) : m), (w && w.last != null ? Number(w.last) : 0));
  const result = { at: now.toISOString(), sploseInvoices: list.length, newSploseInvoices: handled.size,
    renumbered: renumbered.map(r => ({ from: r.from, to: r.to })), sessionsRechecked: repriced,
    ...(failures.length ? { failed: failures.length, failedInvoices: failures.slice(0, 20), error: 'The portal could not re-check the work on these Splose invoices; it tries again at the next look.' } : {}),
    ...(deferred ? { waiting: deferred } : {}) };
  await pool.query(
    `UPDATE billing_settings SET splose_watch_last_invoice_id = $2, splose_watch_last_at = $3, splose_watch_last_result = $4, splose_watch_seen_ids = $5
      WHERE organisation_id = $1`, [orgId, maxId || null, now, JSON.stringify(result), JSON.stringify(nextSeen)]);
  return result;
}

/** Every organisation with the check on. */
async function watchTick({ pool = defaultPool, reprice, now = new Date() } = {}) {
  const { rows } = await pool.query(`SELECT organisation_id FROM billing_settings WHERE splose_invoice_check = TRUE`);
  const out = [];
  for (const r of rows) {
    try { out.push({ orgId: r.organisation_id, ...(await watchOrg({ pool, orgId: r.organisation_id, reprice, now })) }); }
    catch (e) { console.error('Splose watch failed for an organisation:', e && e.message); out.push({ orgId: r.organisation_id, error: true }); }
  }
  return out;
}

module.exports = { watchOrg, watchTick, renumberClashes, eventsCoveredBy, LOOKBACK_DAYS };
