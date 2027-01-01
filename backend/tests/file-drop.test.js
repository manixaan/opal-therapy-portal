'use strict';

/** A file dragged into the portal can be let go on any upload spot. The real script, in jsdom. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const FRONTEND = path.join(__dirname, '../../frontend/current');
const SCRIPT = fs.readFileSync(path.join(FRONTEND, 'file-drop.js'), 'utf8');

function page(html) {
  const w = new JSDOM(`<!DOCTYPE html><body>${html}</body>`, { runScripts: 'dangerously' }).window;
  const said = []; w.showToast = (m) => said.push(m);
  w.Element.prototype.getClientRects = function () { return this.closest('[hidden]') ? [] : [{}]; }; // jsdom has no layout
  Object.defineProperty(w.HTMLElement.prototype, 'offsetHeight', { get() { return Number(this.getAttribute('data-h') || 20); } });
  w.DataTransfer = class { constructor() { this.list = []; this.items = { add: (f) => this.list.push(f) }; } get files() { return this.list; } };
  Object.defineProperty(w.HTMLInputElement.prototype, 'files', { get() { return this.given || []; }, set(v) { this.given = v; } });
  w.eval(SCRIPT);
  const fire = (type, sel, files, types = ['Files']) => {
    const e = new w.Event(type, { bubbles: true, cancelable: true }); e.dataTransfer = { types, files, items: [] };
    w.document.querySelector(sel).dispatchEvent(e); return e;
  };
  return { w, said, d: w.document, fire };
}
const file = (name, type = 'application/pdf') => ({ name, type });
const ROWS = '<main data-h="900"><div id="a"><label>Add<input type="file" hidden accept=".pdf"></label><p id="a-text">Police check</p></div>'
  + '<div id="b"><label>Add<input type="file" hidden multiple accept="image/*"></label></div>'
  + '<div id="c" data-drop="pack:1"><label>Add<input type="file" hidden></label></div><p id="else">Text</p></main>';

test('every spot is outlined while a file is over the page, and not afterwards', () => {
  const p = page(ROWS);
  p.fire('dragover', '#else', []);
  expect([...p.d.querySelectorAll('.fd-spot')].map((x) => x.id)).toEqual(['a', 'b', 'c']);
  p.fire('dragover', '#a-text', []);
  expect([...p.d.querySelectorAll('.fd-over')].map((x) => x.id)).toEqual(['a']);
  p.fire('drop', '#a-text', [file('x.pdf')]);
  expect(p.d.querySelectorAll('.fd-spot, .fd-over')).toHaveLength(0);
});

test('the file goes to that spot\'s own control, once', () => {
  const p = page(ROWS); const got = [];
  p.d.addEventListener('change', (e) => got.push([e.target.closest('div').id, e.target.files.map((f) => f.name)]));
  p.fire('drop', '#a-text', [file('x.pdf')]);
  p.fire('drop', '#b', [file('1.png', 'image/png'), file('2.jpg', 'image/jpeg')]);
  expect(got).toEqual([['a', ['x.pdf']], ['b', ['1.png', '2.jpg']]]);
});

test('the wrong kind, or too many, is refused in words and nothing is added', () => {
  const p = page(ROWS); let changes = 0; p.d.addEventListener('change', () => { changes += 1; });
  p.fire('drop', '#a', [file('x.exe', '')]);
  p.fire('drop', '#a', [file('1.pdf'), file('2.pdf')]);
  expect(p.said).toEqual(['“x.exe” cannot be used here. This takes: PDF.', 'Only one file goes here. Drop it on its own.']);
  expect(changes).toBe(0);
});

test('let go elsewhere it says so, and the browser never opens the file', () => {
  const p = page(ROWS);
  p.fire('dragover', '#else', []);
  expect(p.fire('drop', '#else', [file('x.pdf')]).defaultPrevented).toBe(true);
  expect(p.said).toEqual(['Drop the file on one of the outlined places.']);
});

test('a place that reads its own drops is left to it, and moving things on the page is not a file', () => {
  const p = page(ROWS); let own = 0; p.d.addEventListener('drop', () => { own += 1; });
  p.fire('drop', '#c', [file('x.pdf')]);
  expect(own).toBe(1); expect(p.said).toEqual([]);
  p.fire('dragstart', '#else', []);
  p.fire('dragover', '#else', []);
  expect(p.d.querySelectorAll('.fd-spot')).toHaveLength(0);
});

test('a hidden or switched-off control is never a target', () => {
  const p = page('<main data-h="900"><div id="a"><input type="file" disabled></div><div hidden><input type="file"></div></main>');
  expect(p.w.FileDrop.spots()).toHaveLength(0);
});

test('the portal and the new starter\'s own page both load it', () => {
  for (const f of ['mockup_v3.html', 'onboarding.html']) expect(fs.readFileSync(path.join(FRONTEND, f), 'utf8')).toMatch(/src="\/file-drop\.js\?v=\d+"/);
});
