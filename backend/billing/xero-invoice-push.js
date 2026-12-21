'use strict';

/**
 * OPAL INVOICE → XERO (migration 092, 21 Nov 2026).
 *
 * Owner decision: Opal creates and emails the invoice; a copy goes to Xero
 * as AUTHORISED with the SAME invoice number, so the bank feed reconciles it;
 * Xero never emails it (no /Email call, ever); payments flow Xero → Opal.
 *
 * Exactly once, fail-closed:
 *   • the link row is claimed (PENDING) under the invoice's lock before any
 *     Xero call, and every POST carries the same Idempotency-Key for that
 *     invoice, so a retry or a lost response never makes a second invoice;
 *   • before creating, Xero is asked for the invoice number: an existing copy
 *     with the same contact and total is adopted; anything else with that
 *     number stops the push (XERO_NUMBER_CLASH) — never a duplicate number;
 *   • the created invoice's total must equal Opal's to the cent, else it is
 *     voided in Xero at once and the push fails;
 *   • no Xero contact for the payer, no sales account code, or the push not
 *     switched on → nothing is written and the reason is said.
 *
 * Switch: ENABLE_XERO_WRITE=true AND ENABLE_XERO_INVOICE_PUSH=true. When on,
 * an invoice is copied before it is emailed (the email waits for Xero).
 *
 * The Xero HTTP client is injectable (setClient) so tests never touch Xero.
 */

const Settings = require('./billing-settings');
const { recordAudit } = require('./billing-audit');
const M = require('./money');

const FINAL = ['READY', 'SENT', 'PART_PAID', 'PAID'];
function err(status, message, code) { return Object.assign(new Error(message), { status, code }); }

/**
 * Xero holds (or may hold) this invoice's copy: pushed, in flight, or a failed
 * attempt that reached Xero's create call or knows a Xero id (audit D1,
 * migration 112). Such an invoice is frozen like a pushed one — it never
 * follows the calendar, is never reverted or renumbered — and a retry adopts
 * the copy Xero holds. `a` is the xero_invoice_links alias.
 */
const HELD_LINK = a => `(${a}.state IN ('PUSHED','PENDING') OR (${a}.state = 'FAILED' AND ${a}.may_be_in_xero))`;
const linkHeld = l => !!l && (l.state === 'PUSHED' || l.state === 'PENDING' || (l.state === 'FAILED' && l.may_be_in_xero === true));

function isEnabled() {
  return process.env.ENABLE_XERO_WRITE === 'true' && process.env.ENABLE_XERO_INVOICE_PUSH === 'true';
}

/* ── Xero client (real one below; tests inject a fake) ─────────────────── */

let client = null;
function setClient(c) { client = c; }

