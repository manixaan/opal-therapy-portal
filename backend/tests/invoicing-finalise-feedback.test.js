'use strict';

/**
 * Finalise on a Needs attention invoice (6 Dec 2026). The server always
 * refuses it (invoice-lifecycle.js, NEEDS_ATTENTION), so the page greys the
 * button out with the reason instead of offering a click that "does nothing";
 * and every failure on the Invoicing tab reads as one — red, announced, and
 * on screen long enough to read.
 */

const fs = require('fs');
const path = require('path');
const FRONTEND = path.join(__dirname, '../../frontend/current');
const JS = fs.readFileSync(path.join(FRONTEND, 'invoicing.js'), 'utf8');
const CSS = fs.readFileSync(path.join(FRONTEND, 'invoicing.css'), 'utf8');
const SHELL = fs.readFileSync(path.join(FRONTEND, 'mockup_v3.html'), 'utf8');

test('Needs attention: Finalise is disabled with the reason; a draft keeps a live Finalise', () => {
  // A draft held by a blocking item is treated the same (audit A2/B3), and a stale draft says to update first (A10).
  expect(JS).toMatch(/inv\.status === 'NEEDS_ATTENTION' \|\| Number\(inv\.blocking_issues\) > 0\)\) actions\.push\('<button class="btn primary" data-inv="finalise" disabled aria-disabled="true" title="Fix the items below first, then finalise">Finalise<\/button><span class="inv-sent-note">Fix the items below first<\/span>'\)/);
  expect(JS).toMatch(/else if \(!editing && inv\.is_stale\) actions\.push\('<button class="btn primary" data-inv="finalise" disabled aria-disabled="true" title="Press Update from calendar first, then finalise">/);
  expect(JS).toMatch(/else if \(!editing\) actions\.push\('<button class="btn primary" data-inv="finalise" data-id="/);
  expect(CSS).toMatch(/\.btn\.primary\[disabled\] \{[^}]*cursor: not-allowed;/);
});

test('failures on the Invoicing tab go out as warnings, never as a plain status line', () => {
  expect(JS).toContain("function fail(msg, sub) { toast(msg, sub, 'warn'); }");
  expect(JS).toContain("fail(e.message || 'Something went wrong');");
  expect(JS).not.toMatch(/toast\(e\.message \|\| 'Something went wrong'\)/);
  expect(JS).not.toMatch(/catch\(function \(err\) \{ toast\(err\.message\); \}\)/);
  expect(JS).toContain("fail('Could not sync', e.message)");
});

test('Finalise shows it is working and is pressed once; a refusal puts the button back', () => {
  const i = JS.indexOf("case 'finalise': {");
  const block = JS.slice(i, JS.indexOf("case 'void': {", i));
  expect(block).toContain("btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = 'Finalising…';");
  expect(block).toContain('Checking the number against Splose and making the final PDF');
  expect(block).toMatch(/catch \(fe\) \{\s*btn\.disabled = false; btn\.removeAttribute\('aria-busy'\); btn\.textContent = finLabel;/);
  expect(block).toContain("post('/invoices/' + id + '/finalise', {}, 120000)");   // the server's Splose read + PDF get 2 minutes
  expect(block).toContain('if (fe.status === 0) { state.busyInvoice = null; refreshDetail(); }');   // no answer in time: show its real status
  expect(block.indexOf('refreshDetail()')).toBeGreaterThan(block.indexOf("post('/invoices/' + id + '/finalise')"));
});

test('"Email is not configured" reads as a warning, not as news', () => {
  // INVOICING-1: a second send reads "Invoice emailed again"; the not-configured branch is still a warning.
  expect(JS).toContain("toast(mr.sent ? (resend ? 'Invoice emailed again' : 'Invoice emailed') : 'Email is not configured', mr.sent ? mr.to : 'Nothing was sent', mr.sent ? undefined : 'warn')");
  expect(JS).toContain("toast(er.sent ? 'Invoice emailed' : 'Email is not configured', er.sent ? addr : 'Send it yourself and use Mark sent', er.sent ? undefined : 'warn')");
});

test('split screen: the "not on this invoice" note says why and leaves with the split view', () => {
  expect(JS).not.toContain('The server may be out of date');
  expect(JS).toContain('The event you clicked is not on this invoice yet. It is billed once its open items are fixed — see Needs attention.');
  const i = JS.indexOf('    function close() {');
  expect(JS.slice(i, JS.indexOf('    function picked()', i))).toContain("var mm = document.getElementById('inv-split-mismatch'); if (mm) mm.remove();");
});

describe('showToast', () => {
  const { JSDOM } = require('jsdom');
  const start = SHELL.indexOf('function showToast(msg, isErrorOrSub, kind) {');
  const src = SHELL.slice(start, SHELL.indexOf('\n}\n', start) + 2);
  function load() {
    const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' });
    const timers = [];
    dom.window.setTimeout = (fn, ms) => { timers.push(ms); return timers.length; };
    dom.window.eval(src);
    return { w: dom.window, timers };
  }

  test('a warning with a message under it is red, an alert, and stays up 8 s', () => {
    const { w, timers } = load();
    w.showToast('Resolve the attention items (recipient / NDIS number) first', '', 'warn');
    const t = w.document.getElementById('admin-toast');
    expect(t.getAttribute('role')).toBe('alert');
    expect(t.style.background).toMatch(/rgb\(194, 65, 46\)|#c2412e/);
    expect(timers.pop()).toBe(8000);
  });

  test('news is never shown on screen (7 Dec 2026: no black box) — only read out', () => {
    const { w, timers } = load();
    const n = timers.length;
    w.showToast('Invoice finalised', 'Number 2135');
    expect(timers.length).toBe(n);   // nothing shown, so nothing to hide later
    expect(w.document.getElementById('admin-toast').style.opacity).toBe('0');
    expect(w.document.getElementById('admin-toast-sr').textContent).toBe('Invoice finalised. Number 2135');
  });
});
