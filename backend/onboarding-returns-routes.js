'use strict';

/**
 * THE RETURN LEG — routes.
 *
 *   POST …/returns                 upload returned documents (base64), then PROCESS; { background: true } answers once stored
 *   GET  …/returns/status          which documents are still being read
 *   POST …/returns/process         read (fixed rules, no model) → match → reconcile → apply
 *   POST …/returns/:docId/assign   the Owner says which pack item a document answers
 *   POST …/returns/:docId/archive  not one of ours
 *   POST …/fields/:fieldId/resolve the Owner settles a review or a conflict
 *   POST …/pack/items/:itemId/verify | reject
 *   POST …/payroll/approve
 *   GET  …/attention               what genuinely needs the Owner
 *
 * AUTOMATION HANDLES NORMAL ITEMS, THE OWNER HANDLES EXCEPTIONS
 * ─────────────────────────────────────────────────────────────
 * A document that is recognised, matched to its pack item, read reliably and
 * agrees with everything else is applied to the profile and the item is
 * verified — silently. Anything else lands in Requires Your Attention.
 *
 * READING IS RULE-BASED. The pack's own forms are read by
 * onboarding-form-reader.js from their field names and printed labels, with
 * hard-coded rules for what must be filled and what a valid value is. No
 * model reads a returned document.
 */

const express = require('express');
const router = express.Router();

const odb = require('./onboarding-db');
const wdb = require('./onboarding-workflow-db');
const pdb = require('./onboarding-pack-db');
const rdb = require('./onboarding-returns-db');
const extraction = require('./onboarding-extraction');
const { inWords } = require('./onboarding-document-check');
const documentReader = require('./onboarding-document-reader');
const documentCheck = require('./onboarding-document-check');
const reconcile = require('./onboarding-reconcile');
const attention = require('./onboarding-attention');
const sync = require('./onboarding-profile-sync');
const manual = require('./onboarding-manual');
const { auditOnboarding } = require('./onboarding-audit');
const { requireAuth, requirePermission } = require('./permissions');
const log = require('./logger').createLogger('onboarding-returns');

const orgOf = (req) => req.user?.organisation_id || null;
const { isUuid, str } = odb;
const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log.error('returns route error', { error: err, path: req.path });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});
const notFound = (res) => res.status(404).json({ error: 'Not found' });

async function loadRecord(req) {
  if (!isUuid(req.params.id)) return null;
  return odb.getAssignment(orgOf(req), req.params.id);
}

// ── Matching a document to a pack item ──────────────────────────────────────

/** document kind → pack item codes it answers, in preference order. */
const KIND_TO_CODES = {
  contract: ['PACK_CONTRACT'], new_employee_details: ['PACK_NEW_EMPLOYEE_DETAILS'], super_choice: ['PACK_SUPER_CHOICE'],
  tax_summary: ['REQ_TAX_SETUP'], fair_work_statement: ['PACK_FWIS', 'REQ_FWIS', 'REQ_CEIS', 'REQ_FTCIS'],
  // The contract-type statements go out with the FWIS and, like it, come back for reading only.
  ftcis: ['PACK_FTCIS', 'REQ_FTCIS'], ceis: ['PACK_CEIS', 'REQ_CEIS'],
  passport: ['REQ_IDENTITY', 'REQ_RIGHT_TO_WORK', 'PACK_PASSPORT_VISA'], visa: ['REQ_RIGHT_TO_WORK', 'PACK_PASSPORT_VISA'],
  drivers_licence: ['REQ_DRIVERS_LICENCE', 'REQ_IDENTITY'], police_check: ['PACK_POLICE_CHECK', 'REQ_POLICE_CHECK'],
  ndis_screening: ['REQ_NDIS_SCREENING'], wwcc: ['REQ_WWCC'], ahpra: ['REQ_AHPRA'], first_aid: ['PACK_FIRST_AID'], cpr: ['PACK_FIRST_AID', 'PACK_CPR'],
  qualification: ['REQ_QUALIFICATION'], vehicle: ['REQ_VEHICLE', 'REQ_DRIVERS_LICENCE'], insurance: ['REQ_PII', 'REQ_VEHICLE'], identity_other: ['REQ_IDENTITY'],
  privacy_agreement: ['IND_PRIVACY_AGREEMENT'], code_of_conduct: ['IND_CODE_OF_CONDUCT'], handbook_acknowledgement: ['IND_HANDBOOK'],
};
const FILENAME_HINTS = [
  [/contract/i, 'contract'], [/employee.?details|new.?employee|personal.?details/i, 'new_employee_details'], [/super/i, 'super_choice'],
  [/ftcis|fixed.?term.?contract/i, 'ftcis'], [/ceis|casual.?employment/i, 'ceis'], [/fwis|fair.?work/i, 'fair_work_statement'], [/tax|tfn|ato/i, 'tax_summary'], [/passport/i, 'passport'], [/visa|vevo/i, 'visa'], [/licen[cs]e/i, 'drivers_licence'],
  [/police|npc/i, 'police_check'], [/ndis|screening/i, 'ndis_screening'], [/wwcc|working.?with.?children/i, 'wwcc'], [/ahpra/i, 'ahpra'],
  [/first.?aid/i, 'first_aid'], [/cpr/i, 'cpr'], [/vehicle|rego|registration/i, 'vehicle'], [/insurance|indemnity/i, 'insurance'],
  [/privacy|confidential/i, 'privacy_agreement'], [/code.?of.?conduct/i, 'code_of_conduct'], [/handbook/i, 'handbook_acknowledgement'],
  [/qualification|degree|transcript|testamur/i, 'qualification'],
];

/** "05 - FTCIS.pdf" against an item titled "FTCIS": the file's name, minus its
 * numbering and extension, contains the item's title (or the other way round). */
const nameKey = (v) => String(v || '').replace(/\.[a-z0-9]+$/i, '').replace(/^[\s\d._-]+/, '').replace(/[^a-z0-9]+/gi, '').toLowerCase();
function itemNamedLike(doc, packItems) {
  const keys = [nameKey(doc.file_name), nameKey(doc.title)].filter((k) => k.length >= 4);
  // The closest name wins: "FTCIS" exactly over "FWIS (and FTCIS/CEIS)" merely mentioning it.
  const rank = (t) => (keys.some((k) => k === t) ? 3 : keys.some((k) => k.includes(t)) ? 2 : keys.some((k) => t.includes(k)) ? 1 : 0);
  let best = null; let bestRank = 0;
  for (const p of packItems) {
    const t = nameKey(p.title); if (t.length < 4) continue;
    const r = rank(t); if (r > bestRank) { best = p; bestRank = r; }
  }
  return best;
}

function matchDocument(doc, classification, packItems) {
  const included = packItems.filter((p) => p.status === 'included');
  let kind = classification ? classification.kind : null; let confidence = classification ? classification.confidence : 'low';
  if (!kind || kind === 'unrecognised' || kind === 'other') {
    const hint = FILENAME_HINTS.find(([re]) => re.test(`${doc.title || ''} ${doc.file_name || ''}`));
    if (hint) { kind = hint[1]; confidence = 'medium'; }
  }
  const known = kind && kind !== 'unrecognised' && kind !== 'other';
  const codes = known ? (KIND_TO_CODES[kind] || []) : [];
  // A signed policy acknowledgement answers the induction item whose title it names.
  // A file named for an item that comes back for reading only (an added FTCIS,
  // say) is placed on that item so it need not be registered by hand.
  const item = codes.map((c) => included.find((p) => p.code === c)).find(Boolean)
    || (kind === 'policy_acknowledgement' ? included.find((p) => p.phase === 'induction' && p.employee_returns && new RegExp(String(doc.title || doc.file_name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z]+/gi, '.*'), 'i').test(p.title)) : null)
    || (known ? included.find((p) => p.employee_returns && new RegExp(kind.replace(/_/g, '.?'), 'i').test(p.title)) : null)
    || itemNamedLike(doc, included)
    // A statement with no slot of its own sits with the FWIS it went out with.
    || ((kind === 'ftcis' || kind === 'ceis') ? included.find((p) => p.code === 'PACK_FWIS') : null) || null;
  if (!item && !known) return { kind: kind || 'unrecognised', item: null, confidence: 'low' };
  return { kind: kind || 'unrecognised', item, confidence: item ? (known ? confidence : 'medium') : 'low' };
}

