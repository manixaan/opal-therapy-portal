'use strict';

/**
 * DATA ACCESS for the return leg (migration 050): per-document candidates,
 * resolved fields with an outcome, returned-document matching, and the
 * profile tables the reliable values flow into.
 *
 * The same rule as onboarding-workflow-db.js: a sensitive value is written
 * encrypted and read masked, and the only function that decrypts —
 * revealCandidate / revealResolved — exists for the apply step and is never
 * wired to a response.
 */

const crypto = require('crypto');
const odb = require('./onboarding-db');
const db = require('./database');
const { encryptField, decryptField, isEncryptionConfigured } = require('./onboarding-crypto');
const extraction = require('./onboarding-extraction');
const log = require('./logger').createLogger('onboarding-returns-db');

const { pool, isUuid, str } = odb;

// ═════════════════════════════════════════════════════════════════════════════
//  CANDIDATES
// ═════════════════════════════════════════════════════════════════════════════

/** Store one reading of one field from one document. Replaces an earlier reading of the same document. */
async function upsertCandidate({ organisationId, assignmentId, runId, field }, q = pool) {
  const def = extraction.FIELDS[field.key];
  if (!def) return null;
  const sensitive = def.sensitive === true;
  if (sensitive && !isEncryptionConfigured()) {
    const err = new Error('encryption unavailable'); err.code = 'ENCRYPTION_UNAVAILABLE'; throw err;
  }
  const { rows } = await q.query(
    `INSERT INTO onboarding_field_candidates
       (organisation_id, assignment_id, run_id, field_key, sensitivity, value_text, value_encrypted, value_masked,
        confidence, source_kind, source_document_id, source_label, source_page)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'document',$10,$11,$12)
     ON CONFLICT (assignment_id, field_key, source_kind, COALESCE(source_document_id, '00000000-0000-0000-0000-000000000000'::uuid))
     DO UPDATE SET run_id = EXCLUDED.run_id, value_text = EXCLUDED.value_text, value_encrypted = EXCLUDED.value_encrypted,
                   value_masked = EXCLUDED.value_masked, confidence = EXCLUDED.confidence,
                   source_label = EXCLUDED.source_label, source_page = EXCLUDED.source_page
     RETURNING *`,
    [organisationId, assignmentId, runId || null, field.key, sensitive ? 'sensitive' : 'standard',
      sensitive ? null : field.value, sensitive ? encryptField(field.value) : null,
      sensitive ? extraction.maskValue(field.key, field.value) : null,
      field.confidence, field.sourceDocumentId || null, str(field.sourceLabel, 250), field.sourcePage || null]
  );
  return rows[0];
}

async function listCandidates(assignmentId, q = pool) {
  const { rows } = await q.query(
    `SELECT c.*, d.file_name AS source_file_name, d.title AS source_title, d.pack_item_id, p.title AS pack_item_title
       FROM onboarding_field_candidates c
       LEFT JOIN onboarding_returned_documents d ON d.id = c.source_document_id
       LEFT JOIN onboarding_pack_items p ON p.id = d.pack_item_id
      WHERE c.assignment_id = $1 AND (d.id IS NULL OR d.status = 'active')
      ORDER BY c.field_key, c.created_at`, [assignmentId]
  );
  return rows;
}

function revealCandidate(row) {
  if (row.sensitivity !== 'sensitive') return row.value_text;
  try { return row.value_encrypted ? decryptField(row.value_encrypted) : null; } catch (err) {
    log.error('candidate could not be decrypted', { error: err, id: row.id }); return null;
  }
}

// ═════════════════════════════════════════════════════════════════════════════
//  RESOLVED FIELDS (onboarding_extracted_fields, 038 + 050)
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Write the reconciled result for one field. A row the Owner has already
 * decided (accepted/corrected/rejected/applied by an owner) is left alone.
 */
