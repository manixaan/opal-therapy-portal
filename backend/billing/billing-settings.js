'use strict';

/**
 * BILLING SETTINGS — one row per organisation, created on first use.
 *
 * Business name / address / phone / email are NOT duplicated: when the billing
 * row leaves them blank they fall back to the organisation settings the
 * Settings tab already manages (org_settings). ABN, payment details, footer,
 * numbering and billing policy live here because nothing held them before.
 */

const SETTINGS_FIELDS = {
  invoicePrefix: 'invoice_prefix',
  nextInvoiceNumber: 'next_invoice_number',
  invoiceNumberPadding: 'invoice_number_padding',
  paymentTermsDays: 'payment_terms_days',
  businessName: 'business_name',
  abn: 'abn',
  businessEmail: 'business_email',
  businessPhone: 'business_phone',
  businessAddress: 'business_address',
  paymentDetails: 'payment_details',
  invoiceFooter: 'invoice_footer',
  returnTravelPayable: 'return_travel_payable',
  defaultTaxTreatment: 'default_tax_treatment',
  defaultTripAllocationMethod: 'default_trip_allocation_method',
  completionRule: 'completion_rule',
  timezone: 'timezone',
  sessionDescription: 'session_description',
  xeroSalesAccountCode: 'xero_sales_account_code',
  xeroTaxTypeGstFree: 'xero_tax_type_gst_free',
  xeroTaxTypeGst: 'xero_tax_type_gst',
  autoDraftsEnabled: 'auto_drafts_enabled',
  sploseInvoiceCheck: 'splose_invoice_check',
};

function rowToSettings(r) {
  const out = {};
  for (const [k, col] of Object.entries(SETTINGS_FIELDS)) out[k] = r[col];
  out.nextInvoiceNumber = Number(out.nextInvoiceNumber);
  out.invoiceNumberPadding = Number(out.invoiceNumberPadding);
  out.paymentTermsDays = Number(out.paymentTermsDays);
  out.sploseInvoiceNumberHigh = r.splose_invoice_number_high == null ? null : Number(r.splose_invoice_number_high);
  out.sploseNumbersCheckedAt = r.splose_numbers_checked_at || null;
  out.sploseWatchLastAt = r.splose_watch_last_at || null;
  out.sploseWatchLastResult = r.splose_watch_last_result || null;
  out.autoDraftsLastAt = r.auto_drafts_last_at || null;
  out.autoDraftsLastPeriod = r.auto_drafts_last_period || null;
  out.autoDraftsLastError = r.auto_drafts_last_error || null;
  out.updatedAt = r.updated_at;
  return out;
}

async function ensureSettings(q, orgId) {
  await q.query(`INSERT INTO billing_settings (organisation_id) VALUES ($1) ON CONFLICT DO NOTHING`, [orgId]);
  const { rows: [r] } = await q.query(`SELECT * FROM billing_settings WHERE organisation_id = $1`, [orgId]);
  return rowToSettings(r);
}

/** org_settings (Settings tab) — org row merged over the 'opal' singleton. */
async function loadOrgProfile(q, orgId) {
  const { rows } = await q.query(
    `SELECT org_id, settings FROM org_settings WHERE org_id = ANY($1::text[])`, [[String(orgId), 'opal']]);
  const base = (rows.find(r => r.org_id === 'opal') || {}).settings || {};
  const own = (rows.find(r => r.org_id === String(orgId)) || {}).settings || {};
  const s = { ...base, ...own };
  return {
    name: s.name || null,
    businessAddress: s.businessAddress || null,
    businessPhone: s.businessPhone || null,
    businessEmail: s.businessEmail || null,
    website: s.website || null,
  };
}

/**
 * Printed at the bottom of every invoice when Billing settings leaves "Payment
 * details" blank (the owner's wording, 28 Nov 2026). Editable in Billing settings.
 */
const DEFAULT_PAYMENT_DETAILS = [
  'Please pay via bank transfer',
  '',
  'Name: Opal Therapy PTY LTD',
  'BSB: 067-873',
  'Account Number: 2482 0381',
  '',
  'Contact information',
  'Ann Mathew',
  '0484 827 212',
  'ann.mathew@opaltherapy.com.au',
].join('\n');

/** The company and invoice contact on every invoice and invoice email (owner, 1 Dec 2026). Billing settings can replace them. */
const DEFAULT_BUSINESS_NAME = 'Opal Therapy Pty Ltd';
const DEFAULT_BUSINESS_EMAIL = 'ann.mathew@opaltherapy.com.au';

