/**
 * SPLOSE API CLIENT
 *
 * Built against the confirmed live Splose v1 API (validated April 2026).
 *
 * Key conventions:
 *  - Base URL:  https://api.splose.com/v1
 *  - Auth:      Authorization: Bearer <token>
 *  - Pagination: id_gt / id_lt query params — NO "limit" param (server rejects it)
 *  - Date range: startDate / endDate (YYYY-MM-DD) — NOT start_date / end_date
 *  - Envelope:  { data: [...], links: { previousPage?, nextPage? } }
 *  - Write:     POST /appointments, PUT /appointments/{id}, POST /patients,
 *               POST /appointments/{id}/cancellation (reasonId required —
 *               documented Sept 2026; proven live by scripts/splose-cancel-probe.js)
 */

const axios = require('axios');

// ─── Client setup ─────────────────────────────────────────────────────────────

const BASE_URL = (process.env.SPLOSE_BASE_URL || 'https://api.splose.com') + '/v1';

// The practice API key. Seeded from the environment; splose-credentials.js
// replaces it at boot and whenever the Owner connects or disconnects Splose
// in Settings (migration 069). Every caller goes through client(), so one
// setter is the whole surface. A key change empties the response cache —
// that cache is keyed by path only and must never serve one tenant's data
// under another key.
let _apiKey = process.env.SPLOSE_API_KEY || null;

function setApiKey(key) {
  const next = key ? String(key) : null;
  if (next !== _apiKey) { _cache.clear(); _inflight.clear(); }
  _apiKey = next;
}
function getApiKey() { return _apiKey; }
function isConfigured() { return !!_apiKey; }

function client(keyOverride) {
  const key = keyOverride || _apiKey;
  if (!key) {
    const err = new Error('Splose is not connected');
    err.code = 'splose_not_connected';
    throw err;
  }
  return axios.create({
    baseURL: BASE_URL,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    timeout: 15000,
  });
}

/**
 * Prove a CANDIDATE key against Splose before it is stored — a direct call
 * outside the throttle queue and cache. Returns what the practice looks like
 * so the Owner can confirm they pasted the right key.
 */
async function testKey(candidateKey) {
  const c = client(candidateKey);
  const r = await c.get('/practitioners', { params: { limit: 50 } });
  const list = r.data?.data || [];
  return { ok: true, practitioners: list.length, names: list.slice(0, 5).map((p) => `${p.firstname || ''} ${p.lastname || ''}`.trim()) };
}

// ─── Rate-limit queue ─────────────────────────────────────────────────────────
// Splose enforces ~2 req/s. We serialize all outbound calls through a queue
// with a minimum gap of 600 ms between requests. On a 429 we back off 5 s
// and retry up to 3 times. A transient transport failure (connection reset,
// timeout, a 502/503/504 from Splose's edge) is retried once after 1 s — a
// GET is safe to repeat, and one blip should not reach the user as an error.

const RATE_LIMIT_MS  = 600;
const RETRY_AFTER_MS = 5000;
const MAX_RETRIES    = 3;
const TRANSIENT_RETRY_MS = 1000;
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'ECONNREFUSED']);
const isTransient = (err) => [502, 503, 504].includes(err?.response?.status) || (!err?.response && TRANSIENT_CODES.has(err?.code));
let   _lastRequestAt = 0;
let   _queue         = Promise.resolve();

function _throttledGet(axiosInstance, path, config = {}) {
  // The queue is a promise chain. It must be chained on a SETTLED promise:
  // chaining on the previous call's own promise meant one rejection (a 400,
  // a network blip, the 15 s timeout) left `_queue` rejected for ever, so
  // every later Splose read in the process failed with that stale error
  // until a restart (7 Sep 2026 — the caseload picker's persistent 500).
  const run = _queue.then(async () => {
    const now = Date.now();
    const wait = Math.max(0, _lastRequestAt + RATE_LIMIT_MS - now);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    _lastRequestAt = Date.now();

    let lastErr;
    let transientRetried = false;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await axiosInstance.get(path, config);
      } catch (err) {
        lastErr = err;
        if (!transientRetried && isTransient(err)) {
          transientRetried = true;
          console.warn(`⏳ Splose ${err.response?.status || err.code} — retrying once in ${TRANSIENT_RETRY_MS}ms for ${path}`);
          await new Promise(r => setTimeout(r, TRANSIENT_RETRY_MS));
          _lastRequestAt = Date.now();
          attempt--; // a transport blip does not use up a 429 attempt
          continue;
        }
        if (err.response?.status === 429) {
          const backoff = RETRY_AFTER_MS * (attempt + 1);
          console.warn(`⏳ Splose 429 (attempt ${attempt + 1}/${MAX_RETRIES}) — backing off ${backoff}ms for ${path}`);
          await new Promise(r => setTimeout(r, backoff));
          _lastRequestAt = Date.now();
          continue;
        }
        if (err.response?.status === 400) {
          console.error(`❌ Splose 400 on ${path} — params: ${JSON.stringify(config.params)} — body: ${JSON.stringify(err.response?.data)}`);
        }
        throw err;
      }
    }
    throw lastErr;
  });
  _queue = run.catch(() => {});
  return run;
}