function realClient() {
  const axios = require('axios');
  const xeroApi = require('../xero-api');
  const adb = require('../accounting-db');
  const API = 'https://api.xero.com/api.xro/2.0';
  async function ctx(orgId) {
    const conn = await adb.getConnection(orgId);
    if (!conn) throw err(409, 'Xero is not connected', 'XERO_NOT_CONNECTED');
    const token = await xeroApi.ensureValidToken(conn, (r) => adb.updateConnectionTokens(conn.id, r));
    return { tenantId: conn.xero_tenant_id, headers: { Authorization: `Bearer ${token}`, 'Xero-tenant-id': conn.xero_tenant_id, Accept: 'application/json' } };
  }
  async function call(fn) {
    for (let attempt = 0; ; attempt++) {
      try { return (await fn()).data; } catch (e) {
        const st = e.response && e.response.status;
        if ((st === 429 || st === 503) && attempt < 3) {
          const wait = Math.min(Number(e.response.headers && e.response.headers['retry-after']) || 2 ** attempt, 30);
          await new Promise(r => setTimeout(r, wait * 1000));
          continue;
        }
        throw e;
      }
    }
  }
  return {
    async tenant(orgId) { return (await ctx(orgId)).tenantId; },
    async findInvoiceByNumber(orgId, number) {
      const c = await ctx(orgId);
      const d = await call(() => axios.get(`${API}/Invoices`, { headers: c.headers, params: { InvoiceNumbers: number, Statuses: 'DRAFT,SUBMITTED,AUTHORISED,PAID' }, timeout: 30000 }));
      return (d && d.Invoices || []).filter(i => i.Type === 'ACCREC');
    },
    async getInvoices(orgId, ids) {
      const c = await ctx(orgId);
      const d = await call(() => axios.get(`${API}/Invoices`, { headers: c.headers, params: { IDs: ids.join(',') }, timeout: 30000 }));
      return d && d.Invoices || [];
    },
    async findContacts(orgId, name) {
      const c = await ctx(orgId);
      const safe = String(name).replace(/"/g, '');
      const d = await call(() => axios.get(`${API}/Contacts`, { headers: c.headers, params: { where: `Name=="${safe}"`, includeArchived: false }, timeout: 30000 }));
      return d && d.Contacts || [];
    },
    async createContact(orgId, { name, email }) {
      const c = await ctx(orgId);
      const d = await call(() => axios.post(`${API}/Contacts`, { Contacts: [{ Name: name, EmailAddress: email || undefined }] }, { headers: c.headers, timeout: 30000 }));
      return d && d.Contacts && d.Contacts[0];
    },
    async createInvoice(orgId, payload, idempotencyKey) {
      const c = await ctx(orgId);
      const d = await call(() => axios.post(`${API}/Invoices`, { Invoices: [payload] },
        { headers: { ...c.headers, 'Idempotency-Key': idempotencyKey }, timeout: 30000 }));
      return d && d.Invoices && d.Invoices[0];
    },
    async voidInvoice(orgId, xeroInvoiceId, idempotencyKey) {
      const c = await ctx(orgId);
      const d = await call(() => axios.post(`${API}/Invoices/${encodeURIComponent(xeroInvoiceId)}`, { Invoices: [{ InvoiceID: xeroInvoiceId, Status: 'VOIDED' }] },
        { headers: { ...c.headers, 'Idempotency-Key': idempotencyKey }, timeout: 30000 }));
      return d && d.Invoices && d.Invoices[0];
    },
  };
}
function xc() { return client || (client = realClient()); }

/** A Xero error as something the owner can act on — never a token or a payload. */
function isUpstream(e) { return !!(e && (e.isAxiosError || e.response)); }
function xeroErrorText(e) {
  if (!isUpstream(e) && e && e.code && e.message && e.status) return e.message;   // our own err()
  const st = e && e.response && e.response.status;
  const d = e && e.response && e.response.data;
  const v = d && d.Elements && d.Elements[0] && d.Elements[0].ValidationErrors;
  if (st === 400 && v && v.length) return 'Xero refused it: ' + v.map(x => x.Message).join('; ').slice(0, 300);
  if (st === 401 || st === 403) return 'Xero refused access — reconnect Xero with invoice permission (Accounting › Connect)';
  if (st === 429) return 'Xero is limiting requests; try again in a minute';
  return 'Xero could not be reached';
}
/** Any failure as our own error: upstream (Xero/network) is always 502, never a 401 that looks like a lost session. */
function asOwn(e, fallbackCode = 'XERO_PUSH_FAILED') {
  if (!isUpstream(e) && e && e.code && e.status) return e;
  return err(502, xeroErrorText(e), fallbackCode);
}

/* ── Pure: the Xero invoice for an Opal invoice ─────────────────────────── */

/** "0.17 h × $193.99" — what a line's single Xero amount is made of (null when its quantity is 1). */
function xeroRateText(l) {
  const q = M.toQtyE4(l.quantity);
  if (q === 10000) return null;
  const unit = `$${M.fromCents(M.toCents(l.unit_price))}`;
  return l.duration_minutes != null ? `${M.qtyDisplay(q)} h × ${unit}/h` : `${M.qtyDisplay(q)} × ${unit}`;
}

function buildXeroInvoice(inv, lines, settings, contactId) {
  const taxType = inv.tax_treatment === 'GST_10_EXCLUSIVE' ? settings.xeroTaxTypeGst : settings.xeroTaxTypeGstFree;
  // Dates arrive as 'YYYY-MM-DD' text (to_char in the query) — never through a Date, which shifts a day outside UTC.
  const ymd = v => String(v).slice(0, 10);
  return {
    Type: 'ACCREC',
    Status: 'AUTHORISED',
    InvoiceNumber: inv.invoice_number,
    Reference: [inv.client_name, inv.ndis_number ? `NDIS ${inv.ndis_number}` : null].filter(Boolean).join(' · ').slice(0, 255) || undefined,
    Contact: { ContactID: contactId },
    Date: ymd(inv.issue_ymd || inv.issue_date),
    DueDate: (inv.due_ymd || inv.due_date) ? ymd(inv.due_ymd || inv.due_date) : undefined,
    LineAmountTypes: 'Exclusive',
    CurrencyCode: 'AUD',
    // Xero prices a line as Quantity × UnitAmount (4 dp quantity at most), so
    // exact time (10 min × $193.99/h = $32.33) cannot go as hours. Each line
    // goes as quantity 1 at its own amount, the hours and rate in the words
    // (owner, 4 Dec 2026): the Xero total is always the portal total.
    LineItems: lines.map(l => ({
      Description: [l.item_code, l.description, xeroRateText(l)].filter(Boolean).join(' — ').slice(0, 4000),
      Quantity: 1,
      UnitAmount: Number(l.amount),
      LineAmount: Number(l.amount),
      AccountCode: settings.xeroSalesAccountCode,
      TaxType: taxType,
    })),
  };
}

/* ── Contacts ───────────────────────────────────────────────────────────── */

async function resolveContact(pool, orgId, tenantId, inv, userId) {
  const { rows: [m] } = await pool.query(
    `SELECT xero_contact_id FROM xero_payer_contacts WHERE organisation_id = $1 AND xero_tenant_id = $2 AND payer_key = $3`, [orgId, tenantId, inv.payer_key]);
  if (m) return m.xero_contact_id;
  if (!inv.payer_name) throw err(409, 'The invoice has no payer', 'NO_RECIPIENT');
  const found = (await xc().findContacts(orgId, inv.payer_name)).filter(c => c.ContactStatus !== 'ARCHIVED');
  let contactId = null, source = null;
  if (found.length === 1) { contactId = found[0].ContactID; source = 'EXACT_MATCH'; }
  else if (found.length > 1) {
    throw err(409, `Xero has ${found.length} contacts named "${inv.payer_name}". Merge or rename them in Xero so one matches, then send again.`, 'XERO_CONTACT_AMBIGUOUS');
  } else if (process.env.ENABLE_XERO_WRITE === 'true' && process.env.ENABLE_XERO_CONTACT_CREATE === 'true') {
    const c = await xc().createContact(orgId, { name: inv.payer_name, email: inv.payer_email });
    if (!c || !c.ContactID) throw err(502, 'Xero did not create the contact', 'XERO_CONTACT_FAILED');
    contactId = c.ContactID; source = 'CREATED';
  } else {
    throw err(409, `"${inv.payer_name}" is not a contact in Xero yet. Add it in Xero (exact same name), then send again.`, 'XERO_CONTACT_MISSING');
  }
  await pool.query(
    `INSERT INTO xero_payer_contacts (organisation_id, payer_key, xero_tenant_id, xero_contact_id, contact_name, source, set_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (organisation_id, xero_tenant_id, payer_key) DO NOTHING`,
    [orgId, inv.payer_key, tenantId, contactId, inv.payer_name, source, userId || null]);
  return contactId;
}

/* ── Push ───────────────────────────────────────────────────────────────── */

async function withTx(pool, fn) {
  const tx = await pool.connect();
  try { await tx.query('BEGIN'); const out = await fn(tx); await tx.query('COMMIT'); return out; }
  catch (e) { await tx.query('ROLLBACK').catch(() => {}); throw e; }
  finally { tx.release(); }
}

/** Update the link only while it is still in `expect` state (a late failure never overwrites a success). */
async function markLink(pool, invoiceId, fields, expect = null) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(', ');
  const guard = expect ? ` AND state = $${keys.length + 2}` : '';
  const { rowCount } = await pool.query(`UPDATE xero_invoice_links SET ${sets}, updated_at = NOW() WHERE invoice_id = $1${guard}`,
    [invoiceId, ...keys.map(k => fields[k]), ...(expect ? [expect] : [])]);
  return rowCount;
}

