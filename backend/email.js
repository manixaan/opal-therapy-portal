/**
 * EMAIL SERVICE
 *
 * Sends transactional emails using nodemailer.
 * Configure via .env — works with any SMTP provider including:
 *   - Microsoft 365 (smtp.office365.com:587)
 *   - Gmail (smtp.gmail.com:587, needs app password)
 *   - SendGrid / Mailgun / SES (use their SMTP bridge)
 *
 * Required .env vars:
 *   EMAIL_HOST      e.g. smtp.office365.com
 *   EMAIL_PORT      e.g. 587
 *   EMAIL_SECURE    true (port 465) | false (port 587 with STARTTLS)
 *   EMAIL_USER      your@email.com
 *   EMAIL_PASS      your SMTP password or app password
 *   EMAIL_FROM      Opal Therapy <your@email.com>
 *   APP_BASE_URL    https://your-app-domain.com  (for invite links)
 */

'use strict';

const nodemailer = require('nodemailer');
const mail = require('./account-email-layout');

// ── Transport ────────────────────────────────────────────────────────────────

let transporter = null;

function useGraph() {
  return String(process.env.EMAIL_TRANSPORT || '').trim().toLowerCase() === 'graph';
}

function getTransporter() {
  if (transporter) return transporter;

  // Microsoft Graph (EMAIL_TRANSPORT=graph): sends as EMAIL_SENDER with the
  // portal's app registration — no mailbox password. See graph-mail-transport.js.
  if (useGraph()) {
    const gm = require('./graph-mail-transport');
    if (!gm.isGraphMailConfigured()) {
      console.warn('⚠️  EMAIL_TRANSPORT=graph but EMAIL_SENDER / MICROSOFT_CLIENT_ID / _SECRET / _TENANT_ID are not all set — emails will be skipped');
      return null;
    }
    transporter = gm.createGraphTransport();
    return transporter;
  }

  const host    = process.env.EMAIL_HOST;
  const port    = parseInt(process.env.EMAIL_PORT || '587', 10);
  const secure  = process.env.EMAIL_SECURE === 'true'; // true = TLS on connect (port 465)
  const user    = process.env.EMAIL_USER;
  const pass    = process.env.EMAIL_PASS;

  if (!host || !user || !pass) {
    console.warn('⚠️  EMAIL_HOST / EMAIL_USER / EMAIL_PASS not configured — invite emails will be logged only');
    return null;
  }

  transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: process.env.NODE_ENV === 'production' },
  });

  return transporter;
}

/** Returns true if email is fully configured. */
function isEmailConfigured() {
  if (useGraph()) return require('./graph-mail-transport').isGraphMailConfigured();
  return !!(process.env.EMAIL_HOST && process.env.EMAIL_USER && process.env.EMAIL_PASS);
}

// Test hooks: inject a fake transporter / reset the cached one so unit tests
// can exercise the sent/skipped/failed paths without touching the network.
function _setTransporterForTests(t) { transporter = t; }
function _resetTransporter() { transporter = null; }

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Log a register / verify / reset / onboarding link when email is not
 * configured — ONLY in development (audit M-6). Each of these links is a
 * credential: anyone reading a staging or production log stream could use it
 * to take over the account. Elsewhere the owner gets the link from the
 * portal's own copy-link flow instead.
 */
function logLinkForDevelopment(label, url) {
  if (process.env.NODE_ENV === 'development') {
    console.log(`    ${label}: ${url}`);
  } else {
    console.log(`    ${label}: (withheld — links are only logged when NODE_ENV=development)`);
  }
}

const FROM = () => process.env.EMAIL_FROM || `Opal Therapy <${process.env.EMAIL_SENDER || process.env.EMAIL_USER}>`;

/**
 * Base URL for every emailed link (invite/verify/reset). APP_BASE_URL is
 * REQUIRED outside development/test (enforced at boot by env-validation and
 * again here): a localhost link delivered to a real user is worse than a
 * hard error, so this fails loudly rather than guessing.
 */