async function upsertResolved({ organisationId, assignmentId, runId, key, outcome, value, confidence, reason, options, source }, q = pool) {
  const def = extraction.FIELDS[key];
  if (!def) return null;
  const sensitive = def.sensitive === true;
  const status = outcome === 'reliable' ? 'accepted' : 'proposed';
  const hasValue = value != null && String(value) !== '';
  const maskedOptions = (options || []).map((o) => ({
    candidateId: o.candidateId || null, sourceKind: o.sourceKind, sourceLabel: o.sourceLabel, sourceDocumentId: o.sourceDocumentId || null,
    confidence: o.confidence, display: sensitive ? extraction.maskValue(key, o.value) : o.display,
  }));
  const { rows } = await q.query(
    `INSERT INTO onboarding_extracted_fields
       (organisation_id, assignment_id, run_id, field_group, field_key, label, sensitivity,
        value_text, value_encrypted, value_masked, confidence, source_document_id, source_label, source_page,
        status, value_source, outcome, outcome_reason, resolution, conflict_options, reviewed)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'extraction',$16,$17,$18,$19::jsonb, FALSE)
     ON CONFLICT (assignment_id, field_key) DO UPDATE SET
       run_id = EXCLUDED.run_id, value_text = EXCLUDED.value_text, value_encrypted = EXCLUDED.value_encrypted,
       value_masked = EXCLUDED.value_masked, confidence = EXCLUDED.confidence,
       source_document_id = EXCLUDED.source_document_id, source_label = EXCLUDED.source_label, source_page = EXCLUDED.source_page,
       status = EXCLUDED.status, outcome = EXCLUDED.outcome, outcome_reason = EXCLUDED.outcome_reason,
       resolution = EXCLUDED.resolution, conflict_options = EXCLUDED.conflict_options, updated_at = NOW()
     WHERE onboarding_extracted_fields.resolution IS DISTINCT FROM 'owner'
       AND onboarding_extracted_fields.value_source = 'extraction'
       AND (onboarding_extracted_fields.status IN ('proposed', 'accepted')
            -- A later document that DISAGREES with a value already applied
            -- reopens it as a conflict for the Owner (audit B-6); it used to
            -- be counted as a conflict and then silently dropped.
            OR (onboarding_extracted_fields.status = 'applied' AND EXCLUDED.outcome = 'conflict'))
     RETURNING *`,
    [organisationId, assignmentId, runId || null, def.group, key, def.label, sensitive ? 'sensitive' : 'standard',
      hasValue && !sensitive ? String(value) : null, hasValue && sensitive ? encryptField(String(value)) : null,
      hasValue && sensitive ? extraction.maskValue(key, value) : null, confidence || 'medium',
      source && source.sourceDocumentId ? source.sourceDocumentId : null, str(source && source.sourceLabel, 250), (source && source.sourcePage) || null,
      status, outcome, str(reason, 250), outcome === 'reliable' ? 'auto' : null, JSON.stringify(maskedOptions)]
  );
  return rows[0] || null;
}

const FIELD_COLUMNS = `id, assignment_id, run_id, field_group, field_key, label, sensitivity, value_text, value_masked, confidence,
  source_document_id, source_label, source_page, status, reviewed, reviewed_at, value_source, applied_at, applied_to,
  outcome, outcome_reason, resolution, conflict_options`;

async function listResolved(assignmentId, q = pool) {
  const { rows } = await q.query(`SELECT ${FIELD_COLUMNS} FROM onboarding_extracted_fields WHERE assignment_id = $1 ORDER BY field_group, field_key`, [assignmentId]);
  return rows;
}

async function getResolvedRaw(assignmentId, fieldId, q = pool) {
  if (!isUuid(fieldId)) return null;
  const { rows } = await q.query('SELECT * FROM onboarding_extracted_fields WHERE id = $1 AND assignment_id = $2', [fieldId, assignmentId]);
  return rows[0] || null;
}

function revealResolved(row) {
  if (row.sensitivity !== 'sensitive') return row.value_text;
  try { return row.value_encrypted ? decryptField(row.value_encrypted) : null; } catch (err) {
    log.error('field could not be decrypted', { error: err, id: row.id }); return null;
  }
}

