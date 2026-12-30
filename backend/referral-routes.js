'use strict';

/**
 * REFERRAL PROGRAM — API
 *
 * ── RBAC ───────────────────────────────────────────────────────────────────
 *   referrals.view      see profiles, their sources, and priorities
 *   referrals.manage    add and edit profiles, import a list, decide candidates
 *   referrals.discover  start a public-source discovery run
 *   role === 'owner'    all of the above, delegation, and everything under
 *                       /api/referrals/restricted (Splose-derived). Restricted
 *                       access is by ROLE because the Splose contact and
 *                       dormant-case routes are owner-only by role too, and no
 *                       referral grant may widen that.
 *
 * ── Rules every handler keeps ──────────────────────────────────────────────
 *   - nothing becomes a profile until a person accepts it with `verified: true`
 *   - a possible duplicate stops the save and is shown; nothing merges itself
 *   - no route writes to Splose, a waitlist, or anyone's inbox
 *   - client-derived results are returned to the Owner and never stored,
 *     logged, or handed to discovery
 *   - another organisation's record is a 404
 */

const express = require('express');

const router = express.Router();
const db = require('./database');
const { pool } = require('./database');
const {
  requireAuth, requirePermission, requireRole, hasPermission, REFERRAL_PERMISSIONS, REFERRAL_PERMISSION_LABELS,
  REFERRAL_DELEGABLE_ROLE,
} = require('./permissions');
const log = require('./logger').createLogger('referrals');
const model = require('./referral-model');
const discovery = require('./referral-discovery');
const spl = require('./referral-splose');
const suburbs = require('./referral-suburbs');
const { normName } = require('./contact-matching');

// ── Helpers ──────────────────────────────────────────────────────────────────

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  if (err.code === 'SPLOSE_UNAVAILABLE') {
    return res.status(503).json({
      error: 'splose_unavailable',
      message: err.message === 'not_configured'
        ? 'Splose is not connected on this environment. The owner connects it in Settings.'
        : 'Splose could not be read just now. Nothing was changed.',
    });
  }
  log.error('referral route error', { error: err.message, path: req.path });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});

const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const orgOf = (req) => req.user?.organisation_id || null;
const isOwner = (req) => req.user?.role === 'owner';
const notFound = (res) => res.status(404).json({ error: 'not_found' });
const invalid = (res, errors) => res.status(400).json({ error: 'invalid', message: errors[0].message, errors });

const manage = requirePermission('referrals.manage');
const discover = requirePermission('referrals.discover');
const ownerOnly = (req, res, next) => (isOwner(req) ? next()
  : res.status(403).json({ error: 'Forbidden', message: 'Only the practice owner can open this.' }));

/** A candidate is only shown to a role that may open the place it came from. */
const canReadWaitlist = (req) => ['owner', 'admin'].includes(req.user?.role);
const canReadPayers = (req) => hasPermission(req.user, 'manage_billing');
const hiddenOrigins = (req) => [...(isOwner(req) ? [] : ['splose']), ...(canReadWaitlist(req) ? [] : ['waitlist']),
  ...(canReadPayers(req) ? [] : ['payer_directory'])];

/** Ids, counts and field names. Never a name, a quote or a search term. */
const audit = (req, action, targetId, metadata) => db.logAuditEvent({
  action, targetType: 'referral', targetId: targetId ? String(targetId) : null,
  actorUserId: req.user?.id, organisationId: orgOf(req), ipAddress: req.ip, metadata: metadata || {},
}).catch(() => {});

async function inTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

/** PostgreSQL refuses a NUL or half an emoji, and public pages contain both. */
function storable(v) {
  if (typeof v === 'string') return v.split('\0').join('').toWellFormed();
  if (Array.isArray(v)) return v.map(storable);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, storable(x)]));
  return v;
}

/** One find is refreshed or decided at a time; without this a refresh can put back what a rejection just erased. */
const lockKey = (c, key) => c.query("SELECT pg_advisory_xact_lock(hashtext('referral_candidate'), hashtext($1))", [key]);
router._lockKey = lockKey;

const DATE_COLUMNS = ['ot_checked_on', 'next_action_due', 'last_verified_on', 'source_date'];
/** DATE columns arrive as Date objects at UTC midnight; send calendar days. */
function dates(row) {
  const out = { ...row };
  for (const c of DATE_COLUMNS) if (c in out) out[c] = out[c] ? model.isoDate(out[c]) : null;
  return out;
}

const PROFILE_COLUMNS = `p.id, p.kind, p.views, p.name, p.role_type, p.parent_id, p.affiliation, p.branch,
  p.specialty, p.blurb, p.business_email, p.business_phone, p.website, p.office_regions, p.coverage_regions, p.coverage_note,
  p.ot_status, p.ot_evidence, p.ot_source_url, p.ot_checked_on, p.status, p.next_action, p.next_action_due,
  p.last_verified_on, p.favourite, p.not_relevant, p.tags, p.version, p.archived_at, p.created_at, p.updated_at`;

/** { office: { confirmed: [code], to_check: [code] }, coverage: … } for each contact. */
async function withSuburbs(q, profiles) {
  const { rows } = await q.query(
    'SELECT profile_id, kind, state, suburb_code FROM referral_profile_suburbs WHERE profile_id = ANY($1::uuid[]) ORDER BY suburb_code',
    [profiles.map((p) => p.id)]);
  const by = new Map(profiles.map((p) => [p.id, { office: { confirmed: [], to_check: [] }, coverage: { confirmed: [], to_check: [] } }]));
  for (const r of rows) by.get(r.profile_id)[r.kind][r.state].push(r.suburb_code);
  return profiles.map((p) => { const out = { ...p, suburbs: by.get(p.id) }; return { ...out, coverage_detail: suburbs.detail(out) }; });
}

async function loadProfile(q, req, id, lock = '') {
  if (!isUuid(id)) return null;
  const { rows } = await q.query(
    `SELECT ${PROFILE_COLUMNS} FROM referral_profiles p
      WHERE p.id = $1 AND p.organisation_id IS NOT DISTINCT FROM $2 ${lock}`, [id, orgOf(req)]);
  return rows[0] ? dates(rows[0]) : null;
}

/** Everything duplicate review compares, archived rows included. */
async function comparable(q, req) {
  const { rows } = await q.query(
    `SELECT id, name, kind, branch, business_email, business_phone, website, archived_at
       FROM referral_profiles WHERE organisation_id IS NOT DISTINCT FROM $1`, [orgOf(req)]);
  return rows;
}

/** A person's organisation must be an organisation, in this practice's set. */
async function parentProblem(q, req, value) {
  if (!value.parent_id) return null;
  const parent = await loadProfile(q, req, value.parent_id);
  return parent && parent.kind === 'organisation' ? null
    : [{ field: 'parent_id', message: 'Choose an organisation from the list.' }];
}

async function insertProfile(q, req, v) {
  const cols = model.PROFILE_FIELDS;
  const { rows } = await q.query(
    `INSERT INTO referral_profiles (organisation_id, created_by, updated_by, ${cols.join(', ')})
     VALUES ($1, $2, $2, ${cols.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`,
    [orgOf(req), req.user.id, ...cols.map((c) => v[c])]);
  return rows[0].id;
}

