'use strict';
/** Invoice emails close with the signature kit's Opal Team signature and carry no portal link (owner, 31 Dec 2026). */
const D = require('../billing/invoice-delivery');
const Sig = require('../billing/invoice-email-signature');
const email = require('../email');

const inv = { invoice_number: 'INV-1', total: '50.00', amount_paid: '0', due_date: '2027-01-07', payer_name: 'Plan Co', payer_type: 'PLAN_MANAGER' };
const biz = { name: 'Opal Therapy Pty Ltd', email: 'accounts@opal.test', phone: '08 1234 5678' };

test('the kit signature closes the message once, with the admin address, and the phone only when set', () => {
  const m = D.renderEmail(D.defaultEmail(inv, biz), email.escapeHtml, biz);
  for (const part of [m.html, m.text]) {
    expect(part.match(/Opal Team/g)).toHaveLength(1);
    expect(part).toContain('adminservices@opaltherapy.com.au'); expect(part).not.toContain('accounts@opal.test'); expect(part).toContain('08 1234 5678'); expect(part).toContain('opaltherapy.com.au');
    expect(part).not.toMatch(/invoice\/view|azurewebsites/);
  }
  const bare = D.renderEmail(D.defaultEmail(inv, {}), email.escapeHtml, {});
  expect(bare.html + bare.text).not.toMatch(/undefined|null|tel:/);
});

test('a typed sign-off is not doubled; typed text is escaped; an old {link} line goes', () => {
  const m = D.renderEmail({ subject: 'S', body: 'Hi <b>A</b>,\n\nView your invoice online at {link}\n\nThanks for waiting.\n\nRegards,\nOpal Therapy' }, email.escapeHtml, biz);
  expect(m.text).toMatch(/^Hi <b>A<\/b>,\n\nThanks for waiting\.\n\nKind regards,\n\nOpal Team\n/);
  expect(m.html).toContain('Hi &lt;b&gt;A&lt;/b&gt;,');
});

test('the logo is sent inside the message; the PDF stays a file', async () => {
  const sent = [];
  email._setTransporterForTests({ sendMail: async m => { sent.push(m); return {}; } });
  try {
    await email.sendTemplated({ to: 'a@b.test', subject: 'S', html: 'x', text: 'x',
      attachments: [{ filename: 'INV-1.pdf', content: Buffer.from('p'), contentType: 'application/pdf' }, Sig.logoAttachment()] });
  } finally { email._resetTransporter(); }
  const [pdf, logo] = sent[0].attachments;
  expect(pdf).not.toHaveProperty('cid'); expect(pdf).not.toHaveProperty('contentDisposition');
  expect(logo).toMatchObject({ cid: Sig.LOGO_CID, contentDisposition: 'inline', contentType: 'image/png' });
  expect(logo.content.length).toBeGreaterThan(1000);
});
