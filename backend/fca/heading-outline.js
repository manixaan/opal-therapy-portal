'use strict';

/**
 * HEADING OUTLINE — the subheadings INSIDE a section, as things a person can
 * rename, resize, move and remove.
 *
 * A section is a content control with a tag. The subheadings inside it are
 * plain paragraphs with no identity, so they get one here: the section's tag
 * plus the heading's MASTER wording, numbered when a section repeats it. The
 * key is taken from the untouched master, so renaming a heading never changes
 * which heading it is.
 *
 * A subheading owns what follows it — every block up to the next heading or
 * the next section control. Moving or removing the heading moves or removes
 * that whole run.
 */

const HEADING_STYLE = /^OPAL–Heading([123])$/;

const children = (node) => {
  const out = [];
  for (let n = node.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n);
  return out;
};
const child = (node, name) => children(node).find((n) => n.nodeName === name) || null;

function headingLevel(p) {
  if (p.nodeName !== 'w:p') return null;
  const pPr = child(p, 'w:pPr');
  const style = pPr && child(pPr, 'w:pStyle');
  const m = style && HEADING_STYLE.exec(style.getAttribute('w:val') || '');
  return m ? Number(m[1]) : null;
}

const textNodes = (p) => Array.from(p.getElementsByTagName('w:t'));
const headingText = (p) => textNodes(p).map((t) => t.textContent || '').join('').trim();

function sectionTag(sdt) {
  const pr = child(sdt, 'w:sdtPr');
  const tag = pr && child(pr, 'w:tag');
  return tag ? tag.getAttribute('w:val') : null;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/**
 * Find every section heading and subheading. Must run on the document BEFORE
 * any other pass changes it.
 *
 * @returns {Array<{ key, parent, title, level, own, node, run }>} document
 *   order. `own: true` is a section's own heading (key = the section's tag);
 *   otherwise `run` is the heading and everything that belongs to it.
 */
function indexHeadings(doc) {
  const out = [];
  for (const sdt of Array.from(doc.getElementsByTagName('w:sdt'))) {
    const tag = sectionTag(sdt);
    const content = tag && /^OPAL_SECTION_/.test(tag) && child(sdt, 'w:sdtContent');
    if (!content) continue;

    const seen = new Map();
    let own = false;
    let current = null;
    for (const node of children(content)) {
      if (node.nodeName === 'w:sdt') { current = null; continue; }
      const level = headingLevel(node);
      if (level === null) {
        if (current) current.run.push(node);
        continue;
      }
      const title = headingText(node);
      if (!own) {
        own = true;
        out.push({ key: tag, parent: null, title, level, own: true, node, run: null });
        continue;
      }
      const base = `${tag}/${slug(title)}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      current = {
        key: n === 1 ? base : `${base}~${n}`, parent: tag, title, level, own: false, node, run: [node],
      };
      out.push(current);
    }
  }
  // Sections nest, so the walk above is not in reading order; this is.
  const position = new Map(Array.from(doc.getElementsByTagName('w:p')).map((p, i) => [p, i]));
  return out.sort((a, b) => position.get(a.node) - position.get(b.node));
}

function setHeadingText(p, text) {
  const nodes = textNodes(p);
  nodes.forEach((t, i) => {
    while (t.firstChild) t.removeChild(t.firstChild);
    if (i === 0) {
      t.setAttribute('xml:space', 'preserve');
      t.appendChild(t.ownerDocument.createTextNode(text));
    }
  });
}

function setHeadingLevel(p, level) {
  const pPr = child(p, 'w:pPr');
  child(pPr, 'w:pStyle').setAttribute('w:val', `OPAL–Heading${level}`);
  const lvl = child(pPr, 'w:outlineLvl');
  if (lvl && lvl.getAttribute('w:val') !== '9') lvl.setAttribute('w:val', String(level - 1));
}

/**
 * Apply a document's stored outline.
 *
 * @param {Array}  index    indexHeadings() of the same document, taken earlier
 * @param {object} outline  { order: [key], titles: {key: text},
 *                            levels: {key: 1-3}, removed: [key] }
 */
function applyOutline(index, outline) {
  if (!outline || typeof outline !== 'object') return;
  const titles = outline.titles || {};
  const levels = outline.levels || {};
  const removed = new Set(Array.isArray(outline.removed) ? outline.removed : []);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  for (const h of index) {
    if (has(titles, h.key) && String(titles[h.key]).trim()) setHeadingText(h.node, String(titles[h.key]).trim());
    // A section's own level is applied by the engine's heading-level pass.
    if (!h.own && [1, 2, 3].includes(levels[h.key])) setHeadingLevel(h.node, levels[h.key]);
    if (!h.own && removed.has(h.key)) {
      for (const n of h.run) if (n.parentNode) n.parentNode.removeChild(n);
    }
  }

  if (!Array.isArray(outline.order) || !outline.order.length) return;
  const rank = new Map(outline.order.map((k, i) => [k, i]));

  // Within one section, subheading runs and nested sections share the same
  // slots: whatever sits in the first slot is whichever of them ranks first.
  const containers = new Map();
  for (const h of index) {
    if (h.own || removed.has(h.key) || !h.node.parentNode) continue;
    const c = h.node.parentNode;
    if (!containers.has(c)) containers.set(c, []);
    containers.get(c).push({ key: h.key, nodes: h.run.filter((n) => n.parentNode === c) });
  }
  for (const [container, items] of containers) {
    for (const node of children(container)) {
      if (node.nodeName === 'w:sdt' && rank.has(sectionTag(node))) items.push({ key: sectionTag(node), nodes: [node] });
    }
    const position = new Map(children(container).map((n, i) => [n, i]));
    const movable = items.filter((it) => rank.has(it.key) && it.nodes.length)
      .sort((a, b) => position.get(a.nodes[0]) - position.get(b.nodes[0]));
    const sorted = movable.slice().sort((a, b) => rank.get(a.key) - rank.get(b.key));
    if (sorted.every((it, i) => it === movable[i])) continue;

    // Markers hold the slots while the runs are lifted out and put back.
    const marks = movable.map((it) => container.insertBefore(
      container.ownerDocument.createTextNode(''), it.nodes[0]));
    for (const it of movable) for (const n of it.nodes) container.removeChild(n);
    sorted.forEach((it, i) => { for (const n of it.nodes) container.insertBefore(n, marks[i]); });
    for (const m of marks) container.removeChild(m);
  }
}

module.exports = { indexHeadings, applyOutline };
