'use strict';

/**
 * OPAL ASSIST — the practice-wide assistant's API.
 *
 *   GET    /api/assist/config                 is it on, for this person
 *   POST   /api/assist/read-image             a picture attachment → its text, by local OCR — NO model call, nothing stored
 *   POST   /api/assist/check                  check-before-send: tokens in, list of what was hidden — NO model call
 *   POST   /api/assist/chat                   one reply (JSON); format=document|casenote → an editable document
 *   POST   /api/assist/revise                 rewrite one highlighted passage of a document
 *   PUT    /api/assist/conversations/:id/messages/:mid   save the practitioner's edits to a document
 *   POST   /api/assist/chat/stream            one reply as server-sent events
 *   GET    /api/assist/clients                the caller's clients, for the side-panel picker
 *   GET    /api/assist/client-file            a client chat's lookups: own notes (searchable), sessions, Splose cases — NO model call
 *   GET    /api/assist/plan-reviews           plans ending soon: funding used, report started — caseload-scoped, NO model call
 *   POST   /api/assist/outlook-draft          a document reply saved to the caller's OWN Outlook Drafts — never sent, NO model call
 *   GET    /api/assist/conversations          the caller's recent threads (?client=<ref>|general)
 *   GET    /api/assist/conversations/:id      one thread, tokenised turns
 *   DELETE /api/assist/conversations/:id      forget a thread now
 *   PATCH, PUT …/title, POST …/move           pin, rename or refile a thread (assist/chat-list.js)
 *
 * The one rule everything else serves: THE MODEL NEVER SEES A NAME OR A
 * CONTACT DETAIL. The browser runs /check, shows the person what will be
 * hidden, and sends the tokenised text; the chat routes re-run the guard
 * (assist-deidentify.assertClean) and refuse with 422 if anything the
 * practice knows about is still in the clear. What is stored is only what
 * the model was shown. The browser puts the names back for display and
 * keeps that map itself.
 *
 * CLIENT CHATS (migration 084). A chat may be dedicated to one client the
 * caller may see (splose-caseload scoping). The conversation stores only the
 * directory ref; the client is always [CLIENT_1], and the server adds that
 * assignment to `known` itself, so the client's name is tokenised and
 * guarded even if the browser forgot to send it. If the directory cannot
 * resolve the client's name right now, a client chat refuses (503) rather
 * than send text it cannot check — fail closed.
 *
 * Every role except read_only may use it (it is the practice's own AI).
 * Rate limit 30 messages / 5 min per person, in-process like Opa's.
 */

const express = require('express');
const db = require('./database');
const { requireAuth } = require('./permissions');
const { entraBearerAuth } = require('./assist/entra-auth');
const provider = require('./assist/assist-provider');
const deid = require('./assist/assist-deidentify');
const { buildSystemPrompt, SURFACES } = require('./assist/assist-prompt');
const directory = require('./assist/identity-directory');
const caseload = require('./splose-caseload');
const documents = require('./assist/assist-document');
const reports = require('./assist/report-kinds');
const { looksLikeSessionNotes } = require('./assist/session-notes');
const { toRichText, plainTextStream } = require('./assist/plain-text');
const { offlineAssistConfig, offlineChatsConfig } = require('./opa-offline-config');
const { namesFor } = require('./assist/offline-chats');
const chatList = require('./assist/chat-list');

const router = express.Router();
const pool = db.pool;

// Message and attachment caps. Raised from 12k / 20k (14 Nov 2026) so long
// drafts and pasted notes fit; OPAL_ASSIST_MAX_MESSAGE_CHARS can raise them
// further (clamped to 200k). The real ceiling is the Bedrock guardrail, which
// checks the whole current message — check its text-unit quota before going
// much higher. The model's 200k-token context is not the constraint.
const _envChars = parseInt(process.env.OPAL_ASSIST_MAX_MESSAGE_CHARS, 10);
const MAX_MESSAGE_CHARS = Number.isFinite(_envChars) ? Math.min(200000, Math.max(1000, _envChars)) : 30000;
const MAX_SELECTION_CHARS = Math.max(20000, MAX_MESSAGE_CHARS);
// Long turns repeat in the history sent with every message; keep the newest
// turns within this budget (~100k tokens) so a long chat stays in context.
const HISTORY_CHAR_BUDGET = 400000;
const MAX_ANSWER_CHARS = 16000;
const HISTORY_TURNS = 16;
const RETENTION_DAYS = 30;

const BLOCKED_ANSWER = 'Opal Assist could not help with that message — a safety check declined it. Please reword and try again, or write it yourself.';
const UNAVAILABLE = 'Opal Assist is not available right now. Please try again in a moment.';
const BUSY = 'Opal Assist is very busy right now. Please try again in a minute — nothing you typed has been lost.';
const failureAnswer = (err) => (err?.message === 'ai_busy' ? BUSY : UNAVAILABLE);
const DISABLED = 'Opal Assist is not switched on for this portal yet.';
const NO_LAYOUT = 'Opal Assist could not lay that out as a document this time. Please try again.';

// Two ways in: the portal session cookie (web page, phone) or a Microsoft
// 365 bearer token from an Office task pane (entra-auth.js), which maps to
// the same portal account by email. A bearer that fails is a 401, never a
// fall-through; with no bearer the ordinary session path runs.
const sessionOrBearer = (req, res, next) => (req.user && req.authVia === 'entra' ? next() : requireAuth(req, res, next));
router.use('/api/assist', entraBearerAuth, sessionOrBearer, (req, res, next) => {
  if (req.user?.role === 'read_only') return res.status(403).json({ error: 'Read-only accounts cannot use Opal Assist', code: 'read_only_denied' });
  next();
});

const safe = (fn) => (req, res) => fn(req, res).catch((err) => {
  console.error(`[assist] ${req.method} ${req.path} failed:`, err.message);
  if (res.headersSent) { try { res.end(); } catch (_) { /* closed */ } return; }
  res.status(500).json({ error: 'Opal Assist is unavailable right now' });
});

// ── Rate limit (per user, in-process) ────────────────────────────────────────
const WINDOW_MS = 5 * 60 * 1000;
const MAX_PER_WINDOW = 30;
const _hits = new Map();
setInterval(() => { const cut = Date.now() - WINDOW_MS; for (const [k, v] of _hits) { const kept = v.filter((t) => t > cut); if (kept.length) _hits.set(k, kept); else _hits.delete(k); } }, 10 * 60 * 1000).unref();
function rateLimit(req, res, next) {
  const now = Date.now();
  const list = (_hits.get(req.user.id) || []).filter((t) => t > now - WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) {
    res.set('Retry-After', String(Math.ceil((list[0] + WINDOW_MS - now) / 1000)));
    return res.status(429).json({ error: 'rate_limited', answer: 'Please wait a few minutes before sending more messages.' });
  }
  list.push(now); _hits.set(req.user.id, list); next();
}
function _resetRateLimitForTests() { _hits.clear(); }

