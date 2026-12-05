'use strict';

/**
 * SPLOSE CASELOAD SCOPING — the one answer to "may this user see this client?"
 *
 * Mirrors GET /api/splose/my-patients (routes.js) so a second reader of the
 * client directory cannot drift from the first:
 *   - read_only accounts are refused outright (practice-management PII);
 *   - owner/admin see the practice directory;
 *   - a therapist sees ONLY clients whose OPEN Splose case is assigned to
 *     their linked practitioner, and an unmapped therapist fails closed.
 *
 * Splose is the source of truth for clients — there is no local client table
 * — so every check here is a live read through splose-api (never a direct
 * HTTP call). Callers get a small, PII-minimal client shape: id, name,
 * suburb, and the formatted address for the case-note header.
 */

const sploseApi = require('./splose-api');

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Shape check only — authorisation is loadOwnClient's job. */
function isSploseClientId(s) {
  return CLIENT_ID_RE.test(String(s || ''));
}

class CaseloadError extends Error {
  constructor(code, status, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

/**
 * The patient ids the caller may see: a Set for a therapist, or null meaning
 * "practice-wide" (owner/admin). Throws CaseloadError for read_only and for
 * a therapist with no practitioner mapping — both are policy refusals, not
 * lookups that happened to miss.
 */
async function allowedPatientIds(req) {
  const role = req.user?.role;
  if (role === 'read_only') {
    throw new CaseloadError('splose_read_only_denied', 403,
      'Read-only accounts cannot access practice-management data');
  }
  if (role === 'owner' || role === 'admin') return null;
  const own = req.user?.tp_splose_practitioner_id || null;
  if (!own) {
    throw new CaseloadError('practitioner_mapping_required', 403,
      'Your account is not linked to a Splose practitioner yet. Ask the practice owner to complete your therapist profile.');
  }
  const cases = (await sploseApi.fetchAllCases())
    .filter((c) => !c.archived && !c.deletedAt && c.isOpen !== false);
  return new Set(cases
    .filter((c) => String(c.practitionerId) === String(own))
    .map((c) => String(c.patientId)));
}

function toClient(p) {
  const fullName = (p.fullName || `${p.firstname || ''} ${p.lastname || ''}`).trim();
  return {
    id: String(p.id),
    fullName: fullName || null,
    suburb: p.suburb || null,
    formattedAddress: p.formattedAddress || null,
  };
}

/** The caller's clients, sorted by name. */
async function listOwnClients(req) {
  const allowed = await allowedPatientIds(req);
  const patients = await require('./client-addresses').overlayAddresses(await sploseApi.getPatients(), req.user && req.user.organisation_id);
  const mine = allowed ? patients.filter((p) => allowed.has(String(p.id))) : patients;
  const clients = mine.map(toClient)
    .sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || ''), 'en-AU'));
  return { clients, scope: allowed ? 'caseload' : 'practice' };
}

/**
 * One client the caller may link to, or null. "Not yours" and "does not
 * exist" are deliberately indistinguishable (same rule as loadOwnEvent in
 * case-note-routes). Policy refusals still throw CaseloadError; a Splose
 * transport failure propagates so the route can answer 502, never 400.
 */
async function loadOwnClient(req, clientId) {
  if (!isSploseClientId(clientId)) return null;
  const allowed = await allowedPatientIds(req);
  if (allowed && !allowed.has(String(clientId))) return null;
  // The client list the picker just loaded is usually cached: answer from it
  // and spare Splose a call. Not cached, or a client added since → ask Splose.
  let p = sploseApi.peekPatient ? sploseApi.peekPatient(String(clientId)) : null;
  if (!p) {
    try {
      p = await sploseApi.getPatient(String(clientId));
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  }
  if (!p || p._raw?.archived || p._raw?.deletedAt) return null;
  [p] = await require('./client-addresses').overlayAddresses([p], req.user && req.user.organisation_id);
  return toClient(p);
}

/**
 * Who these two guards leave alone: owner/admin (practice-wide) and read_only.
 * read_only keeps exactly the access each route already gave it — the
 * 3 Dec 2026 contractor work narrows treating clinicians only; every other
 * role (therapist, and anything unknown) is held to its caseload.
 */
function exempt(req) {
  const role = req.user?.role;
  return role === 'owner' || role === 'admin' || role === 'read_only';
}

/**
 * Refuse a request naming any client outside the caller's caseload
 * (spec 3 Dec 2026, C2/B2). Owner/admin/read_only: always null (see exempt).
 * Returns null when every id is allowed, else { status, code, error } —
 * "not yours" and "does not exist" read the same. Fail-closed: a policy
 * refusal or a Splose failure is a refusal, never a pass.
 */
async function refuseOutsideCaseload(req, ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).filter((v) => v != null && v !== '').map(String);
  if (exempt(req)) return null;
  if (!list.length) return null;
  let allowed;
  try {
    allowed = await allowedPatientIds(req);
  } catch (err) {
    if (err instanceof CaseloadError) return { status: err.status, code: err.code, error: err.message };
    return { status: 503, code: 'caseload_unavailable', error: 'Your client list could not be checked right now. Try again shortly.' };
  }
  if (allowed === null) return null;
  for (const id of list) {
    if (!isSploseClientId(id) || !allowed.has(id)) {
      return { status: 403, code: 'client_not_in_caseload', error: 'That client is not on your caseload' };
    }
  }
  return null;
}

/**
 * Narrow a client list to the caller's caseload (exempt roles: unchanged).
 * A policy refusal or Splose failure for a therapist yields an empty list —
 * never the practice directory.
 */
async function filterToCaseload(req, rows, idOf = (r) => r.id) {
  if (exempt(req)) return rows;
  let allowed;
  try { allowed = await allowedPatientIds(req); } catch { return []; }
  if (allowed === null) return rows;
  return (rows || []).filter((r) => allowed.has(String(idOf(r))));
}

/**
 * Express guards for a router whose routes name a Splose client:
 *   router.param('clientId', caseloadParam)   — /…/:clientId/…
 *   router.use(caseloadBody)                  — { clientId } in a write body
 * Owner/admin pass; a therapist outside her caseload gets 403 and no data.
 */
async function caseloadParam(req, res, next, clientId) {
  try {
    const refused = await refuseOutsideCaseload(req, [clientId]);
    if (refused) return res.status(refused.status).json({ error: refused.error, code: refused.code });
    return next();
  } catch (err) { return next(err); }
}
async function caseloadBody(req, res, next) {
  if (!req.body || typeof req.body !== 'object' || req.body.clientId == null || req.body.clientId === '') return next();
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  try {
    const refused = await refuseOutsideCaseload(req, [req.body.clientId]);
    if (refused) return res.status(refused.status).json({ error: refused.error, code: refused.code });
    return next();
  } catch (err) { return next(err); }
}

module.exports = {
  isSploseClientId, CaseloadError, allowedPatientIds, listOwnClients, loadOwnClient,
  refuseOutsideCaseload, filterToCaseload, caseloadParam, caseloadBody,
};