/** Which resolved fields a pack item's verification depends on. */
const ITEM_FIELDS = {
  PACK_CONTRACT: ['employment_type', 'start_date', 'hours_per_week', 'salary_annual', 'hourly_rate'],
  PACK_NEW_EMPLOYEE_DETAILS: ['legal_first_name', 'surname', 'date_of_birth', 'mobile', 'address_line1', 'emergency_name', 'emergency_phone', 'bsb', 'account_number'],
  PACK_SUPER_CHOICE: ['super_fund_name', 'super_usi', 'super_member_number'],
  REQ_DRIVERS_LICENCE: ['drivers_licence_number', 'drivers_licence_expiry'], PACK_POLICE_CHECK: ['police_check_date'],
  REQ_NDIS_SCREENING: ['ndis_screening_number', 'ndis_screening_expiry'], REQ_WWCC: ['wwcc_number', 'wwcc_expiry'],
  REQ_AHPRA: ['ahpra_registration_number', 'ahpra_expiry'], PACK_FIRST_AID: ['first_aid_expiry'], PACK_CPR: ['cpr_expiry'],
  PACK_PASSPORT_VISA: ['passport_number', 'passport_expiry'], REQ_VEHICLE: ['vehicle_registration'], REQ_PII: ['insurance_policy_expiry'],
  // Nothing is read from a degree certificate: naming a key that never has a reading keeps it for a person to check.
  REQ_QUALIFICATION: ['qualification'],
};

const { createQueue, createLocks } = require('./onboarding-returns-queue');
const withRecordLock = createLocks();
const MAX_READ_ATTEMPTS = 2;

/** Read ONE document and keep everything the reading said on its row. Its text status is written last: until then it is unread. */
async function readOne(assignment, d) {
  const out = { read: 0, unreadable: 0, candidates: 0 };
  const full = await wdb.getReturnedDocument(assignment.id, d.id);
  if (!full) return out;
  const bytes = await wdb.readReturnedDocumentBytes(full).catch(() => null);
  if (!bytes) {
    await giveUpReading(full.id, 'The stored file could not be opened — upload it again');
    out.unreadable = 1;
    return out;
  }
  // Whatever shape it came back in — the fillable PDF, the Word copy, a print, a scan, a photo — it is read: by its
  // fields, its text layer, or local OCR (onboarding-document-reader). The file name only hints at what it is.
  const hint = FILENAME_HINTS.find(([re]) => re.test(`${full.title || ''} ${full.file_name || ''}`));
  const read = await documentReader.readDocument({ buffer: bytes, mime: full.file_mime, kindHint: hint ? hint[1] : null }).catch((err) => { log.warn('document reading failed', { error: err && err.message, documentId: full.id }); return null; });
  const reading = read && read.reading;
  if (reading) {
    for (const c of reading.candidates) {
      await rdb.upsertCandidate({ organisationId: assignment.organisation_id, assignmentId: assignment.id, runId: null, field: { key: c.key, value: c.value, confidence: c.confidence, sourceDocumentId: full.id, sourceLabel: full.title || full.file_name, sourcePage: c.page } });
      out.candidates += 1;
    }
    await rdb.reopenMisread(assignment.id, full.id, reading.candidates);
    await rdb.dropOldReadings(assignment.id, full.id, reading.candidates.map((c) => c.key));
    await rdb.setDocumentCheck(full.id, reading.check);
  } else if (!full.check_result || full.check_result.reading || full.check_result.status === 'unreadable') {
    // A check that failed (or never ran) is worth another go: the reader may have been fixed since the upload.
    await rdb.setDocumentCheck(full.id, await documentCheck.checkDocument({ buffer: bytes, mime: full.file_mime }));
  }
  const text = await extraction.readDocumentText(bytes, full.file_mime);
  await rdb.setDocumentReading(full.id, { kind: reading ? reading.kind : (!hint && read && read.headed) || null, signed: reading ? reading.signed : null });
  await wdb.setReturnedDocumentText(full.id, { textStatus: text.status, textChars: text.chars, pageCount: text.pages.length });
  if (text.status === 'extracted' || reading || (read && read.text.source === 'ocr')) out.read = 1; else out.unreadable = 1;
  return out;
}

/** A document that cannot be read is said to be so, and left for a person: it is never read forever. */
async function giveUpReading(docId, message, code = 'unreadable') {
  await rdb.setDocumentCheck(docId, { status: 'unreadable', method: 'none', fields: [], issues: [{ code, message }], checkedAt: new Date().toISOString() });
  await rdb.setDocumentReading(docId, { kind: null, signed: null });
  await wdb.setReturnedDocumentText(docId, { textStatus: 'failed' });
}

/** Why a reading failed, said truthfully: a fault of the portal's own is never put down to the document. */
const giveUpOn = (docId, err) => (err && err.code === 'ENCRYPTION_UNAVAILABLE'
  ? giveUpReading(docId, 'The portal could not store these details securely. This is a settings fault, not a problem with the file: re-read it once the setting is fixed', 'storage_unavailable')
  : giveUpReading(docId, 'This file could not be read automatically — check it by eye'));

/**
 * THE PROCESS. Reads the documents that have not been read, then settles the
 * record (settleReturns). A document is read ONCE: reading every file again for
 * each new one is what made uploads slower with every document added.
 *
 *   read  'unread' (default) | 'all' (read everything again) | 'none' (settle only)
 */
async function processReturns(req, assignment, { read = 'unread' } = {}) {
  const totals = { read: 0, unreadable: 0, candidates: 0 };
  if (read !== 'none') {
    if (read === 'all') await rdb.markAllUnread(assignment.id);
    for (const d of (await rdb.listReturns(assignment.id)).filter(rdb.isUnread)) {
      const one = await readOne(assignment, d).catch(async (err) => {
        if (err.code !== 'ENCRYPTION_UNAVAILABLE') throw err;
        log.warn('details could not be stored', { error: err.message, documentId: d.id });
        await giveUpOn(d.id, err); return { read: 0, unreadable: 1, candidates: 0 };
      });
      totals.read += one.read; totals.unreadable += one.unreadable; totals.candidates += one.candidates;
    }
  }
  return withRecordLock(assignment.id, () => settleReturns(req, assignment, totals));
}