// ─── In-memory cache ──────────────────────────────────────────────────────────
// Fetching all appointments/cases is expensive. Cache full-list responses for
// 3 minutes so concurrent page loads share one fetch rather than hammering Splose.

const _cache = new Map(); // key → { data, expiresAt }
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

function _cacheGet(key) {
  const entry = _cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { _cache.delete(key); return null; }
  return entry.data;
}
function _cacheSet(key, data) {
  _cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}
function invalidateCache(key) {
  if (key) _cache.delete(key); else _cache.clear();
}

// ─── Pagination helper ────────────────────────────────────────────────────────
// Follows Splose's nextPage links until exhausted.

// _inflight tracks in-progress full-list fetches so concurrent callers
// wait for the same promise rather than firing duplicate requests.
const _inflight = new Map();

async function fetchAllPages(path, params = {}, opts = {}) {
  // Only cache parameterless full-list fetches (appointments, cases, patients…)
  const hasParams = Object.keys(params).length > 0;
  const cacheKey = hasParams ? null : path;

  if (cacheKey) {
    // opts.fresh: skip the cached copy (the result still refreshes the cache)
    // — for reads that must reflect something the user just did in Splose.
    const cached = opts.fresh ? null : _cacheGet(cacheKey);
    if (cached) return cached;
    // If an identical fetch is already running, wait for it
    if (_inflight.has(cacheKey)) return _inflight.get(cacheKey);
  }

  const fetchPromise = (async () => {
    const c = client();
    let url = path;
    const allItems = [];
    let pageCount = 0;
    const MAX_PAGES = 50;
    let firstRequest = true;

    while (url && pageCount < MAX_PAGES) {
      pageCount++;
      const relativePath = url.startsWith('/v1') ? url.slice(3) : url;
      const response = await _throttledGet(c, relativePath, { params: firstRequest ? params : undefined });
      const { data, links } = response.data;
      if (Array.isArray(data)) allItems.push(...data);
      url = links?.nextPage || null;
      firstRequest = false;
    }

    // Completeness metadata: url still set = stopped at MAX_PAGES with pages
    // remaining, i.e. the list is TRUNCATED. Deletion-safety logic must treat
    // a truncated fetch as unusable evidence of absence. A truncated list is
    // never cached (it would poison every consumer for the TTL window).
    const complete = url === null;
    Object.defineProperty(allItems, '_fetchComplete', { value: complete, enumerable: false });
    if (!complete) {
      console.warn(`⚠️  Splose ${path}: pagination truncated at ${pageCount} pages — result marked incomplete`);
    }

    if (cacheKey) {
      if (complete) _cacheSet(cacheKey, allItems);
      _inflight.delete(cacheKey);
    }
    return allItems;
  })();

  if (cacheKey) {
    _inflight.set(cacheKey, fetchPromise);
    // Clean up inflight entry on error so subsequent callers can retry
    fetchPromise.catch(() => {
      if (_inflight.get(cacheKey) === fetchPromise) _inflight.delete(cacheKey);
    });
  }
  return fetchPromise;
}

// ─── Connection test ──────────────────────────────────────────────────────────

async function testConnection() {
  try {
    const c = client();
    const response = await c.get('/services');
    const count = response.data?.data?.length ?? 0;
    return { ok: true, message: `Connected — ${count} services found` };
  } catch (err) {
    return {
      ok: false,
      message: err.response?.data?.message || err.message,
      status: err.response?.status,
    };
  }
}

// ─── Services ─────────────────────────────────────────────────────────────────