/** The Owner settles a field: chose a candidate, typed a value, or rejected it. */
async function resolveByOwner(assignmentId, fieldId, { value, actorId, decision }, q = pool) {
  const row = await getResolvedRaw(assignmentId, fieldId, q);
  if (!row) return null;
  const def = extraction.FIELDS[row.field_key];
  const sensitive = def && def.sensitive === true;
  if (decision === 'reject') {
    const { rows } = await q.query(
      `UPDATE onboarding_extracted_fields SET status = 'rejected', resolution = 'owner', reviewed = TRUE, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND assignment_id = $2 RETURNING *`, [fieldId, assignmentId, actorId]
    );
    return rows[0];
  }
  const normalised = extraction.normaliseValue(row.field_key, value);
  if (normalised === null) { const err = new Error('invalid value'); err.code = 'INVALID_VALUE'; throw err; }
  if (sensitive && !isEncryptionConfigured()) { const err = new Error('encryption unavailable'); err.code = 'ENCRYPTION_UNAVAILABLE'; throw err; }
  const { rows } = await q.query(
    `UPDATE onboarding_extracted_fields
        SET value_text = $4, value_encrypted = $5, value_masked = $6, status = 'corrected', resolution = 'owner', value_source = 'owner',
            outcome = 'reliable', outcome_reason = $7, reviewed = TRUE, reviewed_by = $3, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND assignment_id = $2 RETURNING *`,
    [fieldId, assignmentId, actorId, sensitive ? null : normalised, sensitive ? encryptField(normalised) : null,
      sensitive ? extraction.maskValue(row.field_key, normalised) : null, decision === 'accept' ? 'Confirmed by the practice' : 'Chosen by the practice']
  );
  return rows[0];
}

/**
 * "Not provided": the person has said this detail does not apply. The row stays
 * as their decision — no later reading or re-read brings the detail back — and
 * holds no value. Returns it with whether a value had already reached the profile.
 */
async function setNotProvided({ organisationId, assignmentId, key, actorId }, q = pool) {
  const def = extraction.FIELDS[key];
  if (!def) return null;
  const { rows: had } = await q.query('SELECT applied_at FROM onboarding_extracted_fields WHERE assignment_id = $1 AND field_key = $2', [assignmentId, key]);
  const { rows } = await q.query(
    `INSERT INTO onboarding_extracted_fields
       (organisation_id, assignment_id, field_group, field_key, label, sensitivity, status, value_source, outcome, outcome_reason, resolution, conflict_options, reviewed, reviewed_by, reviewed_at)
     VALUES ($1,$2,$3,$4,$5,$6,'rejected','extraction','reliable','Not provided','owner','[]'::jsonb,TRUE,$7,NOW())
     ON CONFLICT (assignment_id, field_key) DO UPDATE SET
       status = 'rejected', outcome = 'reliable', outcome_reason = 'Not provided', resolution = 'owner', conflict_options = '[]'::jsonb,
       value_text = NULL, value_encrypted = NULL, value_masked = NULL, applied_at = NULL, applied_to = NULL,
       reviewed = TRUE, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = NOW(), updated_at = NOW()
     RETURNING *`,
    [organisationId, assignmentId, def.group, key, def.label, def.sensitive === true ? 'sensitive' : 'standard', actorId]
  );
  return { row: rows[0], wasApplied: !!(had[0] && had[0].applied_at) };
}

/** Undo "Not provided": the decision goes, and the next settling puts back what the documents say. */
async function clearNotProvided(assignmentId, key, q = pool) {
  const { rowCount } = await q.query("DELETE FROM onboarding_extracted_fields WHERE assignment_id = $1 AND field_key = $2 AND status = 'rejected' AND resolution = 'owner'", [assignmentId, key]);
  return rowCount > 0;
}

/** A document's check without what it says about details marked "Not provided". */
function checkWithout(check, keys) {
  if (!check || !Array.isArray(check.issues) || !keys || !keys.length) return check;
  const gone = (i) => keys.some((k) => i.key === k || (extraction.FIELDS[k] && i.message === `${extraction.FIELDS[k].label} could not be read from the document`));
  const issues = check.issues.filter((i) => !gone(i));
  if (issues.length === check.issues.length) return check;
  return { ...check, issues, status: check.status === 'attention' && !issues.length ? 'ok' : check.status };
}

