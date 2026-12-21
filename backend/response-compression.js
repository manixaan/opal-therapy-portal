'use strict';

/**
 * gzip/brotli for every compressible response (21 Dec 2026).
 *
 * Azure App Service on Linux does not compress for us: the 1.5 MB portal
 * shell and ~4 MB of scripts and styles went out raw after every sign-in.
 *
 * Never compressed:
 *   - Server-Sent Events (Opa, Opal Assist): compression buffers, and a
 *     stream that arrives in one lump at the end is no stream;
 *   - anything marked Cache-Control: no-transform (compression's own rule);
 *   - bodies under 1 KB, where the header costs more than it saves.
 */

const compression = require('compression');

function shouldCompress(req, res) {
  const type = String(res.getHeader('Content-Type') || '');
  if (type.toLowerCase().startsWith('text/event-stream')) return false;
  return compression.filter(req, res);
}

const responseCompression = compression({ filter: shouldCompress, threshold: 1024 });

module.exports = { responseCompression, shouldCompress };
