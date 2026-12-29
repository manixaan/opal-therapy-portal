'use strict';
/** Opal Assist formatting — one small set of marks, laid out the same everywhere, and never trusted as HTML. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { DOMParser } = require('@xmldom/xmldom');
const FRONT = path.join(__dirname, '../../frontend/current');
const F = require('../../frontend/current/assist-format.js');
const D = require('../../frontend/current/assist-doc.js');
const ex = require('../../frontend/current/assist-export.js');
const docs = require('../assist/assist-document');
const { renderBody } = require('../assist/email-draft');
const { toRichText, plainTextStream } = require('../assist/plain-text');
const { buildSystemPrompt } = require('../assist/assist-prompt');

const ANSWER = '## Morning plan\n\n**Goal:** *calm* start for [CLIENT_1]\n\n- **Dressing:** two choices\n  - shirt first\n    - laid out flat\n- Breakfast\n\n1. Visual timer\n2. One prompt\n\n| Task | Support |\n|---|---|\n| Shirt | **Verbal** prompt |\n| Shoes | |';
const DOC = { kind: 'document', title: 'Plan', blocks: [
  { t: 'h', text: 'Morning' },
  { t: 'h', text: 'Dressing', level: 2 },
  { t: 'p', text: 'A **calm** start for **[CLIENT_1]** with *two* choices.' },
  { t: 'li', lead: 'Shirt', text: 'laid out flat' },
  { t: 'li', text: '**First** then next', level: 1 },
  { t: 'li', text: 'Timer', num: true },
  { t: 'li', text: 'One prompt', num: true },
  { t: 'table', rows: [['Task', 'Support'], ['Shirt', '**Verbal** prompt'], ['Shoes', '']] },
  { t: 'p', text: 'Review soon.' },
] };

describe('a chat answer', () => {
  test('headings, bold, italic, three levels of points, steps and a table are laid out', () => {
    expect(F.toHtml(F.parse(ANSWER))).toBe('<h3>Morning plan</h3><p><strong>Goal:</strong> <em>calm</em> start for [CLIENT_1]</p>'
      + '<ul><li><strong>Dressing:</strong> two choices<ul><li>shirt first<ul><li>laid out flat</li></ul></li></ul></li><li>Breakfast</li></ul>'
      + '<ol><li>Visual timer</li><li>One prompt</li></ol>'
      + '<table><thead><tr><th>Task</th><th>Support</th></tr></thead><tbody><tr><td>Shirt</td><td><strong>Verbal</strong> prompt</td></tr><tr><td>Shoes</td><td></td></tr></tbody></table>');
  });
  test('nothing the model writes becomes markup, in any position', () => {
    const bad = '<img src=x onerror=alert(1)>';
    const html = F.answer(`## ${bad}\n**${bad}** *${bad}*\n- ${bad}\n1. ${bad}\n\n| ${bad} | b |\n|---|---|\n| ${bad} | c |`).html;
    expect(html).not.toMatch(/<img|<[^>]*onerror/);
    const seen = new JSDOM(html).window.document;
    expect(seen.querySelectorAll('img, script, a').length).toBe(0);
    expect(F.answer(bad, (t) => t.replace('x', '"><script>')).rich).not.toMatch(/<img|<script/);
  });
  test('ordinary writing is left alone: sums, ratings, codes, a mark not finished yet', () => {
    expect(F.toHtml(F.parse('3*4*5 = 60, rated 4* overall, file_name, 2024. A year'))).toBe('<p>3*4*5 = 60, rated 4* overall, file_name, 2024. A year</p>');
    expect(F.strip('still **writ')).toBe('still writ');
  });
  test('copied as plain words it still reads, and an offline case note gets its headings', () => {
    expect(F.answer(ANSWER).plain).toBe('Morning plan:\nGoal: calm start for [CLIENT_1]\n\n• Dressing: two choices\n  • shirt first\n    • laid out flat\n• Breakfast\n1. Visual timer\n2. One prompt\n\n• Shirt: Verbal prompt\n• Shoes');
    expect(F.answer('Identify:\nAt home.\n\nPlan:\n- Ring').html).toBe('<h3>Identify</h3><p>At home.</p><h3>Plan</h3><ul><li>Ring</li></ul>');
    expect(F.answer('| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |').plain).toBe('• A: 1; B: 2; C: 3');
  });
  test('a very long line of marks is read quickly', () => {
    const t = Date.now(); F.parse('**a '.repeat(4000)); F.parse('*a '.repeat(4000)); F.parse('| '.repeat(8000));
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe('what the server sends', () => {
  test('known marks stay; code, quotes, rules of code and links do not', () => {
    expect(toRichText('__Bold__ and _it_ `x` [guide](https://a.au/b)\n> said\n```js\ncode\n```')).toBe('**Bold** and *it* x guide (https://a.au/b)\nsaid\n\ncode\n');
    expect(toRichText('[CLIENT_1] and [NDIS_NUMBER_1] in file_name_here')).toBe('[CLIENT_1] and [NDIS_NUMBER_1] in file_name_here');
  });
  test('streamed in pieces it is the same answer', () => {
    const seen = []; const s = plainTextStream((x) => seen.push(x), toRichText);
    for (const c of ANSWER.match(/[\s\S]{1,3}/g)) s.push(c);
    s.flush();
    expect(seen.join('')).toBe(ANSWER);
  });
  test('only the web page is told it may format; panes and the phone paste text as typed', () => {
    expect(buildSystemPrompt({ surface: 'web' })).toContain('small set of marks');
    for (const surface of ['word', 'excel', 'outlook', 'mobile']) expect(buildSystemPrompt({ surface })).toContain('Write plain text only');
  });
});

describe('a document', () => {
  test('keeps levels, steps and tables; odd shapes are tidied or refused', () => {
    expect(docs.validateDocument(DOC, 'document').doc.blocks).toEqual(DOC.blocks);
    const r = docs.validateDocument({ blocks: [{ t: 'li', text: 'a', level: 2 }, { t: 'li', text: '**Lead:** b', level: 9 }, { t: 'table', rows: [['a', 'b'], ['', ''], ['c']] }] }, 'document');
    expect(r.doc.blocks).toEqual([{ t: 'li', text: 'a' }, { t: 'li', lead: 'Lead', text: 'b', level: 1 }, { t: 'table', rows: [['a', 'b'], ['', ''], ['c', '']] }]);
    for (const rows of [undefined, 'x', [['a', { b: 1 }]], [Array(9).fill('a')], Array(41).fill(['a'])]) expect(docs.validateDocument({ blocks: [{ t: 'table', rows }] }, 'document').ok).toBe(false);
  });
  test('a drafted case note has no table: Splose cannot take one', () => {
    const note = { blocks: [{ t: 'h', text: 'Identify' }, { t: 'p', text: 'a' }, { t: 'h', text: 'Session details' }, { t: 'table', rows: [['a']] }, { t: 'h', text: 'Plan' }, { t: 'p', text: 'b' }] };
    expect(docs.validateDocument(note, 'casenote')).toEqual({ ok: false, reason: 'casenote_table' });
  });
  test('the name check sees every cell, and a name with half of it in bold', () => {
    const s = docs.documentStrings({ blocks: [{ t: 'table', rows: [['Who', 'Phone'], ['Harper', '0400 **000** 111']] }, { t: 'p', text: 'Har**per** came' }] });
    expect(s).toEqual(expect.arrayContaining(['Harper', '0400 000 111', 'Harper came']));
  });
  test('the model sees its table again on the next turn', () => {
    expect(docs.documentToText(DOC)).toContain('| Shirt | Verbal prompt |');
  });
  test('note references and names are handled inside cells', () => {
    const d = { blocks: [{ t: 'table', rows: [['A'], ['[CLIENT_1] sat (N3).']] }] };
    expect(D.withoutCites(d).blocks[0].rows[1][0]).toBe('[CLIENT_1] sat.');
    expect(D.docToClipboardHtml(d, { CLIENT_1: 'Mia <Test>' }, 'full')).toContain('Mia &lt;Test&gt; sat');
  });
});

describe('the editor', () => {
  let w;
  beforeEach(() => {
    w = new JSDOM('<body></body>', { runScripts: 'outside-only' }).window;
    for (const f of ['assist-format.js', 'assist-doc.js']) w.eval(fs.readFileSync(path.join(FRONT, f), 'utf8'));
  });
  afterEach(() => w.close());
  const read = (html) => { const div = w.document.createElement('div'); div.innerHTML = html; return JSON.parse(JSON.stringify(w.OpalAssistDoc.serialize(div))); };
  test('opening a document and reading it back changes nothing', () => {
    expect(read(w.OpalAssistDoc.docToHtml(DOC, { CLIENT_1: 'Mia Testwell' }, 'first'))).toEqual(DOC.blocks);
  });
  test('reads what a browser makes: a list indented beside its point, bold over a name and a line break', () => {
    expect(read('<ul><li>a</li><ul><li>b</li></ul><li><b>Not a label</b> here</li></ul>')).toEqual([{ t: 'li', text: 'a' }, { t: 'li', text: 'b', level: 1 }, { t: 'li', text: '**Not a label** here' }]);
    expect(read('<p><b>Hi <span data-token="CLIENT_1">Mia</span><br>there </b>now</p>')).toEqual([{ t: 'p', text: '**Hi [CLIENT_1]**\n**there** now' }]);
  });
});

describe('files and email', () => {
  const ok = (xml) => { const errors = []; new DOMParser({ onError: (l, m) => { if (l !== 'warning') errors.push(m); } }).parseFromString(xml, 'application/xml'); return errors; };
  test('Word: real table, indented points, steps that restart, bold words', () => {
    const two = { ...DOC, blocks: [...DOC.blocks, { t: 'li', text: 'again', num: true }] };
    const parts = ex.docxParts(two, { CLIENT_1: 'Mia' }, 'full');
    Object.values(parts).forEach((x) => expect(ok(x)).toEqual([]));
    const d = parts['word/document.xml'];
    expect(d).toContain('<w:tblHeader/>');
    expect(d).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Verbal</w:t>');
    expect(d).toContain('<w:ilvl w:val="1"/><w:numId w:val="1"/>');
    expect(d).toContain('<w:pStyle w:val="Heading2"/>');
    expect([...d.matchAll(/ListNumber"\/><w:numPr><w:ilvl w:val="0"\/><w:numId w:val="(\d+)"/g)].map((m) => m[1])).toEqual(['2', '2', '3']);
    expect(parts['word/numbering.xml']).toContain('<w:num w:numId="3">');
    expect(d).not.toContain('**');
  });
  test('PowerPoint: a table gets its own slide and splits when long; steps keep counting', () => {
    const long = { blocks: [{ t: 'h', text: 'T' }, ...Array.from({ length: 8 }, () => ({ t: 'li', text: 's', num: true })), { t: 'table', rows: [['a', 'b'], ...Array.from({ length: 9 }, (_, i) => [String(i), ''])] }] };
    const parts = ex.pptxParts(long, {}, 'full');
    Object.values(parts).forEach((x) => expect(ok(x)).toEqual([]));
    const slides = Object.keys(parts).filter((k) => /slides\/slide\d+\.xml$/.test(k)).map((k) => parts[k]);
    expect(slides.map((s) => (s.match(/<a:tr /g) || []).length)).toEqual([0, 0, 8, 3]);
    expect(slides[1]).toContain('startAt="7"');
  });
  test('Outlook draft: laid out, every word escaped', () => {
    const r = renderBody([{ t: 'h', text: 'Plan' }, { t: 'li', text: 'a', num: true }, { t: 'table', rows: [['<b>x</b>', 'y'], ['**z**', '']] }]);
    expect(r.html).toContain('<p><strong>Plan</strong></p><ol><li>a</li></ol><table');
    expect(r.html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(r.html).toContain('<strong>z</strong>');
    expect(renderBody([{ t: 'table', rows: 'x' }]).ok).toBe(false);
  });
});
