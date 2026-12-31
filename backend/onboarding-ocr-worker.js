'use strict';

/**
 * ONBOARDING OCR — the PDF rasteriser, in a worker_thread.
 *
 * pdfjs 4 is ESM only and is kept out of the main realm for the reasons set
 * out in resource-file-quality.js. This worker draws each page of a PDF that
 * has no text layer onto a canvas and hands the PNGs back; the recognition
 * itself happens in onboarding-ocr.js.
 *
 * Protocol: workerData = { data: Uint8Array, maxPages, scale }
 *           or  { picture: true, data, turn, longEdge, unruled }, one image made ready to read
 *           → { ok: true, pages: [Uint8Array png], totalPages } | { ok: false, error }
 */

const path = require('path');
const { pathToFileURL } = require('node:url');
const { parentPort, workerData } = require('node:worker_threads');

const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));
const STANDARD_FONTS = `${path.join(PDFJS_ROOT, 'standard_fonts')}/`;

/**
 * Takes the ruled lines off a page. The recogniser treats a bordered table as
 * a drawing and drops every word in it, and the forms people return are
 * bordered tables. A line is a long, thin, dark run; where a letter crosses
 * one the crossing is thick, and is left alone. → true when lines were found.
 */
function removeRules(ctx, w, h) {
  const img = ctx.getImageData(0, 0, w, h); const px = img.data;
  const lum = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < lum.length; i += 4, j += 1) lum[j] = (px[i] * 3 + px[i + 1] * 6 + px[i + 2]) / 10;
  // Dark against its own surroundings, so a shadow across the page is not ink.
  const W = w + 1; const sum = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y += 1) for (let x = 0, row = 0; x < w; x += 1) { row += lum[y * w + x]; sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row; }
  const R = 20; const dark = new Uint8Array(w * h); const around = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.max(0, x - R); const x1 = Math.min(w, x + R + 1); const y0 = Math.max(0, y - R); const y1 = Math.min(h, y + R + 1);
    const mean = (sum[y1 * W + x1] - sum[y0 * W + x1] - sum[y1 * W + x0] + sum[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
    dark[y * w + x] = lum[y * w + x] < mean * 0.9 ? 1 : 0; around[y * w + x] = Math.min(255, mean * 1.04);
  }
  const LONG = Math.max(70, Math.round(Math.max(w, h) / 24)); const THIN = 7; const GAP = 2;
  const wipe = new Uint8Array(w * h); let found = 0;
  /** Runs along one direction: `along` steps down the run, `across` steps out of it. */
  const sweep = (lines, length, along, across) => {
    for (let l = 0; l < lines; l += 1) {
      let start = -1; let last = -1;
      for (let k = 0; k <= length; k += 1) {
        const on = k < length && dark[l * across + k * along];
        if (on) { if (start < 0) start = k; last = k; } else if (start >= 0 && (k - last > GAP || k === length)) {
          if (last - start >= LONG) {
            found += 1;
            for (let m = start; m <= last; m += 1) {
              let a = l; let b = l; const at = (n) => dark[n * across + m * along];
              while (a > 0 && at(a - 1) && l - a < THIN) a -= 1;
              while (b < lines - 1 && at(b + 1) && b - l < THIN) b += 1;
              if (b - a + 1 <= THIN) for (let n = Math.max(0, a - 1); n <= Math.min(lines - 1, b + 1); n += 1) wipe[n * across + m * along] = 1;
            }
          }
          start = -1;
        }
      }
    }
  };
  sweep(h, w, 1, w); sweep(w, h, w, 1);
  if (!found) return false;
  for (let j = 0; j < wipe.length; j += 1) if (wipe[j]) px[j * 4] = px[j * 4 + 1] = px[j * 4 + 2] = around[j];
  ctx.setTransform(1, 0, 0, 1, 0, 0); // this canvas would otherwise move the pixels by the page's own turn
  ctx.putImageData(img, 0, 0);
  return true;
}

/** How far a page leans, in radians, from its own rows: at the right angle the ink gathers into the sharpest lines. */
function leanOf(img, turn) {
  const { createCanvas } = require('@napi-rs/canvas');
  const k = 1000 / Math.max(img.width, img.height); const side = turn % 180 !== 0;
  const w = Math.round((side ? img.height : img.width) * k); const h = Math.round((side ? img.width : img.height) * k);
  const c = createCanvas(w, h); const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.translate(w / 2, h / 2); ctx.rotate(turn * Math.PI / 180);
  ctx.drawImage(img, -img.width * k / 2, -img.height * k / 2, img.width * k, img.height * k);
  const px = ctx.getImageData(0, 0, w, h).data; const at = (x, y) => px[(y * w + x) * 4 + 1];
  // Edges from light to dark going down: rows of print and ruled lines, not shadows.
  const ink = [];
  for (let y = 2; y < h; y += 1) for (let x = 0; x < w; x += 1) if (at(x, y - 2) - at(x, y) > 35) ink.push([x - w / 2, y]);
  if (ink.length < 200) return 0;
  const step = Math.ceil(ink.length / 40000);
  const sharp = (deg) => { const t = Math.tan(deg * Math.PI / 180); const rows = new Float64Array(h * 2); for (let i = 0; i < ink.length; i += step) rows[Math.round(ink[i][1] - ink[i][0] * t + h / 2)] += 1; return rows.reduce((n, v) => n + v * v, 0); };
  let best = 0; let most = sharp(0) * 1.02;
  for (let d = -8; d <= 8; d += 0.25) { const v = sharp(d); if (v > most) { most = v; best = d; } }
  for (let d = best - 0.2; d <= best + 0.2; d += 0.05) { const v = sharp(d); if (v > most) { most = v; best = d; } }
  return -best * Math.PI / 180;
}

/** A picture at a size worth reading, turned a quarter turn at a time, on white. Small print is enlarged; a huge photo is brought down. */
async function preparePicture({ data, turn = 0, longEdge, unruled = false }) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const img = await loadImage(Buffer.from(data));
  const long = Math.max(img.width, img.height);
  const k = longEdge ? longEdge / long : long < 1800 ? Math.min(2.5, 1800 / long) : long > 3200 ? 3200 / long : 1;
  const w = Math.max(1, Math.round(img.width * k)); const h = Math.max(1, Math.round(img.height * k));
  const side = turn % 180 !== 0;
  const skew = unruled ? leanOf(img, turn) : 0;
  const canvas = createCanvas(side ? h : w, side ? w : h);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(turn * Math.PI / 180 + skew);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  if (unruled && !removeRules(ctx, canvas.width, canvas.height)) return null;
  return new Uint8Array(canvas.toBuffer('image/png'));
}

(async () => {
  if (workerData.picture) { parentPort.postMessage({ ok: true, pages: [await preparePicture(workerData)], totalPages: 1 }); return; }
  const { createCanvas } = require('@napi-rs/canvas');
  const pdfjs = await import(pathToFileURL(path.join(PDFJS_ROOT, 'legacy/build/pdf.mjs')).href);
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(workerData.data),
    useWorkerFetch: false, isEvalSupported: false, useSystemFonts: false, standardFontDataUrl: STANDARD_FONTS,
  }).promise;
  const pages = [];
  const count = Math.min(doc.numPages, workerData.maxPages);
  for (let n = 1; n <= count; n += 1) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: workerData.scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    pages.push(new Uint8Array(canvas.toBuffer('image/png')));
    page.cleanup();
  }
  parentPort.postMessage({ ok: true, pages, totalPages: doc.numPages });
})().catch((err) => {
  parentPort.postMessage({ ok: false, error: err ? err.message : 'ocr rasteriser failed' });
});
