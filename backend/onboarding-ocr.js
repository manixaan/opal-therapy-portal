'use strict';

/**
 * ONBOARDING OCR — reading a scan or a photograph, on this server.
 *
 * A returned document is often a scan of a signed form or a phone photo of a
 * licence: pages with no text layer. This module recognises the print on them
 * with Tesseract running in-process, from language data shipped in
 * node_modules. Nothing is sent anywhere — an identity document never leaves
 * the server to be read — and no model, provider or network call is involved,
 * so the AI gateway is not in play.
 *
 *   ocrDocument({ buffer, mime }) → { status, pages: [text], items: [[{ str, x, y, w, h }]], chars, confidence, pageCount, truncated }
 *
 *   status  'ocr'         text was recognised
 *           'no_text'     the pages were read and nothing legible was on them
 *           'unsupported' not a PDF, PNG or JPEG
 *           'failed'      the engine could not run (reported, never thrown)
 *
 * `confidence` is Tesseract's mean word confidence (0–100) across the pages.
 * What is read here is a proposal like any other reading: it is shown beside
 * the document for a person to check before it counts.
 */

const path = require('path');
const { Worker } = require('node:worker_threads');
const log = require('./logger').createLogger('onboarding-ocr');

const RASTER_WORKER = path.join(__dirname, 'onboarding-ocr-worker.js');
const MAX_PAGES = 8;            // a scanned pack form is six pages; a certificate is one or two
const RASTER_SCALE = 2.4;       // ≈ 170 dpi from a 72 dpi page: enough for 9pt print, small enough to be quick
const RASTER_TIMEOUT_MS = 120000;
const RECOGNISE_TIMEOUT_MS = 180000; // a page nothing can be made of must not hold up the documents behind it
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg']);

function runRaster(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(RASTER_WORKER, { workerData });
    let settled = false;
    const finish = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); worker.terminate().catch(() => {}); fn(value); };
    const timer = setTimeout(() => finish(reject, new Error('rasterising timed out')), RASTER_TIMEOUT_MS);
    worker.once('message', (msg) => (msg && msg.ok ? finish(resolve, msg) : finish(reject, new Error((msg && msg.error) || 'rasterising failed'))));
    worker.once('error', (err) => finish(reject, err));
  });
}
const rasterisePdf = (buffer) => runRaster({ data: new Uint8Array(buffer), maxPages: MAX_PAGES, scale: RASTER_SCALE });
const preparePicture = async (image, options = {}) => { const [png] = (await runRaster({ picture: true, data: new Uint8Array(image), ...options })).pages; return png ? Buffer.from(png) : null; };

/** Every word with its place on the page, y upwards like a PDF's, so both are read by the same rules. */
function wordsOf(data) {
  const words = [];
  for (const block of data.blocks || []) for (const para of block.paragraphs || []) for (const line of para.lines || []) {
    for (const w of line.words || []) {
      const str = String(w.text || '').trim();
      if (!str || w.confidence < 20) continue;
      const base = line.baseline && line.baseline.x1 !== line.baseline.x0 ? line.baseline.y0 + (line.baseline.y1 - line.baseline.y0) * ((w.bbox.x0 - line.baseline.x0) / (line.baseline.x1 - line.baseline.x0)) : line.bbox.y1;
      words.push({ str, x: w.bbox.x0, y: -base, w: w.bbox.x1 - w.bbox.x0, h: line.bbox.y1 - line.bbox.y0, confidence: w.confidence });
    }
  }
  return words;
}
/** How much of a reading is real words: a page read sideways gives a scatter of short, doubtful ones. */
const legible = (words) => words.filter((w) => w.confidence >= 70 && /[A-Za-z0-9]{3}/.test(w.str)).reduce((n, w) => n + w.str.length, 0);

/** One Tesseract worker per document: created, used for its pages, terminated. */
async function recognise(images) {
  const { createWorker } = require('tesseract.js');
  const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
  const worker = await createWorker('eng', 1, { langPath, cachePath: langPath, cacheMethod: 'none', gzip: true });
  await worker.setParameters({ user_defined_dpi: '300' }); // pictures carry no true resolution; without this it guesses, and says so on every page
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('recognition timed out')), RECOGNISE_TIMEOUT_MS); });
  try {
    const pages = []; const items = []; const confidences = [];
    const read = async (image) => { const { data } = await Promise.race([worker.recognize(image, { rotateAuto: true }, { text: true, blocks: true }), timeout]); return { data, words: wordsOf(data) }; };
    for (const image of images) {
      const upright = await preparePicture(image);
      let best = await read(upright);
      // Sideways or upside down: the way up that gives the most real words is the right one. Tried small, then read properly.
      if (best.data.confidence < 75 || legible(best.words) < 40) {
        let turn = 0; let most = legible((await read(await preparePicture(image, { longEdge: 1500 }))).words);
        for (const t of [90, 270, 180]) {
          const n = legible((await read(await preparePicture(image, { turn: t, longEdge: 1500 }))).words);
          if (n > most * 1.3 + 10) { most = n; turn = t; }
        }
        if (turn) { best = await read(await preparePicture(image, { turn })); best.turn = turn; }
      }
      // A page of ruled tables is read again straightened and with its lines taken off: their words are otherwise lost.
      const unruled = await preparePicture(image, { turn: best.turn || 0, unruled: true });
      if (unruled) { const again = await read(unruled); if (legible(again.words) > legible(best.words)) best = again; }
      const { data } = best;
      items.push(best.words.map(({ confidence, ...w }) => w));
      pages.push(String(data.text || '').replace(/[ \t]+\n/g, '\n').trim());
      if (Number.isFinite(data.confidence)) confidences.push(data.confidence);
    }
    return { pages, items, confidence: confidences.length ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length) : null };
  } finally {
    clearTimeout(timer);
    await worker.terminate().catch(() => {});
  }
}

async function ocrDocument({ buffer, mime }) {
  const type = String(mime || '').toLowerCase();
  if (type !== 'application/pdf' && !IMAGE_MIMES.has(type)) return { status: 'unsupported', pages: [], chars: 0, confidence: null, pageCount: 0, truncated: false };
  try {
    let images; let totalPages = 1;
    if (type === 'application/pdf') { const r = await rasterisePdf(buffer); images = r.pages; totalPages = r.totalPages; } else images = [buffer];
    const { pages, items, confidence } = await recognise(images);
    const chars = pages.reduce((n, p) => n + p.replace(/\s+/g, '').length, 0);
    return { status: chars >= 20 ? 'ocr' : 'no_text', pages, items, chars, confidence, pageCount: totalPages, truncated: totalPages > images.length };
  } catch (err) {
    // Content-free: the message of an engine failure, never what was on the page.
    log.warn('ocr failed', { error: err && err.message, mime: type });
    return { status: 'failed', pages: [], chars: 0, confidence: null, pageCount: 0, truncated: false };
  }
}

module.exports = { ocrDocument, MAX_PAGES };
