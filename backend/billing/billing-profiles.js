'use strict';

/**
 * CLIENT BILLING PROFILES — keyed by the Splose patient id (events.client_id),
 * because the portal has no local clients table.
 *
 * A profile is created as a stub (name only) the first time invoicing meets a
 * client; nothing is invented — a missing payer or NDIS number becomes a
 * Needs Attention issue. The owner completes the profile by hand or imports
 * name / NDIS number / address from Splose.
 */

const MANAGEMENT_TYPES = ['PLAN_MANAGED', 'SELF_MANAGED', 'NDIA_MANAGED', 'OTHER'];
const PAYER_TYPES = ['PLAN_MANAGER', 'PARTICIPANT', 'NOMINEE', 'OTHER'];

const EDITABLE = {
  participantName: 'participant_name',
  ndisNumber: 'ndis_number',
  planStart: 'plan_start',
  planEnd: 'plan_end',
  managementType: 'management_type',
  payerType: 'payer_type',
  payerName: 'payer_name',
  payerEmail: 'payer_email',
  payerReference: 'payer_reference',
  payerAddress: 'payer_address',
  participantBillingAddress: 'participant_billing_address',
  defaultPractitionerUserId: 'default_practitioner_user_id',
  serviceAddress: 'service_address',
  billingNotes: 'billing_notes',
  paymentTermsDays: 'payment_terms_days',
  // Early intervention by age (owner, 7 Dec 2026; billing/early-intervention.js).
  dateOfBirth: 'date_of_birth',
};
const EI = require('./early-intervention');
const todayYmd = () => new Date().toISOString().slice(0, 10);

function validateProfilePatch(patch) {
  const errors = [];
  const values = {};
  for (const [k, raw0] of Object.entries(patch || {})) {
    if (!(k in EDITABLE)) continue;
    // Spaces alone are no answer (audit B1): '   ' is stored as nothing, never as a name or an address.
    const raw = typeof raw0 === 'string' ? raw0.trim() : raw0;
    const v = raw === '' ? null : raw;
    switch (k) {
      case 'ndisNumber':
        if (v != null && !/^\d{9}$/.test(String(v).replace(/\s+/g, ''))) errors.push('NDIS number must be 9 digits');
        else values[k] = v == null ? null : String(v).replace(/\s+/g, '');
        break;
      case 'managementType':
        if (v != null && !MANAGEMENT_TYPES.includes(v)) errors.push('managementType is invalid'); else values[k] = v;
        break;
      case 'payerType':
        if (v != null && !PAYER_TYPES.includes(v)) errors.push('payerType is invalid'); else values[k] = v;
        break;
      case 'payerEmail':
        if (v != null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v))) errors.push('Enter a valid email address'); else values[k] = v;
        break;
      case 'planStart': case 'planEnd':
        if (v != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) errors.push(`${k} must be YYYY-MM-DD`); else values[k] = v;
        break;
      case 'paymentTermsDays':
        if (v != null && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 365)) errors.push('paymentTermsDays must be 0–365');
        else values[k] = v == null ? null : Number(v);
        break;
      case 'dateOfBirth': {
        if (v == null) { values[k] = null; break; }
        const dob = EI.validDob(String(v), todayYmd());
        if (!dob) errors.push('Date of birth must be a real date (YYYY-MM-DD), not in the future');
        else values[k] = dob;
        break;
      }
      case 'defaultPractitionerUserId':
        if (v != null && !/^[0-9a-f-]{36}$/i.test(String(v))) errors.push('defaultPractitionerUserId is invalid'); else values[k] = v;
        break;
      default:
        values[k] = v == null ? null : String(v).slice(0, 2000);
    }
  }
  return { errors, values };
}

/**
 * Who the invoice goes to. Returns null when the profile cannot say — the
 * caller raises CLIENT_MISSING_PAYER rather than guessing.
 */
const text = s => (s == null ? null : String(s).trim() || null);