async function updateProfile(q, req, id, v) {
  const cols = model.PROFILE_FIELDS;
  await q.query(
    `UPDATE referral_profiles SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')},
        updated_by = $2, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
    [id, req.user.id, ...cols.map((c) => v[c])]);
}

const addSource = (q, req, profileId, s) => q.query(
  `INSERT INTO referral_profile_sources
     (profile_id, candidate_id, origin, source_label, source_url, source_ref, source_date, source_quality,
      evidence, collected_at, verified_by)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10, CURRENT_TIMESTAMP),$11)`,
  [profileId, s.id || null, s.origin, s.source_label, s.source_url || null, s.source_ref || null,
    s.source_date || null, s.source_quality, JSON.stringify(s.evidence || []), s.collected_at || null, req.user.id]);

// ── Guard: one choke point ───────────────────────────────────────────────────

router.use('/api/referrals', requireAuth, requirePermission('referrals.view'));
router.use('/api/referrals/restricted', ownerOnly);

// ═════════════════════════════════════════════════════════════════════════════
//  VOCABULARY
// ═════════════════════════════════════════════════════════════════════════════

router.get('/api/referrals/meta', safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM referral_candidates
      WHERE organisation_id IS NOT DISTINCT FROM $1 AND state = 'pending' AND origin <> ALL($2::text[])`,
    [orgOf(req), hiddenOrigins(req)]);
  const { rows: held } = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE archived_at IS NULL)::int AS active, COUNT(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived
       FROM referral_profiles WHERE organisation_id IS NOT DISTINCT FROM $1`, [orgOf(req)]);
  res.json({
    contacts: held[0],
    regions: model.REGIONS.map(({ key, label, search }) => ({ key, label, search })).concat({ key: model.UNMAPPED, label: 'Unknown / unmapped' }),
    views: model.VIEWS, roleTypes: model.ROLE_TYPES, statuses: model.STATUSES, tags: model.TAGS,
    otStatuses: model.OT_STATUSES, sourceQuality: model.SOURCE_QUALITY, coverageDetails: suburbs.DETAILS, suburbSource: suburbs.SOURCE,
    avenues: Object.entries(discovery.AVENUES).map(([key, a]) => ({ key, label: a.label, search: a.search })),
    limits: discovery.LIMITS,
    pendingCandidates: hasPermission(req.user, 'referrals.manage') ? rows[0].n : null,
    can: {
      manage: hasPermission(req.user, 'referrals.manage') && req.user.role !== 'read_only',
      discover: hasPermission(req.user, 'referrals.discover') && req.user.role !== 'read_only',
      restricted: isOwner(req),
    },
    integrations: {
      discovery: discovery.capabilities(),
      waitlist: { available: canReadWaitlist(req) },
      planManagers: { available: canReadPayers(req) },
      // Configured is all this can honestly say; opening the restricted view is the test.
      splose: { configured: require('./splose-api').isConfigured() },
    },
  });
}));

// ═════════════════════════════════════════════════════════════════════════════
//  PROFILES
// ═════════════════════════════════════════════════════════════════════════════

const inKeys = (v, vocab) => (v && Object.prototype.hasOwnProperty.call(vocab, v) ? v : null);

router.get('/api/referrals/profiles', safe(async (req, res) => {
  const { value: regions, bad } = model.regionList(req.query.regions);
  if (bad) return invalid(res, [{ field: 'regions', message: `Unknown region: ${bad}` }]);
  const wantsUnmapped = String(req.query.regions || '').split(',').includes(model.UNMAPPED);
  const kind = req.query.basis === 'office' ? 'office' : 'coverage';
  const basis = `${kind}_regions`;
  const picked = suburbs.codeList(req.query.suburbs);
  if (picked.bad) return invalid(res, [{ field: 'suburbs', message: 'One of those suburbs is not in the WA list.' }]);
  const chosen = new Set(picked.value);
  // Asked for by name: a contact that only might cover these suburbs is never mixed in unasked.
  const also = String(req.query.also || '').split(',').filter((x) => ['broad', 'unknown'].includes(x));
  const wanted = req.query.detail || null;
  if (wanted && wanted !== 'todo' && !inKeys(wanted, suburbs.DETAILS)) return invalid(res, [{ field: 'detail', message: 'Unknown coverage detail.' }]);

  const where = ['p.organisation_id IS NOT DISTINCT FROM $1', `p.archived_at IS ${req.query.archived === '1' ? 'NOT NULL' : 'NULL'}`];
  const args = [orgOf(req)];
  const add = (sql, v) => { args.push(v); where.push(sql.replace(/\?/g, `$${args.length}`)); };

  for (const [key, vocab] of [['view', model.VIEWS], ['role', model.ROLE_TYPES], ['status', model.STATUSES], ['ot', model.OT_STATUSES]]) {
    if (!req.query[key]) continue;
    const v = inKeys(req.query[key], vocab);
    if (!v) return invalid(res, [{ field: key, message: `Unknown ${key}.` }]);
    add({ view: '? = ANY(p.views)', role: 'p.role_type = ?', status: 'p.status = ?', ot: 'p.ot_status = ?' }[key], v);
  }
  if (['person', 'organisation'].includes(req.query.kind)) add('p.kind = ?', req.query.kind);
  if (req.query.due === '1') add('p.next_action_due <= ?::date', model.today());
  const q = model.text(req.query.q, 100);
  if (q) {
    add(`(CONCAT_WS(' ', p.name, p.affiliation, p.branch, p.specialty, p.blurb, p.business_email,
          p.business_phone, p.website, o.name) ILIKE ? ESCAPE '\\')`, `%${q.replace(/[\\%_]/g, '\\$&')}%`);
  }
  const { rows } = await pool.query(
    `SELECT ${PROFILE_COLUMNS}, o.name AS parent_name FROM referral_profiles p
       LEFT JOIN referral_profiles o ON o.id = p.parent_id WHERE ${where.join(' AND ')}`, args);
  const everyone = (await withSuburbs(pool, rows.map(dates)))
    .filter((p) => !wanted || (wanted === 'todo' ? p.coverage_detail !== 'confirmed' : p.coverage_detail === wanted));

  const inRegion = (p) => !(regions.length || wantsUnmapped)
    || p[basis].some((r) => regions.includes(r)) || (wantsUnmapped && !p[basis].length);
  const standing = new Map(chosen.size ? everyone.map((p) => [p.id, suburbs.standing(p, kind, chosen)]) : []);
  const inSuburb = (p) => !chosen.size || ['confirmed', 'to_check', ...also].includes(standing.get(p.id));

  // Each place is counted with every filter but its own, so choosing one still shows the others.
  const regionCounts = Object.fromEntries([...model.REGION_KEYS, model.UNMAPPED].map((k) => [k, 0]));
  for (const p of everyone.filter(inSuburb)) {
    if (!p[basis].length) regionCounts[model.UNMAPPED] += 1;
    for (const k of p[basis]) regionCounts[k] += 1;
  }
  const placed = everyone.filter(inRegion);
  const standings = { confirmed: 0, to_check: 0, broad: 0, unknown: 0, elsewhere: 0 };
  if (chosen.size) for (const p of placed) standings[standing.get(p.id)] += 1;

  const profiles = placed.filter(inSuburb).map((p) => ({ ...p,
    standing: standing.get(p.id) || null,
    priority: model.priority(p, { regions, suburb: standing.get(p.id) === 'confirmed' ? kind : null }) }));
  const byName = (a, b) => a.name.localeCompare(b.name);
  // Favourites first, not-relevant last, and the usual order within each. Anybody
  // who only might cover the chosen suburbs comes after everybody recorded for them.
  const rank = (p) => (['broad', 'unknown'].includes(p.standing) ? 10 : 0) + (p.not_relevant ? 2 : p.favourite ? 0 : 1);
  profiles.sort(req.query.sort === 'name' ? byName : (a, b) => rank(a) - rank(b) || b.priority.score - a.priority.score || byName(a, b));
  const limit = 200;
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  res.json({ profiles: profiles.slice(offset, offset + limit), total: profiles.length, offset, limit, regionCounts,
    placeCounts: suburbs.tally(placed), standings: chosen.size ? standings : null });
}));

router.get('/api/referrals/profiles/:id', safe(async (req, res) => {
  const found = await loadProfile(pool, req, req.params.id);
  if (!found) return notFound(res);
  const [profile] = await withSuburbs(pool, [found]);
  const { rows: sources } = await pool.query(
    `SELECT s.id, s.origin, s.source_label, s.source_url, s.source_ref, s.source_date, s.source_quality,
            s.evidence, s.collected_at, s.created_at, u.name AS verified_by_name
       FROM referral_profile_sources s LEFT JOIN users u ON u.id = s.verified_by
      WHERE s.profile_id = $1 ORDER BY s.created_at DESC`, [profile.id]);
  const { rows: people } = await pool.query(
    `SELECT id, name, role_type FROM referral_profiles
      WHERE parent_id = $1 AND archived_at IS NULL ORDER BY name`, [profile.id]);
  const parent = profile.parent_id ? await loadProfile(pool, req, profile.parent_id) : null;
  const { rows: places } = await pool.query(
    `SELECT s.kind, s.suburb_code AS code, s.state, s.how_known, s.source_url, s.confirmed_at, u.name AS confirmed_by_name
       FROM referral_profile_suburbs s LEFT JOIN users u ON u.id = s.confirmed_by WHERE s.profile_id = $1`, [profile.id]);
  res.json({
    profile: { ...profile, parent_name: parent ? parent.name : null, priority: model.priority(profile) },
    people,
    places: places.map((x) => ({ ...x, name: suburbs.nameOf(x.code) })).sort((a, b) => a.name.localeCompare(b.name)),
    mentions: suburbs.mentions(profile, sources),
    // The Splose id is a key into the client system. Only the Owner has a use for it.
    sources: sources.map(dates).map((s) => (isOwner(req) ? s : { ...s, source_ref: null })),
    duplicates: model.findDuplicates(profile, await comparable(pool, req)),
  });
}));

router.post('/api/referrals/profiles', manage, safe(async (req, res) => {
  const { value, errors } = model.cleanProfile(req.body || {});
  if (errors.length) return invalid(res, errors);
  const parentErr = await parentProblem(pool, req, value);
  if (parentErr) return invalid(res, parentErr);
  const duplicates = model.findDuplicates(value, await comparable(pool, req));
  if (duplicates.length && req.body.confirmDistinct !== true) {
    return res.status(409).json({ error: 'possible_duplicate', message: 'This may already be in the program.', duplicates });
  }
  const id = await inTransaction(async (c) => {
    const newId = await insertProfile(c, req, value);
    await addSource(c, req, newId, {
      origin: 'manual', source_quality: 'staff_entered',
      source_label: model.text(req.body.source_label, 200) || 'Entered by staff',
      source_url: model.webUrl(req.body.source_url), source_date: model.isoDate(req.body.source_date),
    });
    return newId;
  });
  await audit(req, 'REFERRAL_PROFILE_CREATED', id, { views: value.views, kind: value.kind, duplicatesDismissed: duplicates.length });
  res.status(201).json({ profile: await loadProfile(pool, req, id) });
}));

router.patch('/api/referrals/profiles/:id', manage, safe(async (req, res) => {
  const body = req.body || {};
  const result = await inTransaction(async (c) => {
    const current = await loadProfile(c, req, req.params.id, 'FOR UPDATE');
    if (!current) return { missing: true };
    if (body.version !== current.version) return { stale: true };
    const changes = Object.fromEntries(model.PROFILE_FIELDS.filter((f) => f in body).map((f) => [f, body[f]]));
    const { value, errors } = model.cleanProfile({ ...current, ...changes });
    // An organisation with staff attached cannot quietly turn into a person.
    if (value.kind === 'person' && current.kind === 'organisation') {
      errors.push({ field: 'kind', message: 'Add the person as a new profile instead.' });
    }
    const all = errors.length ? errors : await parentProblem(c, req, value);
    if (all) return { errors: all };
    await updateProfile(c, req, current.id, value);
    return { changed: model.PROFILE_FIELDS.filter((f) => JSON.stringify(value[f]) !== JSON.stringify(current[f])) };
  });
  if (result.missing) return notFound(res);
  if (result.stale) return res.status(409).json({ error: 'stale', message: 'Somebody else changed this profile. Reopen it and try again.' });
  if (result.errors) return invalid(res, result.errors);
  await audit(req, 'REFERRAL_PROFILE_UPDATED', req.params.id, { fields: result.changed });
  res.json({ profile: await loadProfile(pool, req, req.params.id) });
}));

/**
 * The suburbs of one contact, saved as a whole. A suburb already confirmed
 * keeps who confirmed it, when and how; only what is newly confirmed takes
 * this save's answer, which has to be given.
 */
router.put('/api/referrals/profiles/:id/suburbs', manage, safe(async (req, res) => {
  const body = req.body || {};
  const { value, errors } = suburbs.cleanSave(body);
  if (errors.length) return invalid(res, errors);
  const how = model.text(body.how_known, 300);
  const link = body.source_url ? model.webUrl(body.source_url) : null;
  if (body.source_url && String(body.source_url).trim() && !link) return invalid(res, [{ field: 'source_url', message: 'Use a full http or https web address.' }]);
  const out = await inTransaction(async (c) => {
    const current = await loadProfile(c, req, req.params.id, 'FOR UPDATE');
    if (!current) return { missing: true };
    if (current.archived_at) return { archived: true };
    if (body.version !== current.version) return { stale: true };
    // The same checks as the full form, for the one field of it shown here.
    const note = 'coverage_note' in body ? body.coverage_note : current.coverage_note;
    const checked = model.cleanProfile({ ...current, coverage_note: note, blurb: null, next_action: null });
    const wrong = checked.errors.filter((e) => e.field === 'coverage_note');
    if (how && model.looksLikeNdisNumber(how)) wrong.push({ field: 'how_known', message: 'This looks like it contains an NDIS number. Client details do not belong on a referral profile.' });
    if (wrong.length) return { errors: wrong };

    const { rows } = await c.query('SELECT kind, suburb_code, state FROM referral_profile_suburbs WHERE profile_id = $1', [current.id]);
    const was = new Map(rows.map((r) => [`${r.kind}:${r.suburb_code}`, r.state]));
    const counts = { confirmed: 0, to_check: 0, removed: 0 }, gone = [], put = [];
    for (const r of rows) if (!value[r.kind].has(r.suburb_code)) { gone.push(r); counts.removed += 1; }
    for (const kind of suburbs.KINDS) for (const [code, state] of value[kind]) {
      if (was.get(`${kind}:${code}`) === state) continue;
      put.push({ kind, code, state }); counts[state] += 1;
    }
    if (counts.confirmed && !how) return { errors: [{ field: 'how_known', message: 'Say how you know, so the next person can rely on it.' }] };
    for (const kind of suburbs.KINDS) {
      const codes = gone.filter((g) => g.kind === kind).map((g) => g.suburb_code);
      if (codes.length) await c.query('DELETE FROM referral_profile_suburbs WHERE profile_id = $1 AND kind = $2 AND suburb_code = ANY($3::text[])', [current.id, kind, codes]);
    }
    if (put.length) {
      await c.query(
        `INSERT INTO referral_profile_suburbs (profile_id, kind, suburb_code, state, how_known, source_url, confirmed_by, confirmed_at, added_by)
         SELECT $1, k, code, s, CASE WHEN s = 'confirmed' THEN $5 END, CASE WHEN s = 'confirmed' THEN $6 END,
                CASE WHEN s = 'confirmed' THEN $7::uuid END, CASE WHEN s = 'confirmed' THEN CURRENT_TIMESTAMP END, $7::uuid
           FROM UNNEST($2::text[], $3::text[], $4::text[]) AS t(k, code, s)
         ON CONFLICT (profile_id, kind, suburb_code) DO UPDATE SET state = EXCLUDED.state, how_known = EXCLUDED.how_known,
           source_url = EXCLUDED.source_url, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = EXCLUDED.confirmed_at`,
        [current.id, put.map((x) => x.kind), put.map((x) => x.code), put.map((x) => x.state), how, link, req.user.id]);
    }
    const noted = (checked.value.coverage_note || null) !== (current.coverage_note || null);
    if (put.length || gone.length || noted) {
      await c.query(
        `UPDATE referral_profiles SET coverage_note = $3, updated_by = $2, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [current.id, req.user.id, checked.value.coverage_note]);
    }
    return { counts: { ...counts, note: noted } };
  });
  if (out.missing) return notFound(res);
  if (out.archived) return res.status(409).json({ error: 'archived', message: 'This contact is in the trash. Put it back first.' });
  if (out.stale) return res.status(409).json({ error: 'stale', message: 'Somebody else changed this contact. Close this and open it again.' });
  if (out.errors) return invalid(res, out.errors);
  await audit(req, 'REFERRAL_SUBURBS_SAVED', req.params.id, out.counts);
  const [profile] = await withSuburbs(pool, [await loadProfile(pool, req, req.params.id)]);
  res.json({ profile: { ...profile, priority: model.priority(profile) } });
}));

