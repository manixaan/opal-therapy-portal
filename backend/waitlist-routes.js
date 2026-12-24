'use strict';

/**
 * WAITLIST — operational list of people waiting for first contact.
 *
 * Owner and admin only (requireRole). Therapist and read_only are refused at
 * the API, not merely hidden in the navigation.
 *
 * NO THERAPY DATA. The field set is fixed: contact name, phone, email, area,
 * optional MMM zone, status, dates and a short admin note. There is no
 * diagnosis, discipline, goal, funding or NDIS-number field, and the free-text
 * fields (area, admin note) are screened for therapy-shaped content and
 * rejected with 400 — a heuristic backstop, not a guarantee (see
 * docs/WAITLIST.md for the open decisions).
 *
 * MMM ZONE IS RECORDED, NEVER INFERRED. `mmm_zone` is whatever the user chose
 * (1–7) or NULL. Nothing in this file maps an area to a zone.
 *
 * ATTACHMENTS (emails, PDFs, Word, Excel, images, text, Outlook .msg) are OFF
 * unless WAITLIST_ATTACHMENTS_ENABLED=true (the earlier WAITLIST_EMAIL_EVIDENCE_ENABLED
 * also works). The type is decided server-side from extension + leading
 * bytes. Files are stored through the shared storage abstraction, never
 * forwarded or sent anywhere. Attachments inside an uploaded .eml are stored
 * as their own items, linked to the email.
 *
 * QUICK VIEW, as Resource Hub: PDF and Word stream inline to the shared
 * DocPreview viewer; images and text stream inline to the waitlist viewer
 * (nosniff + sandbox CSP); an email is shown as TEXT ONLY (no HTML, remote
 * content or attachments rendered). Excel, legacy Word and .msg are
 * download-only. Every view and download is audited.
 *
 * IMPORT: an .eml can become a new row, prefilled from its headers only
 * (sender, date) — never the subject or body — with the email and its
 * attachments stored as evidence. Duplicate Message-IDs are refused.
 * Real correspondence must not be imported until the decisions in
 * docs/WAITLIST.md are made.
 *
 * An entry can also REFERENCE an email kept outside the portal (a downloaded
 * .eml): file name, date and a short note — no content is stored.
 *
 * Exports (CSV / PDF / ZIP bundle with an offline interactive HTML snapshot)
 * are generated server-side for the authorised user and audited. Evidence is
 * INTERNAL by default: the ZIP carries an email (file or reference) only when
 * the user explicitly selects it (?emails=<ids>). CSV and PDF carry a count
 * only. No public link, no third-party sharing.
 *
 * Remove sets deleted_at. Removed rows and files are destroyed only by the
 * retention purge, which is OFF unless WAITLIST_PURGE_REMOVED_AFTER_DAYS is set
 * (the period is the owner's decision): see purgeRemoved().
 *
 * Import can keep the email file, or record it as a reference only (headers:
 * sender, date, Message-ID; no subject, body or attachments stored). Reference
 * import stores no content, so it works with attachments switched off.
 */

const express = require('express');
const router = express.Router();
const db = require('./database');
const { pool } = require('./database');
const { requireAuth, requireRole } = require('./permissions');
const log = require('./logger').createLogger('waitlist');

const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const orgOf = (req) => req.user?.organisation_id || null;

const STATUSES = ['waiting', 'contacted', 'offered', 'withdrawn', 'closed'];
const MMM_ZONES = [1, 2, 3, 4, 5, 6, 7];
const MAX_EVIDENCE_PER_ENTRY = 25;
const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
const MAX_LABEL = 80;

// ── Pure helpers (exported for unit tests) ───────────────────────────────────

function formatRef(n) {
  return 'WL-' + String(n).padStart(4, '0');
}

/**
 * Terms that indicate therapy / clinical / disability content. The waitlist
 * must not hold any; a match rejects the write. Word-boundary matched,
 * case-insensitive. Deliberately conservative: a false positive costs the user
 * a rephrase, a false negative puts clinical data in an operational list.
 */
const RESTRICTED_TERMS = [
  'therapy', 'therapies', 'therapist', 'therapeutic', 'diagnosis', 'diagnosed', 'diagnoses',
  'disorder', 'disability', 'disabilities', 'autism', 'autistic', 'asd', 'adhd',
  'cerebral palsy', 'down syndrome', 'syndrome', 'dyspraxia', 'dyslexia', 'developmental',
  'occupational', 'speech', 'physio', 'physiotherapy', 'psychology', 'psychologist',
  'psychiatric', 'mental health', 'anxiety', 'depression', 'trauma', 'behaviour support',
  'behavior support', 'assessment', 'fca', 'whodas', 'goal', 'goals', 'clinical', 'clinician',
  'medication', 'medical', 'condition', 'symptom', 'symptoms', 'treatment', 'intervention',
  'ndis number', 'ndis plan', 'plan manager', 'funding', 'participant', 'referral reason',
  'sensory', 'feeding', 'swallow', 'mobility', 'wheelchair', 'injury', 'hospital',
];
const RESTRICTED_RE = new RegExp(
  '\\b(' + RESTRICTED_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|') + ')\\b',
  'i');
// NDIS participant numbers are nine digits beginning 43.
const NDIS_NUMBER_RE = /\b43\d{7}\b/;

/** Returns the offending term (lower-case) or null. */
function findRestrictedContent(text) {
  if (text === null || text === undefined) return null;
  const s = String(text);
  if (NDIS_NUMBER_RE.test(s)) return 'ndis number';
  const m = RESTRICTED_RE.exec(s);
  return m ? m[1].toLowerCase().replace(/\s+/g, ' ') : null;
}

const str = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Parse a zone filter: 'all' | 'unzoned' | '1'..'7' | 'mm1'..'mm7'. Invalid → null. */
function parseZoneFilter(v) {
  if (v === undefined || v === null || v === '') return 'all';
  const s = String(v).trim().toLowerCase();
  if (s === 'all' || s === 'unzoned') return s;
  const m = /^(?:mm)?([1-7])$/.exec(s);
  return m ? Number(m[1]) : null;
}

/**
 * Validate and normalise an entry payload. `partial` = PATCH semantics (only
 * provided keys are checked). Returns { value, errors } — errors is an object
 * of field → message, empty when valid. Never infers mmm_zone.
 */
function validateEntry(input, { partial = false } = {}) {
  const b = input && typeof input === 'object' ? input : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const value = {};
  const errors = {};

  const want = (k) => !partial || has(k);

  if (want('contactName')) {
    const v = str(b.contactName, 120);
    if (!v) errors.contactName = 'Name is required';
    else value.contact_name = v;
  }
  if (want('contactPhone')) {
    const v = str(b.contactPhone, 40);
    if (v && !/^[0-9+()\s-]{6,40}$/.test(v)) errors.contactPhone = 'Phone may contain digits, spaces, +, - and brackets only';
    else value.contact_phone = v;
  }
  if (want('contactEmail')) {
    const v = str(b.contactEmail, 200);
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.contactEmail = 'Email address is not valid';
    else value.contact_email = v;
  }
  if (want('area')) {
    const v = str(b.area, 120);
    if (!v) errors.area = 'Area is required';
    else value.area = v;
  }
  if (want('mmmZone')) {
    const raw = b.mmmZone;
    if (raw === null || raw === undefined || raw === '') value.mmm_zone = null;
    else {
      const n = Number(String(raw).replace(/^mm/i, ''));
      if (!MMM_ZONES.includes(n)) errors.mmmZone = 'MMM zone must be MM1–MM7 or left blank';
      else value.mmm_zone = n;
    }
  }
  if (want('status')) {
    const v = str(b.status, 20) || (partial ? null : 'waiting');
    if (!STATUSES.includes(v)) errors.status = 'Status must be one of: ' + STATUSES.join(', ');
    else value.status = v;
  }
  if (has('dateAdded')) {
    const v = str(b.dateAdded, 10);
    if (v && !isIsoDate(v)) errors.dateAdded = 'Date added must be YYYY-MM-DD';
    else if (v) value.date_added = v;
    else if (partial) errors.dateAdded = 'Date added cannot be blank';
  }
  if (want('nextFollowUp')) {
    const v = str(b.nextFollowUp, 10);
    if (v && !isIsoDate(v)) errors.nextFollowUp = 'Follow-up must be YYYY-MM-DD';
    else value.next_follow_up = v;
  }
  if (want('adminNote')) {
    value.admin_note = str(b.adminNote, 500);
  }
  if (want('referrerName')) value.referrer_name = str(b.referrerName, 120);
  if (want('referrerCompany')) value.referrer_company = str(b.referrerCompany, 160);
  if (want('referrerEmail')) {
    const v = str(b.referrerEmail, 200);
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.referrerEmail = 'Referrer email is not valid';
    else value.referrer_email = v;
  }

  // No-therapy-data screen over every free-text field.
  for (const [field, col] of [['contactName', 'contact_name'], ['area', 'area'], ['adminNote', 'admin_note'],
    ['referrerName', 'referrer_name'], ['referrerCompany', 'referrer_company']]) {
    if (errors[field] || !value[col]) continue;
    const hit = findRestrictedContent(value[col]);
    if (hit) errors[field] = `The waitlist must not contain therapy or clinical information ("${hit}")`;
  }

  return { value, errors };
}

/** RFC 4180 cell, with spreadsheet formula injection neutralised. */
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

const EXPORT_COLUMNS = [
  ['Ref', (r) => formatRef(r.ref_number)],
  ['Name', (r) => r.contact_name],
  ['Phone', (r) => r.contact_phone],
  ['Email', (r) => r.contact_email],
  ['Referrer', (r) => r.referrer_name],
  ['Referrer company', (r) => r.referrer_company],
  ['Referrer email', (r) => r.referrer_email],
  ['Area', (r) => r.area],
  ['MMM zone', (r) => (r.mmm_zone ? 'MM' + r.mmm_zone : '')],
  ['Status', (r) => r.status],
  ['Date added', (r) => dateOnly(r.date_added)],
  ['Next follow-up', (r) => dateOnly(r.next_follow_up)],
  ['Admin note', (r) => r.admin_note],
  ['Email evidence (count)', (r) => String(r.evidence_count || 0)],
];

