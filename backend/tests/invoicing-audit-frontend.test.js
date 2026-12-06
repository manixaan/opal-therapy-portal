'use strict';

/**
 * Invoicing page fixes from the 6 Dec 2026 audit (round 1). Each test names
 * the audit item; the server side of each is pinned in
 * tests/integration/invoicing-audit-fixes.itest.js.
 */

const fs = require('fs');
const path = require('path');
const JS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');
const fn = (name) => {
  const i = JS.indexOf(name);
  expect(i).toBeGreaterThan(-1);
  return JS.slice(i, JS.indexOf('\n  }\n', i) + 4);
};
const caseBlock = (name) => {
  const i = JS.indexOf(`case '${name}': {`);
  expect(i).toBeGreaterThan(-1);
  return JS.slice(i, JS.indexOf('\n        case ', i + 10));
};

test('E3: only the newest list request draws; an older, slower answer is dropped', () => {
  const f = fn('async function loadInvoiceList()');
  expect(f).toContain('var seq = ++listSeq;');
  expect(f).toMatch(/var r = await get\('\/invoices' \+ listQuery\(\)\);\s*if \(seq !== listSeq\) return;/);
  expect(f).toContain('if (seq === listSeq) denied(el, e);');
});

test('E2: the list is paged, back to the first page on any filter change, and says what it shows', () => {
  expect(fn('function listQuery()')).toContain("q.push('limit=' + LIST_PAGE, 'offset=' + (state.listPage * LIST_PAGE));");
  expect(fn('async function loadInvoiceList()')).toContain('if (key !== state.listKey) { state.listKey = key; state.listPage = 0; }');
  expect(fn('function listFooter(r)')).toContain("'Showing ' + from + '–' + to + ' of ' + r.total + ' invoices'");
  expect(caseBlock('list-page')).toContain('state.listPage = Math.max(0, state.listPage + Number(btn.dataset.dir || 0));');
});

test('A3: a recipient typed on the invoice is one request (remember) — no separate client save the Undo cannot reach', () => {
  const f = fn('async function saveInline(el)');
  expect(f).not.toContain("put('/clients/'");
  expect(f).toContain('if (inv.client_id) b.remember = true;');
});

test('A4/A8/A9: a refused or cleared field says why in red and shows the saved value again', () => {
  const f = fn('async function saveInline(el)');
  expect(f).toMatch(/catch \(e\) \{[\s\S]*saveState\(e\.message, true\);\s*restoreField\(el\);/);
  expect(f).toContain("if ((k === 'issueDate' || k === 'dueDate') && !text) { saveState('Enter ' + (k === 'dueDate' ? 'a due' : 'an issue') + ' date — an invoice always has one', true); restoreField(el); return; }");
  expect(fn('function restoreField(el)')).toContain("if (el.tagName === 'INPUT') el.value = v; else el.textContent = v;");
});

test('A6: + Add line with a price that is not a number is marked unsaved and said', () => {
  const f = fn('async function saveNewLine(row)');
  expect(f).toContain("if (!Number.isFinite(price)) { row.classList.add('inv-unsaved');");
  expect(f).toContain('Enter the price as a number — this line is not saved');
});

test('A7: a line x pressed twice removes once — the button is disabled while it saves', () => {
  const b = caseBlock('restore-line');   // case 'remove-line': case 'restore-line': {
  expect(b).toContain('if (btn.disabled) return;');
  expect(b).toContain('btn.disabled = true;');
  expect(JS).toMatch(/var CHANGES_INVOICE = \[[^\]]*'remove-line', 'restore-line'\]/);
});