/** The background worker: one document, then settle so it shows up straight away. True while more are waiting. */
async function readNext(assignmentId, ctx) {
  const assignment = await odb.getAssignment(ctx.organisationId, assignmentId);
  if (!assignment) return false;
  const waiting = (await rdb.listReturns(assignmentId)).filter(rdb.isUnread);
  if (!waiting.length) return false;
  const d = waiting[0];
  // Counted before the attempt: a file that brings the server down is not retried without end.
  const attempts = d.check_result && d.check_result.reading ? Number(d.check_result.attempts) || 1 : 0;
  let one = { read: 0, unreadable: 1, candidates: 0 };
  if (attempts >= MAX_READ_ATTEMPTS) await giveUpReading(d.id, 'This file could not be read automatically — check it by eye');
  else {
    await rdb.setDocumentCheck(d.id, { status: 'unchecked', method: 'none', reading: true, attempts: attempts + 1, fields: [], issues: [] });
    try { one = await readOne(assignment, d); } catch (err) {
      log.warn('background reading gave up on a document', { error: err && err.message, documentId: d.id });
      await giveUpOn(d.id, err);
    }
  }
  const processed = await withRecordLock(assignmentId, () => settleReturns(ctx, assignment, one));
  if (waiting.length === 1) await auditOnboarding(ctx, 'returns_processed', { targetType: 'onboarding_assignment', targetId: assignmentId, metadata: { assignmentId, ...summaryMeta(processed) } });
  return true;
}
const readingQueue = createQueue(readNext);

/** Start reading in the background, as the person who asked. Only who they are is kept, never their request. */
function readInBackground(user, ip, assignment) {
  readingQueue.add(assignment.id, { user, ip, organisationId: assignment.organisation_id });
}

/**
 * Matches the documents that have been read to their pack items, reconciles
 * every reading, applies what is reliable to the profile, and verifies items
 * the automation can vouch for.
 */
async function settleReturns(req, assignment, totals) {
  const out = { read: totals.read, unreadable: totals.unreadable, matched: 0, unrecognised: 0, candidates: totals.candidates, reliable: 0, review: 0, conflict: 0, applied: [], autoVerified: 0, aiUsed: false };
  const docs = await rdb.listReturns(assignment.id);
  const packItems = await pdb.listItems(assignment.id);
  if (!docs.length) return out;
  const runId = null;

  // 2. A form the rules did not recognise keeps whatever was read before;
  //    a recognised one replaces its earlier readings (upsertCandidate is per
  //    document and field). Readings of a document that is no longer active
  //    are excluded by listCandidates.

  // 3. Match every active document to its pack item.
  for (const d of docs) {
    if (rdb.isUnread(d)) continue;
    // What the reading said it is (or, failing that, what its name said last time).
    const c = d.document_kind && d.document_kind !== 'unrecognised' ? { kind: d.document_kind, confidence: d.match_confidence || 'medium', signed: null } : null;
    // Held by the Owner (taken out of a slot): the automation does not put it back.
    if (d.match_status === 'manual' && !d.pack_item_id) { out.unrecognised += 1; continue; }
    const m = matchDocument(d, c, packItems);
    // Placed by a person: it stays where they put it, whatever its name suggests.
    if (d.match_status === 'manual') {
      await rdb.setDocumentMatch(d.id, { matchStatus: 'manual', matchConfidence: 'high', documentKind: m.kind, signatureStatus: null });
      await rdb.markItemReturned(d.pack_item_id, d.id);
      out.matched += 1;
    } else if (m.item) {
      // Turned down by a person: it stays so until something new is handed in for it.
      if (d.match_status !== 'matched') await rdb.reopenRejected(m.item.id);
      await rdb.setDocumentMatch(d.id, { packItemId: m.item.id, matchStatus: 'matched', matchConfidence: m.confidence, documentKind: m.kind, signatureStatus: null });
      await rdb.markItemReturned(m.item.id, d.id);
      out.matched += 1;
    } else {
      await rdb.setDocumentMatch(d.id, { matchStatus: 'unrecognised', matchConfidence: 'low', documentKind: m.kind, signatureStatus: null });
      out.unrecognised += 1;
    }
  }

  // 4. Reconcile every field that has a document reading.
  const candidates = await rdb.listCandidates(assignment.id);
  const cands = candidates.map((c) => ({
    key: c.field_key, value: rdb.revealCandidate(c), confidence: c.confidence, sourceKind: 'document',
    sourceLabel: c.pack_item_title || c.source_title || c.source_file_name || 'Returned document', sourceDocumentId: c.source_document_id, candidateId: c.id,
  })).filter((c) => c.value != null);
  const results = reconcile.reconcileAll(cands, assignment);
  for (const r of results) {
    const best = r.options.find((o) => o.value === r.value) || r.options[0] || {};
    await rdb.upsertResolved({
      organisationId: assignment.organisation_id, assignmentId: assignment.id, runId, key: r.key, outcome: r.outcome, value: r.value,
      confidence: r.confidence, reason: r.reason, options: r.options, source: { sourceDocumentId: best.sourceDocumentId, sourceLabel: best.sourceLabel },
    });
    out[r.outcome] += 1;
  }

  // 5. Apply what is reliable or settled.
  const fresh = await odb.getAssignment(assignment.organisation_id, assignment.id);
  const docsNow = await rdb.listReturns(assignment.id);
  const synced = await sync.syncProfile({ assignment: fresh, returnedDocuments: docsNow });
  out.applied = synced.written;

  // 6. Verify items the automation can vouch for.
  const resolved = await rdb.listResolved(assignment.id);
  const byKey = new Map(resolved.map((r) => [r.field_key, r]));
  // Read afresh: what was just settled may have filled a gap.
  const docsByItem = new Map();
  for (const d of await rdb.listReturns(assignment.id)) if (d.pack_item_id) docsByItem.set(d.pack_item_id, [...(docsByItem.get(d.pack_item_id) || []), d]);
  // Every field a document contributed to: an item is not settled while any of them is.
  const keysByDoc = new Map();
  for (const c of candidates) { if (!keysByDoc.has(c.source_document_id)) keysByDoc.set(c.source_document_id, new Set()); keysByDoc.get(c.source_document_id).add(c.field_key); }
  for (const item of await pdb.listItems(assignment.id)) {
    if (item.status !== 'included' || !item.employee_returns) continue;
    // Every file on the item counts, not only the last one in.
    const own = docsByItem.get(item.id) || [];
    if (!own.length || own.some(rdb.isUnread)) continue;
    // A person's decision stands, either way, until a person changes it or a new file arrives.
    if (['verified', 'rejected'].includes(item.verification_status) && item.verification_mode === 'owner') continue;
    const keys = [...new Set([...(ITEM_FIELDS[item.code] || []), ...own.flatMap((d) => [...(keysByDoc.get(d.id) || [])])])];
    // What was marked "Not provided" is settled, but it is not something the portal read.
    const settled = keys.map((k) => byKey.get(k)).filter(Boolean);
    const readings = settled.filter((r) => r.status !== 'rejected');
    const unsettled = readings.some((r) => r.status === 'proposed');
    const signatureMissing = unsignedOf(own).length > 0;
    const statutory = attention.STATUTORY.has(item.code);
    // A missing signature is reported against the document (Requires Your
    // Attention → missing signature); the item simply stays unverified.
    if (signatureMissing) { if (item.verification_status !== 'pending') await rdb.setItemVerification(item.id, { status: 'pending', mode: null, reason: null }); continue; }
    if (unsettled) { await rdb.setItemVerification(item.id, { status: 'pending', mode: null, reason: null }); continue; }
    // The portal's own reading found blank fields: the item is never verified silently.
    const gaps = gapsOf(own);
    if (gaps.length && item.verification_mode !== 'owner') {
      if (item.verification_status !== 'attention') await rdb.setItemVerification(item.id, { status: 'attention', mode: 'auto', reason: str(`Blank fields: ${gaps.join('; ')}`, 250) });
      continue;
    }
    // Its gaps have been settled since: it is looked at afresh.
    if (item.verification_status === 'attention' && /^Blank fields/.test(item.attention_reason || '')) { await rdb.setItemVerification(item.id, { status: 'pending', mode: null, reason: null }); item.verification_status = 'pending'; }
    // Identity and work rights are never vouched for from a file name alone, whichever way the person was onboarded.
    if (item.requires_verification && !readings.length && ['REQ_IDENTITY', 'REQ_RIGHT_TO_WORK'].includes(item.code)) {
      if (item.verification_status !== 'attention') await rdb.setItemVerification(item.id, { status: 'attention', mode: 'auto', reason: 'Received — look at the document and verify it' });
      continue;
    }
    if (!item.requires_verification || (!statutory && (readings.length > 0 || !keys.length))) {
      if (item.verification_status !== 'verified') { await rdb.setItemVerification(item.id, { status: 'verified', mode: 'auto', reason: null, note: 'Verified automatically: recognised, read reliably, nothing in conflict' }); out.autoVerified += 1; }
    } else if (!statutory && keys.length && !readings.length && item.verification_status === 'pending') {
      // Recognised, but none of its details could be read: a person has to look at it.
      await rdb.setItemVerification(item.id, { status: 'attention', mode: 'auto', reason: settled.length ? 'Received — look at the document and verify it' : 'Received, but its details could not be read — check the document and verify it' });
    }
  }

  // 6b. A tax summary in hand settles the tax line of payroll.
  if (fresh.user_id && docsNow.some((d) => d.document_kind === 'tax_summary')) {
    const taxDoc = docsNow.find((d) => d.document_kind === 'tax_summary');
    const documentId = await rdb.attachOriginal(taxDoc, { userId: fresh.user_id, organisationId: fresh.organisation_id, title: 'Employee Tax Details Summary', documentType: 'tax_summary' });
    await odb.savePayrollTax(fresh.user_id, fresh.organisation_id, { merge: true, assignmentId: fresh.id, taxSetupStatus: 'employee_completed', taxSubmissionMethod: 'ato_online_services', taxSummaryDocumentId: documentId }, req.user ? req.user.id : null).catch((err) => log.warn('tax summary not recorded', { error: err }));
  }

  // 7. The record moves.
  await odb.pool.query(
    `UPDATE onboarding_assignments SET status = CASE WHEN status = 'starter_pack_sent' THEN 'documents_received' ELSE status END,
        documents_received_at = COALESCE(documents_received_at, NOW()), extraction_completed_at = CASE WHEN $2::boolean THEN NOW() ELSE extraction_completed_at END,
        last_activity_at = NOW(), updated_at = NOW() WHERE id = $1`, [assignment.id, out.candidates > 0]
  );
  await syncProgress(req, await odb.getAssignment(assignment.organisation_id, assignment.id));
  return out;
}