const PENDING_STALE_MS = 5 * 60 * 1000;
const isFreshPending = l => l && l.state === 'PENDING' && Date.now() - new Date(l.updated_at).getTime() < PENDING_STALE_MS;

/**
 * Copy one final Opal invoice to Xero. Returns { state:'PUSHED', xeroInvoiceId, adopted }
 * or throws { status, code: XERO_* , message }. Safe to call again at any time.
 */
async function pushInvoice({ pool, orgId, userId, invoiceId }) {
  if (!isEnabled()) throw err(409, 'Copying invoices to Xero is switched off', 'XERO_PUSH_DISABLED');
  const settings = await Settings.ensureSettings(pool, orgId);
  if (!settings.xeroSalesAccountCode) throw err(409, 'Set the Xero sales account code in Billing settings first', 'XERO_NOT_SET_UP');
  let tenantId;
  try { tenantId = await xc().tenant(orgId); } catch (e) { throw asOwn(e); }

  // 1. Claim the link under the invoice lock (or find it done / in flight).
  const claim = await withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(
      `SELECT *, to_char(issue_date, 'YYYY-MM-DD') AS issue_ymd, to_char(due_date, 'YYYY-MM-DD') AS due_ymd
         FROM invoices WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    if (!inv) throw err(404, 'Invoice not found');
    if (!FINAL.includes(inv.status)) throw err(409, 'Only a finalised invoice is copied to Xero', 'NOT_FINAL');
    // A held invoice (an open BLOCKING item about it) is not frozen into Xero (audit E102).
    await require('./invoice-lifecycle').assertNotHeld(tx, inv);
    // Money recorded in Opal would be wiped by Xero's AmountPaid: Xero must hold the payments first.
    if (M.toCents(inv.amount_paid) > 0) {
      throw err(409, 'This invoice has payments recorded in Opal. Copy it to Xero by hand with those payments, or reverse them in Opal first.', 'XERO_HAS_OPAL_PAYMENTS');
    }
    const { rows: [link] } = await tx.query(`SELECT * FROM xero_invoice_links WHERE invoice_id = $1 FOR UPDATE`, [invoiceId]);
    if (link && link.state === 'PUSHED') return { done: link, inv };
    if (link && link.state === 'VOIDED') throw err(409, 'This invoice was voided in Xero', 'XERO_VOIDED');
    if (isFreshPending(link)) throw err(409, 'This invoice is being copied to Xero right now', 'XERO_PENDING');
    if (link && link.xero_tenant_id !== tenantId) {
      // A failed copy that never reached Xero has nothing to protect in the old
      // organisation: it moves to the connected one (audit D3). One that may be
      // in the old organisation stays refused — void it there first.
      if (linkHeld(link)) throw err(409, 'This invoice may already be in a different Xero organisation (the one connected before). Void it there, then send again.', 'XERO_TENANT_CHANGED');
      await tx.query(`UPDATE xero_invoice_links SET xero_tenant_id = $2, xero_contact_id = NULL, updated_at = NOW() WHERE invoice_id = $1`, [invoiceId, tenantId]);
      await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.xero_link_retargeted', entityType: 'invoice', entityId: invoiceId, invoiceId,
        before: { xeroTenantId: link.xero_tenant_id }, after: { xeroTenantId: tenantId }, reason: 'The failed copy never reached Xero; Xero is now connected to another organisation' });
    }
    const attempt = link ? link.attempts + 1 : 1;
    // A fresh key per attempt: safe, because every attempt first looks the number up in Xero and adopts what is there.
    const base = link ? link.idempotency_key : `opal-inv-${invoiceId}-${inv.invoice_number}`.slice(0, 110);
    if (!link) {
      await tx.query(
        `INSERT INTO xero_invoice_links (invoice_id, organisation_id, xero_tenant_id, invoice_number, idempotency_key, state, attempts)
         VALUES ($1, $2, $3, $4, $5, 'PENDING', 1)`, [invoiceId, orgId, tenantId, inv.invoice_number, base]);
    } else {
      // The number this attempt copies under (a Splose renumber may have moved it since the last attempt, audit D302).
      // The number an earlier held attempt may have used is kept in prior_numbers via the audit; Void looks both up.
      await tx.query(`UPDATE xero_invoice_links SET state = 'PENDING', attempts = $2, invoice_number = $3, updated_at = NOW() WHERE invoice_id = $1`, [invoiceId, attempt, inv.invoice_number]);
      if (link.invoice_number !== inv.invoice_number && linkHeld(link)) {
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.xero_link_number_moved', entityType: 'invoice', entityId: invoiceId, invoiceId,
          before: { invoiceNumber: link.invoice_number }, after: { invoiceNumber: inv.invoice_number }, reason: 'Renumbered since an earlier attempt that may be in Xero' });
      }
    }
    const { rows: lines } = await tx.query(
      `SELECT item_code, description, quantity, unit_price, amount, duration_minutes FROM invoice_lines
        WHERE invoice_id = $1 AND line_status = 'ACTIVE' ORDER BY ${require('./session-billing').LINE_ORDER_SQL('')}`, [invoiceId]);
    return { inv, lines, key: `${base}-a${attempt}`, knownXeroId: link ? link.xero_invoice_id : null, wasHeld: linkHeld(link),
      heldNumber: link && linkHeld(link) && link.invoice_number !== inv.invoice_number ? link.invoice_number : null };
  }).catch(e => {
    if (e && e.code === '23505') throw err(409, 'Another Opal invoice is already linked to this Xero invoice number. Nothing was copied; check the invoice numbering.', 'XERO_NUMBER_CLASH');
    throw e;
  });
  if (claim.done) return { state: 'PUSHED', xeroInvoiceId: claim.done.xero_invoice_id, adopted: false, already: true };
  const { inv, lines, key } = claim;

  const fail = async (e) => {
    const own = asOwn(e);
    await markLink(pool, invoiceId, { state: 'FAILED', last_error: own.message }, 'PENDING');
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_push_failed', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { code: own.code, message: own.message } });
    throw own;
  };

  try {
    const contactId = await resolveContact(pool, orgId, tenantId, inv, userId);
    const totalCents = M.toCents(inv.total);

    // 2. Is this number already in Xero? Adopt an identical copy; refuse anything else.
    const existing = (await xc().findInvoiceByNumber(orgId, inv.invoice_number)).filter(x => !['VOIDED', 'DELETED'].includes(x.Status));
    // The copy this link already made, still live with a different total (its
    // void was refused): sending again cannot finish it — it must be voided first (audit D103).
    const own = claim.knownXeroId ? existing.find(x => x.InvoiceID === claim.knownXeroId) : null;
    if (own && M.toCents(own.Total) !== totalCents) {
      throw err(409, `Xero holds this invoice's copy (${inv.invoice_number}) at ${own.Total}, but the invoice is ${inv.total}. Void it (Void here, or in Xero), then send again.`, 'XERO_TOTAL_MISMATCH');
    }
    // A held attempt made under an earlier number (renumbered since, audit D302): a copy there with this
    // contact is this invoice's — it must be voided before a copy is made under the new number.
    if (claim.wasHeld && !claim.knownXeroId && claim.heldNumber) {
      const old = (await xc().findInvoiceByNumber(orgId, claim.heldNumber)).filter(x => !['VOIDED', 'DELETED'].includes(x.Status)
        && x.Contact && x.Contact.ContactID === contactId);
      if (old.length === 1) {
        await markLink(pool, invoiceId, { xero_invoice_id: old[0].InvoiceID, xero_contact_id: contactId, xero_status: old[0].Status, invoice_number: claim.heldNumber }, 'PENDING');
        throw err(409, `Xero holds this invoice's earlier copy under its old number ${claim.heldNumber}. Void it (Void here, or in Xero), then send again.`, 'XERO_TOTAL_MISMATCH');
      }
      if (old.length > 1) throw err(409, `Xero has more than one invoice ${claim.heldNumber} for this contact; check Xero first.`, 'XERO_NUMBER_CLASH');
    }
    if (existing.length) {
      const same = existing.find(x => x.Contact && x.Contact.ContactID === contactId && M.toCents(x.Total) === totalCents);
      // A held copy with no Xero id, and Xero has this number for THIS contact at another total: that is this
      // invoice's own copy (a lost answer, Xero rounding a cent differently). Never renumber and copy again —
      // remember it and refuse as a total mismatch, so Void voids that copy (audit D301).
      const ownOther = !same && claim.wasHeld && !claim.knownXeroId
        ? existing.filter(x => x.Contact && x.Contact.ContactID === contactId) : [];
      if (ownOther.length === 1) {
        await markLink(pool, invoiceId, { xero_invoice_id: ownOther[0].InvoiceID, xero_contact_id: contactId, xero_status: ownOther[0].Status }, 'PENDING');
        throw err(409, `Xero holds this invoice's copy (${inv.invoice_number}) at ${ownOther[0].Total}, but the invoice is ${inv.total}. Void it (Void here, or in Xero), then send again.`, 'XERO_TOTAL_MISMATCH');
      }
      if (ownOther.length > 1) throw err(409, `Xero has more than one invoice ${inv.invoice_number} for this contact; check Xero first.`, 'XERO_NUMBER_CLASH');
      // A held copy (an earlier create may have reached Xero) whose number Xero
      // has only for someone else's invoice, and no Xero id: this invoice's copy
      // is not in Xero (Xero keeps sales invoice numbers unique, and the one with
      // this number is not this one). If the number has not gone to anyone yet,
      // the invoice takes the next free number and is no longer held, so it can
      // be sent again or voided (audit D201). A copy never attempted keeps the
      // plain refusal: Void and Revert already work for it.
      if (!same && claim.wasHeld && !claim.knownXeroId) {
        const moved = await renumberNotInXero(pool, { orgId, userId, invoiceId, number: inv.invoice_number, clash: existing });
        if (moved) {
          throw err(409, `Xero already uses invoice number ${moved.from} for another invoice, and this invoice was not in Xero. It is now ${moved.to} — send it again to copy it to Xero under that number, or void it.`, 'XERO_NUMBER_RENUMBERED');
        }
      }
      if (!same || existing.length > 1) {
        throw err(409, `Xero already has invoice ${inv.invoice_number} for a different contact or amount. Nothing was copied; check Xero and the invoice numbering.`, 'XERO_NUMBER_CLASH');
      }
      await markLink(pool, invoiceId, { state: 'PUSHED', xero_invoice_id: same.InvoiceID, xero_contact_id: contactId, xero_status: same.Status,
        xero_total: same.Total, xero_amount_paid: same.AmountPaid || 0, last_error: null, pushed_at: new Date() }, 'PENDING');
      await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_adopted', entityType: 'invoice', entityId: invoiceId, invoiceId,
        after: { xeroInvoiceId: same.InvoiceID, number: inv.invoice_number } });
      return { state: 'PUSHED', xeroInvoiceId: same.InvoiceID, adopted: true };
    }

    // 3. Create it, once. From here Xero may hold a copy even if no answer comes back (audit D1).
    const payload = buildXeroInvoice(inv, lines, settings, contactId);
    await markLink(pool, invoiceId, { may_be_in_xero: true }, 'PENDING');
    const created = await xc().createInvoice(orgId, payload, key);
    if (!created || !created.InvoiceID) throw err(502, 'Xero did not return the invoice', 'XERO_PUSH_FAILED');
    // Remember the Xero id at once, so nothing can lose track of a live Xero invoice.
    await markLink(pool, invoiceId, { xero_invoice_id: created.InvoiceID, xero_contact_id: contactId, xero_status: created.Status }, 'PENDING');
    if (M.toCents(created.Total) !== totalCents) {
      let voided = false;
      try { await xc().voidInvoice(orgId, created.InvoiceID, `${key}-void-mismatch`); voided = true; } catch (_) { /* reported below */ }
      // Voided: nothing live is left in Xero, so a corrected retry may copy it afresh. Not voided: it stays held.
      if (voided) await markLink(pool, invoiceId, { xero_status: 'VOIDED', may_be_in_xero: false }, 'PENDING');
      throw err(502, `Xero calculated ${created.Total} but the invoice is ${inv.total}; ${voided ? 'the Xero copy was voided' : 'the Xero copy could NOT be voided — void it in Xero'}. Check the line amounts.`, 'XERO_TOTAL_MISMATCH');
    }
    await markLink(pool, invoiceId, { state: 'PUSHED', xero_total: created.Total, xero_amount_paid: created.AmountPaid || 0,
      last_error: null, pushed_at: new Date() }, 'PENDING');
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_pushed', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { xeroInvoiceId: created.InvoiceID, number: inv.invoice_number, total: inv.total, status: created.Status } });
    return { state: 'PUSHED', xeroInvoiceId: created.InvoiceID, adopted: false };
  } catch (e) {
    return fail(e);
  }
}

