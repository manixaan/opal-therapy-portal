'use strict';

/**
 * The applicant emails' layout, signature and name guard
 * (onboarding-email-layout.js, Dec 2026).
 */

jest.mock('axios', () => ({ post: jest.fn() }));
const axios = require('axios');
const layout = require('../onboarding-email-layout');
const offerEmail = require('../onboarding-offer-email');
const packEmail = require('../onboarding-pack-email');
const induction = require('../onboarding-induction');

const PRACTICE = {
  name: 'Opal Therapy', phone: '0484 827 212', email: 'admin@opal.test', address: '1 Test St, Perth WA', abn: '49 699 791 958',
};

describe('nameProblem — what counts as a real name', () => {
  test.each(['Jane Smith', 'Jo', "Siobhán O'Brien", 'Mary-Jane Lee', 'Nguyễn Văn An'])('%s is a name', (n) => {
    expect(layout.nameProblem(n)).toBeNull();
  });
  test.each([[''], ['   '], [null], [undefined]])('%p is missing', (n) => {
    expect(layout.nameProblem(n)).toBe('missing');
  });
  test.each(['[Name]', '{name}', '{{ first_name }}', '<Name>', '%NAME%', 'Applicant', 'applicant', 'Candidate', 'TBC', 'tba',
    'N/A', 'Applicant 3', 'Test Applicant', 'New Employee', 'jane@example.com', '123', '—', 'Sir/Madam', 'there'])('%s is a placeholder', (n) => {
    expect(layout.nameProblem(n)).toBe('placeholder');
  });
});

describe('checkAddressee — the email opens with the applicant\'s own name', () => {
  test('the template greeting passes', () => {
    const { body } = offerEmail.composeOfferEmail({ applicantName: 'Jane Smith', positionTitle: 'OT' });
    expect(layout.checkAddressee({ applicantName: 'Jane Smith', body })).toEqual({ ok: true, firstName: 'Jane' });
  });
  test('formatting marks and a "Dear" greeting still pass', () => {
    expect(layout.checkAddressee({ applicantName: 'Jane Smith', body: '**Dear Jane Smith,**\n\nWelcome.' }).ok).toBe(true);
  });
  test.each([
    ['Hi [Name],\n\nWelcome.', 'greeting_placeholder'],
    ['Hi {name},\n\nWelcome.', 'greeting_placeholder'],
    ['Hi Jane,\n\nPlease pass this to [First Name].', 'greeting_placeholder'],
    ['Hi Candidate,\n\nWelcome.', 'greeting_name_mismatch'],
    ['Hi there,\n\nWelcome.', 'greeting_name_mismatch'],
    ['Hi Janet,\n\nWelcome.', 'greeting_name_mismatch'],
    ['Welcome to the team.', 'greeting_name_mismatch'],
  ])('%j is refused (%s)', (body, code) => {
    const r = layout.checkAddressee({ applicantName: 'Jane Smith', body });
    expect(r).toMatchObject({ ok: false, code });
    expect(r.error).toMatch(/Jane|name/);
  });
  test('a placeholder or missing applicant name is refused whatever the body says', () => {
    expect(layout.checkAddressee({ applicantName: 'Applicant', body: 'Hi Applicant,' })).toMatchObject({ ok: false, code: 'applicant_name_placeholder' });
    expect(layout.checkAddressee({ applicantName: '', body: 'Hi there,' })).toMatchObject({ ok: false, code: 'applicant_name_missing' });
    expect(layout.checkAddressee({ applicantName: 'jo@x.test', body: 'Hi jo@x.test,' })).toMatchObject({ ok: false, code: 'applicant_name_placeholder' });
  });
});