const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const orgOf = (req) => req.user.organisation_id || null;
const surfaceOf = (body) => (SURFACES[body?.surface] ? body.surface : 'web');

// ── Client chats ─────────────────────────────────────────────────────────────
const CLIENT_REF_RE = /^splose:patient:([A-Za-z0-9_-]{1,40})$/;
const CLIENT_TOKEN = 'CLIENT_1';
const NO_CLIENT_CHECK = 'The client\'s name cannot be checked right now (the client list did not load), so nothing was sent. Please try again in a minute.';

/**
 * `known` with the chat's client pinned as [CLIENT_1]. Returns null when the
 * browser's list contradicts that (CLIENT_1 is someone else) — the caller
 * refuses rather than guess which person a token means.
 */
function withClient(known, clientRef) {
  const list = Array.isArray(known) ? known.filter((k) => k && typeof k === 'object') : [];
  if (!clientRef) return list;
  const mine = list.find((k) => k.ref === clientRef);
  if (mine) return mine.token === CLIENT_TOKEN ? list : null;
  if (list.some((k) => k.token === CLIENT_TOKEN)) return null;
  return [{ token: CLIENT_TOKEN, ref: clientRef, role: 'client' }, ...list];
}

/** True when the directory can name this client, so their name can be hidden and guarded. */
async function clientResolvable(clientRef) {
  try { return !!(await directory.byRef(clientRef)); } catch (_) { return false; }
}

/**
 * A NEW client chat: the ref must be one of the caller's own clients.
 * Responds and returns null on refusal. "Not yours" and "no such client" are
 * the same 404.
 */
async function authoriseClient(req, res, clientRef) {
  const m = CLIENT_REF_RE.exec(String(clientRef || ''));
  if (!m) { res.status(400).json({ error: 'invalid_client', answer: 'That client could not be found.' }); return null; }
  let client;
  try { client = await caseload.loadOwnClient(req, m[1]); } catch (err) {
    if (err instanceof caseload.CaseloadError) { res.status(err.status).json({ error: err.message, code: err.code, answer: err.message }); return null; }
    // Status code only — never the client or the payload.
    console.warn(`[assist] client check failed (${err?.response?.status || err?.code || 'error'})`);
    res.status(502).json({ error: 'client_lookup_failed', answer: 'Could not reach Splose to confirm the client. Please try again.' });
    return null;
  }
  if (!client) { res.status(404).json({ error: 'client_not_found', answer: 'That client could not be found.' }); return null; }
  return clientRef;
}

router.get('/api/assist/clients', safe(async (req, res) => {
  try {
    const { clients, scope } = await caseload.listOwnClients(req);
    res.json({ clients: clients.filter((c) => c.fullName).map((c) => ({ ref: `splose:patient:${c.id}`, name: c.fullName, suburb: c.suburb })), scope });
  } catch (err) {
    if (err instanceof caseload.CaseloadError) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error('[assist] client list failed:', err.message);
    res.status(502).json({ error: 'Could not load your clients from Splose just now.', code: 'client_lookup_failed' });
  }
}));

// ── Client file — read-only lookups for a client chat, no model call ─────────
// The practitioner opens "Client file" in a client chat, searches and ticks
// what to attach. The ticked text travels as an ordinary attachment, so it
// meets /check and the chat guard before the model sees it. Here: caseload
// scoping first (authoriseClient), the caller's OWN notes and sessions only,
// and an audit row that records counts — never the search or the text.
const clientFile = require('./assist/client-file');
const sploseApi = require('./splose-api');
router.get('/api/assist/client-file', rateLimit, safe(async (req, res) => {
  if (!provider.isEnabled()) return res.status(503).json({ error: 'disabled', message: DISABLED });
  const clientRef = await authoriseClient(req, res, req.query.client);
  if (!clientRef) return;
  const clientId = CLIENT_REF_RE.exec(clientRef)[1];
  const query = clientFile.cleanQuery(req.query.q);
  // The Report builder asks for one period's notes (Perth days, YYYY-MM-DD).
  const period = clientFile.periodBounds(req.query.from, req.query.to);
  const narrowed = !!(query || period.from || period.to);
  // Splose being slow or down costs only the case summary, never the notes.
  const casesP = sploseApi.fetchAllCases().then((all) => clientFile.shapeCases(all, clientId), (err) => {
    console.warn(`[assist] client-file cases unavailable (${err?.response?.status || err?.code || 'error'})`);
    return null;
  });
  const [notes, sessions, cases] = await Promise.all([
    clientFile.loadNotes(pool, { userId: req.user.id, clientId, query, from: period.from, to: period.to }),
    narrowed ? Promise.resolve(null) : clientFile.loadSessions(pool, { user: req.user, clientId }),
    narrowed ? Promise.resolve(null) : casesP,
  ]);
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req),
    action: 'assist.client_file_viewed', targetType: 'client', targetId: clientId,
    metadata: { notes: notes.notes.length, searched: !!query, period: !!(period.from || period.to), cases: cases ? cases.length : null },
    ipAddress: req.ip,
  }).catch(() => {});
  res.json({ query, notes: notes.notes, moreNotes: notes.more, sessions, cases, casesAvailable: narrowed ? null : cases !== null });
}));