function dateOnly(d) {
  if (!d) return '';
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

function toCsv(rows) {
  const lines = [EXPORT_COLUMNS.map(([h]) => csvCell(h)).join(',')];
  for (const r of rows) lines.push(EXPORT_COLUMNS.map(([, f]) => csvCell(f(r))).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function zoneLabel(zone) {
  if (zone === 'all') return 'All zones';
  if (zone === 'unzoned') return 'No zone recorded';
  return 'MM' + zone;
}

// ── Attachment types (pure; unit-tested) ─────────────────────────────────────
// The format is decided by the server from the extension AND the leading
// bytes; the client's declared MIME is ignored. `preview` names the quick view:
//   email → text-only email view (headers + plain text, never HTML)
//   pdf / docx → the portal's shared DocPreview viewer (as Resource Hub)
//   image / text → shown inline in the waitlist viewer
//   null → download only (the viewer says so, as Resource Hub does)

const isPdf = (b) => b.slice(0, 5).toString('latin1') === '%PDF-';
const isZip = (b) => b[0] === 0x50 && b[1] === 0x4B && (b[2] === 0x03 || b[2] === 0x05);
const isOle = (b) => b.slice(0, 8).equals(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]));
const isPng = (b) => b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
const isJpg = (b) => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF;
const isText = (b) => !b.slice(0, 8192).includes(0);

const FORMATS = {
  eml:  { mime: 'message/rfc822', preview: 'email', check: isText, label: 'Email' },
  pdf:  { mime: 'application/pdf', preview: 'pdf', check: isPdf, label: 'PDF' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', preview: 'docx', check: isZip, label: 'Word' },
  doc:  { mime: 'application/msword', preview: null, check: isOle, label: 'Word (97-2003)' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', preview: null, check: isZip, label: 'Excel' },
  xls:  { mime: 'application/vnd.ms-excel', preview: null, check: isOle, label: 'Excel (97-2003)' },
  msg:  { mime: 'application/vnd.ms-outlook', preview: null, check: isOle, label: 'Outlook message' },
  png:  { mime: 'image/png', preview: 'image', check: isPng, label: 'Image' },
  jpg:  { mime: 'image/jpeg', preview: 'image', check: isJpg, label: 'Image' },
  txt:  { mime: 'text/plain; charset=utf-8', preview: 'text', check: isText, label: 'Text' },
};
const EXT_ALIASES = { jpeg: 'jpg' };
const ACCEPTED_EXTENSIONS = Object.keys(FORMATS).concat(Object.keys(EXT_ALIASES));

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || ''));
  if (!m) return null;
  const e = m[1].toLowerCase();
  return EXT_ALIASES[e] || e;
}

function cleanFileName(name) {
  return String(name || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 200);
}

/**
 * Decide the stored format of an upload. Returns { format } or { error }.
 * `bytes` is the decoded Buffer.
 */
function detectFormat(fileName, bytes) {
  const name = cleanFileName(fileName);
  if (!name) return { error: 'File name is required' };
  if (/[/\\]|\.\./.test(name)) return { error: 'Invalid file name' };
  const ext = extOf(name);
  const f = ext && FORMATS[ext];
  if (!f) return { error: 'File type not accepted. Accepted: ' + ACCEPTED_EXTENSIONS.map((e) => '.' + e).join(', ') };
  if (!bytes || !bytes.length) return { error: 'File is empty' };
  if (!f.check(bytes)) return { error: `The file's content does not match its .${ext} extension` };
  return { format: ext };
}

/** Decode a base64 upload. Returns { bytes } or { error }. */
function decodeUpload(fileData) {
  if (!fileData) return { error: 'File content is required' };
  const s = String(fileData);
  if (s.length > Math.ceil(MAX_EVIDENCE_BYTES * 4 / 3) + 8) return { error: 'File exceeds 10 MB limit', status: 413 };
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(s.slice(0, 2000))) return { error: 'File content must be base64-encoded' };
  return { bytes: Buffer.from(s, 'base64') };
}

function previewKindOf(format) {
  return (FORMATS[format] && FORMATS[format].preview) || null;
}

/** Back-compat for the original .eml-only contract (.eml only). */
function validateEmlUpload({ fileName, fileData }) {
  if (!fileData) return 'File content is required';
  const name = String(fileName || '');
  if (!/\.eml$/i.test(name)) return 'Only .eml email files can be attached';
  if (/[/\\]|\.\./.test(name) || name.length > 200) return 'Invalid file name';
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(String(fileData).slice(0, 1000))) return 'File content must be base64-encoded';
  return null;
}

// ── .eml → text-only preview (pure; unit-tested) ─────────────────────────────
// No HTML is ever returned: text/plain is preferred, an HTML-only message is
// reduced to its text, attachments and remote content are counted, never
// loaded. The client renders the result with textContent / escaped <pre>.

const EML_MAX_BODY_CHARS = 50000;

function decodeCharset(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
  try { return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs, { fatal: false }).decode(buf); }
  catch (_) { return buf.toString('latin1'); }
}

function decodeQuotedPrintable(str) {
  const soft = String(str).replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < soft.length; i++) {
    const c = soft[i];
    if (c === '=' && /^[0-9A-F]{2}$/i.test(soft.substr(i + 1, 2))) { bytes.push(parseInt(soft.substr(i + 1, 2), 16)); i += 2; }
    else { const b = Buffer.from(c, 'utf8'); for (const x of b) bytes.push(x); }
  }
  return Buffer.from(bytes);
}

/** RFC 2047 encoded-words in headers (=?utf-8?B?...?= / =?utf-8?Q?...?=). */
function decodeHeaderWords(v) {
  return String(v || '').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, txt) => {
    const buf = enc.toUpperCase() === 'B'
      ? Buffer.from(txt, 'base64')
      : decodeQuotedPrintable(txt.replace(/_/g, ' '));
    return decodeCharset(buf, cs);
  });
}

function splitHeadersBody(raw) {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : '';
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    if (!(k in headers)) headers[k] = line.slice(i + 1).trim();
  }
  return { headers, body };
}

function headerParam(value, name) {
  const m = new RegExp(name + '\\s*=\\s*("([^"]*)"|[^;\\s]+)', 'i').exec(String(value || ''));
  return m ? (m[2] !== undefined ? m[2] : m[1]) : null;
}

function decodePartBody(headers, body) {
  const enc = String(headers['content-transfer-encoding'] || '').toLowerCase();
  const buf = enc === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64')
    : enc === 'quoted-printable' ? decodeQuotedPrintable(body)
      : Buffer.from(body, 'latin1');
  return decodeCharset(buf, headerParam(headers['content-type'], 'charset'));
}

function htmlToText(html) {
  return String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n').trim();
}

/** Walk the MIME tree; collect the first text/plain and text/html, count the rest. */
function walkParts(headers, body, acc, depth) {
  const ct = String(headers['content-type'] || 'text/plain').toLowerCase();
  const disp = String(headers['content-disposition'] || '').toLowerCase();
  if (ct.startsWith('multipart/') && depth < 6) {
    const boundary = headerParam(headers['content-type'], 'boundary');
    if (!boundary) return;
    const parts = body.split('--' + boundary);
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i];
      if (p.startsWith('--')) break;
      // The CRLF before a boundary belongs to the delimiter, not the part.
      const sub = splitHeadersBody(p.replace(/^\r?\n/, '').replace(/\r?\n$/, ''));
      walkParts(sub.headers, sub.body, acc, depth + 1);
    }
    return;
  }
  if (disp.startsWith('attachment')) { acc.attachments += 1; return; }
  if (ct.startsWith('text/plain') && acc.plain === null) acc.plain = decodePartBody(headers, body);
  else if (ct.startsWith('text/html') && acc.html === null) acc.html = decodePartBody(headers, body);
  else acc.attachments += 1;
}

function emlToText(buf) {
  const raw = Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf || '');
  const { headers, body } = splitHeadersBody(raw);
  const acc = { plain: null, html: null, attachments: 0 };
  walkParts(headers, body, acc, 0);
  let text = acc.plain;
  const htmlOnly = text === null && acc.html !== null;
  if (htmlOnly) text = htmlToText(acc.html);
  text = String(text || '').replace(/\r\n/g, '\n');
  const truncated = text.length > EML_MAX_BODY_CHARS;
  const h = (k) => decodeHeaderWords(headers[k] || '').slice(0, 500) || null;
  return {
    from: h('from'), to: h('to'), cc: h('cc'), date: h('date'), subject: h('subject'),
    body: truncated ? text.slice(0, EML_MAX_BODY_CHARS) : text,
    truncated, htmlOnly, attachmentsOmitted: acc.attachments,
  };
}

/** Decode a MIME part body to raw bytes (base64 / quoted-printable / 7-8bit). */
function partBytes(headers, body) {
  const enc = String(headers['content-transfer-encoding'] || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQuotedPrintable(body);
  return Buffer.from(body, 'latin1');
}

/** filename / name, including RFC 2231 (filename*=utf-8''...) and RFC 2047. */
function partFileName(headers) {
  const disp = headers['content-disposition'] || '';
  const ct = headers['content-type'] || '';
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;\s]+)/i.exec(disp);
  if (star) {
    try { return decodeCharset(Buffer.from(decodeURIComponent(star[2]), 'latin1'), star[1] || 'utf-8'); }
    catch (_) { /* fall through */ }
  }
  const n = headerParam(disp, 'filename') || headerParam(ct, 'name');
  return n ? decodeHeaderWords(n) : null;
}

/**
 * Attachments inside an .eml: [{ fileName, bytes }]. Bodies (the text/plain
 * and text/html of the message) are not attachments. A forwarded message
 * (message/rfc822) comes back as an .eml. Bounded: 20 items, depth 6.
 */