/** Opal Therapy Pty Limited's ABN (owner-confirmed 28 Nov 2026); Billing settings can replace it. */
const DEFAULT_ABN = '49 699 791 958';

/** What an invoice prints for each business detail Billing settings leaves blank. */
function businessFallbacks(org) {
  return {
    name: DEFAULT_BUSINESS_NAME, abn: DEFAULT_ABN, email: DEFAULT_BUSINESS_EMAIL,
    phone: org.businessPhone || null, address: org.businessAddress || null, paymentDetails: DEFAULT_PAYMENT_DETAILS,
  };
}

/** The business identity printed on an invoice. */
async function businessProfile(q, orgId) {
  const [st, org] = await Promise.all([ensureSettings(q, orgId), loadOrgProfile(q, orgId)]);
  const blank = businessFallbacks(org);
  return {
    name: st.businessName || blank.name,
    abn: st.abn || blank.abn,
    email: st.businessEmail || blank.email,
    phone: st.businessPhone || blank.phone,
    address: st.businessAddress || blank.address,
    website: org.website || null,
    paymentDetails: st.paymentDetails || blank.paymentDetails,
    footer: st.invoiceFooter || null,
    paymentTermsDays: st.paymentTermsDays,
    timezone: st.timezone,
  };
}

function validateSettingsPatch(patch) {
  const errors = [];
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in SETTINGS_FIELDS)) continue;
    switch (k) {
      case 'nextInvoiceNumber':
        if (!(Number.isInteger(Number(v)) && Number(v) > 0)) errors.push('nextInvoiceNumber must be a positive whole number');
        else out[k] = Number(v);
        break;
      case 'invoiceNumberPadding':
        if (!(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 10)) errors.push('invoiceNumberPadding must be 0–10');
        else out[k] = Number(v);
        break;
      case 'paymentTermsDays':
        if (!(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365)) errors.push('paymentTermsDays must be 0–365');
        else out[k] = Number(v);
        break;
      case 'returnTravelPayable':
      case 'autoDraftsEnabled':
      case 'sploseInvoiceCheck':
        out[k] = v === true || v === 'true';
        break;
      case 'defaultTaxTreatment':
        if (!['GST_FREE', 'GST_10_EXCLUSIVE'].includes(v)) errors.push('defaultTaxTreatment is invalid'); else out[k] = v;
        break;
      case 'defaultTripAllocationMethod':
        if (!['EQUAL_PER_CLIENT', 'PER_SESSION', 'MANUAL_WEIGHTED'].includes(v)) errors.push('defaultTripAllocationMethod is invalid'); else out[k] = v;
        break;
      case 'completionRule':
        if (!['PAST_CONFIRMED', 'EXPLICIT_ONLY'].includes(v)) errors.push('completionRule is invalid'); else out[k] = v;
        break;
      case 'abn': {
        const digits = String(v || '').replace(/\s+/g, '');
        if (digits && !/^\d{11}$/.test(digits)) errors.push('ABN must be 11 digits');
        else out[k] = digits ? `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}` : null;
        break;
      }
      case 'invoicePrefix':
        if (!/^[A-Za-z0-9\-_/]{0,20}$/.test(String(v || ''))) errors.push('invoicePrefix may use letters, digits, - _ / (max 20)');
        else out[k] = String(v || '');
        break;
      case 'xeroSalesAccountCode':
        if (v != null && v !== '' && !/^[A-Za-z0-9.\-]{1,10}$/.test(String(v))) errors.push('Xero sales account code is invalid');
        else out[k] = v == null || v === '' ? null : String(v);
        break;
      case 'xeroTaxTypeGstFree':
      case 'xeroTaxTypeGst':
        if (!/^[A-Z0-9_]{2,30}$/.test(String(v || ''))) errors.push(`${FIELD_LABELS[k]} must be a Xero tax type code (e.g. EXEMPTOUTPUT, OUTPUT)`);
        else out[k] = String(v);
        break;
      case 'timezone':
        if (!/^[A-Za-z_]+\/[A-Za-z_]+$/.test(String(v || ''))) errors.push('timezone is invalid'); else out[k] = v;
        break;
      default:
        out[k] = v == null ? null : String(v).slice(0, 4000);
    }
  }
  return { errors, values: out };
}

