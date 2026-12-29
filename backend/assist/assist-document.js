'use strict';

/**
 * OPAL ASSIST DOCUMENTS — rephrased writing as an editable document.
 *
 * A chat reply is prose in a bubble. A REPHRASE (an email, a letter, a report
 * paragraph, a case note) is something the practitioner keeps: it opens as a
 * small document they can edit, format and re-prompt piece by piece. The model
 * is asked for that document as JSON, so the layout is the page's, not the
 * model's — headings, paragraphs and dot points with an optional bold lead-in
 * ("Session setup: …"), the way Splose lays a note out.
 *
 *   document — any rephrase: whatever headings the text needs (often none)
 *   casenote — always exactly three sections: Identify · Session details · Plan
 *   auto     — the model decides from the request: a plain chat answer, or one
 *              of the two documents (its JSON then carries "kind")
 *
 * Shape: { kind, title|null, blocks: [
 *   { t:'h'|'p'|'li', text, lead?, level?, num? } | { t:'table', rows:[[cell]] }] }
 * (frontend/current/assist-format.js has the same shape in full and lays it out.)
 * Text carries the conversation's tokens ([CLIENT_1]) — never a name — and the
 * routes guard every block like any other message. Pure: no I/O.
 */

const { readReport } = require('./report-kinds');
const layout = require('../../frontend/current/assist-format.js');

const FORMATS = Object.freeze({ document: 'document', casenote: 'casenote', auto: 'auto' });
const CASE_NOTE_HEADINGS = Object.freeze(['Identify', 'Session details', 'Plan']);
const MAX_BLOCKS = 80;
const MAX_BLOCK_CHARS = 3000;
const MAX_TOTAL_CHARS = 20000;
const MAX_TITLE_CHARS = 120;
const MAX_ROWS = 40;
const MAX_CELL_CHARS = 600;

const SHAPE = 'Reply with ONLY one JSON object, no prose before or after it and no code fence:\n'
  + '{"title": "short title or null", "blocks": [{"t": "h", "text": "Heading"}, {"t": "p", "text": "A paragraph."}, {"t": "li", "lead": "Optional bold label", "text": "A dot point."}, {"t": "table", "rows": [["Heading", "Heading"], ["Cell", "Cell"]]}]}\n'
  + '"t" is "h" (heading), "p" (paragraph), "li" (dot point) or "table" (first row is the headings). "lead" is optional, only on dot points, a two-to-four word label without its colon. '
  + 'On "li" you may add "num": true for steps in order, and "level": 1 or 2 to indent a point under the one before it. On "h", "level": 2 is a smaller heading. '
  + 'Inside text, **two asterisks** make a few important words bold; use it sparingly. No other Markdown: no hashes, dashes or pipes for formatting — the page does the layout. Keep every token such as [CLIENT_1] exactly as written.';

const CASE_NOTE_RULES = `Use EXACTLY three headings, in this order and with these words: ${CASE_NOTE_HEADINGS.map((h) => `"${h}"`).join(', ')}. `
  + 'Identify: one short paragraph — the date, where the session happened, who was present and their roles (participant, OT, support workers, family). '
  + 'Session details: dot points in the order things happened, each starting with a short bold "lead" where it helps (for example "Session setup", "Session course", "Response", "Outcome"); '
  + 'separate what was reported from what was observed. No tables. Plan: dot points for next steps and recommendations from the notes only. '
  + 'Write in the third person ("the OT"), past tense, objective, person-centred Australian English. Keep every fact, observation, quote, score and date; add nothing that is not in the notes. '
  + 'If the notes do not say something a section needs, write a short [square-bracket note] for the practitioner in that place rather than inventing it.';
const DOCUMENT_RULES = 'Return only the finished text as a document: paragraphs for prose, dot points only where the original or the task calls for a list, headings only if the piece genuinely has sections, '
  + 'a table only when the task asks for one or the content compares several things across the same headings. '
  + 'For an email, put the greeting, body paragraphs and sign-off as separate paragraphs. No commentary about what you changed.';