async function getServices() {
  const items = await fetchAllPages('/services');
  return items.map(s => ({
    id: s.id,
    title: s.name,        // Splose uses "name" not "title"
    for: s.for,           // "appointment" | "support activity"
    duration: s.duration,
    price: s.pricing,     // Splose uses "pricing" not "price"
    code: s.code,         // NDIS support item code e.g. 15_617_0128_1_3
    type: s.type,
    taxType: s.taxType,
    archived: !!s.archived,
  }));
}

// ─── Practitioners ────────────────────────────────────────────────────────────

async function getPractitioners() {
  const items = await fetchAllPages('/practitioners');
  return items
    .filter(p => !p.archived && !p.deletedAt && p.isActive !== false)
    .map(p => ({
      id: p.id,
      firstname: p.firstname,
      lastname: p.lastname,
      fullName: `${p.firstname} ${p.lastname}`.trim(),
      email: p.email,
      title: p.title,
      profession: p.profession,
      roleName: p.roleName,
      timezone: p.timezone,
    }));
}

// ─── Locations ────────────────────────────────────────────────────────────────

async function getLocations() {
  const items = await fetchAllPages('/locations');
  return items
    .filter(l => !l.archived && !l.deletedAt)
    .map(l => ({
      id: l.id,
      title: l.title,
      address: l.address,
      suburb: l.suburb,
      state: l.state,
      postalCode: l.postalCode,
      timezone: l.timezone,
    }));
}

// ─── Appointments ─────────────────────────────────────────────────────────────

async function getAppointments(startDate, endDate, practitionerId = null, opts = {}) {
  // Splose /appointments accepts NO date filter params — cursor-only pagination.
  // We fetch all appointments and filter by date client-side. opts.fresh skips
  // the 10-minute list cache (the change watcher must never judge Splose from
  // a copy taken before the portal's own write).
  const allItems = await fetchAllPages('/appointments', {}, opts);
  const start = startDate ? new Date(startDate) : null;
  const end   = endDate   ? new Date(endDate + 'T23:59:59') : null;

  const results = allItems
    .filter(a => !a.archived && !a.deletedAt && !a.isUnavailableBlock)
    .filter(a => !practitionerId || a.practitionerId === practitionerId)
    .filter(a => {
      if (!start && !end) return true;
      const d = a.start ? new Date(a.start) : null;
      if (!d) return false;
      if (start && d < start) return false;
      if (end   && d > end)   return false;
      return true;
    })
    .map(normaliseAppointment);

  // Carry pagination-completeness through the filter/map (new array) so the
  // deletion-safety layer can tell a truncated fetch from a complete one.
  Object.defineProperty(results, '_fetchComplete', {
    value: allItems._fetchComplete !== false, enumerable: false,
  });
  return results;
}

async function getAppointment(id) {
  const c = client();
  const response = await c.get(`/appointments/${id}`);
  return normaliseAppointment(response.data);
}

function normaliseAppointment(a) {
  return {
    id: a.id,
    start: a.start,
    end: a.end,
    serviceId: a.serviceId,
    locationId: a.locationId,
    practitionerId: a.practitionerId,
    maxPatients: a.maxPatients,
    repeatId: a.repeatId || null,
    recurringRule: a.recurringRule || null,
    note: a.note || '',
    patients: (a.appointmentPatients || []).map(ap => ({
      patientId: ap.patientId,
      caseId: ap.caseId,
      status: ap.status,
      cancellationReason: ap.cancellationReason || null,
      cancellationRate: ap.cancellationRate || null,
      cancellationNote: ap.cancellationNote || null,
      invoiceId: ap.invoiceId || null,
      doNotInvoice: ap.doNotInvoice || false,
    })),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** `beforeSend` (all three writes): runs at the last moment before the request leaves; throwing stops it. */
async function createAppointment(data, { beforeSend } = {}) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose write-back');
  }
  const c = client();
  const payload = {
    start: data.start,
    end: data.end,
    serviceId: Number(data.serviceId),
    locationId: Number(data.locationId),
    practitionerId: Number(data.practitionerId),
    patientId: Number(data.patientId),
    caseId: Number(data.caseId),
    note: data.note || '',
  };
  try {
    if (beforeSend) beforeSend();
    const response = await c.post('/appointments', payload);
    invalidateCache('/appointments'); // force fresh fetch after write
    return normaliseAppointment(response.data);
  } catch (err) {
    console.error('❌ createAppointment failed:', err.response?.status, JSON.stringify(err.response?.data));
    throw err;
  }
}