describe('renderEmail — the professional layout and the Admin Team signature', () => {
  const body = 'Hi Jane,\n\nPlease **read** the letter.\n\nWarmly,\nAnn\nDirector | Opal Therapy';

  test('Outlook gets the logo by Content-ID, as an inline image', () => {
    const r = layout.renderEmail({ body, practice: PRACTICE, logo: 'cid' });
    expect(r.html).toContain('src="cid:opal-therapy-logo"');
    expect(r.inlineImages).toHaveLength(1);
    expect(r.inlineImages[0]).toMatchObject({ contentId: 'opal-therapy-logo', contentType: 'image/png', name: 'opal-therapy-logo.png' });
    expect(r.inlineImages[0].bytes.slice(1, 4).toString()).toBe('PNG');
  });

  test('the preview is the same HTML with the logo inline as data', () => {
    const cid = layout.renderEmail({ body, practice: PRACTICE, logo: 'cid' });
    const data = layout.renderEmail({ body, practice: PRACTICE, logo: 'data' });
    expect(data.inlineImages).toEqual([]);
    expect(data.html.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/, 'cid:opal-therapy-logo')).toBe(cid.html);
  });

  test('one signature: the old personal sign-off is replaced by the Admin Team block', () => {
    const r = layout.renderEmail({ body, practice: PRACTICE });
    expect(r.html).toContain('Opal Therapy Admin Team');
    expect(r.html).toContain('Phone 0484 827 212');
    expect(r.html).toContain('ABN 49 699 791 958');
    expect(r.html).toContain('<strong>read</strong>');
    expect(r.html).not.toContain('Warmly');
    expect(r.html).not.toContain('Director | Opal Therapy');
    expect(r.html).toMatch(/<table role="presentation" width="600"/);
  });

  test('the plain-text fallback carries the words and the signature', () => {
    const r = layout.renderEmail({ body, practice: PRACTICE });
    expect(r.text).toBe('Hi Jane,\n\nPlease read the letter.\n\nKind regards,\n\nOpal Therapy Admin Team\nOpal Therapy\n'
      + 'Phone 0484 827 212  |  admin@opal.test\n1 Test St, Perth WA\nABN 49 699 791 958\n');
  });

  test('applicant text is escaped in the HTML', () => {
    expect(layout.renderEmail({ body: 'Hi <Jane>,' }).html).toContain('Hi &lt;Jane&gt;,');
  });

  test('a body that ends without a sign-off keeps its last paragraph', () => {
    expect(layout.stripTrailingSignOff('Hi Jane,\n\nSee you Monday.')).toBe('Hi Jane,\n\nSee you Monday.');
  });
});

describe('the three templates leave the signature to the layout', () => {
  test.each([
    ['offer', () => offerEmail.composeOfferEmail({ applicantName: 'Jo Bloggs', positionTitle: 'OT' }).body],
    ['pack', () => packEmail.composePackEmail({ applicantName: 'Jo Bloggs' }).body],
    ['induction', () => induction.composeInductionEmail({ applicantName: 'Jo Bloggs' }).body],
  ])('%s opens with the name and passes the guard', (_, body) => {
    expect(body()).toMatch(/^Hi Jo,/);
    expect(body()).not.toMatch(/Warmly|Director \|/);
    expect(layout.checkAddressee({ applicantName: 'Jo Bloggs', body: body() }).ok).toBe(true);
  });
});

describe('previewPayload', () => {
  test('carries the verdict with the rendered email', () => {
    const ok = layout.previewPayload({ to: 'jo@x.test', subject: 'S', body: 'Hi Jo,\n\nHello.', applicantName: 'Jo Bloggs', practice: PRACTICE });
    expect(ok).toMatchObject({ to: 'jo@x.test', subject: 'S', sendable: true, check: { ok: true } });
    expect(ok.html).toContain('data:image/png;base64,');
    const bad = layout.previewPayload({ to: 'jo@x.test', subject: 'S', body: 'Hi [Name],', applicantName: 'Jo Bloggs', practice: PRACTICE });
    expect(bad).toMatchObject({ sendable: false, check: { ok: false, code: 'greeting_placeholder' } });
  });
});

describe('graph-mail.createDraft — inline images', () => {
  test('inline pictures go as isInline file attachments beside the main attachment', async () => {
    const gm = require('../graph-mail');
    axios.post.mockResolvedValue({ data: { id: 'm1', webLink: 'https://outlook.test/m1' } });
    const r = layout.renderEmail({ body: 'Hi Jo,', practice: PRACTICE });
    const out = await gm.createDraft({
      accessToken: 't', to: 'jo@x.test', subject: 'S', html: r.html, inlineImages: r.inlineImages,
      attachment: Buffer.from('zip'), attachmentName: 'pack.zip', attachmentMime: 'application/zip',
    });
    expect(out.ok).toBe(true);
    const sent = axios.post.mock.calls[0][1];
    expect(sent.attachments).toHaveLength(2);
    expect(sent.attachments[0]).toMatchObject({ name: 'pack.zip', contentType: 'application/zip' });
    expect(sent.attachments[0].isInline).toBeUndefined();
    expect(sent.attachments[1]).toMatchObject({ name: 'opal-therapy-logo.png', contentId: 'opal-therapy-logo', isInline: true, contentType: 'image/png' });
    expect(Buffer.from(sent.attachments[1].contentBytes, 'base64').equals(r.inlineImages[0].bytes)).toBe(true);
  });
});
