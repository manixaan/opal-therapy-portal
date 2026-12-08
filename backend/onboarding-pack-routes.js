'use strict';

/**
 * PHASE 2 — routes for the per-employee document pack.
 *
 *   pack           GET  /api/onboarding/journey/records/:id/pack
 *   prepare        POST …/pack/prepare            derive the defaults (idempotent)
 *   items          POST …/pack/items              add a document
 *                  PATCH …/pack/items/:itemId     rename / flags
 *                  POST …/pack/items/:itemId/remove | restore
 *                  POST …/pack/items/:itemId/file  replace the file (this person only)
 *                  DELETE …/pack/items/:itemId/file back to the library copy
 *                  GET  …/pack/items/:itemId/preview | download
 *                  POST …/pack/reorder
 *   zip            GET  …/pack/zip                the ZIP as it would go out
 *   email          PUT  …/pack/email  ·  POST …/pack/email/reset
 *                  POST …/pack/email/draft        build the ZIP, create the Outlook draft
 *                  POST …/pack/mark-sent  ·  POST …/pack/unmark-sent
 *
 * THE INDIVIDUAL DOCUMENTS ARE THE SOURCE OF TRUTH. The ZIP is built when
 * the email is prepared, stored through 038's starter-pack table for the
 * record, and rebuilt from the items whenever they change.
 */

const express = require('express');
const { contentDisposition } = require('./content-disposition');
const router = express.Router();

const odb = require('./onboarding-db');
const wdb = require('./onboarding-workflow-db');
const pdb = require('./onboarding-pack-db');
const pack = require('./onboarding-pack');
const { PACK_SECTIONS } = pack;
const placeholderPdf = require('./onboarding-placeholder-pdf');
const packEmail = require('./onboarding-pack-email');
const graphMail = require('./graph-mail');
const emailLayout = require('./onboarding-email-layout');
const { auditOnboarding } = require('./onboarding-audit');
const { requireAuth, requirePermission, hasPermission } = require('./permissions');
const log = require('./logger').createLogger('onboarding-pack');

const orgOf = (req) => req.user?.organisation_id || null;
const { isUuid, str } = odb;

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log.error('pack route error', { error: err, path: req.path });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});
const notFound = (res) => res.status(404).json({ error: 'Not found' });
const noStore = (res) => res.set('Cache-Control', 'no-store');

async function loadRecord(req) {
  if (!isUuid(req.params.id)) return null;
  return odb.getAssignment(orgOf(req), req.params.id);
}
async function orgName(orgId) {
  try {
    const { rows } = await odb.pool.query('SELECT name FROM organisations WHERE id = $1', [orgId]);
    return rows[0]?.name || 'Opal Therapy';
  } catch (_) { return 'Opal Therapy'; }
}

/** Phase 1 must be settled before the pack exists. */
async function phase1Settled(assignment) {
  const jdb = require('./onboarding-journey-db');
  const offer = await jdb.getCurrentOffer(assignment.id);
  return !!offer && ['accepted', 'not_required'].includes(offer.status);
}

const induction = require('./onboarding-induction');

/** The two packs, one machine. Everything phase-specific lives here. */
const PHASES = {
  documentation: {
    key: 'documentation', prefix: 'pack', dispatchKind: 'onboarding_pack', email: packEmail,
    cols: { prepared: 'pack_prepared_at', subject: 'pack_email_subject', body: 'pack_email_body', draftId: 'pack_email_draft_id', webLink: 'pack_email_web_link', draftedAt: 'pack_email_drafted_at', draftedBy: 'pack_email_drafted_by', sentAt: 'starter_pack_sent_at', sentTo: 'starter_pack_sent_to', sentBy: 'pack_sent_by', dueAt: 'pack_due_at' },
    zipName: 'Onboarding Documentation Pack', auditPrefix: 'pack',
    editable: (a) => ['created', 'starter_pack_ready'].includes(a.status),
    sentLabel: 'Onboarding Documents Sent',
  },
  induction: {
    key: 'induction', prefix: 'induction', dispatchKind: 'induction_pack', email: induction,
    cols: { prepared: 'induction_pack_prepared_at', subject: 'induction_email_subject', body: 'induction_email_body', draftId: 'induction_email_draft_id', webLink: 'induction_email_web_link', draftedAt: 'induction_email_drafted_at', draftedBy: 'induction_email_drafted_by', sentAt: 'induction_sent_at', sentTo: null, sentBy: 'induction_sent_by', dueAt: 'induction_due_at' },
    zipName: 'Internal Induction Pack', auditPrefix: 'induction',
    editable: (a) => !a.induction_sent_at && !['cancelled', 'archived', 'completed'].includes(a.status),
    sentLabel: 'Internal Induction Sent',
  },
};

/** The pack is editable until it has been marked sent. */
const packEditable = (a, phase = 'documentation') => PHASES[phase].editable(a);

// ── Shaping ─────────────────────────────────────────────────────────────────

function itemRow(row, assignmentId, attachments = []) {
  const file = pdb.describeItemFile(row);
  const base = `/api/onboarding/journey/records/${assignmentId}/pack/items/${row.id}`;
  return {
    id: row.id, code: row.code, title: row.title, description: row.description || null, section: row.section || null,
    sendsDocument: row.sends_document, employeeReturns: row.employee_returns,
    requiresVerification: row.requires_verification, required: row.required,
    origin: row.origin, requirementCode: row.requirement_code || null,
    group: row.origin === 'added' ? 'added' : pack.groupOf(row.code), parentCode: pack.parentOf(row.code),
    status: row.status, removedReason: row.removed_reason || null, sortOrder: row.sort_order,
    library: row.document_id ? {
      documentId: row.document_id, code: row.library_code, title: row.library_title,
      contentStatus: row.library_content_status, pinnedVersionId: row.document_version_id || null,
      currentVersionId: row.current_version_id || null,
    } : null,
    officialSourceUrl: row.official_source_url || row.library_source_url || null,
    file: {
      ...file,
      placeholder: placeholderPdf.isPlaceholderName(file.fileName),
      ownCopy: row.file_name ? {
        fileName: row.file_name, size: row.file_size_bytes, sha256: row.file_sha256,
        uploadedAt: row.file_uploaded_at, uploadedByName: row.file_uploaded_by_name || null,
      } : null,
      previewUrl: file.source === 'none' || file.source === 'link' ? null : `${base}/preview`,
      downloadUrl: file.source === 'none' || file.source === 'link' ? null : `${base}/download`,
    },
    // Extra files alongside the document's own file; each removable on its own.
    attachments: attachments.map((a) => ({
      id: a.id, fileName: a.file_name, mime: a.file_mime, size: a.file_size_bytes, uploadedAt: a.uploaded_at, uploadedByName: a.uploaded_by_name || null,
      previewKind: a.file_mime === 'application/pdf' ? 'pdf' : String(a.file_mime || '').includes('wordprocessingml') ? 'docx' : String(a.file_mime || '').startsWith('image/') ? 'image' : null,
      previewUrl: `${base}/attachments/${a.id}/preview`, downloadUrl: `${base}/attachments/${a.id}/download`,
    })),
    returnedAt: row.returned_at || null, returnedDocumentId: row.returned_document_id || null,
    verifiedAt: row.verified_at || null, verifiedByName: row.verified_by_name || null,
    verificationNote: row.verification_note || null,
    verificationStatus: row.verification_status || 'pending', verificationMode: row.verification_mode || null,
    attentionReason: row.attention_reason || null,
    phase: row.phase || 'documentation', itemKind: row.item_kind || 'document', linkedTaskCode: row.linked_task_code || null,
    completedAt: row.completed_at || null,
    // The one word the table shows.
    progress: row.status !== 'included' ? 'removed'
      : row.item_kind && row.item_kind !== 'document' ? (row.completed_at ? 'verified' : 'awaiting')
      : !row.employee_returns ? (row.sends_document ? 'sent' : 'n/a')
      : row.verification_status === 'not_applicable' ? 'not_applicable'
      : row.verification_status === 'verified' ? 'verified'
      : row.verification_status === 'attention' || row.verification_status === 'rejected' ? 'attention'
      : row.returned_at ? 'received' : 'awaiting_return',
  };
}