async function updateAppointment(id, data, { beforeSend } = {}) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose write-back');
  }
  const c = client();
  const payload = {};
  if (data.start)             payload.start     = data.start;
  if (data.end)               payload.end       = data.end;
  if (data.note !== undefined) payload.note     = data.note;
  if (data.serviceId)         payload.serviceId = data.serviceId;
  if (beforeSend) beforeSend();
  const response = await c.put(`/appointments/${id}`, payload);
  invalidateCache('/appointments'); // the cached list now describes the past
  return normaliseAppointment(response.data);
}

/**
 * Cancel an appointment. WRITE — behind ENABLE_SPLOSE_WRITE like every other
 * mutation. Splose requires a cancellation reason id (see
 * getCancellationReasons); the reason drives short-notice charging on the
 * Splose side, so callers must not invent one.
 */
async function cancelAppointment(id, reasonId, note, { beforeSend } = {}) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose appointment cancellation');
  }
  if (!reasonId) {
    const err = new Error('A Splose cancellation reason is required');
    err.code = 'CANCELLATION_REASON_REQUIRED';
    throw err;
  }
  const c = client();
  if (beforeSend) beforeSend();
  const response = await c.post(`/appointments/${id}/cancellation`, {
    reasonId: Number(reasonId),
    note: note || '',
  });
  invalidateCache('/appointments');
  return response.data;
}

/** Cancellation reasons (read, cached) — [{ id, reason, code, archived }]. */
async function getCancellationReasons() {
  const items = await fetchAllPages('/cancellation-reasons');
  return items.filter(r => !r.archived && !r.deletedAt);
}

// ─── Busy times ───────────────────────────────────────────────────────────────

async function getBusyTimes(startDate, endDate, practitionerId = null) {
  // Splose /busy-times likely also uses cursor-only pagination — fetch all, filter client-side.
  const allItems = await fetchAllPages('/busy-times');
  const start = startDate ? new Date(startDate) : null;
  const end   = endDate   ? new Date(endDate + 'T23:59:59') : null;
  const items = allItems.filter(b => {
    if (!start && !end) return true;
    const d = b.start ? new Date(b.start) : null;
    if (!d) return false;
    if (start && d < start) return false;
    if (end   && d > end)   return false;
    return true;
  });
  return items
    .filter(b => !practitionerId || (b.busyTimePractitionerIds || []).includes(practitionerId))
    .map(b => ({
      id: b.id,
      start: b.start,
      end: b.end,
      busyTimeTypeId: b.busyTimeTypeId,
      practitionerIds: b.busyTimePractitionerIds || [],
      note: b.note || '',
    }));
}

async function getBusyTimeTypes() {
  const items = await fetchAllPages('/busy-time-types');
  return items.map(t => ({
    id: t.id,
    title: t.title,
    colour: t.colour,
    isUtilisationIncluded: t.isUtilisationIncluded,
  }));
}

async function createBusyTime(data) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose busy-time creation');
  }
  const c = client();
  const response = await c.post('/busy-times', {
    start: data.start,
    end: data.end,
    busyTimeTypeId: data.busyTimeTypeId,
    busyTimePractitionerIds: data.practitionerIds || [],
    note: data.note || '',
  });
  return response.data;
}

/**
 * Create a patient record in Splose. WRITE — fail-closed behind
 * ENABLE_SPLOSE_WRITE like every other Splose mutation. Added so no route
 * ever needs to reach Splose with a raw axios call around this gate.
 */
async function createPatient(data) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose patient creation');
  }
  const c = client();
  const response = await c.post('/patients', data);
  return response.data;
}

// ─── Availabilities ───────────────────────────────────────────────────────────
// Max 100-day range per call.

async function getAvailabilities(practitionerId, startDate, endDate) {
  const c = client();
  const response = await c.get(`/availabilities/${practitionerId}`, {
    params: { startDate, endDate },
  });
  return response.data?.data || [];
}

// ─── Patients ─────────────────────────────────────────────────────────────────

/**
 * Extract every possible address field from a raw Splose patient/contact record.
 * Splose has used several different field names across API versions.
 * We capture all of them so the enrichment layer can try whatever is present.
 */
