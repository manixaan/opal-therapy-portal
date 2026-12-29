'use strict';

/**
 * ACCOUNT EMAIL LAYOUT — the one look for every email about a portal account
 * (invite, onboarding invite, welcome, verify, reset, approved, sign-in
 * details). The words live in email.js; this file only dresses them.
 *
 * The colours are the portal's own tokens (`:root` in mockup_v3.html), so an
 * invite looks like the page its button opens. Tables, inline styles and
 * bgcolor on purpose: Outlook on Windows ignores <style> cards, border-radius
 * and padding on links, and would otherwise show an unstyled page.
 *
 * Callers pass HTML they have ALREADY escaped, except where noted.
 */

const fs = require('fs');
const path = require('path');

const LOGO_CID = 'opal-therapy-logo';
const LOGO_FILE = path.join(__dirname, 'assets', 'opal-therapy-logo.png');

const C = {
  page: '#faf6f0', panel: '#ffffff', inset: '#faf8f4', border: '#e9e3d9',
  ink: '#241f1a', soft: '#5d564e', faint: '#7a736a',
  accent: '#0f7c6c', accentDeep: '#0a5d51',
};
const FONT = "font-family:'Segoe UI',Helvetica,Arial,sans-serif";

/** The logo as an inline attachment (shows without "download pictures"). */
let logoBytes = null;
function logoAttachment() {
  if (!logoBytes) logoBytes = fs.readFileSync(LOGO_FILE);
  return { filename: 'opal-therapy-logo.png', content: logoBytes, contentType: 'image/png', cid: LOGO_CID };
}

const p = (html) => `<p style="margin:0 0 16px;${FONT};font-size:16px;line-height:25px;color:${C.soft}">${html}</p>`;
const strong = (html) => `<strong style="color:${C.ink}">${html}</strong>`;
const small = (html) => `<p style="margin:0 0 16px;${FONT};font-size:13px;line-height:20px;color:${C.faint}">${html}</p>`;

const list = (items) => `<ul style="margin:0 0 18px;padding:0 0 0 22px;${FONT};font-size:16px;line-height:26px;color:${C.soft}">`
  + items.map((i) => `<li style="margin:0 0 2px">${i}</li>`).join('') + '</ul>';

/** A quiet label / value panel. Rows with no value are left out. */
function facts(rows) {
  const shown = rows.filter((r) => r && r[1]);
  if (!shown.length) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;border-collapse:separate;background:${C.inset};border:1px solid ${C.border};border-radius:10px">`
    + `<tr><td style="padding:14px 18px;${FONT}">`
    + shown.map(([label, value]) => `<div style="font-size:15px;line-height:26px;color:${C.ink};word-break:break-word"><span style="color:${C.faint}">${label}:</span> <strong>${value}</strong></div>`).join('')
    + '</td></tr></table>';
}

/** The one action of the email. `url` is built by email.js, never user text. */
function button(url, label) {
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;border-collapse:separate"><tr>'
    + `<td align="center" bgcolor="${C.accent}" style="background:${C.accent};border-radius:10px;mso-padding-alt:14px 30px">`
    + `<a href="${url}" style="display:inline-block;padding:14px 30px;${FONT};font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">${label}</a>`
    + '</td></tr></table>';
}

const linkFallback = (url) => small(`Button not working? Copy this link into your browser:<br><a href="${url}" style="color:${C.accentDeep};word-break:break-all">${url}</a>`);

/**
 * @param {string} o.title      heading
 * @param {string} o.preheader  the grey line an inbox shows after the subject
 * @param {string} o.org        practice name
 * @param {string} o.body       blocks from the helpers above
 * @param {string} o.footer     closing line
 */
function layout({ title, preheader, org, body, footer }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${title}</title>
  <style>@media (max-width:480px){.oe-pad{padding-left:24px !important;padding-right:24px !important}}</style>
</head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page}">
<tr><td align="center" style="padding:28px 12px">
  <!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.panel}" style="max-width:560px;background:${C.panel};border:1px solid ${C.border};border-radius:14px;border-collapse:separate;overflow:hidden;text-align:left">
    <tr><td bgcolor="${C.accent}" style="height:6px;line-height:6px;font-size:0;background:${C.accent}">&nbsp;</td></tr>
    <tr><td class="oe-pad" style="padding:28px 40px 0">
      <img src="cid:${LOGO_CID}" width="88" height="85" alt="${org}" style="display:block;width:88px;height:85px;border:0;${FONT};font-size:18px;font-weight:700;color:${C.accentDeep}">
    </td></tr>
    <tr><td class="oe-pad" style="padding:22px 40px 16px">
      <h1 style="margin:0 0 16px;${FONT};font-size:24px;line-height:31px;font-weight:700;color:${C.ink}">${title}</h1>
      ${body}
    </td></tr>
    <tr><td class="oe-pad" bgcolor="${C.inset}" style="padding:16px 40px 18px;background:${C.inset};border-top:1px solid ${C.border};${FONT};font-size:12px;line-height:19px;color:${C.faint}">${footer}</td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;
}

module.exports = { LOGO_CID, logoAttachment, layout, p, strong, small, list, facts, button, linkFallback };
