'use strict';

/**
 * Split screen (owner, 7 Dec 2026): the calendar event side panel opens fully
 * inside the split, never with a sideways scroll. A long unbroken value (a Teams
 * link as the location) used to widen the panel's grid column to ~620 px inside
 * a 440 px panel. Measured in a headless browser at 1100/1280/1440/1920 px; these
 * pins keep the rules that fixed it.
 */
const fs = require('fs');
const path = require('path');
const CSS = fs.readFileSync(path.join(__dirname, '../../frontend/current/invoicing.css'), 'utf8');

test('the side panel is never wider than the calendar side, and its rows may shrink and wrap', () => {
  expect(CSS).toContain('body.inv-split .detail-drawer { right: auto; left: 0; width: min(var(--sheet-w, 440px), 58vw); max-width: 58vw;');
  expect(CSS).toMatch(/body\.inv-split \.detail-drawer \.row > \*,\s*body\.inv-split \.detail-drawer :is\(\.detail-header > div, \.detail-body\) \{ min-width: 0; \}/);
  expect(CSS).toContain('body.inv-split .detail-drawer :is(.row, .detail-title, .detail-subtitle) { overflow-wrap: anywhere; }');
  expect(CSS).toContain('body.inv-split .detail-drawer .bd-scroll { overflow-x: hidden; }');
  expect(CSS).toContain('body.inv-split #view-invoicing td { overflow-wrap: anywhere; }');
});

test('fix12 G1-3: the invoice fits its side of the split, and long messages wrap', () => {
  // Measured headless at 1100/1280/1440 px on the demo practice: the paper was
  // 419 px of content in a 396 px box with overflow hidden ("Amount AUD" cut),
  // and #view-invoicing scrolled 660–715 px wide in a 462–605 px pane.
  expect(CSS).toContain('body.inv-split #view-invoicing .inv-paper { overflow-x: auto; }');
  expect(CSS).toContain('body.inv-split #view-invoicing .inv-paper .parties { grid-template-columns: minmax(0, 1fr);');
  expect(CSS).toContain('body.inv-split #view-invoicing .inv-paper th.num { white-space: normal; }');
  expect(CSS).toContain('body.inv-split #view-invoicing .inv-paper .totals { width: auto; max-width: 290px; }');
  expect(CSS).toContain('#view-invoicing :is(.inv-note, .inv-warn, .inv-error, .inv-held, .inv-attn-card, .inv-xero-strip) { overflow-wrap: anywhere; min-width: 0; }');
});
