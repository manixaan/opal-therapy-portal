'use strict';

/**
 * TEMPLATE COMPOSITION — resolve a document instance, then render it.
 *
 *   resolveDocument({ template, row, client })   → the resolved state
 *   composePortalDocx(state)                     → the in-portal document
 *   exportDocument(state, format)                → the independent document
 *
 * ── One computation, three surfaces ─────────────────────────────────────────
 * The preview, the Word export and the PDF export all start from
 * composePortalDocx(state) with the same state object. That is the same rule
 * the FCA follows and for the same reason: a preview composed independently is
 * a second implementation of the document, and the failure it produces is
 * "the preview showed something the file does not".
 *
 *   resolveDocument      → scalarData, scalarSources, missingFields
 *   composePortalDocx    → the portal-bound .docx (preview renders this)
 *   severDocx            → the boundary: bindings out, values kept
 *   readDocumentModel    → what the severed file actually contains
 *   renderTemplatePdf    → the PDF, from that same severed content
 *
 * ── Precedence ──────────────────────────────────────────────────────────────
 * Unchanged from fca/resolve-scalars.js, which is the only resolver:
 * a user's own entry for this document wins; otherwise Splose is authoritative
 * for identity and contact; the organisation-scoped client profile supplies
 * durable facts Splose has no field for; organisation settings supply
 * letterhead; anything left is MISSING and is never inferred.
 *
 * A value typed here belongs to THIS DOCUMENT. Nothing in this module writes to
 * the client profile, to organisation settings or to the master — completing a
 * document instance cannot alter anything it was resolved from.
 */

const crypto = require('crypto');

const { resolveScalars } = require('../fca/resolve-scalars');
const { composeDocx, FCA_OPTIONS } = require('../fca/docx-engine');
const {
  normaliseSelection, normaliseCustomSections, buildManifest, DEFAULT_CATALOGUE,
} = require('../fca/manifest');
const { readMaster } = require('./catalogue');
const { severDocx, scrubPortalSurface } = require('./export-boundary');
const { readDocumentModel } = require('./document-model');
const { renderTemplatePdf } = require('./pdf-export');
const {
  APPENDICES_SECTION_TAG, insertAppendixEntries, mergeAppendixPdfs, appendixItems,
} = require('./appendices');

const HEADING_LEVELS = [1, 2, 3];

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MIME = 'application/pdf';

/** A short, human document reference derived from the instance's own id. */
function documentReference(row) {
  const stem = String(row.id || '').replace(/-/g, '').slice(0, 8).toUpperCase();
  return `OPAL-${stem}`;
}