function extractPatientAddress(p) {
  // Possible street/address field names (Splose has used all of these)
  const addressL1 =
    p.addressL1       ||   // most common in current Splose v1
    p.address         ||   // older / alternate naming
    p.streetAddress   ||
    p.addressLine1    ||
    p.street          ||
    null;

  const suburb     = p.suburb     || p.city        || p.town     || null;
  const state      = p.state      || p.province    || null;
  const postalCode = p.postalCode || p.postcode    || p.zip      || null;
  const country    = p.country    || 'Australia';

  // Build a formatted address from components (best-effort)
  const formattedAddress = [addressL1, suburb, state, postalCode, country !== 'Australia' ? country : null]
    .filter(Boolean).join(', ') || null;

  return { addressL1, suburb, state, postalCode, country, formattedAddress };
}

async function getPatient(id) {
  // Through the throttle queue like every list read: a bare c.get here raced
  // the queue's own traffic (directory rebuilds, the sync) into Splose's
  // ~2 req/s limit, and a 429 had no retry — Opal Assist's "Could not reach
  // Splose to confirm the client" (Nov 2026).
  const response = await _throttledGet(client(), `/patients/${id}`);
  return toPatient(response.data);
}

/**
 * The patient from the cached full list, or null when the list is not
 * cached or does not hold them — no network call either way. A null means
 * "ask Splose", never "does not exist".
 */
function peekPatient(id) {
  const list = _cacheGet('/patients');
  const p = list && list.find((x) => String(x.id) === String(id));
  return p ? toPatient(p) : null;
}

function toPatient(p) {
  const addr = extractPatientAddress(p);
  return {
    id:           p.id,
    firstname:    p.firstname,
    lastname:     p.lastname,
    fullName:     `${p.firstname} ${p.lastname}`.trim(),
    email:        p.email,
    mobilePhone:  p.mobilePhone,
    ndisNumber:   p.ndisNumber,
    // Address fields — all possible names
    addressL1:    addr.addressL1,
    suburb:       addr.suburb,
    state:        addr.state,
    postalCode:   addr.postalCode,
    country:      addr.country,
    formattedAddress: addr.formattedAddress,
    // Raw record so the enrichment layer can inspect any field we might have missed
    _raw: p,
  };
}

async function getPatients() {
  const items = await fetchAllPages('/patients');
  const patients = items
    .filter(p => !p.archived && !p.deletedAt)
    .map(p => {
      const addr = extractPatientAddress(p);
      return {
        id:           p.id,
        firstname:    p.firstname,
        lastname:     p.lastname,
        fullName:     `${p.firstname} ${p.lastname}`.trim(),
        email:        p.email,
        mobilePhone:  p.mobilePhone,
        ndisNumber:   p.ndisNumber,
        // Address fields
        addressL1:    addr.addressL1,
        suburb:       addr.suburb,
        state:        addr.state,
        postalCode:   addr.postalCode,
        country:      addr.country,
        formattedAddress: addr.formattedAddress,
        // Keep raw for diagnosis (stripped before sending to frontend to save bandwidth)
        _rawAddressFields: {
          addressL1:    p.addressL1,
          address:      p.address,
          streetAddress: p.streetAddress,
          addressLine1: p.addressLine1,
          street:       p.street,
          suburb:       p.suburb,
          city:         p.city,
          state:        p.state,
          postalCode:   p.postalCode,
          postcode:     p.postcode,
          country:      p.country,
        },
      };
    });
  // filter/map drop fetchAllPages' completeness flag; carry it across so a
  // caller can tell a truncated list from a whole one.
  Object.defineProperty(patients, '_fetchComplete', {
    value: items._fetchComplete !== false, enumerable: false,
  });
  return patients;
}

/**
 * A Splose patient's date of birth. Splose names its patient fields in lower
 * case (`firstname`, `lastname`, `birthdate` — the portal's own patient views
 * read p.birthdate); the camel-case spellings are kept for safety. Without
 * `birthdate` no date was ever read, so every client would have been held for
 * a missing date of birth (master review, G3 static risk).
 */
function patientDateOfBirth(p) {
  if (!p) return null;
  return p.birthdate || p.dateOfBirth || p.birthDate || p.dob || null;
}

/**
 * The recorded identifying details of every active patient, for the
 * de-identifier's known-value matcher ONLY (backend/assist/known-values.js).
 * Deliberately separate from getPatients(): that list travels to the browser;
 * this one carries birth dates and must never leave the server or be logged.
 * Shares the same cached /patients fetch, so it costs no extra Splose call.
 */
