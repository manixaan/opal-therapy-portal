'use strict';

/**
 * WAITLIST — Excel (.xlsx) export in Opal colours. A CSV cannot carry
 * formatting, so this is the styled companion to export.csv: same rows,
 * same columns, plus a branded title, a teal header row, banded rows, colour
 * per MMM zone and status, a frozen header, filters and print setup.
 *
 * Hand-built SpreadsheetML zipped with jszip (already a dependency) — no new
 * package. Every cell is an inline string or number: nothing is a formula,
 * so a value starting with "=" can never execute (no formula injection).
 */

const JSZip = require('jszip');

// Opal palette (frontend/current light theme): accent #0f7c6c, deep #0a5d51,
// soft #e4f2ec, coral #e07f5f. ARGB for SpreadsheetML.
const C = {
  teal: 'FF0F7C6C', tealDeep: 'FF0A5D51', tealSoft: 'FFE4F2EC', band: 'FFF5FAF8', ink: 'FF2B2722',
  muted: 'FF6F675D', line: 'FFD3E3DD', white: 'FFFFFFFF', coral: 'FFE07F5F',
};
// MM1 (metropolitan) → MM7 (very remote): cool to warm.
const ZONE_FILLS = ['FFD8EEF7', 'FFDDF1E6', 'FFE9F4D9', 'FFFBF1D2', 'FFFCE4CC', 'FFF9D6C8', 'FFF3C9C4'];
const STATUS_FILLS = { waiting: 'FFFFF1D6', contacted: 'FFDDEBFA', offered: 'FFDDF1E6', withdrawn: 'FFECE9E5', closed: 'FFECE9E5' };
const STATUS_ORDER = ['waiting', 'contacted', 'offered', 'withdrawn', 'closed'];

const WIDTH = {
  Ref: 9, Name: 24, Phone: 15, Email: 30, Referrer: 22, 'Referrer company': 26, 'Referrer email': 30,
  Area: 18, 'MMM zone': 10, Status: 12, 'Date added': 12, 'Next follow-up': 14, 'Admin note': 40, 'Email evidence (count)': 11,
};

// ── Style table (indices are referenced below) ──────────────────────────────
const S = { title: 1, sub: 2, head: 3, cell: 4, band: 5, zone0: 6, status0: 13, num: 18, numBand: 19, note: 20 };

