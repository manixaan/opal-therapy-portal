'use strict';

/**
 * MANUAL ONBOARDING — the paperwork was handled outside the portal.
 *
 *   start (Start onboarding → "Documents already collected")
 *     → the account is created, inactive and without a password; NO invitation
 *     → returned documents are uploaded, read, sorted and checked by the same
 *       machinery as the paper pack (onboarding-returns-routes.js)
 *     → the checklist says what is in, what needs a look and what is missing,
 *       from the same document list and employment-type rules
 *     → the OWNER approves the invitation in Users & Roles — only then is an
 *       invitation created and sent
 *     → what was supplied on paper is already ticked off in the starter's own
 *       onboarding, and stays in step with later uploads
 *
 * THE HOLD. A manual record that has not been released is "held": nothing may
 * give its account a way in. lifecycle.releaseAssignment is the one place an
 * invitation is born and refuses a held record without the Owner's approval;
 * the temporary-password and Users & Roles account routes refuse it too.
 */

const odb = require('./onboarding-db');
const pdb = require('./onboarding-pack-db');
const log = require('./logger').createLogger('onboarding-manual');

const CLOSED = ['cancelled', 'archived'];
const HELD_MESSAGE = 'This person\'s invitation is on hold. The practice owner approves it in Settings → Users & Roles; until then the account cannot be used.';
const HELD_BODY = Object.freeze({ error: HELD_MESSAGE, code: 'invite_on_hold' });

const isManual = (a) => !!a && a.entry_mode === 'manual';
const isHeld = (a) => isManual(a) && !a.released_at && !CLOSED.includes(a.status);

/** Pack item → the portal requirements it answers. Items not listed answer the requirement of their own code. */
const ITEM_REQUIREMENTS = Object.freeze({
  PACK_CONTRACT: ['REQ_CONTRACT'],
  PACK_SUPER_CHOICE: ['REQ_SUPER_SETUP'],
  PACK_NEW_EMPLOYEE_DETAILS: ['REQ_PERSONAL_DETAILS', 'REQ_EMERGENCY_CONTACT', 'REQ_BANK_DETAILS'],
  PACK_POLICE_CHECK: ['REQ_POLICE_CHECK'],
});
function requirementsFor(item) {
  if (ITEM_REQUIREMENTS[item.code]) return ITEM_REQUIREMENTS[item.code];
  if (item.requirement_code) return [item.requirement_code];
  return /^REQ_/.test(item.code) ? [item.code] : [];
}

/** Requirements the portal would ask for that the paper pack has no slot for. */
const EXTRA_SLOTS = Object.freeze(['REQ_QUALIFICATION', 'REQ_PII', 'REQ_VEHICLE']);
const OTHER_SLOT = 'MANUAL_OTHER';

/** The manual record's additional slots, from the same package and facts as everything else. */
function extraItems(versionContent, facts) {
  const { applied } = require('./onboarding-engine').selectApplicable(versionContent || {}, facts || {});
  const items = applied.filter((r) => EXTRA_SLOTS.includes(r.template_code)).map((r, i) => ({
    code: r.template_code, title: r.title, description: r.summary || null, section: 'personal_details',
    sends: false, returns: true, verifies: true, required: r.mandatory !== false,
    requirementCode: r.template_code, phase: 'documentation', itemKind: 'document', sortOrder: 200 + i,
  }));
  items.push({
    code: OTHER_SLOT, title: 'Anything else supplied', description: 'Any other document worth keeping on their file.', section: 'personal_details',
    sends: false, returns: true, verifies: false, required: false,
    requirementCode: null, phase: 'documentation', itemKind: 'document', sortOrder: 290,
  });
  return items;
}

