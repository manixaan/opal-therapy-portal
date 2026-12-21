'use strict';

/**
 * "INVOICING STARTS FROM" (owner, 7 Dec 2026; migration 121).
 *
 * Old sessions — a month and more back, already invoiced in Splose — were
 * landing on portal drafts (the live/dirty re-price looks back 60 days, Splose
 * matches miss, or the Splose check is off). The owner types the first day the
 * portal invoices. Work dated before it (sessions, non-face-to-face, reports,
 * travel) is never drafted, re-priced or flagged by any path:
 *
 *   - every run goes through invoice-generation.runInvoicing, which clamps its
 *     range to start on this day (a range wholly before it does nothing) —
 *     manual runs, Invoice last week, Complete invoicing, Sync now, the
 *     dirty-event worker, live and nightly drafts, the Splose watch's re-price,
 *     regenerate, reprocess, reissue and trip runs alike;
 *   - billing-issues.upsertIssue never opens a Needs attention item dated
 *     before it, and voided-redraft never counts work before it as missing.
 *
 * Moving the date LATER (or setting it the first time) takes pre-start lines
 * off unsent invoices — drafts and finalised-but-unsent (Ready) — audited; an
 * invoice left with nothing on it is deleted when a draft may be deleted
 * (quick-fix.deleteDraft's rules) and voided otherwise. SENT invoices are never
 * changed: they are listed so the owner can void them. It asks first: without
 * `confirm` and with anything to take off, the change is refused with the counts.
 *
 * Moving it EARLIER (or clearing it) brings nothing back by itself; the owner
 * is offered Complete invoicing for the range that opened up.
 */

const { UPDATABLE_SQL } = require('./invoice-generation');
const { recordAudit } = require('./billing-audit');
const Settings = require('./billing-settings');

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }

/** PURE — a real calendar day 'YYYY-MM-DD', or null for "no start date". Throws 400 otherwise. */
function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v);
  if (!YMD.test(s)) throw err(400, 'Choose a valid date (YYYY-MM-DD)', 'INVALID_DATE');
  const d = new Date(s + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== s) throw err(400, 'Choose a valid date (YYYY-MM-DD)', 'INVALID_DATE');
  if (s < '2000-01-01' || s > '2100-12-31') throw err(400, 'Choose a date between 2000 and 2100', 'INVALID_DATE');
  return s;
}