function getBaseUrl() {
  const configured = process.env.APP_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');
  const env = process.env.NODE_ENV || 'development';
  if (env !== 'development' && env !== 'test') {
    throw new Error('APP_BASE_URL is not set — refusing to build a localhost link outside development/test');
  }
  return 'http://localhost:5001';
}
const BASE = getBaseUrl;

/** Registration URL for an invite token — single source of truth for the link shape. */
function buildRegisterUrl(inviteToken) {
  return `${BASE()}/register?token=${encodeURIComponent(inviteToken)}`;
}

function roleLabel(role) {
  return { owner: 'Practice Owner', admin: 'Administrator', therapist: 'Therapist', read_only: 'Read-only user' }[role] || role;
}

/**
 * Escape user-supplied values before interpolating them into HTML email
 * bodies (names, display-name hints, inviter names). Without this, a value
 * like `<img src=x onerror=…>` would be delivered to the recipient as live
 * markup inside a trusted practice email.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ── Email: User Invite ────────────────────────────────────────────────────────

/**
 * Send an invite email to a new team member.
 * @param {object} opts
 * @param {string} opts.toEmail        Recipient email
 * @param {string} opts.inviteToken    The invite token stored in user_invites
 * @param {string} opts.role           'owner' | 'admin' | 'therapist'
 * @param {string} [opts.displayName]  Optional "Hi [name]" personalisation
 * @param {string} [opts.invitedBy]    Name of the person who sent the invite
 * @param {string} [opts.orgName]      Organisation name, e.g. "Opal Therapy"
 */
