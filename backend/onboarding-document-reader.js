'use strict';

/**
 * ONBOARDING DOCUMENT READER — every returned document is read, whatever
 * shape it comes back in.
 *
 * onboarding-form-reader.js reads the pack's forms when they come back as the
 * fillable PDFs. People return other things: the Word copy of the same form,
 * a PDF printed from Word, a scan of the signed pages, a photograph of a
 * licence, a certificate from a registry. This module gets the text out of
 * any of them and reads it by fixed rules. No model is involved.
 *
 *   1. TEXT     the text layer of a PDF, the body of a Word file, or — when a
 *               page has no text layer at all — local OCR (onboarding-ocr.js).
 *   2. KIND     what the document is: its title or distinctive wording, else
 *               the hint the caller derived from its file name.
 *   3. FIELDS   the New Employee Details and the Contract are read against the
 *               SAME specs and value rules as their fillable PDFs; a
 *               certificate is read by the labels printed on it.
 *
 *   readDocument({ buffer, mime, kindHint })
 *     → { text: { source, confidence, chars, pageCount, truncated }, reading: null | { kind, check, candidates, signed } }
 *
 *   text.source  'form_fields' | 'text_layer' | 'word' | 'ocr' | 'none'
 *
 * A value read by OCR is proposed at 'medium' confidence, never 'high': it is
 * a machine's reading of pixels, and the reviewer sees it beside the page.
 */

const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const formReader = require('./onboarding-form-reader');
const extraction = require('./onboarding-extraction');
const ocr = require('./onboarding-ocr');