/**
 * PROGRESS. Account and training items follow their internal task; a phase
 * completes when every required tracked item is done; Phase 3 complete means
 * the person is activated and the record closes.
 */
async function syncProgress(req, assignment) {
  const jdb = require('./onboarding-journey-db');
  const inductionRules = require('./onboarding-induction');
  const tasks = await jdb.listTasks(assignment.id);
  const items = await pdb.listItems(assignment.id);
  for (const it of items) {
    if (it.status !== 'included') continue;
    if (it.item_kind !== 'document' && it.linked_task_code) {
      const t = tasks.find((x) => x.code === it.linked_task_code);
      const done = !!t && (t.status === 'done' || t.status === 'skipped');
      if (done !== !!it.completed_at) await pdb.setItemCompleted(assignment.id, it.code, done);
    } else if (it.item_kind === 'document' && it.employee_returns && !it.requires_verification && it.returned_at && it.verification_status === 'pending') {
      // An acknowledgement that came back (signed) is complete on return.
      const doc = (await rdb.listReturns(assignment.id)).find((d) => d.id === it.returned_document_id);
      if (doc && !rdb.isUnread(doc) && doc.signature_status !== 'missing' && !(doc.check_result && doc.check_result.status === 'attention')) await rdb.setItemVerification(it.id, { status: 'verified', mode: 'auto', reason: null, note: 'Returned and acknowledged' });
    }
  }
  const after = await pdb.listItems(assignment.id);
  // What was marked not applicable is set aside and does not hold the stage open.
  const docReq = after.filter((i) => i.phase === 'documentation' && i.status === 'included' && i.required && i.employee_returns && i.verification_status !== 'not_applicable');
  const docDone = docReq.length > 0 && docReq.every((i) => i.verification_status === 'verified');
  if (docDone && !assignment.documentation_completed_at) {
    await odb.pool.query('UPDATE onboarding_assignments SET documentation_completed_at = NOW(), updated_at = NOW() WHERE id = $1', [assignment.id]);
  }
  // Stage 2 complete: the portal sets the person up by itself (account,
  // activation, Microsoft 365 links). Runs again on later syncs until the
  // record is activated, so a blocker that clears is picked up.
  if (docDone && !['activated', 'completed', 'cancelled', 'archived'].includes(assignment.status)) {
    try {
      await require('./onboarding-autosetup').afterDocumentationComplete({
        req, assignment: await odb.getAssignment(assignment.organisation_id, assignment.id),
        actor: req.user ? { id: req.user.id, name: req.user.name, email: req.user.email } : null,
      });
    } catch (err) {
      log.error('automatic set-up failed', { error: err, assignmentId: assignment.id });
    }
  }
  // Manual onboarding: what is on file is ticked off in the starter's own list.
  await manual.syncRequirements(await odb.getAssignment(assignment.organisation_id, assignment.id));
  const ind = inductionRules.inductionComplete(after.filter((i) => i.phase === 'induction'));
  if (assignment.induction_sent_at && ind.complete && !assignment.induction_completed_at) {
    await odb.pool.query('UPDATE onboarding_assignments SET induction_completed_at = NOW(), updated_at = NOW() WHERE id = $1', [assignment.id]);
    await completeOnboarding(req, await odb.getAssignment(assignment.organisation_id, assignment.id));
  }
  return { documentationComplete: docDone, induction: ind };
}

/**
 * The induction pack is complete. This NEVER activates anyone (owner decision
 * 2): activation is the Owner's Activate button. An already-activated record
 * closes here only if every internal setup task is also done (audit B-8).
 */
async function completeOnboarding(req, assignment) {
  if (assignment.status !== 'activated') return;
  const closed = await require('./onboarding-lifecycle').completeIfFinished(assignment.id);
  if (closed) {
    await auditOnboarding(req, 'onboarding_completed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, subjectUserId: assignment.user_id } });
  }
}

/** The attention list for a record, assembled from every source. */
async function attentionFor(assignment) {
  const [docs, items, fields, tasks] = await Promise.all([
    rdb.listReturns(assignment.id), pdb.listItems(assignment.id), rdb.listResolved(assignment.id),
    require('./onboarding-journey-db').listTasks(assignment.id),
  ]);
  const credentials = assignment.user_id ? await odb.listCredentialsForUser(assignment.user_id) : [];
  const payrollRow = assignment.user_id ? await rdb.getPayrollApproval(assignment.user_id) : null;
  const payroll = payrollRow ? { bankStatus: payrollRow.bank_status, bankVerifiedAt: payrollRow.bank_verified_at, bsbMasked: payrollRow.bsb_masked, accountLast4: payrollRow.account_number_last4 } : null;
  const shaped = fields.map((f) => ({
    id: f.id, key: f.field_key, label: f.label, outcome: f.outcome, status: f.status, reason: f.outcome_reason,
    value: f.sensitivity === 'sensitive' ? f.value_masked : f.value_text, conflict_options: f.conflict_options || [],
    title: f.outcome === 'conflict' ? reconcile.conflictTitle(f.field_key) : null, source_document_id: f.source_document_id || null,
  }));
  return attention.buildAttention({ returnedDocuments: docs, packItems: items, fields: shaped, credentials, payroll, tasks, assignment });
}

// ═════════════════════════════════════════════════════════════════════════════

router.use('/api/onboarding/journey', requireAuth);

const returnsZip = require('./onboarding-returns-zip');

/** Base64 upload → { buffer, fileName, fileMime } or { error }. Returned documents may be scans, Word files, text, or a ZIP of those. */
function readReturn(f) {
  if (!f || !f.fileData || typeof f.fileData !== 'string') return { error: 'No file was received.' };
  if (f.fileData.length > 14 * 1024 * 1024) return { error: 'That file is too large (10 MB limit).' };
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(f.fileData.slice(0, 1000))) return { error: 'The file could not be read.' };
  const fileMime = String(f.fileMime || '').toLowerCase();
  const exts = returnsZip.isZipMime(fileMime) ? ['zip'] : RETURN_MIMES[fileMime];
  if (!exts) return { error: 'That file type is not accepted. Use PDF, Word, PNG, JPEG, text or a ZIP of those.' };
  const fileName = String(f.fileName || '').trim().slice(0, 255);
  if (!fileName || /[/\\]|\.\./.test(fileName)) return { error: 'The file name is not valid.' };
  if (!exts.includes(fileName.split('.').pop().toLowerCase())) return { error: 'The file name does not match its type.' };
  const buffer = Buffer.from(f.fileData, 'base64');
  if (!buffer.length) return { error: 'The file is empty.' };
  return { buffer, fileName, fileMime };
}
const RETURN_MIMES = { 'application/pdf': ['pdf'], 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'application/msword': ['doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'], 'text/plain': ['txt'] };