function issueDate(row) {
  const d = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Resolve every control the master declares.
 *
 * @param {object} template  a catalogue entry
 * @param {object} row       the template_documents row
 * @param {object} client    { splose, profile, currentPlan, goals } or nulls
 * @param {object} portal    loadPortalData() shape
 * @param {object} organisation loadOrganisationSettings() shape
 */
function resolveDocument({ template, row, client = {}, portal = null, organisation = null }) {
  const overrides = (row && row.field_values && typeof row.field_values === 'object')
    ? row.field_values
    : {};

  const { scalarData, scalarSources, missingFields } = resolveScalars({
    splose: client.splose || null,
    profile: client.profile || null,
    currentPlan: client.currentPlan || null,
    goals: client.goals || [],
    overrides,
    portal,
    organisation,
    server: { documentReference: documentReference(row), reportDate: issueDate(row) },
    catalogue: template.catalogue,
  });

  return { template, row, scalarData, scalarSources, missingFields };
}

/**
 * The section structure this document composes with.
 *
 * Templates with no section catalogue render the complete master, untouched.
 * The FCA carries one, so its stored selection/order — `row.sections`, shaped
 * `{ selected: [tags], order: [tags] }` — is normalised through the SAME
 * helpers the FCA wizard uses: unknown tags are dropped, order falls back to
 * the master's own, and the dependent results-table rows of an excluded
 * assessment travel with it. The helpers are given the TEMPLATE'S OWN
 * catalogue rather than the wizard's default, because the Templates editor
 * treats no section as required — a stored removal is honoured, not overruled.
 */
function manifestCatalogue(template) {
  const sc = template.sectionCatalogue;
  return {
    ...DEFAULT_CATALOGUE,
    SECTIONS: sc.SECTIONS,
    SECTION_BY_TAG: sc.SECTION_BY_TAG,
    REQUIRED_SECTION_TAGS: sc.REQUIRED_SECTION_TAGS,
    MAX_CUSTOM_SECTIONS: sc.MAX_CUSTOM_SECTIONS,
    MAX_CUSTOM_TITLE_CHARS: sc.MAX_CUSTOM_TITLE_CHARS,
    MAX_CUSTOM_GUIDANCE_CHARS: sc.MAX_CUSTOM_GUIDANCE_CHARS,
  };
}

function sectionStructure(template, row, { hasAppendices = false } = {}) {
  if (!template.sectionCatalogue) return { sections: [], dependentRows: [] };

  const stored = (row && row.sections && typeof row.sections === 'object'
    && !Array.isArray(row.sections)) ? row.sections : {};

  // An attached appendix needs somewhere to print: the Appendices section is
  // put back whenever the document carries one, whatever the stored choice.
  let selectedStored = Array.isArray(stored.selected) ? stored.selected : undefined;
  if (hasAppendices && selectedStored && !selectedStored.includes(APPENDICES_SECTION_TAG)) {
    selectedStored = [...selectedStored, APPENDICES_SECTION_TAG];
  }

  const cat = manifestCatalogue(template);
  const { selectedSections, sectionOrder } = normaliseSelection({
    selectedSections: selectedStored,
    sectionOrder: Array.isArray(stored.order) ? stored.order : undefined,
  }, cat);

  // Clinician-created sections, rendered at the master's custom-section
  // anchor. Ids are server-minted at save time, so the derived tag is stable
  // across composes; the fallback factory only fires for a legacy row.
  const storedCustom = Array.isArray(stored.custom) ? stored.custom.filter(Boolean) : [];
  const customSections = normaliseCustomSections(
    storedCustom.map((c) => ({ id: c.id, title: c.title, guidance: c.guidance })),
    () => crypto.randomUUID(),
    cat
  );

  const manifest = buildManifest({
    selectedSections,
    sectionOrder,
    customSections,
    scalarData: {},
    scalarSources: {},
    excludedFields: [],
  }, cat);

  // Heading-level overrides: master sections are keyed by tag, custom
  // sections by their stored id (their tag is derived, so the id is the
  // stable key the editor holds).
  const levels = (stored.levels && typeof stored.levels === 'object') ? stored.levels : {};
  const levelById = new Map(storedCustom
    .filter((c) => c.id !== undefined)
    .map((c) => [String(c.id), c.level]));
  const levelByCustomTag = new Map();
  for (const c of customSections) {
    const lv = levelById.get(String(c.id));
    if (HEADING_LEVELS.includes(lv)) levelByCustomTag.set(c.tag, lv);
  }

  const sections = manifest.sections.map((s) => {
    // A custom section with no stored level takes the template's own default
    // (a letter's sections print at Heading 3, not the builder's Heading 2).
    const lv = s.kind === 'custom'
      ? (levelByCustomTag.get(s.tag) || template.customDefaultLevel)
      : levels[s.tag];
    return HEADING_LEVELS.includes(lv) ? { ...s, headingLevel: lv } : s;
  });

  return { sections, dependentRows: manifest.dependentRows };
}

/**
 * The in-portal document: still bound, still carrying the master's own prompts
 * for anything outstanding. This is what the live preview renders, and it is
 * the input the export boundary severs — so a section choice made in the
 * editor is visible in the preview AND in both exports, because all three are
 * this one composition.
 */
async function composePortalDocx(state) {
  const { template, row, scalarData } = state;
  const appendices = Array.isArray(state.appendices) ? state.appendices : [];
  const structure = sectionStructure(template, row, { hasAppendices: appendices.length > 0 });
  const composed = await composeDocx({
    templateBuffer: readMaster(template),
    manifest: {
      scalarData,
      scalarSources: state.scalarSources,
      sections: structure.sections,
      excludedTags: [],
      dependentRows: structure.dependentRows,
      outline: template.headingOutline ? ((row.sections && row.sections.outline) || null) : null,
    },
    options: {
      controlParts: template.controlParts,
      customSectionAnchor: template.customSectionAnchor,
      // Clinician-created sections use the FCA's own builder, so a custom
      // section looks identical in every template that offers them.
      buildCustomSection: template.sectionCatalogue ? FCA_OPTIONS.buildCustomSection : null,
      multilineTags: template.multilineTags,
      dropParagraphWhenEmpty: template.optionalLineTags || new Set(),
      // Narratives written as one paragraph per line, and table rows left
      // out when every value in them is empty.
      paragraphTags: template.paragraphTags || null,
      dropRowWhenEmpty: template.optionalRowTags || null,
      // A template whose sections can change must keep its cached contents
      // list honest; the others ship the master's own TOC untouched.
      rebuildToc: Boolean(template.sectionCatalogue),
      label: `template:${template.id}`,
    },
  });
  let buffer = Buffer.isBuffer(composed) ? composed : composed.buffer;

  // Every attachment is named inside the Appendices section, so the contents
  // list and the Word download both carry it.
  buffer = await insertAppendixEntries(buffer, appendices);

  // The master's template-maintainer language ("Using this FCA template",
  // the TEMPLATE CONTROL header band) is for people MAINTAINING the master,
  // not for a clinician completing a document — so it never reaches the
  // portal surface either. The export boundary keeps its own removal and
  // verification as the backstop.
  return scrubPortalSurface({
    buffer,
    controlParts: template.controlParts,
    internalBlocks: template.internalBlocks || [],
    textReplacements: template.textReplacements || [],
  });
}

/** Filename stem, safe for a Content-Disposition and for a filesystem. */
function safePart(value, fallback) {
  const s = String(value || '').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-');
  return s || fallback;
}

/** The participant this document resolves against, when the template names one. */
function participantName(state) {
  const tag = state.template.participantTag;
  const v = tag ? state.scalarData[tag] : null;
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s || null;
}

/**
 * The exported document's own title: the instance title, with the participant
 * appended when the document is about one — "Functional Capacity Assessment —
 * Jane Smith", never just the generic template name. Nothing beyond the name
 * is added: an NDIS number in a filename or a title bar is disclosure, not
 * context.
 */
function exportTitle(state) {
  const base = String(state.row.title || state.template.name).trim() || state.template.name;
  const name = participantName(state);
  if (!name) return base;
  if (base.toLowerCase().includes(name.toLowerCase())) return base;
  return `${base} — ${name}`;
}

function exportFilename(state, extension) {
  const { template, row } = state;
  const name = participantName(state);
  const title = String(row.title || '').trim();

  const parts = [template.filenameStem];
  // The instance title, when it says more than the template's own name does.
  if (title && title !== template.name) parts.push(safePart(title, ''));
  // The participant, unless the title already names them.
  if (name && !parts.some((p) => p.toLowerCase().includes(safePart(name, '').toLowerCase()))) {
    parts.push(safePart(name, ''));
  }
  return `${parts.filter(Boolean).join('-')}.${extension}`;
}

/**
 * The independent document. Word and PDF are the SAME severed bytes read twice,
 * which is what makes "both exports represent the same document state" a
 * property of the pipeline rather than a claim about it.
 *
 * @returns {{ buffer, filename, contentType, unfinished, report }}
 */
async function exportDocument(state, format) {
  const { template, row } = state;

  const portalDocx = await composePortalDocx(state);

  const resolvedSet = new Set(
    Object.keys(state.scalarData).filter((tag) => {
      const v = state.scalarData[tag];
      return v !== null && v !== undefined && String(v).trim() !== '';
    })
  );

  const fields = template.scalars.map((s) => ({
    tag: s.tag,
    label: s.label,
    resolved: resolvedSet.has(s.tag),
    // An unfinished date exports as Word's own calendar picker, not a text box.
    isDate: Boolean(s.isDate),
  }));

  const title = exportTitle(state);

  const severed = await severDocx({
    buffer: portalDocx,
    fields,
    controlParts: template.controlParts,
    internalTags: template.internalTags,
    anchorTags: template.anchorTags,
    internalBlocks: template.internalBlocks || [],
    internalSentences: template.internalSentences || [],
    textReplacements: template.textReplacements || [],
    documentTitle: title,
  });

  if (format === 'docx') {
    return {
      buffer: severed.buffer,
      filename: exportFilename(state, 'docx'),
      contentType: DOCX_MIME,
      unfinished: severed.unfinished,
      report: severed.report,
    };
  }

  const model = await readDocumentModel(severed.buffer);
  let buffer = await renderTemplatePdf({
    model,
    title,
    footer: template.footer,
  });

  // The PDF is where attachments travel whole: a divider page per appendix,
  // then its own pages, after the report.
  const appendices = Array.isArray(state.appendices) ? state.appendices : [];
  if (appendices.length) {
    buffer = await mergeAppendixPdfs(buffer, await appendixItems(appendices));
  }

  return {
    buffer,
    filename: exportFilename(state, 'pdf'),
    contentType: PDF_MIME,
    unfinished: severed.unfinished,
    report: severed.report,
  };
}

module.exports = {
  resolveDocument,
  composePortalDocx,
  exportDocument,
  documentReference,
  sectionStructure,
  exportTitle,
  DOCX_MIME,
  PDF_MIME,
};