/** Field names as the Billing settings form words them (for a refusal the owner can read). */
const FIELD_LABELS = {
  invoicePrefix: 'Invoice prefix', nextInvoiceNumber: 'Next invoice number', invoiceNumberPadding: 'Minimum digits',
  businessName: 'Business name', abn: 'ABN', businessEmail: 'Email', businessPhone: 'Phone',
  businessAddress: 'Address', paymentDetails: 'Payment details', invoiceFooter: 'Invoice footer',
  sessionDescription: 'Session description', defaultTaxTreatment: 'GST on new invoices',
  defaultTripAllocationMethod: 'Default trip allocation', completionRule: 'Bill sessions once they have happened', timezone: 'Time zone',
  autoDraftsEnabled: 'Keep drafts up to date', sploseInvoiceCheck: 'Check Splose invoicing',
  xeroSalesAccountCode: 'Xero sales account code', xeroTaxTypeGstFree: 'Xero tax code, GST-free', xeroTaxTypeGst: 'Xero tax code, with GST',
};

/**
 * Refuse a save made from a form that is out of date (23 Dec 2026). Must run in
 * the saving transaction: it locks the row, which finalising also locks to take
 * a number, so the next invoice number cannot move between this check and the save.
 *
 * `expected` holds, per field, the value the form was loaded with. A field that
 * has changed since is refused. The next invoice number moves by itself with
 * every finalised invoice, so it is never saved without its loaded value.
 */
async function assertNotStale(tx, orgId, values, expected) {
  await ensureSettings(tx, orgId);
  const { rows: [r] } = await tx.query(`SELECT * FROM billing_settings WHERE organisation_id = $1 FOR UPDATE`, [orgId]);
  const current = rowToSettings(r);
  const loaded = expected && typeof expected === 'object' ? expected : {};
  const has = k => Object.prototype.hasOwnProperty.call(loaded, k);
  const stale = Object.keys(values).filter(k => (has(k)
    ? String(loaded[k] ?? '') !== String(current[k] ?? '')
    : k === 'nextInvoiceNumber' && String(values[k]) !== String(current[k])));
  if (stale.length) {
    throw Object.assign(new Error(`Changed since this page was opened: ${stale.map(k => FIELD_LABELS[k] || k).join(', ')}. Nothing was saved. Reload the settings, then make your change again.`),
      { status: 409, code: 'SETTINGS_CHANGED' });
  }
}

async function updateSettings(q, orgId, userId, values) {
  await ensureSettings(q, orgId);
  const sets = [];
  const params = [orgId];
  for (const [k, v] of Object.entries(values)) {
    params.push(v);
    sets.push(`${SETTINGS_FIELDS[k]} = $${params.length}`);
  }
  if (!sets.length) return ensureSettings(q, orgId);
  params.push(userId || null);
  await q.query(
    `UPDATE billing_settings SET ${sets.join(', ')}, updated_by_user_id = $${params.length}, updated_at = NOW()
      WHERE organisation_id = $1`, params);
  return ensureSettings(q, orgId);
}

function formatInvoiceNumber(prefix, n, padding) {
  return `${prefix || ''}${padding ? String(n).padStart(padding, '0') : String(n)}`;
}

/**
 * Allocates the next invoice number under a row lock, skipping any number
 * already used (e.g. the owner lowered the counter). Must run in a transaction.
 * Never at or below the highest number Splose has issued (migration 082), so
 * the two systems cannot hand out the same number.
 */
async function allocateInvoiceNumber(q, orgId) {
  await ensureSettings(q, orgId);
  const { rows: [s] } = await q.query(
    `SELECT invoice_prefix, next_invoice_number, invoice_number_padding, splose_invoice_number_high FROM billing_settings
      WHERE organisation_id = $1 FOR UPDATE`, [orgId]);
  let n = Math.max(Number(s.next_invoice_number), Number(s.splose_invoice_number_high || 0) + 1);
  for (let guard = 0; guard < 10000; guard++, n++) {
    const candidate = formatInvoiceNumber(s.invoice_prefix, n, Number(s.invoice_number_padding));
    const { rows } = await q.query(
      `SELECT 1 FROM invoices WHERE organisation_id = $1 AND invoice_number = $2`, [orgId, candidate]);
    if (!rows.length) {
      await q.query(`UPDATE billing_settings SET next_invoice_number = $2 WHERE organisation_id = $1`, [orgId, n + 1]);
      return candidate;
    }
  }
  throw new Error('Could not allocate an invoice number');
}

module.exports = {
  SETTINGS_FIELDS, DEFAULT_PAYMENT_DETAILS, DEFAULT_ABN, ensureSettings, loadOrgProfile, businessFallbacks, businessProfile, validateSettingsPatch,
  updateSettings, assertNotStale, formatInvoiceNumber, allocateInvoiceNumber,
};