function extractEmlAttachments(buf) {
  const raw = Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf || '');
  const out = [];
  (function walk(headers, body, depth) {
    if (out.length >= 20) return;
    const ct = String(headers['content-type'] || 'text/plain').toLowerCase();
    const disp = String(headers['content-disposition'] || '').toLowerCase();
    if (ct.startsWith('multipart/') && depth < 6) {
      const boundary = headerParam(headers['content-type'], 'boundary');
      if (!boundary) return;
      const parts = body.split('--' + boundary);
      for (let i = 1; i < parts.length; i++) {
        if (parts[i].startsWith('--')) break;
        const sub = splitHeadersBody(parts[i].replace(/^\r?\n/, '').replace(/\r?\n$/, ''));
        walk(sub.headers, sub.body, depth + 1);
      }
      return;
    }
    if (depth === 0) return; // a single-part message has no attachments
    let name = partFileName(headers);
    const isBodyText = !name && !disp.startsWith('attachment') && (ct.startsWith('text/plain') || ct.startsWith('text/html'));
    if (isBodyText) return;
    if (ct.startsWith('message/rfc822')) name = name || 'forwarded-message.eml';
    if (!name) return; // inline part with no name (e.g. a signature image) — not evidence
    out.push({ fileName: cleanFileName(name), bytes: partBytes(headers, body) });
  })(splitHeadersBody(raw).headers, splitHeadersBody(raw).body, 0);
  return out;
}

/** "Name <a@b>" → { name, email }. */
function parseAddress(v) {
  const s = decodeHeaderWords(v || '').trim();
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s);
  const email = (m ? m[2] : s).trim();
  const name = m ? m[1].trim() : '';
  return { name: name || null, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.slice(0, 200) : null };
}

/** Headers an import needs, from an .eml. */
function emlHeaders(buf) {
  const raw = Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf || '');
  const { headers } = splitHeadersBody(raw);
  const d = headers.date ? new Date(headers.date) : null;
  return {
    from: parseAddress(headers.from),
    date: d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null,
    messageId: headers['message-id'] ? String(headers['message-id']).trim().slice(0, 300) : null,
  };
}

function evidenceEnabled() {
  // WAITLIST_EMAIL_EVIDENCE_ENABLED is the earlier name; both switch on file storage.
  return process.env.WAITLIST_ATTACHMENTS_ENABLED === 'true'
    || process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED === 'true';
}

/**
 * Refuse files that carry ACTIVE content with no place in a waitlist: Office
 * macros and PDF launch actions. This is a baseline, not a malware scanner —
 * it cannot see compressed or obfuscated content. Returns a reason or null.
 */
function findActiveContent(format, bytes) {
  if (!bytes || !bytes.length) return null;
  if (['docx', 'xlsx'].includes(format)) {
    // OOXML is a zip; member names are stored uncompressed.
    if (bytes.includes(Buffer.from('vbaProject.bin', 'latin1'))) return 'contains Office macros';
  }
  if (['doc', 'xls', 'msg'].includes(format)) {
    // OLE compound file: macro storages are named in UTF-16LE (Word, Excel,
    // and Office files attached inside an Outlook .msg).
    if (bytes.includes(Buffer.from('_VBA_PROJECT', 'utf16le'))) return 'contains Office macros';
  }
  if (format === 'pdf') {
    if (/\/Launch\b/.test(bytes.toString('latin1'))) return 'contains a PDF launch action';
  }
  return null;
}

/** A file name that may be shown and stored: an email's subject often becomes
 *  its file name, so one that trips the therapy screen is replaced. */
function neutralEmailName(fileName, date) {
  const name = cleanFileName(fileName);
  if (name && !findRestrictedContent(name)) return name;
  return `Referral email${date ? ' ' + date : ''}.eml`;
}

// ── Retention purge ──────────────────────────────────────────────────────────
// Removed rows and files are kept until purged. The period is a policy
// decision, so there is NO default: unset, empty or invalid means "never".

function purgeAfterDays() {
  const raw = process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS;
  if (raw === undefined || String(raw).trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : null;
}

/**
 * Destroy what was removed more than `days` ago: each file's stored bytes
 * FIRST, then its row (so a storage failure leaves a row to retry tomorrow,
 * never an unreferenced object), then removed rows left with no files.
 * Live rows and files are never touched. Returns counts; records one audit
 * event when anything was purged.
 */
async function purgeRemoved({ days = purgeAfterDays(), logger = log } = {}) {
  if (!days) return { enabled: false, files: 0, entries: 0, failed: 0 };
  const { getBackend } = require('./storage');
  const cutoff = `NOW() - ($1::int * INTERVAL '1 day')`;
  const { rows: files } = await pool.query(
    `SELECT v.id, v.storage_backend, v.storage_key
       FROM waitlist_evidence v JOIN waitlist_entries e ON e.id = v.entry_id
      WHERE v.deleted_at < ${cutoff} OR e.deleted_at < ${cutoff}
      ORDER BY (v.source_evidence_id IS NULL), v.id`, [days]);
  let purgedFiles = 0; let failed = 0;
  for (const f of files) {
    try {
      if (f.storage_key && !['db', 'none'].includes(f.storage_backend)) {
        await getBackend(f.storage_backend).remove({ storageKey: f.storage_key });
      }
      await pool.query('UPDATE waitlist_evidence SET source_evidence_id = NULL WHERE source_evidence_id = $1', [f.id]);
      await pool.query('DELETE FROM waitlist_evidence WHERE id = $1', [f.id]);
      purgedFiles += 1;
    } catch (err) {
      failed += 1;
      logger.warn('waitlist purge: file kept for retry', { evidenceId: f.id, error: err.message });
    }
  }
  const ent = await pool.query(
    `DELETE FROM waitlist_entries e
      WHERE e.deleted_at < ${cutoff}
        AND NOT EXISTS (SELECT 1 FROM waitlist_evidence v WHERE v.entry_id = e.id)
      RETURNING e.id`, [days]);
  const result = { enabled: true, days, files: purgedFiles, entries: ent.rowCount, failed };
  if (purgedFiles || ent.rowCount || failed) {
    await db.logAuditEvent({ action: 'waitlist.purged', targetType: 'waitlist_entry', metadata: result }).catch(() => {});
  }
  return result;
}

// ── Shared wrappers ──────────────────────────────────────────────────────────

const safe = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  log.error('waitlist route error', { error: err, path: req.path });
  if (!res.headersSent) res.status(500).json({ error: 'Internal error' });
});

// Audit metadata carries field NAMES and counts, never the values.
function audit(req, action, targetId, metadata) {
  return db.logAuditEvent({
    actorUserId: req.user?.id, action, targetType: 'waitlist_entry', targetId,
    ipAddress: req.ip, organisationId: orgOf(req), metadata: metadata || null,
  }).catch(() => {});
}

const ENTRY_SELECT = `
  SELECT e.id, e.ref_number, e.contact_name, e.contact_phone, e.contact_email,
         e.referrer_name, e.referrer_company, e.referrer_email, e.area,
         e.mmm_zone, e.status, e.date_added, e.next_follow_up, e.admin_note,
         e.created_at, e.updated_at,
         (SELECT COUNT(*)::int FROM waitlist_evidence v
           WHERE v.entry_id = e.id AND v.deleted_at IS NULL) AS evidence_count
    FROM waitlist_entries e`;

function shapeEntry(r) {
  return {
    id: r.id,
    ref: formatRef(r.ref_number),
    contactName: r.contact_name,
    contactPhone: r.contact_phone,
    contactEmail: r.contact_email,
    referrerName: r.referrer_name || null,
    referrerCompany: r.referrer_company || null,
    referrerEmail: r.referrer_email || null,
    area: r.area,
    mmmZone: r.mmm_zone,
    status: r.status,
    dateAdded: dateOnly(r.date_added),
    nextFollowUp: dateOnly(r.next_follow_up) || null,
    adminNote: r.admin_note,
    evidenceCount: r.evidence_count || 0,
    updatedAt: r.updated_at,
  };
}

/** Build WHERE for list/export from zone + area filters. */
function listWhere(req, zone) {
  const params = [orgOf(req)];
  const where = ['e.organisation_id IS NOT DISTINCT FROM $1', 'e.deleted_at IS NULL'];
  if (zone === 'unzoned') where.push('e.mmm_zone IS NULL');
  else if (typeof zone === 'number') { params.push(zone); where.push(`e.mmm_zone = $${params.length}`); }
  const area = str(req.query.area, 120);
  if (area) { params.push(area); where.push(`LOWER(e.area) = LOWER($${params.length})`); }
  return { sql: where.join(' AND '), params, area };
}

async function loadEntry(req, id) {
  if (!isUuid(id)) return null;
  const { rows } = await pool.query(
    `${ENTRY_SELECT} WHERE e.id = $1 AND e.organisation_id IS NOT DISTINCT FROM $2 AND e.deleted_at IS NULL`,
    [id, orgOf(req)]);
  return rows[0] || null;
}

// ── Guards ───────────────────────────────────────────────────────────────────

router.use('/api/waitlist', requireAuth, requireRole('owner', 'admin'));

// ── List + zone counts ───────────────────────────────────────────────────────