function formatInstruction(format) {
  if (format === FORMATS.casenote) {
    return 'THIS REPLY IS A CASE NOTE DOCUMENT\nThe staff member wants a case note written or rewritten. It overrides the FORMAT rule above. ' + CASE_NOTE_RULES + '\n' + SHAPE;
  }
  if (format === FORMATS.auto) {
    return 'CHOOSE THE SHAPE OF YOUR REPLY\nDecide from what the staff member asks:\n'
      + '1. They want a CASE NOTE (session note, progress note, clinical note) written, rewritten, tidied or reformatted, or the message pastes rough session notes (who was seen, what was done, what was said) without saying what they want: reply with ONLY a JSON document whose "kind" is "casenote". ' + CASE_NOTE_RULES + '\n'
      + '2. They want any other piece of WRITING produced or changed (rephrase, rewrite, reword, shorten, expand, tidy, proofread or draft an email, letter, report section, summary, paragraph or similar): reply with ONLY a JSON document whose "kind" is "document". ' + DOCUMENT_RULES + '\n'
      + '3. Anything else (a question, an explanation, advice, a plan, ideas, conversation): reply normally, following the FORMAT rule above. Never wrap an ordinary answer in JSON.\n'
      + 'A JSON reply overrides the FORMAT rule and must start with "{" as its very first character. '
      + SHAPE.replace('{"title"', '{"kind": "casenote" or "document", "title"');
  }
  return 'THIS REPLY IS A DOCUMENT\nThe staff member wants writing rephrased, rewritten or drafted — an email, a letter, a report section or similar. It overrides the FORMAT rule above. ' + DOCUMENT_RULES + '\n' + SHAPE;
}

/** Added when a message reads as session notes (session-notes.js). */
const SESSION_NOTES_CUE = 'THIS MESSAGE READS LIKE SESSION NOTES\nUnless it clearly asks for something else, reply with the CASE NOTE document (shape 1), under Identify, Session details and Plan. '
  + 'Do not ask first, and do not answer in chat.';

const clean = (s, max) => String(s == null ? '' : s).replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim().slice(0, max);
const canonicalHeading = (s) => {
  const k = String(s || '').trim().replace(/[:：]\s*$/, '').toLowerCase();
  return CASE_NOTE_HEADINGS.find((h) => h.toLowerCase() === k) || null;
};

const wholeLevel = (n) => (Number.isInteger(n) && n > 0 ? Math.min(n, layout.MAX_LEVEL) : 0);

/** Rows of text, all the same width. A blank row stays (it may be there to write in); a table of nothing goes. null when it is not a table. */
function readTable(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) return null;
  if (!rows.every((r) => Array.isArray(r) && r.length <= layout.MAX_COLS && r.every((c) => c == null || ['string', 'number'].includes(typeof c)))) return null;
  const kept = rows.map((r) => r.map((c) => clean(c, MAX_CELL_CHARS)));
  return kept.flat().some(Boolean) ? layout.tidyTable({ t: 'table', rows: kept }) : { t: 'table', rows: [] };
}

/**
 * Normalise and check a document (from the model, or edited in the page).
 * @returns {{ ok: true, doc } | { ok: false, reason }}
 */