/** One quick mark from the list. The row is locked, so two people tagging at once both count. */
router.post('/api/referrals/profiles/:id/mark', manage, safe(async (req, res) => {
  const out = await inTransaction(async (c) => {
    const current = await loadProfile(c, req, req.params.id, 'FOR UPDATE');
    if (!current) return { missing: true };
    if (current.archived_at) return { archived: true };
    const set = model.applyMark(current, req.body);
    if (!set) return { bad: true };
    const cols = Object.keys(set);
    await c.query(
      `UPDATE referral_profiles SET ${cols.map((k, i) => `${k} = $${i + 3}`).join(', ')},
          updated_by = $2, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [current.id, req.user.id, ...cols.map((k) => set[k])]);
    return { ok: true };
  });
  if (out.missing) return notFound(res);
  if (out.archived) return res.status(409).json({ error: 'archived', message: 'This contact is in the trash. Put it back first.' });
  if (out.bad) return invalid(res, [{ field: 'mark', message: 'Unknown mark.' }]);
  await audit(req, 'REFERRAL_PROFILE_MARKED', req.params.id, { mark: req.body.mark, on: req.body.on });
  const [profile] = await withSuburbs(pool, [await loadProfile(pool, req, req.params.id)]);
  res.json({ profile: { ...profile, priority: model.priority(profile) } });
}));

for (const [verb, sql] of [['archive', 'CURRENT_TIMESTAMP'], ['restore', 'NULL']]) {
  router.post(`/api/referrals/profiles/:id/${verb}`, manage, safe(async (req, res) => {
    if (!isUuid(req.params.id)) return notFound(res);
    const { rowCount } = await pool.query(
      `UPDATE referral_profiles SET archived_at = ${sql}, version = version + 1, updated_by = $3, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2`, [req.params.id, orgOf(req), req.user.id]);
    if (!rowCount) return notFound(res);
    await audit(req, `REFERRAL_PROFILE_${verb.toUpperCase()}D`, req.params.id);
    res.json({ ok: true });
  }));
}

/**
 * Take the personal details out of decided candidates. What stays is the id,
 * the decision and two keys, enough not to raise the same thing again.
 */
const ERASE = `proposed = '{}'::jsonb, evidence = '[]'::jsonb, source_label = 'Details removed', source_url = NULL,
  source_ref = NULL, source_date = NULL, decision_note = NULL`;

/** What a run may still say once these websites are forgotten. */
function withoutSites(brief, report, hosts) {
  const skipped = (report?.skipped || []).filter((s) => !hosts.has(s.site));
  const redirects = (report?.redirects || []).filter((r) => !hosts.has(r.from) && !hosts.has(r.to));
  return {
    brief: { ...brief, websites: (brief?.websites || []).filter((w) => !hosts.has(model.hostOf(w))) },
    report: report && { ...report, skipped, redirects },
  };
}

/** The run history lists the websites that were typed in; forget these ones, and any address that led to them. */
async function forgetSites(c, req, websites) {
  const final = websites.map((w) => model.hostOf(w)).filter(Boolean);
  if (!final.length) return;
  const { rows } = await c.query(
    'SELECT id, brief, report FROM referral_discovery_runs WHERE organisation_id IS NOT DISTINCT FROM $1 ORDER BY id FOR UPDATE', [orgOf(req)]);
  const hosts = new Set(final);
  for (const r of rows) for (const d of r.report?.redirects || []) if (final.includes(d.to)) hosts.add(d.from);
  for (const r of rows) {
    const kept = withoutSites(r.brief, r.report, hosts);
    if (JSON.stringify(kept.brief) === JSON.stringify(r.brief) && JSON.stringify(kept.report?.skipped) === JSON.stringify(r.report?.skipped)
      && JSON.stringify(kept.report?.redirects || []) === JSON.stringify(r.report?.redirects || [])) continue;
    await c.query('UPDATE referral_discovery_runs SET brief = $2, report = $3 WHERE id = $1',
      [r.id, JSON.stringify(kept.brief), kept.report ? JSON.stringify(kept.report) : null]);
  }
}

/** For good, and every copy: the profile, its sources, and what it came from. */
router.delete('/api/referrals/profiles/:id', ownerOnly, safe(async (req, res) => {
  if (!isUuid(req.params.id)) return notFound(res);
  const status = await inTransaction(async (c) => {
    // One erasure at a time, and an organisation's people before it: deleting
    // it also touches them, so any other order can deadlock.
    await c.query("SELECT pg_advisory_xact_lock(hashtext('referral_erase'), hashtext($1))", [orgOf(req) || '']);
    await c.query('SELECT id FROM referral_profiles WHERE parent_id = $1 ORDER BY id FOR UPDATE', [req.params.id]);
    const p = await loadProfile(c, req, req.params.id, 'FOR UPDATE');
    if (!p) return 404;
    if (!p.archived_at) return 409;
    const { rows } = await c.query("SELECT proposed->>'website' AS w FROM referral_candidates WHERE accepted_profile_id = $1", [p.id]);
    await c.query(`UPDATE referral_candidates SET ${ERASE} WHERE accepted_profile_id = $1`, [p.id]);
    await forgetSites(c, req, [p.website, ...rows.map((r) => r.w)]);
    await c.query('DELETE FROM referral_profiles WHERE id = $1', [p.id]);
    return 200;
  });
  if (status === 404) return notFound(res);
  if (status === 409) return res.status(409).json({ error: 'not_archived', message: 'Put this contact in the trash before deleting it for good.' });
  await audit(req, 'REFERRAL_PROFILE_DELETED', req.params.id);
  res.json({ ok: true });
}));

// ═════════════════════════════════════════════════════════════════════════════
//  REVIEW QUEUE
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Queue one proposal. Something already waiting, or already decided with the
 * same content, is not raised again; something decided whose content has since
 * CHANGED is, so a new OT statement on a known website reaches a person.
 * A newer read of a website or Splose contact replaces an unread older one.
 * @returns {'queued'|'updated'|'alreadySeen'}
 */
async function queueCandidate(req, raw) {
  const c = storable(raw);
  const hash = c.contentHash || model.contentHash(c.proposed, c.evidence);
  const key = model.queueKey({ ...c, contentHash: hash });
  // A redirect address can be longer than the column; the website itself is not.
  const sourceUrl = c.sourceUrl && c.sourceUrl.length > 1000 ? c.proposed.website : c.sourceUrl;
  return inTransaction(async (client) => {
    await lockKey(client, key);
    const { rows } = await client.query(
      `INSERT INTO referral_candidates
         (organisation_id, run_id, origin, proposed, evidence, source_label, source_url, source_ref, source_date,
          source_quality, collected_by, dedupe_key, content_hash)
       SELECT $1::uuid,$2::uuid,$3::varchar,$4::jsonb,$5::jsonb,$6::varchar,$7::varchar,$8::varchar,$9::date,
              $10::varchar,$11::uuid,$12::varchar,$13::varchar
        WHERE $13::varchar IS DISTINCT FROM (
          SELECT content_hash FROM referral_candidates
           WHERE organisation_id IS NOT DISTINCT FROM $1::uuid AND origin = $3::varchar AND dedupe_key = $12::varchar AND state <> 'pending'
           ORDER BY decided_at DESC LIMIT 1)
       ON CONFLICT (COALESCE(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid), origin, dedupe_key) WHERE state = 'pending'
       DO UPDATE SET run_id = EXCLUDED.run_id, proposed = EXCLUDED.proposed, evidence = EXCLUDED.evidence,
         source_label = EXCLUDED.source_label, source_url = EXCLUDED.source_url, source_date = EXCLUDED.source_date,
         source_quality = EXCLUDED.source_quality, collected_by = EXCLUDED.collected_by, collected_at = CURRENT_TIMESTAMP,
         content_hash = EXCLUDED.content_hash
       WHERE referral_candidates.content_hash <> EXCLUDED.content_hash
       RETURNING (xmax = 0) AS inserted`,
      [orgOf(req), c.runId || null, c.origin, JSON.stringify({ ...c.proposed, notes: c.notes || [] }),
        JSON.stringify(c.evidence || []), c.sourceLabel, sourceUrl || null, c.sourceRef || null, c.sourceDate || null,
        c.sourceQuality, req.user.id, key, hash]);
    if (rows[0]) return rows[0].inserted ? 'queued' : 'updated';
    // Back to what was already decided: a different version still waiting is out of date.
    await client.query(
      `DELETE FROM referral_candidates WHERE organisation_id IS NOT DISTINCT FROM $1::uuid AND origin = $2 AND dedupe_key = $3
          AND state = 'pending' AND content_hash <> $4`, [orgOf(req), c.origin, key, hash]);
    return 'alreadySeen';
  });
}

const visibleCandidates = 'organisation_id IS NOT DISTINCT FROM $1 AND origin <> ALL($2::text[])';

router.get('/api/referrals/candidates', manage, safe(async (req, res) => {
  const state = ['pending', 'accepted', 'rejected'].includes(req.query.state) ? req.query.state : 'pending';
  const { rows } = await pool.query(
    `SELECT id, run_id, origin, proposed, evidence, source_label, source_url, source_ref, source_date, source_quality,
            content_hash, collected_at, state, decision_note, decided_at, accepted_profile_id, COUNT(*) OVER()::int AS total
       FROM referral_candidates WHERE ${visibleCandidates} AND state = $3
      ORDER BY collected_at DESC LIMIT 300`, [orgOf(req), hiddenOrigins(req), state]);
  const profiles = await comparable(pool, req);
  res.json({ total: rows[0]?.total || 0, candidates: rows.map(({ total: _, ...r }) => dates(r)).map((c) => ({ ...c, duplicates: model.findDuplicates(c.proposed, profiles) }))
    .map((c) => ({ ...c, together: TOGETHER.includes(c.origin) && !c.duplicates.length })) });
}));

/** Lock one pending candidate the caller may see. */
async function lockCandidate(c, req, id) {
  if (!isUuid(id)) return null;
  const found = await c.query('SELECT dedupe_key FROM referral_candidates WHERE id = $1', [id]);
  if (!found.rows[0]) return null;
  await lockKey(c, found.rows[0].dedupe_key);
  const { rows } = await c.query(
    `SELECT * FROM referral_candidates WHERE ${visibleCandidates} AND id = $3 FOR UPDATE`,
    [orgOf(req), hiddenOrigins(req), id]);
  return rows[0] ? dates(rows[0]) : null;
}

/** The reviewer sends back what they were shown; a newer read since is not it. */
const CHANGED = { error: 'changed', message: 'This was read again and has changed since you opened it. Close this and check the new details first.' };
const changedSince = (cand, body) => body?.contentHash !== cand.content_hash;

/**
 * Sources whose rows can be accepted together: each names a business by its
 * type. A website has claims to compare with the page, and a waitlist referrer
 * has no recorded role and may be family, so those are opened one at a time.
 */
const TOGETHER = ['splose', 'payer_directory', 'list_import', 'waitlist_import'];

/**
 * Accept, one of two ways:
 *   as a new profile      { verified: true, fields?, confirmDistinct? }
 *   onto an existing one  { verified: true, linkToProfileId, applyFields? }
 * Linking attaches the source and the view. It changes no existing value
 * except the fields the reviewer names in applyFields, and does not say the
 * others were verified.
 */
async function acceptCandidate(req, id, body, { together = false } = {}) {
  const out = await inTransaction(async (c) => {
    const cand = await lockCandidate(c, req, id);
    if (!cand) return { status: 404, body: { error: 'not_found' } };
    if (cand.state !== 'pending') return { status: 409, body: { error: 'already_decided', message: 'This one has already been decided.' } };
    if (changedSince(cand, body)) return { status: 409, body: CHANGED };
    if (together && !TOGETHER.includes(cand.origin)) {
      return { status: 409, body: { error: 'check_one_at_a_time', message: 'This one has to be opened and checked by itself.' } };
    }
    const { notes, ...proposed } = cand.proposed;
    const bad = (errors) => ({ status: 400, body: { error: 'invalid', message: errors[0].message, errors } });
    let profileId;

    if (body.linkToProfileId) {
      const target = await loadProfile(c, req, body.linkToProfileId, 'FOR UPDATE');
      if (!target) return { status: 404, body: { error: 'not_found' } };
      if (target.archived_at) {
        return { status: 409, body: { error: 'archived', message: 'That contact is in the trash. Put it back first, then attach this source.' } };
      }
      const apply = (Array.isArray(body.applyFields) ? body.applyFields : [])
        .filter((f) => f in proposed && !['kind', 'views', 'parent_id', 'status'].includes(f));
      // An OT status travels with its evidence or not at all.
      const fields = apply.includes('ot_status')
        ? [...new Set([...apply, 'ot_evidence', 'ot_source_url', 'ot_checked_on'])]
        : apply.filter((f) => !f.startsWith('ot_'));
      const { value, errors } = model.cleanProfile({
        ...target,
        ...Object.fromEntries(fields.map((f) => [f, proposed[f] ?? null])),
        views: [...new Set([...target.views, ...proposed.views])],
      });
      if (errors.length) return bad(errors);
      await updateProfile(c, req, target.id, value);
      profileId = target.id;
    } else {
      const edits = Object.fromEntries(model.PROFILE_FIELDS.filter((f) => f in (body.fields || {})).map((f) => [f, body.fields[f]]));
      const { value, errors } = model.cleanProfile({ ...proposed, ...edits, last_verified_on: together ? null : model.today() });
      const all = errors.length ? errors : await parentProblem(c, req, value);
      if (all) return bad(all);
      const duplicates = model.findDuplicates(value, await comparable(c, req));
      if (duplicates.length && body.confirmDistinct !== true) {
        return { status: 409, body: { error: 'possible_duplicate', message: 'This may already be in the program.', duplicates } };
      }
      profileId = await insertProfile(c, req, value);
    }
    await addSource(c, req, profileId, cand);
    await c.query(
      `UPDATE referral_candidates SET state = 'accepted', decided_by = $2, decided_at = CURRENT_TIMESTAMP, accepted_profile_id = $3
        WHERE id = $1`, [cand.id, req.user.id, profileId]);
    return { status: 200, body: { ok: true, profileId }, origin: cand.origin };
  });
  if (out.status === 200) {
    await audit(req, 'REFERRAL_CANDIDATE_ACCEPTED', id, {
      origin: out.origin, profileId: out.body.profileId, linked: !!body.linkToProfileId, together });
  }
  return out;
}

router.post('/api/referrals/candidates/:id/accept', manage, safe(async (req, res) => {
  const body = req.body || {};
  if (body.verified !== true) {
    return invalid(res, [{ field: 'verified', message: 'Confirm you have checked the source before accepting.' }]);
  }
  const out = await acceptCandidate(req, req.params.id, body);
  res.status(out.status).json(out.body);
}));

/**
 * Accept several at once: { verified: true, items: [{ id, contentHash }] }.
 * Each is its own save, so one that cannot go in does not hold back the rest,
 * and a possible duplicate stays in Review for a person to compare. Looking
 * down a list is not checking each detail, so these are not marked verified.
 */
router.post('/api/referrals/candidates/accept-many', manage, safe(async (req, res) => {
  const { verified, items } = req.body || {};
  if (verified !== true) {
    return invalid(res, [{ field: 'verified', message: 'Confirm these are business contacts before adding them.' }]);
  }
  if (!Array.isArray(items) || !items.length || items.length > 300) {
    return invalid(res, [{ field: 'items', message: 'Choose between 1 and 300 contacts.' }]);
  }
  const result = { accepted: 0, left: {} };
  for (const item of items) {
    const out = await acceptCandidate(req, item?.id, { contentHash: item?.contentHash }, { together: true });
    if (out.status === 200) result.accepted += 1;
    else result.left[out.body.error] = (result.left[out.body.error] || 0) + 1;
  }
  res.json(result);
}));

/** Rejecting erases the details: often this is somebody who should not be here. */
router.post('/api/referrals/candidates/:id/reject', manage, safe(async (req, res) => {
  const out = await inTransaction(async (c) => {
    const cand = await lockCandidate(c, req, req.params.id);
    if (!cand) return 404;
    if (cand.state !== 'pending') return 409;
    if (changedSince(cand, req.body)) return 'changed';
    await forgetSites(c, req, [cand.proposed.website]);
    await c.query(
      `UPDATE referral_candidates SET state = 'rejected', decided_by = $2, decided_at = CURRENT_TIMESTAMP, ${ERASE}
        WHERE id = $1`, [cand.id, req.user.id]);
    return 200;
  });
  if (out === 404) return notFound(res);
  if (out === 'changed') return res.status(409).json(CHANGED);
  if (out === 409) return res.status(409).json({ error: 'already_decided', message: 'This one has already been decided.' });
  await audit(req, 'REFERRAL_CANDIDATE_REJECTED', req.params.id);
  res.json({ ok: true });
}));

/**
 * Referrers named on the portal's own waitlist → review queue. Read-only on
 * the waitlist, and held to its own owner/admin rule. The queue keeps no
 * waitlist row, area or date, so a contact cannot be traced to a client.
 */
router.post('/api/referrals/waitlist-referrers', requireRole('owner', 'admin'), manage, safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT contact_name, contact_email, referrer_name, referrer_company, referrer_email FROM waitlist_entries
      WHERE organisation_id IS NOT DISTINCT FROM $1 AND deleted_at IS NULL ORDER BY created_at DESC`, [orgOf(req)]);
  const { proposals, left } = model.referrersFromWaitlist(rows);
  const result = { rows: rows.length, queued: 0, alreadySeen: 0, left };
  for (const proposed of proposals) {
    result[await queueCandidate(req, {
      origin: 'waitlist', proposed, sourceLabel: 'Portal waitlist', sourceDate: model.today(), sourceQuality: 'practice_system',
      notes: ['The waitlist does not record what this person does. Check their role, and that they are not family of a client.'],
    })] += 1;
  }
  await audit(req, 'REFERRAL_WAITLIST_READ', null, result);
  res.json(result);
}));

/**
 * Plan managers Invoicing already sends to → review queue. Read-only on
 * Invoicing, and held to its own permission. Only the plan-manager type is
 * read: the other payers are clients, nominees or unknown. A plan manager
 * already raised from Splose is the same one, so it is not raised twice.
 */
router.post('/api/referrals/plan-managers', requirePermission('manage_billing'), manage, safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.id, b.name, b.email, EXISTS (
              SELECT 1 FROM referral_candidates c WHERE c.organisation_id IS NOT DISTINCT FROM $1 AND c.origin = 'splose'
                 AND c.dedupe_key = ANY (SELECT 'ref:' || x FROM unnest(b.splose_contact_ids) x)) AS from_splose
       FROM billing_payers b WHERE b.organisation_id = $1 AND b.payer_type = 'PLAN_MANAGER' AND NOT b.archived ORDER BY b.name`, [orgOf(req)]);
  const result = { rows: rows.length, queued: 0, updated: 0, alreadySeen: 0, unusable: 0 };
  for (const b of rows) {
    if (b.from_splose) { result.alreadySeen += 1; continue; }
    const proposed = model.proposalFromPlanManager(b);
    if (!proposed) { result.unusable += 1; continue; }
    result[await queueCandidate(req, {
      origin: 'payer_directory', proposed, sourceRef: b.id, sourceDate: model.today(),
      sourceLabel: 'Plan managers in Invoicing', sourceQuality: 'practice_system',
      notes: ['The email is where invoices go. It may not be the person to talk to about referrals.'],
    })] += 1;
  }
  await audit(req, 'REFERRAL_PLAN_MANAGERS_READ', null, result);
  res.json(result);
}));

/**
 * Staff-supplied list → review queue. The browser sends only the columns in
 * IMPORT_FIELDS; anything else here is refused outright rather than ignored,
 * so a participant column cannot arrive and be silently dropped after the fact.
 */
router.post('/api/referrals/import', manage, safe(async (req, res) => {
  const { kind, rows, source_label: label, source_date: date } = req.body || {};
  if (!['waitlist', 'list'].includes(kind)) return invalid(res, [{ field: 'kind', message: 'Choose what this list is.' }]);
  const sourceLabel = model.text(label, 200);
  const sourceDate = model.isoDate(date);
  if (!sourceLabel) return invalid(res, [{ field: 'source_label', message: 'Say where this list came from.' }]);
  if (!sourceDate || sourceDate > model.today()) return invalid(res, [{ field: 'source_date', message: 'Give the date of the list.' }]);
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) {
    return invalid(res, [{ field: 'rows', message: 'Import between 1 and 200 rows at a time.' }]);
  }
  for (const r of rows) {
    const extra = r && typeof r === 'object' && !Array.isArray(r) ? Object.keys(r).find((k) => !model.IMPORT_FIELDS.includes(k)) : 'row';
    if (extra) return invalid(res, [{ field: 'rows', message: 'The list has a column that is not a business contact field. Nothing was imported.' }]);
  }
  const origin = kind === 'waitlist' ? 'waitlist_import' : 'list_import';
  const result = { queued: 0, alreadySeen: 0, skipped: {} };
  for (const row of rows) {
    const { proposed, skip } = model.proposalFromRow(row, kind === 'waitlist' ? 'waitlist' : 'prospect');
    if (skip) { result.skipped[skip] = (result.skipped[skip] || 0) + 1; continue; }
    result[await queueCandidate(req, {
      origin, proposed, sourceLabel, sourceQuality: 'staff_list',
      sourceDate: model.isoDate(row.reached_out_on) || sourceDate,
      notes: ['From a staff-supplied list. Office, coverage and OT are not known until somebody checks.'],
    })] += 1;
  }
  await audit(req, 'REFERRAL_LIST_IMPORTED', null, { kind, rows: rows.length, ...result });
  res.json(result);
}));

// ═════════════════════════════════════════════════════════════════════════════
//  CHROME BUTTON
// ═════════════════════════════════════════════════════════════════════════════

/**
 * The Chrome extension, pointed at this portal and no other. It holds no key:
 * it saves through the person's own signed-in portal page, so every rule in
 * this file still decides.
 */
router.get('/api/referrals/chrome-button.zip', manage, safe(async (req, res) => {
  const zip = await require('./referral-extension/build').buildZip();
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="save-to-opal.zip"', 'Cache-Control': 'no-store' });
  res.send(zip);
}));

// ═════════════════════════════════════════════════════════════════════════════
//  DISCOVERY
// ═════════════════════════════════════════════════════════════════════════════

const STUCK_MINUTES = 30;

router.get('/api/referrals/discovery/runs', discover, safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT id, brief, report, started_at, finished_at,
            CASE WHEN status = 'running' AND started_at < NOW() - INTERVAL '${STUCK_MINUTES} minutes'
                 THEN 'failed' ELSE status END AS status
       FROM referral_discovery_runs WHERE organisation_id IS NOT DISTINCT FROM $1
      ORDER BY started_at DESC LIMIT 20`, [orgOf(req)]);
  res.json({ runs: rows, capabilities: discovery.capabilities() });
}));

