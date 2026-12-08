'use strict';

/**
 * ONBOARDING EMAIL LAYOUT — the one look every applicant email has (Dec 2026).
 *
 * The three onboarding emails (Letter of Offer, Documentation Pack, Internal
 * Induction) are edited as plain text with light marks (see
 * onboarding-email-markup.js). This module wraps that text in a professional,
 * table-based HTML layout that survives Outlook and Gmail, and closes it with
 * the same signature every time: "Opal Therapy Admin Team", the practice's
 * contact details and the Opal Therapy logo.
 *
 *   renderEmail({ body, practice, logo: 'cid' | 'data' })
 *     → { html, text, inlineImages }
 *
 * 'cid' is what goes to Outlook: the logo travels as an inline attachment
 * referenced by Content-ID, so it shows without "download pictures".
 * 'data' is the in-portal preview: the identical HTML with the logo as a data
 * URI. Nothing else differs, so the preview is what is sent.
 *
 * The NAME GUARD lives here too. An applicant email is always addressed to the
 * applicant by name: checkAddressee refuses a missing name, a placeholder
 * ("[Name]", "{name}", "Applicant", "Candidate", "TBC", an email address…) and
 * a greeting that does not use the applicant's own name. The draft routes call
 * it before anything reaches Outlook; the UI calls the preview, which carries
 * the same verdict.
 */

const fs = require('fs');
const path = require('path');
const { bodyToHtml, stripMarks } = require('./onboarding-email-markup');

const LOGO_FILE = path.join(__dirname, 'assets', 'opal-therapy-logo.png');
const LOGO_CID = 'opal-therapy-logo';
const SIGNATURE_NAME = 'Opal Therapy Admin Team';
const BRAND = '#2F5D50';

let logoBytes = null;
function logoPng() {
  if (!logoBytes) logoBytes = fs.readFileSync(LOGO_FILE);
  return logoBytes;
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ─────────────────────────────────────────────────────────────────────────────
//  The name guard
// ─────────────────────────────────────────────────────────────────────────────

/** Words that stand in for a name rather than being one. Compared lower-case, punctuation-free. */
const PLACEHOLDER_WORDS = new Set([
  'name', 'first name', 'firstname', 'full name', 'applicant', 'applicant name', 'candidate', 'candidate name',
  'employee', 'new employee', 'new starter', 'starter', 'staff member', 'team member',
  'tbc', 'tba', 'tbd', 'na', 'n a', 'none', 'unknown', 'test', 'xxx', 'xx', 'x',
  'there', 'all', 'team', 'sir', 'madam', 'sir madam', 'sir or madam', 'to whom it may concern',
  'mr', 'mrs', 'ms', 'miss', 'dr', 'recipient', 'user', 'placeholder',
]);

/** A bracketed token: [Name], {name}, {{ first_name }}, <Name>, %NAME%. */
const BRACKET_TOKEN = /\[[^\]\n]{0,40}\]|\{\{?[^}\n]{0,40}\}?\}|<[^>\n]{0,40}>|%[A-Z_ ]{2,30}%/;

const normalise = (s) => String(s || '').toLowerCase().replace(/[^a-zÀ-ɏ'\- ]+/g, ' ').replace(/[\s'\-]+/g, ' ').trim();

/**
 * Why `name` cannot address an email, or null when it is a real name.
 * A name must have letters, no brackets or '@', and not be a stand-in word.
 */
function nameProblem(name) {
  const raw = String(name == null ? '' : name).trim();
  if (!raw) return 'missing';
  if (raw.includes('@')) return 'placeholder';
  if (BRACKET_TOKEN.test(raw) || /[[\]{}<>]/.test(raw)) return 'placeholder';
  if (!/\p{L}/u.test(raw)) return 'placeholder';
  const n = normalise(raw);
  if (!n || PLACEHOLDER_WORDS.has(n)) return 'placeholder';
  // "Applicant 3", "Candidate TBC", "Test Applicant" — every word a stand-in.
  const words = n.split(' ').filter((w) => !/^\d+$/.test(w));
  if (!words.length || words.every((w) => PLACEHOLDER_WORDS.has(w))) return 'placeholder';
  return null;
}

const firstNameOf = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Is this email addressed to the applicant by name?
 *   { ok: true, firstName }  or  { ok: false, code, error }
 * Codes: applicant_name_missing · applicant_name_placeholder ·
 *        greeting_placeholder · greeting_name_mismatch
 */
function checkAddressee({ applicantName, body }) {
  const problem = nameProblem(applicantName);
  if (problem === 'missing') {
    return { ok: false, code: 'applicant_name_missing', error: 'This applicant has no name on their record. Add their name before the email can be sent.' };
  }
  if (problem) {
    return { ok: false, code: 'applicant_name_placeholder', error: `"${String(applicantName).trim()}" is not a real name. Put the applicant's actual name on their record before the email can be sent.` };
  }
  const first = firstNameOf(applicantName);
  const text = stripMarks(String(body || '')).replace(/\r\n?/g, '\n');
  const greeting = (text.split('\n').find((l) => l.trim()) || '').trim();
  const placeholderInBody = text.match(BRACKET_TOKEN);
  if (placeholderInBody && /name/i.test(placeholderInBody[0])) {
    return { ok: false, code: 'greeting_placeholder', error: `The email still contains the placeholder ${placeholderInBody[0]}. Replace it with ${first}.` };
  }
  if (!greeting) {
    return { ok: false, code: 'greeting_name_mismatch', error: `The email must open by addressing the applicant by name, for example "Hi ${first},".` };
  }
  const nameRe = new RegExp(`(^|[^\\p{L}])${escapeRe(first)}([^\\p{L}]|$)`, 'iu');
  if (!nameRe.test(greeting)) {
    const gWords = greeting.replace(/[,!:.]+\s*$/, '');
    const msg = nameProblem(gWords.replace(/^(hi|hello|dear|good (morning|afternoon|evening))\s*/i, '')) === 'placeholder'
      ? `The greeting "${greeting}" uses a placeholder, not the applicant's name. Address it to ${first}.`
      : `The greeting "${greeting}" does not use the applicant's name. Address it to ${first}.`;
    return { ok: false, code: 'greeting_name_mismatch', error: msg };
  }
  return { ok: true, firstName: first };
}

