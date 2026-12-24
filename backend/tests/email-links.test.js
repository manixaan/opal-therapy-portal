'use strict';

/**
 * Email + link-building unit tests (Stage 1 launch blockers).
 * The load-bearing properties: every emailed link derives from APP_BASE_URL,
 * localhost can never leak outside development/test, the three delivery
 * states (sent / skipped / failed) are distinguishable, and no secret
 * material appears in results or fallback logs.
 */

const ORIGINAL_ENV = { ...process.env };

function fresh(env) {
  jest.resetModules();
  process.env = { ...ORIGINAL_ENV };
  delete process.env.APP_BASE_URL;
  for (const k of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'EMAIL_FROM']) delete process.env[k];
  Object.assign(process.env, env);
  return require('../email');
}

afterEach(() => { process.env = { ...ORIGINAL_ENV }; jest.resetModules(); });

describe('getBaseUrl / buildRegisterUrl', () => {
  test('uses APP_BASE_URL verbatim (trailing slash stripped)', () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test/' });
    expect(email.getBaseUrl()).toBe('https://portal.example.test');
    expect(email.buildRegisterUrl('tok/1')).toBe('https://portal.example.test/register?token=tok%2F1');
  });

  test('falls back to localhost ONLY in development/test', () => {
    const email = fresh({ NODE_ENV: 'test' });
    expect(email.getBaseUrl()).toBe('http://localhost:5001');
  });

  test('REFUSES to build a localhost link in staging and production', () => {
    for (const NODE_ENV of ['staging', 'production']) {
      const email = fresh({ NODE_ENV });
      expect(() => email.getBaseUrl()).toThrow(/APP_BASE_URL/);
    }
  });
});

describe('delivery states', () => {
  test('unconfigured email → skipped:true with a usable registerUrl (no crash, no false success)', async () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    const result = await email.sendInviteEmail({ toEmail: 'x@y.test', inviteToken: 'tok', role: 'therapist' });
    expect(result.skipped).toBe(true);
    expect(result.sent).toBeUndefined();
    expect(result.registerUrl).toBe('https://portal.example.test/register?token=tok');
  });

  test('configured + working transporter → sent:true with messageId', async () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    let captured = null;
    email._setTransporterForTests({ sendMail: async (opts) => { captured = opts; return { messageId: 'mid-1' }; } });
    const result = await email.sendInviteEmail({ toEmail: 'x@y.test', inviteToken: 'tok', role: 'therapist' });
    expect(result.sent).toBe(true);
    expect(result.messageId).toBe('mid-1');
    expect(captured.html).toContain('https://portal.example.test/register?token=tok');
    expect(captured.html).not.toContain('localhost');
  });

  test('failing transporter → throws (the route converts this to emailFailed + manual link)', async () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    email._setTransporterForTests({ sendMail: async () => { throw new Error('SMTP 550'); } });
    await expect(email.sendInviteEmail({ toEmail: 'x@y.test', inviteToken: 'tok', role: 'therapist' }))
      .rejects.toThrow('SMTP 550');
  });
});

describe('reset + verification links follow the same base-URL rules', () => {
  test('password reset link uses APP_BASE_URL', async () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    let captured = null;
    email._setTransporterForTests({ sendMail: async (o) => { captured = o; return { messageId: 'm' }; } });
    await email.sendPasswordResetEmail({ toEmail: 'x@y.test', token: 'rt-1', name: 'X' });
    expect(captured.html).toContain('https://portal.example.test/');
    expect(captured.html).toContain('rt-1');
    expect(captured.html).not.toContain('localhost');
  });

  test('verification link uses APP_BASE_URL', async () => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    let captured = null;
    email._setTransporterForTests({ sendMail: async (o) => { captured = o; return { messageId: 'm' }; } });
    await email.sendVerificationEmail({ toEmail: 'x@y.test', token: 'vt-1', name: 'X' });
    expect(captured.html).toContain('https://portal.example.test/');
    expect(captured.html).toContain('vt-1');
    expect(captured.html).not.toContain('localhost');
  });
});