/**
 * A number Xero holds only for another invoice, on an invoice whose copy is not
 * in Xero (audit D201): the invoice takes the next free number — only while
 * that number has gone to no one (not emailed, not SMSed, nothing paid) — and
 * the link is released (not in Xero, nothing to void there). Audited with the
 * Xero invoice(s) that hold the old number. Returns { from, to } or null when
 * the number has already gone out (then it stays refused). Its new final PDF
 * is made when it is next viewed or sent (lifecycle.ensureFinalPdf).
 */
async function renumberNotInXero(pool, { orgId, userId, invoiceId, number, clash }) {
  // The new number must be free in Splose too, checked as Finalise checks it
  // (audit D304): Splose read fresh, its highest number remembered so the next
  // number allocated is above it; Splose connected but unreadable → nothing is
  // renumbered and the owner is told (the number cannot be shown to be unique).
  const settings = await Settings.ensureSettings(pool, orgId);
  if (settings.sploseInvoiceCheck !== false) {
    const SB = require('./splose-billing-source');
    const chk = await SB.checkNumber(pool, orgId, number, settings.invoicePrefix);
    if (chk.status === 'UNAVAILABLE') {
      throw err(409, `Xero already uses invoice number ${number} for another invoice, so this invoice needs a new number — but Splose could not be read to confirm a new number is not used there. Nothing was changed; try again shortly.`, 'SPLOSE_UNAVAILABLE');
    }
  }
  const out = await withTx(pool, async tx => {
    const { rows: [inv] } = await tx.query(
      `SELECT id, invoice_number, status, sent_status, email_send_count, sms_status, amount_paid FROM invoices
        WHERE id = $1 AND organisation_id = $2 FOR UPDATE`, [invoiceId, orgId]);
    const unsent = inv && inv.status === 'READY' && inv.invoice_number === number
      && (inv.sent_status === 'NOT_SENT' || (inv.sent_status === 'FAILED' && !(Number(inv.email_send_count) > 0)))
      && !['SENT', 'SENDING'].includes(inv.sms_status || 'NOT_SENT') && M.toCents(inv.amount_paid || 0) === 0;
    if (!unsent) return null;
    const next = await Settings.allocateInvoiceNumber(tx, orgId);
    await tx.query(`UPDATE invoices SET invoice_number = $2, updated_at = NOW() WHERE id = $1`, [invoiceId, next]);
    // Its final PDF carries the old number: kept as history, a new one is made below.
    await tx.query(`UPDATE invoice_documents SET is_final = FALSE WHERE invoice_id = $1 AND is_final`, [invoiceId]);
    await tx.query(
      `UPDATE xero_invoice_links SET state = 'FAILED', may_be_in_xero = FALSE, invoice_number = $2,
              last_error = $3, updated_at = NOW() WHERE invoice_id = $1 AND xero_invoice_id IS NULL`,
      [invoiceId, next, `Number ${number} is used in Xero by another invoice; renumbered ${next}`]);
    const held = clash.map(x => ({ xeroInvoiceId: x.InvoiceID, contactId: x.Contact ? x.Contact.ContactID : null, total: x.Total, status: x.Status }));
    await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.renumbered', entityType: 'invoice', entityId: invoiceId, invoiceId,
      before: { invoiceNumber: number }, after: { invoiceNumber: next, xeroHoldsOldNumber: held },
      reason: 'Number already used in Xero by another invoice; this invoice was not in Xero' });
    return { from: number, to: next };
  });
  return out;
}