const GAP = new Set(['blank', 'missing', 'not_read', 'not_printed']);
/** Which details each document supplied, and which a person has given a value to. */
async function settledKeys(assignmentId, q = pool) {
  const { rows } = await q.query(
    `SELECT source_document_id AS doc, field_key AS key FROM onboarding_field_candidates WHERE assignment_id = $1 AND source_document_id IS NOT NULL
     UNION ALL SELECT NULL, field_key FROM onboarding_extracted_fields WHERE assignment_id = $1 AND resolution = 'owner' AND status IN ('corrected', 'applied')`, [assignmentId]);
  return { byPerson: new Set(rows.filter((r) => !r.doc).map((r) => r.key)), byDoc: rows.filter((r) => r.doc) };
}
/**
 * The gaps of one document that are no longer gaps: a person typed the detail
 * in, or another file on the same item has it (the back of a licence, say).
 */
function gapsFilled(d, all, known) {
  const issues = (d.check_result && d.check_result.issues) || [];
  const together = new Set(all.filter((x) => x.status === 'active' && (x.id === d.id || (d.pack_item_id && x.pack_item_id === d.pack_item_id))).map((x) => x.id));
  const supplied = new Set(known.byDoc.filter((r) => together.has(r.doc)).map((r) => r.key));
  const answers = (key, set) => (key === 'full_name' ? set.has('legal_first_name') && set.has('surname') : set.has(key));
  return issues.filter((i) => i.key && (answers(i.key, known.byPerson) || (GAP.has(i.code) && answers(i.key, supplied)))).map((i) => i.key);
}

async function markFieldsApplied(ids, target, q = pool) {
  if (!ids.length) return;
  await q.query(`UPDATE onboarding_extracted_fields SET status = 'applied', applied_at = NOW(), applied_to = $2, updated_at = NOW() WHERE id = ANY($1::uuid[])`, [ids, str(target, 60)]);
}

// ═════════════════════════════════════════════════════════════════════════════
//  RETURNED DOCUMENTS ↔ PACK ITEMS
// ═════════════════════════════════════════════════════════════════════════════

/** Active returned documents with the 050 matching columns (038's list omits them). No bytes. */
async function listReturns(assignmentId, { includeArchived = false } = {}, q = pool) {
  if (!isUuid(assignmentId)) return [];
  const { rows } = await q.query(
    `SELECT id, organisation_id, assignment_id, title, file_name, file_mime, file_size_bytes, file_sha256, storage_backend, storage_key,
            page_count, text_status, text_chars, sensitivity, status, uploaded_by, uploaded_at, archived_at,
            pack_item_id, match_status, match_confidence, document_kind, signature_status, pd_document_id, check_result,
            (SELECT array_agg(f.field_key::text) FROM onboarding_extracted_fields f WHERE f.assignment_id = $1 AND f.status = 'rejected' AND f.resolution = 'owner') AS not_provided
       FROM onboarding_returned_documents
      WHERE assignment_id = $1 ${includeArchived ? '' : "AND status = 'active'"}
      ORDER BY uploaded_at ASC, id ASC`, [assignmentId]
  );
  const known = rows.length ? await settledKeys(assignmentId, q) : null;
  return rows.map(({ not_provided: keys, ...d }) => ({ ...d, check_result: checkWithout(d.check_result, [...(keys || []), ...gapsFilled(d, rows, known)]) }));
}

/** The portal's reading of a returned document — which fields were filled, which were blank. */
async function setDocumentCheck(docId, check, q = pool) {
  await q.query(`UPDATE onboarding_returned_documents SET check_result = $2 WHERE id = $1`, [docId, check ? JSON.stringify(check) : null]);
}

/**
 * Not read yet: just uploaded, or put back to be read again. Nothing is
 * matched, ticked off or verified on the strength of an unread document.
 */
const isUnread = (d) => !!d && (d.text_status === 'pending' || (d.match_status === 'pending' && !d.document_kind));