/** PURE — the day before `ymd`. */
function dayBefore(ymd) {
  return new Date(Date.parse(ymd + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
}

/** The organisation's start date 'YYYY-MM-DD', or null. */
async function get(q, orgId) {
  const { rows: [r] } = await q.query(
    `SELECT to_char(invoicing_starts_from, 'YYYY-MM-DD') AS d FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  return r && r.d ? r.d : null;
}

/** A draft's totals from its lines (as invoice-lifecycle's refreshTotals). */
async function refreshTotals(tx, invoiceId) {
  const S = require('./session-billing'), M = require('./money');
  const { rows: lines } = await tx.query(`SELECT amount, gst_amount, line_status FROM invoice_lines WHERE invoice_id = $1`, [invoiceId]);
  const t = S.invoiceTotals(lines);
  await tx.query(`UPDATE invoices SET subtotal = $2, gst_total = $3, total = $4, updated_at = NOW() WHERE id = $1`,
    [invoiceId, M.fromCents(t.subtotalCents), M.fromCents(t.gstCents), M.fromCents(t.totalCents)]);
}

/** The date a line's work is on now: its calendar event's local day, else the line's service date. */
const LINE_DATE = (l, tzParam) => `COALESCE(
  (SELECT ((ev.start_time AT TIME ZONE 'UTC') AT TIME ZONE ${tzParam})::date FROM events ev
    WHERE ev.id = ${l}.calendar_event_id AND COALESCE(ev.is_deleted, FALSE) = FALSE),
  ${l}.service_date)`;

/**
 * What moving the start to `date` would touch. Read-only.
 *   unsent: lines to take off unsent invoices, per invoice (and whether it empties)
 *   sent:   sent invoices holding work before `date` — never changed, listed to void
 */
async function preview(q, orgId, date, { tz = 'Australia/Perth' } = {}) {
  const current = await get(q, orgId);
  if (!date) return { current, date: null, later: false, unsent: [], sent: [], lines: 0, invoices: 0, readyInvoices: 0 };
  const { rows: lines } = await q.query(
    `SELECT l.id, l.invoice_id, l.component, l.amount, l.line_status,
            to_char(${LINE_DATE('l', '$3')}, 'YYYY-MM-DD') AS work_date
       FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE i.organisation_id = $1 AND ${UPDATABLE_SQL('i')}
        AND l.line_status IN ('ACTIVE', 'REMOVED')
        AND ${LINE_DATE('l', '$3')} < $2::date
      ORDER BY l.invoice_id, l.service_date`, [orgId, date, tz]);
  const byInvoice = new Map();
  for (const l of lines) {
    if (!byInvoice.has(l.invoice_id)) byInvoice.set(l.invoice_id, []);
    byInvoice.get(l.invoice_id).push(l);
  }
  const unsent = [];
  if (byInvoice.size) {
    const { rows: invs } = await q.query(
      `SELECT i.id, i.invoice_number, i.status, i.client_name, i.total,
              (SELECT COUNT(*)::int FROM invoice_lines x WHERE x.invoice_id = i.id AND x.line_status = 'ACTIVE') AS active_lines
         FROM invoices i WHERE i.id = ANY($1::uuid[]) ORDER BY i.invoice_number`, [[...byInvoice.keys()]]);
    for (const i of invs) {
      const off = byInvoice.get(i.id);
      const activeOff = off.filter(l => l.line_status === 'ACTIVE').length;
      unsent.push({ id: i.id, invoiceNumber: i.invoice_number, status: i.status, clientName: i.client_name, total: i.total,
        lines: off.length, empties: Number(i.active_lines) - activeOff <= 0,
        from: off.reduce((m, l) => (!m || l.work_date < m ? l.work_date : m), null),
        to: off.reduce((m, l) => (!m || l.work_date > m ? l.work_date : m), null) });
    }
  }
  const { rows: sent } = await q.query(
    `SELECT i.id, i.invoice_number, i.status, i.client_name, i.total, COUNT(*)::int AS lines,
            to_char(MIN(${LINE_DATE('l', '$3')}), 'YYYY-MM-DD') AS work_from,
            to_char(MAX(${LINE_DATE('l', '$3')}), 'YYYY-MM-DD') AS work_to
       FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id
      WHERE i.organisation_id = $1 AND i.status <> 'VOID' AND NOT ${UPDATABLE_SQL('i')}
        AND l.line_status = 'ACTIVE' AND ${LINE_DATE('l', '$3')} < $2::date
      GROUP BY i.id ORDER BY i.invoice_number`, [orgId, date, tz]);
  return {
    current, date, later: !current || date > current,
    lines: lines.length, invoices: unsent.length,
    readyInvoices: unsent.filter(u => u.status === 'READY').length,
    unsent,
    sent: sent.map(s => ({ id: s.id, invoiceNumber: s.invoice_number, status: s.status, clientName: s.client_name, total: s.total,
      lines: s.lines, from: s.work_from, to: s.work_to })),
  };
}

/**
 * Take work dated before `date` off the given unsent invoices (inside the
 * caller's transaction): its lines are VOIDED (audited, with the reason), totals
 * follow, a Ready invoice keeps its number (its final PDF is remade after
 * commit), and an emptied invoice is deleted where a draft may be — otherwise
 * it is listed to void after commit.
 */
async function takeOff(tx, { orgId, userId, date, tz, unsent }) {
  const QF = require('./quick-fix');
  const Gen = require('./invoice-generation');
  const reason = `Before the invoicing start date (${date})`;
  const removed = [], deleted = [], toVoid = [], stillReady = [];
  for (const inv of unsent) {
    const { rows: gone } = await tx.query(
      `UPDATE invoice_lines l SET line_status = 'VOIDED', removed_reason = $3, removed_at = NOW(), updated_at = NOW()
         FROM invoices i
        WHERE i.id = l.invoice_id AND i.id = $1 AND ${UPDATABLE_SQL('i')}
          AND l.line_status IN ('ACTIVE', 'REMOVED') AND ${LINE_DATE('l', '$4')} < $2::date
      RETURNING l.id, l.component, l.amount, l.line_status`, [inv.id, date, reason, tz]);
    for (const g of gone) {
      await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.line_removed', entityType: 'invoice_line', entityId: g.id,
        invoiceId: inv.id, before: { component: g.component, amount: g.amount }, reason });
    }
    if (!gone.length) continue;
    removed.push({ id: inv.id, invoiceNumber: inv.invoiceNumber, lines: gone.length });
    const { rows: [cur] } = await tx.query(
      `SELECT i.status, (SELECT COUNT(*)::int FROM invoice_lines x WHERE x.invoice_id = i.id AND x.line_status = 'ACTIVE') AS active
         FROM invoices i WHERE i.id = $1`, [inv.id]);
    // Totals follow; a Ready invoice keeps its number and gets a new final PDF after commit (as a calendar change does).
    if (cur.status === 'READY') await Gen.refreshDraft(tx, inv.id, {});
    else await refreshTotals(tx, inv.id);
    if (cur.active > 0) {
      await tx.query(`UPDATE invoices SET period_start = GREATEST(period_start, $2::date), updated_at = NOW()
                        WHERE id = $1 AND period_start IS NOT NULL AND period_end >= $2::date`, [inv.id, date]);
      if (cur.status === 'READY') stillReady.push(inv.id);
      continue;
    }
    // Nothing left on it: deleted where a draft may be, otherwise voided (after commit).
    await tx.query('SAVEPOINT empty_invoice');
    try {
      await QF.deleteDraft(tx, { orgId, userId, invoiceId: inv.id });
      await tx.query('RELEASE SAVEPOINT empty_invoice');
      deleted.push({ id: inv.id, invoiceNumber: inv.invoiceNumber });
    } catch (e) {
      await tx.query('ROLLBACK TO SAVEPOINT empty_invoice');
      if (!(e && e.status && e.status < 500)) throw e;
      toVoid.push({ id: inv.id, invoiceNumber: inv.invoiceNumber });
    }
  }
  return { removed, deleted, toVoid, stillReady };
}

/** After commit: void what could not be deleted, and remake Ready invoices' final PDFs. */
async function afterTakeOff({ pool, orgId, userId, date, toVoid, stillReady }) {
  const Life = require('./invoice-lifecycle');
  const voided = [], notVoided = [];
  for (const v of toVoid) {
    try {
      await Life.voidInvoice({ pool, orgId, userId, invoiceId: v.id, reason: `All of its work is before the invoicing start date (${date})` });
      voided.push(v);
    } catch (e) {
      notVoided.push({ ...v, reason: e && e.status && e.status < 500 ? e.message : 'Could not be voided' });
    }
  }
  for (const id of stillReady) {
    try { await Life.ensureFinalPdf({ pool, orgId, userId, invoiceId: id, reason: 'Lines before the invoicing start date were taken off' }); }
    catch (e) { console.error('invoicing start: final PDF not remade:', e && e.message); }
  }
  return { voided, notVoided };
}

/**
 * Every run keeps the rule (G4-1): work that is NOW dated before the start date
 * — a session moved on the calendar to a day before it — comes off unsent
 * invoices, as moving the date later does. A run of the week it moved into
 * does nothing (wholly before the start), and the week it left no longer
 * holds its event, so without this the line stayed billed at its old date.
 * Returns null when there is nothing to take off.
 */
async function sweepBeforeStart({ pool, orgId, userId, date }) {
  if (!date) return null;
  const { rows: [st] } = await pool.query(`SELECT COALESCE(timezone, 'Australia/Perth') AS tz FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  const tz = (st && st.tz) || 'Australia/Perth';
  const { rows: [hit] } = await pool.query(
    `SELECT 1 FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
      WHERE i.organisation_id = $1 AND ${UPDATABLE_SQL('i')} AND l.line_status IN ('ACTIVE', 'REMOVED')
        AND ${LINE_DATE('l', '$3')} < $2::date LIMIT 1`, [orgId, date, tz]);
  if (!hit) return null;
  const tx = await pool.connect();
  let t;
  try {
    await tx.query('BEGIN');
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('opal-invoicing:' || $1::text))`, [orgId]);
    const p = await preview(tx, orgId, date, { tz });
    t = await takeOff(tx, { orgId, userId, date, tz, unsent: p.unsent });
    await tx.query('COMMIT');
  } catch (e) {
    try { await tx.query('ROLLBACK'); } catch (_) { /* already ended */ }
    throw e;
  } finally {
    tx.release();
  }
  const after = await afterTakeOff({ pool, orgId, userId, date, toVoid: t.toVoid, stillReady: t.stillReady });
  return { removed: t.removed, deleted: t.deleted, ...after };
}

/**
 * Set (or clear) the start date. Owner-only at the route. Returns what was done.
 * Refuses (409 CONFIRM_REQUIRED, with the preview) a later date that would take
 * lines off unsent invoices unless `confirm` is true.
 */
async function setStart({ pool, orgId, userId, date: raw, confirm = false, tz = 'Australia/Perth' }) {
  const date = parseDate(raw);
  await Settings.ensureSettings(pool, orgId);
  const tx = await pool.connect();
  let out;
  try {
    await tx.query('BEGIN');
    // Same lock as a run's saving phase: no run writes a pre-start line while this takes them off.
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('opal-invoicing:' || $1::text))`, [orgId]);
    await tx.query(`SELECT 1 FROM billing_settings WHERE organisation_id = $1 FOR UPDATE`, [orgId]);
    const before = await get(tx, orgId);
    if (before === date) { await tx.query('ROLLBACK'); return { ok: true, unchanged: true, date, previous: before }; }
    const later = !!date && (!before || date > before);
    const p = later ? await preview(tx, orgId, date, { tz }) : null;
    if (later && p.lines && confirm !== true) {
      await tx.query('ROLLBACK');
      throw Object.assign(err(409, `Moving the start to ${date} takes ${p.lines} line${p.lines === 1 ? '' : 's'} off ${p.invoices} unsent invoice${p.invoices === 1 ? '' : 's'}. Confirm to go ahead.`, 'CONFIRM_REQUIRED'), { preview: p });
    }
    await tx.query(`UPDATE billing_settings SET invoicing_starts_from = $2::date, updated_by_user_id = $3, updated_at = NOW() WHERE organisation_id = $1`,
      [orgId, date, userId || null]);
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'billing.invoicing_start_changed', entityType: 'billing_settings', entityId: orgId,
      before: { invoicingStartsFrom: before }, after: { invoicingStartsFrom: date },
      reason: !date ? 'Invoicing start date cleared' : later ? 'Invoicing start date moved later' : 'Invoicing start date moved earlier' });

    const removed = [], deleted = [], toVoid = [], stillReady = [];
    let issuesClosed = 0;
    if (later) {
      const t = await takeOff(tx, { orgId, userId, date, tz, unsent: p.unsent });
      removed.push(...t.removed); deleted.push(...t.deleted); toVoid.push(...t.toVoid); stillReady.push(...t.stillReady);
      // Needs attention: nothing about work before the start date stays open.
      const { rowCount } = await tx.query(
        `UPDATE billing_issues b SET status = 'RESOLVED', resolved_at = NOW(), resolved_by_user_id = $3,
                resolution_note = 'Before the invoicing start date'
          WHERE b.organisation_id = $1 AND b.status = 'OPEN'
            AND COALESCE(b.service_date,
                  (SELECT ((ev.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date FROM events ev WHERE ev.id = b.calendar_event_id)) < $2::date`,
        [orgId, date, userId || null, tz]);
      issuesClosed = rowCount;
    }
    await tx.query('COMMIT');
    out = { ok: true, date, previous: before, later, removed, deleted, issuesClosed,
      sent: later ? p.sent : [],
      // Earlier (or cleared): nothing comes back by itself — the range that opened up, for Complete invoicing.
      ...(!later && before ? { reopened: { from: date || null, to: dayBefore(before) } } : {}) };
    out._toVoid = toVoid; out._stillReady = stillReady;
  } catch (e) {
    try { await tx.query('ROLLBACK'); } catch (_) { /* already ended */ }
    throw e;
  } finally {
    tx.release();
  }

  const { voided, notVoided } = await afterTakeOff({ pool, orgId, userId, date, toVoid: out._toVoid, stillReady: out._stillReady });
  delete out._toVoid; delete out._stillReady;
  return { ...out, voided, notVoided };
}

module.exports = { get, preview, setStart, sweepBeforeStart, parseDate, dayBefore };
