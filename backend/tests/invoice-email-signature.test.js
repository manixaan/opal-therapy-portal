'use strict';
/** Invoice emails close with the plain Opal Therapy Pty Ltd signature and carry no portal link (owner, 31 Dec 2026). */
const D = require('../billing/invoice-delivery');
const email = require('../email');

const inv = { invoice_number: 'INV-1', total: '50.00', amount_paid: '0', due_date: '2027-01-07', payer_name: 'Plan Co', payer_type: 'PLAN_MANAGER' };
const biz = { name: 'Opal Therapy Pty Ltd', email: 'accounts@opal.test', phone: '08 1234 5678' };

test('the signature closes the message once, with the admin address, and the phone only when set', () => {
  const m = D.renderEmail(D.defaultEmail(inv, biz), email.escapeHtml, biz);
  for (const part of [m.html, m.text]) {
    expect(part.match(/Opal Therapy Pty Ltd/g)).toHaveLength(1);
    expect(part).toContain('adminservices@opaltherapy.com.au'); expect(part).not.toContain('accounts@opal.test'); expect(part).toContain('08 1234 5678'); expect(part).toContain('opaltherapy.com.au');
    expect(part).not.toMatch(/invoice\/view|azurewebsites/);
  }
  const bare = D.renderEmail(D.defaultEmail(inv, {}), email.escapeHtml, {});
  expect(bare.html + bare.text).not.toMatch(/undefined|null|tel:/);
});

test('a typed sign-off is not doubled; typed text is escaped; an old {link} line goes', () => {
  const m = D.renderEmail({ subject: 'S', body: 'Hi <b>A</b>,\n\nView your invoice online at {link}\n\nThanks for waiting.\n\nRegards,\nOpal Therapy' }, email.escapeHtml, biz);
  expect(m.text).toMatch(/^Hi <b>A<\/b>,\n\nThanks for waiting\.\n\nKind regards,\n\nOpal Therapy Pty Ltd\n/);
  expect(m.html).toContain('Hi &lt;b&gt;A&lt;/b&gt;,');
});

test('all black, plain font, no pictures', () => {
  const { html } = D.renderEmail(D.defaultEmail(inv, biz), email.escapeHtml, biz);
  expect(new Set(html.match(/color:#[0-9A-Fa-f]{6}/g))).toEqual(new Set(['color:#000000']));
  expect(html).not.toMatch(/<img|cid:|Georgia|border-left|font-weight/);
});