/** An ordinary team invitation still open for this address would be a way round the hold. */
async function openTeamInvite(emailAddr) {
  const { rows } = await odb.pool.query(
    `SELECT 1 FROM user_invites WHERE LOWER(email) = LOWER($1) AND status = 'pending' AND onboarding_assignment_id IS NULL
        AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [emailAddr]);
  return rows.length > 0;
}

/**
 * Set a new manual record up: the inactive account, the document list for this
 * person's employment type and role, and the internal setup tasks. Sends nothing.
 */
async function prepare(assignment) {
  await require('./onboarding-pack-routes')._internals.preparePack(assignment);
  const version = await odb.getPackageVersion(assignment.package_version_id);
  const extra = extraItems(version ? version.content : {}, assignment.facts || {});
  await pdb.insertDefaults(assignment.organisation_id, assignment.id, extra);
  // An account adopted from an earlier, abandoned onboarding may still be usable: not while held.
  await odb.withTransaction(async (q) => {
    await require('./onboarding-account-guard').assertOwnPreEmployee(q, assignment, assignment.user_id, { lock: true });
    await q.query(`UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1 AND role = 'pre_employee'`, [assignment.user_id]);
    // …and a link left over from that earlier onboarding stops working.
    await q.query(`UPDATE user_invites SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
                    WHERE LOWER(email) = LOWER($1) AND status = 'pending' AND onboarding_assignment_id IS NOT NULL`,
    [assignment.applicant_email]);
    await q.query(`DELETE FROM sessions WHERE sess->>'userId' = $1`, [String(assignment.user_id)]);
  });
}

const SATISFIED = new Set(['verified', 'complete', 'not_applicable']);
const SUPPLIED = new Set(['submitted', 'awaiting_verification']);

/**
 * Pure: the checklist. Every document expected back is in exactly one place —
 * complete, needs a look, or missing (required) / optional.
 */
function summarise(items, requirements = []) {
  const byCode = new Map(requirements.map((r) => [r.template_code, r]));
  const out = { required: 0, complete: 0, received: 0, missing: [], toCheck: [], optionalMissing: [], suppliedInPortal: [] };
  for (const i of items) {
    if (i.phase !== 'documentation' || i.status !== 'included' || !i.employee_returns) continue;
    if (i.verification_status === 'not_applicable') continue;
    if (i.required) out.required += 1;
    if (i.returned_at) out.received += 1;
    if (i.verification_status === 'verified') { if (i.required) out.complete += 1; continue; }
    // Supplied by the starter in the portal since the invitation: not missing.
    const reqs = requirementsFor(i).map((c) => byCode.get(c)).filter(Boolean);
    if (!i.returned_at && reqs.length && reqs.every((r) => r.waived === true || SATISFIED.has(r.status) || SUPPLIED.has(r.status))) {
      const settled = reqs.every((r) => r.waived === true || SATISFIED.has(r.status));
      out.suppliedInPortal.push({ id: i.id, title: i.title, settled });
      if (i.required && settled) out.complete += 1;
      continue;
    }
    const row = { id: i.id, code: i.code, title: i.title };
    if (i.returned_at) out.toCheck.push(row);
    else if (i.required) out.missing.push(row);
    else if (i.code !== OTHER_SLOT) out.optionalMissing.push(row);
  }
  out.ready = !out.missing.length && !out.toCheck.length;
  return out;
}

async function summaryFor(assignment) {
  const [items, requirements] = await Promise.all([pdb.listItems(assignment.id), odb.listRequirements(assignment.id)]);
  return summarise(items, requirements);
}

/** Files uploaded but not yet placed against a document in the list. */
async function unplacedCount(assignmentId) {
  const { rows } = await odb.pool.query(
    `SELECT COUNT(*)::int AS n FROM onboarding_returned_documents WHERE assignment_id = $1 AND status = 'active' AND pack_item_id IS NULL`, [assignmentId]);
  return rows[0].n;
}

/** What the record screen and the board need. Null for a guided record. */
async function stateFor(assignment) {
  if (!isManual(assignment)) return null;
  return {
    held: isHeld(assignment), approvedAt: assignment.invite_approved_at || null,
    unplaced: await unplacedCount(assignment.id), ...(await summaryFor(assignment)),
  };
}

/** The account's held manual record in this organisation, or null. */
async function heldForUser(userId, organisationId) {
  const { rows } = await odb.pool.query(
    `SELECT id FROM onboarding_assignments
      WHERE user_id = $1 AND organisation_id IS NOT DISTINCT FROM $2 AND entry_mode = 'manual'
        AND released_at IS NULL AND status <> ALL($3::text[]) ORDER BY created_at DESC LIMIT 1`,
    [userId, organisationId || null, CLOSED]);
  return rows[0] ? odb.getAssignment(organisationId || null, rows[0].id) : null;
}

/** user id → what Users & Roles shows for an invitation on hold. */
async function holdsForOrg(organisationId) {
  const { rows } = await odb.pool.query(
    `SELECT id, user_id, status, entry_mode, released_at, proposed_role, job_title, employment_type, start_date
       FROM onboarding_assignments
      WHERE organisation_id IS NOT DISTINCT FROM $1 AND entry_mode = 'manual' AND released_at IS NULL
        AND user_id IS NOT NULL AND status <> ALL($2::text[])`,
    [organisationId || null, CLOSED]);
  const out = new Map();
  for (const a of rows) {
    const s = await stateFor(a);
    out.set(a.user_id, {
      assignmentId: a.id, role: a.proposed_role, roleTitle: a.job_title, employmentType: a.employment_type, startDate: a.start_date,
      required: s.required, complete: s.complete, unplaced: s.unplaced, ready: s.ready && !s.unplaced,
      missing: s.missing.map((m) => m.title), toCheck: s.toCheck.map((m) => m.title),
    });
  }
  return out;
}

/**
 * Keep the starter's own list in step with the paper: a verified document
 * completes its requirement, one received and not yet checked is "with us", so
 * nobody is asked again for what they already handed over. If the paper is
 * later rejected or taken out, the item goes back to the starter. Only rows
 * this function set (data.fromPack) are ever taken back; what the starter or
 * a reviewer did in the portal stands.
 */
async function syncRequirements(assignment) {
  if (!isManual(assignment) || !assignment.released_at || !assignment.user_id) return 0;
  if ([...CLOSED, 'completed'].includes(assignment.status)) return 0;
  const userId = assignment.user_id;
  const [items, requirements, personal, payroll] = await Promise.all([
    pdb.listItems(assignment.id), odb.listRequirements(assignment.id),
    odb.getPersonalDetails(userId), odb.getPayrollProfileMasked(userId),
  ]);
  // A form is only "done" when the portal really holds what the form asks for.
  const has = {
    REQ_PERSONAL_DETAILS: !!(personal && personal.legal_first_name && personal.surname && personal.date_of_birth),
    REQ_EMERGENCY_CONTACT: !!(personal && personal.emergency_name && personal.emergency_phone),
    REQ_BANK_DETAILS: !!(payroll && ['provided', 'verified'].includes(payroll.bank_status)),
    REQ_SUPER_SETUP: !!(payroll && payroll.super_status && payroll.super_status !== 'not_started'),
  };
  const target = new Map();
  for (const i of items) {
    if (i.status !== 'included' || !i.employee_returns) continue;
    const codes = requirementsFor(i);
    for (const code of codes) {
      let t = null;
      if (i.verification_status === 'verified') {
        t = has[code] === false ? null : 'complete';
        if (code === 'REQ_BANK_DETAILS' && t && payroll.bank_status !== 'verified') t = 'awaiting_verification';
      } else if (i.verification_status === 'not_applicable') t = codes.length === 1 ? 'not_applicable' : null;
      else if (i.returned_at && i.verification_status !== 'rejected') t = 'awaiting_verification';
      target.set(code, t);
    }
  }
  let changed = 0;
  await odb.withTransaction(async (q) => {
    for (const r of requirements) {
      if (!target.has(r.template_code)) continue;
      const t = target.get(r.template_code);
      const ours = !!(r.data && r.data.fromPack === true);
      if (t === r.status || r.waived === true) continue;
      if (SATISFIED.has(r.status) && !ours) continue;       // settled in the portal
      if (r.status === 'verified') continue;                // a reviewer's own decision
      if (t === null && !(ours && r.status !== 'correction_required')) continue;
      if (t === 'awaiting_verification' && !ours && !['not_started', 'in_progress'].includes(r.status)) continue;
      if (t === 'awaiting_verification' && r.status === 'correction_required') continue;
      const next = t || 'not_started';
      const { rowCount } = await q.query(
        `UPDATE onboarding_requirements
            SET status = $2::text,
                data = CASE WHEN $3::boolean THEN COALESCE(data, '{}'::jsonb) || '{"fromPack": true}'::jsonb ELSE COALESCE(data, '{}'::jsonb) - 'fromPack' END,
                submitted_at = CASE WHEN $3::boolean THEN COALESCE(submitted_at, NOW()) ELSE NULL END,
                completed_at = CASE WHEN $2::text IN ('complete', 'not_applicable') THEN COALESCE(completed_at, NOW()) ELSE NULL END,
                credential_id = COALESCE(credential_id, (SELECT c.id FROM credentials c
                   WHERE $3::boolean AND c.user_id = $4 AND c.credential_type = onboarding_requirements.snapshot->>'credential_type'
                   ORDER BY c.created_at DESC LIMIT 1)),
                updated_at = NOW()
          WHERE id = $1 AND status = $5::text`,
        [r.id, next, t !== null, userId, r.status]);
      changed += rowCount;
    }
    if (changed) await odb.recomputeAssignment(q, assignment.id);
  });
  if (changed) log.info('requirements brought in step with the returned documents', { assignmentId: assignment.id, changed });
  return changed;
}

/**
 * What the starter sees as "Documents on file". Only files placed against a
 * document in the list: an unplaced upload may not be theirs at all.
 */
async function filesForEmployee(assignment) {
  if (!isManual(assignment)) return [];
  const { rows } = await odb.pool.query(
    `SELECT d.id, d.file_name, d.file_mime, d.file_size_bytes, d.uploaded_at, i.title, i.verification_status
       FROM onboarding_returned_documents d
       JOIN onboarding_pack_items i ON i.id = d.pack_item_id AND i.assignment_id = d.assignment_id
      WHERE d.assignment_id = $1 AND d.status = 'active'
      ORDER BY i.sort_order, d.uploaded_at`, [assignment.id]);
  return rows.map((d) => ({
    id: d.id, title: d.title, fileName: d.file_name, size: d.file_size_bytes, uploadedAt: d.uploaded_at,
    status: d.verification_status === 'verified' ? 'checked' : 'received',
    previewKind: d.file_mime === 'application/pdf' ? 'pdf' : String(d.file_mime || '').includes('wordprocessingml') ? 'docx' : null,
    url: `/api/onboarding/me/files/${d.id}`,
  }));
}

/** One of those files, by the same rule. Null when it is not theirs to see. */
async function fileForEmployee(assignment, id) {
  if (!isManual(assignment)) return null;
  const doc = await require('./onboarding-workflow-db').getReturnedDocument(assignment.id, id);
  return doc && doc.status === 'active' && doc.pack_item_id ? doc : null;
}

module.exports = {
  HELD_BODY, OTHER_SLOT, isManual, isHeld, requirementsFor, extraItems, openTeamInvite, prepare, summarise, stateFor,
  heldForUser, holdsForOrg, syncRequirements, filesForEmployee, fileForEmployee,
};
