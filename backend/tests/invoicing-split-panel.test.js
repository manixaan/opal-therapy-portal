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
