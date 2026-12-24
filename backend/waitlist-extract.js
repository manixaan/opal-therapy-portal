'use strict';

/**
 * WAITLIST — "smart read" of a referral email. Fixed rules only (no AI, no
 * model call): it pulls out WHO, never WHAT. The outputs are contact fields —
 * the client's name, email and phone, and the referrer's name, company and
 * email — and nothing else from the email is returned. Diagnoses, reasons for
 * referral, funding and history are never read into a field: every value is
 * passed through the waitlist's therapy screen and dropped if it trips it.
 *
 * Sources, strongest first:
 *   1. labelled fields in an attached referral form (PDF / Word / text),
 *   2. labelled fields and phrases in the email body,
 *   3. the subject ("Referral for Jane Citizen"),
 *   4. the sender (From) and the signature block, for the referrer,
 *   5. the sender's email domain, for the company (not for free-mail).
 *
 * A value that is not found stays null: nothing is guessed.
 */

// ── Names ───────────────────────────────────────────────────────────────────

const NAME_STOPWORDS = new Set([
  'kind', 'regards', 'warm', 'best', 'thanks', 'thank', 'cheers', 'dear', 'hi', 'hello', 'please', 'team',
  'referral', 'referrals', 'refer', 'support', 'supports', 'coordinator', 'coordination', 'plan', 'manager',
  'ndis', 'participant', 'client', 'patient', 'name', 'date', 'birth', 'dob', 'address', 'phone', 'mobile',
  'email', 'contact', 'details', 'form', 'new', 'urgent', 're', 'fw', 'fwd', 'intake', 'admin', 'office',
  'mr', 'mrs', 'ms', 'miss', 'dr', 'the', 'and', 'for', 'with', 'from', 'our', 'my', 'your', 'this',
  'occupational', 'therapy', 'therapist', 'speech', 'physio', 'physiotherapy', 'assessment', 'service', 'services',
  'unknown', 'n/a', 'na', 'tbc', 'tba', 'none', 'nil', 'yes', 'no',
]);
const NAME_PARTICLES = new Set(['van', 'von', 'der', 'den', 'ter', 'de', 'des', 'da', 'del', 'della', 'di', 'le', 'la', 'bin', 'binti', 'al', 'el', 'du', 'dos', 'st']);
const TITLE_RE = /^(?:mr|mrs|ms|miss|mx|dr|master)\.?\s+/i;