/** The unsigned documents on an item that no signed copy of the same document has replaced. */
function unsignedOf(docs) {
  return docs.filter((d) => d.signature_status === 'missing' && !docs.some((o) => o !== d && o.signature_status === 'present' && o.document_kind === d.document_kind));
}
/** What is still missing across an item's files. A complete later copy of the same document replaces an earlier one. */
function gapsOf(docs) {
  const replaced = (d, n) => docs.slice(n + 1).some((o) => o.document_kind === d.document_kind && o.check_result && o.check_result.status === 'ok' && (o.check_result.fields || []).length);
  return [...new Set(docs.flatMap((d, n) => (d.check_result && d.check_result.status === 'attention' && !replaced(d, n) ? (d.check_result.issues || []).map((i) => i.message) : [])))];
}
/** Everything a person should know before they verify an item themselves. Empty when there is nothing. */
async function outstandingOn(assignmentId, item) {
  const docs = (await rdb.listReturns(assignmentId)).filter((d) => d.pack_item_id === item.id);
  if (!docs.length) return item.employee_returns ? ['No document is on file for this'] : [];
  if (docs.some(rdb.isUnread)) return ['A document is still being read'];
  const ids = new Set(docs.map((d) => d.id));
  const open = (await rdb.listResolved(assignmentId)).filter((f) => f.status === 'proposed' && (ids.has(f.source_document_id) || (f.conflict_options || []).some((o) => ids.has(o.sourceDocumentId))));
  return [...new Set([
    ...(unsignedOf(docs).length ? ['No signature was found'] : []),
    ...docs.filter((d) => d.check_result && d.check_result.status === 'unreadable').map(() => 'The portal could not read a document'),
    ...gapsOf(docs).filter((m) => !/^Signature\b.* is empty$/.test(m)).map(inWords),
    ...open.map((f) => `${f.label}: ${f.outcome === 'conflict' ? 'the sources disagree' : 'not confirmed yet'}`),
  ])];
}

/** Upload one or more returned documents, then process everything. */
router.post('/api/onboarding/journey/records/:id/returns', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const files = Array.isArray(req.body?.files) ? req.body.files : (req.body?.fileData ? [req.body] : []);
  if (!files.length) return res.status(400).json({ error: 'No files were received.' });
  if (files.length > 12) return res.status(413).json({ error: 'Upload at most 12 files at a time.' });
  const stored = []; const rejected = [];
  // A ZIP is a folder of returns: each entry is stored as its own document.
  const incoming = [];
  for (const f of files) {
    const up = readReturn(f);
    if (up.error) { rejected.push({ fileName: f.fileName, reason: up.error }); continue; }
    if (returnsZip.isZipMime(up.fileMime)) {
      const expanded = await returnsZip.expandZip(up.buffer);
      for (const r of expanded.rejected) rejected.push({ fileName: `${up.fileName} › ${r.fileName}`, reason: r.reason });
      for (const e of expanded.files) incoming.push({ buffer: e.buffer, fileName: e.fileName, fileMime: e.fileMime, title: e.title, packItemId: null, fromZip: up.fileName });
      if (!expanded.files.length && !expanded.rejected.length) rejected.push({ fileName: up.fileName, reason: 'The ZIP holds no documents.' });
      continue;
    }
    incoming.push({ buffer: up.buffer, fileName: up.fileName, fileMime: up.fileMime, title: str(f.title, 250) || up.fileName, packItemId: f.packItemId, fromZip: null });
  }
  const background = req.body?.background === true;
  for (const f of incoming) {
    const store = () => wdb.createReturnedDocument({
      organisationId: orgOf(req), assignmentId: assignment.id, title: f.title, fileName: f.fileName, fileMime: f.fileMime,
      buffer: f.buffer, uploadedBy: req.user.id, textStatus: 'pending',
    });
    // The same file sent twice at once: the second is the duplicate of the first.
    const { row, duplicate } = await store().catch((err) => { if (err.code === '23505') return store(); throw err; });
    // Only a slot on THIS record; a file already placed somewhere stays there.
    const slot = f.packItemId && isUuid(f.packItemId) && (!duplicate || !row.pack_item_id) ? await pdb.getItem(assignment.id, f.packItemId) : null;
    if (slot) { await rdb.assignDocumentToItem(row.id, slot.id); await rdb.markItemReturned(slot.id, row.id); }
    stored.push({ id: row.id, fileName: row.file_name, duplicate, fromZip: f.fromZip });
    if (!duplicate) await auditOnboarding(req, 'returned_document_uploaded', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: row.id, sha256: row.file_sha256, bytes: row.file_size_bytes, fromZip: !!f.fromZip } });
  }
  if (!incoming.length) return res.status(400).json({ error: rejected[0] ? rejected[0].reason : 'No files were received.', rejected });
  // Stored is safe: answer now, read afterwards.
  if (background) {
    readInBackground(req.user, req.ip, assignment);
    return res.status(202).json({ ok: true, stored, rejected, background: true });
  }
  let processed = null;
  try { processed = await processReturns(req, assignment); } catch (err) {
    if (err.code === 'ENCRYPTION_UNAVAILABLE') return res.status(503).json({ error: 'Field encryption is not configured.', code: 'ENCRYPTION_UNAVAILABLE' });
    throw err;
  }
  await auditOnboarding(req, 'returns_processed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, ...summaryMeta(processed) } });
  res.status(201).json({ ok: true, stored, rejected, processed, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
}));

const summaryMeta = (p) => (p ? { read: p.read, matched: p.matched, unrecognised: p.unrecognised, candidates: p.candidates, reliable: p.reliable, review: p.review, conflict: p.conflict, autoVerified: p.autoVerified, applied: p.applied.length, aiUsed: p.aiUsed } : {});

