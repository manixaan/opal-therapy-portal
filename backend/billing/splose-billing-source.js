'use strict';

/**
 * SPLOSE AS A BILLING SOURCE (migration 082) — read-only. Nothing here writes
 * to Splose.
 *
 *   1. Payer. Splose's client record says how the plan is managed
 *      (ndisInfo.fundManagement) but not who the plan manager is. The only
 *      link is the contact on each Splose invoice. Every run imports them
 *      into Opal's payer directory (billing/payer-directory.js), and a blank
 *      payer is filled from the client's latest invoice there. Blanks are
 *      filled; owner data never is.
 *   2. Support activities. Report writing and other work logged in Splose as
 *      a "support activity" is billed as a SPLOSE_ACTIVITY line. An activity
 *      Splose has already invoiced (invoiceId) or marked doNotInvoice is not.
 *   3. Numbering. Opal continues after the highest number Splose has issued
 *      with the same prefix, and a draft whose number Splose has since used is
 *      renumbered before it is finalised.
 *
 * Fail-closed: when Splose is connected but cannot be read completely, the
 * run holds back whatever it would have needed Splose to judge.
 */

const BP = require('./billing-profiles');
const PD = require('./payer-directory');
const { recordAudit } = require('./billing-audit');

let injected = null;
// Splose's service list as last read, for a preview (which never reads Splose).
let lastServices = new Map();
/** Tests replace the Splose client; production uses ../splose-api. */
function setSploseSource(source) { injected = source || null; lastServices = new Map(); resetNumberCheck(); }
function api() { return injected || require('../splose-api'); }

function isConnected() {
  const a = api();
  return typeof a.isConfigured === 'function' ? !!a.isConfigured() : false;
}

function complete(list) {
  return Array.isArray(list) && list._fetchComplete !== false;
}

function addDaysIso(ymd, n) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/** Latest invoice per patient: issue date, then id. Archived invoices do not count. */
function latestInvoices(invoices) {
  const out = new Map();
  for (const inv of invoices) {
    if (!inv || inv.isArchived || inv.patientId == null) continue;
    const k = String(inv.patientId);
    const cur = out.get(k);
    const newer = !cur || String(inv.issueDate || '') > String(cur.issueDate || '')
      || (String(inv.issueDate || '') === String(cur.issueDate || '') && Number(inv.id) > Number(cur.id));
    if (newer) out.set(k, inv);
  }
  return out;
}

/** Highest numeric suffix among Splose invoice numbers that are exactly prefix + digits. */
function highestNumber(numbers, prefix) {
  const p = String(prefix || '');
  let high = 0;
  for (const n of numbers) {
    const s = String(n || '');
    if (!s.startsWith(p)) continue;
    const rest = s.slice(p.length);
    if (!/^\d+$/.test(rest)) continue;
    high = Math.max(high, Number(rest));
  }
  return high;
}

/**
 * One Splose list, read on its own: a failure or a truncated list is logged
 * (which list, and why — never a key or a record) and reported, not thrown.
 */
async function readList(name, fn) {
  try {
    const list = await fn();
    if (!complete(list)) {
      console.warn(`⚠️  Splose ${name}: list incomplete (pagination stopped early) — ${Array.isArray(list) ? list.length : 0} rows read`);
      return { ok: false, reason: 'incomplete', list: Array.isArray(list) ? list : [] };
    }
    return { ok: true, list };
  } catch (e) {
    const why = [e && e.response && e.response.status, e && e.code, e && e.message].filter(Boolean).join(' ');
    console.warn(`⚠️  Splose ${name}: read failed — ${why || 'unknown error'}`);
    return { ok: false, reason: 'error', list: [] };
  }
}

/**
 * Everything a run needs from Splose, read once.
 *
 * Only the invoice list is required: it is what says which work Splose has
 * already invoiced (each invoice's own lines) and the highest number Splose
 * has used. Appointments, support activities, contacts, patients and services
 * only add to that, so one of them failing — the appointments list holds every
 * appointment ever made and grows without end — no longer makes the whole of
 * Splose "unreadable" (4 Dec 2026). What could not be read is listed in
 * `partial`; contacts that could not be read leave the payer directory alone.
 * @returns {{status:'OK'|'NOT_CONNECTED'|'UNAVAILABLE', ...}}
 */