/** A person's name: 2–4 capitalised words (particles allowed), no digits, not a stopword. */
function cleanName(raw) {
  if (!raw) return null;
  // Stop at whatever follows the name on the same line (cut BEFORE collapsing gaps).
  let s = String(raw).replace(/[\u2018\u2019]/g, "'")
    .split(/\s{2,}|\t| [-–|•] |[(,;/:]| (?:dob|d\.o\.b|date\s+of\s+birth|born|aged?|ndis|phone|mobile|email|ph)\b/i)[0]
    .replace(/\s+/g, ' ').trim();
  s = s.replace(TITLE_RE, '').replace(/[.:]+$/, '').trim();
  if (!s || s.length > 60 || /\d|@/.test(s)) return null;
  const words = s.split(' ');
  if (words.length < 2 || words.length > 4) return null;
  let real = 0;
  for (const w of words) {
    const lw = w.toLowerCase();
    if (NAME_PARTICLES.has(lw)) continue;
    if (NAME_STOPWORDS.has(lw)) return null;
    if (!/^[A-Z\u00C0-\u00DE][A-Za-z\u00C0-\u00FF'’-]*$/.test(w)) return null;
    real += 1;
  }
  if (real < 2) return null;
  // ALL-CAPS names (forms) → Title Case
  return words.map((w) => (w === w.toUpperCase() && w.length > 1 ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
}

// ── Contact values ──────────────────────────────────────────────────────────

const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
function cleanEmail(raw) {
  const m = EMAIL_RE.exec(String(raw || ''));
  return m && m[0].length <= 200 ? m[0].replace(/\.$/, '').toLowerCase() : null;
}

/** Australian phone numbers (mobile, landline, 13/1300/1800), kept as written. */
const PHONE_RE = /(?:\+?61[\s-]?\(?0?\)?[2-478]|\(?0[2-478]\)?)(?:[\s-]?\d){8}|\b1[38]00(?:[\s-]?\d){6}\b|\b13(?:[\s-]?\d){4}\b/;
function cleanPhone(raw) {
  const m = PHONE_RE.exec(String(raw || ''));
  if (!m) return null;
  const v = m[0].replace(/\s+/g, ' ').trim();
  return /^[0-9+()\s-]{6,40}$/.test(v) ? v : null;
}

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.com.au', 'hotmail.com', 'hotmail.com.au', 'live.com', 'live.com.au',
  'msn.com', 'yahoo.com', 'yahoo.com.au', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'bigpond.com', 'bigpond.net.au',
  'bigpond.com.au', 'optusnet.com.au', 'iinet.net.au', 'tpg.com.au', 'internode.on.net', 'aol.com', 'protonmail.com',
  'proton.me', 'gmx.com', 'westnet.com.au', 'dodo.com.au', 'example.com',
]);
const UPPER_TOKENS = new Set(['wa', 'nsw', 'vic', 'qld', 'sa', 'nt', 'act', 'tas', 'ndis', 'au', 'uk', 'nz', 'usa', 'csa', 'lac']);
const SECOND_LEVEL = new Set(['com', 'org', 'net', 'gov', 'edu', 'asn', 'id', 'co']);

/** "referrals@brightpath-supports.com.au" → "Brightpath Supports"; free-mail → null. */
function companyFromDomain(email) {
  const e = cleanEmail(email);
  if (!e) return null;
  let host = e.split('@')[1];
  if (FREE_MAIL.has(host)) return null;
  let labels = host.split('.').filter(Boolean);
  if (labels.length && labels[labels.length - 1].length === 2 && labels.length > 2 && SECOND_LEVEL.has(labels[labels.length - 2])) {
    labels = labels.slice(0, -2);                // x.com.au → [x]
  } else if (labels.length > 1) labels = labels.slice(0, -1);        // x.com → [x]
  labels = labels.filter((l) => !['www', 'mail', 'email', 'mx', 'smtp', 'au'].includes(l));
  if (!labels.length) return null;
  // gov-style hosts read right to left: health.wa.gov.au → "WA Health"
  const parts = host.includes('.gov.') && labels.length > 1 ? labels.slice().reverse() : [labels[labels.length - 1]];
  const words = parts.join('-').split(/[-_]+/).filter(Boolean).map((w) => (UPPER_TOKENS.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
  const v = words.join(' ').slice(0, 160);
  return v.length >= 2 ? v : null;
}

// ── Text → labelled values ──────────────────────────────────────────────────

function normText(t) {
  return String(t || '').replace(/\r\n?/g, '\n').replace(/\u00A0/g, ' ').replace(/[ \t]+\n/g, '\n');
}

/**
 * First value written after any of `labels` ("Label: value", "Label - value",
 * or the label alone on a line with the value on the next line).
 */
function labelled(text, labels, accept) {
  const lines = normText(text).split('\n');
  const lab = new RegExp('^\\s*(?:\\*+|[-•]\\s*)?(?:' + labels.join('|') + ')\\s*(?:\\*+)?\\s*(?:[:\\-–=]|\\t|\\s{2,})\\s*(.*)$', 'i');
  const labOnly = new RegExp('^\\s*(?:' + labels.join('|') + ')\\s*[:\\-–]?\\s*$', 'i');
  for (let i = 0; i < lines.length; i += 1) {
    let m = lab.exec(lines[i]);
    let v = m && m[1].trim();
    if (!v && (m || labOnly.test(lines[i]))) v = (lines[i + 1] || '').trim();
    if (!v) continue;
    const got = accept(v);
    if (got) return got;
  }
  return null;
}

const CLIENT_LABELS = [
  "participant'?s?\\s+(?:full\\s+)?name", "name\\s+of\\s+(?:the\\s+)?(?:participant|client|person|child|consumer)",
  "client'?s?\\s+(?:full\\s+)?name", "patient'?s?\\s+(?:full\\s+)?name", "child'?s?\\s+(?:full\\s+)?name",
  "consumer\\s+name", "customer\\s+name", "person\\s+(?:being\\s+)?referred", "referred\\s+person",
  'participant', 'client',
];
const CLIENT_FIRST = ["(?:participant'?s?|client'?s?)?\\s*(?:first|given)\\s+name"];
const CLIENT_LAST = ["(?:participant'?s?|client'?s?)?\\s*(?:surname|last\\s+name|family\\s+name)"];
const CLIENT_EMAIL = ["(?:participant'?s?|client'?s?)\\s+e-?mail(?:\\s+address)?"];
const CLIENT_PHONE = ["(?:participant'?s?|client'?s?)\\s+(?:phone|mobile|contact\\s+(?:number|phone)|ph)(?:\\s+number)?"];
const REF_NAME = ["referrer'?s?\\s+(?:full\\s+)?name", 'referrer', 'referred\\s+by', "referring\\s+(?:person|worker|practitioner)",
  "support\\s+coordinator(?:'?s)?(?:\\s+name)?", "coordinator'?s?\\s+name", "case\\s+manager(?:'?s)?(?:\\s+name)?", 'contact\\s+person'];
const REF_COMPANY = ["referrer'?s?\\s+(?:organi[sz]ation|agency|company|service|provider)", "referring\\s+(?:organi[sz]ation|agency|service|provider)",
  "organi[sz]ation(?:\\s+name)?", 'agency(?:\\s+name)?', 'company(?:\\s+name)?', "support\\s+coordination\\s+(?:provider|agency|organi[sz]ation)"];
const REF_EMAIL = ["referrer'?s?\\s+e-?mail(?:\\s+address)?", "coordinator'?s?\\s+e-?mail", "case\\s+manager'?s?\\s+e-?mail"];

/** "Referral for Jane Citizen", "Jane Citizen - referral", "New referral: Jane Citizen". */
function nameFromSubject(subject) {
  const s = String(subject || '').replace(/^\s*(?:re|fw|fwd)\s*:\s*/gi, '');
  const pats = [
    /referral\s*(?:for|re|regarding|of|[-–:|])\s*(?:participant|client|patient)?\s*[-–:]?\s*(.+)$/i,
    /^(.+?)\s*[-–:|]\s*(?:new\s+)?referral\b/i,
  ];
  for (const p of pats) {
    const m = p.exec(s);
    const n = m && cleanName(m[1]);
    if (n) return n;
  }
  return null;
}

/** "I would like to refer Jane Citizen", "referral for our client, Jane Citizen". */
function nameFromBodyPhrase(body) {
  const t = normText(body);
  const pats = [
    /\b(?:refer(?:ring)?|referral\s+for)\s+(?:my|our|a|the)?\s*(?:client|participant|patient|son|daughter|child)?\s*,?\s*((?:[A-Z][A-Za-z'’-]+\s+){1,3}[A-Z][A-Za-z'’-]+)/,
    /\b(?:client|participant)\s*,\s*((?:[A-Z][A-Za-z'’-]+\s+){1,3}[A-Z][A-Za-z'’-]+)/,
  ];
  for (const p of pats) {
    const m = p.exec(t);
    const n = m && cleanName(m[1]);
    if (n) return n;
  }
  return null;
}

const SIGN_OFF = /^\s*(?:kind\s+regards|warm(?:est)?\s+regards|best\s+regards|regards|many\s+thanks|thanks(?:\s+(?:so\s+much|again))?|thank\s+you|cheers|sincerely|yours\s+sincerely|yours\s+faithfully|best\s+wishes|best)\s*[,.!]?\s*$/i;
const ORG_WORDS = /\b(?:pty|ltd|limited|inc|incorporated|services?|supports?|health|care|group|coordination|solutions|association|foundation|council|hospital|clinic|centre|center|network|australia|plan\s*management|partners|community|agency|ndis|lac|connect|options|living|disability|social|family|families|youth|aged|mission|church|trust|co-?op)\b/i;
const ROLE_WORDS = /\b(?:coordinator|manager|officer|planner|worker|specialist|consultant|lead|director|practitioner|navigator|advis[oe]r|coach|assistant|administrator|team\s+leader|partner|clinician|nurse|psychologist|social\s+worker)\b/i;

/** Referrer name / company / email from the signature block after the last sign-off. */
function signature(body) {
  const lines = normText(body).split('\n');
  let at = -1;
  for (let i = 0; i < lines.length; i += 1) if (SIGN_OFF.test(lines[i])) at = i;
  if (at === -1) return {};
  const after = lines.slice(at + 1).map((l) => l.trim()).filter(Boolean).slice(0, 8);
  const out = {};
  for (const l of after) {
    if (/^(?:>|-{2,}|_{2,}|on .+ wrote:|from:|sent:)/i.test(l)) break; // quoted thread
    if (!out.name && !ROLE_WORDS.test(l) && !ORG_WORDS.test(l)) { const n = cleanName(l); if (n) { out.name = n; continue; } }
    if (!out.email && EMAIL_RE.test(l)) { out.email = cleanEmail(l); continue; }
    if (cleanPhone(l) && l.replace(/[^0-9]/g, '').length >= 6 && l.length < 40) continue;
    if (/^(?:https?:\/\/|www\.)/i.test(l)) continue;
    if (!out.company && ORG_WORDS.test(l) && !ROLE_WORDS.test(l) && l.length <= 80 && !/@/.test(l)) {
      out.company = l.replace(/\s*\|.*$/, '').replace(/[.,;]+$/, '').trim();
    }
  }
  return out;
}

const ROLE_MAILBOX = /^(?:info|admin|office|reception|referrals?|intake|enquir(?:y|ies)|hello|contact|team|no-?reply|donotreply|support|mail|accounts)$/i;

/**
 * @param {object} p
 *   fromName, fromEmail  — the sender (headers)
 *   subject, body        — the email's subject and plain-text body
 *   attachments          — [{ text }] text read from attached forms
 *   screen(value)        — the therapy screen; truthy = refuse the value
 * @returns {{ client:{name,email,phone}, referrer:{name,company,email}, found:string[] }}
 */
function extractReferral({ fromName = null, fromEmail = null, subject = '', body = '', attachments = [], screen = () => null } = {}) {
  const ok = (v) => (v && !screen(v) ? v : null);
  const texts = [...attachments.map((a) => a && a.text).filter(Boolean), body];
  const firstOf = (labels, accept) => { for (const t of texts) { const v = labelled(t, labels, accept); if (v) return v; } return null; };

  // Client
  let clientName = firstOf(CLIENT_LABELS, (v) => ok(cleanName(v)));
  if (!clientName) {
    for (const t of texts) {
      const f = labelled(t, CLIENT_FIRST, (v) => (/^[A-Z][A-Za-z'’-]+$/.test(v.split(/\s{2,}|\t/)[0].trim()) ? v.split(/\s{2,}|\t/)[0].trim() : null));
      const l = labelled(t, CLIENT_LAST, (v) => (/^[A-Z][A-Za-z'’-]+$/.test(v.split(/\s{2,}|\t/)[0].trim()) ? v.split(/\s{2,}|\t/)[0].trim() : null));
      if (f && l) { clientName = ok(cleanName(f + ' ' + l)); if (clientName) break; }
    }
  }
  if (!clientName) clientName = ok(nameFromSubject(subject));
  if (!clientName) clientName = ok(nameFromBodyPhrase(body));
  const clientEmail = firstOf(CLIENT_EMAIL, cleanEmail);
  const clientPhone = firstOf(CLIENT_PHONE, cleanPhone);

  // Referrer
  const sig = signature(body);
  const sender = cleanEmail(fromEmail);
  const senderLocal = sender ? sender.split('@')[0] : '';
  const senderName = ok(cleanName(fromName));
  let refName = firstOf(REF_NAME, (v) => ok(cleanName(v))) || senderName || ok(sig.name || null);
  if (refName && clientName && refName.toLowerCase() === clientName.toLowerCase()) refName = ok(sig.name || null) || null;
  let refEmail = firstOf(REF_EMAIL, cleanEmail);
  if (!refEmail) refEmail = sender && !ROLE_MAILBOX.test(senderLocal) ? sender : (sig.email || sender);
  const company = firstOf(REF_COMPANY, (v) => ok(v.split(/\s{2,}|\t/)[0].replace(/[.,;]+$/, '').trim().slice(0, 160) || null))
    || ok(sig.company || null) || ok(companyFromDomain(refEmail)) || ok(companyFromDomain(sender));

  const out = {
    client: { name: clientName || null, email: clientEmail || null, phone: clientPhone || null },
    referrer: { name: refName || null, company: company || null, email: refEmail || null },
  };
  if (out.client.email && out.client.email === out.referrer.email) out.client.email = null;
  out.found = [
    out.client.name && 'client name', out.client.email && 'client email', out.client.phone && 'client phone',
    out.referrer.name && 'referrer', out.referrer.company && 'company', out.referrer.email && 'referrer email',
  ].filter(Boolean);
  return out;
}

// ── Attachment text (PDF / Word / text) ─────────────────────────────────────

/** PDF text rebuilt into lines from positioned items, so "Label: value" survives. */
async function pdfLines(bytes) {
  const { pdfPageItems } = require('./resource-file-quality');
  const pages = await pdfPageItems(bytes);
  const out = [];
  for (const items of pages) {
    const rows = new Map();
    for (const it of items) {
      const key = Math.round(it.y / 3);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(it);
    }
    for (const k of [...rows.keys()].sort((a, b) => b - a)) {
      const row = rows.get(k).sort((a, b) => a.x - b.x);
      let line = ''; let end = null;
      for (const it of row) {
        if (end !== null) line += it.x - end > 12 ? '  ' : (it.x - end > 1 ? ' ' : '');
        line += it.str; end = it.x + (it.w || 0);
      }
      out.push(line.trim());
    }
  }
  return out.join('\n');
}

/** Word (.docx) text: paragraphs → lines, table cells → two spaces. */
async function docxText(bytes) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(bytes);
  const f = zip.file('word/document.xml');
  if (!f) return '';
  const xml = await f.async('string');
  return xml.replace(/<w:tab\/>/g, '\t').replace(/<\/w:tc>/g, '  ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

const MAX_TEXT = 200000;
/** Text of the attachments that can carry a referral form; others are skipped. Never throws. */
async function attachmentTexts(atts, detectFormat, { max = 6 } = {}) {
  const out = [];
  for (const a of atts.slice(0, max)) {
    try {
      const t = detectFormat(a.fileName, a.bytes);
      if (t.error) continue;
      let text = '';
      if (t.format === 'pdf') text = await pdfLines(a.bytes);
      else if (t.format === 'docx') text = await docxText(a.bytes);
      else if (t.format === 'txt') text = a.bytes.toString('utf8');
      if (text) out.push({ text: text.slice(0, MAX_TEXT) });
    } catch (_) { /* unreadable attachment: skipped */ }
  }
  return out;
}

module.exports = {
  extractReferral, attachmentTexts, companyFromDomain, cleanName, cleanEmail, cleanPhone,
  nameFromSubject, nameFromBodyPhrase, signature, labelled, docxText, pdfLines,
};