// ── Plan review radar (assist/plan-radar.js) ────────────────────────────────
// Plans ending soon, funding used, report started — read-only, no model.
// Caseload-scoped like the client list: read_only refused (above), a
// therapist sees only cases assigned to their own Splose practitioner, an
// unlinked therapist fails closed. Audited by counts only.
const planRadar = require('./assist/plan-radar');
router.get('/api/assist/plan-reviews', rateLimit, safe(async (req, res) => {
  let allowed;
  try { allowed = await caseload.allowedPatientIds(req); } catch (err) {
    if (err instanceof caseload.CaseloadError) return res.status(err.status).json({ error: err.code, message: err.message });
    console.warn(`[assist] plan radar caseload failed (${err?.response?.status || err?.code || 'error'})`);
    return res.status(502).json({ error: 'splose_unavailable', message: 'Splose could not be reached just now. Try again in a minute.' });
  }
  const practitionerId = allowed ? (req.user.tp_splose_practitioner_id || null) : null;
  let cases; let patients;
  try { [cases, patients] = await Promise.all([sploseApi.fetchAllCases(), sploseApi.getPatients()]); } catch (err) {
    console.warn(`[assist] plan radar cases failed (${err?.response?.status || err?.code || 'error'})`);
    return res.status(502).json({ error: 'splose_unavailable', message: 'Splose could not be reached just now. Try again in a minute.' });
  }
  // Invoices only price the funding; without them the plans still show.
  let invoices = null;
  try { invoices = await sploseApi.getInvoices(); } catch (err) {
    console.warn(`[assist] plan radar invoices unavailable (${err?.response?.status || err?.code || 'error'})`);
  }
  const invoicesComplete = Array.isArray(invoices) && invoices._fetchComplete !== false;
  const now = new Date();
  const billingPlanEnds = await planRadar.loadPlanEnds(pool, orgOf(req));
  const prelim = planRadar.radarCases(cases, { allowed, practitionerId, now, billingPlanEnds });
  const extras = await planRadar.loadExtras(pool, {
    orgId: orgOf(req), userId: req.user.id,
    rows: prelim.map((x) => ({ patientId: String(x.c.patientId), planStart: planRadar.isoDay(x.start), planEnd: planRadar.isoDay(x.end) })),
  });
  const wanted = new Set(prelim.map((x) => String(x.c.patientId)));
  extras.names = {};
  (Array.isArray(patients) ? patients : []).forEach((pt) => {
    if (!wanted.has(String(pt.id))) return;
    extras.names[String(pt.id)] = (pt.fullName || `${pt.firstname || ''} ${pt.lastname || ''}`).trim() || null;
  });
  const rows = planRadar.buildRadar({ cases, invoices, invoicesComplete, allowed, practitionerId, now, billingPlanEnds, extras });
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req),
    action: 'assist.plan_reviews_viewed', targetType: 'caseload', targetId: null,
    metadata: { plans: rows.length, scope: allowed ? 'caseload' : 'practice', fundingAvailable: invoicesComplete },
    ipAddress: req.ip,
  }).catch(() => {});
  res.json({ rows, windowDays: planRadar.WINDOW_DAYS, graceDays: planRadar.GRACE_DAYS, fundingAvailable: invoicesComplete, scope: allowed ? 'caseload' : 'practice' });
}));

// ── Outlook draft (assist/email-draft.js → graph-mail.js) ───────────────────
// A document reply saved in the caller's own Outlook Drafts. Never sent: they
// open it in Outlook and press Send. Plain-text blocks in, the HTML built and
// escaped here. Needs GRAPH_MAIL_ENABLED (Mail.ReadWrite granted in Entra)
// and the caller's Microsoft connection. Audited by counts only.
const graphMail = require('./graph-mail');
const emailDraft = require('./assist/email-draft');
router.post('/api/assist/outlook-draft', rateLimit, safe(async (req, res) => {
  const reason = graphMail.unavailableReason(req.user);
  if (reason) return res.status(409).json({ error: 'outlook_unavailable', message: reason });
  const b = req.body || {};
  const to = emailDraft.readRecipients(b.to);
  if (!to.ok) return res.status(400).json({ error: 'invalid_recipients', message: to.reason });
  const body = emailDraft.renderBody(b.blocks);
  if (!body.ok) return res.status(400).json({ error: 'invalid_document', message: body.reason });
  const subject = emailDraft.readSubject(b.subject);
  const accessToken = await graphMail.getAccessToken(req.user);
  if (!accessToken) return res.status(409).json({ error: 'outlook_unavailable', message: 'Your Microsoft connection needs renewing. Reconnect it from Settings → Integrations.' });
  const draft = await graphMail.createDraft({ accessToken, to: to.to, subject, html: body.html });
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req),
    action: draft.ok ? 'assist.outlook_draft_created' : 'assist.outlook_draft_failed', targetType: 'mailbox', targetId: null,
    metadata: { recipients: to.to.length, chars: body.chars, code: draft.ok ? null : draft.code },
    ipAddress: req.ip,
  }).catch(() => {});
  if (!draft.ok) return res.status(draft.code === 'scope_missing' ? 409 : 502).json({ error: draft.code, message: draft.reason });
  res.json({ ok: true, webLink: draft.webLink || null });
}));

// ── Config ───────────────────────────────────────────────────────────────────
router.get('/api/assist/config', safe(async (req, res) => {
  res.json({
    enabled: provider.isEnabled(), reason: provider.isEnabled() ? null : provider.configError(), name: 'Opal Assist', retentionDays: RETENTION_DAYS,
    // What the page shows beside the send button, and what it needs to show how full a chat is.
    model: provider.describeModel(), historyTurns: HISTORY_TURNS, maxMessageChars: MAX_MESSAGE_CHARS, maxAttachmentChars: MAX_SELECTION_CHARS,
    outlookDrafts: { available: graphMail.isAvailable(req.user), reason: graphMail.unavailableReason(req.user) },
    // Whether the page may offer the helper on the user's own Mac. The server never talks to it.
    offline: offlineAssistConfig(),
    offlineChats: offlineChatsConfig().enabled,
  });
}));

// ── Read a picture — local OCR, no model call ────────────────────────────────
// A picture attachment (photo of a form, screenshot of a plan) is turned into
// TEXT here, with the same in-process Tesseract onboarding uses: no provider,
// no network, nothing stored, nothing logged but a status. The text goes back
// to the browser and is attached like any other file, so it meets /check and
// the chat guard before the model sees a word — the picture itself never
// reaches the AI (a name in a photo cannot be hidden; its OCR'd text can).
const ocr = require('./onboarding-ocr');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_OCR_AT_ONCE = 2; // Tesseract is CPU-heavy; the App Service shares those cores with every request
let _ocrRunning = 0;
const readImageBody = express.raw({ type: ['image/png', 'image/jpeg'], limit: MAX_IMAGE_BYTES });
router.post('/api/assist/read-image', rateLimit, (req, res, next) => readImageBody(req, res, (err) => {
  if (err) return res.status(err.type === 'entity.too.large' ? 413 : 400).json({ error: 'invalid_image', message: 'Pictures must be a PNG or JPEG under 8 MB.' });
  next();
}), safe(async (req, res) => {
  if (!provider.isEnabled()) return res.status(503).json({ error: 'disabled', message: DISABLED });
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!Buffer.isBuffer(req.body) || !req.body.length || !['image/png', 'image/jpeg'].includes(mime)) {
    return res.status(400).json({ error: 'invalid_image', message: 'Pictures must be a PNG or JPEG under 8 MB.' });
  }
  if (_ocrRunning >= MAX_OCR_AT_ONCE) return res.status(503).json({ error: 'ocr_busy', message: 'Pictures are being read for others right now. Try again in a moment.' });
  _ocrRunning++;
  let r;
  try { r = await ocr.ocrDocument({ buffer: req.body, mime }); } finally { _ocrRunning--; }
  if (r.status !== 'ocr') {
    const message = r.status === 'no_text' ? 'No readable text was found in this picture.' : 'This picture could not be read just now.';
    return res.status(r.status === 'no_text' ? 422 : 502).json({ error: r.status, message });
  }
  res.json({ status: 'ocr', text: r.pages.join('\n\n').slice(0, MAX_SELECTION_CHARS), confidence: r.confidence });
}));
function _resetOcrForTests() { _ocrRunning = 0; }

