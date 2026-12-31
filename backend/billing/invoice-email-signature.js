'use strict';

/**
 * The plain signature that closes every invoice email (owner, 31 Dec 2026):
 * business name, admin address and website, all black, in the same simple font
 * as the message. No logo, so the PDF is the only attachment. The phone in
 * Billing settings shows when one is set.
 */

const NAME = 'Opal Therapy Pty Ltd';
const EMAIL = 'adminservices@opaltherapy.com.au';
const WEB = 'opaltherapy.com.au';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TEXT = 'font-family:Arial,Helvetica,sans-serif;mso-line-height-rule:exactly;color:#000000;';
const LINK = 'color:#000000;text-decoration:none;';

function signatureHtml(business) {
  const { phone } = business || {};
  const bits = [
    phone && `<a href="tel:${esc(String(phone).replace(/[^+\d]/g, ''))}" style="${LINK}">${esc(phone)}</a>`,
    `<a href="mailto:${EMAIL}" style="${LINK}">${EMAIL}</a>`,
    `<a href="https://${WEB}" style="${LINK}">${WEB}</a>`,
  ].filter(Boolean);
  return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">'
    + `<tr><td style="${TEXT}font-size:14px;line-height:20px;">${NAME}</td></tr>`
    + `<tr><td style="${TEXT}font-size:12px;line-height:18px;">${bits.join('&nbsp;&nbsp;|&nbsp;&nbsp;')}</td></tr></table>`;
}

function signatureText(business) {
  const { phone } = business || {};
  return [NAME, [phone, EMAIL, WEB].filter(Boolean).join(' | ')].join('\n');
}

module.exports = { NAME, EMAIL, signatureHtml, signatureText };