const { SPECS, _internals: { applyRules, candidatesFrom, linesOf } } = formReader;
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const lk = (s) => norm(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stamp = () => new Date().toISOString();
const BLANK = /^[\s_.\-–—]*$/;
const TICKED = '(?:☒|☑|✔|✓|\\[\\s*[xX✓]\\s*\\]|\\(\\s*[xX]\\s*\\))';

// ═════════════════════════════════════════════════════════════════════════════
//  TEXT
// ═════════════════════════════════════════════════════════════════════════════

async function textOf({ buffer, mime }) {
  const type = String(mime || '').toLowerCase();
  const read = await extraction.readDocumentText(buffer, type);
  if (read.status === 'extracted') {
    // pdfPageTexts runs a page together; the labels are read line by line, so the lines are rebuilt from the positioned words.
    if (type === 'application/pdf') {
      try {
        const items = await require('./resource-file-quality').pdfPageItems(buffer);
        const pages = linesOf(items).map((lines) => lines.map((l) => l.text).join('\n'));
        if (pages.some((p) => p.trim())) return { source: 'text_layer', confidence: null, pages, items, chars: read.chars, pageCount: pages.length, truncated: false };
      } catch (_) { /* the run-together text is still better than none */ }
    }
    return { source: type === DOCX_MIME ? 'word' : 'text_layer', confidence: null, pages: read.pages, chars: read.chars, pageCount: read.pages.length, truncated: false };
  }
  if (read.status === 'no_text_layer' && (type === 'application/pdf' || type.startsWith('image/'))) {
    const r = await ocr.ocrDocument({ buffer, mime: type });
    // Rows are rebuilt from where the words sit: a form's label and its value are often read as two separate columns.
    if (r.status === 'ocr') return { source: 'ocr', confidence: r.confidence, items: r.items || null, pages: r.items ? linesOf(r.items).map((lines) => lines.map((l) => l.text).join('\n')) : r.pages, chars: r.chars, pageCount: r.pageCount, truncated: r.truncated };
  }
  return { source: 'none', confidence: null, pages: [], chars: 0, pageCount: 0, truncated: false };
}

// ═════════════════════════════════════════════════════════════════════════════
//  KIND
// ═════════════════════════════════════════════════════════════════════════════

const KIND_BY_TEXT = [
  [/superannuation\s+standard\s+choice\s+form/i, 'super_choice'],
  [/new employee details/i, 'new_employee_details'],
  [/contract of employment|this employment contract is made|^\s*employment contract\s*$/im, 'contract'],
  [/working with children/i, 'wwcc'],
  [/ndis worker screening/i, 'ndis_screening'],
  [/national police (check|certificate)|police (check|certificate)|criminal history check/i, 'police_check'],
  [/ahpra|health practitioner regulation|certificate of registration/i, 'ahpra'],
  [/visa grant notice|visa entitlement verification|\bvevo\b/i, 'visa'],
  [/certificate of (?:currency|insurance)|professional indemnity insurance/i, 'insurance'],
  [/vehicle (?:licence|registration) (?:details|certificate|paper|renewal)|certificate of vehicle registration/i, 'vehicle'],
  [/hltaid|first aid|cardiopulmonary|statement of attainment/i, 'first_aid'],
  [/passport/i, 'passport'],
  [/driver'?s? licen[cs]e|licence class/i, 'drivers_licence'],
];
function kindOf(text, hint) {
  const head = text.slice(0, 1500);
  const hit = KIND_BY_TEXT.find(([re]) => re.test(head));
  // A pack form names itself; otherwise the file name's hint outranks a passing mention in the text.
  if (hit && (hit[1] === 'new_employee_details' || hit[1] === 'contract')) return hit[1];
  // So does the super form; and a first aid card and a CPR card are told apart by what they say, not by what the file was called.
  if (hit && hit[1] === 'super_choice') return hit[1];
  const aid = aidKind(text);
  if (aid && (!hint || hint === 'first_aid' || hint === 'cpr') && (hint || (hit && hit[1] === 'first_aid'))) return aid;
  return hint || (hit ? hit[1] : null);
}
/** 'cpr' for a certificate in resuscitation alone; 'first_aid' when first aid is on it, whether or not CPR is too. */
function aidKind(text) {
  const t = String(text).slice(0, 4000);
  const cpr = /hltaid0?0?[19]\b(?!\d)|cardiopulmonary|\bcpr\b/i.test(t);
  const firstAid = /hltaid0?(?:0?[23468]|1[0-5])\b|(?:provide|apply|workplace|emergency|senior|basic|advanced)[^\n]{0,40}first aid|first aid (?:certificate|course|training|response)|^\s*first aid\s*$/im.test(t);
  return firstAid ? 'first_aid' : cpr ? 'cpr' : null;
}

// ═════════════════════════════════════════════════════════════════════════════
//  CERTIFICATES — the labels printed on them
// ═════════════════════════════════════════════════════════════════════════════

/** kind → [[label pattern, FIELDS key, optional?]]. Every place a label appears is tried until one has a value of the right shape. */
const EXPIRY = '(?:date of )?expiry(?: date)?|expir(?:es|ation)(?: date)?(?: on)?|valid (?:to|until|till)|renewal due';
const ISSUED = /(?:date of issue|issue date|date issued|issued(?: on)?|date of (?:completion|attainment)|completion date)/;
const re = (s) => new RegExp(s);
const NAME_RULES = [[/(?:full )?name(?: of (?:holder|applicant|practitioner))?|holder|surname and given names?/, 'full_name'], [/date of birth|dob|birth date/, 'date_of_birth']];
const CERTIFICATE_RULES = {
  ahpra: [[/(?:ahpra )?registration (?:number|no)/, 'ahpra_registration_number'], [re(`(?:registration )?(?:${EXPIRY})`), 'ahpra_expiry']],
  drivers_licence: [[/(?:driver['’]?s? )?licen[cs]e(?: number| no)?/, 'drivers_licence_number'], [/state(?: territory)?(?: of issue)?/, 'drivers_licence_state', true], [re(`(?:licen[cs]e )?(?:${EXPIRY})`), 'drivers_licence_expiry']],
  passport: [[/passport (?:number|no)|document (?:number|no)/, 'passport_number'], [/country of issue|issuing (?:country|state|authority)|code of issuing state/, 'passport_country', true], [re(EXPIRY), 'passport_expiry']],
  first_aid: [[re(`first aid (?:certificate )?(?:${EXPIRY})`), 'first_aid_expiry'], [re(`cpr (?:certificate )?(?:${EXPIRY})`), 'cpr_expiry'], [ISSUED, 'first_aid_issue_date', true]],
  cpr: [[re(`(?:cpr )?(?:${EXPIRY})`), 'cpr_expiry'], [ISSUED, 'cpr_issue_date', true]],
  ndis_screening: [[/(?:ndis )?worker screening (?:check )?(?:number|id|no)|screening (?:number|id)|clearance (?:number|id|no)|(?:application|check) (?:number|id|no)/, 'ndis_screening_number'], [re(EXPIRY), 'ndis_screening_expiry']],
  wwcc: [[/wwcc? (?:number|no)|working with children (?:check |card )?(?:number|no)|(?:card|notice|registration|application|clearance|check) (?:number|no)/, 'wwcc_number'], [re(`(?:card )?(?:${EXPIRY})`), 'wwcc_expiry']],
  police_check: [[/(?:certificate |check |police )?(?:reference|ref) (?:number|no)|certificate (?:number|no|id)|check (?:number|no|id)|reference/, 'police_check_reference'], [new RegExp(`${ISSUED.source}|(?:results? )?(?:issued|released|completed)(?: date| on)?|(?:date of )?(?:certificate|check|result|release)s? date|date of (?:certificate|check|results?|release)|date (?:completed|released|of completion)|(?:results? )?(?:as at|current as at)`), 'police_check_date']],
  visa: [[/visa (?:class |sub ?class)(?: subclass)?|sub ?class/, 'visa_subclass'], [re(`(?:visa )?(?:${EXPIRY})|must not arrive after|stay until`), 'visa_expiry']],
  insurance: [[re(`(?:policy )?(?:${EXPIRY})|(?:policy )?(?:end|to) date|period of insurance`), 'insurance_policy_expiry']],
  vehicle: [[/registration (?:number|no)|plate(?: number| no)?|rego/, 'vehicle_registration'], [/make/, 'vehicle_make', true], [/model/, 'vehicle_model', true], [re(`(?:registration |licen[cs]e )?(?:${EXPIRY})`), 'vehicle_registration_expiry', true]],
};
/** A line that is only one of these is a label, never the value of the label beside or above it. */
const ANY_LABEL = new RegExp(`^(?:${[...Object.values(CERTIFICATE_RULES).flat(), ...NAME_RULES].map(([p]) => p.source).join('|')}|type|class|address|nationality|sex|place of birth|conditions?|status|authority|card type|division|profession|surname|given names?|registration type|date of first registration)$`);

const STATES = [[/\bWA\b|western australia/i, 'WA'], [/\bNSW\b|new south wales/i, 'NSW'], [/\bVIC\b|victoria(?! park)/i, 'VIC'], [/\bQLD\b|queensland/i, 'QLD'], [/\bSA\b|south australia/i, 'SA'], [/\bTAS\b|tasmania/i, 'TAS'], [/\bACT\b|australian capital territory/i, 'ACT'], [/\bNT\b|northern territory/i, 'NT']];
const DATE = String.raw`\d{4}-\d{2}-\d{2}|\d{1,2}\s?[/.\-]\s?\d{1,2}\s?[/.\-]\s?\d{4}|\d{1,2}(?:st|nd|rd|th)?[\s\-]*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s?/\s?[a-z]+)?[\s,\-]*\d{4}`;
function dateIn(text) {
  const all = String(text).match(new RegExp(`(?<!\\d)(?:${DATE})(?!\\d)`, 'gi')) || [];
  return all.map((d) => formReader.parseDate(/[a-z]{3}/i.test(d) ? d.replace(/\/\s?[a-z]+/i, '').replace(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-]*([a-z]+)\.?[\s,\-]*(\d{4})$/i, '$1 $2 $3') : d.replace(/\s+/g, ''))).filter(Boolean);
}
const digits = (s) => s.replace(/[Oo]/g, '0').replace(/[IilL|]/g, '1').replace(/[Ss]/g, '5');
const token = (pattern) => (t) => (t.toUpperCase().replace(new RegExp(DATE, 'gi'), ' ').match(pattern) || [null])[0]; // a date is never a number
/** What a value of each kind looks like: the text beside a label is only its value when it has that shape. */
const SHAPE = {
  // Three letters then ten digits, always: which settles O against 0.
  ahpra_registration_number: (t) => { const m = t.toUpperCase().replace(/\s/g, '').match(/([A-Z0]{3})([0-9OIL]{10})(?![0-9])/); return m ? m[1].replace(/0/g, 'O') + digits(m[2]) : null; },
  drivers_licence_number: token(/(?<![A-Z0-9])[A-Z]{0,2}\d{5,10}[A-Z]?(?![A-Z0-9])/),
  wwcc_number: token(/(?<![A-Z0-9])(?:WWCC?)?\d{6,10}[A-Z]?(?:[-/]\d{1,2})?(?![A-Z0-9])/),
  ndis_screening_number: token(/(?<![A-Z0-9])(?=[A-Z0-9-]*\d{4})[A-Z0-9][A-Z0-9-]{4,24}(?![A-Z0-9])/),
  police_check_reference: token(/(?<![A-Z0-9])(?=[A-Z0-9-]*\d{3})[A-Z0-9][A-Z0-9-]{4,29}(?![A-Z0-9])/),
  passport_number: token(/(?<![A-Z0-9])(?=[A-Z]*\d{5})[A-Z]{0,2}\d{6,9}(?![A-Z0-9])/),
  visa_subclass: token(/(?<!\d)\d{3}(?!\d)/),
  vehicle_registration: token(/(?<![A-Z0-9])(?=[A-Z0-9 ]*\d)[A-Z0-9]{2,4}[ -]?[A-Z0-9]{2,4}(?![A-Z0-9])/),
  drivers_licence_state: (t) => (STATES.find(([p]) => p.test(t)) || [])[1] || null,
  passport_country: (t) => (/^[A-Za-z][A-Za-z .'-]{2,40}$/.test(t.trim()) ? t.trim() : null),
  // "Name/s  Primary: JANE CITIZEN" — what is left of the label is not part of the name.
  full_name: (t) => { const n = norm(t.replace(/^\s*[/(]\s*s\b\)?/i, ' ').replace(/[^A-Za-z' \-]/g, ' ')).replace(/^(?:s )?(?:primary|legal|full)(?: names?)? (?=\S+ \S)/i, ''); return !/\d/.test(t) && n.split(' ').length >= 2 && n.split(' ').length <= 6 ? n : null; },
};
/** Numbers nothing else looks like: taken from anywhere on the page when no label names them. */
const UNMISTAKABLE = { ahpra_registration_number: /(?<![A-Z0-9])[A-Z]{3}\d{10}(?![A-Z0-9])/, wwcc_number: /(?<![A-Z0-9])WWC\d{7}[A-Z]?(?![A-Z0-9])/ };
const isDate = (key) => /expiry|_date$|date_of_birth/.test(key);
// A period ("01/07/2026 to 30/06/2027") ends on its last date.
const shape = (key, text) => (isDate(key) ? (dateIn(text).slice(-1)[0] || null) : SHAPE[key] ? SHAPE[key](text) : (norm(text) && !BLANK.test(text) ? norm(text) : null));

/** The page as pieces of text with their places: words closer than a gap are one piece. A document with no positions is a single column. */
function piecesOf(pages, items) {
  if (!items) return pages.map((p) => p.split(/\n+/).map(norm).filter(Boolean).map((text, i) => ({ text, x: 0, y: -12 * i, w: text.length * 5, h: 10, row: i })));
  return linesOf(items).map((lines) => lines.flatMap((l, row) => {
    const out = [];
    for (const w of l.words) {
      const last = out[out.length - 1]; const h = w.h || 10;
      if (last && w.x - (last.x + last.w) < h * 1.1) { last.text = norm(`${last.text}${w.x - (last.x + last.w) > h * 0.08 ? ' ' : ''}${w.str}`); last.w = w.x + (w.w || 0) - last.x; } else out.push({ text: norm(w.str), x: w.x, y: l.y, w: w.w || 0, h, row });
    }
    return out;
  }));
}

/** The value of a label: after it on its own line, else to its right, else below it — the first with the right shape. `raw` is what was there when nothing had. */
function labelled(pages, pattern, key) {
  const label = new RegExp(`^(?:${pattern.source})(?![A-Za-z])\\s*(?:\\([^)]*\\))?\\s*[.:\\-–]*\\s*`, 'i');
  let raw = null;
  for (const pieces of pages) for (const p of pieces) {
    const text = p.text.replace(/^[^A-Za-z0-9]+/, ''); const m = text.match(label);
    if (!m) continue;
    const bare = (q) => ANY_LABEL.test(lk(q.text));
    const right = pieces.filter((q) => q.row === p.row && q.x > p.x).sort((a, b) => a.x - b.x)[0];
    const below = pieces.filter((q) => q.y < p.y && p.y - q.y <= Math.max(p.h, q.h) * 3.2 && q.x < p.x + Math.max(p.w, p.h * 4) && q.x + q.w > p.x - p.h && Math.abs(q.x - p.x) <= Math.max(p.w, p.h * 3)).sort((a, b) => b.y - a.y || Math.abs(a.x - p.x) - Math.abs(b.x - p.x)).slice(0, 2);
    const at = below.findIndex(bare); // past the next label is somebody else's value
    for (const option of [text.slice(m[0].length), right && !bare(right) ? right.text : '', ...(at < 0 ? below : below.slice(0, at)).map((q) => q.text)]) {
      if (!option || BLANK.test(option)) continue;
      const value = shape(key, option);
      if (value) return { value, raw: option };
      raw = raw || option;
    }
  }
  return { value: null, raw };
}

/** A date given in a sentence: "Your clearance will expire on 15 August 2031". */
function dateInSentence(text, key) {
  if (key === 'police_check_date') {
    const m = text.replace(/\n+/g, ' ').match(new RegExp(`(?:issued|released|completed|dated|as at|conducted)(?: on| as at)?[^.\\d]{0,20}(${DATE})`, 'i'));
    return m ? dateIn(m[1])[0] || null : null;
  }
  if (!/expiry/.test(key)) return null;
  const about = key === 'cpr_expiry' ? 'cpr[^.\\n]{0,40}' : key === 'first_aid_expiry' ? 'first aid[^.\\n]{0,40}' : '';
  const m = text.replace(/\n+/g, ' ').match(new RegExp(`${about}(?:expires?|expiry|valid (?:to|until|till)|remains? (?:current|valid) until)[^.\\d]{0,30}(${DATE})`, 'i'));
  return m ? dateIn(m[1])[0] || null : null;
}

/** The two machine-readable lines of a passport. Their own check digits say whether they were read right; if not, nothing is taken from them. */
function passportCode(text) {
  const lines = text.toUpperCase().split('\n').map((l) => l.replace(/[«‹]/g, '<').replace(/[^A-Z0-9<]/g, ''));
  const worth = (c) => (c === '<' ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55);
  const check = (s) => String([...s].reduce((n, c, i) => n + worth(c) * [7, 3, 1][i % 3], 0) % 10);
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/([A-Z0-9<]{9})([0-9O])([A-Z0-9<]{3})([0-9OILS]{6})([0-9O])([MFX<])([0-9OILS]{6})([0-9O])/);
    if (!m) continue;
    const [born, ends] = [digits(m[4]), digits(m[7])];
    if (check(m[1]) !== digits(m[2]) || check(born) !== digits(m[5]) || check(ends) !== digits(m[8])) continue;
    const date = (s, past) => { const yy = +s.slice(0, 2); return `${past && yy > new Date().getUTCFullYear() % 100 ? 19 : 20}${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4)}`; };
    const [surname, given] = ((lines[i - 1] || '').match(/^P[A-Z<][A-Z]{3}([A-Z]+(?:<[A-Z]+)*)<<([A-Z]+(?:<[A-Z]+)*)<</) || []).slice(1).map((n) => n.replace(/</g, ' '));
    return { passport_number: m[1].replace(/</g, ''), passport_expiry: date(ends, false), date_of_birth: date(born, true), passport_country: m[3] === 'AUS' ? 'Australia' : null, full_name: surname && given ? `${given} ${surname}` : null };
  }
  return {};
}

/** "Label: value" on one line, or a label on a line of its own with the value on the next. */
function labelledValue(lines, pattern) {
  return labelled(piecesOf([lines.join('\n')], null), pattern, 'text').raw || labelled(piecesOf([lines.join('\n')], null), pattern, 'text').value;
}

/** "Valid for 3 years", "renewed every 12 months": how long a certificate says it lasts, in its own words. */
function validFor(text) {
  const WORDS = { one: 1, two: 2, three: 3, twelve: 12, 'thirty-six': 36 };
  const m = String(text).replace(/\s+/g, ' ').match(/(?:valid(?:ity)?|current|renew(?:ed|al)?|refresh(?:ed|er)?|updated|repeated|recommended)[^.;]{0,60}?\b(\d{1,2}|one|two|three|twelve|thirty-six|annual(?:ly)?|every year|each year)\s*-?\s*(months?|years?)?/i);
  if (!m) return null;
  const word = m[1].toLowerCase(); const annual = /^(annual|every|each)/.test(word);
  const n = annual ? 1 : WORDS[word] || Number(word);
  if (!n || (!annual && !m[2])) return null;
  const months = annual || /^year/i.test(m[2]) ? n * 12 : n;
  return months > 0 && months <= 60 ? { months, words: norm(m[0]) } : null;
}
function addMonths(iso, months) {
  const [y, mo, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, mo - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

function readCertificate(kind, text, source, items = null) {
  const rules = CERTIFICATE_RULES[kind];
  if (!rules) return null;
  const pages = piecesOf([text], items);
  const code = kind === 'passport' ? passportCode(text) : {};
  const confidence = source === 'ocr' ? 'medium' : 'high';
  const fields = []; const candidates = [];
  const push = (key, raw) => {
    if (key === 'full_name') {
      const parts = raw.replace(/[^A-Za-z' \-]/g, ' ').trim().split(/\s+/);
      if (parts.length < 2) return false;
      for (const [k, v] of [['legal_first_name', parts[0]], ['surname', parts[parts.length - 1]], ['middle_name', parts.length > 2 ? parts.slice(1, -1).join(' ') : null]]) {
        const n = v && extraction.FIELDS[k] ? extraction.normaliseValue(k, v) : null;
        if (n !== null && n !== undefined && v) candidates.push({ key: k, value: n, confidence, page: null });
      }
      return true;
    }
    if (!extraction.FIELDS[key]) return false;
    const v = extraction.normaliseValue(key, raw);
    if (v === null || v === undefined) return false;
    candidates.push({ key, value: v, confidence, page: null });
    return true;
  };
  for (const [pattern, key, optional] of [...rules, ...NAME_RULES]) {
    const found = labelled(pages, pattern, key);
    const value = code[key] || found.value || dateInSentence(text, key) || (key === 'drivers_licence_state' ? shape(key, text) : UNMISTAKABLE[key] ? (text.toUpperCase().match(UNMISTAKABLE[key]) || [null])[0] : null);
    const label = (extraction.FIELDS[key] && extraction.FIELDS[key].label) || (key === 'full_name' ? 'Name on the document' : key);
    const ok = value ? push(key, value) : false;
    if (optional && !ok) continue;
    fields.push({ label, filled: !!(value || found.raw), ...(!ok && (value || found.raw) ? { valid: false } : {}) });
  }
  const own = rules.filter(([, , optional]) => !optional).map(([, key]) => key);
  // None of its own details found: this is not a reading with gaps, it is no reading — a person looks at it, as before.
  if (!rules.some(([, key]) => candidates.some((c) => c.key === key))) return null;
  // A first aid certificate that says nothing of CPR is not asked for a CPR date: that is another certificate.
  const missing = own.filter((key) => !candidates.some((c) => c.key === key) && !(kind === 'first_aid' && key === 'cpr_expiry' && !/\bcpr\b|cardiopulmonary|hltaid0?0?[19]\b/i.test(text)));
  const period = missing.some((key) => key === 'first_aid_expiry' || key === 'cpr_expiry') ? validFor(text) : null;
  const dateOf = (k) => (candidates.find((c) => c.key === k) || {}).value;
  // Certificates often print no expiry at all. That is said as it is, never as a date that could not be read.
  const issues = missing.map((key) => {
    const label = extraction.FIELDS[key] ? extraction.FIELDS[key].label : key;
    if (key !== 'first_aid_expiry' && key !== 'cpr_expiry') return { code: 'missing', key, message: `${label} could not be read from the document` };
    const printed = new RegExp(EXPIRY, 'i').test(text) && !period;
    if (printed) return { code: 'missing', key, message: `${label} could not be read from the document` };
    const from = dateOf(key === 'cpr_expiry' ? 'cpr_issue_date' : 'first_aid_issue_date') || dateOf('first_aid_issue_date');
    const suggested = period && from ? addMonths(from, period.months) : null;
    return { code: 'not_printed', key, message: `${label}: no date is printed${period ? `. It says “${period.words}”, so work the date out and type it in` : '. Type it in if you know it'}`, ...(suggested ? { suggested } : {}) };
  });
  return { kind, signed: 'unknown', candidates, check: { status: issues.length ? 'attention' : 'ok', method: source === 'ocr' ? 'ocr' : 'text', kind, fields, issues, checkedAt: stamp() } };
}

// ═════════════════════════════════════════════════════════════════════════════
//  NEW EMPLOYEE DETAILS — the Word form, its PDF print, or a scan of it
// ═════════════════════════════════════════════════════════════════════════════

/** section heading → { label → AcroForm field name }, and its tick groups { question → { answer → box name } }. */
const NED_SECTIONS = [
  { id: 'intro', heading: /^new employee details$/, labels: { 'organisation name': 'p1_organisation_name', address: 'p1_address', 'contact details': 'p1_contact_details', 'name and role of person completing this form': 'p1_name_and_role_of_person_completing_th', 'date the form was completed': 'p1_date_the_form_was_completed' } },
  { id: 'employee', heading: /^employee details$/,
    labels: { 'first name': 'p2_first_name', 'preferred name': 'p2_preferred_name', 'middle name': 'p2_middle_name', 'last name': 'p2_last_name', 'date of birth': 'p2_date_of_birth', 'preferred language': 'p2_preferred_language', 'employment start date': 'p2_employment_start_date', 'role position title': 'p2_role_position_title', 'date of completion': 'p2_date_of_completion', type: 'p2_type', expiry: 'p2_expiry' },
    ticks: { 'identifies as': { Male: 'p2_identifies_as_male', Female: 'p2_identifies_as_female', Transgender: 'p2_identifies_as_transgender', 'Non-binary': 'p2_identifies_as_non_binary', Other: 'p2_identifies_as_other' },
      'interpreter required': { Yes: 'p2_interpreter_required_yes', No: 'p2_interpreter_required_no' },
      'aboriginal or torres strait islander': { Yes: 'p2_aboriginal_or_torres_strait_islander_', No: 'p2_aboriginal_or_torres_strait_islander__2', 'Prefer not to say': 'p2_aboriginal_or_torres_strait_islander__3' },
      'ndis worker orientation module completed': { Yes: 'p2_ndis_worker_orientation_module_comple', No: 'p2_ndis_worker_orientation_module_comple_2' },
      'australian citizen': { Yes: 'p2_australian_citizen_yes', No: 'p2_australian_citizen_no' },
      'are you a permanent resident': { Yes: 'p2_are_you_a_permanent_resident_yes', No: 'p2_are_you_a_permanent_resident_yes_no' } } },
  { id: 'transport', heading: /^employment transport and location$/, labels: { 'car registration details': 'p2_car_registration_details_if_applicabl', 'site service name': 'p2_site_service_name', 'site address': 'p2_site_address', 'contact details': 'p2_contact_details', 'contact name': 'p2_contact_name' },
    questions: [[/secondary employment/, 'p2_do_you_have_secondary_employment_i_e_'], [/skills qualifications or experience/, 'p3_do_you_have_any_skills_qualifications'], [/pre existing medical/, 'p3_do_you_have_any_pre_existing_medical_'], [/any allergies/, 'p3_do_you_have_any_allergies']] },
  { id: 'doctor', heading: /^health practitioner details$/, labels: { name: 'p3_name', address: 'p3_address', phone: 'p3_phone', email: 'p3_email' } },
  { id: 'emergency', heading: /^emergency contact details$/, labels: { name: 'p3_name_2', 'relationship to employee': 'p3_relationship_to_employee', address: 'p3_address_2', mobile: 'p3_mobile', email: 'p3_email_2' } },
  { id: 'bank', heading: /^bank details$/, labels: { 'account name': 'p4_account_name', 'bank financial institution': 'p4_bank_financial_institution', bsb: 'p4_bsb', 'account number': 'p4_account_number', 'superannuation fund name': 'p4_superannuation_fund_name', 'super member number usi': 'p4_super_member_number_usi' },
    ticks: { 'tax file number declaration provided': { Yes: 'p4_tax_file_number_declaration_provided_', No: 'p4_tax_file_number_declaration_provided__2' } } },
  { id: 'licence', heading: /^driver s licence details$/, labels: { 'licence number': 'p4_licence_number', 'state territory of issue': 'p4_state_territory_of_issue', 'licence class': 'p4_licence_class', 'expiry date': 'p4_expiry_date' },
    ticks: { 'copy of driver s licence': { Attached: 'p4_copy_of_driver_s_licence_front_and_ba', 'To follow': 'p4_copy_of_driver_s_licence_front_and_ba_2' } } },
  { id: 'identity', heading: /^working rights and identity verification$/, labels: { 'passport number': 'p4_passport_number', 'country of issue': 'p4_country_of_issue', 'passport expiry date': 'p4_passport_expiry_date', 'visa grant number vevo check': 'p4_visa_grant_number_vevo_check_if_appli', 'other identity document': 'p4_other_identity_document_e_g_birth_cer' },
    ticks: { 'passport photo page attached': { Attached: 'p4_passport_photo_page_attached_required' } } },
  { id: 'ahpra', heading: /^ahpra registration details$/, labels: { 'ahpra registration number': 'p5_ahpra_registration_number', 'profession division': 'p5_profession_division', 'registration type': 'p5_registration_type', 'registration expiry date': 'p5_registration_expiry_date', 'if yes please provide details': 'p5_if_yes_please_provide_details' },
    ticks: { 'conditions or undertakings on registration': { Yes: 'p5_conditions_or_undertakings_on_registr', No: 'p5_conditions_or_undertakings_on_registr_2' }, 'copy of ahpra registration certificate': { Attached: 'p5_copy_of_ahpra_registration_certificat', 'To follow': 'p5_copy_of_ahpra_registration_certificat_2' } } },
  { id: 'first_aid', heading: /^first aid and cpr certification$/, labels: { 'first aid certificate number': 'p5_first_aid_certificate_number', 'training provider': 'p5_training_provider', 'first aid expiry date': 'p5_first_aid_expiry_date', 'cpr expiry date': 'p5_cpr_expiry_date' },
    ticks: { 'first aid cpr required for this role': { Yes: 'p5_first_aid_cpr_required_for_this_role_', No: 'p5_first_aid_cpr_required_for_this_role__2' }, 'copy of first aid cpr certificate': { Attached: 'p5_copy_of_first_aid_cpr_certificate_att', 'To follow': 'p5_copy_of_first_aid_cpr_certificate_att_2' } } },
  { id: 'ndis', heading: /^ndis worker screening check$/, labels: { 'ndis worker screening check number': 'p5_ndis_worker_screening_check_number', 'state territory of issue': 'p5_state_territory_of_issue', 'date of issue': 'p5_date_of_issue', 'expiry date': 'p5_expiry_date' },
    ticks: { 'clearance status': { Cleared: 'p5_clearance_status_cleared', 'Application in progress': 'p5_clearance_status_application' }, 'linked to opal therapy': { Yes: 'p5_linked_to_opal_therapy_in_the_ndis_wo', No: 'p5_linked_to_opal_therapy_in_the_ndis_wo_2' }, 'copy of ndis worker screening clearance': { Attached: 'p5_copy_of_ndis_worker_screening_clearan', 'To follow': 'p5_copy_of_ndis_worker_screening_clearan_2' } } },
  { id: 'wwcc', heading: /^working with children check/, labels: { 'wwcc number': 'p6_wwcc_number', 'state territory of issue': 'p6_state_territory_of_issue', 'expiry date': 'p6_expiry_date' },
    ticks: { 'clearance type': { Employee: 'p6_clearance_type_employee', Volunteer: 'p6_clearance_type_volunteer' }, 'copy of wwcc clearance': { Attached: 'p6_copy_of_wwcc_clearance_attached_attac', 'To follow': 'p6_copy_of_wwcc_clearance_attached_to' } } },
  { id: 'police', heading: /^national police check$/, labels: { 'date of issue': 'p6_date_of_issue', 'issuing body provider': 'p6_issuing_body_provider', 'certificate reference number': 'p6_certificate_reference_number', 'if no date applied': 'p6_if_no_date_applied', 'if yes please provide details': 'p6_if_yes_please_provide_details' },
    ticks: { 'police check completed': { Yes: 'p6_police_check_completed_yes', No: 'p6_police_check_completed_no' }, 'disclosable court outcomes recorded': { Yes: 'p6_disclosable_court_outcomes_recorded_y', No: 'p6_disclosable_court_outcomes_recorded_n' }, 'copy of police check certificate': { Attached: 'p6_copy_of_police_check_certificate_atta', 'To follow': 'p6_copy_of_police_check_certificate_atta_2' } } },
  { id: 'declaration', heading: /^employee declaration$/, labels: { signature: 'p6_signature', date: 'p6_date' } },
];

/** The longest label of the section that the text starts with → [field name, the rest of the text]. */
function splitLabel(section, text) {
  const key = lk(text);
  const hit = Object.keys(section.labels || {}).sort((a, b) => b.length - a.length).find((l) => key === l || key.startsWith(`${l} `));
  if (!hit) return null;
  // Skip the label's own words in the original text, then any "(…)" aside, "?" and ":".
  let rest = text; for (const word of hit.split(' ')) { const i = lk(rest.slice(0, 80)).indexOf(word); if (i < 0) break; rest = rest.replace(new RegExp(`^.*?${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), ''); }
  rest = rest.replace(/^\s*(\([^)]*\))?\s*[?:]?\s*/, '');
  return [section.labels[hit], rest];
}

function tickGroup(section, text) {
  const key = lk(text);
  const q = Object.keys(section.ticks || {}).find((question) => key.startsWith(question));
  return q ? section.ticks[q] : null;
}

function readTicks(boxes, text, raw) {
  for (const [answer, name] of Object.entries(boxes)) {
    const on = new RegExp(`${TICKED}\\s*${answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z-])`, 'i').test(text);
    if (on || !raw.has(name)) raw.set(name, { value: '', checked: on });
  }
}

/** A blank after a prompt inside a cell: "Date of Completion: 02/09/2026". */
function inlineBlanks(section, text, raw) {
  for (const [label, name] of Object.entries(section.labels || {})) {
    const words = label.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^A-Za-z0-9]+');
    const m = text.match(new RegExp(`${words}\\s*:\\s*([^☐☒☑\\n]+)`, 'i'));
    if (m && !BLANK.test(m[1]) && !raw.has(name)) raw.set(name, { value: norm(m[1]) });
  }
}

/** The form as a sequence of { heading } | { label, value } | { para } entries. */
async function nedEntriesFromDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const xml = (await zip.file('word/document.xml').async('string')).replace(/^﻿/, '');
  const doc = new DOMParser({ onError() {} }).parseFromString(xml, 'text/xml');
  const text = (n) => { let s = ''; const w = (e) => { if (e.nodeName === 'w:t') s += e.textContent; else if (e.nodeName === 'w:p' && s) s += '\n'; for (let c = e.firstChild; c; c = c.nextSibling) w(c); }; w(n); return s.trim(); };
  const out = [];
  const body = doc.getElementsByTagName('w:body')[0];
  for (let n = body && body.firstChild; n; n = n.nextSibling) {
    if (n.nodeName === 'w:p') { const t = norm(text(n)); if (t) out.push({ para: t }); continue; }
    if (n.nodeName !== 'w:tbl') continue;
    const rows = Array.from(n.getElementsByTagName('w:tr')).map((tr) => Array.from(tr.getElementsByTagName('w:tc')).map((tc) => norm(text(tc))));
    if (rows.every((r) => r.length === 1)) out.push({ question: rows[0][0], answer: rows.slice(2).map((r) => r[0]).filter(Boolean).join(' ') });
    else for (const r of rows) out.push({ label: r[0], value: r.slice(1).join(' ') });
  }
  return out;
}

function nedEntriesFromText(text) {
  return text.split(/\n+/).map(norm).filter(Boolean).map((line) => ({ line }));
}

function readNed(entries, source) {
  const raw = new Map();
  let section = NED_SECTIONS[0];
  const sectionFor = (t) => NED_SECTIONS.find((s) => s.heading.test(lk(t)));
  const questions = NED_SECTIONS.flatMap((s) => s.questions || []);
  for (const e of entries) {
    const head = sectionFor(e.para || e.line || '');
    if (head) { section = head; continue; }
    if (e.question !== undefined) { const q = questions.find(([re]) => re.test(lk(e.question))); if (q) raw.set(q[1], { value: e.answer }); continue; }
    const whole = e.label !== undefined ? `${e.label} ${e.value}` : (e.para || e.line);
    // "I, <name> consent to this information …"
    const decl = whole.match(/^I,?\s+(.+?)\s+consent to this information/i);
    if (decl) { if (!BLANK.test(decl[1])) raw.set('p6_i', { value: norm(decl[1]) }); continue; }
    const boxes = tickGroup(section, whole);
    if (boxes) { readTicks(boxes, whole, raw); inlineBlanks(section, whole, raw); continue; }
    const split = e.label !== undefined ? (splitLabel(section, e.label) ? [splitLabel(section, e.label)[0], e.value] : null) : splitLabel(section, whole);
    if (split && !raw.has(split[0])) raw.set(split[0], { value: BLANK.test(split[1]) ? '' : norm(split[1]) });
  }
  // O and 0 are alike on a scan; the number's own pattern says which is which.
  const number = source === 'ocr' && raw.get('p5_ahpra_registration_number');
  if (number) number.value = shape('ahpra_registration_number', number.value) || number.value;
  const spec = SPECS.NEW_EMPLOYEE_DETAILS;
  // A tick drawn by hand does not survive OCR, and in Word people type an X as
  // often as they change the glyph: a completed dependent field implies its box.
  for (const f of spec.fields) {
    if (!f.when || f.group) continue;
    const dependent = raw.get(f.name);
    // …unless the question was answered outright: a box the employee ticked is never overruled.
    const group = spec.fields.find((g) => g.group && Object.keys(g.boxes).includes(f.when));
    const answered = group && Object.keys(group.boxes).some((name) => (raw.get(name) || {}).checked);
    if (dependent && norm(dependent.value) && !answered) raw.set(f.when, { value: '', checked: true, inferred: true });
  }
  const r = applyRules(spec, raw, {});
  // From running text the tick boxes and free-text answers cannot be located
  // reliably: only what feeds the profile, and the signature, is reported on.
  const exact = source === 'word';
  const keyed = new Set(spec.fields.filter((f) => f.key || f.kind === 'signature').map((f) => f.label));
  const issues = exact ? r.issues : r.issues.filter((i) => [...keyed].some((label) => i.message.startsWith(label)));
  const candidates = candidatesFrom(r.values, r.extras, null).map((c) => (source === 'ocr' ? { ...c, confidence: 'medium' } : c));
  return { kind: 'new_employee_details', signed: r.signed, candidates, check: { status: issues.length ? 'attention' : 'ok', method: source === 'ocr' ? 'ocr' : source === 'word' ? 'docx' : 'text', kind: 'new_employee_details', fields: exact ? r.fields : r.fields.filter((f) => keyed.has(f.label)), issues, checkedAt: stamp() } };
}

// ═════════════════════════════════════════════════════════════════════════════
//  CONTRACT — a letter in prose; its terms are read from its sentences
// ═════════════════════════════════════════════════════════════════════════════

/**
 * The signing block of a PDF, read by where things sit on the page. A signed
 * copy has its signature drawn or pasted on and its date typed on afterwards,
 * so neither is on the label's own line in the text: each row's cell is the
 * space beside its label, half way to the rows above and below.
 *
 *   → { cell(label) → text, ink } or null when the page has no such block
 */
function signingBlock({ items, marks }, heading) {
  for (let n = 0; n < items.length; n += 1) {
    const extra = (marks && marks[n]) || { marks: [], notes: [] };
    const words = [...items[n], ...extra.notes];
    const title = linesOf([items[n]])[0].find((l) => heading.test(l.text));
    if (!title) continue;
    const sig = items[n].filter((w) => w.y < title.y && /^\s*signature\b/i.test(w.str)).sort((a, b) => b.y - a.y)[0];
    if (!sig) continue;
    // One label a row, down the label column.
    const column = items[n].filter((w) => w.y < title.y - 2 && Math.abs(w.x - sig.x) <= 6).sort((a, b) => b.y - a.y);
    const inRow = (label, box) => {
      const i = column.indexOf(label);
      const top = i > 0 ? (column[i - 1].y + label.y) / 2 : label.y + 25;
      const bottom = i < column.length - 1 ? Math.max((column[i + 1].y + label.y) / 2, label.y - 40) : label.y - 25;
      const mid = box.y + (box.h || 0) / 2;
      return box.x + (box.w || 0) / 2 > label.x + label.w && mid <= top + 4 && mid >= bottom - 4;
    };
    return {
      cell: (re) => { const label = column.find((w) => re.test(w.str.trim())); return label ? norm(words.filter((w) => !column.includes(w) && inRow(label, w)).sort((a, b) => b.y - a.y || a.x - b.x).map((w) => w.str).join(' ')) : ''; },
      ink: !!marks && extra.marks.some((m) => m.w >= 15 && m.h >= 5 && m.w <= 420 && m.h <= 200 && inRow(sig, m)),
    };
  }
  return null;
}
/** A signature drawn above its printed label ("Signature of Employee" under a line). */
function inkAbove({ items, marks }, label) {
  return !!marks && items.some((words, n) => {
    const l = linesOf([words])[0].find((x) => label.test(x.text));
    return !!l && marks[n].marks.some((m) => m.w >= 15 && m.h >= 5 && m.w <= 420 && m.h <= 200 && m.x + m.w / 2 > l.x - 20 && m.x + m.w / 2 < l.x + 320 && m.y + m.h / 2 > l.y && m.y + m.h / 2 < l.y + 75);
  });
}
const DRAWN = 'drawn on the page';

function readContract(text, source, layout = null) {
  /** The shared ending: which fields this layout carries, and what an absent signature means. */
  const finish = (values, { ignore = [], notes = [] } = {}) => {
    const spec = SPECS.CONTRACT;
    const r = applyRules(spec, new Map(Object.entries(values).map(([k, v]) => [k, { value: v }])), {});
    let issues = r.issues.filter((i) => !ignore.some((re) => re.test(i.message)));
    let signed = r.signed;
    // Pen on paper is not print: a scan can show a signature the reading cannot see.
    if (signed === 'missing' && source === 'ocr') {
      signed = 'unknown';
      issues = issues.filter((i) => i.code !== 'unsigned').concat({ code: 'signature_by_eye', message: 'This is a scan: look for the signature yourself' });
    }
    if (signed === 'missing' && layout && !layout.marks) {
      signed = 'unknown';
      issues = issues.filter((i) => i.code !== 'unsigned').concat({ code: 'signature_by_eye', message: 'The signature could not be checked: look for it yourself' });
    }
    const candidates = candidatesFrom(r.values, r.extras, null).map((c) => (source === 'ocr' ? { ...c, confidence: 'medium' } : c));
    const fields = r.fields.filter((f) => spec.fields.some((e) => e.label === f.label && e.name in values) && !ignore.some((re) => !f.filled && re.test(`${f.label} is blank`)));
    return { kind: 'contract', signed, candidates, check: { status: issues.length ? 'attention' : 'ok', method: source === 'ocr' ? 'ocr' : source === 'word' ? 'docx' : 'text', kind: 'contract', fields, issues, ...(notes.length ? { notes } : {}), checkedAt: stamp() } };
  };

  const flat = text.replace(/[ \t]+/g, ' ');
  const lines = flat.split(/\n+/).map(norm).filter(Boolean);
  const pick = (re) => { const m = flat.match(re); return m && !BLANK.test(m[1]) && !/^\[/.test(m[1].trim()) ? norm(m[1]) : ''; };
  const before = (re) => { const i = lines.findIndex((l) => re.test(l)); const v = i > 0 ? lines[i - 1] : ''; return BLANK.test(v) ? '' : v.replace(/\s*\((?:signed|e-?signed)[^)]*\)\s*$/i, ''); };
  const dateLine = (() => { const i = lines.findIndex((l) => /^full name of signatory$/i.test(l)); const l = i >= 0 ? (lines.slice(i + 1, i + 3).find((x) => /^date\b/i.test(x)) || '') : ''; return norm(l.replace(/^date\s*:?\s*/i, '')); })();
  const party = flat.match(/\n\s*([A-Z][A-Za-z'’ .\-]{2,80}?),\s+residing at\s+([^\n]+?)\.?\s*\n/);
  const term = pick(/employment is\s+((?:a\s+)?(?:fixed[- ]term|indefinite|ongoing|permanent)[^.\n]*)/i);
  const basis = (flat.match(/\b(full[- ]time|part[- ]time|casual)\b/i) || [])[1] || '';
  // The composed contract (onboarding-contract-docx): a particulars table, and an acceptance table the employee completes.
  const row = (label) => pick(new RegExp(`^${label}\\s*:?[ \\t]+(.+)$`, 'im'));
  const acceptance = lines.slice(Math.max(0, lines.findIndex((l) => /^to be completed by\b/i.test(l))));
  const accepted = (label) => { const l = acceptance.find((x) => new RegExp(`^${label}\\b`, 'i').test(x)) || ''; const v = norm(l.replace(new RegExp(`^${label}\\s*:?`, 'i'), '')); return BLANK.test(v) ? '' : v.replace(/\s*\((?:signed|e-?signed)[^)]*\)\s*$/i, ''); };
  if (/^commencement date\b/im.test(flat) && /^to be completed by\b/im.test(flat)) {
    const block = layout && signingBlock(layout, /^to be completed by\b/i);
    return finish({
      commencement_date: (row('Commencement Date').match(/^\d[^(]{4,30}/) || [''])[0].trim(), employee_full_name: accepted('Full Name'), employment_type: row('Employment Type'), workplace_address: row('Work Location'),
      annual_salary_aud: (row('Annual Salary').match(/\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/) || [])[1] || '', standard_hours: (row('Ordinary Hours of Work').match(/^(\d{1,2}(?:\.\d+)?)/) || [])[1] || '',
      employee_signature: accepted('Signature') || (block && block.ink ? DRAWN : ''), signatory_full_name: accepted('Full Name'), signature_date: accepted('Date') || (block ? block.cell(/^date\b/i) : ''),
      // This contract carries no home address, and an hourly engagement no annual salary: neither is a blank the employee left.
    }, { ignore: [/^Employee address/, ...(/^hourly rate\b/im.test(flat) ? [/^Annual salary is blank/] : [])] });
  }

  // The practice's own employment contract: a parties table, numbered clauses, an execution page and a remuneration schedule.
  if (/^signed by the employee\b/im.test(flat)) {
    const heading = /^signed by the employee\b/i;
    const block = layout && signingBlock(layout, heading);
    const own = lines.slice(lines.findIndex((l) => heading.test(l)) + 1);
    const signing = (re) => {
      const l = own.slice(0, 8).find((x) => re.test(x)) || ''; const v = norm(l.replace(re, '').replace(/^\s*:/, ''));
      return (block && block.cell(re)) || (BLANK.test(v) ? '' : v.replace(/\s*\((?:signed|e-?signed)[^)]*\)\s*$/i, ''));
    };
    // A clause runs over several lines; words split by the page's own spacing ("full - time") are closed up.
    const clause = (label) => norm(((flat.match(new RegExp(`(?:^|\\n)\\s*(?:\\([a-z]+\\)\\s*)?${label}\\s*:?\\s*([\\s\\S]+?)\\.(?=\\s*(?:\\n|$)|\\s+[A-Z])`, 'i')) || [])[1] || '')).replace(/(\w) - (\w)/g, '$1-$2');
    const starts = clause('Commencement Date\\s*:');
    const fixed = (starts.match(/^(?:on\s+)?(\d{1,2}[^,;(]{4,30})/i) || [])[1] || '';
    const conditional = !!starts && !fixed && !BLANK.test(starts) && !/^\[/.test(starts);
    return finish({
      commencement_date: fixed.trim(), employee_full_name: norm((flat.match(/^\s*Employee\s+(.+?)\s*\(\s*the\s+Employee\s*\)/im) || [])[1] || ''),
      employment_type: clause('Employment type\\s*:'), workplace_address: clause('Location of work\\s*:').replace(/\s*\(see clause[^)]*\)/i, ''),
      annual_salary_aud: (row('Annual Salary').match(/\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/) || [])[1] || '', standard_hours: (flat.match(/ordinary hours\s*:?\s*(\d{1,2}(?:\.\d+)?)\s*hours/i) || flat.match(/(\d{1,2}(?:\.\d+)?)\s+ordinary hours per week/i) || [])[1] || '',
      employee_signature: signing(/^signature\b/i) || (block && block.ink ? DRAWN : ''), signatory_full_name: signing(/^full name\b/i), signature_date: signing(/^date\b/i),
    }, { ignore: [/^Employee address/, ...(conditional ? [/^Commencement date is blank/] : [])], notes: conditional ? ['The start date depends on conditions in the contract, so there is no date to read. Enter it when it is confirmed.'] : [] });
  }

  // Not one of the contracts the portal knows. Saying every detail is blank would be wrong: it was never found, not left empty.
  if (!/^signature of employee$/im.test(flat) && !party && !/this employment contract is made/i.test(flat)) {
    return { kind: 'contract', signed: 'unknown', candidates: [], check: { status: 'attention', method: source === 'ocr' ? 'ocr' : source === 'word' ? 'docx' : 'text', kind: 'contract', fields: [], issues: [{ code: 'unknown_layout', message: 'The portal does not know this contract\'s layout, so nothing was read from it. Check the details and signature yourself' }], checkedAt: stamp() } };
  }

  return finish({
    commencement_date: pick(/will commence on\s+(\d[^.\n]{4,30})/i), employee_full_name: party ? norm(party[1]) : '', employee_address: party ? norm(party[2]) : '',
    employment_type: /fixed/i.test(term) ? term : basis, workplace_address: pick(/based at\s+(.+?)\s+or any other location/i),
    annual_salary_aud: pick(/gross annual salary of\s+(?:AUD)?\s*\$?\s*([\d][\d,]*(?:\.\d{1,2})?)/i), standard_hours: pick(/standard working hours of\s+(\d{1,2}(?:\.\d+)?)/i),
    employee_signature: before(/^signature of employee$/i) || (layout && inkAbove(layout, /^signature of employee$/i) ? DRAWN : ''), signatory_full_name: before(/^full name of signatory$/i), signature_date: dateLine,
    // The prose contract never states full-time or part-time: that comes from the offer, not from here.
  }, { ignore: [/^Employment type/] });
}

// ═════════════════════════════════════════════════════════════════════════════
//  THE ENTRY POINT
// ═════════════════════════════════════════════════════════════════════════════

/** Where a PDF's words and drawn marks sit. Marks that cannot be read leave the signature to be seen by a person. */
async function layoutOf(buffer) {
  const quality = require('./resource-file-quality');
  const items = await quality.pdfPageItems(buffer).catch(() => null);
  return items ? { items, marks: await quality.pdfPageMarks(buffer).catch(() => null) } : null;
}

async function readDocument({ buffer, mime, kindHint = null }) {
  const type = String(mime || '').toLowerCase();
  const form = await formReader.readReturnedDocument({ buffer, mime: type }).catch(() => null);
  // The fillable PDF, read field by field, is the best reading there is. A form
  // recognised but with no text on it (a scan) falls through to OCR below.
  if (form && form.check.status !== 'unreadable') return { text: { source: form.check.method === 'pdf_form' ? 'form_fields' : 'text_layer', confidence: null, chars: null, pageCount: null, truncated: false }, reading: form };

  const text = await textOf({ buffer, mime: type });
  const meta = { source: text.source, confidence: text.confidence, chars: text.chars, pageCount: text.pageCount, truncated: text.truncated };
  if (text.source === 'none') return { text: meta, reading: null };
  const body = text.pages.join('\n');
  const kind = kindOf(body, kindHint);

  let reading = null;
  if (kind === 'new_employee_details') reading = readNed(type === DOCX_MIME ? await nedEntriesFromDocx(buffer) : nedEntriesFromText(body), text.source);
  else if (kind === 'contract') reading = readContract(type === DOCX_MIME ? (await nedEntriesFromDocx(buffer)).map((e) => e.para || `${e.label || e.question || ''} ${e.value || e.answer || ''}`).join('\n') : body, text.source, type === 'application/pdf' && text.source === 'text_layer' ? await layoutOf(buffer) : null);
  else if (kind === 'super_choice') reading = text.items ? formReader.readPositioned(SPECS.SUPER_CHOICE, text.source === 'ocr' ? inPoints(text.items) : text.items, { scan: text.source === 'ocr' }) : null;
  else if (kind) reading = readCertificate(kind, body, text.source, text.items);
  // The file's name can mislead ("Registration.pdf" is an AHPRA certificate here, not a car's): what the page says it is gets a turn.
  if (!reading && !['contract', 'new_employee_details', 'super_choice'].includes(kind)) {
    const printed = kindOf(body, null);
    if (printed && printed !== kind && CERTIFICATE_RULES[printed]) reading = readCertificate(printed, body, text.source, text.items);
  }
  if (reading) { reading.check.textSource = text.source; if (text.confidence != null) reading.check.ocrConfidence = text.confidence; }
  // Recognised by its own heading, though none of its details could be read (a first aid card, say): what it is still
  // helps place it. Only the heading counts: a CV that mentions AHPRA further down is not a registration certificate.
  const heading = reading ? null : KIND_BY_TEXT.find(([re]) => re.test(body.slice(0, 160)));
  return heading && CERTIFICATE_RULES[heading[1]] ? { text: meta, reading, headed: heading[1] } : { text: meta, reading };
}

/** Words read from a picture are placed in its pixels; the form's own distances are in points on an A4 page. */
function inPoints(pages) {
  return pages.map((words) => {
    if (!words.length) return words;
    const left = Math.min(...words.map((w) => w.x)); const right = Math.max(...words.map((w) => w.x + w.w));
    const k = 595 / Math.max(1, left + right); // equal margins: the two add up to the page's width
    return words.map((w) => ({ ...w, x: w.x * k, y: w.y * k, w: w.w * k, h: w.h * k }));
  });
}

module.exports = { readDocument, _internals: { inPoints, kindOf, readCertificate, readNed, readContract, nedEntriesFromDocx, nedEntriesFromText, labelledValue } };