// ── Check before sending — no model call ─────────────────────────────────────
router.post('/api/assist/check', safe(async (req, res) => {
  const body = req.body || {};
  const text = typeof body.text === 'string' ? body.text : '';
  if (!text.trim() || text.length > MAX_MESSAGE_CHARS + MAX_SELECTION_CHARS) {
    return res.status(400).json({ error: 'invalid_text', message: `Send between 1 and ${MAX_MESSAGE_CHARS + MAX_SELECTION_CHARS} characters.` });
  }
  let known = body.known;
  if (body.clientRef !== undefined && body.clientRef !== null) {
    if (!CLIENT_REF_RE.test(String(body.clientRef))) return res.status(400).json({ error: 'invalid_client' });
    known = withClient(body.known, body.clientRef);
    if (!known) return res.status(400).json({ error: 'client_token_conflict', message: 'This chat\'s client token is out of step. Start a new chat for this client.' });
    if (!(await clientResolvable(body.clientRef))) return res.status(503).json({ error: 'client_unresolvable', message: NO_CLIENT_CHECK });
  }
  const r = await deid.check({ text, known, confirmedNames: body.confirmedNames, ignoredWords: body.ignoredWords });
  res.json(r);
}));

// Newest turns first until the budget is spent; the oldest drop off. The
// result still starts on a user turn so the conversation stays well-formed.
function trimHistory(history, budget = HISTORY_CHAR_BUDGET) {
  const kept = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    used += String(history[i].content || '').length;
    if (used > budget) break;
    kept.unshift(history[i]);
  }
  while (kept.length && kept[0].role !== 'user') kept.shift();
  return kept;
}

// ── Shared chat preparation ──────────────────────────────────────────────────
async function prepare(req, res) {
  const body = req.body || {};
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const selection = typeof body.selection === 'string' ? body.selection.trim().slice(0, MAX_SELECTION_CHARS) : '';
  if (!message || message.length > MAX_MESSAGE_CHARS) {
    res.status(400).json({ error: 'invalid_message', answer: `Please send a message between 1 and ${MAX_MESSAGE_CHARS} characters.` });
    return null;
  }

  let conversation = null;
  if (body.conversationId !== undefined && body.conversationId !== null) {
    if (!isUuid(body.conversationId)) { res.status(404).json({ error: 'Conversation not found' }); return null; }
    const { rows } = await pool.query('SELECT * FROM assist_conversations WHERE id = $1 AND user_id = $2', [body.conversationId, req.user.id]);
    if (!rows.length) { res.status(404).json({ error: 'Conversation not found' }); return null; }
    conversation = rows[0];
  }

  // A thread keeps the client it was started for; a new one is checked
  // against the caller's caseload before anything is sent.
  let clientRef = null;
  if (conversation) clientRef = conversation.client_ref || null;
  else if (body.clientRef !== undefined && body.clientRef !== null) {
    clientRef = await authoriseClient(req, res, body.clientRef);
    if (!clientRef) return null;
  }
  const known = withClient(body.known, clientRef);
  if (!known) { res.status(400).json({ error: 'client_token_conflict', answer: 'This chat\'s client token is out of step. Start a new chat for this client.' }); return null; }
  if (clientRef && !(await clientResolvable(clientRef))) { res.status(503).json({ error: 'client_unresolvable', answer: NO_CLIENT_CHECK }); return null; }

  // The guard. A name or contact detail here means the browser skipped the
  // check, or the check missed something the practice knows — either way
  // it does not leave. Selection text is guarded the same way. In a client
  // chat the client is always part of `known`, server-side.
  for (const [what, txt] of [['message', message], ['selection', selection]]) {
    if (!txt) continue;
    const reason = await deid.assertClean({ text: txt, known });
    if (reason) {
      res.status(422).json({ error: 'identifiers_present', code: reason, where: what, answer: 'That text still contains a name or contact detail. Run the check and hide it first.' });
      return null;
    }
  }
  let history = [];
  if (conversation) {
    const { rows } = await pool.query(`SELECT role, content, kind FROM assist_messages WHERE conversation_id = $1 ORDER BY COALESCE(written_offline_at, created_at) DESC, id DESC LIMIT ${HISTORY_TURNS}`, [conversation.id]);
    history = trimHistory(await cleanHistory(rows.reverse().map((r) => ({ role: r.role, content: historyText(r) })), known));
  }
  const surface = conversation ? conversation.surface : surfaceOf(body);
  // On the web page the model chooses the shape of each reply (chat, document,
  // case note); the Office panes and the phone keep plain answers. An explicit
  // format still forces one.
  // The Report builder: a client chat on the web page asking for a progress
  // report or support letter in the Templates' own headings, citing notes.
  const report = surface === 'web' ? reports.readReport(body.report) : null;
  if (report && !clientRef) { res.status(400).json({ error: 'report_needs_client', answer: 'A report is written in a client chat. Pick the client first.' }); return null; }
  const format = report ? documents.FORMATS.document : (documents.FORMATS[body.format] || (surface === 'web' ? documents.FORMATS.auto : null));
  let system = buildSystemPrompt({ user: req.user, surface, selection, clientChat: !!clientRef });
  if (format) system += '\n\n' + documents.formatInstruction(format);
  if (format === documents.FORMATS.auto && looksLikeSessionNotes([message, selection].filter(Boolean).join('\n'))) system += '\n\n' + documents.SESSION_NOTES_CUE;
  if (report) system += '\n\n' + reports.reportInstruction(report);
  const hiddenCount = Number.isInteger(body.hiddenCount) && body.hiddenCount >= 0 ? Math.min(body.hiddenCount, 10000) : 0;
  return { message, selection, conversation, history, surface, system, hiddenCount, clientRef, format, known, report };
}