async function sendInviteEmail({ toEmail, inviteToken, role, displayName, invitedBy, orgName }) {
  const registerUrl = buildRegisterUrl(inviteToken);
  const greeting    = displayName ? `Hi ${escapeHtml(displayName)},` : 'Hello,';
  const org         = escapeHtml(orgName || 'Opal Therapy');
  const sender      = escapeHtml(invitedBy || 'The practice owner');
  const roleName    = escapeHtml(roleLabel(role));

  const html = mail.layout({
    org,
    title: `You're invited to join ${org}`,
    preheader: `${sender} has invited you to the ${org} portal. Create your account to get started.`,
    body: [
      mail.p(greeting),
      mail.p(`${sender} has invited you to join ${mail.strong(org)} on our staff portal.`),
      mail.facts([['Your role', roleName], ['Your sign-in email', escapeHtml(toEmail)]]),
      mail.p("Create your account to get started. You'll choose a password, then set up your profile when you first sign in."),
      mail.button(registerUrl, 'Create my account'),
      mail.linkFallback(registerUrl),
      mail.small("This invitation is just for you, so please don't forward it. If you weren't expecting it, you can ignore this email."),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.<br>Please do not reply to this email.`,
  });

  const text = `
You have been invited to join ${org} as a ${roleName}.

Create your account here:
${registerUrl}

This invitation is for ${toEmail} only.
If you weren't expecting this, you can ignore it.
`.trim();

  const mailOptions = {
    from:    FROM(),
    to:      toEmail,
    subject: `You're invited to ${org}`,
    text,
    html,
    attachments: [mail.logoAttachment()],
  };

  const transport = getTransporter();
  if (!transport) {
    // Email not configured — log the invite link so the owner can share it manually
    console.log(`\n📧  [EMAIL SKIPPED — not configured]`);
    console.log(`    To: ${toEmail}`);
    console.log(`    Role: ${roleName}`);
    logLinkForDevelopment('Register link', registerUrl);
    return { skipped: true, registerUrl };
  }

  const info = await transport.sendMail(mailOptions);
  console.log(`📧  Invite email sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId, registerUrl };
}

// ── Email: Onboarding invitation ─────────────────────────────────────────────

/** Onboarding URL for an invite token — single source of truth for the shape. */
function buildOnboardingInviteUrl(inviteToken) {
  return `${BASE()}/onboarding-invite?token=${encodeURIComponent(inviteToken)}`;
}

/**
 * Invite a new starter to complete their onboarding in the portal.
 *
 * WHAT THIS EMAIL DELIBERATELY DOES NOT CONTAIN
 * ─────────────────────────────────────────────
 *  • No temporary password. The recipient sets their own through the link.
 *  • No employment terms, salary, or personal details — an email is forwarded,
 *    quoted and archived in places the practice does not control.
 *  • No attachments and no completed forms. Everything sensitive is collected
 *    inside the authenticated portal, which is the entire point of the
 *    feature: the old model of emailing a starter pack around as a ZIP is
 *    exactly what this replaces.
 *
 * The email carries one thing: a secure link, and a plain description of what
 * the person will be asked to do when they follow it.
 */
async function sendOnboardingInviteEmail({
  toEmail, inviteToken, displayName, roleTitle, startDate, dueAt, invitedBy, orgName,
}) {
  const onboardingUrl = buildOnboardingInviteUrl(inviteToken);
  const org = escapeHtml(orgName || 'Opal Therapy');
  const greeting = displayName ? `Hi ${escapeHtml(displayName)},` : 'Hello,';
  const sender = escapeHtml(invitedBy || 'The practice owner');
  const role = roleTitle ? escapeHtml(roleTitle) : null;

  const fmtDate = (d) => {
    if (!d) return null;
    const parsed = new Date(d);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toLocaleDateString('en-AU', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Perth',
    });
  };
  const start = fmtDate(startDate);
  const due = fmtDate(dueAt);

  const html = mail.layout({
    org,
    title: `Welcome to ${org}`,
    preheader: 'Your secure link to start your onboarding.',
    body: [
      mail.p(greeting),
      mail.p(`We are pleased to begin your onboarding${role ? ` for ${mail.strong(role)}` : ''}.`),
      mail.facts([['Start date', start && escapeHtml(start)], ['Please complete by', due && escapeHtml(due)]]),
      mail.p('Please use the secure link below to complete your onboarding. You will create your own password on the first screen.'),
      mail.button(onboardingUrl, 'Start my onboarding'),
      mail.p('The onboarding portal will guide you through:'),
      mail.list([
        'your employment documents',
        'your payroll, tax and superannuation information',
        'your professional credentials',
        'NDIS requirements',
        'Opal Therapy policies',
        'required training',
      ]),
      mail.p('You can save your progress and come back at any time. Everything you provide is entered securely in the portal — please do not email us documents containing your tax file number or bank details.'),
      mail.linkFallback(onboardingUrl),
      mail.small(`This invitation is for ${mail.strong(escapeHtml(toEmail))} only. If you were not expecting it, please let ${sender} know.`),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.<br>Please do not reply to this email.`,
  });

  const text = `
${displayName ? `Hi ${displayName},` : 'Hello,'}

We are pleased to begin your onboarding${roleTitle ? ` for ${roleTitle}` : ''} at ${orgName || 'Opal Therapy'}.
${start ? `\nStart date: ${start}` : ''}${due ? `\nPlease complete by: ${due}` : ''}

Please use the secure link below to complete your onboarding. You will create
your own password on the first screen.

${onboardingUrl}

The onboarding portal will guide you through:
  - your employment documents
  - your payroll, tax and superannuation information
  - your professional credentials
  - NDIS requirements
  - Opal Therapy policies
  - required training

You can save your progress and come back at any time. Everything you provide is
entered securely in the portal — please do not email us documents containing
your tax file number or bank details.

This invitation is for ${toEmail} only.
`.trim();

  const transport = getTransporter();
  if (!transport) {
    // Not configured — surface the link so the owner can deliver it manually.
    // The link is logged; nothing about the person is.
    console.log('\n📧  [ONBOARDING INVITE SKIPPED — email not configured]');
    console.log(`    To: ${toEmail}`);
    logLinkForDevelopment('Onboarding link', onboardingUrl);
    return { skipped: true, onboardingUrl };
  }

  const info = await transport.sendMail({
    from: FROM(),
    to: toEmail,
    subject: `Welcome to ${orgName || 'Opal Therapy'} — start your onboarding`,
    text,
    html,
    attachments: [mail.logoAttachment()],
  });
  console.log(`📧  Onboarding invite sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId, onboardingUrl };
}

// ── Email: Registration Confirmation ─────────────────────────────────────────

/**
 * Send a welcome email after account creation.
 */
async function sendWelcomeEmail({ toEmail, name, role, orgName }) {
  const org      = escapeHtml(orgName || 'Opal Therapy');
  const appUrl   = BASE();
  const roleName = escapeHtml(roleLabel(role));
  name           = escapeHtml(name);

  const html = mail.layout({
    org,
    title: `Welcome to ${org}, ${name}`,
    preheader: 'Your account is ready. Complete your profile to get started.',
    body: [
      mail.p(`Your account has been created. You are set up as a ${mail.strong(roleName)}.`),
      mail.p('Complete your profile to get started — especially your work location, which the portal uses for travel calculations.'),
      mail.button(appUrl, 'Open the portal'),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.`,
  });

  const transport = getTransporter();
  if (!transport) {
    console.log(`📧  [EMAIL SKIPPED] Welcome email for ${toEmail}`);
    return { skipped: true };
  }

  const info = await transport.sendMail({
    from:    FROM(),
    to:      toEmail,
    subject: `Welcome to ${org}!`,
    html,
    attachments: [mail.logoAttachment()],
    text: `Welcome to ${org}, ${name}!\n\nYour account is ready. Visit ${appUrl} to complete your profile.`,
  });
  console.log(`📧  Welcome email sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId };
}

// ── Email: Email Verification ─────────────────────────────────────────────────

/**
 * Send a verification email after signup.
 * @param {object} opts
 * @param {string} opts.toEmail
 * @param {string} opts.token       — raw verification token
 * @param {string} [opts.name]
 */
async function sendVerificationEmail({ toEmail, token, name }) {
  const org      = 'Opal Therapy';
  const verifyUrl = `${BASE()}/verify-email?token=${encodeURIComponent(token)}`;
  const greeting  = name ? `Hi ${escapeHtml(name)},` : 'Hello,';

  const html = mail.layout({
    org,
    title: 'Verify your email address',
    preheader: `One click to finish setting up your ${org} account.`,
    body: [
      mail.p(greeting),
      mail.p(`To complete your ${org} account setup, please verify your email address.`),
      mail.button(verifyUrl, 'Verify my email'),
      mail.linkFallback(verifyUrl),
      mail.small(`This link expires in ${mail.strong('24 hours')}. If you didn't create an account, you can safely ignore this email.`),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.`,
  });

  const transport = getTransporter();
  if (!transport) {
    console.log(`📧  [EMAIL SKIPPED] Verification email for ${toEmail}`);
    logLinkForDevelopment('Verify URL', verifyUrl);
    return { skipped: true, verifyUrl };
  }

  const info = await transport.sendMail({
    from:    FROM(),
    to:      toEmail,
    subject: `Verify your email — ${org}`,
    html,
    attachments: [mail.logoAttachment()],
    text: `${greeting}\n\nVerify your ${org} account: ${verifyUrl}\n\nThis link expires in 24 hours.`,
  });
  console.log(`📧  Verification email sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId };
}

// ── Email: Password Reset ─────────────────────────────────────────────────────

/**
 * Send a password reset email.
 * @param {object} opts
 * @param {string} opts.toEmail
 * @param {string} opts.token       — raw reset token
 * @param {string} [opts.name]
 */
async function sendPasswordResetEmail({ toEmail, token, name }) {
  const org       = 'Opal Therapy';
  const resetUrl  = `${BASE()}/reset-password?token=${encodeURIComponent(token)}`;
  const greeting  = name ? `Hi ${escapeHtml(name)},` : 'Hello,';

  const html = mail.layout({
    org,
    title: 'Reset your password',
    preheader: 'Choose a new password. This link expires in 1 hour.',
    body: [
      mail.p(greeting),
      mail.p(`We received a request to reset the password for your ${org} account. Use the button below to choose a new one.`),
      mail.button(resetUrl, 'Reset my password'),
      mail.linkFallback(resetUrl),
      mail.small(`This link expires in ${mail.strong('1 hour')} and can only be used once. If you didn't request a password reset, you can safely ignore this email — your password won't change.`),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.`,
  });

  const transport = getTransporter();
  if (!transport) {
    console.log(`📧  [EMAIL SKIPPED] Password reset email for ${toEmail}`);
    logLinkForDevelopment('Reset URL', resetUrl);
    return { skipped: true, resetUrl };
  }

  const info = await transport.sendMail({
    from:    FROM(),
    to:      toEmail,
    subject: `Reset your password — ${org}`,
    html,
    attachments: [mail.logoAttachment()],
    text: `${greeting}\n\nReset your ${org} password: ${resetUrl}\n\nThis link expires in 1 hour and can only be used once.`,
  });
  console.log(`📧  Password reset email sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId };
}

// ── Email: a change to how someone signs in ───────────────────────────────────

/** `message` is one fixed sentence from two-factor.js, never typed text. */
async function sendSecurityNotice({ toEmail, name, message }) {
  const org = 'Opal Therapy';
  const transport = getTransporter();
  if (!transport) return { skipped: true };
  const next = 'If this was you, there is nothing to do. If not, tell the practice owner straight away and change your password.';
  await transport.sendMail({
    from: FROM(), to: toEmail, subject: `Your sign-in was changed — ${org}`,
    html: mail.layout({
      org, title: 'Your sign-in was changed', preheader: message,
      body: [mail.p(name ? `Hi ${escapeHtml(name)},` : 'Hello,'), mail.p(message), mail.p(next)].join(''),
      footer: `Sent by ${org} from the Opal Therapy Portal.`,
    }),
    attachments: [mail.logoAttachment()],
    text: `${message}\n\n${next}`,
  });
  return { sent: true };
}

// ── Email: Account Approved ───────────────────────────────────────────────────

/**
 * Notify a user that their account has been approved by an admin.
 */
async function sendAccountApprovedEmail({ toEmail, name, role }) {
  const org      = 'Opal Therapy';
  const appUrl   = BASE();
  const roleName = escapeHtml(roleLabel(role));
  const greeting = name ? `Hi ${escapeHtml(name)},` : 'Hello,';

  const html = mail.layout({
    org,
    title: 'Your account is approved',
    preheader: `You can now sign in to the ${org} portal.`,
    body: [
      mail.p(greeting),
      mail.p(`Your ${org} account has been approved by the practice administrator. You can now sign in to the portal.`),
      mail.facts([['Your role', roleName]]),
      mail.button(`${appUrl}/login`, 'Sign in'),
      mail.p("If you haven't completed your profile yet, you'll be guided through it when you first sign in."),
    ].join(''),
    footer: `Sent by ${org} from the Opal Therapy Portal.`,
  });

  const transport = getTransporter();
  if (!transport) {
    console.log(`📧  [EMAIL SKIPPED] Account approved email for ${toEmail}`);
    return { skipped: true };
  }

  const info = await transport.sendMail({
    from:    FROM(),
    to:      toEmail,
    subject: `Your ${org} account is approved`,
    html,
    attachments: [mail.logoAttachment()],
    text: `${greeting}\n\nYour ${org} account has been approved as ${roleName}. Sign in at: ${appUrl}/login`,
  });
  console.log(`📧  Account approved email sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId };
}