/** What the reading said the document is. A document nothing recognised is 'unrecognised', never blank: blank means unread. */
async function setDocumentReading(docId, { kind, signed }, q = pool) {
  await q.query(
    `UPDATE onboarding_returned_documents SET document_kind = $2, signature_status = COALESCE($3, signature_status),
        match_confidence = CASE WHEN $4::boolean AND match_status <> 'manual' THEN 'high' ELSE match_confidence END WHERE id = $1`,
    [docId, str(kind, 40) || 'unrecognised', signed || null, !!kind]
  );
}

/** Put every active document back to be read again. */
async function markAllUnread(assignmentId, q = pool) {
  await q.query(`UPDATE onboarding_returned_documents SET text_status = 'pending' WHERE assignment_id = $1 AND status = 'active'`, [assignmentId]);
}

/** Put one document back to be read again. It starts afresh: an earlier failed attempt does not count against it. */
async function markUnread(docId, q = pool) {
  await q.query(`UPDATE onboarding_returned_documents SET text_status = 'pending', check_result = check_result - 'attempts' - 'reading' WHERE id = $1 AND status = 'active'`, [docId]);
}

/**
 * After a document is read again: what an earlier reading said and this one
 * does not is dropped, with the suggestion it led to. A value a person has
 * settled, or that is already on the employee's record, is never touched.
 */
async function dropOldReadings(assignmentId, docId, keptKeys, q = pool) {
  await q.query(
    `DELETE FROM onboarding_field_candidates c WHERE c.assignment_id = $1 AND c.source_document_id = $2 AND c.source_kind = 'document' AND NOT (c.field_key = ANY($3::text[]))
        AND NOT EXISTS (SELECT 1 FROM onboarding_extracted_fields f WHERE f.assignment_id = $1 AND f.field_key = c.field_key AND (f.resolution = 'owner' OR f.applied_at IS NOT NULL))`,
    [assignmentId, docId, keptKeys]
  );
  await q.query(
    `DELETE FROM onboarding_extracted_fields f WHERE f.assignment_id = $1 AND f.status IN ('proposed', 'accepted') AND f.resolution IS DISTINCT FROM 'owner' AND f.value_source = 'extraction' AND f.applied_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM onboarding_field_candidates c WHERE c.assignment_id = $1 AND c.field_key = f.field_key)`,
    [assignmentId]
  );
}

/**
 * A value the portal put on the record by itself from this document, which the
 * new reading contradicts, is opened again so the better reading can replace
 * it. One the new reading no longer finds at all is asked about: its old
 * reading is kept as a doubtful one, and the record keeps the value until a
 * person says. Not when a person settled the value or verified the document.
 */
const NO_LONGER_READ = 'The portal put this on the record earlier, but the document no longer seems to say it';
async function reopenMisread(assignmentId, docId, candidates, q = pool) {
  const { rows } = await q.query(
    `SELECT f.* FROM onboarding_extracted_fields f
       JOIN onboarding_returned_documents d ON d.id = f.source_document_id LEFT JOIN onboarding_pack_items p ON p.id = d.pack_item_id
      WHERE f.assignment_id = $1 AND f.source_document_id = $2 AND f.status = 'applied' AND f.resolution = 'auto' AND f.value_source = 'extraction'
        AND NOT (COALESCE(p.verification_status, '') = 'verified' AND COALESCE(p.verification_mode, '') <> 'auto')`, [assignmentId, docId]
  );
  const now = new Map(candidates.map((c) => [c.key, String(c.value)]));
  for (const r of rows) {
    if (now.has(r.field_key)) {
      if (now.get(r.field_key) !== String(revealResolved(r))) await q.query("UPDATE onboarding_extracted_fields SET status = 'proposed', updated_at = NOW() WHERE id = $1", [r.id]);
      continue;
    }
    const { rowCount } = await q.query("UPDATE onboarding_field_candidates SET confidence = 'low' WHERE assignment_id = $1 AND source_document_id = $2 AND field_key = $3", [assignmentId, docId, r.field_key]);
    if (rowCount) await q.query("UPDATE onboarding_extracted_fields SET status = 'proposed', outcome = 'review', outcome_reason = $2, updated_at = NOW() WHERE id = $1", [r.id, NO_LONGER_READ]);
  }
}