/**
 * The gateway re-checks EVERY message on every call, the model's earlier
 * replies included. A reply that happened to contain a name in the directory,
 * an address or a long number therefore refused every later prompt in that
 * chat, and the person only saw "not available" (Nov 2026). Such a turn is
 * de-identified here before it is sent again; one that still cannot be made
 * clean is left out. The model never sees the detail either way.
 */
async function cleanHistory(turns, known) {
  const out = [];
  for (const t of turns) {
    if (!(await deid.assertClean({ text: t.content, known }))) { out.push(t); continue; }
    try {
      const checked = await deid.check({ text: t.content, known });
      if (!(await deid.assertClean({ text: checked.text, known }))) { out.push({ role: t.role, content: checked.text }); continue; }
    } catch (_) { /* fall through: leave the turn out */ }
    console.warn('[assist] a stored turn could not be made clean and was left out of the history');
  }
  // The model needs turns to start with the user and alternate; dropping one can break that.
  while (out.length && out[0].role !== 'user') out.shift();
  return out.filter((t, i) => i === 0 || t.role !== out[i - 1].role);
}

/** A stored turn as the model should see it again: documents become their plain text. */
function historyText(row) {
  if (row.kind === 'document' || row.kind === 'casenote') {
    try { return documents.documentToText(JSON.parse(row.content)); } catch (_) { return ''; }
  }
  return row.content;
}

async function persist(req, prep, answer, streamed, kind = 'text') {
  let conversation = prep.conversation;
  if (conversation) {
    // Moved to another folder while this was being written (assist/chat-list.js):
    // [CLIENT_1] here still means the old folder's client, so it is kept as a
    // chat of its own there and never added to the moved one.
    const { rows } = await pool.query('SELECT client_ref FROM assist_conversations WHERE id = $1', [conversation.id]);
    if (rows.length && (rows[0].client_ref || null) !== (prep.clientRef || null)) conversation = null;
  }
  if (!conversation) {
    const { rows } = await pool.query(
      `INSERT INTO assist_conversations (user_id, organisation_id, title, surface, client_ref, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' days')::interval) RETURNING *`,
      [req.user.id, orgOf(req), prep.message.slice(0, 60), prep.surface, prep.clientRef, String(RETENTION_DAYS)]);
    conversation = rows[0];
  } else {
    await pool.query(`UPDATE assist_conversations SET updated_at = NOW(), expires_at = NOW() + ($2 || ' days')::interval WHERE id = $1`, [conversation.id, String(RETENTION_DAYS)]);
  }
  await pool.query(`INSERT INTO assist_messages (conversation_id, role, content, hidden_count) VALUES ($1, 'user', $2, $3)`, [conversation.id, prep.message, prep.hiddenCount]);
  const saved = await pool.query(`INSERT INTO assist_messages (conversation_id, role, content, kind) VALUES ($1, 'assistant', $2, $3) RETURNING id`, [conversation.id, answer, kind]);
  conversation.lastMessageId = saved.rows[0] ? saved.rows[0].id : null;
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req),
    action: 'assist.chat', targetType: 'assist_conversation', targetId: conversation.id,
    metadata: { surface: prep.surface, streamed: !!streamed, hiddenCount: prep.hiddenCount, hasSelection: !!prep.selection, messageChars: prep.message.length, clientChat: !!prep.clientRef, kind, report: prep.report ? prep.report.kind : undefined },
    ipAddress: req.ip,
  }).catch(() => {});
  return conversation;
}

// ── Chat (JSON) ──────────────────────────────────────────────────────────────
router.post('/api/assist/chat', rateLimit, safe(async (req, res) => {
  if (!provider.isEnabled()) return res.json({ status: 'unavailable', answer: DISABLED });
  const prep = await prepare(req, res);
  if (!prep) return;
  if (prep.format) return replyWithDocument(req, res, prep);
  let answer;
  try {
    const r = await provider.generate({ system: prep.system, messages: [...prep.history, { role: 'user', content: prep.message }], userId: req.user.id, organisationId: orgOf(req) });
    answer = String(r.text || '').slice(0, MAX_ANSWER_CHARS);
  } catch (err) {
    if (err?.message === 'content_blocked') return res.json({ status: 'blocked', answer: BLOCKED_ANSWER });
    return res.json({ status: 'unavailable', answer: failureAnswer(err) });
  }
  const conversation = await persist(req, prep, answer, false);
  res.json({ status: 'ok', conversationId: conversation.id, answer });
}));

/**
 * Turn a model reply into what is kept: a chat answer, or a checked document.
 * A document in the wrong shape gets one correction (a case note must have
 * exactly Identify · Session details · Plan); still wrong, prose is kept as
 * text and broken JSON is replaced by a short apology — never lost silently,
 * never shown raw.
 */
async function settleReply(req, prep, messages, text) {
  const first = String(text || '').slice(0, MAX_ANSWER_CHARS * 2);
  if (prep.format === documents.FORMATS.auto && !documents.looksLikeDocument(first)) {
    return { kind: 'text', answer: toRichText(first).trim().slice(0, MAX_ANSWER_CHARS) };
  }
  let parsed = documents.parseDocument(first, prep.format);
  let last = first;
  // A report must carry its template's headings, in order: one correction, like a case note.
  if (parsed.ok && prep.report) {
    const reason = reports.checkHeadings(parsed.doc, prep.report);
    if (reason) parsed = { ok: false, reason, kind: documents.FORMATS.document };
  }
  if (!parsed.ok) {
    const kind = prep.format === documents.FORMATS.auto ? (parsed.kind || documents.FORMATS.document) : prep.format;
    const retry = [...messages, { role: 'assistant', content: first }, { role: 'user', content: `That reply did not follow the required format (${parsed.reason}). Send it again as the JSON object only, following the format rules exactly.` }];
    const r = await provider.generate({ system: prep.system, messages: retry, userId: req.user.id, organisationId: orgOf(req), raw: true });
    last = String(r.text || '').slice(0, MAX_ANSWER_CHARS * 2);
    parsed = documents.parseDocument(last, kind);
    // Still off after the correction: keep the report anyway (it is still the
    // practitioner's to read and edit); only the template fill will find fewer sections.
    if (parsed.ok && prep.report) reports.checkHeadings(parsed.doc, prep.report);
  }
  if (parsed.ok && prep.report) parsed.doc.report = { kind: prep.report.kind, goals: prep.report.goals };
  if (parsed.ok) return { kind: parsed.doc.kind, document: parsed.doc };
  return { kind: 'text', answer: documents.looksLikeDocument(last) ? NO_LAYOUT : (toRichText(last).trim().slice(0, MAX_ANSWER_CHARS) || NO_LAYOUT) };
}