router.post('/api/onboarding/journey/records/:id/returns/process', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  if (req.body?.background === true) {
    await rdb.markAllUnread(assignment.id);
    readInBackground(req.user, req.ip, assignment);
    return res.status(202).json({ ok: true, background: true });
  }
  let processed;
  try { processed = await processReturns(req, assignment, { read: 'all' }); } catch (err) {
    if (err.code === 'ENCRYPTION_UNAVAILABLE') return res.status(503).json({ error: 'Field encryption is not configured.', code: 'ENCRYPTION_UNAVAILABLE' });
    throw err;
  }
  await auditOnboarding(req, 'returns_processed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, ...summaryMeta(processed) } });
  res.json({ ok: true, processed, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
}));

/** Read one document again, in the background: the reader has been improved, or the first reading was poor. */
router.post('/api/onboarding/journey/records/:id/returns/:docId/reread', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = isUuid(req.params.docId) ? (await rdb.listReturns(assignment.id)).find((d) => d.id === req.params.docId) : null;
  if (!doc) return notFound(res);
  await rdb.markUnread(doc.id);
  readInBackground(req.user, req.ip, assignment);
  await auditOnboarding(req, 'returned_document_reread', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id } });
  res.status(202).json({ ok: true, background: true });
}));

/**
 * How the reading is going. Also what restarts it: documents left unread by a
 * server restart are picked up here, in the name of whoever uploaded them.
 */
router.get('/api/onboarding/journey/records/:id/returns/status', requirePermission('onboarding.view'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const [docs, items] = await Promise.all([rdb.listReturns(assignment.id), pdb.listItems(assignment.id)]);
  const unread = docs.filter(rdb.isUnread);
  if (unread.length && !readingQueue.has(assignment.id)) {
    const { rows } = await odb.pool.query('SELECT id, name, email, role, organisation_id FROM users WHERE id = $1', [unread[0].uploaded_by]);
    readInBackground(rows[0] || null, null, assignment);
  }
  const titles = new Map(items.map((i) => [i.id, i.title]));
  res.json({ ok: true, reading: unread.length, documents: docs.map((d) => ({
    id: d.id, reading: rdb.isUnread(d), placedAs: titles.get(d.pack_item_id) || null, unreadable: !rdb.isUnread(d) && !!d.check_result && d.check_result.status === 'unreadable',
  })) });
}));

router.get('/api/onboarding/journey/records/:id/attention', requirePermission('onboarding.view'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  res.json({ ok: true, attention: await attentionFor(assignment) });
}));

/** The Owner says what a document is. */
router.post('/api/onboarding/journey/records/:id/returns/:docId/assign', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = await wdb.getReturnedDocument(assignment.id, req.params.docId);
  const item = await pdb.getItem(assignment.id, req.body?.packItemId);
  if (!doc || !item) return notFound(res);
  if (doc.pack_item_id !== item.id) await rdb.reopenRejected(item.id);
  await rdb.assignDocumentToItem(doc.id, item.id);
  await rdb.markItemReturned(item.id, doc.id);
  await auditOnboarding(req, 'returned_document_assigned', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id, itemId: item.id } });
  const processed = await processReturns(req, assignment, { read: 'none' }).catch((err) => { log.warn('reprocess after assign failed', { error: err }); return null; });
  res.json({ ok: true, processed, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
}));

/** The Owner says a document is not what it was placed as: back to the unplaced list, for them to place. */
router.post('/api/onboarding/journey/records/:id/returns/:docId/unassign', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = await wdb.getReturnedDocument(assignment.id, req.params.docId);
  if (!doc) return notFound(res);
  await rdb.unassignDocument(doc.id);
  await auditOnboarding(req, 'returned_document_unassigned', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id, previousItemId: doc.pack_item_id || null } });
  const processed = await processReturns(req, assignment, { read: 'none' }).catch((err) => { log.warn('reprocess after unassign failed', { error: err }); return null; });
  res.json({ ok: true, processed, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
}));

router.post('/api/onboarding/journey/records/:id/returns/:docId/archive', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = await wdb.archiveReturnedDocument(assignment.id, req.params.docId, req.user.id);
  if (!doc) return notFound(res);
  await auditOnboarding(req, 'returned_document_archived', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: req.params.docId } });
  res.json({ ok: true, attention: await attentionFor(assignment) });
}));

// ── The reading of one document, for the side-by-side review ────────────────

/** A value a person typed: a date is taken the way people write it here (dd/mm/yyyy, "1 July 2029"), day first. */
function typedValue(key, raw) {
  const def = extraction.FIELDS[key];
  const s = String(raw == null ? '' : raw).trim();
  if (def && def.kind === 'date' && s) return require('./onboarding-form-reader').parseDate(s) || s;
  return s;
}

const TEXT_SOURCE_LABEL = { form_fields: 'Read from the form\'s own fields', pdf_form: 'Read from the form\'s own fields', text_layer: 'Read from the document\'s text', pdf_text: 'Read from the document\'s text', text: 'Read from the document\'s text', word: 'Read from the Word file', docx: 'Read from the Word file', ocr: 'Read by OCR from a scan or photo' };

/**
 * What the portal read from ONE returned document, beside what is on record.
 * A sensitive value is shown in full only to someone who holds that field's
 * permission — the reviewer is comparing it with the page in front of them —
 * and is masked for everyone else. Opening a reading is audited, by field key.
 */
async function readingFor(req, assignment, doc) {
  const { hasPermission } = require('./permissions');
  const [candidates, resolved, items] = await Promise.all([rdb.listCandidates(assignment.id), rdb.listResolved(assignment.id), pdb.listItems(assignment.id)]);
  const mine = candidates.filter((c) => c.source_document_id === doc.id);
  const byKey = new Map(resolved.map((r) => [r.field_key, r]));
  const item = items.find((i) => i.id === doc.pack_item_id) || null;
  const order = Object.keys(extraction.FIELDS);
  const isOff = (k) => { const r = byKey.get(k); return !!r && r.status === 'rejected' && r.resolution === 'owner'; };
  const revealed = [];
  const fields = [];
  for (const c of mine.sort((a, b) => order.indexOf(a.field_key) - order.indexOf(b.field_key))) {
    const def = extraction.FIELDS[c.field_key]; if (!def || isOff(c.field_key)) continue;
    const sensitive = c.sensitivity === 'sensitive';
    const canSee = !sensitive || hasPermission(req.user, extraction.requiredPermissionFor(c.field_key));
    const row = byKey.get(c.field_key) || null;
    let onRecord = null;
    if (row) {
      if (!sensitive) onRecord = row.value_text;
      else if (canSee) { const raw = await rdb.getResolvedRaw(assignment.id, row.id); onRecord = raw ? rdb.revealResolved(raw) : null; } else onRecord = row.value_masked;
    }
    const read = sensitive ? (canSee ? rdb.revealCandidate(c) : c.value_masked) : c.value_text;
    if (sensitive && canSee) revealed.push(c.field_key);
    fields.push({
      key: c.field_key, label: def.label, group: def.group, kind: def.kind || 'text', sensitive, masked: sensitive && !canSee, confidence: c.confidence,
      read, fieldId: row ? row.id : null, onRecord, status: row ? row.status : null, outcome: row ? row.outcome : null, reason: row ? row.outcome_reason : null,
      settledBy: row ? (row.resolution === 'owner' ? 'practice' : row.resolution === 'auto' ? 'portal' : null) : null,
      // A conflict names every side — the offer's terms are one of them — so the reviewer sees what disagrees, not only that something does.
      sources: row && row.outcome === 'conflict' ? (row.conflict_options || []).map((o) => ({ label: o.sourceKind === 'offer' ? 'Your offer terms' : (o.sourceLabel || 'Returned document'), value: o.display, thisDocument: o.sourceDocumentId === doc.id })) : [],
      differs: !!(row && canSee && onRecord != null && read != null && reconcile.comparable(c.field_key, onRecord) !== reconcile.comparable(c.field_key, read)),
      fromThisDocument: !!(row && row.source_document_id === doc.id), canEdit: !!row && canSee,
    });
  }
  // What this kind of document is expected to carry and the reading did not find: the reviewer can type it in.
  const expected = item ? (ITEM_FIELDS[item.code] || []) : [];
  // A date worked out from "renewed every 12 months" is offered, never filled in.
  const suggestedFor = (k) => ((((doc.check_result || {}).issues || []).find((i) => i.key === k && i.suggested)) || {}).suggested || null;
  const missing = expected.filter((k) => extraction.FIELDS[k] && !isOff(k) && !mine.some((c) => c.field_key === k) && !(byKey.get(k) && ['accepted', 'corrected', 'applied'].includes(byKey.get(k).status)))
    .map((k) => ({ key: k, label: extraction.FIELDS[k].label, kind: extraction.FIELDS[k].kind || 'text', sensitive: extraction.FIELDS[k].sensitive === true, canEdit: hasPermission(req.user, extraction.requiredPermissionFor(k)), suggested: suggestedFor(k) }));
  // Marked "Not provided" by the practice: out of the way, with a way back.
  const notProvided = order.filter((k) => isOff(k) && (expected.includes(k) || mine.some((c) => c.field_key === k)))
    .map((k) => ({ key: k, label: extraction.FIELDS[k].label, canEdit: hasPermission(req.user, extraction.requiredPermissionFor(k)) }));
  const check = doc.check_result || null;
  const source = check ? (check.textSource || check.method) : null;
  return {
    document: { id: doc.id, title: doc.title || doc.file_name, fileName: doc.file_name, kind: doc.document_kind || null, packItem: item ? { id: item.id, title: item.title, verification: item.verification_status } : null,
      signature: doc.signature_status || 'unknown', textSource: source, textSourceLabel: TEXT_SOURCE_LABEL[source] || (doc.text_status === 'no_text_layer' ? 'Nothing legible could be read' : 'Not read'),
      canVerify: !!item && hasPermission(req.user, 'onboarding.verify'),
      ocrConfidence: check && check.ocrConfidence != null ? check.ocrConfidence : null, checkStatus: check ? check.status : null, issues: check ? (check.issues || []).map((i) => inWords(i.message)) : [], notes: (check && check.notes) || [] },
    fields, missing, notProvided, revealed,
  };
}