function resolvePayer(p) {
  if (!p) return null;
  const type = p.payer_type || (p.management_type === 'SELF_MANAGED' ? 'PARTICIPANT' : null);
  if (!type) return null;
  // A blank (spaces-only) name stored before names were trimmed is still no name [ATTENTION-4].
  if (type === 'PARTICIPANT') {
    const name = text(p.payer_name) || text(p.participant_name);
    if (!name) return null;
    return { type, name, email: p.payer_email || null, reference: p.payer_reference || null,
      address: p.payer_address || p.participant_billing_address || null };
  }
  const name = text(p.payer_name);
  if (!name) return null;
  return { type, name, email: p.payer_email || null, reference: p.payer_reference || null,
    address: p.payer_address || null };
}

/**
 * The client's service address as billing reads it: trimmed, and a blank
 * (spaces-only) value stored before text was trimmed is no address
 * [ATTENTION-R1-2]. Returns the trimmed text or null.
 */
function serviceAddressOf(p) {
  return p ? text(p.service_address) : null;
}

/** Stable grouping key: invoices never mix payers. */
function payerKey(payer) {
  if (!payer) return 'MISSING';
  return `${payer.type}|${String(payer.email || payer.name || '').trim().toLowerCase()}`;
}

/** NDIS number is required unless the payer is a private/other arrangement. */
function ndisNumberRequired(p) {
  return !p || p.management_type !== 'OTHER';
}

/**
 * A DATE column comes back from pg as a local-midnight Date; the profile
 * carries the plain 'YYYY-MM-DD' so the browser and the age rule read the same
 * day whatever the server's time zone.
 */
function norm(r) {
  if (r && r.date_of_birth != null) r.date_of_birth = EI.ymdOf(r.date_of_birth);
  return r;
}

async function getProfilesByClient(q, orgId, clientIds) {
  if (!clientIds.length) return new Map();
  const { rows } = await q.query(
    `SELECT * FROM billing_profiles WHERE organisation_id = $1 AND client_id = ANY($2::text[])`, [orgId, clientIds]);
  return new Map(rows.map(r => [r.client_id, norm(r)]));
}

/** Create stub profiles (name only) for clients that have none. */
async function ensureStubProfiles(q, orgId, clients) {
  for (const c of clients) {
    await q.query(
      `INSERT INTO billing_profiles (organisation_id, client_id, participant_name)
       VALUES ($1,$2,$3) ON CONFLICT (organisation_id, client_id) DO NOTHING`,
      [orgId, c.clientId, c.clientName || null]);
  }
}

async function listProfiles(q, orgId, { search, limit = 500 } = {}) {
  const params = [orgId];
  let where = 'bp.organisation_id = $1';
  if (search) {
    params.push(`%${String(search).toLowerCase()}%`);
    where += ` AND (LOWER(bp.participant_name) LIKE $2 OR bp.ndis_number LIKE $2 OR LOWER(bp.payer_name) LIKE $2 OR bp.client_id LIKE $2)`;
  }
  params.push(Math.min(Number(limit) || 500, 2000));
  const { rows } = await q.query(
    `SELECT bp.*, u.name AS default_practitioner_name,
            (SELECT COUNT(*)::int FROM billing_issues b WHERE b.organisation_id = bp.organisation_id
               AND b.client_id = bp.client_id AND b.status = 'OPEN') AS open_issues
       FROM billing_profiles bp LEFT JOIN users u ON u.id = bp.default_practitioner_user_id
      WHERE ${where} ORDER BY LOWER(COALESCE(bp.participant_name, bp.client_id)) LIMIT $${params.length}`, params);
  return rows.map(norm);
}

async function getProfile(q, orgId, clientId) {
  const { rows: [r] } = await q.query(
    `SELECT * FROM billing_profiles WHERE organisation_id = $1 AND client_id = $2`, [orgId, clientId]);
  return r ? norm(r) : null;
}