async function executeRun(req, runId, brief) {
  try {
    const { candidates, report } = await discovery.runDiscovery({ brief, userId: req.user.id, organisationId: orgOf(req) });
    report.queued = 0;
    report.updated = 0;
    report.alreadySeen = 0;
    for (const c of candidates) {
      try {
        report[await queueCandidate(req, { ...c, origin: 'discovery', runId })] += 1;
      } catch (e) {
        // One find that cannot be saved must not lose the ones after it.
        log.error('referral find not saved', { error: e.message, runId });
        report.skipped.push(c.fromPlaces ? { site: null, source: 'places', reason: 'could_not_save' } : { site: model.hostOf(c.proposed.website), reason: 'could_not_save' });
      }
    }
    await inTransaction(async (c) => {
      // A website erased while this was running is gone from the saved brief;
      // the report must not write it back.
      const { rows } = await c.query('SELECT brief FROM referral_discovery_runs WHERE id = $1 FOR UPDATE', [runId]);
      const left = new Set((rows[0]?.brief?.websites || []).map((w) => model.hostOf(w)));
      const erased = new Set(brief.websites.map((w) => model.hostOf(w)).filter((h) => !left.has(h)));
      // Nor may a typed address that turned out to lead to an erased website.
      const { rows: gone } = await c.query(
        `SELECT dedupe_key FROM referral_candidates WHERE organisation_id IS NOT DISTINCT FROM $1 AND origin = 'discovery'
            AND source_label = 'Details removed'`, [orgOf(req)]);
      for (const g of gone) erased.add(g.dedupe_key.replace(/^web:/, '').split('/')[0]);
      for (const d of report.redirects || []) if (erased.has(d.to)) erased.add(d.from);
      const kept = withoutSites(rows[0]?.brief, storable(report), erased);
      await c.query("UPDATE referral_discovery_runs SET status = 'completed', brief = $3, report = $2, finished_at = CURRENT_TIMESTAMP WHERE id = $1",
        [runId, JSON.stringify(kept.report), JSON.stringify(kept.brief)]);
    });
  } catch (e) {
    log.error('referral discovery failed', { error: e.message, runId });
    await pool.query(
      "UPDATE referral_discovery_runs SET status = 'failed', finished_at = CURRENT_TIMESTAMP WHERE id = $1", [runId]).catch(() => {});
  }
}