async function setDocumentMatch(docId, { packItemId, matchStatus, matchConfidence, documentKind, signatureStatus }, q = pool) {
  const { rows } = await q.query(
    `UPDATE onboarding_returned_documents
        SET pack_item_id = COALESCE($2, pack_item_id), match_status = $3, match_confidence = $4,
            document_kind = COALESCE($5, document_kind), signature_status = COALESCE($6, signature_status)
      WHERE id = $1 RETURNING *`,
    [docId, isUuid(packItemId) ? packItemId : null, matchStatus, matchConfidence || null, str(documentKind, 40), signatureStatus || null]
  );
  return rows[0] || null;
}

async function assignDocumentToItem(docId, packItemId, q = pool) {
  const { rows } = await q.query(
    `UPDATE onboarding_returned_documents SET pack_item_id = $2, match_status = 'manual', match_confidence = 'high' WHERE id = $1 RETURNING *`,
    [docId, packItemId]
  );
  return rows[0] || null;
}

/** The Owner takes a document out of its slot: it is held for them to place, and the automation leaves it alone. */
async function unassignDocument(docId, q = pool) {
  const { rows } = await q.query(
    `UPDATE onboarding_returned_documents SET pack_item_id = NULL, match_status = 'manual', match_confidence = NULL WHERE id = $1 RETURNING *`, [docId]
  );
  await q.query(
    `UPDATE onboarding_pack_items SET returned_document_id = NULL, returned_at = NULL, verification_status = 'pending', verification_mode = NULL, attention_reason = NULL, updated_at = NOW()
      WHERE returned_document_id = $1`, [docId]
  );
  return rows[0] || null;
}

/** A new file for something that was turned down: it is looked at afresh. */
async function reopenRejected(itemId, q = pool) {
  await q.query("UPDATE onboarding_pack_items SET verification_status = 'pending', verification_mode = NULL, attention_reason = NULL, updated_at = NOW() WHERE id = $1 AND verification_status = 'rejected'", [itemId]);
}

async function markItemReturned(itemId, docId, q = pool) {
  await q.query(
    `UPDATE onboarding_pack_items SET returned_document_id = $2, returned_at = COALESCE(returned_at, NOW()), updated_at = NOW() WHERE id = $1`,
    [itemId, docId]
  );
}

async function setItemVerification(itemId, { status, mode, actorId, reason, note }, q = pool) {
  const { rows } = await q.query(
    `UPDATE onboarding_pack_items
        SET verification_status = $2::text, verification_mode = $3,
            verified_at = CASE WHEN $2::text = 'verified' THEN NOW() ELSE NULL END,
            verified_by = CASE WHEN $2::text = 'verified' THEN $4::uuid ELSE NULL END,
            attention_reason = $5, verification_note = COALESCE($6, verification_note), updated_at = NOW()
      WHERE id = $1 RETURNING *`,
    [itemId, status, mode || null, actorId || null, str(reason, 250), str(note, 1000)]
  );
  return rows[0] || null;
}

// ═════════════════════════════════════════════════════════════════════════════
//  THE PROFILE — where reliable values land
// ═════════════════════════════════════════════════════════════════════════════