/** Before an Opal invoice is emailed: copy it to Xero when that is switched on. */
async function beforeEmail({ pool, orgId, userId, invoiceId }) {
  if (!isEnabled()) return null;
  return pushInvoice({ pool, orgId, userId, invoiceId });
}

/**
 * Before an Opal invoice is voided: void its Xero copy first. A link that
 * never recorded a Xero id (a lost response, a crash) is looked up by number
 * so a live Xero invoice is never left behind. A Xero invoice with payments
 * or credits cannot be voided — then nothing changes and the owner is told.
 */
async function beforeVoid({ pool, orgId, userId, invoiceId }) {
  const { rows: [link] } = await pool.query(`SELECT * FROM xero_invoice_links WHERE invoice_id = $1 AND organisation_id = $2`, [invoiceId, orgId]);
  if (!link || link.state === 'VOIDED') return null;
  if (isFreshPending(link)) throw err(409, 'This invoice is being copied to Xero; try again in a moment', 'XERO_PENDING');
  // A copy that never reached Xero (failed before anything was sent, no Xero id)
  // has nothing to void there, whether copying to Xero is on or off (audit D202).
  if (!linkHeld(link) && !link.xero_invoice_id) {
    await markLink(pool, invoiceId, { state: 'VOIDED' });
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_voided', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { xeroInvoiceId: null, neverInXero: true } });
    return { voided: true, xeroTouched: false };
  }
  // A failed copy Opal itself voided in Xero (the total-mismatch auto-void: Xero
  // status VOIDED, no longer possibly live) has nothing left to void there either,
  // with copying to Xero on or off (audit D306). Its Xero id is kept on the link.
  if (!linkHeld(link) && link.xero_status === 'VOIDED') {
    await markLink(pool, invoiceId, { state: 'VOIDED' });
    await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_voided', entityType: 'invoice', entityId: invoiceId, invoiceId,
      after: { xeroInvoiceId: link.xero_invoice_id, alreadyVoidedInXero: true } });
    return { voided: true, xeroTouched: false };
  }
  if (!isEnabled()) throw err(409, 'This invoice is linked to Xero, and copying to Xero is switched off — void it in Xero first, or switch it back on', 'XERO_PUSH_DISABLED');
  let target = null;
  try {
    // A copy Xero may hold must be voided in the organisation that holds it (audit D2).
    if (linkHeld(link) || link.xero_invoice_id) {
      const tenantId = await xc().tenant(orgId);
      if (link.xero_tenant_id !== tenantId) {
        throw err(409, 'This invoice was copied to a different Xero organisation than the one connected now. Void it in that Xero organisation first, then void it here.', 'XERO_TENANT_CHANGED');
      }
    }
    if (link.xero_invoice_id) {
      [target] = await xc().getInvoices(orgId, [link.xero_invoice_id]);
      // Xero not returning a copy it has an id for is not "nothing to void": refuse, never mark it voided.
      if (!target) throw err(409, `Xero could not find this invoice's copy (${link.invoice_number}) in the connected organisation. Check Xero and void it there first.`, 'XERO_NOT_FOUND');
    } else if (linkHeld(link)) {
      // No Xero id, but the copy may have been made (a lost answer): only a Xero
      // invoice with this number that IS this invoice — its contact and total —
      // is voided. Splose shares the number sequence, so the same number in
      // Xero can be someone else's invoice (audit D101): refuse, never guess.
      const { rows: [inv] } = await pool.query(`SELECT total, payer_key, invoice_number FROM invoices WHERE id = $1`, [invoiceId]);
      const { rows: [pc] } = await pool.query(
        `SELECT xero_contact_id FROM xero_payer_contacts WHERE organisation_id = $1 AND xero_tenant_id = $2 AND payer_key = $3`,
        [orgId, link.xero_tenant_id, inv.payer_key]);
      const contactId = link.xero_contact_id || (pc && pc.xero_contact_id) || null;
      // The copy may sit under the link's number or, renumbered since, the invoice's own (audit D302).
      const numbers = [...new Set([link.invoice_number, inv.invoice_number].filter(Boolean))];
      const found = [];
      for (const n of numbers) found.push(...(await xc().findInvoiceByNumber(orgId, n)).filter(x => !['VOIDED', 'DELETED'].includes(x.Status)));
      // With the contact known, a copy under this number for this contact is this invoice's, whatever its
      // total (Xero may round a cent differently, audit D301); one for another contact never is.
      const mine = contactId ? found.filter(x => x.Contact && x.Contact.ContactID === contactId)
        : found.filter(x => M.toCents(x.Total) === M.toCents(inv.total));
      const label = numbers.join(' / ');
      if (mine.length > 1) throw err(409, `Xero has more than one invoice ${label} that could be this one; void the right one in Xero first, then void it here.`, 'XERO_NUMBER_CLASH');
      if (!mine.length && found.length) {
        const { rows: [st] } = await pool.query(
          `SELECT status, sent_status, email_send_count, sms_status, amount_paid FROM invoices WHERE id = $1`, [invoiceId]);
        const unsent = st && st.status === 'READY' && (st.sent_status === 'NOT_SENT' || (st.sent_status === 'FAILED' && !(Number(st.email_send_count) > 0)))
          && !['SENT', 'SENDING'].includes(st.sms_status || 'NOT_SENT') && M.toCents(st.amount_paid || 0) === 0;
        // The way out named only where it applies (audit D305).
        throw err(409, `Xero has invoice ${label} for a different contact or amount — it is not this invoice's copy, so nothing was voided. `
          + (unsent ? 'Send this invoice again: as it has not gone to anyone, it takes the next free number and is then no longer held, so it can be voided here.'
            : 'This invoice has already gone out, so its number cannot change and Opal will not guess which Xero invoice is its copy. Cancel it with a credit note in Xero instead.'), 'XERO_NUMBER_CLASH');
      }
      target = mine[0] || null;
    }
    // Otherwise the copy never reached Xero (failed before anything was sent): Xero is not touched.
    if (target && (Number(target.AmountPaid) > 0 || Number(target.AmountCredited) > 0)) {
      throw err(409, 'Xero has payments or credits on this invoice. Remove them in Xero (or raise a credit note) before voiding.', 'XERO_HAS_PAYMENTS');
    }
    if (target && !['VOIDED', 'DELETED'].includes(target.Status)) await xc().voidInvoice(orgId, target.InvoiceID, `${link.idempotency_key}-void`);
  } catch (e) {
    throw asOwn(e, 'XERO_VOID_FAILED');
  }
  await markLink(pool, invoiceId, { state: 'VOIDED', xero_status: 'VOIDED', ...(target ? { xero_invoice_id: target.InvoiceID } : {}) });
  await recordAudit(pool, { orgId, actorUserId: userId, action: 'invoice.xero_voided', entityType: 'invoice', entityId: invoiceId, invoiceId,
    after: { xeroInvoiceId: target ? target.InvoiceID : null } });
  return { voided: true };
}