/**
 * Sign-in details for a new starter whose account the Owner has just created.
 *
 * DIFFERENT FROM sendOnboardingInviteEmail, and the difference is the point.
 * That one carries a single-use link on which the recipient CHOOSES a
 * password. This one is for the other path the practice uses: the Owner has
 * created the account and the system has issued a temporary password.
 *
 * WHETHER THE PASSWORD TRAVELS IN THIS EMAIL IS THE OWNER'S CALL, NOT OURS.
 * `temporaryPassword` is optional. Omit it and the email says the practice
 * will pass the password on separately — which is the safer habit, because an
 * email is forwarded, quoted and archived in places nobody controls. Include
 * it and the email is self-contained, which is what a practice with one
 * administrator and a new starter on a phone will actually want. The portal
 * records which way it went (onboarding_email_dispatches) and neither choice
 * is made silently.
 *
 * What is NOT negotiable: the password is temporary, expires, and cannot reach
 * anything except the change-password screen until it is replaced. That is
 * enforced server-side at requireAuth, not by this email's wording.
 */
async function sendEmployeeLoginInviteEmail({
  toEmail, displayName, roleTitle, orgName, invitedBy, temporaryPassword, startDate,
}) {
  const loginUrl = `${BASE()}/login`;
  const org = escapeHtml(orgName || 'Opal Therapy');
  const greeting = displayName ? `Hi ${escapeHtml(String(displayName).split(' ')[0])},` : 'Hello,';
  const sender = escapeHtml(invitedBy || 'The practice owner');
  const role = roleTitle ? escapeHtml(roleTitle) : null;

  const fmtDate = (d) => {
    if (!d) return null;
    const parsed = new Date(d);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toLocaleDateString('en-AU', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Perth',
    });
  };
  const start = fmtDate(startDate);

  const html = mail.layout({
    org,
    title: `Your ${org} account is ready`,
    preheader: 'Your sign-in details for the portal.',
    body: [
      mail.p(greeting),
      mail.p(`Thank you for returning your forms${role ? ` for ${mail.strong(role)}` : ''}. Your portal account is set up and waiting for you.`),
      mail.facts([
        ['Start date', start && escapeHtml(start)],
        ['Sign-in email', escapeHtml(toEmail)],
        temporaryPassword
          ? ['Temporary password', `<code style="font-family:Consolas,Menlo,monospace;font-size:16px">${escapeHtml(temporaryPassword)}</code>`]
          : ['Password', 'we will pass this on to you separately'],
      ]),
      mail.button(loginUrl, 'Sign in'),
      mail.linkFallback(loginUrl),
      mail.p(`${mail.strong('You will be asked to choose your own password straight away.')} The temporary one stops working as soon as you replace it.`),
      mail.p('After that you will go to <em>Complete your onboarding</em>, where the details you gave us on the forms are already filled in. You will mostly be checking that we have them right, and adding anything we are still missing:'),
      mail.list([
        'your personal and emergency contact details',
        'your tax and superannuation information',
        'your professional credentials',
        'the policies we need you to read and acknowledge',
      ]),
      mail.p('You can save as you go and come back at any time.'),
      mail.p('If anything looks wrong, or you did not expect this email, just reply and let us know.'),
    ].join(''),
    footer: `${sender}<br>${org}`,
  });

  const text = [
    greeting,
    '',
    `Thank you for returning your forms${roleTitle ? ` for ${roleTitle}` : ''}.`,
    'Your portal account is ready.',
    start ? `Your start date is ${start}.` : '',
    '',
    'Sign in at: ' + loginUrl,
    `Email: ${toEmail}`,
    temporaryPassword
      ? `Temporary password: ${temporaryPassword}`
      : 'Password: we will pass this on to you separately.',
    '',
    'You will be asked to choose your own password straight away. The temporary one',
    'stops working as soon as you replace it.',
    '',
    'After that you will go to "Complete your onboarding", where the details from your',
    'forms are already filled in. You will mostly be checking them and adding anything',
    'still missing. You can save as you go.',
    '',
    invitedBy || '',
    orgName || 'Opal Therapy',
  ].filter((l) => l !== '').join('\n');

  const transport = getTransporter();
  const subject = `Your ${orgName || 'Opal Therapy'} sign-in details`;
  if (!transport) {
    console.log(`\u{1F4E7}  [EMAIL SKIPPED] ${subject} -> ${toEmail}`);
    return { skipped: true, loginUrl };
  }
  const info = await transport.sendMail({ from: FROM(), to: toEmail, subject, html, text, attachments: [mail.logoAttachment()] });
  console.log(`\u{1F4E7}  Login invitation sent to ${toEmail} (${info.messageId})`);
  return { sent: true, messageId: info.messageId, loginUrl };
}