/** Everything the Stage 2 panel shows. */
async function packDetail(req, assignment, phase = 'documentation') {
  const P = PHASES[phase]; const C = P.cols;
  const rows = await pdb.listItems(assignment.id, undefined, phase);
  const attachments = await pdb.mapAttachments(assignment.id);
  const items = rows.map((r) => itemRow(r, assignment.id, attachments[r.id] || []));
  const included = items.filter((i) => i.status === 'included');
  const zip = await wdb.getLiveStarterPack(assignment.id);
  const zipIsOurs = zip && Array.isArray(zip.manifest) && (zip.manifest.length === 0 || zip.manifest[0].phase === phase);
  const signOff = require('./onboarding-practice').practiceProfile(await odb.getOnboardingSettings()).signOff;
  const emailDefault = phase === 'induction'
    ? induction.composeInductionEmail({ applicantName: assignment.applicant_name, signOff })
    : packEmail.composePackEmail({ applicantName: assignment.applicant_name, signOff });
  const base = `/api/onboarding/journey/records/${assignment.id}/${P.prefix}`;
  // A document marked not applicable is set aside: it is neither tracked nor expected back.
  const tracked = included.filter((i) => (i.employeeReturns || i.itemKind !== 'document') && i.progress !== 'not_applicable');
  return {
    phase,
    prepared: !!assignment[C.prepared],
    preparedAt: assignment[C.prepared] || null,
    editable: packEditable(assignment, phase),
    sent: !!assignment[C.sentAt],
    sentLabel: P.sentLabel,
    items,
    tracking: {
      total: tracked.length, done: tracked.filter((i) => i.progress === 'verified').length,
      required: tracked.filter((i) => i.required).length, requiredDone: tracked.filter((i) => i.required && i.progress === 'verified').length,
    },
    counts: {
      included: included.length,
      sending: included.filter((i) => i.sendsDocument).length,
      sendable: included.filter((i) => i.sendsDocument && i.file.previewUrl).length,
      missingFiles: included.filter((i) => i.sendsDocument && !i.file.previewUrl).length,
      placeholders: included.filter((i) => i.sendsDocument && i.file.placeholder).length,
      returns: included.filter((i) => i.employeeReturns && i.progress !== 'not_applicable').length,
      notApplicable: included.filter((i) => i.progress === 'not_applicable').length,
      // The forms the employee fills in (contract, super choice, New Employee
      // Details) as against the copies they attach. Stage 3 opens once the forms
      // are verified, even while supporting copies are still to come back.
      formsOpen: included.filter((i) => i.employeeReturns && i.group === 'attachment' && i.progress !== 'verified' && i.progress !== 'not_applicable').length,
      returnsOpen: included.filter((i) => i.employeeReturns && i.progress !== 'verified' && i.progress !== 'not_applicable').length,
      verifies: included.filter((i) => i.requiresVerification).length,
      removed: items.length - included.length,
      awaitingReturn: included.filter((i) => i.progress === 'awaiting_return').length,
      received: included.filter((i) => i.progress === 'received').length,
      verified: included.filter((i) => i.progress === 'verified').length,
      attention: included.filter((i) => i.progress === 'attention').length,
    },
    zip: zip && zipIsOurs ? {
      id: zip.id, fileName: zip.file_name, size: zip.file_size_bytes, documentCount: zip.document_count,
      generatedAt: zip.generated_at, manifest: zip.manifest || [], omissions: zip.omissions || [],
      downloadUrl: `${base}/zip`,
    } : null,
    email: {
      subject: assignment[C.subject] || emailDefault.subject,
      body: assignment[C.body] || emailDefault.body,
      draftId: assignment[C.draftId] || null, webLink: assignment[C.webLink] || null,
      draftedAt: assignment[C.draftedAt] || null,
      sentAt: assignment[C.sentAt] || null, sentTo: C.sentTo ? assignment[C.sentTo] || null : assignment.applicant_email,
      dueAt: assignment[C.dueAt] || null,
      outlook: { available: graphMail.isAvailable(req.user), reason: graphMail.unavailableReason(req.user) },
    },
    can: { assign: hasPermission(req.user, 'onboarding.assign'), review: hasPermission(req.user, 'onboarding.review'), verify: hasPermission(req.user, 'onboarding.verify') },
  };
}

/**
 * Derive this person's default pack from the pinned package version and the
 * engine facts, once. Called when Phase 1 settles; safe to call again.
 */
async function preparePack(assignment) {
  // The profile is the source of truth from here on, so the person it belongs
  // to exists now: a pre-employee account with no password (the invitation,
  // when it comes, is what sets one) and an employment profile from the offer.
  await ensureProfileOwner(assignment);
  const version = await odb.getPackageVersion(assignment.package_version_id);
  await ensurePlaceholderDocuments(assignment.organisation_id);
  const library = await odb.listDocuments(assignment.organisation_id);
  const byCode = new Map(library.map((d) => [d.code, d]));
  const out = { inserted: 0, total: 0 };
  for (const phase of ['documentation', 'induction']) {
    const existing = await pdb.listItems(assignment.id, undefined, phase);
    if (existing.length) { if (phase === 'documentation') out.total += existing.length; continue; }
    const derived = pack.buildDefaultItems(version ? version.content : {}, assignment.facts || {}, byCode, phase);
    const items = pack.applyDefaults(derived, await pdb.listPackDefaults(assignment.package_id), phase);
    const n = await pdb.insertDefaults(assignment.organisation_id, assignment.id, items);
    if (phase === 'documentation') { out.inserted += n; out.total += items.length; }
  }
  await pdb.setPackPrepared(assignment.id);
  await odb.pool.query('UPDATE onboarding_assignments SET induction_pack_prepared_at = COALESCE(induction_pack_prepared_at, NOW()) WHERE id = $1', [assignment.id]);
  return out;
}