router.post('/api/referrals/discovery/runs', discover, safe(async (req, res) => {
  const { value: brief, errors } = discovery.cleanBrief(req.body || {});
  if (errors.length) return invalid(res, errors.map((message) => ({ field: 'brief', message })));
  const caps = Object.fromEntries(discovery.capabilities().map((c) => [c.key, c]));
  if (!caps.website_reader.available) {
    return res.status(503).json({ error: 'discovery_unavailable', message: `Discovery is switched off here. Needed: ${caps.website_reader.needs}` });
  }
  if (!brief.websites.length && !caps.places_search.available) {
    return res.status(503).json({ error: 'search_unavailable',
      message: 'Add at least one website to read. Searching for new websites is not set up here.', needs: caps.places_search.needs });
  }
  // One at a time per practice: decided inside the insert, under a lock, so
  // two clicks cannot both see "nothing running".
  const run = await inTransaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('referral_discovery'), hashtext($1))", [orgOf(req) || '']);
    const { rows } = await c.query(
      `INSERT INTO referral_discovery_runs (organisation_id, brief, started_by)
       SELECT $1::uuid, $2::jsonb, $3::uuid WHERE NOT EXISTS (
         SELECT 1 FROM referral_discovery_runs WHERE organisation_id IS NOT DISTINCT FROM $1::uuid
            AND status = 'running' AND started_at > NOW() - INTERVAL '${STUCK_MINUTES} minutes')
       RETURNING id`, [orgOf(req), JSON.stringify(brief), req.user.id]);
    return rows[0];
  });
  if (!run) return res.status(409).json({ error: 'already_running', message: 'A discovery run is already under way.' });
  await audit(req, 'REFERRAL_DISCOVERY_STARTED', run.id, { regions: brief.regions, avenue: brief.avenue, websites: brief.websites.length });
  res.status(202).json({ runId: run.id });
  router._lastRun = executeRun(req, run.id, brief);
}));