async function loadForRun({ from, to }) {
  if (!isConnected()) return { status: 'NOT_CONNECTED' };
  const a = api();
  // The portal is the only invoicer now (Splose issues no new invoices), so a
  // run uses the shared Splose copy (at most 10 minutes old) instead of paging
  // every list again: a warm run makes no Splose calls at all. Anything a stale
  // copy missed is caught the next run (SPLOSE_DOUBLE_BILLED); the invoice
  // number check at finalise still reads Splose fresh.
  const inv = await readList('invoices', () => a.getInvoices({}));
  if (!inv.ok) return { status: 'UNAVAILABLE', reason: inv.reason };
  const act = await readList('support-activities', () => a.getSupportActivities());
  const appt = await readList('appointments', () => a.getAppointments(addDaysIso(from, -1), addDaysIso(to, 1), null));
  const con = await readList('contacts', () => a.getContacts());
  const pat = await readList('patients', () => a.getPatientBillingDetails());
  const svc = await readList('services', () => a.getServices());
  const partial = [['support-activities', act], ['appointments', appt], ['contacts', con], ['patients', pat], ['services', svc]]
    .filter(([, r]) => !r.ok).map(([n]) => n);
  const invoices = inv.list, activities = act.list, appointments = appt.list, contacts = con.list, patients = pat.list, services = svc.list;
  const apptPatients = new Map();
  for (const ap of appointments) {
    for (const pt of ap.patients || []) apptPatients.set(`${ap.id}|${pt.patientId}`, pt);
  }
  return {
    status: 'OK',
    partial,
    contactsComplete: con.ok,
    invoices,
    latestInvoiceByPatient: latestInvoices(invoices),
    contacts: new Map(contacts.map(c => [String(c.id), c])),
    contactList: contacts,
    patients: new Map(patients.map(p => [String(p.id), p])),
    services: svc.ok ? rememberServices(services) : lastServices,
    activities,
    apptPatients,
    serviceByAppointment: serviceMap(appointments),
    appointmentList: appointments,
    invoiceNumbers: new Set(invoices.map(i => i.invoiceNumber).filter(Boolean)),
  };
}

function rememberServices(list) {
  lastServices = new Map((list || []).map(s => [String(s.id), s]));
  return lastServices;
}
function knownServices() { return lastServices; }

/**
 * Which service each appointment is for — nothing about invoices. For a run that
 * did not read Splose (its invoicing check is off, or the invoice list failed)
 * and has a Splose block it cannot tell apart from a session.
 */
async function serviceFacts({ from, to }) {
  if (!isConnected()) return { services: lastServices, serviceByAppointment: new Map() };
  const a = api();
  const appt = await readList('appointments', () => a.getAppointments(addDaysIso(from, -1), addDaysIso(to, 1), null));
  const svc = await readList('services', () => a.getServices());
  return { services: svc.ok ? rememberServices(svc.list) : lastServices, serviceByAppointment: serviceMap(appt.list) };
}
function serviceMap(appointments) {
  return new Map(appointments.filter(a => a && a.serviceId != null).map(a => [String(a.id), a.serviceId]));
}

/** Just what filling one client's profile needs (the client's own invoices, contacts, patient). */
async function loadForClient(clientId) {
  if (!isConnected()) return { status: 'NOT_CONNECTED' };
  const a = api();
  try {
    const invoices = await a.getInvoices({ patientId: clientId }, { fresh: true });
    const contacts = await a.getContacts();
    const patients = await a.getPatientBillingDetails();
    if (![invoices, contacts, patients].every(complete)) return { status: 'UNAVAILABLE', reason: 'incomplete' };
    const own = invoices.filter(i => String(i.patientId) === String(clientId));
    return {
      status: 'OK',
      invoices: own,
      contactList: contacts,
      patients: new Map(patients.map(p => [String(p.id), p])),
    };
  } catch (_) {
    return { status: 'UNAVAILABLE', reason: 'error' };
  }
}