router.get('/api/onboarding/journey/records/:id/returns/:docId/reading', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = isUuid(req.params.docId) ? (await rdb.listReturns(assignment.id)).find((d) => d.id === req.params.docId) : null;
  if (!doc) return notFound(res);
  const { revealed, ...reading } = await readingFor(req, assignment, doc);
  await auditOnboarding(req, 'returned_document_reading_viewed', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id, fieldCount: reading.fields.length, sensitiveKeysShown: revealed } });
  res.json({ ok: true, reading });
}));

/** The reviewer types in a value the reading missed: { key, value }. It is recorded as read from this document and settled by the practice. */
router.post('/api/onboarding/journey/records/:id/returns/:docId/reading/fields', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const doc = isUuid(req.params.docId) ? (await rdb.listReturns(assignment.id)).find((d) => d.id === req.params.docId) : null;
  if (!doc) return notFound(res);
  const key = String((req.body || {}).key || '');
  if (!extraction.FIELDS[key]) return res.status(400).json({ error: 'That is not a field the portal keeps.', code: 'unknown_field' });
  const perm = extraction.requiredPermissionFor(key);
  if (perm !== 'onboarding.review' && !require('./permissions').hasPermission(req.user, perm)) return res.status(403).json({ error: `Missing permission: ${perm}` });
  const value = extraction.normaliseValue(key, typedValue(key, (req.body || {}).value));
  if (value === null || value === undefined || value === '') return res.status(400).json({ error: 'That value is not valid for this field.', code: 'invalid_value' });
  try {
    await rdb.upsertCandidate({ organisationId: assignment.organisation_id, assignmentId: assignment.id, runId: null, field: { key, value, confidence: 'high', sourceDocumentId: doc.id, sourceLabel: doc.title || doc.file_name, sourcePage: null } });
    await processReturns(req, assignment, { read: 'none' });
    const row = (await rdb.listResolved(assignment.id)).find((r) => r.field_key === key);
    if (row) await rdb.resolveByOwner(assignment.id, row.id, { value, actorId: req.user.id, decision: 'correct' });
  } catch (err) {
    if (err.code === 'ENCRYPTION_UNAVAILABLE') return res.status(503).json({ error: 'Field encryption is not configured.', code: 'ENCRYPTION_UNAVAILABLE' });
    throw err;
  }
  await auditOnboarding(req, 'field_entered_from_document', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id, fieldKey: key } });
  await processReturns(req, assignment, { read: 'none' }).catch((err) => { log.warn('reprocess after manual entry failed', { error: err && err.message }); });
  const fresh = (await rdb.listReturns(assignment.id)).find((d) => d.id === doc.id) || doc;
  const { revealed, ...reading } = await readingFor(req, assignment, fresh);
  res.json({ ok: true, reading });
}));

/** A detail does not apply to this person, or does again: { key, notProvided: true|false }. Off the list, off the profile, and no re-read brings it back. */
router.post('/api/onboarding/journey/records/:id/returns/:docId/reading/not-provided', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const find = async () => (await rdb.listReturns(assignment.id)).find((d) => d.id === req.params.docId);
  const doc = isUuid(req.params.docId) ? await find() : null;
  if (!doc) return notFound(res);
  const key = String((req.body || {}).key || '');
  if (!Object.hasOwn(extraction.FIELDS, key)) return res.status(400).json({ error: 'That is not a field the portal keeps.', code: 'unknown_field' });
  const perm = extraction.requiredPermissionFor(key);
  if (perm !== 'onboarding.review' && !require('./permissions').hasPermission(req.user, perm)) return res.status(403).json({ error: `Missing permission: ${perm}` });
  const off = (req.body || {}).notProvided !== false;
  if (off) await markNotProvided(assignment, key, req.user.id); else await rdb.clearNotProvided(assignment.id, key);
  await auditOnboarding(req, off ? 'field_marked_not_provided' : 'field_not_provided_undone', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, documentId: doc.id, fieldKey: key } });
  await processReturns(req, assignment, { read: 'none' }).catch((err) => { log.warn('reprocess after not provided failed', { error: err && err.message }); });
  const { revealed, ...reading } = await readingFor(req, assignment, (await find()) || doc);
  res.json({ ok: true, reading });
}));

async function markNotProvided(assignment, key, actorId) {
  const { row, wasApplied } = await rdb.setNotProvided({ organisationId: assignment.organisation_id, assignmentId: assignment.id, key, actorId });
  if (wasApplied) await sync.clearFromProfile(assignment, key);
  return row;
}

