'use strict';

/**
 * WORKFLOW AUDIT (6 Dec 2026) — Needs attention quick-fix card wiring in
 * frontend/current/invoicing.js [ATTENTION-6]. Static checks on the source:
 *  - a quick-fix answer whose stillMissing names the card's own item keeps the
 *    card open with an error, instead of saying "Fixed" and removing the row;
 *  - a required field holding only spaces is refused before anything is sent;
 *  - the NDIS input pattern accepts exactly 9 digits (spaces allowed);
 *  - Reprocess puts its label back when the request fails.
 */

const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');

function fnBody(name) {
  const start = SRC.indexOf(`async function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const next = SRC.indexOf('\n  function ', start + 10);
  const nextAsync = SRC.indexOf('\n  async function ', start + 10);
  const end = Math.min(...[next, nextAsync].filter(i => i > -1));
  return SRC.slice(start, end);
}

describe('[ATTENTION-6] Needs attention quick-fix card', () => {
  test.each([1, 2, 3])('stillMissing with the card\'s own type keeps the card and shows an error (round %i)', () => {
    const body = fnBody('saveQuickFix');
    const guard = body.indexOf('out.stillMissing.indexOf(i.issue_type) >= 0');
    const close = body.indexOf('closeModal();\n      if (q.host)');
    const remove = body.indexOf('completeIssue(i.id)');   // fixed: "Completed", then it folds away (7 Dec 2026)
    expect(guard).toBeGreaterThan(-1);
    expect(close).toBeGreaterThan(guard);
    expect(remove).toBeGreaterThan(guard);
    const branch = body.slice(guard, close);
    expect(branch).toMatch(/btn\.disabled = false/);
    expect(branch).toMatch(/inv-error/);
    expect(branch).toMatch(/return;/);
    expect(branch).not.toMatch(/toast\(/);
  });

  test.each([1, 2, 3])('a required field of spaces only is refused before any request (round %i)', () => {
    const body = fnBody('saveQuickFix');
    const blank = body.indexOf("querySelectorAll('[required]')");   // main's B1 check, same rule [ATTENTION-6]
    expect(blank).toBeGreaterThan(-1);
    expect(blank).toBeLessThan(body.indexOf('await put('));
    expect(blank).toBeLessThan(body.indexOf('btn.disabled = true'));
  });

  test.each([1, 2, 3])('NDIS number input accepts exactly 9 digits (round %i)', () => {
    const m = SRC.match(/name="ndisNumber" inputmode="numeric" pattern="([^"]+)"/);
    expect(m).not.toBeNull();
    const re = new RegExp(`^(?:${m[1]})$`);
    for (const ok of ['431793102', '431 793 102', ' 431793102 ']) expect(re.test(ok)).toBe(true);
    for (const bad of ['12345678', '1234567890', '123456789012', '43179310x', '']) expect(re.test(bad)).toBe(false);
  });

  test.each([1, 2, 3])('Reprocess restores its label when the request fails (round %i)', () => {
    const at = SRC.indexOf("case 'reprocess': {");
    expect(at).toBeGreaterThan(-1);
    const block = SRC.slice(at, SRC.indexOf("case 'dismiss':", at));
    expect(block).toMatch(/catch \(e\) \{ btn\.textContent = label0; throw e; \}/);
  });
});