describe('no secrets leak', () => {
  test('send results never contain the SMTP password; skipped-mode console output logs the link only', async () => {
    const logs = [];
    const spy = jest.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    try {
      const email = fresh({ APP_BASE_URL: 'https://portal.example.test', EMAIL_PASS: 'sup3r-secret-pass' });
      // PASS set but HOST/USER missing → still skipped mode
      const result = await email.sendInviteEmail({ toEmail: 'x@y.test', inviteToken: 'tok', role: 'therapist' });
      expect(JSON.stringify(result)).not.toContain('sup3r-secret-pass');
      expect(logs.join('\n')).not.toContain('sup3r-secret-pass');
    } finally { spy.mockRestore(); }
  });

  test('outside development, skipped-mode logs never contain a token link (audit M-6)', async () => {
    const logs = [];
    const spy = jest.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    try {
      const email = fresh({ NODE_ENV: 'production', APP_BASE_URL: 'https://portal.example.test' });
      const results = [
        await email.sendInviteEmail({ toEmail: 'a@y.test', inviteToken: 'tok-invite-secret', role: 'therapist' }),
        await email.sendVerificationEmail({ toEmail: 'b@y.test', token: 'tok-verify-secret', name: 'B' }),
        await email.sendPasswordResetEmail({ toEmail: 'c@y.test', token: 'tok-reset-secret', name: 'C' }),
        await email.sendOnboardingInviteEmail({ toEmail: 'd@y.test', inviteToken: 'tok-onboard-secret', displayName: 'D' }),
      ];
      // The link still comes back to the caller (copy-link mode) …
      expect(results.every((r) => r.skipped)).toBe(true);
      expect(JSON.stringify(results)).toContain('tok-invite-secret');
      // … but never reaches the log stream.
      const out = logs.join('\n');
      expect(out).not.toMatch(/tok-(invite|verify|reset|onboard)-secret/);
      expect(out).toMatch(/withheld/);
    } finally { spy.mockRestore(); }
  });

  test('in development, skipped-mode logs still print the link for the local workflow', async () => {
    const logs = [];
    const spy = jest.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    try {
      const email = fresh({ NODE_ENV: 'development' });
      await email.sendVerificationEmail({ toEmail: 'b@y.test', token: 'tok-dev-verify', name: 'B' });
      expect(logs.join('\n')).toContain('tok-dev-verify');
    } finally { spy.mockRestore(); }
  });

  test('env-validation now treats APP_BASE_URL as boot-critical (https) in strict envs', () => {
    jest.resetModules();
    const { validateEnvironment } = require('../env-validation');
    const base = {
      NODE_ENV: 'staging', SESSION_SECRET: 'x'.repeat(40), TOKEN_ENCRYPTION_KEY: 'a'.repeat(64),
      DB_PASSWORD: 'p', ALLOWED_ORIGINS: 'https://x', MICROSOFT_CLIENT_ID: 'i',
      MICROSOFT_CLIENT_SECRET: 's', MICROSOFT_REDIRECT_URI: 'https://x/cb', SPLOSE_API_KEY: 'k',
    };
    expect(validateEnvironment(base).ok).toBe(false); // APP_BASE_URL missing
    expect(validateEnvironment({ ...base, APP_BASE_URL: 'http://insecure' }).ok).toBe(false);
    expect(validateEnvironment({ ...base, APP_BASE_URL: 'https://portal.example.test' }).ok).toBe(true);
  });
});

describe('invoice emails: company name + reply-to', () => {
  test('fromName keeps the SMTP mailbox address; replyTo goes to the invoice contact', async () => {
    const email = fresh({ EMAIL_FROM: 'Opal Therapy <mailer@opal.test>' });
    let captured = null;
    email._setTransporterForTests({ sendMail: async (o) => { captured = o; return { messageId: 'm' }; } });
    await email.sendTemplated({ to: 'pm@pm.test', subject: 'Invoice', html: '<p>x</p>', text: 'x',
      fromName: 'Opal Therapy Pty Ltd', replyTo: 'ann.mathew@opaltherapy.com.au' });
    expect(captured.from).toBe('"Opal Therapy Pty Ltd" <mailer@opal.test>');
    expect(captured.replyTo).toBe('ann.mathew@opaltherapy.com.au');
  });
  test('a bad reply-to is dropped; no fromName keeps the default From', async () => {
    const email = fresh({ EMAIL_FROM: 'Opal Therapy <mailer@opal.test>' });
    let captured = null;
    email._setTransporterForTests({ sendMail: async (o) => { captured = o; return { messageId: 'm' }; } });
    await email.sendTemplated({ to: 'pm@pm.test', subject: 'Invoice', html: 'x', text: 'x', replyTo: 'a@b.c\r\nBcc: x@y.z' });
    expect(captured.from).toBe('Opal Therapy <mailer@opal.test>');
    expect(captured.replyTo).toBeUndefined();
  });
});

describe('account emails wear the portal theme (Dec 2026)', () => {
  const to = 'x@y.test';
  const SENDS = {
    invite: (e) => e.sendInviteEmail({ toEmail: to, inviteToken: 't', role: 'therapist', displayName: '<img src=x>', invitedBy: '<b>A</b>' }),
    onboarding: (e) => e.sendOnboardingInviteEmail({ toEmail: to, inviteToken: 't', displayName: '<img src=x>', roleTitle: '<b>OT</b>' }),
    welcome: (e) => e.sendWelcomeEmail({ toEmail: to, name: '<img src=x>', role: 'therapist' }),
    verify: (e) => e.sendVerificationEmail({ toEmail: to, token: 't', name: '<img src=x>' }),
    reset: (e) => e.sendPasswordResetEmail({ toEmail: to, token: 't', name: '<img src=x>' }),
    approved: (e) => e.sendAccountApprovedEmail({ toEmail: to, name: '<img src=x>', role: 'therapist' }),
    login: (e) => e.sendEmployeeLoginInviteEmail({ toEmail: to, displayName: '<img src=x>', roleTitle: '<b>OT</b>', temporaryPassword: 'a<b>c' }),
  };
  test.each(Object.keys(SENDS))('%s: portal teal, inline logo, user text escaped', async (key) => {
    const email = fresh({ APP_BASE_URL: 'https://portal.example.test' });
    let sent = null;
    email._setTransporterForTests({ sendMail: async (o) => { sent = o; return { messageId: 'm' }; } });
    await SENDS[key](email);
    expect(sent.html).toContain('#0f7c6c');
    expect(sent.html).not.toMatch(/#5b6af0|🌿|&#127807;/);
    expect(sent.html).not.toMatch(/<img src=x>|<b>|undefined|null/);
    expect(sent.attachments).toHaveLength(1);
    expect(sent.html).toContain(`src="cid:${sent.attachments[0].cid}"`);
  });
});