/** The Owner settles a field: { decision: 'choose', candidateId } | { decision: 'accept' } | { decision: 'correct', value } | { decision: 'reject' } */
router.post('/api/onboarding/journey/records/:id/fields/:fieldId/resolve', requirePermission('onboarding.review'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  const raw = await rdb.getResolvedRaw(assignment.id, req.params.fieldId);
  if (!raw) return notFound(res);
  const perm = extraction.requiredPermissionFor(raw.field_key);
  if (perm !== 'onboarding.review' && !require('./permissions').hasPermission(req.user, perm)) return res.status(403).json({ error: `Missing permission: ${perm}` });
  const b = req.body || {};
  let value = null; let decision = b.decision;
  if (decision === 'choose') {
    const cand = (await rdb.listCandidates(assignment.id)).find((c) => c.id === b.candidateId);
    if (!cand) return res.status(400).json({ error: 'Choose one of the listed values.' });
    value = rdb.revealCandidate(cand); decision = 'correct';
  } else if (decision === 'accept') {
    value = rdb.revealResolved(raw);
    if (value == null) return res.status(400).json({ error: 'There is no value to accept — choose or type one.' });
  } else if (decision === 'correct') {
    value = typedValue(raw.field_key, b.value);
  } else if (decision !== 'reject') return res.status(400).json({ error: 'decision must be choose, accept, correct or reject' });
  let row;
  try { row = decision === 'reject' ? await markNotProvided(assignment, raw.field_key, req.user.id) : await rdb.resolveByOwner(assignment.id, raw.id, { value, actorId: req.user.id, decision }); } catch (err) {
    if (err.code === 'INVALID_VALUE') return res.status(400).json({ error: 'That value is not valid for this field.', code: 'invalid_value' });
    if (err.code === 'ENCRYPTION_UNAVAILABLE') return res.status(503).json({ error: 'Field encryption is not configured.', code: 'ENCRYPTION_UNAVAILABLE' });
    throw err;
  }
  await auditOnboarding(req, 'field_resolved', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, fieldId: row.id, fieldKey: row.field_key, decision } });
  const processed = await processReturns(req, assignment, { read: 'none' }).catch((err) => { log.warn('reprocess after resolve failed', { error: err }); return null; });
  const after = (await rdb.getResolvedRaw(assignment.id, row.id)) || row;
  res.json({ ok: true, field: { id: after.id, key: after.field_key, status: after.status, outcome: after.outcome }, processed, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
}));

for (const [verb, status] of [['verify', 'verified'], ['reject', 'rejected']]) {
  router.post(`/api/onboarding/journey/records/:id/pack/items/:itemId/${verb}`, requirePermission('onboarding.verify'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    // Verifying over something missing, unsigned or in dispute is allowed, but never by accident: it is named first.
    const outstanding = status === 'verified' ? await outstandingOn(assignment.id, item) : [];
    if (outstanding.length && req.body?.confirmed !== true) return res.status(409).json({ error: 'There is still something outstanding on this document. Check it against the page, then verify it.', code: 'confirm_needed', outstanding });
    const registerChecked = status === 'verified' && req.body?.registerChecked === true;
    await rdb.setItemVerification(item.id, { status, mode: 'owner', actorId: req.user.id, reason: status === 'rejected' ? str(req.body?.reason, 250) || 'Rejected by the practice' : null, note: str(req.body?.note, 1000) });
    // A statutory item verified against the register marks its credential verified too.
    if (status === 'verified' && assignment.user_id) {
      const type = { REQ_AHPRA: 'ahpra_registration', REQ_NDIS_SCREENING: 'ndis_worker_screening', REQ_WWCC: 'wwcc', PACK_POLICE_CHECK: 'police_check', REQ_DRIVERS_LICENCE: 'drivers_licence', PACK_FIRST_AID: 'first_aid', PACK_CPR: 'cpr' }[item.code];
      if (type) {
        const { rows } = await odb.pool.query('SELECT id FROM credentials WHERE user_id = $1 AND credential_type = $2 ORDER BY created_at DESC LIMIT 1', [assignment.user_id, type]);
        if (rows[0]) await odb.verifyCredential(rows[0].id, assignment.user_id, { status: 'verified', lifecycleStatus: 'current', verificationMethod: registerChecked ? 'register_lookup' : 'document_sighted', verificationReference: str(req.body?.reference, 200) }, req.user.id);
      }
    }
    await auditOnboarding(req, `pack_item_${status}`, { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, code: item.code, ...(status === 'verified' ? { overrode: outstanding.length, registerChecked } : {}) } });
    // Verifying the last item moves the record on, exactly as a return does (audit B-7).
    await syncProgress(req, await odb.getAssignment(orgOf(req), assignment.id)).catch((err) => { log.warn('sync after verify failed', { error: err }); });
    res.json({ ok: true, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
  }));
}

/**
 * A document that does not apply to this person (visa evidence for a citizen,
 * say) is set aside rather than waited for; it stops counting towards the
 * documentation stage so internal induction can begin without it. The
 * reverse puts the slot back to awaiting return.
 */
for (const [verb, applicable] of [['not-applicable', false], ['applicable', true]]) {
  router.post(`/api/onboarding/journey/records/:id/pack/items/:itemId/${verb}`, requirePermission('onboarding.review'), safe(async (req, res) => {
    const assignment = await loadRecord(req);
    if (!assignment) return notFound(res);
    const item = await pdb.getItem(assignment.id, req.params.itemId);
    if (!item) return notFound(res);
    if (item.status !== 'included' || item.item_kind !== 'document' || !item.employee_returns) return res.status(409).json({ error: 'Only a document expected back can be marked not applicable.', code: 'not_returnable' });
    if (!applicable && item.verification_status === 'verified') return res.status(409).json({ error: 'This document has already been verified.', code: 'already_verified' });
    if (applicable && item.verification_status !== 'not_applicable') return res.status(409).json({ error: 'This document is not marked as not applicable.', code: 'not_marked' });
    // Setting a document aside is a waiver (owner decision 3): the Owner only,
    // on record as who and when, and never a clinician's statutory check. A
    // reason is kept when one is given, not asked for (owner, 31 Dec 2026).
    let reasonNote = null;
    if (!applicable) {
      const refusal = require('./onboarding-lifecycle').waiverRefusal(req.user, assignment, item.code);
      if (refusal) return res.status(refusal.status).json(refusal.body);
      reasonNote = str(req.body?.note || req.body?.reason, 1000);
    }
    await rdb.setItemVerification(item.id, { status: applicable ? 'pending' : 'not_applicable', mode: applicable ? null : 'owner', actorId: req.user.id, reason: null, note: applicable ? null : reasonNote });
    await auditOnboarding(req, applicable ? 'pack_item_applicable' : 'pack_item_not_applicable', { targetType: 'onboarding_assignment', targetId: assignment.id, metadata: { assignmentId: assignment.id, itemId: item.id, code: item.code } });
    await withRecordLock(assignment.id, () => syncProgress(req, assignment)).catch((err) => { log.warn('sync after not-applicable failed', { error: err }); });
    res.json({ ok: true, attention: await attentionFor(await odb.getAssignment(orgOf(req), assignment.id)) });
  }));
}

router.post('/api/onboarding/journey/records/:id/payroll/approve', requirePermission('onboarding.payroll'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  if (!assignment.user_id) return res.status(409).json({ error: 'No profile exists for this person yet.', code: 'no_user' });
  const row = await rdb.approvePayroll(assignment.user_id, req.user.id);
  if (!row) return res.status(409).json({ error: 'There are no bank details waiting for approval.', code: 'nothing_to_approve' });
  await auditOnboarding(req, 'payroll_bank_approved', { targetType: 'user', targetId: assignment.user_id, metadata: { assignmentId: assignment.id } });
  await manual.syncRequirements(assignment);
  res.json({ ok: true, attention: await attentionFor(assignment) });
}));

/** The employee profile as it now stands. */
router.get('/api/onboarding/journey/records/:id/profile', requirePermission('onboarding.view'), safe(async (req, res) => {
  const assignment = await loadRecord(req);
  if (!assignment) return notFound(res);
  // Tiered by permission and audited (audit B-18).
  res.json({ ok: true, profile: await sync.tieredProfileFor(req, assignment) });
}));

module.exports = router;
module.exports._internals = { readingQueue, readNext, processReturns, attentionFor, matchDocument, syncProgress, completeOnboarding, readingFor, KIND_TO_CODES, ITEM_FIELDS };