/**
 * Every attachment in the documentation pack has a file behind it: where the
 * library holds none yet, a placeholder PDF is published against the library
 * document, so the pack assembles and sends end to end and Edit Onboarding
 * replaces it once with the real form.
 */
// One publication pass per organisation at a time. The defaults page asks
// for both phases in parallel (Promise.all) and each asks for the same
// shipped files; two concurrent passes both saw "no version yet" and both
// inserted version 1 — uq_onboarding_document_version, a 500 on Edit
// Onboarding and a pack that never assembled (18 Sep 2026). The second
// caller now waits for the first and finds the file already there.
const _ensureChains = new Map();
function ensurePlaceholderDocuments(organisationId) {
  const key = String(organisationId || '');
  const prev = _ensureChains.get(key) || Promise.resolve();
  const run = prev.then(() => ensurePlaceholderDocumentsUnlocked(organisationId));
  _ensureChains.set(key, run.catch(() => {}));
  run.finally(() => { if (_ensureChains.get(key) === run) _ensureChains.delete(key); }).catch(() => {});
  return run;
}

async function ensurePlaceholderDocumentsUnlocked(organisationId) {
  const fs = require('fs'); const path = require('path');
  const SHIPPED_DIRS = { documentation: path.join(__dirname, 'onboarding-templates', 'stage2'), induction: path.join(__dirname, 'onboarding-templates', 'stage3') };
  const MIME = { pdf: 'application/pdf', docx: offerDocxMime() };
  const library = await odb.listDocuments(organisationId);
  const byCode = new Map(library.map((d) => [d.code, d]));
  // Stage 2 attachments always get a file (shipped or placeholder); Stage 3 only where the portal ships one.
  const candidates = [
    ...pack.DOCUMENTATION_PACK.map((item) => ({ ...item, stage: 'documentation' })),
    ...pack.INDUCTION_SUPPLEMENT.filter((item) => item.shippedFile).map((item) => ({ ...item, stage: 'induction' })),
  ];
  for (const item of candidates) {
    if (!item.sends || !item.documentCode) continue;
    let doc = byCode.get(item.documentCode);
    const current = doc ? doc.current_file_name : null;
    // A file the practice uploaded stays. A placeholder gives way to a shipped file once one exists.
    // …and so does a shipped file the portal itself published, once the portal ships a newer one (refreshShipped).
    const replaceable = current && item.shippedFile && (placeholderPdf.isPlaceholderName(current) || (item.refreshShipped && await shippedFileSuperseded(doc, path.join(SHIPPED_DIRS[item.stage], item.shippedFile))));
    if (current && !replaceable) continue;
    const shippedPath = item.shippedFile ? path.join(SHIPPED_DIRS[item.stage], item.shippedFile) : null;
    const shipped = shippedPath && fs.existsSync(shippedPath) ? shippedPath : null;
    if (current && !shipped) continue; // a placeholder already, nothing better shipped
    if (!doc) {
      doc = await odb.upsertDocument(organisationId, {
        code: item.documentCode, title: item.title, category: 'Employment', classification: 'OPAL_FORM', audience: 'employee',
        ownerControlled: true, contentStatus: 'available', status: 'published',
      }, null);
    }
    let fileName; let fileMime; let bytes; let note;
    if (shipped) {
      bytes = fs.readFileSync(shipped);
      fileName = `${item.title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.${item.shippedFile.split('.').pop()}`;
      fileMime = MIME[item.shippedFile.split('.').pop()] || 'application/octet-stream';
      note = `${SHIPPED_NOTE} ${item.stage === 'induction' ? 'Stage 3' : 'Stage 2'} documents — replace in Edit Onboarding when the practice document changes`;
    } else {
      bytes = await placeholderPdf.buildPlaceholderPdf({ title: item.title, note: item.description || '' });
      fileName = `${placeholderPdf.PLACEHOLDER_PREFIX}${item.title}.pdf`; fileMime = 'application/pdf';
      note = 'Placeholder published by the portal — replace with the practice document';
    }
    const version = await odb.createDocumentVersion(doc.id, {
      title: item.title, fileName, fileMime, fileData: bytes.toString('base64'), fileSizeBytes: bytes.length,
      fileSha256: require('crypto').createHash('sha256').update(bytes).digest('hex'),
      effectiveDate: new Date().toISOString().slice(0, 10), changeNote: note,
    }, null);
    await odb.publishDocumentVersion(doc.id, version.id, null);
    await odb.pool.query(`UPDATE onboarding_documents SET content_status = 'available', status = 'published', updated_at = NOW() WHERE id = $1`, [doc.id]);
    log.info(shipped ? 'shipped file published for a pack document' : 'placeholder published for a pack document', { code: item.documentCode });
  }
}
/** True when the library's current file is one the portal published from its shipped documents, and the shipped file has since changed. */
const SHIPPED_NOTE = 'Published by the portal from the shipped';
async function shippedFileSuperseded(doc, shippedPath) {
  const fs = require('fs');
  if (!doc || !fs.existsSync(shippedPath)) return false;
  const current = (await odb.listDocumentVersions(doc.id)).find((v) => v.version === doc.current_version);
  if (!current || !String(current.change_note || '').startsWith(SHIPPED_NOTE)) return false;
  const shipped = fs.readFileSync(shippedPath);
  // Versions published before the hash was recorded are compared by size.
  if (!current.file_sha256) return Number(current.file_size_bytes) !== shipped.length;
  return current.file_sha256 !== require('crypto').createHash('sha256').update(shipped).digest('hex');
}
function offerDocxMime() { return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'; }

/**
 * The attachments in the pack that cannot go to a starter — no file at all,
 * a "PLACEHOLDER - …" stand-in, or a file still holding "[TO CONFIRM …]"
 * gaps (owner decision 4). Nothing is sent while any remain; each is named.
 */
async function missingFilesFor(assignment, phase) {
  const placeholder = require('./onboarding-placeholder-check');
  const rows = (await pdb.listItems(assignment.id, undefined, phase)).filter((r) => r.status === 'included' && r.sends_document);
  const out = [];
  for (const r of rows) {
    const f = pdb.describeItemFile(r);
    if (f.source === 'none' || f.source === 'link') { out.push(r.title); continue; }
    if (placeholder.isPlaceholderName(f.fileName)) { out.push(`${r.title} (a placeholder, not the practice document)`); continue; }
    const file = await pdb.readItemFile(r).catch(() => null);
    const why = file ? await placeholder.fileProblem({ buffer: file.bytes, mime: file.mime, fileName: file.fileName }) : null;
    if (why) out.push(`${r.title} (${why})`);
  }
  return out;
}

/**
 * The record's contract, composed from the practice's contract template (the
 * library copy of DOC_CONTRACT_TEMPLATE, else the shipped master) and the
 * agreed terms. Null when no template with the portal's fields exists.
 */
async function generateContractFor(assignment) {
  const fs = require('fs'); const path = require('path');
  const contractDocx = require('./onboarding-contract-docx');
  let templateBytes = null;
  const doc = await odb.getDocumentByCode(assignment.organisation_id, 'DOC_CONTRACT_TEMPLATE').catch(() => null);
  if (doc) {
    const v = await odb.getCurrentDocumentVersion(doc.id).catch(() => null);
    if (v && v.file_data) templateBytes = Buffer.from(v.file_data, 'base64');
  }
  if (!templateBytes || !(await contractDocx.isContractTemplate(templateBytes))) {
    const shipped = path.join(__dirname, 'onboarding-templates', 'stage2', 'contract-of-employment.docx');
    templateBytes = fs.existsSync(shipped) ? fs.readFileSync(shipped) : null;
  }
  if (!templateBytes || !(await contractDocx.isContractTemplate(templateBytes))) return null;
  const file = await personaliseItemFile(assignment, { code: 'PACK_CONTRACT' }, {
    bytes: templateBytes, mime: offerDocxMime(), fileName: 'Contract of Employment.docx',
  });
  return { buffer: file.bytes, fileName: file.fileName, fileMime: offerDocxMime() };
}

/** A users row for the record, created once; the employment profile from the offer terms. */
async function ensureProfileOwner(assignment) {
  // Only ever this record's OWN pre-employee (audit B-1). This used to be
  // INSERT … ON CONFLICT (email) DO UPDATE, which adopted any account that
  // shared the applicant's email — an Admin or the Owner included — and then
  // overwrote its employment profile. Re-checked even when the link exists.
  const guard = require('./onboarding-account-guard');
  await odb.withTransaction(async (q) => {
    if (assignment.user_id) {
      await guard.assertOwnPreEmployee(q, assignment, assignment.user_id, { lock: true });
      return;
    }
    const found = await guard.adoptableByEmail(q, assignment, assignment.applicant_email, { lock: true });
    let userId;
    if (found.exists) {
      if (!found.ok) throw new guard.AccountGuardError(found.code, found.error);
      userId = found.user.id;
    } else {
      // Created INACTIVE: nobody signs in to a pre-release account (B-29).
      // The invitation (or a temporary password) activates it.
      const { rows } = await q.query(
        `INSERT INTO users (email, name, role, organisation_id, is_active, account_status, email_verified, profile_completed, is_treating_therapist)
         VALUES (LOWER($1), $2, 'pre_employee', $3, FALSE, 'active', FALSE, TRUE, $4)
         RETURNING id`,
        [assignment.applicant_email, assignment.applicant_name, assignment.organisation_id, assignment.is_treating_therapist === true]
      );
      userId = rows[0].id;
    }
    await q.query('UPDATE onboarding_assignments SET user_id = $2, updated_at = NOW() WHERE id = $1 AND user_id IS NULL', [assignment.id, userId]);
    assignment.user_id = userId;
  });
  await odb.upsertEmploymentProfile(assignment.user_id, assignment.organisation_id, {
    assignmentId: assignment.id, jobTitle: assignment.job_title, employmentType: assignment.employment_type, roleCategory: assignment.role_category,
    startDate: assignment.start_date, endDate: assignment.end_date, hoursPerWeek: assignment.hours_per_week ?? undefined,
    awardClassification: assignment.award_classification ?? undefined, managerUserId: assignment.manager_user_id, workLocation: assignment.work_location,
    childRelatedWork: assignment.facts?.child_related_work || 'assessment_required', ndisRiskAssessedRole: assignment.facts?.ndis_risk_assessed_role || 'requires_determination',
    mobileCommunityRole: assignment.facts?.mobile_community_role === true, usesOwnVehicle: assignment.facts?.uses_own_vehicle === true, status: 'onboarding',
  });
  if (assignment.pay_basis && assignment.pay_rate != null) {
    await require('./onboarding-returns-db').setEmploymentPay(assignment.user_id, { payBasis: assignment.pay_basis, payRate: assignment.pay_rate });
  }
  // Internal setup begins now, alongside the documentation — not after it.
  await require('./onboarding-journey-routes')._internals.ensureInduction(assignment, [], { force: true });
}

/**
 * The Contract of Employment goes out filled: where the file behind the item
 * is the fillable master (OPAL_COE_* controls), it is composed from the
 * Stage 1 offer terms — the same facts as the Letter of Offer. A contract the
 * practice uploaded without the controls is sent exactly as uploaded.
 */
async function personaliseItemFile(assignment, row, file) {
  if (!file || row.code !== 'PACK_CONTRACT' || !String(file.mime || '').includes('wordprocessingml')) return file;
  const contractDocx = require('./onboarding-contract-docx');
  if (!(await contractDocx.isContractTemplate(file.bytes))) return file;
  const offer = await require('./onboarding-journey-db').getCurrentOffer(assignment.id);
  const st = (await odb.getOnboardingSettings()) || {};
  const bytes = await contractDocx.buildContractDocx({
    templateBuffer: file.bytes,
    terms: {
      positionTitle: assignment.job_title, employmentType: assignment.employment_type, startDate: assignment.start_date, endDate: assignment.end_date,
      hoursPerWeek: assignment.hours_per_week, awardClassification: assignment.award_classification, workLocation: assignment.work_location,
      payBasis: assignment.pay_basis, payRate: assignment.pay_rate,
      ...Object.fromEntries(Object.entries((offer && offer.terms) || {}).filter(([, v]) => v != null && v !== '')),
    },
    applicant: { name: assignment.applicant_name, email: assignment.applicant_email, mobile: assignment.mobile },
    signatory: { name: st.offerSignatoryName, title: st.offerSignatoryTitle, email: st.offerSignatoryEmail, phone: st.offerSignatoryPhone },
    noticesEmail: require('./onboarding-practice').practiceProfile(st).email,
    issuedAt: new Date(),
    isTreatingTherapist: assignment.is_treating_therapist === true || assignment.role_category === 'occupational_therapist',
  });
  return { ...file, bytes, fileName: contractDocx.contractFileName(assignment.applicant_name) };
}

/** Resolve every included, sendable item to bytes and build the ZIP. */
async function buildZipForRecord(req, assignment, phase = 'documentation') {
  const rows = (await pdb.listItems(assignment.id, undefined, phase)).filter((r) => r.status === 'included');
  const attachments = await pdb.mapAttachments(assignment.id);
  const resolved = [];
  for (const r of rows) {
    let file = null; let unavailableReason = null;
    if (r.sends_document) {
      try { file = await personaliseItemFile(assignment, r, await pdb.readItemFile(r)); } catch (err) { log.warn('pack item unreadable', { error: err, itemId: r.id }); }
      if (!file) unavailableReason = pdb.describeItemFile(r).unavailableReason || 'No file behind this document';
    }
    const extras = [];
    for (const a of attachments[r.id] || []) {
      try { const f = await pdb.readAttachment(a); if (f) extras.push({ ...f, attachmentId: a.id }); } catch (err) { log.warn('pack attachment unreadable', { error: err, attachmentId: a.id }); }
    }
    resolved.push({ ...r, file, unavailableReason, attachments: extras });
  }
  const org = await orgName(assignment.organisation_id);
  const built = await pack.buildPackZip(resolved, {
    orgName: org, employeeName: assignment.applicant_name, roleTitle: assignment.job_title,
    // Returns go to the practice's configured address, not to whoever pressed the button.
    dueDate: assignment[PHASES[phase].cols.dueAt], returnEmail: require('./onboarding-practice').practiceProfile(await odb.getOnboardingSettings()).returnEmail, packName: PHASES[phase].zipName,
  });
  built.manifest = built.manifest.map((m) => ({ ...m, phase }));
  built.fileName = built.fileName.replace('Onboarding Documentation Pack', PHASES[phase].zipName);
  return built;
}

async function respond(req, res, assignment, status = 200, phase = 'documentation') {
  const fresh = await odb.getAssignment(orgOf(req), assignment.id);
  res.status(status).json({ ok: true, pack: await packDetail(req, fresh, phase) });
}

// ═════════════════════════════════════════════════════════════════════════════

router.use('/api/onboarding/journey', requireAuth);

const UPLOAD_MIMES = {
  'application/pdf': ['pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/msword': ['doc'],
  'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'],
};
const MAX_UPLOAD_BASE64 = 14 * 1024 * 1024;

function readUpload(body) {
  const f = body || {};
  if (!f.fileData || typeof f.fileData !== 'string') return { error: 'No file was received.' };
  if (f.fileData.length > MAX_UPLOAD_BASE64) return { error: 'That file is too large (10 MB limit).' };
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(f.fileData.slice(0, 1000))) return { error: 'The file could not be read.' };
  const fileMime = String(f.fileMime || '').toLowerCase();
  const exts = UPLOAD_MIMES[fileMime];
  if (!exts) return { error: 'That file type is not accepted. Use PDF, Word, PNG or JPEG.' };
  const fileName = String(f.fileName || '').trim().slice(0, 255);
  if (!fileName || /[/\\]|\.\./.test(fileName)) return { error: 'The file name is not valid.' };
  if (!exts.includes(fileName.split('.').pop().toLowerCase())) return { error: 'The file name does not match its type.' };
  const buffer = Buffer.from(f.fileData, 'base64');
  if (!buffer.length) return { error: 'The file is empty.' };
  return { buffer, fileName, fileMime };
}