// ═════════════════════════════════════════════════════════════════════════════
//  RESTRICTED — owner only, computed on request, never stored
// ═════════════════════════════════════════════════════════════════════════════

router.use('/api/referrals/restricted', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/api/referrals/restricted/zones', safe(async (req, res) => {
  const { rows } = await pool.query(
    'SELECT locality, region FROM referral_locality_regions WHERE organisation_id IS NOT DISTINCT FROM $1 ORDER BY locality', [orgOf(req)]);
  const zones = await spl.servedZones(new Map(rows.map((r) => [r.locality, r.region])));
  await audit(req, 'REFERRAL_SERVED_ZONES_VIEWED');
  res.json({ ...zones, assigned: rows });
}));

/** The Owner says which region a locality belongs to. Nothing is guessed. */
router.put('/api/referrals/restricted/localities', safe(async (req, res) => {
  const locality = normName(req.body?.locality).slice(0, 100);
  const region = req.body?.region || null;
  if (!locality) return invalid(res, [{ field: 'locality', message: 'Name the locality.' }]);
  if (region && !model.REGION_KEYS.includes(region)) return invalid(res, [{ field: 'region', message: 'Unknown region.' }]);
  await inTransaction(async (c) => {
    await c.query('DELETE FROM referral_locality_regions WHERE organisation_id IS NOT DISTINCT FROM $1 AND locality = $2', [orgOf(req), locality]);
    if (region) {
      await c.query('INSERT INTO referral_locality_regions (organisation_id, locality, region, approved_by) VALUES ($1,$2,$3,$4)',
        [orgOf(req), locality, region, req.user.id]);
    }
  });
  await audit(req, 'REFERRAL_LOCALITY_ASSIGNED', null, { region });
  res.json({ ok: true });
}));

