'use strict';

/**
 * PDF inspection worker for the resource-file quality gate.
 *
 * pdfjs 4 ships ESM only. Importing it from CommonJS inside a Jest-managed VM
 * proved version-sensitive: Node's dynamic-import callback either refuses
 * outright (no --experimental-vm-modules) or routes through Jest's per-suite
 * module registry, which tears ES modules down between test files and fails
 * nondeterministically when two suites share a worker process. A
 * worker_thread is a plain Node realm — no test runner, no VM hooks — so the
 * import below behaves identically under test, in CI and on the server.
 *
 * Protocol: workerData = { op: 'inspect'|'text'|'items'|'marks', data: Uint8Array }.
 * Reply: { ok: true, result } or { ok: false, error }.
 */

const path = require('path');
const { pathToFileURL } = require('url');
const { parentPort, workerData } = require('node:worker_threads');

/** Resolved from the package root so a hoisted install still works. */
const PDFJS_ROOT = path.dirname(require.resolve('pdfjs-dist/package.json'));

/**
 * pdfjs fetches Foxit substitutes for the 14 standard PDF fonts. Without a
 * local path it warns on every page and falls back, which buries real findings
 * in noise. The fonts ship with the package.
 */
const STANDARD_FONTS = `${path.join(PDFJS_ROOT, 'standard_fonts')}/`;

async function openDocument(pdfjs, data) {
  return pdfjs.getDocument({
    data,
    // Server-side: no worker, no eval, no external font fetching.
    useWorkerFetch: false, isEvalSupported: false, useSystemFonts: false,
    standardFontDataUrl: STANDARD_FONTS,
  }).promise;
}

/** Byte-for-byte port of the gate's original in-process inspectPdf. */
async function inspect(pdfjs, data) {
  const out = {
    pages: 0, perPage: [], textChars: 0, hasTextLayer: false,
    encrypted: false, corrupt: false, error: null, blankPages: [],
  };
  let doc;
  try {
    doc = await openDocument(pdfjs, data);
  } catch (err) {
    if (err && /password/i.test(err.name + err.message)) out.encrypted = true;
    else out.corrupt = true;
    out.error = err ? err.message : 'unknown';
    return out;
  }

  out.pages = doc.numPages;
  for (let i = 1; i <= doc.numPages; i += 1) {
    const entry = { page: i, chars: 0, ops: 0, rendered: false, error: null };
    try {
      const page = await doc.getPage(i);
      const ops = await page.getOperatorList();       // full parse of the page
      entry.ops = ops.fnArray.length;
      entry.rendered = true;
      const text = await page.getTextContent();
      const s = text.items.map((it) => it.str || '').join('');
      entry.chars = s.length;
      out.textChars += s.length;
      // A page with no text AND almost no drawing operations is blank.
      if (entry.chars === 0 && entry.ops < 5) out.blankPages.push(i);
    } catch (err) {
      entry.error = err ? err.message : 'render failed';
      out.corrupt = true;
    }
    out.perPage.push(entry);
  }
  out.hasTextLayer = out.textChars > 0;
  await doc.destroy().catch(() => {});
  return out;
}

/** Per-page text, items joined with spaces — for fidelity/truncation checks. */
async function pageTexts(pdfjs, data) {
  const doc = await openDocument(pdfjs, data);
  const texts = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const t = await page.getTextContent();
    texts.push(t.items.map((it) => it.str || '').join(' '));
  }
  await doc.destroy().catch(() => {});
  return texts;
}

/** Per-page text items with their position (points, origin bottom-left) — for reading a form's values beside its labels. */
async function pageItems(pdfjs, data) {
  const doc = await openDocument(pdfjs, data);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const t = await page.getTextContent();
    pages.push(t.items.filter((it) => it.str && it.str.trim()).map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height })));
  }
  await doc.destroy().catch(() => {});
  return pages;
}

const multiply = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
/** How far a path reaches, from its own points: the extent pdfjs reports leaves curves out. */
function extentOf(OPS, segs, coords) {
  const size = { [OPS.moveTo]: 2, [OPS.lineTo]: 2, [OPS.curveTo]: 6, [OPS.curveTo2]: 4, [OPS.curveTo3]: 4, [OPS.rectangle]: 4 };
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let at = 0;
  const see = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const s of segs) {
    const n = size[s] || 0;
    if (s === OPS.rectangle) { see(coords[at], coords[at + 1]); see(coords[at] + coords[at + 2], coords[at + 1] + coords[at + 3]); } else for (let k = 0; k < n; k += 2) see(coords[at + k], coords[at + k + 1]);
    at += n;
  }
  return x0 === Infinity ? [0, 0, 0, 0] : [x0, y0, x1, y1];
}
/** The box around four corners after a transform. */
function boxOf(m, [x0, y0, x1, y1]) {
  const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/**
 * What was put on each page that is not its text layer: pictures, freehand
 * drawing (curves, or a line with many turns; never the straight rules and
 * boxes of a table) and annotations. A signature is one of these. `notes` is
 * text typed on as an annotation, which the text layer does not carry.
 */
async function pageMarks(pdfjs, data) {
  const { OPS } = pdfjs;
  const doc = await openDocument(pdfjs, data);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const marks = []; const notes = [];
    const ops = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = [];
    ops.fnArray.forEach((fn, k) => {
      const args = ops.argsArray[k];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = multiply(ctm, args);
      else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (args && args[0]) ctm = multiply(ctm, args[0]); }
      else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
      else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(fn)) marks.push(boxOf(ctm, [0, 0, 1, 1]));
      else if (fn === OPS.constructPath && args && args[1]) {
        const segs = Array.from(args[0] || []);
        const curved = segs.some((s) => s === OPS.curveTo || s === OPS.curveTo2 || s === OPS.curveTo3);
        if (curved || segs.filter((s) => s === OPS.lineTo).length > 12) marks.push(boxOf(ctm, extentOf(OPS, segs, args[1])));
      }
    });
    for (const a of await page.getAnnotations().catch(() => [])) {
      if (!a.rect) continue;
      const box = { x: a.rect[0], y: a.rect[1], w: a.rect[2] - a.rect[0], h: a.rect[3] - a.rect[1] };
      if (a.subtype === 'Ink' || a.subtype === 'Stamp') marks.push({ ...box, added: true });
      else if (a.subtype === 'FreeText' && a.contentsObj && a.contentsObj.str) notes.push({ str: a.contentsObj.str, ...box });
    }
    pages.push({ marks, notes });
  }
  await doc.destroy().catch(() => {});
  return pages;
}

(async () => {
  const pdfjs = await import(pathToFileURL(path.join(PDFJS_ROOT, 'legacy/build/pdf.mjs')).href);
  const data = new Uint8Array(workerData.data);
  const result = workerData.op === 'text'
    ? await pageTexts(pdfjs, data)
    : workerData.op === 'items'
      ? await pageItems(pdfjs, data)
      : workerData.op === 'marks'
        ? await pageMarks(pdfjs, data)
        : await inspect(pdfjs, data);
  parentPort.postMessage({ ok: true, result });
})().catch((err) => {
  parentPort.postMessage({ ok: false, error: err ? err.message : 'pdf worker failed' });
});