async function getPatientIdentifiers() {
  const items = await fetchAllPages('/patients');
  return items.filter((p) => !p.archived && !p.deletedAt).map((p) => ({
    id: p.id,
    dateOfBirth: patientDateOfBirth(p),
    phones: [p.mobilePhone, p.homePhone, p.workPhone, p.phone, p.phoneNumber].filter(Boolean),
    ndisNumber: p.ndisNumber || null,
    medicareNumber: p.medicareNumber || p.medicare || null,
    addressL1: extractPatientAddress(p).addressL1 || null,
    suburb: extractPatientAddress(p).suburb || null,
  }));
}

/**
 * What invoicing needs from each active patient: name, NDIS number, address
 * and how the plan is managed (ndisInfo.fundManagement). Server-only, like
 * getPatientIdentifiers(); shares the cached /patients fetch.
 */
async function getPatientBillingDetails() {
  const items = await fetchAllPages('/patients');
  return items.filter((p) => !p.archived && !p.deletedAt).map((p) => {
    const addr = extractPatientAddress(p);
    return {
      id: p.id,
      fullName: `${p.firstname || ''} ${p.lastname || ''}`.trim(),
      email: p.email || null,
      ndisNumber: p.ndisNumber || null,
      fundManagement: (p.ndisInfo && p.ndisInfo.fundManagement) || null,
      formattedAddress: addr.formattedAddress || null,
      // Early intervention is decided by age on the session date (owner, 7 Dec 2026).
      // Server-only like the rest of this list; never sent to the browser or logged.
      dateOfBirth: patientDateOfBirth(p),
    };
  });
}

// ─── Cases ────────────────────────────────────────────────────────────────────

async function getCase(id) {
  const c = client();
  const response = await c.get(`/cases/${id}`);
  return response.data;
}

async function fetchAllCases(opts = {}) {
  return fetchAllPages('/cases', {}, opts);
}

// ─── Support activities ───────────────────────────────────────────────────────

// Not called since 23 Dec 2026: Splose's API documents support activities as
// read-only, so this work goes as appointments (splose-activity-sync.js). Kept,
// behind its flags, for when Splose supports writing them.
async function createSupportActivity(data) {
  const flags = require('./feature-flags');
  if (!flags.isSploseWriteEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_WRITE', 'Splose write-back');
  }
  if (!flags.isSploseActivitiesEnabled()) {
    throw flags.featureDisabledError('ENABLE_SPLOSE_SUPPORT_ACTIVITIES', 'Splose support activities');
  }
  const c = client();
  const response = await c.post('/support-activities', {
    start: data.start,
    end: data.end,
    serviceId: data.serviceId,
    locationId: data.locationId,
    practitionerId: data.practitionerId,
    patientId: data.patientId,
    caseId: data.caseId,
    note: data.note || '',
  });
  return response.data;
}

// ─── Contacts ─────────────────────────────────────────────────────────────────

async function getContacts() {
  return fetchAllPages('/contacts');
}

// ─── Invoices ─────────────────────────────────────────────────────────────────

async function getInvoices(params = {}, opts = {}) {
  return fetchAllPages('/invoices', params, opts);
}

// ─── Payments ─────────────────────────────────────────────────────────────────

async function getPayments() {
  return fetchAllPages('/payments');
}

// ─── Support activities (read) ────────────────────────────────────────────────

async function getSupportActivities(opts = {}) {
  return fetchAllPages('/support-activities', {}, opts);
}

// ─── Support items ────────────────────────────────────────────────────────────

async function getSupportItems() {
  return fetchAllPages('/support-items');
}

// ─── Exports ──────────────────────────────────────────────────────────────────

module.exports = {
  getPatientIdentifiers,
  getPatientBillingDetails,
  patientDateOfBirth,
  setApiKey,
  getApiKey,
  isConfigured,
  testKey,
  testConnection,
  getServices,
  getPractitioners,
  getLocations,
  getAppointments,
  getAppointment,
  createAppointment,
  updateAppointment,
  cancelAppointment,
  getCancellationReasons,
  getBusyTimes,
  getBusyTimeTypes,
  createBusyTime,
  getAvailabilities,
  getPatient,
  peekPatient,
  getPatients,
  createPatient,
  getCase,
  fetchAllCases,
  invalidateCache,
  createSupportActivity,
  getContacts,
  getInvoices,
  getPayments,
  getSupportActivities,
  getSupportItems,
};