/** Register the pack routes for one phase under its own prefix. */
function registerPackRoutes(phase) {
  const P = PHASES[phase]; const C = P.cols;
  const BASE = `/api/onboarding/journey/records/:id/${P.prefix}`;

router.get(`${BASE}`, requirePermission('onboarding.view'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    res.json({ ok: true, pack: await packDetail(req, assignment, phase) });
  }));
  
  router.post(`${BASE}/prepare`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!(await phase1Settled(assignment))) return res.status(409).json({ error: 'The letter of offer has not been verified yet.', code: 'phase1_open' });
    // The paper pack is the secondary route (owner decision 1): never laid
    // over a record already released to the starter through the portal.
    if (assignment.released_at && !assignment.pack_prepared_at) {
      return res.status(409).json({ error: 'This onboarding has been released to the starter through the portal. The paper pack is not used for it.', code: 'portal_route' });
    }
    let out;
    try { out = await preparePack(assignment); } catch (err) {
      if (err instanceof require('./onboarding-account-guard').AccountGuardError) return res.status(409).json({ error: err.message, code: 'account_exists' });
      throw err;
    }
    await auditOnboarding(req, P.auditPrefix + '_prepared', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, inserted: out.inserted, total: out.total } });
    await respond(req, res, assignment, 200, phase);
  }));
  
  /** Library documents the Owner can add. */
  router.get(`${BASE}/library`, requirePermission('onboarding.view'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const docs = await odb.listDocuments(orgOf(req), { audience: 'employee' });
    const inPack = new Set((await pdb.listItems(assignment.id, undefined, phase)).filter((r) => r.status === 'included').map((r) => r.document_id).filter(Boolean));
    res.json({
      ok: true,
      documents: docs.filter((d) => d.status !== 'archived').map((d) => ({
        id: d.id, code: d.code, title: d.title, category: d.category, contentStatus: d.content_status,
        hasFile: !!d.current_file_name, hasContent: d.has_content === true, currentVersionId: d.current_version_id || null,
        alreadyInPack: inPack.has(d.id),
      })),
    });
  }));
  
  router.post(`${BASE}/items`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const b = req.body || {};
    let title = str(b.title, 250); let doc = null;
    if (b.documentId) {
      if (!isUuid(b.documentId)) return res.status(400).json({ error: 'documentId is not valid' });
      doc = await odb.getDocument(orgOf(req), b.documentId);
      if (!doc) return res.status(400).json({ error: 'Unknown library document' });
      const dup = (await pdb.listItems(assignment.id, undefined, phase)).find((r) => r.document_id === doc.id && r.status === 'included');
      if (dup) return res.status(409).json({ error: `"${dup.title}" is already in this pack.`, code: 'already_in_pack' });
      title = title || doc.title;
    }
    if (!title) return res.status(400).json({ error: 'A document name is required' });
    // The section the document files under — a file dropped on a section lands there.
    const section = PACK_SECTIONS.has(b.section) ? b.section : null;
    const version = doc ? await odb.getCurrentDocumentVersion(doc.id) : null;
    const row = await pdb.addItem({
      organisationId: orgOf(req), assignmentId: assignment.id, title, description: b.description,
      sends: b.sendsDocument !== false, returns: b.employeeReturns === true, verifies: b.requiresVerification === true,
      required: b.required !== false, documentId: doc ? doc.id : null, documentVersionId: version ? version.id : null,
      officialSourceUrl: doc ? doc.official_source_url : null, phase, section,
    });
    let stored = row;
    if (b.fileData) {
      const up = readUpload(b);
      if (up.error) return res.status(400).json({ error: up.error });
      stored = await pdb.setItemFile(assignment.id, row.id, { ...up, uploadedBy: req.user.id });
    }
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_added', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: stored.id, documentId: doc ? doc.id : null } });
    await respond(req, res, assignment, 201, phase);
  }));
  
  router.patch(`${BASE}/items/:itemId`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    const b = req.body || {};
    if (b.title !== undefined && !str(b.title, 250)) return res.status(400).json({ error: 'A document name is required' });
    await pdb.updateItem(assignment.id, item.id, {
      title: b.title, description: b.description, required: b.required, returns: b.employeeReturns,
      verifies: b.requiresVerification, sends: b.sendsDocument,
    });
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_updated', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, fields: Object.keys(b) } });
    await respond(req, res, assignment, 200, phase);
  }));
  
  for (const [verb, status] of [['remove', 'removed'], ['restore', 'included']]) {
    router.post(`${BASE}/items/:itemId/${verb}`, requirePermission('onboarding.assign'), safe(async (req, res) => {
      const assignment = await loadRecord(req);
      if (!assignment) return notFound(res);
      if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
      const item = await pdb.getItem(assignment.id, req.params.itemId);
      if (!item) return notFound(res);
      await pdb.setItemStatus(assignment.id, item.id, status, req.body?.reason);
      await clearDraft(assignment.id, phase);
      await auditOnboarding(req, `pack_item_${status}`, { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, code: item.code } });
      await respond(req, res, assignment, 200, phase);
    }));
  }
  
  router.post(`${BASE}/reorder`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const ids = Array.isArray(req.body?.itemIds) ? req.body.itemIds.filter(isUuid) : [];
    if (!ids.length || ids.length > 200) return res.status(400).json({ error: 'itemIds is required' });
    await pdb.reorderItems(assignment.id, ids);
    await respond(req, res, assignment, 200, phase);
  }));
  
  // ── Files ───────────────────────────────────────────────────────────────────
  
  /** Replace the file for THIS person only. The library copy is untouched. */
  router.post(`${BASE}/items/:itemId/file`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    const up = readUpload(req.body);
    if (up.error) return res.status(400).json({ error: up.error });
    const stored = await pdb.setItemFile(assignment.id, item.id, { ...up, uploadedBy: req.user.id });
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_file_replaced', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, sha256: stored.file_sha256, bytes: stored.file_size_bytes } });
    await respond(req, res, assignment, 201, phase);
  }));
  
  router.delete(`${BASE}/items/:itemId/file`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    await pdb.clearItemFile(assignment.id, item.id);
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_file_reverted', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id } });
    await respond(req, res, assignment, 200, phase);
  }));
  
  // ── Attachments: several files on one document, each removable on its own ──

  router.post(`${BASE}/items/:itemId/attachments`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    const up = readUpload(req.body);
    if (up.error) return res.status(400).json({ error: up.error });
    const stored = await pdb.addAttachment({ organisationId: orgOf(req), assignmentId: assignment.id, itemId: item.id, ...up, uploadedBy: req.user.id });
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_attachment_added', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, attachmentId: stored.id, sha256: stored.file_sha256, bytes: stored.file_size_bytes } });
    await respond(req, res, assignment, 201, phase);
  }));

  router.patch(`${BASE}/items/:itemId/attachments/:attachmentId`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const fileName = String((req.body || {}).fileName || '').trim().replace(/[\\/\u0000-\u001f]/g, '');
    if (!fileName || fileName.length > 255) return res.status(400).json({ error: 'Give the attachment a name (up to 255 characters).' });
    const renamed = await pdb.renameAttachment(assignment.id, req.params.itemId, req.params.attachmentId, fileName);
    if (!renamed) return notFound(res);
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_attachment_renamed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: req.params.itemId, attachmentId: req.params.attachmentId } });
    await respond(req, res, assignment, 200, phase);
  }));

  router.patch(`${BASE}/items/:itemId/file`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    const fileName = String((req.body || {}).fileName || '').trim().replace(/[\\/\u0000-\u001f]/g, '');
    if (!fileName || fileName.length > 255) return res.status(400).json({ error: 'Give the file a name (up to 255 characters).' });
    let renamed = null; let scope = 'own';
    if (item.file_name) renamed = await pdb.renameItemFile(assignment.id, item.id, fileName);
    else if (item.document_id) {
      scope = 'library';
      renamed = item.document_version_id ? await odb.renameVersionFile(item.document_id, item.document_version_id, fileName) : null;
      if (!renamed) renamed = await odb.renameCurrentVersionFile(item.document_id, fileName);
    }
    if (!renamed) return res.status(400).json({ error: 'This document has no file to rename yet.' });
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_file_renamed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, scope } });
    await respond(req, res, assignment, 200, phase);
  }));

  router.delete(`${BASE}/items/:itemId/attachments/:attachmentId`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const gone = await pdb.deleteAttachment(assignment.id, req.params.itemId, req.params.attachmentId);
    if (!gone) return notFound(res);
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_item_attachment_removed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: req.params.itemId, attachmentId: req.params.attachmentId } });
    await respond(req, res, assignment, 200, phase);
  }));

  async function serveAttachment(req, res, disposition) {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const a = await pdb.getAttachment(assignment.id, req.params.itemId, req.params.attachmentId);
    if (!a) return notFound(res);
    let file = null;
    try { file = await pdb.readAttachment(a); } catch (err) { log.warn('pack attachment unreadable', { error: err, attachmentId: a.id }); }
    if (!file) return notFound(res);
    noStore(res);
    res.set('Content-Type', file.mime);
    res.set('Content-Length', String(file.bytes.length));
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', contentDisposition(disposition, file.fileName));
    res.send(file.bytes);
  }
  router.get(`${BASE}/items/:itemId/attachments/:attachmentId/preview`, requirePermission('onboarding.view'), safe((req, res) => serveAttachment(req, res, 'inline')));
  router.get(`${BASE}/items/:itemId/attachments/:attachmentId/download`, requirePermission('onboarding.view'), safe((req, res) => serveAttachment(req, res, 'attachment')));

  async function serveItem(req, res, disposition) {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    let file = null;
    try { file = await personaliseItemFile(assignment, item, await pdb.readItemFile(item)); } catch (err) { log.warn('pack item unreadable', { error: err, itemId: item.id }); }
    if (!file) return res.status(404).json({ error: 'There is no file behind this document yet.' });
    noStore(res);
    res.set('Content-Type', file.mime);
    res.set('Content-Length', String(file.bytes.length));
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', contentDisposition(disposition, file.fileName));
    res.send(file.bytes);
  }
  router.get(`${BASE}/items/:itemId/preview`, requirePermission('onboarding.view'), safe((req, res) => serveItem(req, res, 'inline')));
  router.get(`${BASE}/items/:itemId/download`, requirePermission('onboarding.view'), safe((req, res) => serveItem(req, res, 'attachment')));
  
  /** The ZIP as it stands: the stored one once drafted, else built on the fly. */
  router.get(`${BASE}/zip`, requirePermission('onboarding.view'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    let bytes; let fileName;
    const live = await wdb.getLiveStarterPack(assignment.id);
    if (live && assignment[C.draftId] && Array.isArray(live.manifest) && live.manifest[0] && live.manifest[0].phase === phase) {
      bytes = await wdb.readStarterPackBytes(live); fileName = live.file_name;
    } else {
      const built = await buildZipForRecord(req, assignment, phase);
      bytes = built.buffer; fileName = built.fileName;
    }
    if (!bytes) return res.status(404).json({ error: 'The pack could not be read.' });
    noStore(res);
    res.set('Content-Type', 'application/zip');
    res.set('Content-Length', String(bytes.length));
    res.set('Content-Disposition', contentDisposition('attachment', fileName));
    res.send(bytes);
  }));
  
  // ── Email 2 ─────────────────────────────────────────────────────────────────
  
  router.put(`${BASE}/email`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent.', code: 'sent' });
    const subject = str(req.body?.subject, 250);
    const body = typeof req.body?.body === 'string' ? req.body.body.slice(0, 20000) : null;
    if (!subject) return res.status(400).json({ error: 'A subject is required.' });
    if (!body || !body.trim()) return res.status(400).json({ error: 'The email body cannot be empty.' });
    await saveEmail(assignment.id, phase, { subject, body });
    await respond(req, res, assignment, 200, phase);
  }));
  
  router.post(`${BASE}/email/reset`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    await saveEmail(assignment.id, phase, { subject: null, body: null });
    await respond(req, res, assignment, 200, phase);
  }));
  
  /** The pack email exactly as the draft would carry it, due date stamped from `now`. */
  async function packEmailAsSent(req, assignment, phase, now) {
    const E = P.email;
    const dueAt = E.dueDateFrom(now);
    const profile = require('./onboarding-practice').practiceProfile(await odb.getOnboardingSettings());
    const signOff = profile.signOff;
    const d = phase === 'induction' ? E.composeInductionEmail({ applicantName: assignment.applicant_name, sentAt: now, signOff }) : E.composePackEmail({ applicantName: assignment.applicant_name, sentAt: now, signOff });
    const subject = str(req.body?.subject, 250) || assignment[C.subject] || d.subject;
    const rawBody = (typeof req.body?.body === 'string' && req.body.body.trim()) ? req.body.body.slice(0, 20000) : (assignment[C.body] || d.body);
    const body = E.restampDueDate(rawBody, assignment[C.dueAt], dueAt);
    return { subject, body, dueAt, profile };
  }

  /** PREVIEW the pack email — what the applicant will receive, and whether it may be sent. Nothing is saved. */
  router.post(`${BASE}/email/preview`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const { subject, body, profile } = await packEmailAsSent(req, assignment, phase, new Date());
    res.json({ preview: emailLayout.previewPayload({ to: assignment.applicant_email, subject, body, applicantName: assignment.applicant_name, practice: profile }) });
  }));

  /**
   * PREPARE ONBOARDING EMAIL → the Outlook draft. Builds the ZIP from the
   * items as they stand, stores it, fixes the due date (today + 7) into the
   * body, and creates the draft with the ZIP attached. Nothing is sent.
   */
  router.post(`${BASE}/email/draft`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has already been sent.', code: 'sent' });
    if (!(await phase1Settled(assignment))) return res.status(409).json({ error: 'The letter of offer has not been verified yet.', code: 'phase1_open' });
    if (!assignment[C.prepared]) await preparePack(assignment);
    if (phase === 'induction') {
      const readiness = await readinessFor(req, assignment);
      if (!readiness.ready) return res.status(409).json({ error: 'Phase 3 is not ready.', code: 'not_ready', blockers: readiness.blockers, readiness });
    }
  
    const now = new Date();
    const { subject, body, dueAt, profile } = await packEmailAsSent(req, assignment, phase, now);

    // Always addressed to the applicant by name — never "[Name]", "Candidate" or blank.
    const addressee = emailLayout.checkAddressee({ applicantName: assignment.applicant_name, body });
    if (!addressee.ok) return res.status(422).json({ error: addressee.error, code: addressee.code });

    const reason = graphMail.unavailableReason(req.user);
    if (reason) return res.status(409).json({ error: reason, code: 'graph_unavailable' });
    const accessToken = await graphMail.getAccessToken(req.user);
    if (!accessToken) return res.status(409).json({ error: 'Your Microsoft connection needs renewing. Reconnect Outlook in Settings and try again.', code: 'graph_no_token' });
  
    const missing = await missingFilesFor(assignment, phase);
    if (missing.length) return res.status(409).json({ error: `Attach a file for every document before sending: ${missing.join(', ')}.`, code: 'missing_files', missing });
    const built = await buildZipForRecord(req, { ...assignment, [C.dueAt]: dueAt }, phase);
    if (!built.manifest.length) {
      return res.status(409).json({ error: 'None of the documents in the pack has a file to send. Upload files or remove those items first.', code: 'empty_pack', omissions: built.omissions });
    }
    if (built.buffer.length > graphMail.MAX_SIMPLE_ATTACHMENT_BYTES) {
      return res.status(413).json({ error: `The pack is ${Math.round(built.buffer.length / 1048576)} MB, too large to attach through Outlook (3 MB limit). Remove or shrink some documents.`, code: 'attachment_too_large' });
    }
  
    const version = await odb.getPackageVersion(assignment.package_version_id);
    const stored = await wdb.createStarterPack({
      organisationId: orgOf(req), assignmentId: assignment.id, packageId: assignment.package_id,
      packageVersionId: assignment.package_version_id, packageVersion: version ? version.version : null,
      manifest: built.manifest, omissions: built.omissions, fileName: built.fileName, buffer: built.buffer, generatedBy: req.user.id,
    });
  
    const rendered = emailLayout.renderEmail({ body, practice: profile, logo: 'cid' });
    const draft = await graphMail.createDraft({
      accessToken, to: assignment.applicant_email, subject, html: rendered.html, inlineImages: rendered.inlineImages,
      attachment: built.buffer, attachmentName: built.fileName, attachmentMime: 'application/zip',
    });
    await wdb.recordDispatch({
      organisationId: orgOf(req), assignmentId: assignment.id, starterPackId: stored.id, kind: P.dispatchKind,
      toEmail: assignment.applicant_email, subject, method: 'graph_draft', status: draft.ok ? 'draft_created' : 'failed',
      attachmentIncluded: true, attachmentBytes: built.buffer.length,
      providerDraftId: draft.ok ? draft.id : null, webLink: draft.ok ? draft.webLink : null,
      errorReason: draft.ok ? null : draft.code, requestedBy: req.user.id,
    });
    if (!draft.ok) {
      await auditOnboarding(req, P.auditPrefix + '_email_draft_failed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, reason: draft.code } });
      return res.status(502).json({ error: draft.reason || 'Outlook did not accept the draft.', code: draft.code || 'graph_error' });
    }
    await markDrafted(assignment.id, phase, { actorId: req.user.id, draftId: draft.id, webLink: draft.webLink, subject, body, dueAt });
    await auditOnboarding(req, P.auditPrefix + '_email_drafted', {
      targetType: 'onboarding_assignment', targetId: assignment.id,
      metadata: { assignmentId: assignment.id, starterPackId: stored.id, documents: built.manifest.length, omissions: built.omissions.length, attachmentBytes: built.buffer.length },
    });
    const fresh = await odb.getAssignment(orgOf(req), assignment.id);
    res.status(201).json({
      ok: true, pack: await packDetail(req, fresh, phase),
      delivery: { status: 'draft_created', webLink: draft.webLink, omissions: built.omissions, message: 'A draft is waiting in your Outlook with the pack attached. Read it over and press Send, then mark it as sent here.' },
    });
  }));
  
  router.post(`${BASE}/mark-sent`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'This pack is not waiting to be sent.', code: 'not_sendable' });
    if (!(await phase1Settled(assignment))) return res.status(409).json({ error: 'The letter of offer has not been verified yet.', code: 'phase1_open' });
    const missing = await missingFilesFor(assignment, phase);
    if (missing.length) return res.status(409).json({ error: `Attach a file for every document before marking the pack as sent: ${missing.join(', ')}.`, code: 'missing_files', missing });
    const dueAt = assignment[C.dueAt] || P.email.dueDateFrom(new Date());
    await markSent(assignment.id, phase, { actorId: req.user.id, toEmail: assignment.applicant_email, dueAt });
    await wdb.recordDispatch({
      organisationId: orgOf(req), assignmentId: assignment.id, kind: P.dispatchKind, toEmail: assignment.applicant_email,
      subject: assignment[C.subject] || P.email.SUBJECT, method: 'manual', status: 'sent', attachmentIncluded: true, requestedBy: req.user.id,
    });
    await auditOnboarding(req, P.auditPrefix + '_marked_sent', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, hadOutlookDraft: !!assignment.pack_email_draft_id } });
    await respond(req, res, assignment, 200, phase);
  }));
  
  router.post(`${BASE}/unmark-sent`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (phase === 'documentation' ? assignment.status !== 'starter_pack_sent' : !assignment.induction_sent_at) return res.status(409).json({ error: 'This pack is not marked as sent.', code: 'not_sent' });
    await unmarkSent(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_unmarked_sent', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id } });
    await respond(req, res, assignment, 200, phase);
  }));
  
  
  router.post(`${BASE}/restore-defaults`, requirePermission('onboarding.assign'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    if (!packEditable(assignment, phase)) return res.status(409).json({ error: 'The pack has been sent and can no longer be changed.', code: 'sent' });
    const out = await pdb.restoreDefaults(assignment.id, phase);
    await clearDraft(assignment.id, phase);
    await auditOnboarding(req, P.auditPrefix + '_defaults_restored', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, ...out } });
    await respond(req, res, assignment, 200, phase);
  }));

  if (phase === 'induction') {
    router.get(`${BASE}/readiness`, requirePermission('onboarding.view'), safe(async (req, res) => {
      const assignment = await loadRecord(req);
      if (!assignment) return notFound(res);
      res.json({ ok: true, readiness: await readinessFor(req, assignment) });
    }));
  }
}