async function upsertProfile(q, orgId, clientId, userId, values) {
  await q.query(
    `INSERT INTO billing_profiles (organisation_id, client_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [orgId, clientId]);
  const before = await getProfile(q, orgId, clientId);
  const sets = [];
  const params = [orgId, clientId];
  for (const [k, v] of Object.entries(values)) {
    params.push(v);
    sets.push(`${EDITABLE[k]} = $${params.length}`);
  }
  // A payer edited here is no longer the one read from Splose (migration 082);
  // splose-billing-source.js#fillProfile sets the source again after its own fill.
  if (['payerType', 'payerName', 'payerEmail'].some(k => k in values)) sets.push('payer_source = NULL', 'payer_source_detail = NULL');
  // A changed service address invalidates the stored coordinates.
  if ('serviceAddress' in values && (before.service_address || '') !== (values.serviceAddress || '')) {
    sets.push('latitude = NULL', 'longitude = NULL', 'mmm_checked_at = NULL');
  }
  // A date of birth saved here is the owner's (splose-billing-source.js#fillProfile marks its own fill).
  // Only a changed date is the owner's: saving the form with the same date keeps
  // where it came from ("From Splose.") (G3-9).
  if ('dateOfBirth' in values) {
    const was = before && before.date_of_birth ? EI.ymdOf(before.date_of_birth) : null;
    const now = values.dateOfBirth == null || values.dateOfBirth === '' ? null : EI.ymdOf(values.dateOfBirth);
    if (was !== now) sets.push(now == null ? 'date_of_birth_source = NULL' : "date_of_birth_source = 'OWNER'");
  }
  params.push(userId || null);
  sets.push(`updated_by_user_id = $${params.length}`, 'updated_at = NOW()');
  const { rows: [after] } = await q.query(
    `UPDATE billing_profiles SET ${sets.join(', ')} WHERE organisation_id = $1 AND client_id = $2 RETURNING *`, params);
  return { before, after: norm(after) };
}

async function setMmmOverride(q, orgId, clientId, userId, { zone, reason }) {
  const before = await getProfile(q, orgId, clientId);
  if (!before) return { error: 'NOT_FOUND' };
  const { rows: [after] } = await q.query(
    `UPDATE billing_profiles SET mmm_manual_override = $3, mmm_override_reason = $4,
            mmm_override_by_user_id = $5, mmm_override_at = CASE WHEN $3::smallint IS NULL THEN NULL ELSE NOW() END,
            updated_at = NOW()
      WHERE organisation_id = $1 AND client_id = $2 RETURNING *`,
    [orgId, clientId, zone == null ? null : Number(zone), zone == null ? null : reason, zone == null ? null : userId]);
  return { before, after: norm(after) };
}

/** Fills blank name / NDIS number / service address from a Splose patient. Never overwrites owner data. */
function fieldsFromSplosePatient(patient, existing) {
  const out = {};
  if (!patient) return out;
  if (!existing || !existing.participant_name) out.participantName = patient.fullName || null;
  if ((!existing || !existing.ndis_number) && patient.ndisNumber && /^\d{9}$/.test(String(patient.ndisNumber).replace(/\s+/g, ''))) {
    out.ndisNumber = String(patient.ndisNumber).replace(/\s+/g, '');
  }
  if (!serviceAddressOf(existing) && patient.formattedAddress) out.serviceAddress = patient.formattedAddress;
  // A blank date of birth from Splose's patient record — only a real, past date (owner, 7 Dec 2026).
  if ((!existing || !existing.date_of_birth) && patient.dateOfBirth) {
    const dob = EI.validDob(String(patient.dateOfBirth).slice(0, 10), todayYmd());
    if (dob) out.dateOfBirth = dob;
  }
  return out;
}

module.exports = {
  MANAGEMENT_TYPES, PAYER_TYPES, EDITABLE, validateProfilePatch, resolvePayer, serviceAddressOf, payerKey, ndisNumberRequired,
  getProfilesByClient, ensureStubProfiles, listProfiles, getProfile, upsertProfile, setMmmOverride,
  fieldsFromSplosePatient, normaliseProfile: norm,
};