/**
 * Payments: Xero is the record (bank feed, credit notes). For every invoice
 * copied to Xero, Opal's amount_paid = Xero's Total − AmountDue (payments
 * plus credits), both ways — a payment reversed in Xero comes back too.
 * Audited per change. Never writes to Xero.
 */
async function syncPayments({ pool, orgId, userId }) {
  const { rows: links } = await pool.query(
    `SELECT l.invoice_id, l.xero_invoice_id, l.xero_tenant_id FROM xero_invoice_links l JOIN invoices i ON i.id = l.invoice_id
      WHERE l.organisation_id = $1 AND l.state = 'PUSHED' AND l.xero_invoice_id IS NOT NULL
        AND i.status IN ('READY', 'SENT', 'PART_PAID', 'PAID')`, [orgId]);
  const out = { checked: links.length, updated: 0, voidedInXero: 0, notFound: 0 };
  if (!links.length) return out;
  let tenantId;
  try { tenantId = await xc().tenant(orgId); } catch (e) { throw asOwn(e, 'XERO_SYNC_FAILED'); }
  // A copy Xero no longer returns (deleted, or Xero now connected to another
  // organisation) is said on the invoice and counted — never skipped silently (audit D7).
  const notFound = async (l, why) => {
    await markLink(pool, l.invoice_id, { last_error: why }, 'PUSHED');
    out.notFound++;
  };
  const here = [];
  for (const l of links) {
    if (l.xero_tenant_id !== tenantId) await notFound(l, 'Not in the connected Xero organisation (Xero was reconnected to another one) — payments no longer follow Xero');
    else here.push(l);
  }
  for (let i = 0; i < here.length; i += 50) {
    const chunk = here.slice(i, i + 50);
    let xs;
    try { xs = await xc().getInvoices(orgId, chunk.map(l => l.xero_invoice_id)); } catch (e) { throw asOwn(e, 'XERO_SYNC_FAILED'); }
    const byId = new Map(xs.map(x => [x.InvoiceID, x]));
    for (const l of chunk) {
      const x = byId.get(l.xero_invoice_id);
      if (!x) { await notFound(l, 'Not found in the connected Xero organisation — payments no longer follow Xero'); continue; }
      if (x.Status === 'VOIDED' || x.Status === 'DELETED') {
        // Voided in Xero by hand: say so; Opal's invoice is not changed silently.
        await markLink(pool, l.invoice_id, { xero_status: x.Status, last_error: 'Voided in Xero but not in Opal — void it in Opal too, or re-approve it in Xero' }, 'PUSHED');
        out.voidedInXero++;
        continue;
      }
      const totalX = M.toCents(x.Total || 0);
      const dueCents = x.AmountDue != null ? M.toCents(x.AmountDue) : totalX - M.toCents(x.AmountPaid || 0) - M.toCents(x.AmountCredited || 0);
      const paidCents = Math.min(totalX, Math.max(0, totalX - dueCents));
      await withTx(pool, async tx => {
        const { rows: [inv] } = await tx.query(`SELECT * FROM invoices WHERE id = $1 FOR UPDATE`, [l.invoice_id]);
        const { rows: [lk] } = await tx.query(`SELECT state FROM xero_invoice_links WHERE invoice_id = $1 FOR UPDATE`, [l.invoice_id]);
        if (!inv || inv.status === 'VOID' || !lk || lk.state !== 'PUSHED') return;      // voided meanwhile
        await tx.query(`UPDATE xero_invoice_links SET xero_status = $2, xero_amount_paid = $3, payments_synced_at = NOW(), last_error = NULL, updated_at = NOW() WHERE invoice_id = $1`,
          [l.invoice_id, x.Status, M.fromCents(paidCents)]);
        // Manual override (migration 098): kept while Xero still says what it said when it was
        // set; once Xero reports a different paid figure, Xero wins — audited, never silent.
        const D = require('./invoice-delivery');
        if (inv.payment_override) {
          if (D.overrideStands(inv, paidCents)) return;
          await tx.query(`UPDATE invoices SET payment_override = NULL, payment_override_xero_paid = NULL, updated_at = NOW() WHERE id = $1`, [l.invoice_id]);
          await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.payment_override_superseded_by_xero', entityType: 'invoice', entityId: l.invoice_id, invoiceId: l.invoice_id,
            before: { override: inv.payment_override, overrideAt: inv.payment_override_at, xeroPaidAtOverride: inv.payment_override_xero_paid, amountPaid: inv.amount_paid, status: inv.status },
            after: { xeroPaid: M.fromCents(paidCents) } });
        }
        if (M.toCents(inv.amount_paid) === paidCents) return;
        const total = M.toCents(inv.total);
        const status = paidCents >= total ? 'PAID' : paidCents > 0 ? 'PART_PAID' : (inv.sent_status === 'SENT' ? 'SENT' : 'READY');
        await tx.query(`UPDATE invoices SET amount_paid = $2, status = $3, updated_at = NOW() WHERE id = $1`, [l.invoice_id, M.fromCents(paidCents), status]);
        await recordAudit(tx, { orgId, actorUserId: userId, action: 'invoice.payment_from_xero', entityType: 'invoice', entityId: l.invoice_id, invoiceId: l.invoice_id,
          before: { amountPaid: inv.amount_paid, status: inv.status }, after: { amountPaid: M.fromCents(paidCents), status } });
        out.updated++;
      });
    }
  }
  return out;
}

/** Is this invoice's money tracked in Xero (so payments are not entered in Opal, and voids go through Xero)? */
async function isLinked(q, invoiceId) {
  const { rows } = await q.query(`SELECT 1 FROM xero_invoice_links l WHERE l.invoice_id = $1 AND ${HELD_LINK('l')}`, [invoiceId]);
  return rows.length > 0;
}

module.exports = { HELD_LINK, linkHeld, isEnabled, setClient, buildXeroInvoice, pushInvoice, beforeEmail, beforeVoid, syncPayments, isLinked, xeroErrorText };