async function keep(req, prep, settled, streamed) {
  if (settled.document) return persist(req, prep, JSON.stringify(settled.document), streamed, settled.kind);
  return persist(req, prep, settled.answer, streamed, 'text');
}

/** A reply that may be a document, answered as one JSON response. */
async function replyWithDocument(req, res, prep) {
  const messages = [...prep.history, { role: 'user', content: prep.message }];
  let settled;
  try {
    const r = await provider.generate({ system: prep.system, messages, userId: req.user.id, organisationId: orgOf(req), raw: true });
    settled = await settleReply(req, prep, messages, r.text);
  } catch (err) {
    if (err?.message === 'content_blocked') return res.json({ status: 'blocked', answer: BLOCKED_ANSWER });
    return res.json({ status: 'unavailable', answer: failureAnswer(err) });
  }
  const conversation = await keep(req, prep, settled, false);
  res.json({ status: 'ok', conversationId: conversation.id, messageId: conversation.lastMessageId, kind: settled.kind, ...(settled.document ? { document: settled.document } : { answer: settled.answer }) });
}

/**
 * Auto mode, streamed. The first characters decide: a reply that opens like
 * JSON is a document — collected, checked, then sent whole as a `document`
 * event (a `shape` event says one is coming); anything else is a chat answer
 * and streams as `delta`s exactly as before.
 */
async function streamAuto(req, res, prep) {
  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  const messages = [...prep.history, { role: 'user', content: prep.message }];
  const chat = plainTextStream((t) => sseSend(res, 'delta', { t }), toRichText);
  let mode = null; let head = '';
  const onText = (t) => {
    if (mode === 'text') { chat.push(t); return; }
    if (mode === 'doc') return;
    head += t;
    const start = head.trimStart();
    if (!start) return;
    if (start[0] === '`' && start.length < 3) return; // wait: a code fence or just a backtick?
    if (documents.looksLikeDocument(start)) { mode = 'doc'; sseSend(res, 'shape', { kind: 'document' }); return; }
    mode = 'text'; chat.push(head);
  };
  let settled;
  try {
    const r = await provider.generate({ system: prep.system, messages, userId: req.user.id, organisationId: orgOf(req), raw: true, onText });
    if (mode === 'text' || (mode === null && !documents.looksLikeDocument(r.text))) {
      chat.flush();
      settled = { kind: 'text', answer: toRichText(String(r.text || '')).trim().slice(0, MAX_ANSWER_CHARS) };
    } else {
      settled = await settleReply(req, prep, messages, r.text);
    }
  } catch (err) {
    sseSend(res, err?.message === 'content_blocked' ? 'blocked' : 'unavailable', { answer: err?.message === 'content_blocked' ? BLOCKED_ANSWER : failureAnswer(err) });
    return res.end();
  }
  const conversation = await keep(req, prep, settled, true);
  if (settled.document) sseSend(res, 'document', { conversationId: conversation.id, messageId: conversation.lastMessageId, kind: settled.kind, document: settled.document });
  else sseSend(res, 'done', { conversationId: conversation.id, answer: settled.answer });
  res.end();
}

// ── Chat (server-sent events) ────────────────────────────────────────────────
function sseSend(res, event, data) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }

router.post('/api/assist/chat/stream', rateLimit, safe(async (req, res) => {
  if (!provider.isEnabled()) return res.json({ status: 'unavailable', answer: DISABLED });
  const prep = await prepare(req, res);
  if (!prep) return;
  if (prep.format === documents.FORMATS.auto) return streamAuto(req, res, prep);
  if (prep.format) return replyWithDocument(req, res, prep); // a forced document is not streamed: answered as JSON

  res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let answer;
  try {
    const r = await provider.generate({
      system: prep.system, messages: [...prep.history, { role: 'user', content: prep.message }],
      userId: req.user.id, organisationId: orgOf(req), onText: (t) => sseSend(res, 'delta', { t }),
    });
    answer = String(r.text || '').slice(0, MAX_ANSWER_CHARS);
  } catch (err) {
    // A `blocked` event means the client MUST discard every delta shown.
    sseSend(res, err?.message === 'content_blocked' ? 'blocked' : 'unavailable', { answer: err?.message === 'content_blocked' ? BLOCKED_ANSWER : failureAnswer(err) });
    return res.end();
  }
  const conversation = await persist(req, prep, answer, true);
  sseSend(res, 'done', { conversationId: conversation.id, answer });
  res.end();
}));