router.get('/api/waitlist/entries', safe(async (req, res) => {
  const zone = parseZoneFilter(req.query.zone);
  if (zone === null) return res.status(400).json({ error: 'zone must be all, unzoned or MM1–MM7' });
  const w = listWhere(req, zone);
  const [list, counts, areas] = await Promise.all([
    pool.query(`${ENTRY_SELECT} WHERE ${w.sql} ORDER BY e.mmm_zone NULLS LAST, LOWER(e.area), e.ref_number`, w.params),
    pool.query(
      `SELECT mmm_zone, COUNT(*)::int AS n FROM waitlist_entries
        WHERE organisation_id IS NOT DISTINCT FROM $1 AND deleted_at IS NULL GROUP BY mmm_zone`, [orgOf(req)]),
    pool.query(
      `SELECT area, COUNT(*)::int AS n FROM waitlist_entries
        WHERE organisation_id IS NOT DISTINCT FROM $1 AND deleted_at IS NULL
        GROUP BY area ORDER BY LOWER(area)`, [orgOf(req)]),
  ]);
  const zoneCounts = { all: 0, unzoned: 0 };
  for (const z of MMM_ZONES) zoneCounts['mm' + z] = 0;
  for (const r of counts.rows) {
    zoneCounts.all += r.n;
    if (r.mmm_zone === null) zoneCounts.unzoned += r.n;
    else zoneCounts['mm' + r.mmm_zone] = r.n;
  }
  res.json({
    entries: list.rows.map(shapeEntry),
    zone: typeof zone === 'number' ? 'mm' + zone : zone,
    zoneCounts,
    areas: areas.rows.map((r) => ({ area: r.area, count: r.n })),
    statuses: STATUSES,
    evidenceEnabled: evidenceEnabled(),
  });
}));

// ── Create / edit / remove ───────────────────────────────────────────────────

router.post('/api/waitlist/entries', safe(async (req, res) => {
  const { value, errors } = validateEntry(req.body, { partial: false });
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });
  const cols = ['organisation_id', 'created_by', 'updated_by', ...Object.keys(value)];
  const vals = [orgOf(req), req.user.id, req.user.id, ...Object.values(value)];
  const ph = vals.map((_, i) => '$' + (i + 1)).join(',');
  const { rows } = await pool.query(
    `INSERT INTO waitlist_entries (${cols.join(',')}) VALUES (${ph}) RETURNING id`, vals);
  const entry = await loadEntry(req, rows[0].id);
  await audit(req, 'waitlist.entry_created', entry.id, { ref: formatRef(entry.ref_number), mmmZoneRecorded: entry.mmm_zone !== null });
  res.status(201).json({ entry: shapeEntry(entry) });
}));

router.patch('/api/waitlist/entries/:id', safe(async (req, res) => {
  const existing = await loadEntry(req, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const { value, errors } = validateEntry(req.body, { partial: true });
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });
  const keys = Object.keys(value);
  if (!keys.length) return res.status(400).json({ error: 'Nothing to update' });
  const sets = keys.map((k, i) => `${k} = $${i + 3}`);
  await pool.query(
    `UPDATE waitlist_entries SET ${sets.join(', ')}, updated_by = $2, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NULL`,
    [existing.id, req.user.id, ...keys.map((k) => value[k])]);
  const entry = await loadEntry(req, existing.id);
  await audit(req, 'waitlist.entry_updated', entry.id, { ref: formatRef(entry.ref_number), fields: keys });
  res.json({ entry: shapeEntry(entry) });
}));