/** Copy a returned document into pd_documents once, so a credential keeps its evidence attached. */
async function attachOriginal(returnedDoc, { userId, organisationId, title, documentType }) {
  if (!returnedDoc || !userId) return null;
  if (returnedDoc.pd_document_id) return returnedDoc.pd_document_id;
  const wdb = require('./onboarding-workflow-db');
  // The listing rows carry no bytes; read the full row for them.
  const full = await wdb.getReturnedDocument(returnedDoc.assignment_id, returnedDoc.id);
  const bytes = full ? await wdb.readReturnedDocumentBytes(full).catch(() => null) : null;
  if (!bytes) return null;
  const created = await db.createPDDocument({
    userId, organisationId, title: title || returnedDoc.title || returnedDoc.file_name, documentType: documentType || 'onboarding_return',
    fileName: returnedDoc.file_name, fileMime: returnedDoc.file_mime, fileSizeBytes: bytes.length, fileData: bytes.toString('base64'),
  });
  await pool.query(
    `UPDATE pd_documents SET onboarding_assignment_id = $2, sensitivity = 'sensitive', file_sha256 = $3 WHERE id = $1`,
    [created.id, returnedDoc.assignment_id, returnedDoc.file_sha256 || crypto.createHash('sha256').update(bytes).digest('hex')]
  );
  await pool.query('UPDATE onboarding_returned_documents SET pd_document_id = $2 WHERE id = $1', [returnedDoc.id, created.id]);
  return created.id;
}

/** One credential row per (user, type) from onboarding; updated in place as readings improve. */
async function upsertCredentialByType(userId, orgId, { credentialType, credentialName, registrationNumber, issueDate, expiryDate, documentId, detail, status }) {
  const { rows } = await pool.query(
    `SELECT id FROM credentials WHERE user_id = $1 AND credential_type = $2 ORDER BY created_at DESC LIMIT 1`, [userId, credentialType]
  );
  if (rows[0]) {
    const { rows: upd } = await pool.query(
      `UPDATE credentials
          SET credential_name = COALESCE($3, credential_name), registration_number = COALESCE($4, registration_number),
              issue_date = COALESCE($5, issue_date), expiry_date = COALESCE($6, expiry_date), document_id = COALESCE($7, document_id),
              detail = COALESCE(detail, '{}'::jsonb) || $8::jsonb,
              status = CASE WHEN status IN ('missing', 'pending_review') THEN $9 ELSE status END, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 RETURNING *`,
      [rows[0].id, userId, str(credentialName, 255), str(registrationNumber, 100), odb.dateOrNull(issueDate), odb.dateOrNull(expiryDate),
        isUuid(documentId) ? documentId : null, JSON.stringify(detail || {}), status || 'pending_review']
    );
    return upd[0];
  }
  return odb.upsertCredential(userId, orgId, {
    credentialType, credentialName, registrationNumber, issueDate, expiryDate, documentId, detail: detail || {},
    status: status || 'pending_review', lifecycleStatus: 'employer_verification_required',
  });
}

async function upsertIdentity(userId, orgId, { assignmentId, recordKind, evidenceType, nameOnDocument, documentNumber, countryOfIssue, expiryDate, documentId, visaSubclass, workRightsExpiry }) {
  const { rows } = await pool.query(
    `SELECT id FROM employee_identity_records WHERE user_id = $1 AND evidence_type = $2 AND record_kind = $3 ORDER BY created_at DESC LIMIT 1`,
    [userId, evidenceType, recordKind || 'identity']
  );
  if (rows[0]) {
    const encrypted = documentNumber && isEncryptionConfigured() ? encryptField(String(documentNumber)) : null;
    const { rows: upd } = await pool.query(
      `UPDATE employee_identity_records
          SET name_on_document = COALESCE($3, name_on_document), document_number_encrypted = COALESCE($4, document_number_encrypted),
              document_number_last4 = COALESCE($5, document_number_last4), country_of_issue = COALESCE($6, country_of_issue),
              expiry_date = COALESCE($7, expiry_date), document_id = COALESCE($8, document_id), visa_subclass = COALESCE($9, visa_subclass),
              work_rights_expiry = COALESCE($10, work_rights_expiry), copy_retained = copy_retained OR $8 IS NOT NULL, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 RETURNING id`,
      [rows[0].id, userId, str(nameOnDocument, 200), encrypted, documentNumber ? String(documentNumber).slice(-4) : null, str(countryOfIssue, 60),
        odb.dateOrNull(expiryDate), isUuid(documentId) ? documentId : null, str(visaSubclass, 20), odb.dateOrNull(workRightsExpiry)]
    );
    return upd[0];
  }
  return odb.saveIdentityRecord(userId, orgId, {
    assignmentId, recordKind: recordKind || 'identity', evidenceType, nameOnDocument, documentNumber, countryOfIssue, expiryDate, documentId,
    copyRetained: !!documentId, visaSubclass, workRightsExpiry, verificationStatus: 'verification_required',
  });
}