// ── Conversations ────────────────────────────────────────────────────────────
// ── Document actions: "in your own words" → a list of fixed tools ───────────
// The pane runs formatting as CODE (assist-word-format.js / assist-excel-format.js).
// This endpoint only translates a typed instruction into which of those tools
// to run. It is sent the instruction — never the document — and the
// instruction is de-identified like any other message (a person may type
// "fix Noah's report"). The reply is filtered to the ids the pane offered, so
// the model cannot invent an action.
const ACTIONS = {
  word: {
    formatcheck: 'List every departure from the Opal styling with where it is and a Fix button for each: fonts, blank lines, double spaces, headings, tables, captions, out-of-date contents page',
    format: 'Apply the Opal document standard: fonts, sizes, colours, heading and table styles',
    tidy: 'Remove surplus blank lines and blank pages made of empty lines',
    pages: 'Start every main heading on a new page',
    toc: 'Refresh the contents page, page numbers and cross-references',
    check: 'Report problems without changing anything: missing appendices, heading-level jumps, empty headings, wrong fonts, double spaces, unfilled placeholders',
    refs: 'Turn typed "Table 1" captions into real numbered captions and typed "Appendix B" mentions into live cross-references, then refresh contents and fields',
    recs: 'List every written RECOMMENDATION paragraph in the Recommendation overview table, one row each by support type',
    write: 'Chat: draft the report section at the cursor from the notes there',
    rephrase: 'Chat: rephrase the selected text in plain, person-centred English',
    strengthen: 'Chat: rewrite the selected recommendation in reasonable-and-necessary terms with impact, goal, support and outcome',
    finding: 'Chat: write the KEY FINDING paragraph for the selected section',
    break: 'Insert a page break at the cursor',
    section: 'Insert a next-page section break at the cursor, so what follows can have its own header, footer or page numbering',
    header: 'Set or clear the page header on every section, using the wording the person typed',
    footer: 'Set or clear the page footer on every section, using the wording the person typed, optionally with Page X of Y',
    style: 'Give the selected paragraphs a built-in style the person named: Heading 1-4, Title, Subtitle, Caption, Normal',
    table: 'Insert an empty table in the Opal table style at the cursor, sized from the person\'s words (default 3 by 3)',
    margins: 'Set the page margins on every page: Opal\'s own by default, or normal, narrow or wide if named',
    orientation: 'Turn the pages landscape or portrait',
    firstpage: 'Give the first page its own header and footer (a cover page), or turn that off',
    layout: 'Change nothing: attach a structure-only layout summary (headings, breaks, headers, footers — no body text) to the chat, for a question about WHY the layout looks the way it does',
  },
  excel: {
    table: 'Format the selected range as an Opal table: green header row, banded rows, borders, Arial',
    fit: 'Auto-fit column widths and wrap long text in the selection',
    freeze: 'Freeze the top row so headings stay visible',
    totals: 'Add a totals row that sums every numeric column in the selection',
    numbers: 'Format numeric columns consistently: currency for money headings, two decimals otherwise, dates as d/mm/yyyy',
    check: 'Report problems without changing anything: blank cells, numbers stored as text, duplicate rows, mixed date formats',
  },
};
router.post('/api/assist/actions', rateLimit, safe(async (req, res) => {
  const body = req.body || {};
  const surface = ACTIONS[body.surface] ? body.surface : null;
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 600) : '';
  if (!surface || !instruction) return res.status(400).json({ error: 'invalid_request' });
  if (!provider.isEnabled()) return res.json({ status: 'unavailable', actions: [], note: DISABLED });
  const menu = ACTIONS[surface];
  const checked = await deid.check({ text: instruction });
  const system = 'You translate one instruction from a staff member into document tools. Reply with ONLY a JSON object: '
    + '{"actions": ["id", ...], "note": "one short sentence"}. Use only these ids, in the order they should run; an empty list if none fits. '
    + 'Never include anything else, and never repeat the instruction.\n\nTOOLS\n'
    + Object.entries(menu).map(([id, d]) => `${id}: ${d}`).join('\n');
  let text;
  try {
    const r = await provider.generate({ system, messages: [{ role: 'user', content: checked.text }], userId: req.user.id, organisationId: orgOf(req) });
    text = String(r.text || '');
  } catch (err) {
    if (err?.message === 'content_blocked') return res.json({ status: 'blocked', actions: [], note: BLOCKED_ANSWER });
    return res.json({ status: 'unavailable', actions: [], note: failureAnswer(err) });
  }
  let parsed = null;
  try { parsed = JSON.parse((text.match(/\{[\s\S]*\}/) || [''])[0]); } catch (e) { parsed = null; }
  const actions = Array.isArray(parsed?.actions) ? [...new Set(parsed.actions.filter((id) => typeof id === 'string' && menu[id]))].slice(0, 6) : [];
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req), action: 'assist.actions', targetType: 'assist_surface', targetId: surface,
    metadata: { surface, actions, instructionChars: instruction.length, hiddenCount: checked.hidden.length }, ipAddress: req.ip,
  }).catch(() => {});
  res.json({ status: 'ok', actions, note: actions.length ? '' : 'None of the document tools fits that. Ask it in the chat below instead.' });
}));

// `names_client` tells the side panel whether a chat may still change folder.
const MAX_LISTED = 200;
router.get('/api/assist/conversations', safe(async (req, res) => {
  const filter = typeof req.query.client === 'string' ? req.query.client : null;
  if (filter && filter !== 'general' && !CLIENT_REF_RE.test(filter)) return res.status(400).json({ error: 'invalid_client' });
  const where = filter === 'general' ? ' AND client_ref IS NULL' : filter ? ' AND client_ref = $2' : '';
  const { rows } = await pool.query(
    `SELECT c.id, c.title, c.surface, c.client_ref, c.updated_at, c.expires_at, c.pinned_at, ${chatList.NAMES_CLIENT} AS names_client
       FROM (SELECT * FROM assist_conversations WHERE user_id = $1 AND expires_at > NOW()${where} ORDER BY (pinned_at IS NOT NULL) DESC, updated_at DESC LIMIT ${MAX_LISTED}) c ORDER BY c.updated_at DESC`,
    filter && filter !== 'general' ? [req.user.id, filter] : [req.user.id]);
  res.json({ conversations: rows });
}));

router.get('/api/assist/conversations/:id', safe(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Conversation not found' });
  const c = await pool.query('SELECT id, title, surface, client_ref, updated_at, expires_at, offline_tokens FROM assist_conversations WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!c.rows.length) return res.status(404).json({ error: 'Conversation not found' });
  const m = await pool.query('SELECT id, role, content, kind, hidden_count, created_at, edited_at, written_offline_at FROM assist_messages WHERE conversation_id = $1 ORDER BY COALESCE(written_offline_at, created_at), id', [req.params.id]);
  // Who the codes in offline-written parts mean. The browser never saw those names.
  const { offline_tokens: offlineTokens, ...conversation } = c.rows[0];
  const offlineNames = await namesFor(offlineTokens);
  res.json({ conversation, offlineNames, offlineKnown: (offlineTokens || []).filter((t) => offlineNames[t.token]), messages: m.rows.map((r) => {
    if (r.kind !== 'document' && r.kind !== 'casenote') return r;
    let doc = null; try { doc = JSON.parse(r.content); } catch (_) { doc = null; }
    return { ...r, content: doc ? documents.documentToText(doc) : '', document: doc };
  }) });
}));

/** The caller's own conversation, or null after answering 404. */
async function ownConversation(req, res, id) {
  if (!isUuid(id)) { res.status(404).json({ error: 'Conversation not found' }); return null; }
  const { rows } = await pool.query('SELECT * FROM assist_conversations WHERE id = $1 AND user_id = $2', [id, req.user.id]);
  if (!rows.length) { res.status(404).json({ error: 'Conversation not found' }); return null; }
  return rows[0];
}