router.delete('/api/waitlist/entries/:id', safe(async (req, res) => {
  const existing = await loadEntry(req, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  await pool.query(
    'UPDATE waitlist_entries SET deleted_at = NOW(), deleted_by = $2, updated_at = NOW() WHERE id = $1',
    [existing.id, req.user.id]);
  await audit(req, 'waitlist.entry_removed', existing.id, { ref: formatRef(existing.ref_number) });
  res.json({ ok: true });
}));

// ── Attachments (files + references) ─────────────────────────────────────────

router.get('/api/waitlist/entries/:id/evidence', safe(async (req, res) => {
  const entry = await loadEntry(req, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  const { rows } = await pool.query(
    `SELECT id, kind, format, label, source_evidence_id, file_name, file_size_bytes, email_date, ref_note, uploaded_at
       FROM waitlist_evidence
      WHERE entry_id = $1 AND deleted_at IS NULL ORDER BY uploaded_at ASC, file_name ASC`, [entry.id]);
  res.json({
    evidenceEnabled: evidenceEnabled(),
    acceptedExtensions: ACCEPTED_EXTENSIONS,
    evidence: rows.map(shapeEvidence),
  });
}));

function shapeEvidence(r) {
  const fileKind = r.kind === 'file';
  const pk = fileKind ? previewKindOf(r.format || 'eml') : null;
  return {
    id: r.id, kind: r.kind, format: fileKind ? (r.format || 'eml') : null,
    typeLabel: fileKind ? ((FORMATS[r.format || 'eml'] || {}).label || 'File') : 'Reference',
    label: r.label || null, sourceEvidenceId: r.source_evidence_id || null,
    fileName: r.file_name, sizeBytes: Number(r.file_size_bytes) || null,
    emailDate: dateOnly(r.email_date) || null, note: r.ref_note, uploadedAt: r.uploaded_at,
    previewKind: pk,
    previewUrl: pk === 'email' ? `/api/waitlist/evidence/${r.id}/view`
      : pk ? `/api/waitlist/evidence/${r.id}/preview` : null,
    downloadUrl: fileKind ? `/api/waitlist/evidence/${r.id}/download` : null,
  };
}

function validateLabel(v) {
  const label = str(v, MAX_LABEL);
  if (!label) return { label: null };
  const hit = findRestrictedContent(label);
  if (hit) return { error: `The waitlist must not contain therapy or clinical information ("${hit}")` };
  return { label };
}

/**
 * Object-store namespace for waitlist files: waitlist/<organisation>/…
 *
 * The shared storage backends key by their first argument (built for employee
 * documents, where it is the employee's user id). Keying waitlist files by the
 * uploading admin's id would file referral emails beside that admin's own HR
 * documents in the same blob container. A fixed waitlist/<org> prefix keeps
 * them apart, so a container lifecycle or retention rule can target them, and
 * nothing that walks one person's documents ever meets a referral. Reads use
 * each row's stored storage_key, so earlier keys stay readable.
 */
function storageNamespace(req) {
  const org = orgOf(req);
  return `waitlist/${org ? String(org).replace(/[^A-Za-z0-9-]/g, '') : 'no-org'}`;
}

/**
 * Store one file against an entry through the shared storage abstraction.
 * Returns the new evidence id. Caller has validated format and size.
 */
async function storeEvidence(req, entryId, { fileName, bytes, format, label, sourceId, messageId }) {
  const { getBackend, getBackendName } = require('./storage');
  const backendName = getBackendName();
  const base64 = bytes.toString('base64');
  const mime = FORMATS[format].mime;
  const ins = await pool.query(
    `INSERT INTO waitlist_evidence
       (entry_id, kind, format, label, source_evidence_id, message_id, file_name, file_mime, file_size_bytes,
        file_data, storage_backend, uploaded_by)
     VALUES ($1,'file',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [entryId, format, label || null, sourceId || null, messageId || null, fileName, mime, bytes.length,
      backendName === 'db' ? base64 : null, backendName, req.user.id]);
  const fileId = ins.rows[0].id;
  if (backendName !== 'db') {
    try {
      const put = await getBackend().put({ userId: storageNamespace(req), docId: fileId, fileName, mime, base64 });
      await pool.query('UPDATE waitlist_evidence SET storage_backend=$2, storage_key=$3, file_data=NULL WHERE id=$1',
        [fileId, put.backend, put.storageKey]);
    } catch (putErr) {
      await pool.query('DELETE FROM waitlist_evidence WHERE id=$1', [fileId]);
      throw putErr;
    }
  }
  return fileId;
}

/**
 * Store an .eml's own attachments as separate items linked to it, so a PDF
 * inside a referral email can be previewed directly. Unsupported or invalid
 * types are skipped (they stay inside the .eml). Returns { stored, skipped }.
 */
async function storeEmlChildren(req, entryId, emlId, bytes, room) {
  let stored = 0; let skipped = 0;
  for (const a of extractEmlAttachments(bytes)) {
    if (stored >= room) { skipped += 1; continue; }
    const t = detectFormat(a.fileName, a.bytes);
    if (t.error || a.bytes.length > MAX_EVIDENCE_BYTES || findActiveContent(t.format, a.bytes)) { skipped += 1; continue; }
    // One attachment that cannot be stored (object store hiccup) is skipped,
    // not fatal: the email itself — which still contains it — is already saved.
    try {
      await storeEvidence(req, entryId, { fileName: a.fileName, bytes: a.bytes, format: t.format, label: 'From email', sourceId: emlId });
      stored += 1;
    } catch (_) { skipped += 1; }
  }
  return { stored, skipped };
}

/**
 * Reference an email kept OUTSIDE the portal (e.g. a downloaded .eml). Only
 * the file name, the email's date and a short note are stored — no content —
 * so this is available even where file upload is switched off. The name and
 * note pass the same no-therapy-data screen as the row itself.
 */
function validateEmailReference(b) {
  const errors = {};
  const fileName = str(b && b.fileName, 200);
  const emailDate = str(b && b.emailDate, 10);
  const note = str(b && b.note, 300);
  if (!fileName) errors.fileName = 'File name is required';
  else if (/[/\\]|\.\./.test(fileName)) errors.fileName = 'Give the file name only, not a folder path';
  if (emailDate && !isIsoDate(emailDate)) errors.emailDate = 'Email date must be YYYY-MM-DD';
  for (const [k, v] of [['fileName', fileName], ['note', note]]) {
    const hit = !errors[k] && findRestrictedContent(v);
    if (hit) errors[k] = `The waitlist must not contain therapy or clinical information ("${hit}")`;
  }
  return { value: { fileName, emailDate: emailDate || null, note }, errors };
}

router.post('/api/waitlist/entries/:id/evidence-references', safe(async (req, res) => {
  const entry = await loadEntry(req, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  const { value, errors } = validateEmailReference(req.body);
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Validation failed', fields: errors });
  if (entry.evidence_count >= MAX_EVIDENCE_PER_ENTRY) {
    return res.status(400).json({ error: `An entry can carry at most ${MAX_EVIDENCE_PER_ENTRY} emails` });
  }
  const { rows } = await pool.query(
    `INSERT INTO waitlist_evidence (entry_id, kind, file_name, email_date, ref_note, storage_backend, uploaded_by)
     VALUES ($1,'reference',$2,$3,$4,'none',$5) RETURNING id`,
    [entry.id, value.fileName, value.emailDate, value.note, req.user.id]);
  await pool.query('UPDATE waitlist_entries SET updated_at = NOW(), updated_by = $2 WHERE id = $1', [entry.id, req.user.id]);
  await audit(req, 'waitlist.evidence_referenced', entry.id, { ref: formatRef(entry.ref_number), evidenceId: rows[0].id });
  res.status(201).json({ ok: true, evidenceId: rows[0].id });
}));

router.post('/api/waitlist/entries/:id/evidence', safe(async (req, res) => {
  if (!evidenceEnabled()) {
    return res.status(503).json({ error: 'evidence_disabled', message: 'File attachments are not enabled on this environment.' });
  }
  const entry = await loadEntry(req, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  const { fileName, fileData } = req.body || {};
  const dec = decodeUpload(fileData);
  if (dec.error) return res.status(dec.status || 415).json({ error: dec.error });
  if (dec.bytes.length > MAX_EVIDENCE_BYTES) return res.status(413).json({ error: 'File exceeds 10 MB limit' });
  const t = detectFormat(fileName, dec.bytes);
  if (t.error) return res.status(415).json({ error: t.error });
  const active = findActiveContent(t.format, dec.bytes);
  if (active) return res.status(415).json({ error: `File refused: it ${active}` });
  const lab = validateLabel(req.body && req.body.label);
  if (lab.error) return res.status(400).json({ error: 'Validation failed', fields: { label: lab.error } });
  if (entry.evidence_count >= MAX_EVIDENCE_PER_ENTRY) {
    return res.status(400).json({ error: `An entry can carry at most ${MAX_EVIDENCE_PER_ENTRY} attachments` });
  }
  const name = t.format === 'eml' ? neutralEmailName(fileName, emlHeaders(dec.bytes).date) : cleanFileName(fileName);
  const fileId = await storeEvidence(req, entry.id, {
    fileName: name, bytes: dec.bytes, format: t.format, label: lab.label,
    messageId: t.format === 'eml' ? emlHeaders(dec.bytes).messageId : null,
  });
  let children = { stored: 0, skipped: 0 };
  if (t.format === 'eml') {
    children = await storeEmlChildren(req, entry.id, fileId, dec.bytes, MAX_EVIDENCE_PER_ENTRY - entry.evidence_count - 1);
  }
  await pool.query('UPDATE waitlist_entries SET updated_at = NOW(), updated_by = $2 WHERE id = $1', [entry.id, req.user.id]);
  await audit(req, 'waitlist.evidence_added', entry.id, {
    ref: formatRef(entry.ref_number), evidenceId: fileId, format: t.format, sizeBytes: dec.bytes.length,
    extractedAttachments: children.stored });
  res.status(201).json({ ok: true, evidenceId: fileId, format: t.format, extracted: children.stored, skipped: children.skipped });
}));

// ── Import a referral email as a new row ─────────────────────────────────────
// One .eml per request (the client loops over a selection or a .zip). The row
// is PREFILLED from the headers only — sender name and address, the email's
// date — never from the subject or body, which is where therapy detail lives.
// The email and its attachments are stored as the row's evidence. Area defaults
// to "To be confirmed" and the MMM zone stays blank unless the user chose one
// for the batch: nothing is inferred. The same Message-ID is not imported twice.

const IMPORT_AREA_PLACEHOLDER = 'To be confirmed';
const REFERENCE_NOTE = 'Imported as a reference: the email stays in the mailbox';

/**
 * De-duplication key. A browser reference import sends only a SHA-256 digest
 * of the Message-ID (hex, of its UTF-8 bytes) and the row stores
 * "sha256:<digest>"; file imports store the raw Message-ID. Both forms are
 * matched either way, so existing rows keep stopping re-imports.
 */
const MID_DIGEST_PREFIX = 'sha256:';
function messageIdDigest(messageId) {
  return require('crypto').createHash('sha256').update(String(messageId), 'utf8').digest('hex');
}

/** Row already imported from this email (any mode), or null. Give a raw id or a digest. */
async function importedRefFor(req, { messageId = null, digest = null } = {}) {
  const hex = digest || (messageId ? messageIdDigest(messageId) : null);
  if (!hex) return null;
  const dup = await pool.query(
    `SELECT e.ref_number FROM waitlist_evidence v JOIN waitlist_entries e ON e.id = v.entry_id
      WHERE v.message_id IS NOT NULL AND v.deleted_at IS NULL AND e.deleted_at IS NULL
        AND e.organisation_id IS NOT DISTINCT FROM $2
        AND (v.message_id = $1 OR v.message_id = $3
             OR encode(sha256(convert_to(v.message_id, 'UTF8')), 'hex') = $4)
      LIMIT 1`, [messageId || MID_DIGEST_PREFIX + hex, orgOf(req), MID_DIGEST_PREFIX + hex, hex]);
  return dup.rows.length ? formatRef(dup.rows[0].ref_number) : null;
}

/**
 * Insert the row an import creates from header fields { from:{name,email},
 * date }. Returns { entryId } or { errors }. The sender name is kept only if
 * it passes the therapy screen, else the address's local part.
 */
async function insertImportedEntry(req, h, b, smart = null) {
  let name = h.from.name && !findRestrictedContent(h.from.name) ? h.from.name : null;
  if (!name && h.from.email) name = h.from.email.split('@')[0];
  // Header-only: the sender is both the prefilled contact (as before) and
  // the referrer. Smart read: the client found in the email is the contact.
  const ref = smart ? smart.referrer : {
    name: name && h.from.name ? name : null, email: h.from.email || null,
    company: require('./waitlist-extract').companyFromDomain(h.from.email),
  };
  const client = smart && smart.client.name ? smart.client : null;
  const { value, errors } = validateEntry({
    contactName: client ? client.name : (name || 'Imported contact'),
    contactEmail: client ? (client.email || '') : (h.from.email || ''),
    contactPhone: client ? (client.phone || '') : '',
    referrerName: ref.name || '',
    referrerCompany: ref.company || '',
    referrerEmail: ref.email || '',
    area: b.area || IMPORT_AREA_PLACEHOLDER,
    mmmZone: b.mmmZone === undefined ? '' : b.mmmZone,
    status: 'waiting',
    dateAdded: h.date || undefined,
    adminNote: client ? 'Imported by smart read: check the details' : 'Imported from email: confirm contact details',
  });
  if (errors.contactName) { value.contact_name = 'Imported contact'; delete errors.contactName; }
  for (const [f, col] of [['contactEmail', 'contact_email'], ['contactPhone', 'contact_phone'], ['referrerName', 'referrer_name'],
    ['referrerCompany', 'referrer_company'], ['referrerEmail', 'referrer_email']]) {
    if (errors[f]) { value[col] = null; delete errors[f]; }
  }
  if (Object.keys(errors).length) return { errors };
  const cols = ['organisation_id', 'created_by', 'updated_by', ...Object.keys(value)];
  const vals = [orgOf(req), req.user.id, req.user.id, ...Object.values(value)];
  const ins = await pool.query(
    `INSERT INTO waitlist_entries (${cols.join(',')}) VALUES (${vals.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, vals);
  return { entryId: ins.rows[0].id };
}

/** Record the email as a reference on the row (no content), audit, respond 201. */
async function finishReferenceImport(req, res, entryId, h, storedName, via) {
  const ref = await pool.query(
    `INSERT INTO waitlist_evidence
       (entry_id, kind, file_name, email_date, ref_note, message_id, storage_backend, uploaded_by)
     VALUES ($1,'reference',$2,$3,$4,$5,'none',$6) RETURNING id`,
    [entryId, storedName, h.date, REFERENCE_NOTE,
      h.messageIdDigest ? MID_DIGEST_PREFIX + h.messageIdDigest : (h.messageId || null), req.user.id]);
  const entry = await loadEntry(req, entryId);
  await audit(req, 'waitlist.entry_imported', entryId, {
    ref: formatRef(entry.ref_number), evidenceId: ref.rows[0].id, mode: 'reference', via });
  return res.status(201).json({ entry: shapeEntry(entry), mode: 'reference', extracted: 0, skipped: 0 });
}

/**
 * Validate a browser-parsed header set. The body must carry NOTHING else:
 * no file, file name, subject or body — an unexpected key is refused, so a
 * client bug cannot quietly send content. Returns { h } or { error }.
 */
const REFERENCE_BODY_KEYS = ['headers', 'area', 'mmmZone'];
const REFERENCE_HEADER_KEYS = ['fromName', 'fromEmail', 'date', 'messageIdHash'];
const noControl = (v) => String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
function validateReferenceHeaders(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  if (!b) return { error: 'Body must be an object' };
  const extra = Object.keys(b).filter((k) => !REFERENCE_BODY_KEYS.includes(k));
  if (extra.length) return { error: 'Only header fields may be sent', fields: extra };
  const hd = b.headers;
  if (!hd || typeof hd !== 'object' || Array.isArray(hd)) return { error: 'headers must be an object' };
  const extraH = Object.keys(hd).filter((k) => !REFERENCE_HEADER_KEYS.includes(k));
  if (extraH.length) return { error: 'Only sender name, sender address, date and a Message-ID digest may be sent', fields: extraH };
  for (const k of REFERENCE_HEADER_KEYS) {
    if (hd[k] !== undefined && hd[k] !== null && typeof hd[k] !== 'string') return { error: `${k} must be a string` };
  }
  const name = hd.fromName ? noControl(hd.fromName).slice(0, 200) : '';
  const email = hd.fromEmail ? noControl(hd.fromEmail) : '';
  const digest = hd.messageIdHash ? String(hd.messageIdHash).toLowerCase() : '';
  if (digest && !/^[0-9a-f]{64}$/.test(digest)) return { error: 'messageIdHash must be a SHA-256 hex digest' };
  return { h: {
    from: { name: name || null, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200 ? email : null },
    date: hd.date && isIsoDate(hd.date) ? hd.date : null,
    messageId: null,
    messageIdDigest: digest || null,
  } };
}

// ── Import a referral as a REFERENCE from headers the browser read ───────────
// The browser parses the .eml itself and sends only sender name, sender
// address, date and a SHA-256 digest of the Message-ID (for de-duplication).
// Subject, body, attachments, the file name and the raw Message-ID never
// leave the user's computer. No file is stored, so this works with
// attachments switched off. Same row, same de-duplication as file import.
router.post('/api/waitlist/import/reference', safe(async (req, res) => {
  const v = validateReferenceHeaders(req.body);
  if (v.error) return res.status(400).json({ error: v.error, fields: v.fields });
  const h = v.h;
  const dupRef = await importedRefFor(req, { digest: h.messageIdDigest });
  if (dupRef) return res.status(409).json({ error: 'duplicate', message: `Already imported as ${dupRef}`, ref: dupRef });
  const made = await insertImportedEntry(req, h, req.body);
  if (made.errors) return res.status(400).json({ error: 'Validation failed', fields: made.errors });
  return finishReferenceImport(req, res, made.entryId, h, neutralEmailName('', h.date), 'headers');
}));

/** Contact fields from a whole email (body + attached forms). Never throws. */
async function smartRead(bytes, h) {
  const { extractReferral, attachmentTexts } = require('./waitlist-extract');
  try {
    const t = emlToText(bytes);
    const atts = extractEmlAttachments(bytes).filter((a) => a.bytes.length <= MAX_EVIDENCE_BYTES);
    const texts = await attachmentTexts(atts, detectFormat);
    return extractReferral({
      fromName: h.from.name, fromEmail: h.from.email, subject: t.subject || '', body: t.body || '',
      attachments: texts, screen: findRestrictedContent,
    });
  } catch (_) {
    return null;
  }
}

router.post('/api/waitlist/import/email', safe(async (req, res) => {
  const b = req.body || {};
  // 'reference' stores no content at all; 'file' keeps the email (needs attachments on).
  const mode = b.mode === undefined ? (evidenceEnabled() ? 'file' : 'reference') : b.mode;
  if (!['file', 'reference'].includes(mode)) return res.status(400).json({ error: 'mode must be file or reference' });
  if (mode === 'file' && !evidenceEnabled()) {
    return res.status(503).json({ error: 'evidence_disabled', message: 'File attachments are not enabled on this environment.' });
  }
  const dec = decodeUpload(b.fileData);
  if (dec.error) return res.status(dec.status || 415).json({ error: dec.error });
  if (dec.bytes.length > MAX_EVIDENCE_BYTES) return res.status(413).json({ error: 'File exceeds 10 MB limit' });
  const t = detectFormat(b.fileName, dec.bytes);
  if (t.error) return res.status(415).json({ error: t.error });
  if (t.format !== 'eml') return res.status(415).json({ error: 'Only .eml emails can be imported as new rows' });

  const h = emlHeaders(dec.bytes);
  const dupRef = await importedRefFor(req, { messageId: h.messageId });
  if (dupRef) return res.status(409).json({ error: 'duplicate', message: `Already imported as ${dupRef}`, ref: dupRef });
  // Smart read (stored emails only): fixed rules read the body and any
  // attached referral form in memory and keep contact fields, nothing else.
  const smart = mode === 'file' ? await smartRead(dec.bytes, h) : null;
  const made = await insertImportedEntry(req, h, b, smart);
  if (made.errors) return res.status(400).json({ error: 'Validation failed', fields: made.errors });
  const entryId = made.entryId;
  const storedName = neutralEmailName(b.fileName, h.date);
  if (mode === 'reference') return finishReferenceImport(req, res, entryId, h, storedName, 'file-upload');
  let emlId;
  try {
    emlId = await storeEvidence(req, entryId, {
      fileName: storedName, bytes: dec.bytes, format: 'eml', label: 'Referral email', messageId: h.messageId });
  } catch (err) {
    // Without its email the row is a half-import: remove it rather than leave
    // a contact with no evidence (and no Message-ID to stop a clean retry).
    await pool.query('DELETE FROM waitlist_entries WHERE id = $1', [entryId]);
    throw err;
  }
  const children = await storeEmlChildren(req, entryId, emlId, dec.bytes, MAX_EVIDENCE_PER_ENTRY - 1);
  const entry = await loadEntry(req, entryId);
  await audit(req, 'waitlist.entry_imported', entryId, {
    ref: formatRef(entry.ref_number), evidenceId: emlId, mode: 'file', extractedAttachments: children.stored, skipped: children.skipped,
    smartRead: smart ? smart.found : [] });
  res.status(201).json({ entry: shapeEntry(entry), mode: 'file', extracted: children.stored, skipped: children.skipped,
    found: smart ? smart.found : [] });
}));

async function loadEvidence(req, id) {
  if (!isUuid(id)) return null;
  const { rows } = await pool.query(
    `SELECT v.*, e.ref_number FROM waitlist_evidence v JOIN waitlist_entries e ON e.id = v.entry_id
      WHERE v.id = $1 AND v.deleted_at IS NULL AND e.deleted_at IS NULL
        AND e.organisation_id IS NOT DISTINCT FROM $2`, [id, orgOf(req)]);
  return rows[0] || null;
}

// Authenticated download (attachment disposition, every format).
router.get('/api/waitlist/evidence/:id/download', safe(async (req, res) => {
  const f = await loadEvidence(req, req.params.id);
  if (!f || f.kind !== 'file') return res.status(404).json({ error: 'Not found' });
  const { getBackend } = require('./storage');
  let base64 = null;
  try {
    ({ base64 } = await getBackend(f.storage_backend || 'db').get({
      backend: f.storage_backend, storageKey: f.storage_key, fileData: f.file_data }));
  } catch (_) { /* missing object → 404 below */ }
  if (!base64) return res.status(404).json({ error: 'File content unavailable' });
  await audit(req, 'waitlist.evidence_downloaded', f.entry_id, { ref: formatRef(f.ref_number), evidenceId: f.id });
  const clean = String(f.file_name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'attachment';
  res.setHeader('Content-Type', (FORMATS[f.format || 'eml'] || FORMATS.eml).mime);
  res.setHeader('Content-Disposition', `attachment; filename="${clean}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(Buffer.from(base64, 'base64'));
}));

async function evidenceBytes(f) {
  const { getBackend } = require('./storage');
  try {
    const { base64 } = await getBackend(f.storage_backend || 'db').get({
      backend: f.storage_backend, storageKey: f.storage_key, fileData: f.file_data });
    return base64 ? Buffer.from(base64, 'base64') : null;
  } catch (_) { return null; }
}

// Text-only preview. Never HTML, never remote content, never attachments.
router.get('/api/waitlist/evidence/:id/view', safe(async (req, res) => {
  const f = await loadEvidence(req, req.params.id);
  if (!f || f.kind !== 'file' || (f.format || 'eml') !== 'eml') return res.status(404).json({ error: 'Not found' });
  const bytes = await evidenceBytes(f);
  if (!bytes) return res.status(404).json({ error: 'File content unavailable' });
  await audit(req, 'waitlist.evidence_viewed', f.entry_id, { ref: formatRef(f.ref_number), evidenceId: f.id });
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ fileName: f.file_name, ...emlToText(bytes) });
}));

/**
 * Inline bytes for the quick view (PDF / Word → DocPreview; image / text →
 * the waitlist viewer). Same pattern as /api/rh2/files/:id/preview. Locked
 * down: nosniff, a sandboxing CSP, private no-store. Email has its own text
 * view above; download-only formats 404 here.
 */
const INLINE_PREVIEW = new Set(['pdf', 'docx', 'png', 'jpg', 'txt']);

router.get('/api/waitlist/evidence/:id/preview', safe(async (req, res) => {
  const f = await loadEvidence(req, req.params.id);
  if (!f || f.kind !== 'file' || !INLINE_PREVIEW.has(f.format)) return res.status(404).json({ error: 'Not found' });
  const bytes = await evidenceBytes(f);
  if (!bytes) return res.status(404).json({ error: 'File content unavailable' });
  await audit(req, 'waitlist.evidence_previewed', f.entry_id, { ref: formatRef(f.ref_number), evidenceId: f.id, format: f.format });
  const clean = String(f.file_name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'preview';
  res.setHeader('Content-Type', FORMATS[f.format].mime);
  res.setHeader('Content-Disposition', `inline; filename="${clean}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(bytes);
}));

router.delete('/api/waitlist/evidence/:id', safe(async (req, res) => {
  const f = await loadEvidence(req, req.params.id);
  if (!f) return res.status(404).json({ error: 'Not found' });
  await pool.query('UPDATE waitlist_evidence SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1', [f.id, req.user.id]);
  await audit(req, 'waitlist.evidence_removed', f.entry_id, { ref: formatRef(f.ref_number), evidenceId: f.id });
  res.json({ ok: true });
}));

// What the retention purge would destroy, and whether it is on. Owner only.
router.get('/api/waitlist/retention', requireRole('owner'), safe(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT (SELECT COUNT(*)::int FROM waitlist_entries
              WHERE organisation_id IS NOT DISTINCT FROM $1 AND deleted_at IS NOT NULL) AS removed_entries,
            (SELECT COUNT(*)::int FROM waitlist_evidence v JOIN waitlist_entries e ON e.id = v.entry_id
              WHERE e.organisation_id IS NOT DISTINCT FROM $1
                AND (v.deleted_at IS NOT NULL OR e.deleted_at IS NOT NULL) AND v.kind = 'file') AS removed_files,
            LEAST((SELECT MIN(deleted_at) FROM waitlist_entries
                    WHERE organisation_id IS NOT DISTINCT FROM $1 AND deleted_at IS NOT NULL),
                  (SELECT MIN(v.deleted_at) FROM waitlist_evidence v JOIN waitlist_entries e ON e.id = v.entry_id
                    WHERE e.organisation_id IS NOT DISTINCT FROM $1 AND v.deleted_at IS NOT NULL)) AS oldest_removed_at`, [orgOf(req)]);
  const r = rows[0];
  res.json({
    purgeEnabled: purgeAfterDays() !== null,
    purgeRemovedAfterDays: purgeAfterDays(),
    removedEntries: r.removed_entries,
    removedFiles: r.removed_files,
    oldestRemovedAt: r.oldest_removed_at,
  });
}));

// ── Exports (CSV / PDF) ──────────────────────────────────────────────────────

async function exportRows(req, res) {
  const zone = parseZoneFilter(req.query.zone);
  if (zone === null) { res.status(400).json({ error: 'zone must be all, unzoned or MM1–MM7' }); return null; }
  const w = listWhere(req, zone);
  const { rows } = await pool.query(
    `${ENTRY_SELECT} WHERE ${w.sql} ORDER BY e.mmm_zone NULLS LAST, LOWER(e.area), e.ref_number`, w.params);
  return { rows, zone, area: w.area };
}

function exportFilename(zone, ext) {
  const z = zone === 'all' ? 'all-zones' : zone === 'unzoned' ? 'no-zone' : 'mm' + zone;
  return `waitlist-${z}-${new Date().toISOString().slice(0, 10)}.${ext}`;
}

router.get('/api/waitlist/export.csv', safe(async (req, res) => {
  const out = await exportRows(req, res);
  if (!out) return;
  await audit(req, 'waitlist.exported', null, { format: 'csv', zone: String(out.zone), areaFiltered: !!out.area, rows: out.rows.length });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(out.zone, 'csv')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(toCsv(out.rows));
}));

router.get('/api/waitlist/export.xlsx', safe(async (req, res) => {
  const out = await exportRows(req, res);
  if (!out) return;
  const { buildWaitlistXlsx } = require('./waitlist-xlsx');
  const buf = await buildWaitlistXlsx(out.rows, EXPORT_COLUMNS, { zone: out.zone, area: out.area });
  await audit(req, 'waitlist.exported', null, { format: 'xlsx', zone: String(out.zone), areaFiltered: !!out.area, rows: out.rows.length });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(out.zone, 'xlsx')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
}));

/** Standard PDF fonts are WinAnsi-only: strip anything they cannot encode. */
function pdfText(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/[\u2010-\u2015]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

async function renderPdf(rows, { zone, area }) {
  const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle('Waitlist');
  doc.setProducer('Opal Therapy Portal');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842; const H = 595; const M = 32; // A4 landscape
  const cols = [
    ['Ref', 48, (r) => formatRef(r.ref_number)],
    ['Name', 100, (r) => r.contact_name],
    ['Phone', 70, (r) => r.contact_phone],
    ['Email', 118, (r) => r.contact_email],
    ['Referrer', 106, (r) => [r.referrer_name, r.referrer_company].filter(Boolean).join(', ')],
    ['Area', 80, (r) => r.area],
    ['MMM', 36, (r) => (r.mmm_zone ? 'MM' + r.mmm_zone : '-')],
    ['Status', 58, (r) => r.status],
    ['Added', 60, (r) => dateOnly(r.date_added)],
    ['Follow-up', 60, (r) => dateOnly(r.next_follow_up)],
    ['Emails', 38, (r) => String(r.evidence_count || 0)],
  ];
  const size = 8;
  const fit = (f, text, width) => {
    const full = pdfText(text);
    let t = full;
    while (t && f.widthOfTextAtSize(t + (t === full ? '' : '..'), size) > width - 4) t = t.slice(0, -1);
    return t === full ? t : t + '..';
  };
  let page; let y;
  const newPage = () => {
    page = doc.addPage([W, H]);
    y = H - M;
    page.drawText('Waitlist', { x: M, y: y - 14, size: 16, font: bold, color: rgb(0.06, 0.49, 0.42) });
    const sub = `${zoneLabel(zone)}${area ? ' - area: ' + area : ''} - ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} - generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    page.drawText(pdfText(sub), { x: M, y: y - 30, size: 9, font, color: rgb(0.36, 0.34, 0.31) });
    page.drawText('Operational list only - contains no therapy or clinical information. Handle as personal information.',
      { x: M, y: y - 42, size: 7.5, font, color: rgb(0.6, 0.57, 0.54) });
    y -= 62;
    let x = M;
    for (const [h, w] of cols) { page.drawText(h, { x, y, size, font: bold }); x += w; }
    y -= 4;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: rgb(0.8, 0.78, 0.74) });
    y -= 12;
  };
  newPage();
  if (!rows.length) page.drawText('No entries match this view.', { x: M, y, size: 9, font });
  for (const r of rows) {
    if (y < M + 14) newPage();
    let x = M;
    for (const [, w, f] of cols) { page.drawText(fit(font, f(r), w), { x, y, size, font }); x += w; }
    y -= 13;
  }
  return doc.save();
}

router.get('/api/waitlist/export.pdf', safe(async (req, res) => {
  const out = await exportRows(req, res);
  if (!out) return;
  const bytes = await renderPdf(out.rows, out);
  await audit(req, 'waitlist.exported', null, { format: 'pdf', zone: String(out.zone), areaFiltered: !!out.area, rows: out.rows.length });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(out.zone, 'pdf')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(Buffer.from(bytes));
}));

// ── Shareable bundle: interactive HTML + CSV + PDF + the emails ──────────────
// One download a colleague can open offline: waitlist.html (zone switcher,
// area filter, search, links to each email), the CSV and PDF, and every
// attached .eml under emails/. Static snapshot — edits are not possible there.

/** ?emails=id,id → array of uuids ([] when absent); null when malformed. Max 200. */
function parseEvidenceSelection(v) {
  if (v === undefined || v === null || v === '') return [];
  const parts = String(v).split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length > 200 || !parts.every(isUuid)) return null;
  return [...new Set(parts.map((x) => x.toLowerCase()))];
}

function zipSafe(name) {
  return String(name || 'email.eml').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'email.eml';
}

/** JSON safe to embed in a <script> block. */
function scriptJson(v) {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function bundleHtml(data) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Waitlist snapshot</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#faf6f0;color:#241f1a;margin:0;padding:20px;font-size:14px}
h1{margin:0 0 4px;font-size:20px}.q{color:#99928a;font-size:12.5px;margin:0 0 12px}
.z{display:inline-flex;flex-wrap:wrap;gap:2px;padding:3px;background:#f4efe7;border:1px solid #e9e3d9;border-radius:999px;margin:0 0 10px}
.z button{border:0;background:none;border-radius:999px;padding:6px 13px;font:inherit;font-weight:600;color:#5d564e;cursor:pointer}
.z button.on{background:#0f7c6c;color:#fff}.z span{font-size:11px;margin-left:5px;opacity:.8}
.bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:0 0 10px}
input,select{font:inherit;padding:5px 8px;border:1px solid #e9e3d9;border-radius:7px;background:#fff}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #e9e3d9}
th,td{padding:7px 9px;border-bottom:1px solid #f4efe7;text-align:left;vertical-align:top}
th{background:#faf6f0;font-size:11.5px;text-transform:uppercase;color:#5d564e;cursor:pointer;position:sticky;top:0}
a{color:#0a5d51}.empty{padding:24px;text-align:center;color:#99928a}
button.v{font:inherit;font-size:12px;border:1px solid #e9e3d9;background:#fff;border-radius:999px;padding:1px 9px;margin-right:6px;cursor:pointer;color:#0a5d51}
td.pv{background:#faf6f0;padding:12px 16px}td.pv dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 10px;margin:8px 0;font-size:12.5px}td.pv dt{color:#99928a}td.pv dd{margin:0}
td.pv pre{white-space:pre-wrap;word-break:break-word;background:#fff;border:1px solid #e9e3d9;border-radius:7px;padding:10px;max-height:360px;overflow:auto;font:12.5px/1.5 ui-monospace,Menlo,monospace}td.pv p{color:#99928a;font-size:12px;margin:6px 0 0}
</style></head><body>
<h1>Waitlist snapshot</h1>
<p class="q" id="meta"></p>
<div class="z" id="zones" role="tablist" aria-label="MMM zone"></div>
<div class="bar"><label>Area <select id="area"><option value="">All areas</option></select></label>
<label>Search <input id="q" type="search" placeholder="Name, phone, email, note"></label>
<span class="q" id="count"></span></div>
<table><thead><tr id="head"></tr></thead><tbody id="rows"></tbody></table>
<p class="q" style="margin-top:12px">Read-only snapshot. Changes made here are not saved — edit the live waitlist in the portal.
Only emails explicitly selected for sharing appear here. "View" shows an email as plain text inside this page; the file name downloads the original .eml from this package's emails/ folder. "Reference only" items are kept outside the portal and are not included.
Contains personal information: store and share it as you would the portal itself.</p>
<script id="wl-data" type="application/json">${scriptJson(data)}</script>
<script>
(function(){
var D=JSON.parse(document.getElementById('wl-data').textContent);
var Z=['all','mm1','mm2','mm3','mm4','mm5','mm6','mm7','unzoned'],zone=D.zone||'all',sortKey='ref',dir=1,open=null;
function t(n,s){var e=document.createElement(n);if(s!=null)e.textContent=s;return e;}
function zoneOf(r){return r.mmmZone?'mm'+r.mmmZone:'unzoned';}
function label(z){return z==='all'?'All':z==='unzoned'?'No zone':z.toUpperCase();}
document.getElementById('meta').textContent=D.entries.length+' entries · generated '+D.generatedAt+' · no therapy or clinical information';
var areas={};D.entries.forEach(function(r){areas[r.area]=(areas[r.area]||0)+1;});
var sel=document.getElementById('area');Object.keys(areas).sort().forEach(function(a){var o=t('option',a+' ('+areas[a]+')');o.value=a;sel.appendChild(o);});
var COLS=[['ref','Ref'],['contactName','Name'],['contactPhone','Phone'],['contactEmail','Email'],['referrerName','Referrer'],['referrerCompany','Company'],['referrerEmail','Referrer email'],['area','Area'],['mmmZone','MMM'],['status','Status'],['dateAdded','Added'],['nextFollowUp','Follow-up'],['adminNote','Admin note'],['emails','Emails']];
var head=document.getElementById('head');COLS.forEach(function(c){var th=t('th',c[1]);th.onclick=function(){dir=sortKey===c[0]?-dir:1;sortKey=c[0];draw();};head.appendChild(th);});
function zones(){var box=document.getElementById('zones');box.textContent='';Z.forEach(function(z){var n=z==='all'?D.entries.length:D.entries.filter(function(r){return zoneOf(r)===z;}).length;
var b=t('button',label(z));b.setAttribute('role','tab');b.setAttribute('aria-selected',z===zone);if(z===zone)b.className='on';b.appendChild(t('span',String(n)));b.onclick=function(){zone=z;draw();};box.appendChild(b);});}
function draw(){zones();var q=document.getElementById('q').value.toLowerCase(),a=sel.value;
var rows=D.entries.filter(function(r){return(zone==='all'||zoneOf(r)===zone)&&(!a||r.area===a)&&(!q||[r.contactName,r.contactPhone,r.contactEmail,r.adminNote,r.ref].join(' ').toLowerCase().indexOf(q)!==-1);});
rows.sort(function(x,y){var u=x[sortKey]==null?'':x[sortKey],v=y[sortKey]==null?'':y[sortKey];if(sortKey==='emails'){u=x.emails.length;v=y.emails.length;}return(u>v?1:u<v?-1:0)*dir;});
var tb=document.getElementById('rows');tb.textContent='';
if(!rows.length){var tr=t('tr'),td=t('td','No entries in this view.');td.colSpan=COLS.length;td.className='empty';tr.appendChild(td);tb.appendChild(tr);}
rows.forEach(function(r){var tr=t('tr');COLS.forEach(function(c){var td=t('td');
if(c[0]==='emails'){r.emails.forEach(function(m,i){var line=t('div');if(m.path){if(m.preview){var v=t('button','View');v.className='v';v.setAttribute('aria-expanded',String(open===m.path));v.onclick=function(){open=open===m.path?null:m.path;draw();};line.appendChild(v);}var l=t('a',m.fileName);l.href=m.path;l.setAttribute('download','');l.title='Download .eml';line.appendChild(l);}else{line.appendChild(t('span',m.fileName+' (reference only'+(m.emailDate?', '+m.emailDate:'')+(m.note?' - '+m.note:'')+')'));}td.appendChild(line);});}
else if(c[0]==='mmmZone')td.textContent=r.mmmZone?'MM'+r.mmmZone:'—';else td.textContent=r[c[0]]==null?'':r[c[0]];tr.appendChild(td);});tb.appendChild(tr);
r.emails.forEach(function(m){if(!m.preview||open!==m.path)return;var pr=t('tr'),pd=t('td');pd.colSpan=COLS.length;pd.className='pv';var p=m.preview;
pd.appendChild(t('strong',m.fileName));var dl=t('dl');[['From',p.from],['To',p.to],['Cc',p.cc],['Date',p.date],['Subject',p.subject]].forEach(function(h){if(!h[1])return;dl.appendChild(t('dt',h[0]));dl.appendChild(t('dd',h[1]));});pd.appendChild(dl);
pd.appendChild(t('pre',p.body||'(no text content)'));var n=['Text-only preview: links, images and attachments are not loaded.'];if(p.htmlOnly)n.push('HTML email shown as plain text.');if(p.attachmentsOmitted)n.push(p.attachmentsOmitted+' attachment(s) inside this email are not shown; download the .eml to see them.');if(p.truncated)n.push('Long message truncated.');pd.appendChild(t('p',n.join(' ')));pr.appendChild(pd);tb.appendChild(pr);});});
document.getElementById('count').textContent=rows.length+' shown';}
sel.onchange=draw;document.getElementById('q').oninput=draw;draw();
})();
</script></body></html>
`;
}

router.get('/api/waitlist/export.zip', safe(async (req, res) => {
  const out = await exportRows(req, res);
  if (!out) return;
  const JSZip = require('jszip');
  const zip = new JSZip();
  // Evidence is INTERNAL by default: only the items named in ?emails= (and
  // belonging to rows in this export) are included. No parameter → no emails.
  const selected = parseEvidenceSelection(req.query.emails);
  if (selected === null) return res.status(400).json({ error: 'emails must be a comma-separated list of evidence ids' });
  const ids = out.rows.map((r) => r.id);
  const ev = ids.length && selected.length ? (await pool.query(
    `SELECT * FROM waitlist_evidence
      WHERE entry_id = ANY($1::uuid[]) AND id = ANY($2::uuid[]) AND deleted_at IS NULL
      ORDER BY uploaded_at`, [ids, selected])).rows : [];
  const byEntry = {};
  const used = new Set();
  let emailCount = 0;
  let referenceCount = 0;
  for (const f of ev) {
    const row = out.rows.find((r) => r.id === f.entry_id);
    if (f.kind === 'reference') {
      (byEntry[f.entry_id] = byEntry[f.entry_id] || []).push({
        fileName: f.file_name, path: null, emailDate: dateOnly(f.email_date) || null, note: f.ref_note });
      referenceCount += 1;
      continue;
    }
    const folder = 'emails/' + formatRef(row.ref_number);
    let name = zipSafe(f.file_name); let n = 1;
    while (used.has(folder + '/' + name)) name = (n++) + '-' + zipSafe(f.file_name);
    used.add(folder + '/' + name);
    const bytes = await evidenceBytes(f);
    if (!bytes) continue;
    zip.file(folder + '/' + name, bytes);
    // A text-only preview travels with the file so the recipient can read the
    // email in waitlist.html without a mail program. Same parser as the
    // portal's View: never HTML, never remote content, attachments counted.
    const isEml = (f.format || 'eml') === 'eml';
    const p = isEml ? emlToText(bytes) : null;
    (byEntry[f.entry_id] = byEntry[f.entry_id] || []).push({
      fileName: f.file_name, path: folder + '/' + name,
      preview: p ? { from: p.from, to: p.to, cc: p.cc, date: p.date, subject: p.subject, body: p.body,
        htmlOnly: p.htmlOnly, truncated: p.truncated, attachmentsOmitted: p.attachmentsOmitted } : null,
    });
    emailCount += 1;
  }
  const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const entries = out.rows.map((r) => ({ ...shapeEntry(r), emails: byEntry[r.id] || [] }));
  for (const e of entries) { delete e.id; delete e.updatedAt; }
  zip.file('waitlist.html', bundleHtml({ zone: typeof out.zone === 'number' ? 'mm' + out.zone : out.zone, generatedAt, entries }));
  zip.file('waitlist.csv', toCsv(out.rows));
  zip.file('waitlist.pdf', await renderPdf(out.rows, out));
  zip.file('README.txt', [
    'Waitlist snapshot (' + zoneLabel(out.zone) + (out.area ? ', area: ' + out.area : '') + ') - generated ' + generatedAt,
    '',
    'waitlist.html  open in a browser: switch MMM zones (All, MM1-MM7, No zone), filter by area, search, sort,',
    '               and read each included email as plain text (View) or download the original .eml',
    'waitlist.csv   for Excel / Sheets',
    'waitlist.pdf   printable',
    emailCount
      ? 'emails/        the ' + emailCount + ' .eml file(s) selected for sharing, one folder per waitlist reference'
      : 'emails/        not included - no email files were selected for this copy',
    referenceCount ? 'References to ' + referenceCount + ' email(s) kept outside the portal are listed in waitlist.html (no content).' : '',
    '',
    'Read-only snapshot: edits are made in the portal, not here.',
    'Contains personal information. Store and share it as you would the portal itself.',
    '',
  ].join('\r\n'));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  await audit(req, 'waitlist.exported', null, { format: 'zip', zone: String(out.zone), areaFiltered: !!out.area, rows: out.rows.length, emails: emailCount, references: referenceCount, selected: selected.length });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(out.zone, 'zip')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
}));

module.exports = router;
module.exports.STATUSES = STATUSES;
module.exports.formatRef = formatRef;
module.exports.findRestrictedContent = findRestrictedContent;
module.exports.parseZoneFilter = parseZoneFilter;
module.exports.validateEntry = validateEntry;
module.exports.csvCell = csvCell;
module.exports.toCsv = toCsv;
module.exports.validateEmlUpload = validateEmlUpload;
module.exports.pdfText = pdfText;
module.exports.emlToText = emlToText;
module.exports.detectFormat = detectFormat;
module.exports.decodeUpload = decodeUpload;
module.exports.extractEmlAttachments = extractEmlAttachments;
module.exports.parseAddress = parseAddress;
module.exports.emlHeaders = emlHeaders;
module.exports.previewKindOf = previewKindOf;
module.exports.validateLabel = validateLabel;
module.exports.ACCEPTED_EXTENSIONS = ACCEPTED_EXTENSIONS;
module.exports.validateEmailReference = validateEmailReference;
module.exports.parseEvidenceSelection = parseEvidenceSelection;
module.exports.scriptJson = scriptJson;
module.exports.bundleHtml = bundleHtml;
module.exports.findActiveContent = findActiveContent;
module.exports.EXPORT_COLUMNS = EXPORT_COLUMNS;
module.exports.neutralEmailName = neutralEmailName;
module.exports.purgeAfterDays = purgeAfterDays;
module.exports.purgeRemoved = purgeRemoved;
module.exports.validateReferenceHeaders = validateReferenceHeaders;
module.exports.messageIdDigest = messageIdDigest;
