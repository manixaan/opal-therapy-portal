'use strict';

/**
 * Invoicing add-ons, master review (7 Dec 2026): the calendar event panel,
 * Smart Booking and invoice page follow-ups. The functions are taken from the
 * real shell / invoicing.js and run in jsdom where they hold logic; the rest
 * are pinned on the source.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SHELL = fs.readFileSync(path.join(__dirname, '../../frontend/current/mockup_v3.html'), 'utf8');
const INV = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.js'), 'utf8');
const SYNC = fs.readFileSync(path.join(__dirname, '../../frontend/current/splose-sync.js'), 'utf8');

function fnSource(src, name, indent = '') {
  const re = new RegExp(`\\n${indent}(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n${indent}\\}`);
  const m = src.match(re);
  if (!m) throw new Error(`function ${name} not found`);
  return m[0];
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

describe('G3-3 — the early intervention basis shows on every invoice line that carries it', () => {
  const eiBasisNote = new Function('esc', `${fnSource(INV, 'eiBasisNote', '  ')}\nreturn eiBasisNote;`)(esc);
  test('age, override and unknown date of birth each say why', () => {
    expect(eiBasisNote({ calculation: { earlyIntervention: true, earlyInterventionBasis: { source: 'age', age: 6 } } }))
      .toMatch(/Early intervention code — aged 6 on the session date/);
    expect(eiBasisNote({ calculation: { earlyIntervention: false, earlyInterventionBasis: { source: 'override', age: 7 } } }))
      .toMatch(/Standard code — set on the calendar event \(overrides the age rule\)/);
    expect(eiBasisNote({ calculation: { earlyIntervention: false, earlyInterventionBasis: { source: 'unknown_dob', provisional: true } } }))
      .toMatch(/date of birth not recorded — provisional/);
    expect(eiBasisNote({ calculation: {} })).toBe('');
  });
  test('the line row renders it for session, NF2F, report and travel lines alike (not only inside calcHtml)', () => {
    expect(INV).toMatch(/\(removed \? '' : eiBasisNote\(l\)\)/);
  });
});

test('G3-4 — every invoice links to its client\'s billing profile (date of birth) though the Clients sub-tab is hidden', () => {
  expect(INV).toMatch(/inv\.client_id && !inv\.trip_id && !editing \? ' <button type="button" class="inv-link inv-open-client" data-inv="open-client" data-client="' \+ esc\(inv\.client_id\)/);
  expect(INV).toMatch(/case 'open-client': await openClient\(btn\.dataset\.client\)/);
});

describe('G3-5 / G3-7 — the event panel\'s early intervention tick', () => {
  function panel(orig, checked) {
    const dom = new JSDOM(`<!doctype html><div class="bd-ei-client" data-client="c1" data-rule="${orig === 'none' ? 'UNKNOWN' : 'EI'}" data-orig="${orig}">
      <label><input type="checkbox" ${checked ? 'checked' : ''}><span class="bd-ei-word">Not decided</span></label>
      <button type="button" class="btn btn-xs primary bd-ei-confirm" style="display:none">Confirm the change</button></div>`, { runScripts: 'outside-only' });
    dom.window.eval(fnSource(SHELL, 'bdEiChanged'));
    return dom.window;
  }
  test('Confirm shows only when the tick differs from what is saved, and hides again (no [hidden] that .btn overrides)', () => {
    const w = panel('1', true);
    const cb = w.document.querySelector('input'), btn = w.document.querySelector('.bd-ei-confirm');
    expect(btn.style.display).toBe('none');
    cb.checked = false; w.bdEiChanged('s', cb);
    expect(btn.style.display).toBe('');
    cb.checked = true; w.bdEiChanged('s', cb);
    expect(btn.style.display).toBe('none');
    expect(fnSource(SHELL, 'bdLoadEi')).not.toMatch(/bd-ei-confirm" hidden/);
  });
  test('a client with no date of birth can be set to Standard as well as Early intervention', () => {
    const w = panel('none', false);
    const cb = w.document.querySelector('input'), btn = w.document.querySelector('.bd-ei-confirm');
    cb.checked = true; w.bdEiChanged('s', cb);
    expect([btn.style.display, w.document.querySelector('.bd-ei-word').textContent]).toEqual(['', 'Early intervention']);
    cb.checked = false; w.bdEiChanged('s', cb);
    expect([btn.style.display, w.document.querySelector('.bd-ei-word').textContent]).toEqual(['', 'Standard']);
    // and Confirm sends `false` for an UNKNOWN rule (an override, not "back to the rule")
    expect(fnSource(SHELL, 'bdEiConfirm')).toMatch(/\(rule === 'EI' && want\) \|\| \(rule === 'STANDARD' && !want\) \? null : want/);
  });
});

test('G3-6 — changing the booking day asks the age rule again for the picked client', () => {
  expect(fnSource(SHELL, 'bspSelectDay')).toMatch(/bookingEiIndicate\(BOOKING_STATE\.selectedPatient, picked\)/);
});

test('G3-10 — an older early intervention booking reads as its plain type', () => {
  const BOOKING_LEAVES = { therapy: { label: 'Therapy Session' }, 'therapy-ei': { label: 'Therapy Session – Early Intervention Under 9' }, fca: { label: 'FCA' } };
  const label = new Function('BOOKING_LEAVES', 'TYPE_LABEL', 'EVENT_TYPE_LABEL', `${fnSource(SHELL, 'sessionKindLabel')}\nreturn sessionKindLabel;`)(BOOKING_LEAVES, {}, {});
  expect(label({ booking: { kind: 'therapy-ei' } })).toBe('Therapy Session');
  expect(label({ booking: { kind: 'fca', earlyIntervention: true } })).toBe('FCA');
  expect(label({ booking: { kind: 'therapy' } })).toBe('Therapy Session');
});

test('G2-5 — a session online by its type shows a pressed, disabled "Online ✓" instead of a Make online that changes nothing', () => {
  const i = SHELL.indexOf('bd-online-bytype');
  expect(i).toBeGreaterThan(0);
  const block = SHELL.slice(i - 900, i + 400);
  expect(block).toMatch(/isOnlineSession\(Object\.assign\(\{\}, s, \{ travel: Object\.assign\(\{\}, s\.travel \|\| \{\}, \{ online: false \}\) \}\)\)/);
  expect(block).toMatch(/aria-pressed="true" aria-disabled="true" disabled/);
});

test('G4-4 — a by-hand row shows where the activity is in Splose now; new copies are appointments, labelled by kind', () => {
  expect(SYNC).toMatch(/c\.byHand && c\.inSplose && c\.inSplose\.start/);
  expect(SYNC).not.toMatch(/New support activity|activityServices \|\||S\.activityServices/);
  expect(SYNC).toMatch(/' · non-face-to-face' : ' · report'/);
});
