'use strict';

/**
 * The "Opal Team" signature that closes every invoice email (owner, 31 Dec
 * 2026). The markup is the compact "Replies and forwards" signature of the Opal
 * Therapy Email Signature Kit: tables, inline styles and web-safe fonts, so
 * Outlook keeps the look. The address is the admin mailbox; the phone in Billing
 * settings shows when one is set. The logo travels inside the message (Content-ID).
 */

const fs = require('fs');
const path = require('path');

const NAME = 'Opal Team';
const EMAIL = 'adminservices@opaltherapy.com.au';
const WEB = 'opaltherapy.com.au';
const LOGO_CID = 'opal-invoice-logo';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SANS = 'font-family:Arial,Helvetica,sans-serif;';
const SERIF = "font-family:Georgia,'Times New Roman',Times,serif;";
const EX = 'mso-line-height-rule:exactly;';
const T = '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">';
const SEP = '<span style="color:#A9BCB7;">&nbsp;&nbsp;|&nbsp;&nbsp;</span>';
const LINK = 'color:#1F2624;text-decoration:none;';
const GREEN = 'color:#2F5651;text-decoration:none;';

function signatureHtml(business) {
  const { phone } = business || {};
  const bits = [
    phone && `<a href="tel:${esc(String(phone).replace(/[^+\d]/g, ''))}" style="${LINK}">${esc(phone)}</a>`,
    `<a href="mailto:${EMAIL}" style="${LINK}">${EMAIL}</a>`,
    `<a href="https://${WEB}" style="${GREEN}">${WEB}</a>`,
  ].filter(Boolean);
  return `${T}<tr>`
    + `<td valign="middle" width="46" style="width:46px;padding:0 14px 0 0;"><img src="cid:${LOGO_CID}" width="46" height="44" alt="Opal Therapy" style="display:block;border:0;width:46px;height:44px;"></td>`
    + `<td valign="middle" style="border-left:2px solid #2F5651;padding:2px 0 2px 14px;">${T}`
    + `<tr><td style="${SERIF}${EX}font-size:16px;line-height:22px;color:#22403C;">${NAME}</td></tr>`
    + `<tr><td style="${SANS}${EX}font-size:12px;line-height:18px;color:#1F2624;">${bits.join(SEP)}</td></tr>`
    + '</table></td></tr></table>';
}

function signatureText(business) {
  const { phone } = business || {};
  return [NAME, [phone, EMAIL, WEB].filter(Boolean).join(' | ')].join('\n');
}

let logo = null;
function logoAttachment() {
  if (!logo) logo = fs.readFileSync(path.join(__dirname, '..', 'assets', 'opal-therapy-logo.png'));
  return { filename: 'opal-therapy-logo.png', content: logo, contentType: 'image/png', cid: LOGO_CID };
}

module.exports = { NAME, EMAIL, LOGO_CID, signatureHtml, signatureText, logoAttachment };
