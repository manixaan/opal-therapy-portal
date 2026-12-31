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

test('B1: a quick-fix field of spaces is refused in red; nothing is sent', () => {
  const f = fn('async function saveQuickFix(btn)');
  expect(f).toContain("var blank = Array.prototype.find.call(f.querySelectorAll('[required]'), function (x) { return !String(x.value || '').trim(); });");
  expect(f.indexOf('if (blank)')).toBeLessThan(f.indexOf("await put('/clients/'"));
});

test('B2/B5: a live update or a finished fix job never folds a card being worked on; the list catches up when it closes', () => {
  expect(fn('function attnBusy()')).toContain('.inv-attn-card.expanded');
  const r = fn('function refreshAttention()');
  // 7 Dec 2026: the list is diffed — a fixed item (even the open card's) completes and folds
  // away at once; new items wait while a card is being worked on.
  expect(r).toContain('gone.forEach(function (id) { completeIssue(id); });');
  expect(r).toContain('if (attnBusy()) { state.attnStale = true; return; }');
  expect(fn('function onInvoicingUpdated(p)')).toContain("else if (el && state.section === 'attention') refreshAttention();");
  expect(fn('function onInvoicingUpdated(p)')).not.toContain('renderAttention(el)');
  expect(fn('function watchJob(jobId, ui)')).toContain('refreshAttention();');
  expect(JS).toContain("case 'attn-collapse': collapseAttn(); flushAttention(); break;");
});

test('B7: items about an invoice that went out say so — on the card and in Dismiss', () => {
  expect(fn('async function expandAttn(card, it)')).toContain('The invoice has gone out and was not changed.');
  expect(caseBlock('dismiss')).toContain('The invoice has already gone out and stays exactly as it is.');
});

test('A12: no instruction names a "Void & reissue" button the page does not have', () => {
  expect(JS).not.toMatch(/Void &amp; reissue|void & reissue/i);
});

test('A5: Mark as paid says Paid; a hand payment is not labelled as from Xero', () => {
  expect(JS).toContain("'Recorded by hand — the invoice is Paid'");
  expect(JS).toContain("(inv.xero_state === 'PUSHED' && !inv.payment_override ? 'Paid (from Xero)' : 'Paid')");
});

test('E5: Sync now stops at once when the job is no longer tracked (404) or the sign-in ended', () => {
  const f = JS.slice(JS.indexOf('async function syncNow(btn)'), JS.indexOf('function go(sec, opts)'));
  expect(f).toContain('if (e && (e.status === 404 || e.status === 401 || e.status === 403)) {');
  expect(f).toMatch(/state\.syncJob = null; btn\.disabled = false; btn\.textContent = 'Sync now';\s*fail\('Sync stopped being tracked'/);
});

test('E9: Bulk send keeps its own label after a refusal; nothing ticked is said', () => {
  const f = fn('async function sendSelected(btn)');
  expect(f).toContain("if (!btn.dataset.label) btn.dataset.label = btn.textContent;");
  expect(f).toContain("btn.textContent = btn.dataset.label || 'Finalise & send';");
  expect(caseBlock('bulk-send-go')).toContain('Tick at least one invoice to send.');
});

// ── Round 3 (6 Dec 2026) ──
test('B203: Dismiss is one request per press — the button is disabled while it is on its way', () => {
  const c = caseBlock('dismiss');
  // fix12 G1-1 keeps the answer (dr) to say when a recipient item stays; still one request per press.
  expect(c).toMatch(/if \(btn\.disabled\) break;\s*btn\.disabled = true;\s*var dr;\s*try \{ dr = await post\('\/issues\/' \+ id \+ '\/dismiss', \{\}\); \} catch \(de\) \{ btn\.disabled = false; throw de; \}/);
});

test('B202: a line held by an open item about its session says Held, with the item\'s words', () => {
  expect(JS).toContain("(!removed && l.held_by_issue ? '<div class=\"inv-held\" role=\"note\">' + (APPROVALS.indexOf(l.held_by_issue.type) >= 0 ? '<b>Waiting for an owner:</b> ' : '<b>Held</b> — not billable until fixed: ') + esc(l.held_by_issue.message || '') + '</div>' : '')");
});

test('A101: the void toast names the weeks not on a draft; the item\'s Fix opens Complete invoicing over the voided period', () => {
  expect(caseBlock('void')).toContain("toast('Invoice voided', vr && vr.notOnDraft ? vr.notOnDraft.message :");
  expect(fn('function fixButton(i)')).toContain("if (t.kind === 'complete_run') return b('data-inv=\"complete\" data-from=\"' + esc(t.from || '') + '\" data-to=\"' + esc(t.to || '') + '\"');");
  expect(JS).toContain("case 'complete': openCompleteInvoicing(btn.dataset.from && btn.dataset.to ? { from: btn.dataset.from, to: btn.dataset.to } : null); break;");
  const o = fn('function openCompleteInvoicing(opts)');
  expect(o).toContain("document.getElementById('inv-run-from').value = opts.from;");
});

test('B301: a double-click on Save never dismisses another row — Dismiss ignores the second click and clicks while the list moves', () => {
  expect(JS).toContain("if (t.dataset.inv === 'dismiss' && (e.detail > 1 || Date.now() < (state.listQuietUntil || 0))) return;");
  const save = JS.slice(JS.indexOf('async function saveQuickFix(btn)'), JS.indexOf('function removeIssueRow'));
  expect(save).toContain('state.listQuietUntil = Date.now() + 800;');
  expect(JS).toMatch(/function removeIssueRow\(issueId\) \{\s*state\.listQuietUntil = Date\.now\(\) \+ 800;/);
});

test('D303: a renumber on the way to Xero redraws the invoice page with its new number', () => {
  expect(JS).toContain("if (e.code === 'XERO_NUMBER_RENUMBERED' && state.invoiceId) {");
});