/**
 * The largest single attachment this transport will carry, and how many.
 *
 * Microsoft 365 rejects a message above 25 MB and counts the BASE64 size,
 * which is a third larger than the bytes. 18 MB raw is the last size that
 * reliably fits once headers and MIME overhead are added. A caller should
 * choose a download link well before this; the cap exists so that one which
 * did not gets a clear local error rather than a silent bounce two hops away.
 */
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

/**
 * Send an already-composed message through the shared transport.
 *
 * Every other sender here owns its subject and its HTML because every other
 * message is one fixed template. A feature whose message depends on data only
 * it holds — a starter pack's document list, an agreement's terms — composes
 * its own subject and body, but it MUST NOT create its own transporter: a
 * second nodemailer instance would bypass _setTransporterForTests, and a test
 * that thought it had stubbed email would quietly send a real one.
 *
 * Same three-state contract as the rest of this module: `{ skipped: true }`
 * when SMTP is unconfigured, `{ sent: true, messageId }` on success, and a
 * thrown error on failure.
 */
async function sendTemplated({ to, subject, html, text, attachments, fromName, replyTo }) {
  const transport = getTransporter();
  if (!transport) {
    console.log(`📧  [EMAIL SKIPPED] ${subject} → ${to}`);
    return { skipped: true };
  }
  const message = { from: FROM(), to, subject, html, text };
  // Invoices go out under the company's name with replies to its invoice
  // contact. The sending mailbox stays the configured SMTP one (a different
  // From address would be rejected or land in spam).
  if (fromName) {
    const addr = (FROM().match(/<([^>]+)>/) || [])[1] || FROM();
    message.from = `"${String(fromName).replace(/["\\\r\n<>]/g, '').slice(0, 100)}" <${addr}>`;
  }
  if (replyTo && /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(replyTo)) message.replyTo = replyTo;

  // ATTACHMENTS. Deliberately absent from every fixed template above, and the
  // onboarding INVITE keeps that rule: a link into the authenticated portal is
  // safer than a document sitting in a mailbox nobody controls.
  //
  // A starter pack is the one genuine exception, and it is an exception on the
  // facts rather than on convenience. It carries no personal information at
  // all — it is the practice's own policies and BLANK forms going out to
  // somebody who has no account yet, which is exactly why it cannot be a
  // portal link. Refusing to attach it would make nothing safer; it would move
  // the same files into whatever the Owner reached for instead.
  //
  // Buffers only, size-capped, and never more than a few, so this cannot
  // quietly become an arbitrary file-sending API.
  if (Array.isArray(attachments) && attachments.length) {
    if (attachments.length > MAX_ATTACHMENTS) {
      throw new Error('Too many attachments');
    }
    message.attachments = attachments.map((a) => {
      if (!a || !Buffer.isBuffer(a.content)) {
        throw new Error('Attachment content must be a Buffer');
      }
      if (a.content.length > MAX_ATTACHMENT_BYTES) {
        throw new Error('Attachment exceeds the size limit');
      }
      return {
        filename: String(a.filename || 'attachment')
          .replace(/[/\\]/g, '_')
          .replace(/\.{2,}/g, '.')
          .slice(0, 200),
        content: a.content,
        contentType: String(a.contentType || 'application/octet-stream').slice(0, 100),
        // An image shown inside the message (a signature logo), not a file to open.
        ...(a.cid ? { cid: String(a.cid).replace(/[^\w.@-]/g, '').slice(0, 100), contentDisposition: 'inline' } : {}),
      };
    });
  }

  const info = await transport.sendMail(message);
  return { sent: true, messageId: info.messageId };
}

module.exports = {
  escapeHtml,
  sendTemplated,
  sendInviteEmail,
  sendOnboardingInviteEmail,
  sendEmployeeLoginInviteEmail,
  buildOnboardingInviteUrl,
  sendWelcomeEmail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendSecurityNotice,
  sendAccountApprovedEmail,
  isEmailConfigured,
  getBaseUrl,
  buildRegisterUrl,
  _setTransporterForTests,
  _resetTransporter,
};