/** Guard every string; responds 422/400/503 and returns false on refusal. */
async function guardAll(res, strings, knownIn, clientRef) {
  const known = withClient(knownIn, clientRef);
  if (!known) { res.status(400).json({ error: 'client_token_conflict', answer: 'This chat\'s client token is out of step. Start a new chat for this client.' }); return false; }
  if (clientRef && !(await clientResolvable(clientRef))) { res.status(503).json({ error: 'client_unresolvable', answer: NO_CLIENT_CHECK }); return false; }
  for (const txt of strings) {
    if (!txt) continue;
    const reason = await deid.assertClean({ text: txt, known });
    if (reason) { res.status(422).json({ error: 'identifiers_present', code: reason, answer: 'That text still contains a name or contact detail. It has to be hidden before it can be used.' }); return false; }
  }
  return true;
}

// ── Revise one highlighted passage ───────────────────────────────────────────
// Only the passage, the instruction and (for coherence) the document around it
// are sent — all tokenised by the page and guarded here. The answer replaces
// the passage in the page; the page saves the document afterwards.
const MAX_PASSAGE_CHARS = 4000;
const REVISE_PROMPT = 'REWRITING ONE PASSAGE\nThe staff member highlighted one passage of a document and wants only that passage rewritten. '
  + 'Reply with ONLY the replacement text for the passage — nothing before or after it, no quotation marks, no commentary. '
  + 'Keep it the same kind of text: a sentence stays a sentence, one dot point stays one dot point (do not add a bullet mark), a heading stays a short heading. '
  + 'Keep every fact and every token such as [CLIENT_1] exactly as written unless the instruction says otherwise. The DOCUMENT section is context only — do not rewrite it.';
router.post('/api/assist/revise', rateLimit, safe(async (req, res) => {
  if (!provider.isEnabled()) return res.json({ status: 'unavailable', answer: DISABLED });
  const body = req.body || {};
  const passage = typeof body.passage === 'string' ? body.passage.trim() : '';
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 600) : '';
  const context = typeof body.context === 'string' ? body.context.trim().slice(0, 20000) : '';
  if (!passage || passage.length > MAX_PASSAGE_CHARS || !instruction) return res.status(400).json({ error: 'invalid_request', answer: 'Highlight some text and say how to change it.' });
  const conversation = await ownConversation(req, res, body.conversationId);
  if (!conversation) return;
  if (!(await guardAll(res, [passage, instruction, context], body.known, conversation.client_ref || null))) return;
  const system = buildSystemPrompt({ user: req.user, surface: conversation.surface, clientChat: !!conversation.client_ref })
    + '\n\n' + REVISE_PROMPT + (context ? '\n\nDOCUMENT (context only)\n' + context : '');
  let text;
  try {
    const r = await provider.generate({ system, messages: [{ role: 'user', content: `Instruction: ${instruction}\n\nPassage:\n${passage}` }], userId: req.user.id, organisationId: orgOf(req) });
    text = String(r.text || '').replace(/^["“]|["”]$/g, '').trim().slice(0, MAX_PASSAGE_CHARS * 2);
  } catch (err) {
    if (err?.message === 'content_blocked') return res.json({ status: 'blocked', answer: BLOCKED_ANSWER });
    return res.json({ status: 'unavailable', answer: failureAnswer(err) });
  }
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req), action: 'assist.revise', targetType: 'assist_conversation', targetId: conversation.id,
    metadata: { passageChars: passage.length, instructionChars: instruction.length, clientChat: !!conversation.client_ref }, ipAddress: req.ip,
  }).catch(() => {});
  res.json({ status: 'ok', text });
}));

// ── Save edits to a document ─────────────────────────────────────────────────
router.put('/api/assist/conversations/:id/messages/:mid', safe(async (req, res) => {
  const conversation = await ownConversation(req, res, req.params.id);
  if (!conversation) return;
  if (!/^\d{1,18}$/.test(String(req.params.mid))) return res.status(404).json({ error: 'Message not found' });
  const m = await pool.query(`SELECT id, kind FROM assist_messages WHERE id = $1 AND conversation_id = $2 AND role = 'assistant' AND kind IN ('document', 'casenote')`, [req.params.mid, conversation.id]);
  if (!m.rows.length) return res.status(404).json({ error: 'Message not found' });
  // Edits keep the document's kind, but a case note may be freely re-sectioned by its author.
  const checked = documents.validateDocument(req.body && req.body.document, 'document');
  if (!checked.ok) return res.status(400).json({ error: 'invalid_document', code: checked.reason });
  checked.doc.kind = m.rows[0].kind;
  if (!(await guardAll(res, documents.documentStrings(checked.doc), req.body.known, conversation.client_ref || null))) return;
  await pool.query('UPDATE assist_messages SET content = $1, edited_at = NOW() WHERE id = $2', [JSON.stringify(checked.doc), m.rows[0].id]);
  await pool.query(`UPDATE assist_conversations SET updated_at = NOW(), expires_at = NOW() + ($2 || ' days')::interval WHERE id = $1`, [conversation.id, String(RETENTION_DAYS)]);
  await db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req), action: 'assist.document_edited', targetType: 'assist_conversation', targetId: conversation.id,
    metadata: { kind: checked.doc.kind, blocks: checked.doc.blocks.length }, ipAddress: req.ip,
  }).catch(() => {});
  res.json({ ok: true, document: checked.doc });
}));

router.delete('/api/assist/conversations/:id', safe(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Conversation not found' });
  const r = await pool.query('DELETE FROM assist_conversations WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Conversation not found' });
  await db.logAuditEvent({ actorUserId: req.user.id, organisationId: orgOf(req), action: 'assist.conversation_deleted', targetType: 'assist_conversation', targetId: req.params.id, metadata: {}, ipAddress: req.ip }).catch(() => {});
  res.json({ ok: true });
}));

chatList.mount(router, {
  pool, safe, ownConversation, authoriseClient, clientResolvable, withClient, NO_CLIENT_CHECK,
  audit: (req, action, targetId, metadata) => db.logAuditEvent({
    actorUserId: req.user.id, organisationId: orgOf(req), action, targetType: 'assist_conversation', targetId, metadata, ipAddress: req.ip,
  }).catch(() => {}),
});

/** Retention: delete expired conversations (messages cascade). Called daily and at boot. */
async function purgeExpired() {
  const r = await pool.query('DELETE FROM assist_conversations WHERE expires_at <= NOW()');
  return r.rowCount || 0;
}

module.exports = router;
module.exports.purgeExpired = purgeExpired;
module.exports.ACTIONS = ACTIONS;
module.exports.RETENTION_DAYS = RETENTION_DAYS;
module.exports._resetRateLimitForTests = _resetRateLimitForTests;
module.exports._resetOcrForTests = _resetOcrForTests;
module.exports.MAX_MESSAGE_CHARS = MAX_MESSAGE_CHARS;
module.exports._trimHistory = trimHistory;
