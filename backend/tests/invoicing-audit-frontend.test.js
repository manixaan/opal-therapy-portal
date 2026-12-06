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