// ─────────────────────────────────────────────────────────────────────────────
//  The signature
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Older bodies (and the Owner's habit) end with a personal sign-off —
 * "Warmly,\nAnn\nDirector | Opal Therapy". The signature block now closes
 * every email, so a trailing valediction paragraph is dropped to avoid two.
 */
const VALEDICTION = /^(warmly|warm regards|kind regards|best regards|regards|best wishes|many thanks|thanks|thank you|sincerely|yours sincerely|yours faithfully|cheers)[,!.]?\s*$/i;
function stripTrailingSignOff(body) {
  const paras = String(body || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '').split(/\n{2,}/);
  if (paras.length > 1) {
    const lines = paras[paras.length - 1].split('\n').map((l) => l.trim());
    if (VALEDICTION.test(stripMarks(lines[0])) && lines.length <= 5) paras.pop();
  }
  return paras.join('\n\n');
}

function contactLines(practice) {
  const p = practice || {};
  const lines = [];
  const reach = [p.phone && `Phone ${p.phone}`, p.email || p.returnEmail].filter(Boolean);
  if (reach.length) lines.push(reach.join('  |  '));
  if (p.address) lines.push(p.address);
  if (p.abn) lines.push(`ABN ${p.abn}`);
  return lines;
}

function signatureText(practice) {
  const name = (practice && practice.name) || 'Opal Therapy';
  return ['Kind regards,', '', SIGNATURE_NAME, name, ...contactLines(practice)].join('\n');
}

function signatureHtml(practice, logoSrc) {
  const name = (practice && practice.name) || 'Opal Therapy';
  const contacts = contactLines(practice)
    .map((l) => `<div style="font-size:9pt;line-height:1.5;color:#5b6b66">${esc(l)}</div>`).join('');
  return ''
    + '<p style="margin:20px 0 14px;font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#1a1a1a">Kind regards,</p>'
    + '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">'
    + '<tr>'
    + `<td valign="middle" style="padding:0 16px 0 0;border-right:2px solid ${BRAND}">`
    + `<img src="${esc(logoSrc)}" width="72" height="69" alt="${esc(name)}" style="display:block;width:72px;height:69px;border:0;outline:none">`
    + '</td>'
    + '<td valign="middle" style="padding:0 0 0 16px;font-family:Calibri,Arial,sans-serif">'
    + `<div style="font-size:12pt;font-weight:bold;color:${BRAND}">${esc(SIGNATURE_NAME)}</div>`
    + `<div style="font-size:10pt;color:#1a1a1a;margin:0 0 4px">${esc(name)}</div>`
    + contacts
    + '</td>'
    + '</tr></table>';
}

// ─────────────────────────────────────────────────────────────────────────────
//  The layout
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The email as it is sent. `logo: 'cid'` for Outlook (with inlineImages to
 * attach), `logo: 'data'` for the portal preview. Same HTML otherwise.
 */
function renderEmail({ body, practice, logo = 'cid' }) {
  const content = stripTrailingSignOff(body);
  const logoSrc = logo === 'data' ? `data:image/png;base64,${logoPng().toString('base64')}` : `cid:${LOGO_CID}`;
  const practiceName = (practice && practice.name) || 'Opal Therapy';
  const html = ''
    + '<div style="margin:0;padding:0;background:#f4f6f5">'
    + '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;background:#f4f6f5">'
    + '<tr><td align="center" style="padding:24px 12px">'
    + '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:600px;max-width:600px;background:#ffffff;border:1px solid #dfe5e3">'
    + `<tr><td style="height:6px;line-height:6px;font-size:0;background:${BRAND}">&nbsp;</td></tr>`
    + '<tr><td style="padding:28px 36px 8px">'
    + bodyToHtml(content)
    + signatureHtml(practice, logoSrc)
    + '</td></tr>'
    + '<tr><td style="padding:20px 36px 24px;border-top:1px solid #e8edeb;font-family:Calibri,Arial,sans-serif;font-size:8pt;line-height:1.5;color:#7a8a85">'
    + `This email and any attachments are confidential and intended only for the addressee. If you received it in error, please let ${esc(practiceName)} know and delete it.`
    + '</td></tr>'
    + '</table>'
    + '</td></tr></table>'
    + '</div>';
  const text = `${stripMarks(content).trim()}\n\n${signatureText(practice)}\n`;
  const inlineImages = logo === 'cid'
    ? [{ name: 'opal-therapy-logo.png', contentId: LOGO_CID, contentType: 'image/png', bytes: logoPng() }]
    : [];
  return { html, text, inlineImages };
}

/**
 * The preview payload the UI shows, and the guard verdict with it. `body`
 * here is the body exactly as the draft route will use it.
 */
function previewPayload({ to, subject, body, applicantName, practice }) {
  const check = checkAddressee({ applicantName, body });
  const { html, text } = renderEmail({ body, practice, logo: 'data' });
  return {
    to: to || null, subject, html, text,
    sendable: check.ok, check: check.ok ? { ok: true } : { ok: false, code: check.code, error: check.error },
  };
}

module.exports = {
  LOGO_CID, SIGNATURE_NAME, nameProblem, checkAddressee, stripTrailingSignOff,
  renderEmail, previewPayload, signatureText,
};
