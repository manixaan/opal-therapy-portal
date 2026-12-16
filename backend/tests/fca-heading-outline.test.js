'use strict';

/**
 * The FCA's subheadings as editable things: found in the master, then renamed,
 * resized, moved and removed in the composed document.
 */

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const catalogue = require('../templates/catalogue');
const { composePortalDocx } = require('../templates/compose');

const template = catalogue.getTemplate('fca');
const INFO = 'OPAL_SECTION_PARTICIPANT_INFORMATION';
const METHOD = 'OPAL_SECTION_ASSESSMENT_METHOD';

async function compose(sections) {
  const buffer = await composePortalDocx({
    template, row: { sections }, scalarData: {}, scalarSources: {}, appendices: [],
  });
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const heads = [];
  const toc = [];
  for (const p of Array.from(doc.getElementsByTagName('w:p'))) {
    const style = p.getElementsByTagName('w:pStyle')[0];
    const id = style ? style.getAttribute('w:val') : '';
    const text = Array.from(p.getElementsByTagName('w:t')).map((t) => t.textContent).join('').trim();
    if (/^TOC\d/.test(id) && text) toc.push(`${id.slice(3)} ${text}`);
    const lvl = p.getElementsByTagName('w:outlineLvl')[0];
    if (/^OPAL–Heading\d/.test(id) && !(lvl && lvl.getAttribute('w:val') === '9')) heads.push(`${id.slice(-1)} ${text}`);
  }
  return { xml, heads, toc };
}

let headings;
let master;
beforeAll(async () => {
  headings = await catalogue.readHeadings(template);
  master = await compose(null);
});

test('every heading the document prints is in the outline, in the same order', () => {
  expect(headings.map((h) => `${h.level} ${h.title}`)).toEqual(master.heads);
  expect(master.toc).toEqual(master.heads);
  expect(new Set(headings.map((h) => h.key)).size).toBe(headings.length);
  expect(headings.filter((h) => h.parent === INFO).map((h) => h.title))
    .toEqual(expect.arrayContaining(['Background Information', 'Participant Goals']));
});

test('only a template that opts in has a heading outline', async () => {
  for (const t of catalogue.TEMPLATES) {
    if (t.id !== 'fca') expect(await catalogue.readHeadings(t)).toBeNull();
  }
});

test('an untouched outline changes nothing', async () => {
  const same = await compose({ outline: { order: headings.map((h) => h.key), titles: {}, levels: {}, removed: [] } });
  expect(same.heads).toEqual(master.heads);
});

test('rename and resize reach the heading and the contents list together', async () => {
  const key = `${INFO}/mainstream-supports`;
  const out = await compose({ outline: { titles: { [key]: 'Community & family supports', [INFO]: 'About Sam' }, levels: { [key]: 3 } } });
  expect(out.heads).toContain('3 Community & family supports');
  expect(out.heads).toContain('1 About Sam');
  expect(out.heads).not.toContain('2 Mainstream Supports');
  expect(out.toc).toEqual(out.heads);
});

test('removing a subheading takes its own text and nothing else', async () => {
  const out = await compose({ outline: { removed: [`${INFO}/primary-disability`] } });
  expect(out.heads).toEqual(master.heads.filter((h) => h !== '2 Primary Disability'));
  expect(out.xml).not.toContain('[State the NDIS-recognised primary disability');
  expect(out.xml).toContain('[List relevant secondary diagnoses');
});

test('a moved subheading carries its text, and can move past a nested section', async () => {
  const goals = `${INFO}/participant-goals`;
  const synthesis = `${METHOD}/assessment-synthesis`;
  const rest = headings.map((h) => h.key).filter((k) => k !== goals && k !== synthesis);
  rest.splice(rest.indexOf(`${INFO}/background-information`), 0, goals);
  rest.splice(rest.indexOf('OPAL_SECTION_ASSESSMENT_TOOL_WHODAS'), 0, synthesis);
  const out = await compose({ outline: { order: rest } });
  const at = (h) => out.heads.indexOf(h);
  expect(at('2 Participant Goals')).toBe(at('1 Participant Information') + 1);
  expect(at('2 Assessment synthesis')).toBeLessThan(at('2 Carer Burden Scale'));
  expect(out.xml.indexOf('[Integrate the assessment findings')).toBeLessThan(out.xml.lastIndexOf('Carer Burden Scale'));
  expect(out.heads.slice().sort()).toEqual(master.heads.slice().sort());
});

test('a stored key the master no longer has is ignored', async () => {
  const out = await compose({ outline: { order: ['X/gone'], titles: { 'X/gone': 'Y' }, levels: { 'X/gone': 1 }, removed: ['X/gone'] } });
  expect(out.heads).toEqual(master.heads);
});

test('the master on disk is never written', () => {
  expect(catalogue.readMaster(template).equals(
    fs.readFileSync(path.join(__dirname, '..', 'fca', 'templates', 'fca-v1.docx')))).toBe(true);
});
