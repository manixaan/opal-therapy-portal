/**
 * Invoicing split screen (9 Dec 2026): right-click a travel leg → Open invoice
 * opens the invoice the drive is billed on, not the travel details. The drive
 * maps to the client session(s) at its ends; the invoice is that session's,
 * with its provider-travel line highlighted. A left click still opens details.
 */
const fs = require('fs');
const path = require('path');

const FRONTEND = path.join(__dirname, '../../frontend/current');
const TRAVEL = fs.readFileSync(path.join(FRONTEND, 'travel.js'), 'utf8');
const INVOICING = fs.readFileSync(path.join(FRONTEND, 'invoicing.js'), 'utf8');
function fnSrc(src, name) {
  const at = src.indexOf('function ' + name + '(');
  expect(at).toBeGreaterThan(-1);
  const rest = src.slice(at);
  return rest.slice(0, rest.indexOf('\n}\n') + 2);
}
const targets = new Function(`
  ${fnSrc(TRAVEL, 'isTravelBlock')}
  ${fnSrc(TRAVEL, '_legClientName')}
  ${fnSrc(TRAVEL, '_legInvoiceTargets')}
  return _legInvoiceTargets;
`)();

const S = {
  a: { id: 'a', dbId: 'ev-a', patientId: 1, patientName: 'Evana Samuel', title: 'Evana Samuel · OT' },
  b: { id: 'b', dbId: 'ev-b', patientId: 2, patientName: 'Julie Pitham (Haynes)', title: 'Julie Pitham' },
  a2: { id: 'a2', dbId: 'ev-a2', patientId: 1, patientName: 'Evana Samuel', title: 'Evana Samuel' },
  desk: { id: 'desk', dbId: 'ev-d', title: 'Admin' },
  tb: { id: 'tb', dbId: 'ev-t', type: 'travel', patientId: 3, title: 'Travel: A → B' },
  cx: { id: 'cx', dbId: 'ev-c', patientId: 4, cancelled: true, title: 'Cancelled' },
  draft: { id: 'draft', patientId: 5, title: 'Unsaved' },
};

describe('travel leg → the client session it is billed with', () => {
  test('a drive to the first client is that client’s', () => {
    expect(targets({ kind: 'start', fromSessionId: null, toSessionId: 'a', ownerSessionId: 'a' }, S))
      .toEqual([{ sessionId: 'a', name: 'Evana Samuel' }]);
  });
  test('the drive home is the last client’s', () => {
    expect(targets({ kind: 'end', fromSessionId: 'b', toSessionId: null, ownerSessionId: 'b' }, S))
      .toEqual([{ sessionId: 'b', name: 'Julie Pitham' }]);
  });
  test('a drive between two clients: the destination first, then the client it left', () => {
    expect(targets({ kind: 'between', fromSessionId: 'a', toSessionId: 'b', ownerSessionId: 'b' }, S).map(t => t.sessionId))
      .toEqual(['b', 'a']);
  });
  test('the same client at both ends is one invoice', () => {
    expect(targets({ kind: 'between', fromSessionId: 'a', toSessionId: 'a2' }, S)).toEqual([{ sessionId: 'a2', name: 'Evana Samuel' }]);
  });
  test('desk work, travel blocks, cancelled and unsaved blocks never carry a drive', () => {
    expect(targets({ kind: 'between', fromSessionId: 'desk', toSessionId: 'b' }, S).map(t => t.sessionId)).toEqual(['b']);
    expect(targets({ kind: 'between', fromSessionId: 'tb', toSessionId: 'cx' }, S)).toEqual([]);
    expect(targets({ kind: 'start', toSessionId: 'draft' }, S)).toEqual([]);
    expect(targets(null, S)).toEqual([]);
  });
});

describe('the menu and the split screen', () => {
  const menu = fnSrc(TRAVEL, 'showTravelLegMenu');
  test('Open invoice is offered only while the split screen is open', () => {
    expect(menu).toMatch(/InvoicingSplit\.active\(\)[\s\S]*Open invoice/);
    expect(menu).toContain("window.InvoicingSplit.onEventClick(t.sessionId, { travel: true })");
  });
  test('a drive with no client says so rather than opening nothing', () => {
    expect(menu).toContain("'Not on an invoice'");
  });
  test('a left click on a leg still opens the travel details', () => {
    expect(TRAVEL).toContain('el.onclick = (ev) => { ev.stopPropagation(); openTravelPanel(seg); };');
  });
  test('the split carries travel through to the invoice and highlights its travel line', () => {
    expect(INVOICING).toContain('function onEventClick(sessionId, o)');
    expect(INVOICING).toContain('openInvoice(pick.id, { eventId: eventId, quiet: true, travel: travel })');
    expect(INVOICING).toMatch(/function markTravel\(eventId, o\)[\s\S]*tr\.inv-line-travel_labour/);
    expect(INVOICING).toContain('This drive is not on an invoice yet');
  });
});