function stylesXml() {
  const fill = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = [
    '<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
    fill(C.teal), fill(C.band), ...ZONE_FILLS.map(fill), ...STATUS_ORDER.map((k) => fill(STATUS_FILLS[k])),
  ];
  const zoneFill = (i) => 4 + i;
  const statusFill = (i) => 4 + ZONE_FILLS.length + i;
  const align = (h, wrap) => `<alignment vertical="center"${h ? ` horizontal="${h}"` : ''}${wrap ? ' wrapText="1"' : ''}/>`;
  const xf = (font, fillId, border, alignment) =>
    `<xf numFmtId="0" fontId="${font}" fillId="${fillId}" borderId="${border}" xfId="0"`
    + `${font ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}`
    + `${alignment ? ' applyAlignment="1">' + alignment + '</xf>' : '/>'}`;
  const xfs = [
    xf(0, 0, 0),                                  // 0 default
    xf(1, 0, 0, align()),                         // 1 title
    xf(2, 0, 0, align()),                         // 2 subtitle
    xf(3, 2, 2, align('left', true)),             // 3 header
    xf(0, 0, 1, align()),                         // 4 cell
    xf(0, 3, 1, align()),                         // 5 banded cell
    ...ZONE_FILLS.map((_, i) => xf(4, zoneFill(i), 1, align('center'))),            // 6–12 zones
    ...STATUS_ORDER.map((_, i) => xf(4, statusFill(i), 1, align('center'))),        // 13–17 status
    xf(0, 0, 1, align('center')),                 // 18 number
    xf(0, 3, 1, align('center')),                 // 19 number, banded
    xf(5, 0, 0, align()),                         // 20 footnote
  ];
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<fonts count="6">'
    + `<font><sz val="10"/><color rgb="${C.ink}"/><name val="Calibri"/><family val="2"/></font>`
    + `<font><b/><sz val="16"/><color rgb="${C.tealDeep}"/><name val="Calibri"/><family val="2"/></font>`
    + `<font><sz val="9"/><color rgb="${C.muted}"/><name val="Calibri"/><family val="2"/></font>`
    + `<font><b/><sz val="10"/><color rgb="${C.white}"/><name val="Calibri"/><family val="2"/></font>`
    + `<font><b/><sz val="10"/><color rgb="${C.ink}"/><name val="Calibri"/><family val="2"/></font>`
    + `<font><i/><sz val="8"/><color rgb="${C.muted}"/><name val="Calibri"/><family val="2"/></font>`
    + '</fonts>'
    + `<fills count="${fills.length}">${fills.join('')}</fills>`
    + '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>'
    + `<border><left style="thin"><color rgb="${C.line}"/></left><right style="thin"><color rgb="${C.line}"/></right>`
    + `<top style="thin"><color rgb="${C.line}"/></top><bottom style="thin"><color rgb="${C.line}"/></bottom><diagonal/></border>`
    + `<border><left/><right/><top/><bottom style="medium"><color rgb="${C.tealDeep}"/></bottom><diagonal/></border></borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    + '</styleSheet>';
}

// ── Cells ───────────────────────────────────────────────────────────────────

/** XML-safe text: escape, and drop characters XML 1.0 cannot hold. */
function xmlText(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .slice(0, 32000);
}

function colLetter(i) {
  let s = ''; let n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function cell(ref, value, style) {
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  const t = xmlText(value);
  if (!t) return `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${t}</t></is></c>`;
}

function zoneLabel(zone) {
  return zone === 'all' ? 'All zones' : zone === 'unzoned' ? 'No zone' : 'MM' + zone;
}

const HEADER_ROW = 4;

function sheetXml(rows, columns, { zone = 'all', area = null, now = new Date() } = {}) {
  const last = colLetter(columns.length - 1);
  const out = [];
  out.push(`<row r="1" ht="24" customHeight="1">${cell('A1', 'Opal Therapy — Waitlist', S.title)}</row>`);
  const sub = [zoneLabel(zone), area ? 'Area: ' + area : 'All areas', `${rows.length} ${rows.length === 1 ? 'person' : 'people'}`,
    'Exported ' + now.toISOString().slice(0, 10)].join('  ·  ');
  out.push(`<row r="2">${cell('A2', sub, S.sub)}</row>`);
  out.push(`<row r="3">${cell('A3', 'Internal — contact details only, no therapy or clinical information. Handle under the privacy policy.', S.note)}</row>`);
  out.push(`<row r="${HEADER_ROW}" ht="30" customHeight="1">`
    + columns.map(([h], i) => cell(colLetter(i) + HEADER_ROW, h, S.head)).join('') + '</row>');
  rows.forEach((r, ri) => {
    const rn = HEADER_ROW + 1 + ri;
    const banded = ri % 2 === 1;
    const cells = columns.map(([h, f], ci) => {
      const ref = colLetter(ci) + rn;
      const v = f(r);
      if (h === 'MMM zone') {
        const z = Number(r.mmm_zone);
        return cell(ref, v, z >= 1 && z <= 7 ? S.zone0 + z - 1 : (banded ? S.band : S.cell));
      }
      if (h === 'Status') {
        const i = STATUS_ORDER.indexOf(r.status);
        const label = v ? String(v)[0].toUpperCase() + String(v).slice(1) : '';
        return cell(ref, label, i >= 0 ? S.status0 + i : (banded ? S.band : S.cell));
      }
      if (h === 'Email evidence (count)') return cell(ref, Number(v) || 0, banded ? S.numBand : S.num);
      return cell(ref, v, banded ? S.band : S.cell);
    });
    out.push(`<row r="${rn}">${cells.join('')}</row>`);
  });
  const lastRow = HEADER_ROW + Math.max(rows.length, 1);
  const cols = columns.map(([h], i) => `<col min="${i + 1}" max="${i + 1}" width="${WIDTH[h] || 16}" customWidth="1"/>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + `<sheetPr><tabColor rgb="${C.teal}"/><pageSetUpPr fitToPage="1"/></sheetPr>`
    + `<dimension ref="A1:${last}${lastRow}"/>`
    + `<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${HEADER_ROW}" topLeftCell="A${HEADER_ROW + 1}" activePane="bottomLeft" state="frozen"/>`
    + `<selection pane="bottomLeft" activeCell="A${HEADER_ROW + 1}" sqref="A${HEADER_ROW + 1}"/></sheetView></sheetViews>`
    + '<sheetFormatPr defaultRowHeight="15"/>'
    + `<cols>${cols}</cols>`
    + `<sheetData>${out.join('')}</sheetData>`
    + `<autoFilter ref="A${HEADER_ROW}:${last}${lastRow}"/>`
    + `<mergeCells count="3"><mergeCell ref="A1:${last}1"/><mergeCell ref="A2:${last}2"/><mergeCell ref="A3:${last}3"/></mergeCells>`
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
    + '<headerFooter><oddFooter>&amp;L&amp;8Opal Therapy — internal&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>'
    + '</worksheet>';
}

async function buildWaitlistXlsx(rows, columns, opts = {}) {
  const last = colLetter(columns.length - 1);
  const lastRow = HEADER_ROW + Math.max(rows.length, 1);
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
    + '</Relationships>');
  zip.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">'
    + '<dc:title>Opal Therapy — Waitlist</dc:title><dc:creator>Opal Therapy Portal</dc:creator></cp:coreProperties>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets><sheet name="Waitlist" sheetId="1" r:id="rId1"/></sheets>'
    + `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Waitlist!$A$${HEADER_ROW}:$${last}$${lastRow}</definedName>`
    + `<definedName name="_xlnm.Print_Titles" localSheetId="0">Waitlist!$${HEADER_ROW}:$${HEADER_ROW}</definedName></definedNames>`
    + '</workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '</Relationships>');
  zip.file('xl/styles.xml', stylesXml());
  zip.file('xl/worksheets/sheet1.xml', sheetXml(rows, columns, opts));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { buildWaitlistXlsx, sheetXml, stylesXml, xmlText, colLetter, OPAL_COLOURS: C, ZONE_FILLS };