router.post('/api/referrals/restricted/splose-contacts', safe(async (req, res) => {
  const { complete, proposals, withheld } = await spl.businessContacts();
  const result = { complete, withheld, queued: 0, updated: 0, alreadySeen: 0 };
  for (const p of proposals) {
    result[await queueCandidate(req, {
      origin: 'splose', proposed: p.proposed, sourceRef: p.ref, sourceDate: model.today(),
      sourceLabel: 'Splose contact', sourceQuality: 'practice_system',
      notes: ['Splose holds this contact’s type, not what they do for a client. Check their role.'],
    })] += 1;
  }
  // The Splose contact says more than the same plan manager waiting from Invoicing.
  await pool.query(
    `DELETE FROM referral_candidates c USING billing_payers b
      WHERE c.organisation_id IS NOT DISTINCT FROM $1 AND c.origin = 'payer_directory' AND c.state = 'pending'
        AND b.organisation_id = c.organisation_id AND c.source_ref = b.id::text AND b.splose_contact_ids && $2::text[]`,
    [orgOf(req), proposals.map((p) => p.ref)]);
  await audit(req, 'REFERRAL_SPLOSE_CONTACTS_READ', null, result);
  res.json(result);
}));

router.get('/api/referrals/restricted/signals', safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT DISTINCT p.id, p.name, s.source_ref FROM referral_profiles p
       JOIN referral_profile_sources s ON s.profile_id = p.id AND s.origin = 'splose' AND s.source_ref IS NOT NULL
      WHERE p.organisation_id IS NOT DISTINCT FROM $1 AND p.archived_at IS NULL ORDER BY p.name`, [orgOf(req)]);
  if (!rows.length) return res.json({ complete: true, thresholdDays: spl.DORMANT_DAYS, checkedAt: null, profiles: [] });
  const { signals, ...info } = await spl.relationshipSignals(rows.map((r) => r.source_ref));
  await audit(req, 'REFERRAL_SIGNALS_VIEWED', null, { profiles: rows.length });
  // A profile can carry two Splose contacts; any yes is a yes, any unknown beats a no.
  const either = (a, b) => (a === true || b === true ? true : a === null || b === null ? null : false);
  const merged = new Map();
  for (const r of rows) {
    const s = signals.get(String(r.source_ref));
    const m = merged.get(r.id);
    merged.set(r.id, m ? { ...m, openCase: either(m.openCase, s.openCase), reviewPrompt: either(m.reviewPrompt, s.reviewPrompt) }
      : { id: r.id, name: r.name, ...s });
  }
  res.json({ ...info, profiles: [...merged.values()] });
}));

// ═════════════════════════════════════════════════════════════════════════════
//  DELEGATION — by role, so the power to grant is never itself granted
// ═════════════════════════════════════════════════════════════════════════════

router.get('/api/referrals/permissions', ownerOnly, safe(async (req, res) => {
  // Administrators, and anybody else still carrying a grant so it can be removed.
  const { rows } = await pool.query(
    `SELECT id, name, email, role, permissions FROM users
      WHERE organisation_id IS NOT DISTINCT FROM $1 AND is_active = TRUE AND role <> 'owner'
        AND (role = $2 OR permissions ?| $3::text[]) ORDER BY name`, [orgOf(req), REFERRAL_DELEGABLE_ROLE, REFERRAL_PERMISSIONS]);
  res.json({
    available: REFERRAL_PERMISSIONS, labels: REFERRAL_PERMISSION_LABELS,
    users: rows.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, delegable: u.role === REFERRAL_DELEGABLE_ROLE,
      granted: (Array.isArray(u.permissions) ? u.permissions : []).filter((p) => REFERRAL_PERMISSIONS.includes(p)) })),
  });
}));

router.put('/api/referrals/permissions/:userId', ownerOnly, safe(async (req, res) => {
  const requested = [...new Set(Array.isArray(req.body?.permissions) ? req.body.permissions : [])];
  if (requested.some((p) => !REFERRAL_PERMISSIONS.includes(p))) {
    return invalid(res, [{ field: 'permissions', message: 'Unknown permission.' }]);
  }
  if (requested.length && !requested.includes('referrals.view')) {
    return invalid(res, [{ field: 'permissions', message: 'Editing or discovery needs “See the referral program” as well.' }]);
  }
  if (!isUuid(req.params.userId)) return notFound(res);
  const { rows } = await pool.query(
    'SELECT id, role, permissions FROM users WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2', [req.params.userId, orgOf(req)]);
  if (!rows[0]) return notFound(res);
  // Taking access away is always allowed, whatever the person's role is now.
  if (requested.length && rows[0].role !== REFERRAL_DELEGABLE_ROLE) {
    return res.status(409).json({ error: 'role_not_delegable', message: 'The referral program can only be given to an administrator.' });
  }
  // This endpoint owns referrals.* and nothing else on the row.
  const existing = Array.isArray(rows[0].permissions) ? rows[0].permissions : [];
  await pool.query('UPDATE users SET permissions = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
    [rows[0].id, JSON.stringify([...existing.filter((p) => !REFERRAL_PERMISSIONS.includes(p)), ...requested])]);
  await audit(req, 'REFERRAL_ACCESS_CHANGED', rows[0].id, {
    granted: requested, revoked: existing.filter((p) => REFERRAL_PERMISSIONS.includes(p) && !requested.includes(p)) });
  res.json({ ok: true, permissions: requested });
}));

module.exports = router;