function validateDocument(input, format) {
  const kind = format === FORMATS.casenote ? FORMATS.casenote : FORMATS.document;
  if (!input || typeof input !== 'object' || !Array.isArray(input.blocks)) return { ok: false, reason: 'no_blocks' };
  if (!input.blocks.length || input.blocks.length > MAX_BLOCKS) return { ok: false, reason: 'block_count' };
  let total = 0;
  const blocks = [];
  for (const b of input.blocks) {
    if (!b || typeof b !== 'object' || !['h', 'p', 'li', 'table'].includes(b.t)) return { ok: false, reason: 'block_type' };
    if (b.t === 'table') {
      // A case note is pasted into Splose, which has no tables.
      if (kind === FORMATS.casenote) return { ok: false, reason: 'casenote_table' };
      const table = readTable(b.rows);
      if (!table) return { ok: false, reason: 'block_type' };
      if (!table.rows.length) continue;
      total += table.rows.flat().join('').length;
      blocks.push(table);
      continue;
    }
    let text = clean(b.text, MAX_BLOCK_CHARS);
    let lead = b.t === 'li' && b.lead ? clean(b.lead, 60).replace(/[:：]\s*$/, '') : '';
    // "**Label:** words" is a point with a label, however it was written.
    const label = b.t === 'li' && !lead && /^\*\*([^*\n]{1,60}?)(?::\*\*|\*\*:)\s*/.exec(text);
    if (label) { lead = label[1].trim(); text = text.slice(label[0].length); }
    if (!text && !lead) continue;
    total += text.length + lead.length;
    const block = lead ? { t: b.t, lead, text } : { t: b.t, text };
    const prev = blocks[blocks.length - 1];
    if (b.t === 'li') {
      // A point sits at most one step in from the one before it.
      const level = Math.min(wholeLevel(b.level), prev && prev.t === 'li' ? (prev.level || 0) + 1 : 0);
      if (level) block.level = level;
      if (b.num === true) block.num = true;
    } else if (b.t === 'h' && wholeLevel(b.level) === 2) block.level = 2;
    blocks.push(block);
  }
  if (!blocks.length) return { ok: false, reason: 'empty' };
  if (total > MAX_TOTAL_CHARS) return { ok: false, reason: 'too_long' };
  if (kind === FORMATS.casenote) {
    const heads = blocks.filter((b) => b.t === 'h');
    if (heads.length !== CASE_NOTE_HEADINGS.length) return { ok: false, reason: 'casenote_headings' };
    for (let i = 0; i < heads.length; i++) {
      if (canonicalHeading(heads[i].text) !== CASE_NOTE_HEADINGS[i]) return { ok: false, reason: 'casenote_headings' };
      heads[i].text = CASE_NOTE_HEADINGS[i];
    }
    if (blocks[0].t !== 'h') return { ok: false, reason: 'casenote_starts_with_text' };
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].t === 'h' && (i === blocks.length - 1 || blocks[i + 1].t === 'h')) return { ok: false, reason: 'casenote_empty_section' };
    }
  }
  const title = input.title ? clean(input.title, MAX_TITLE_CHARS) || null : null;
  const doc = { kind, title, blocks };
  // A Report builder document keeps its kind through edits (assist/report-kinds.js).
  const report = input.report ? readReport(input.report) : null;
  if (report && kind === FORMATS.document) doc.report = report;
  return { ok: true, doc };
}

/** Pull the JSON object out of a model reply and validate it. */
function parseDocument(text, format) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, reason: 'not_json' };
  let raw;
  try { raw = JSON.parse(m[0]); } catch (_) { return { ok: false, reason: 'not_json' }; }
  // In auto mode the model says which document it chose.
  const kind = format === FORMATS.auto ? (raw && raw.kind === FORMATS.casenote ? FORMATS.casenote : FORMATS.document) : format;
  const r = validateDocument(raw, kind);
  return r.ok ? r : { ...r, kind };
}

/** Does a reply begin like a JSON document (or a fenced one)? Decided from its first characters: chat streams, a document is collected. */
function looksLikeDocument(start) {
  const s = String(start || '').trimStart();
  return s.startsWith('{') || s.startsWith('```');
}

/** Plain text of a document — for the model's history and for search/audit sizes. A table keeps its columns. */
function documentToText(doc) {
  if (!doc || !Array.isArray(doc.blocks)) return '';
  const plain = layout.plainBlocks(doc.blocks);
  return doc.blocks.map((b, i) => {
    if (b.t === 'h') return `${plain[i].text}:`;
    if (b.t === 'table') return b.rows.map((r) => `| ${r.map((c) => layout.strip(c)).join(' | ')} |`).join('\n');
    return plain[i].text;
  }).join('\n');
}

/**
 * Every piece of text in a document, for the send-path guard. Text carrying
 * marks is offered twice, with and without them: "Har**per**" is still a name.
 */
function documentStrings(doc) {
  const out = [];
  if (doc && doc.title) out.push(doc.title);
  (doc && doc.blocks ? doc.blocks : []).forEach((b) => {
    layout.blockStrings(b).filter(Boolean).forEach((s) => { out.push(s); const bare = layout.strip(s); if (bare !== s) out.push(bare); });
  });
  return out;
}

module.exports = {
  FORMATS, SESSION_NOTES_CUE, CASE_NOTE_HEADINGS, MAX_BLOCK_CHARS,
  formatInstruction, validateDocument, parseDocument, looksLikeDocument, documentToText, documentStrings,
};
