'use strict';

/**
 * "Save to Opal" — packs the Chrome extension in ./files for ONE portal.
 *
 * The address comes from this server's own configuration, never from the
 * request, and it is the only site the extension may talk to.
 */

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const DIR = path.join(__dirname, 'files');

function portalOrigin(env = process.env) {
  const url = new URL(env.APP_BASE_URL || `http://localhost:${env.PORT || 5001}`);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('APP_BASE_URL must be https before the Chrome button can be handed out');
  }
  return url.origin;
}

/** File name → content, with the portal written in. */
function files(origin = portalOrigin()) {
  const out = {};
  for (const name of fs.readdirSync(DIR)) out[name] = fs.readFileSync(path.join(DIR, name));
  const manifest = JSON.parse(out['manifest.json']);
  // A match pattern has no port: Chrome reads "localhost" as every port on it.
  const { protocol, hostname } = new URL(origin);
  manifest.host_permissions = [`${protocol}//${hostname}/*`];
  if (hostname === 'localhost' || hostname === '127.0.0.1') manifest.name += ' (test copy)';
  out['manifest.json'] = JSON.stringify(manifest, null, 2);
  out['portal.js'] = `'use strict';\nconst PORTAL = ${JSON.stringify(origin)};\n`;
  return out;
}

async function buildZip(origin) {
  const zip = new JSZip();
  for (const [name, body] of Object.entries(files(origin))) zip.file(`save-to-opal/${name}`, body);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { files, buildZip, portalOrigin };
