'use strict';

/**
 * Calendar billing-status icons — read-only.
 *
 *   GET /api/invoicing/event-billing-status?from=YYYY-MM-DD&to=YYYY-MM-DD
 *   → { events: [{ eventId, status, invoiceNumber }] }
 *
 * status: 'none' (billable, on no invoice yet) | 'draft' | 'finalised' | 'sent' | 'paid'.
 *
 * An event is listed when the invoice run would bill it — the same predicates
 * billing/invoice-generation.js applies (sessions, NF2F blocks naming clients,
 * report blocks with a client; never deleted, cancelled, marked not billable
 * (a no-show is billed, 31 Dec 2026), decided NOT_BILLABLE, or held for block review) — or when it
 * already sits on a live invoice line. Everything else is absent: no icon.
 *
 * Writes nothing. Owner-level billing data, so manage_billing like the rest
 * of /api/invoicing.
 */

const express = require('express');
const { pool } = require('./database');
const { requireAuth, requirePermission } = require('./permissions');
const log = require('./logger').createLogger('event-billing-status');

const router = express.Router();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 62;

// Invoice status → icon status. Unknown future values fall back by sent_status.
const RANK = { none: 0, draft: 1, finalised: 2, sent: 3, paid: 4 };
function mapInvoiceStatus(status, sentStatus) {
  const s = String(status || '').toUpperCase();
  if (s === 'VOID' || s === 'VOIDED' || s === 'DELETED') return null;
  if (s === 'PAID') return 'paid';
  if (s === 'SENT' || s === 'PART_PAID' || s === 'PARTIALLY_PAID' || s === 'OVERDUE') return 'sent';
  if (String(sentStatus || '').toUpperCase() === 'SENT') return 'sent';
  if (s === 'READY' || s === 'FINALISED' || s === 'FINALIZED' || s === 'AUTHORISED' || s === 'APPROVED') return 'finalised';
  return 'draft';                       // DRAFT, NEEDS_ATTENTION and anything not yet out the door
}

/** Most advanced invoice wins; ties keep the first (oldest) invoice number. */
function summarise(invoices) {
  let best = { status: 'none', invoiceNumber: null };
  for (const inv of invoices || []) {
    const st = mapInvoiceStatus(inv.status, inv.sentStatus);
    if (st && RANK[st] > RANK[best.status]) best = { status: st, invoiceNumber: inv.invoiceNumber || null };
  }
  return best;
}

const NOT_BILLABLE = `(LOWER(COALESCE(e.status, '')) = 'cancelled'
    OR ceb.attendance IN ('CANCELLED','NOT_BILLABLE')
    OR (ceb.attendance = 'DID_NOT_ATTEND' AND COALESCE(e.custom_metadata->'booking'->>'group', '') IN ('nf2f','report'))
    OR d.decision = 'NOT_BILLABLE'
    OR EXISTS (SELECT 1 FROM event_block_reviews br WHERE br.event_id = e.id AND br.status IN ('guessed','needs_input')))`;
const BILLABLE_KIND = `(e.event_type = 'therapy'
    OR (e.event_type = 'outlook' AND e.client_id IS NOT NULL)
    OR (e.custom_metadata->'booking'->>'group' = 'nf2f'
        AND (e.custom_metadata->'booking'->>'clientId' IS NOT NULL
             OR jsonb_array_length(CASE WHEN jsonb_typeof(e.custom_metadata->'booking'->'clients') = 'array'
                                        THEN e.custom_metadata->'booking'->'clients' ELSE '[]'::jsonb END) > 0))
    OR (e.custom_metadata->'booking'->>'group' = 'report' AND e.custom_metadata->'booking'->>'clientId' IS NOT NULL))`;

async function loadStatuses(q, orgId, from, to) {
  const { rows: [s] } = await q.query(`SELECT timezone FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  const tz = (s && s.timezone) || 'Australia/Perth';
  const { rows } = await q.query(
    `SELECT e.id AS event_id, (${BILLABLE_KIND} AND NOT ${NOT_BILLABLE}) AS billable,
            (SELECT json_agg(json_build_object('invoiceNumber', i.invoice_number, 'status', i.status, 'sentStatus', i.sent_status)
                             ORDER BY i.created_at)
               FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
              WHERE l.calendar_event_id = e.id AND l.line_status = 'ACTIVE') AS invoices
       FROM events e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN calendar_event_billing ceb ON ceb.event_id = e.id
       LEFT JOIN billing_event_decisions d ON d.event_id = e.id
      WHERE u.organisation_id = $1
        AND COALESCE(e.is_deleted, FALSE) = FALSE
        AND ((e.start_time AT TIME ZONE 'UTC') AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date`,
    [orgId, from, to, tz]);
  const out = [];
  for (const r of rows) {
    const sum = summarise(r.invoices);
    if (!r.billable && sum.status === 'none') continue;
    out.push({ eventId: r.event_id, status: sum.status, invoiceNumber: sum.invoiceNumber });
  }
  return out;
}

router.get('/api/invoicing/event-billing-status', requireAuth, requirePermission('manage_billing'), async (req, res) => {
  const orgId = req.user && req.user.organisation_id;
  if (!orgId) return res.status(403).json({ error: 'Your account is not linked to an organisation' });
  const { from, to } = req.query;
  if (!DATE_RE.test(String(from || '')) || !DATE_RE.test(String(to || '')) || from > to
      || (Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS) {
    return res.status(400).json({ error: 'from and to must be dates (YYYY-MM-DD), at most 62 days apart' });
  }
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ events: await loadStatuses(pool, orgId, from, to) });
  } catch (err) {
    log.error('event billing status failed', { error: err });
    res.status(500).json({ error: 'Internal error' });
  }
});

module.exports = router;
module.exports.mapInvoiceStatus = mapInvoiceStatus;
module.exports.summarise = summarise;