// ── Phase-specific column writes ────────────────────────────────────────────
async function saveEmail(assignmentId, phase, { subject, body }) {
  const C = PHASES[phase].cols;
  await odb.pool.query(`UPDATE onboarding_assignments SET ${C.subject} = $2, ${C.body} = $3, updated_at = NOW() WHERE id = $1`, [assignmentId, str(subject, 250), body == null ? null : String(body).slice(0, 20000)]);
}
async function clearDraft(assignmentId, phase) {
  const C = PHASES[phase].cols;
  await odb.pool.query(`UPDATE onboarding_assignments SET ${C.draftId} = NULL, ${C.webLink} = NULL, ${C.draftedAt} = NULL, ${C.draftedBy} = NULL, updated_at = NOW() WHERE id = $1`, [assignmentId]);
}
async function markDrafted(assignmentId, phase, { actorId, draftId, webLink, subject, body, dueAt }) {
  if (phase === 'documentation') return pdb.markPackDrafted(assignmentId, { actorId, draftId, webLink, subject, body, dueAt });
  const C = PHASES[phase].cols;
  await odb.pool.query(
    `UPDATE onboarding_assignments SET ${C.draftId} = $2, ${C.webLink} = $3, ${C.draftedAt} = NOW(), ${C.draftedBy} = $4, ${C.subject} = $5, ${C.body} = $6, ${C.dueAt} = $7, last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [assignmentId, str(draftId, 300), webLink ? String(webLink).slice(0, 2000) : null, actorId, str(subject, 250), body == null ? null : String(body).slice(0, 20000), dueAt || null]
  );
}
async function markSent(assignmentId, phase, { actorId, toEmail, dueAt }) {
  if (phase === 'documentation') return pdb.markPackSent(assignmentId, { actorId, toEmail, dueAt });
  await odb.pool.query(`UPDATE onboarding_assignments SET induction_sent_at = NOW(), induction_sent_by = $2, induction_due_at = COALESCE(induction_due_at, $3), last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`, [assignmentId, actorId, dueAt || null]);
}
async function unmarkSent(assignmentId, phase) {
  if (phase === 'documentation') return pdb.unmarkPackSent(assignmentId);
  await odb.pool.query('UPDATE onboarding_assignments SET induction_sent_at = NULL, induction_sent_by = NULL, updated_at = NOW() WHERE id = $1', [assignmentId]);
}

/** Phase 3 readiness: exactly what is blocking, if anything. */
async function readinessFor(req, assignment) {
  const jdb = require('./onboarding-journey-db');
  const [tasks, documentation] = await Promise.all([jdb.listTasks(assignment.id), pdb.listItems(assignment.id, undefined, 'documentation')]);
  let payroll = null;
  try { payroll = await require('./onboarding-payroll-routes')._internals.payrollSetupFor(assignment); } catch (_) { payroll = null; }
  return induction.buildReadiness({ assignment, tasks, documentation, payroll });
}

registerPackRoutes('documentation');
registerPackRoutes('induction');

module.exports = router;
module.exports._internals = { PHASES, preparePack, ensureProfileOwner, generateContractFor, missingFilesFor, ensurePlaceholderDocuments, packDetail, buildZipForRecord, itemRow, readUpload, packEditable, readinessFor };