async function upsertVehicle(userId, orgId, { assignmentId, registration, make, model, registrationExpiry, insurancePolicyNumber, insuranceExpiry, documentId }) {
  const { rows } = await pool.query(
    `INSERT INTO employee_vehicles (user_id, organisation_id, assignment_id, registration, make, model, registration_expiry, insurance_policy_number, insurance_expiry, document_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (user_id) DO UPDATE SET
       registration = COALESCE(EXCLUDED.registration, employee_vehicles.registration), make = COALESCE(EXCLUDED.make, employee_vehicles.make),
       model = COALESCE(EXCLUDED.model, employee_vehicles.model), registration_expiry = COALESCE(EXCLUDED.registration_expiry, employee_vehicles.registration_expiry),
       insurance_policy_number = COALESCE(EXCLUDED.insurance_policy_number, employee_vehicles.insurance_policy_number),
       insurance_expiry = COALESCE(EXCLUDED.insurance_expiry, employee_vehicles.insurance_expiry),
       document_id = COALESCE(EXCLUDED.document_id, employee_vehicles.document_id), updated_at = NOW()
     RETURNING *`,
    [userId, orgId, assignmentId || null, str(registration, 20), str(make, 60), str(model, 60), odb.dateOrNull(registrationExpiry),
      str(insurancePolicyNumber, 80), odb.dateOrNull(insuranceExpiry), isUuid(documentId) ? documentId : null]
  );
  return rows[0];
}

async function getVehicle(userId, q = pool) {
  const { rows } = await q.query('SELECT * FROM employee_vehicles WHERE user_id = $1', [userId]);
  return rows[0] || null;
}

async function setEmploymentPay(userId, { payBasis, payRate, hoursPerWeek, employmentType, startDate, endDate }, q = pool) {
  await q.query(
    `UPDATE employment_profiles
        SET pay_basis = COALESCE($2, pay_basis), pay_rate = COALESCE($3, pay_rate), hours_per_week = COALESCE($4, hours_per_week),
            employment_type = COALESCE($5, employment_type), start_date = COALESCE($6, start_date), end_date = COALESCE($7, end_date), updated_at = NOW()
      WHERE user_id = $1`,
    [userId, payBasis || null, payRate == null ? null : Number(payRate), hoursPerWeek == null ? null : Number(hoursPerWeek),
      employmentType || null, odb.dateOrNull(startDate), odb.dateOrNull(endDate)]
  );
}

async function approvePayroll(userId, actorId, q = pool) {
  const { rows } = await q.query(
    `UPDATE payroll_profiles SET bank_status = 'verified', bank_verified_by = $2, bank_verified_at = NOW(), updated_at = NOW(), updated_by = $2
      WHERE user_id = $1 AND bank_status = 'provided' RETURNING user_id, bank_status`, [userId, actorId]
  );
  return rows[0] || null;
}

async function getPayrollApproval(userId, q = pool) {
  const { rows } = await q.query('SELECT bank_status, bank_verified_at, bsb_masked, account_number_last4 FROM payroll_profiles WHERE user_id = $1', [userId]);
  return rows[0] || null;
}

module.exports = {
  setNotProvided, clearNotProvided, checkWithout, reopenRejected,
  isUnread, setDocumentReading, markAllUnread, markUnread, dropOldReadings, reopenMisread,
  setDocumentCheck, unassignDocument,
  upsertCandidate, listCandidates, revealCandidate,
  upsertResolved, listResolved, getResolvedRaw, revealResolved, resolveByOwner, markFieldsApplied,
  listReturns, setDocumentMatch, assignDocumentToItem, markItemReturned, setItemVerification,
  attachOriginal, upsertCredentialByType, upsertIdentity, upsertVehicle, getVehicle, setEmploymentPay,
  approvePayroll, getPayrollApproval,
};