/** Every Splose invoice and contact, for the payer directory import. */
async function loadDirectorySource() {
  if (!isConnected()) return { status: 'NOT_CONNECTED' };
  try {
    const invoices = await api().getInvoices({}, { fresh: true });
    const contacts = await api().getContacts();
    if (![invoices, contacts].every(complete)) return { status: 'UNAVAILABLE', reason: 'incomplete' };
    return { status: 'OK', invoices, contacts };
  } catch (_) {
    return { status: 'UNAVAILABLE', reason: 'error' };
  }
}

// ── 1. Payer ─────────────────────────────────────────────────────────────────

function managementFromFund(fund) {
  const f = String(fund || '').toLowerCase();
  if (!f) return null;
  if (f.includes('plan')) return 'PLAN_MANAGED';
  if (f.includes('self')) return 'SELF_MANAGED';
  if (f.includes('ndia') || f.includes('agency')) return 'NDIA_MANAGED';
  return null;
}

/** The blank client fields Splose's patient record can fill. Owner-entered values are never replaced. */
function sploseProfileFill(data, profile) {
  const patient = data && data.patients ? data.patients.get(String(profile.client_id)) : null;
  if (!patient) return {};
  const values = BP.fieldsFromSplosePatient(patient, profile);
  const management = managementFromFund(patient.fundManagement);
  if (!profile.management_type && management) values.managementType = management;
  return values;
}

/**
 * Fill one profile's blanks. Client details come from Splose's patient record
 * (when Splose was read). The payer comes from the payer directory: the payer
 * of the client's latest invoice, Splose or Opal, if it fits their plan
 * management (billing/payer-directory.js). That works with Splose switched off.
 * The audit lists which fields were filled, never their values.
 */
async function fillProfile(q, orgId, profile, data, userId) {
  const values = sploseProfileFill(data, profile);
  const management = profile.management_type || values.managementType || null;
  let payer = null;
  if (!profile.payer_type && !profile.payer_name && management) {
    payer = await PD.latestPayerForClient(q, orgId, profile.client_id, management);
    if (payer) {
      values.payerType = payer.payer_type;
      values.payerName = payer.name;
      if (payer.email && !profile.payer_email) values.payerEmail = payer.email;
      if (payer.address && !profile.payer_address) values.payerAddress = payer.address;
      if (payer.reference && !profile.payer_reference) values.payerReference = payer.reference;
    }
  }
  if (!Object.keys(values).length) return { profile, fields: [] };
  const r = await BP.upsertProfile(q, orgId, profile.client_id, userId || null, values);
  let after = r.after;
  const detail = payer ? `${payer.source === 'OPAL' ? 'Opal' : 'Splose'} invoice ${payer.invoice_number || ''}`.trim() : null;
  if (payer) {
    const { rows: [p] } = await q.query(
      `UPDATE billing_profiles SET payer_id = $3, payer_source = $4, payer_source_detail = $5
        WHERE organisation_id = $1 AND client_id = $2 RETURNING *`,
      [orgId, profile.client_id, payer.id, payer.source === 'OPAL' ? 'OPAL_INVOICE' : 'SPLOSE_INVOICE', detail.slice(0, 255)]);
    after = p;
  }
  // A date of birth filled here came from Splose's patient record (an owner's entry is never replaced).
  if (values.dateOfBirth) {
    const { rows: [p] } = await q.query(
      `UPDATE billing_profiles SET date_of_birth_source = 'SPLOSE' WHERE organisation_id = $1 AND client_id = $2 RETURNING *`,
      [orgId, profile.client_id]);
    if (p) after = p;
  }
  after = BP.normaliseProfile(after);
  await recordAudit(q, { orgId, actorUserId: userId || null, action: 'billing_profile.imported_from_splose',
    entityType: 'billing_profile', entityId: profile.client_id,
    after: { fields: Object.keys(values), payerSource: detail } });
  return { profile: after, fields: Object.keys(values) };
}

/** Profiles that still lack a payer, an NDIS number, a management type, an address or a date of birth. */
function needsFill(p) {
  return !!p && (!BP.resolvePayer(p) || !p.ndis_number || !p.management_type || !BP.serviceAddressOf(p) || !p.date_of_birth);
}

// ── 2. Support activities ───────────────────────────────────────────────────

function localDate(iso, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(iso));
  const get = t => parts.find(p => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** "15_617_0128_1_3_RR" → "15_617_0128_1_3" (Splose appends a two-letter claim type). */
function baseItemCode(code) {
  return String(code || '').trim().replace(/_[A-Z]{2}$/, '');
}

/** Splose's own line wording: "FCA (Report Writing)", "Case Management (Occupational Therapy)". */
function serviceLabel(service) {
  if (!service) return null;
  const title = String(service.title || service.name || '').trim();
  const type = String(service.type || '').trim();
  if (!title) return null;
  return type ? `${title} (${type})` : title;
}

/**
 * Splose support activities in [from, to] (local dates) that are candidates
 * for billing, with why each is or is not billable.
 */
function activitiesInRange(data, { from, to, tz }) {
  const out = [];
  for (const a of data.activities) {
    if (!a || a.archived || a.deletedAt || !a.start || !a.end || a.patientId == null) continue;
    const date = localDate(a.start, tz);
    if (date < from || date > to) continue;
    const minutes = Math.round((Date.parse(a.end) - Date.parse(a.start)) / 60000);
    const service = data.services.get(String(a.serviceId)) || null;
    let skip = null;
    if (a.doNotInvoice) skip = 'splose_do_not_invoice';
    else if (a.invoiceId) skip = 'invoiced_in_splose';
    else if (!(minutes > 0 && minutes <= 24 * 60)) skip = 'invalid_duration';
    out.push({ activity: a, id: String(a.id), clientId: String(a.patientId), date, minutes,
      practitionerSploseId: a.practitionerId != null ? String(a.practitionerId) : null,
      serviceTitle: serviceLabel(service), skip });
  }
  return out;
}

/* ── Interim: work Splose has already invoiced (owner, 4 Dec 2026) ──────────
   While both systems invoice (until the owner switches the check off in
   Billing settings), a run never drafts work Splose has issued an invoice
   for. An invoice counts once it is issued: not a draft, void, cancelled or
   archived one. */
const NOT_ISSUED = /draft|void|cancel|delet/i;
function issued(inv) { return !!inv && !inv.isArchived && !NOT_ISSUED.test(String(inv.status || '')); }

/**
 * PURE — what an item or service code claims. Splose ends the code with its
 * claim type: …_RR is a report, …_NF non-face-to-face, anything else a session.
 */
function workKind(code) {
  const c = String(code || '').trim();
  return /_RR$/.test(c) ? 'report' : /_NF$/.test(c) ? 'nf2f' : 'direct';
}

/**
 * PURE — what Splose has invoiced, keyed for the portal's work:
 *   byAppointment  `${apptId}|${patientId}` → Splose invoice number
 *   byClientDay    `${patientId}|${YYYY-MM-DD}|direct|report|nf2f` → number
 * From the invoices' own lines (invoiceItems: appointment / supportActivity),
 * and from the appointment and activity records' invoiceId. Reports and
 * non-face-to-face work are appointments in Splose since 23 Dec 2026, so an
 * appointment's kind comes from its code: an invoiced report must never read
 * as that day's session. Support activities are read only for what Splose
 * invoiced from them before then.
 */
function invoicedWork(data, { tz } = {}) {
  const invoices = Array.isArray(data && data.invoices) ? data.invoices : [];
  const byId = new Map(invoices.map(i => [String(i.id), i]));
  const numberOf = inv => inv.invoiceNumber || `Splose invoice ${inv.id}`;
  const apptItems = new Map(), actItems = new Map();
  for (const inv of invoices) {
    if (!issued(inv)) continue;
    for (const it of Array.isArray(inv.invoiceItems) ? inv.invoiceItems : []) {
      if (!it || it.typeId == null) continue;
      const t = String(it.type || '').toLowerCase().replace(/[^a-z]/g, '');
      if (t === 'appointment') apptItems.set(`${it.typeId}|${inv.patientId}`, { number: numberOf(inv), code: it.code || null });
      else if (t === 'supportactivity') actItems.set(String(it.typeId), { number: numberOf(inv), code: it.code || null });
    }
  }
  // An invoiceId on a record counts when that invoice is issued (or is not in the list: Splose says it is invoiced).
  const viaId = id => { if (id == null) return null; const inv = byId.get(String(id)); return inv ? (issued(inv) ? numberOf(inv) : null) : `Splose invoice ${id}`; };
  const byAppointment = new Map(), byClientDay = new Map();
  const serviceCode = id => { const s = data && data.services && id != null ? data.services.get(String(id)) : null; return s ? s.code : null; };
  for (const ap of Array.isArray(data && data.appointmentList) ? data.appointmentList : []) {
    if (!ap) continue;
    const date = ap.start ? localDate(ap.start, tz) : null;
    for (const pt of ap.patients || []) {
      if (!pt || pt.patientId == null) continue;
      const item = apptItems.get(`${ap.id}|${pt.patientId}`);
      const number = item ? item.number : viaId(pt.invoiceId);
      if (!number) continue;
      byAppointment.set(`${ap.id}|${pt.patientId}`, number);
      if (date) byClientDay.set(`${pt.patientId}|${date}|${workKind((item && item.code) || serviceCode(ap.serviceId))}`, number);
    }
  }
  // An invoiced appointment outside the appointments read (wider than the run) still counts by id.
  for (const [k, item] of apptItems) if (!byAppointment.has(k)) byAppointment.set(k, item.number);
  for (const a of Array.isArray(data && data.activities) ? data.activities : []) {
    if (!a || a.patientId == null || !a.start || a.archived || a.deletedAt) continue;
    const item = actItems.get(String(a.id));
    const number = item ? item.number : viaId(a.invoiceId);
    if (!number) continue;
    const kind = /_RR$/.test(String((item && item.code) || a.itemCode || '').trim()) ? 'report' : 'nf2f';
    byClientDay.set(`${a.patientId}|${localDate(a.start, tz)}|${kind}`, number);
  }
  return { byAppointment, byClientDay };
}

/** Splose practitioner id → portal user, from Users & Roles (therapist_profiles.splose_practitioner_id). */
async function practitionerMap(q, orgId) {
  const { rows } = await q.query(
    `SELECT tp.splose_practitioner_id::text AS splose_id, u.id AS user_id, COALESCE(tp.display_name, u.name) AS name
       FROM therapist_profiles tp JOIN users u ON u.id = tp.user_id
      WHERE u.organisation_id = $1 AND tp.splose_practitioner_id IS NOT NULL`, [orgId]);
  return new Map(rows.map(r => [String(r.splose_id), { userId: r.user_id, name: r.name }]));
}

// ── 3. Numbering ────────────────────────────────────────────────────────────

/** Remember Splose's highest number for this prefix (never lowered). */
async function recordSploseHigh(q, orgId, high) {
  if (!(high > 0)) return;
  await q.query(
    `UPDATE billing_settings SET splose_invoice_number_high = GREATEST(COALESCE(splose_invoice_number_high, 0), $2),
            splose_numbers_checked_at = NOW() WHERE organisation_id = $1`, [orgId, high]);
}

/**
 * The invoice numbers Splose has used, kept per organisation so the number
 * check at Finalise does not page Splose's whole invoice list every time
 * (9 Dec 2026: ~2,000 invoices took 30 s per Finalise, rate-limited).
 *
 * The base is one complete list (the shared Splose copy, at most 10 minutes
 * old, or one full read); every check then reads FRESH only the invoices
 * Splose created after the newest one in the base (`id_gt`, Splose's own
 * cursor — usually one short page). So a number Splose has just issued is
 * still seen, as before. What a tail read cannot see — a number edited on an
 * older Splose invoice — is bounded by rebuilding the base from a full read
 * every NUMBER_BASE_MAX_AGE_MS; Splose issues no new invoices now (the
 * portal is the only invoicer). A deleted Splose invoice stays "taken" until
 * then: at worst an extra, audited renumber, never a duplicate number.
 * Any read that fails or is incomplete → UNAVAILABLE, exactly as before.
 */
const NUMBER_BASE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const numberBases = new Map();   // orgId → { numbers:Set, maxId, at }
const baseLoads = new Map();     // orgId → in-flight base read
function resetNumberCheck() { numberBases.clear(); baseLoads.clear(); }

function absorbInvoices(base, list) {
  for (const i of list) {
    if (i && i.invoiceNumber) base.numbers.add(i.invoiceNumber);
    const id = Number(i && i.id);
    if (Number.isFinite(id) && id > base.maxId) base.maxId = id;
  }
}

/** A complete base for this organisation (fresh enough), or null when Splose cannot be read completely. */
async function numberBase(orgId, { forceFresh = false } = {}) {
  const have = numberBases.get(orgId);
  if (!forceFresh && have && Date.now() - have.at < NUMBER_BASE_MAX_AGE_MS) return have;
  if (baseLoads.has(orgId)) return baseLoads.get(orgId);
  const load = (async () => {
    // An expired base is rebuilt from a full fresh read; a first base may use the shared copy (the tail read covers anything newer).
    const list = await api().getInvoices({}, have || forceFresh ? { fresh: true } : {});
    if (!complete(list)) return null;
    const base = { numbers: new Set(), maxId: 0, at: Date.now() };
    absorbInvoices(base, list);
    numberBases.set(orgId, base);
    return base;
  })();
  baseLoads.set(orgId, load);
  try { return await load; } finally { if (baseLoads.get(orgId) === load) baseLoads.delete(orgId); }
}

/**
 * Is this invoice number free in Splose? The base list plus a fresh read of
 * every invoice Splose made since it (see above).
 * @returns {Promise<{status:'NOT_CONNECTED'|'UNAVAILABLE'|'FREE'|'TAKEN', high?:number}>}
 */
async function checkNumber(q, orgId, number, prefix) {
  if (!isConnected()) return { status: 'NOT_CONNECTED' };
  let base;
  try {
    base = await numberBase(orgId);
    if (!base) return { status: 'UNAVAILABLE' };
    const tail = await api().getInvoices({ id_gt: base.maxId }, { fresh: true });
    if (!complete(tail)) return { status: 'UNAVAILABLE' };
    absorbInvoices(base, tail);
  } catch (_) { return { status: 'UNAVAILABLE' }; }
  const high = highestNumber([...base.numbers], prefix);
  await recordSploseHigh(q, orgId, high);
  return { status: base.numbers.has(number) ? 'TAKEN' : 'FREE', high };
}

/**
 * Read the base ahead of a Finalise (an open draft), so the first Finalise
 * does not wait for it. Never throws; does nothing when a base is fresh.
 */
function warmNumberCheck(orgId) {
  if (!isConnected()) return;
  const have = numberBases.get(orgId);
  if (have && Date.now() - have.at < NUMBER_BASE_MAX_AGE_MS) return;
  numberBase(orgId).catch(() => {});
}

/** Splose's invoice list alone (the shared 10-minute copy unless fresh): { ok, list }. */
async function readInvoices({ fresh = false } = {}) {
  if (!isConnected()) return { ok: false, reason: 'not_connected', list: [] };
  return readList('invoices', () => api().getInvoices({}, fresh ? { fresh: true } : {}));
}

module.exports = {
  invoicedWork, workKind, issued, readInvoices,
  setSploseSource, isConnected, loadForRun, loadForClient, loadDirectorySource, managementFromFund, sploseProfileFill,
  fillProfile, needsFill, activitiesInRange, serviceLabel, baseItemCode, practitionerMap, highestNumber, recordSploseHigh,
  checkNumber, warmNumberCheck, resetNumberCheck, localDate, latestInvoices, knownServices, serviceFacts,
};
