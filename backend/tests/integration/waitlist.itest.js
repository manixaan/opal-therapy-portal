'use strict';

/**
 * WAITLIST — integration tests. Real Express routes, real sessions, real SQL
 * (migration 126). Fabricated sample data only.
 *
 * Boundary first: the waitlist is owner/admin only and must be refused at the
 * API — a hidden tab is not a control. Then the spreadsheet lifecycle (add,
 * edit, remove), MMM zone switching (All / MM1–MM7 / unzoned) with counts,
 * the therapy-data screen, .eml evidence (off by default, opaque, private
 * download) and the CSV / PDF exports. Then (migration 127) any supported file
 * type checked by content, inline quick-view bytes under a sandbox CSP,
 * attachments pulled out of an email, and import of an email as a new row
 * prefilled from its headers only.
 */

const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');

const PASSWORD = 'WaitlistPass1';

function buildApp() {
  const app = express();
  app.use(bodyParser.json({ limit: '8mb' }));
  app.use(session({ secret: process.env.SESSION_SECRET, resave: false, saveUninitialized: false, cookie: { secure: false } }));
  app.use('/', require('../../auth'));
  app.use('/', require('../../waitlist-routes'));
  return app;
}

let app;
let org;

async function agentFor(role, orgId) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const user = await seedUser({ password_hash: hash, role, organisation_id: orgId });
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email: user.email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, user };
}

const SAMPLE = [
  { contactName: 'Sample Person A', area: 'Kununurra', mmmZone: 'MM7', contactEmail: 'a@example.test' },
  { contactName: 'Sample Person B', area: 'Kununurra', mmmZone: 7 },
  { contactName: 'Sample Person C', area: 'Broome', mmmZone: 5 },
  { contactName: 'Sample Person D', area: 'Perth' }, // no zone recorded
];

beforeAll(() => { app = buildApp(); });
beforeEach(async () => {
  await truncateAll();
  require('../../auth')._resetLoginRateLimit();
  org = await seedOrganisation('Waitlist Test Org');
  delete process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED;
  delete process.env.WAITLIST_ATTACHMENTS_ENABLED;
});
afterAll(async () => {
  delete process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED;
  delete process.env.WAITLIST_ATTACHMENTS_ENABLED;
  await closePool();
});

describe('access boundary', () => {
  test('unauthenticated → 401', async () => {
    expect((await request(app).get('/api/waitlist/entries')).status).toBe(401);
  });

  test.each(['therapist', 'read_only'])('%s is refused on every route', async (role) => {
    const { agent } = await agentFor(role, org.id);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [m, url] of [
      ['get', '/api/waitlist/entries'], ['post', '/api/waitlist/entries'],
      ['patch', `/api/waitlist/entries/${id}`], ['delete', `/api/waitlist/entries/${id}`],
      ['get', `/api/waitlist/entries/${id}/evidence`], ['post', `/api/waitlist/entries/${id}/evidence`],
      ['get', `/api/waitlist/evidence/${id}/download`], ['get', `/api/waitlist/evidence/${id}/view`],
      ['post', `/api/waitlist/entries/${id}/evidence-references`], ['delete', `/api/waitlist/evidence/${id}`],
      ['get', '/api/waitlist/export.csv'], ['get', '/api/waitlist/export.pdf'], ['get', '/api/waitlist/export.zip'],
      ['get', '/api/waitlist/export.xlsx'],
      ['get', `/api/waitlist/evidence/${id}/preview`], ['post', '/api/waitlist/import/email'],
    ]) {
      const res = await agent[m](url).send(m === 'get' ? undefined : SAMPLE[0]);
      expect(`${m} ${url} ${res.status}`).toBe(`${m} ${url} 403`);
    }
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries');
    expect(rows[0].n).toBe(0);
  });

  test('another organisation cannot see or touch an entry', async () => {
    const { agent: owner } = await agentFor('owner', org.id);
    const created = await owner.post('/api/waitlist/entries').send(SAMPLE[0]);
    const other = await seedOrganisation('Other Org');
    const { agent: stranger } = await agentFor('owner', other.id);
    expect((await stranger.get('/api/waitlist/entries')).body.entries).toEqual([]);
    expect((await stranger.patch(`/api/waitlist/entries/${created.body.entry.id}`).send({ area: 'X' })).status).toBe(404);
    expect((await stranger.delete(`/api/waitlist/entries/${created.body.entry.id}`)).status).toBe(404);
  });
});

describe('spreadsheet lifecycle', () => {
  test('admin adds, edits and removes a row; every step is audited without values', async () => {
    const { agent } = await agentFor('admin', org.id);
    const c = await agent.post('/api/waitlist/entries').send({ ...SAMPLE[0], adminNote: 'Prefers afternoon calls' });
    expect(c.status).toBe(201);
    expect(c.body.entry).toMatchObject({ ref: 'WL-0001', area: 'Kununurra', mmmZone: 7, status: 'waiting' });
    const id = c.body.entry.id;

    const e = await agent.patch(`/api/waitlist/entries/${id}`).send({ status: 'contacted', mmmZone: '', nextFollowUp: '2027-01-10' });
    expect(e.status).toBe(200);
    expect(e.body.entry).toMatchObject({ status: 'contacted', mmmZone: null, nextFollowUp: '2027-01-10', area: 'Kununurra' });

    expect((await agent.delete(`/api/waitlist/entries/${id}`)).status).toBe(200);
    expect((await agent.get('/api/waitlist/entries')).body.entries).toEqual([]);
    // soft remove: the row survives for the audit trail
    const { rows } = await db.pool.query('SELECT deleted_at FROM waitlist_entries WHERE id = $1', [id]);
    expect(rows[0].deleted_at).not.toBeNull();
    expect((await agent.patch(`/api/waitlist/entries/${id}`).send({ area: 'X' })).status).toBe(404);

    const audit = await db.pool.query(
      "SELECT action, metadata FROM audit_logs WHERE action LIKE 'waitlist.%' ORDER BY created_at");
    expect(audit.rows.map((r) => r.action)).toEqual(['waitlist.entry_created', 'waitlist.entry_updated', 'waitlist.entry_removed']);
    const flat = JSON.stringify(audit.rows);
    expect(flat).not.toContain('Sample Person');
    expect(flat).not.toContain('afternoon');
    expect(flat).toContain('"fields"');
  });

  test('therapy content and unknown fields never reach the table', async () => {
    const { agent } = await agentFor('owner', org.id);
    const bad = await agent.post('/api/waitlist/entries').send({ ...SAMPLE[0], adminNote: 'Awaiting OT assessment' });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.adminNote).toMatch(/therapy or clinical/);
    const ok = await agent.post('/api/waitlist/entries').send({ ...SAMPLE[1], diagnosis: 'should be dropped', ndisNumber: '431234567' });
    expect(ok.status).toBe(201);
    const { rows } = await db.pool.query('SELECT row_to_json(e)::text AS j FROM waitlist_entries e');
    expect(rows).toHaveLength(1);
    expect(rows[0].j).not.toContain('should be dropped');
    expect(rows[0].j).not.toContain('431234567');
    const patch = await agent.patch(`/api/waitlist/entries/${ok.body.entry.id}`).send({ area: 'Autism centre' });
    expect(patch.status).toBe(400);
  });

  test('database rejects an out-of-range zone even if validation were bypassed', async () => {
    await expect(db.pool.query(
      "INSERT INTO waitlist_entries (contact_name, area, mmm_zone) VALUES ('x','y',8)")).rejects.toThrow();
  });
});

describe('MMM zone switching', () => {
  test('All, each MM zone and unzoned return the right rows, with counts', async () => {
    const { agent } = await agentFor('owner', org.id);
    for (const s of SAMPLE) expect((await agent.post('/api/waitlist/entries').send(s)).status).toBe(201);

    const all = await agent.get('/api/waitlist/entries?zone=all');
    expect(all.body.entries).toHaveLength(4);
    expect(all.body.zoneCounts).toEqual({ all: 4, unzoned: 1, mm1: 0, mm2: 0, mm3: 0, mm4: 0, mm5: 1, mm6: 0, mm7: 2 });
    expect(all.body.areas).toEqual([
      { area: 'Broome', count: 1 }, { area: 'Kununurra', count: 2 }, { area: 'Perth', count: 1 }]);

    const mm7 = await agent.get('/api/waitlist/entries?zone=mm7');
    expect(mm7.body.zone).toBe('mm7');
    expect(mm7.body.entries.map((e) => e.contactName).sort()).toEqual(['Sample Person A', 'Sample Person B']);
    expect((await agent.get('/api/waitlist/entries?zone=MM5')).body.entries).toHaveLength(1);
    expect((await agent.get('/api/waitlist/entries?zone=mm3')).body.entries).toEqual([]);
    const un = await agent.get('/api/waitlist/entries?zone=unzoned');
    expect(un.body.entries.map((e) => e.area)).toEqual(['Perth']);
    expect(un.body.entries[0].mmmZone).toBeNull(); // never inferred
    expect((await agent.get('/api/waitlist/entries?zone=mm8')).status).toBe(400);

    const byArea = await agent.get('/api/waitlist/entries?zone=all&area=kununurra');
    expect(byArea.body.entries).toHaveLength(2);
  });
});

describe('.eml evidence', () => {
  const eml = Buffer.from('From: sample@example.test\r\nSubject: Fabricated sample\r\n\r\nFabricated body.\r\n');

  async function entryAs(role) {
    const a = await agentFor(role, org.id);
    const c = await a.agent.post('/api/waitlist/entries').send(SAMPLE[0]);
    return { ...a, id: c.body.entry.id };
  }

  test('is refused while the environment flag is off', async () => {
    const { agent, id } = await entryAs('owner');
    const res = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'sample.eml', fileData: eml.toString('base64') });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('evidence_disabled');
    expect((await agent.get(`/api/waitlist/entries/${id}/evidence`)).body.evidenceEnabled).toBe(false);
  });

  test('when enabled: attach .eml, list, download byte-exact as attachment, remove', async () => {
    process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED = 'true';
    const { agent, id } = await entryAs('admin');
    expect((await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'x.msg', fileData: eml.toString('base64') })).status).toBe(415);
    const up = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'sample.eml', fileData: eml.toString('base64') });
    expect(up.status).toBe(201);

    const list = await agent.get(`/api/waitlist/entries/${id}/evidence`);
    expect(list.body.evidence).toHaveLength(1);
    expect(list.body.evidence[0]).toMatchObject({ fileName: 'sample.eml', sizeBytes: eml.length });
    expect((await agent.get('/api/waitlist/entries')).body.entries[0].evidenceCount).toBe(1);

    const dl = await agent.get(`/api/waitlist/evidence/${up.body.evidenceId}/download`)
      .buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toMatch(/message\/rfc822/);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(dl.body, eml)).toBe(0);

    // another org cannot download it
    const other = await seedOrganisation('Other');
    const { agent: stranger } = await agentFor('owner', other.id);
    expect((await stranger.get(`/api/waitlist/evidence/${up.body.evidenceId}/download`)).status).toBe(404);

    expect((await agent.delete(`/api/waitlist/evidence/${up.body.evidenceId}`)).status).toBe(200);
    expect((await agent.get(`/api/waitlist/entries/${id}/evidence`)).body.evidence).toEqual([]);
    expect((await agent.get(`/api/waitlist/evidence/${up.body.evidenceId}/download`)).status).toBe(404);
  });
});

describe('exports', () => {
  test('CSV follows the zone filter and is audited', async () => {
    const { agent } = await agentFor('owner', org.id);
    for (const s of SAMPLE) await agent.post('/api/waitlist/entries').send(s);
    const res = await agent.get('/api/waitlist/export.csv?zone=mm7');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="waitlist-mm7-\d{4}-\d{2}-\d{2}\.csv"/);
    const lines = res.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines.slice(1).every((l) => l.includes(',Kununurra,MM7,'))).toBe(true);
    const all = await agent.get('/api/waitlist/export.csv');
    expect(all.text.trim().split('\r\n')).toHaveLength(5);
    const { rows } = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.exported'");
    expect(rows).toHaveLength(2);
  });

  test('PDF is a real PDF', async () => {
    const { agent } = await agentFor('admin', org.id);
    for (const s of SAMPLE) await agent.post('/api/waitlist/entries').send(s);
    const res = await agent.get('/api/waitlist/export.pdf?zone=all')
      .buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.slice(0, 5).toString()).toBe('%PDF-');
    const { PDFDocument } = require('pdf-lib');
    const doc = await PDFDocument.load(res.body);
    expect(doc.getPageCount()).toBe(1);
  });
});

const binary = (r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); };

describe('email view, references and explicit sharing', () => {
  const eml = Buffer.from([
    'From: Sample <sample@example.test>', 'Subject: =?utf-8?Q?Fabricated_sample?=',
    'Content-Type: multipart/alternative; boundary="b"', '',
    '--b', 'Content-Type: text/plain', '', 'Fabricated plain body.', '--b',
    'Content-Type: text/html', '', '<p>Fabricated <img src="https://tracker.example/p.gif"></p>', '--b--', '',
  ].join('\r\n'));

  async function setup() {
    process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED = 'true';
    const { agent } = await agentFor('owner', org.id);
    const a = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    const b = (await agent.post('/api/waitlist/entries').send(SAMPLE[2])).body.entry.id;
    const fileA = (await agent.post(`/api/waitlist/entries/${a}/evidence`)
      .send({ fileName: 'sample-a.eml', fileData: eml.toString('base64') })).body.evidenceId;
    const fileB = (await agent.post(`/api/waitlist/entries/${b}/evidence`)
      .send({ fileName: 'sample-b.eml', fileData: eml.toString('base64') })).body.evidenceId;
    const refRes = await agent.post(`/api/waitlist/entries/${a}/evidence-references`)
      .send({ fileName: '2026-11-02 enquiry.eml', emailDate: '2026-11-02', note: 'Downloaded to shared drive' });
    expect(refRes.status).toBe(201);
    return { agent, a, b, fileA, fileB, refA: refRes.body.evidenceId };
  }

  async function zipOf(agent, url) {
    const res = await agent.get(url).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const JSZip = require('jszip');
    return { res, zip: await JSZip.loadAsync(res.body) };
  }

  test('a file is viewable as text only; a reference has no content to view or download', async () => {
    const { agent, fileA, refA, a } = await setup();
    const v = await agent.get(`/api/waitlist/evidence/${fileA}/view`);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ fileName: 'sample-a.eml', subject: 'Fabricated sample', body: 'Fabricated plain body.' });
    expect(JSON.stringify(v.body)).not.toMatch(/<p>|tracker/);
    expect((await agent.get(`/api/waitlist/evidence/${refA}/view`)).status).toBe(404);
    expect((await agent.get(`/api/waitlist/evidence/${refA}/download`)).status).toBe(404);
    const list = (await agent.get(`/api/waitlist/entries/${a}/evidence`)).body.evidence;
    expect(list.map((x) => x.kind).sort()).toEqual(['file', 'reference']);
    expect(list.find((x) => x.kind === 'reference')).toMatchObject({ emailDate: '2026-11-02', note: 'Downloaded to shared drive', sizeBytes: null });
    const { rows } = await db.pool.query("SELECT file_data FROM waitlist_evidence WHERE kind = 'reference'");
    expect(rows[0].file_data).toBeNull();
    const audit = await db.pool.query("SELECT action FROM audit_logs WHERE action IN ('waitlist.evidence_viewed','waitlist.evidence_referenced')");
    expect(audit.rows.map((r) => r.action).sort()).toEqual(['waitlist.evidence_referenced', 'waitlist.evidence_viewed']);
  });

  test('references work with file upload switched off, and are screened', async () => {
    const { agent } = await agentFor('admin', org.id);
    const id = (await agent.post('/api/waitlist/entries').send(SAMPLE[1])).body.entry.id;
    expect((await agent.post(`/api/waitlist/entries/${id}/evidence-references`).send({ fileName: 'x.eml' })).status).toBe(201);
    const bad = await agent.post(`/api/waitlist/entries/${id}/evidence-references`).send({ fileName: 'x.eml', note: 'OT assessment notes' });
    expect(bad.status).toBe(400);
  });

  test('shareable copy carries NO email by default', async () => {
    const { agent } = await setup();
    const { res, zip } = await zipOf(agent, '/api/waitlist/export.zip?zone=all');
    expect(res.headers['content-disposition']).toMatch(/waitlist-all-zones-.*\.zip/);
    const names = Object.keys(zip.files);
    expect(names.sort()).toEqual(['README.txt', 'waitlist.csv', 'waitlist.html', 'waitlist.pdf']);
    const html = await zip.file('waitlist.html').async('string');
    expect(html).not.toContain('sample-a.eml');
    expect(html).not.toContain('2026-11-02 enquiry.eml');
    expect(await zip.file('README.txt').async('string')).toMatch(/not included/);
  });

  test('only explicitly selected emails are included; others and foreign ids are not', async () => {
    const { agent, fileA, refA } = await setup();
    const other = await seedOrganisation('Other');
    const { agent: stranger } = await agentFor('owner', other.id);
    const sid = (await stranger.post('/api/waitlist/entries').send(SAMPLE[3])).body.entry.id;
    const foreign = (await stranger.post(`/api/waitlist/entries/${sid}/evidence`)
      .send({ fileName: 'foreign.eml', fileData: eml.toString('base64') })).body.evidenceId;

    const { zip } = await zipOf(agent, `/api/waitlist/export.zip?zone=all&emails=${fileA},${refA},${foreign}`);
    const names = Object.keys(zip.files).filter((n) => n.startsWith('emails/') && !n.endsWith('/'));
    expect(names).toEqual(['emails/WL-0001/sample-a.eml']);
    expect(Buffer.compare(await zip.file(names[0]).async('nodebuffer'), eml)).toBe(0);
    const html = await zip.file('waitlist.html').async('string');
    expect(html).toContain('emails/WL-0001/sample-a.eml');
    expect(html).toContain('2026-11-02 enquiry.eml');   // the selected reference is listed
    expect(html).not.toContain('sample-b.eml');          // not selected
    expect(html).not.toContain('foreign.eml');           // another organisation's

    const audit = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.exported'");
    expect(audit.rows[audit.rows.length - 1].metadata).toMatchObject({ format: 'zip', emails: 1, references: 1, selected: 3 });
  });

  test('a selected email outside the zone being exported is not included', async () => {
    const { agent, fileA, fileB } = await setup();
    const { zip } = await zipOf(agent, `/api/waitlist/export.zip?zone=mm5&emails=${fileA},${fileB}`);
    const names = Object.keys(zip.files).filter((n) => n.startsWith('emails/') && !n.endsWith('/'));
    expect(names).toEqual(['emails/WL-0002/sample-b.eml']);
  });

  test('a malformed selection is refused', async () => {
    const { agent } = await agentFor('owner', org.id);
    expect((await agent.get('/api/waitlist/export.zip?emails=all')).status).toBe(400);
  });
});

describe('shareable package lets a recipient read the explicitly included emails', () => {
  const fs = require('fs');
  const path = require('path');
  const fixture = fs.readFileSync(path.join(__dirname, '../fixtures/waitlist/fabricated-enquiry.eml'));

  test('selected fixture: original .eml + text preview in waitlist.html; unselected: neither', async () => {
    process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED = 'true';
    const { agent } = await agentFor('owner', org.id);
    const a = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    const b = (await agent.post('/api/waitlist/entries').send(SAMPLE[1])).body.entry.id;
    const up = (id, name) => agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: name, fileData: fixture.toString('base64') }).then((r) => r.body.evidenceId);
    const chosen = await up(a, 'fabricated-enquiry.eml');
    await up(b, 'not-selected.eml');

    const res = await agent.get(`/api/waitlist/export.zip?zone=mm7&emails=${chosen}`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const zip = await require('jszip').loadAsync(res.body);
    const emls = Object.keys(zip.files).filter((n) => n.endsWith('.eml'));
    expect(emls).toEqual(['emails/WL-0001/fabricated-enquiry.eml']);
    expect(Buffer.compare(await zip.file(emls[0]).async('nodebuffer'), fixture)).toBe(0);

    const html = await zip.file('waitlist.html').async('string');
    const data = JSON.parse(html.match(/<script id="wl-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
    const withEmail = data.entries.filter((e) => e.emails.length);
    expect(withEmail).toHaveLength(1);
    expect(withEmail[0].emails[0].preview).toMatchObject({
      subject: 'FABRICATED FIXTURE – waitlist enquiry', attachmentsOmitted: 1 });
    expect(withEmail[0].emails[0].preview.body).toContain('free after 3pm');
    expect(html).not.toContain('not-selected.eml');
    expect(html).not.toContain('tracker.example.test');
    expect(html).not.toContain('alert("fixture")');
  });
});

describe('attachments of any supported type, with quick view', () => {
  const fs = require('fs');
  const path = require('path');
  const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures/waitlist', n));
  const b64 = (buf) => buf.toString('base64');

  async function entry() {
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    const { agent } = await agentFor('admin', org.id);
    const id = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    return { agent, id };
  }

  test('PDF, Word, image and text attach with a label; listed with type and preview URLs', async () => {
    const { agent, id } = await entry();
    const files = [
      ['fabricated-intake-form.pdf', fx('fabricated-intake-form.pdf'), 'pdf', 'pdf'],
      ['fabricated-supporting-letter.docx', fx('fabricated-supporting-letter.docx'), 'docx', 'docx'],
      ['fabricated-image.png', fx('fabricated-image.png'), 'png', 'image'],
      ['notes.txt', Buffer.from('Fabricated plain note.'), 'txt', 'text'],
    ];
    for (const [name, buf, format] of files) {
      const r = await agent.post(`/api/waitlist/entries/${id}/evidence`)
        .send({ fileName: name, fileData: b64(buf), label: 'Supporting info' });
      expect(`${name} ${r.status} ${r.body.format}`).toBe(`${name} 201 ${format}`);
    }
    const list = (await agent.get(`/api/waitlist/entries/${id}/evidence`)).body.evidence;
    expect(list).toHaveLength(4);
    for (const [name, , format, kind] of files) {
      const f = list.find((x) => x.fileName === name);
      expect(f).toMatchObject({ format, previewKind: kind, label: 'Supporting info',
        previewUrl: `/api/waitlist/evidence/${f.id}/preview`, downloadUrl: `/api/waitlist/evidence/${f.id}/download` });
    }
    expect((await agent.get('/api/waitlist/entries')).body.entries[0].evidenceCount).toBe(4);
  });

  test('renamed or unsupported files, and therapy text in a label, are refused', async () => {
    const { agent, id } = await entry();
    const send = (body) => agent.post(`/api/waitlist/entries/${id}/evidence`).send(body);
    expect((await send({ fileName: 'fake.pdf', fileData: b64(Buffer.from('MZ not a pdf')) })).status).toBe(415);
    expect((await send({ fileName: 'tool.exe', fileData: b64(Buffer.from('MZ')) })).status).toBe(415);
    expect((await send({ fileName: 'page.html', fileData: b64(Buffer.from('<script>')) })).status).toBe(415);
    const lab = await send({ fileName: 'a.pdf', fileData: b64(fx('fabricated-intake-form.pdf')), label: 'OT assessment' });
    expect(lab.status).toBe(400);
    expect(lab.body.fields.label).toMatch(/therapy/);
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_evidence');
    expect(rows[0].n).toBe(0);
  });

  test('quick view serves inline bytes under a sandbox CSP; email and unsupported types are not inline', async () => {
    const { agent, id } = await entry();
    const pdf = fx('fabricated-intake-form.pdf');
    const up = async (name, buf) => (await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: name, fileData: b64(buf) })).body.evidenceId;
    const pdfId = await up('intake.pdf', pdf);
    const emlId = await up('mail.eml', fx('fabricated-enquiry.eml'));

    const v = await agent.get(`/api/waitlist/evidence/${pdfId}/preview`).buffer(true).parse(binary);
    expect(v.status).toBe(200);
    expect(v.headers['content-type']).toMatch(/application\/pdf/);
    expect(v.headers['content-disposition']).toMatch(/^inline;/);
    expect(v.headers['content-security-policy']).toMatch(/sandbox/);
    expect(v.headers['x-content-type-options']).toBe('nosniff');
    expect(v.headers['cache-control']).toMatch(/no-store/);
    expect(Buffer.compare(v.body, pdf)).toBe(0);

    expect((await agent.get(`/api/waitlist/evidence/${emlId}/preview`)).status).toBe(404);
    expect((await agent.get(`/api/waitlist/evidence/${pdfId}/view`)).status).toBe(404);

    const other = await seedOrganisation('Other');
    const { agent: stranger } = await agentFor('owner', other.id);
    expect((await stranger.get(`/api/waitlist/evidence/${pdfId}/preview`)).status).toBe(404);

    const { rows } = await db.pool.query(
      "SELECT metadata FROM audit_logs WHERE action = 'waitlist.evidence_previewed'");
    expect(rows).toHaveLength(1);
  });

  test('an attached email brings its supported attachments as files under it', async () => {
    const { agent, id } = await entry();
    const r = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'referral.eml', fileData: b64(fx('fabricated-referral-with-attachments.eml')) });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ format: 'eml', extracted: 2, skipped: 1 });
    const list = (await agent.get(`/api/waitlist/entries/${id}/evidence`)).body.evidence;
    const kids = list.filter((f) => f.sourceEvidenceId === r.body.evidenceId);
    expect(kids.map((k) => k.format).sort()).toEqual(['docx', 'pdf']);
    expect(kids.every((k) => k.label === 'From email')).toBe(true);
    expect(list.some((f) => /\.exe$/.test(f.fileName))).toBe(false);
  });
});

describe('import an email as a new row', () => {
  const fs = require('fs');
  const path = require('path');
  const eml = fs.readFileSync(path.join(__dirname, '../fixtures/waitlist/fabricated-referral-with-attachments.eml'));
  const body = (extra) => ({ fileName: 'referral.eml', fileData: eml.toString('base64'), ...extra });

  test('keeping the file is refused while the flag is off', async () => {
    const { agent } = await agentFor('owner', org.id);
    expect((await agent.post('/api/waitlist/import/email').send(body({ mode: 'file' }))).status).toBe(503);
    expect((await agent.post('/api/waitlist/import/email').send(body({ mode: 'bogus' }))).status).toBe(400);
    const { rows } = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries');
    expect(rows[0].n).toBe(0);
  });

  test('reference-only import stores no email content, works with the flag off, and still stops duplicates', async () => {
    const { agent } = await agentFor('admin', org.id);
    const r = await agent.post('/api/waitlist/import/email').send(body());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ mode: 'reference', extracted: 0 });
    expect(r.body.entry).toMatchObject({ contactEmail: 'referrer@example.test', area: 'To be confirmed', evidenceCount: 1 });

    const { rows } = await db.pool.query('SELECT * FROM waitlist_evidence');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'reference', storage_backend: 'none', file_data: null, storage_key: null, file_size_bytes: null });
    expect(rows[0].message_id).toBeTruthy();
    // nothing from the subject or body anywhere in the database row
    expect(JSON.stringify(rows[0])).not.toMatch(/Subject|occupational|therapy|assessment/i);

    const dup = await agent.post('/api/waitlist/import/email').send(body());
    expect(dup.status).toBe(409);
    // and once attachments are on, the same email still counts as imported
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    expect((await agent.post('/api/waitlist/import/email').send(body({ mode: 'file' }))).status).toBe(409);

    const audit = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.entry_imported'");
    expect(audit.rows[0].metadata).toMatchObject({ mode: 'reference' });
  });

  test('an email file name that carries therapy detail is replaced by a neutral one', async () => {
    const { agent } = await agentFor('owner', org.id);
    const r = await agent.post('/api/waitlist/import/email')
      .send(body({ fileName: 'Referral - occupational therapy assessment.eml' }));
    expect(r.status).toBe(201);
    const { rows } = await db.pool.query('SELECT file_name FROM waitlist_evidence');
    expect(rows[0].file_name).toBe('Referral email 2026-11-10.eml');
  });

  test('prefills from headers only; area to be confirmed; zone not inferred; duplicate refused', async () => {
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    const { agent } = await agentFor('admin', org.id);
    const r = await agent.post('/api/waitlist/import/email').send(body());
    expect(r.status).toBe(201);
    expect(r.body.mode).toBe('file'); // default while attachments are on
    expect(r.body.entry).toMatchObject({
      contactName: 'Sample Referrer', contactEmail: 'referrer@example.test', dateAdded: '2026-11-10',
      area: 'To be confirmed', mmmZone: null, status: 'waiting',
      adminNote: 'Imported from email: confirm contact details', evidenceCount: 3,
    });
    expect(r.body.extracted).toBe(2);

    const ev = (await agent.get(`/api/waitlist/entries/${r.body.entry.id}/evidence`)).body.evidence;
    expect(ev.find((f) => f.format === 'eml')).toMatchObject({ label: 'Referral email', fileName: 'referral.eml' });

    const dup = await agent.post('/api/waitlist/import/email').send(body());
    expect(dup.status).toBe(409);
    expect(dup.body.ref).toBe(r.body.entry.ref);

    const { rows } = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.entry_imported'");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Sample Referrer|referrer@example/);
  });

  test('area and zone come from the batch choice; only .eml can be imported', async () => {
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    const { agent } = await agentFor('owner', org.id);
    const r = await agent.post('/api/waitlist/import/email').send(body({ area: 'Kununurra', mmmZone: 'MM7' }));
    expect(r.status).toBe(201);
    expect(r.body.entry).toMatchObject({ area: 'Kununurra', mmmZone: 7 });
    const pdf = fs.readFileSync(path.join(__dirname, '../fixtures/waitlist/fabricated-intake-form.pdf'));
    expect((await agent.post('/api/waitlist/import/email')
      .send({ fileName: 'x.pdf', fileData: pdf.toString('base64') })).status).toBe(415);
  });
});

describe('object storage (local backend, same key path as blob)', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures/waitlist', n));
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-store-'));
    process.env.DOCUMENT_STORAGE_BACKEND = 'local';
    process.env.DOCUMENT_STORAGE_PATH = root;
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
  });
  afterEach(() => {
    delete process.env.DOCUMENT_STORAGE_BACKEND;
    delete process.env.DOCUMENT_STORAGE_PATH;
  });

  test('files live under waitlist/<organisation>/, not under the uploader, and read back byte-exact', async () => {
    const { agent, user } = await agentFor('admin', org.id);
    const id = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    const pdf = fx('fabricated-intake-form.pdf');
    const up = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'intake.pdf', fileData: pdf.toString('base64') });
    expect(up.status).toBe(201);
    const eml = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'referral.eml', fileData: fx('fabricated-referral-with-attachments.eml').toString('base64') });
    expect(eml.body).toMatchObject({ extracted: 2 });

    const { rows } = await db.pool.query(
      'SELECT storage_backend, storage_key, file_data FROM waitlist_evidence WHERE entry_id = $1', [id]);
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r).toMatchObject({ storage_backend: 'local', file_data: null });
      expect(r.storage_key.startsWith(`waitlist/${org.id}/`)).toBe(true);
      expect(r.storage_key).not.toContain(user.id);
      expect(fs.existsSync(path.join(root, r.storage_key))).toBe(true);
    }
    const dl = await agent.get(`/api/waitlist/evidence/${up.body.evidenceId}/download`).buffer(true).parse(binary);
    expect(Buffer.compare(dl.body, pdf)).toBe(0);
    const pv = await agent.get(`/api/waitlist/evidence/${up.body.evidenceId}/preview`).buffer(true).parse(binary);
    expect(Buffer.compare(pv.body, pdf)).toBe(0);
    expect((await agent.get(`/api/waitlist/evidence/${eml.body.evidenceId}/view`)).status).toBe(200);
  });

  test('a storage failure leaves no half-made row or orphan evidence', async () => {
    const { agent } = await agentFor('owner', org.id);
    const id = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    // A regular file where the storage directory should be: every write fails
    // (as root too, unlike a chmod), reads of existing rows are unaffected.
    const blocker = path.join(root, 'not-a-dir');
    fs.writeFileSync(blocker, 'x');
    process.env.DOCUMENT_STORAGE_PATH = blocker;

    const imp = await agent.post('/api/waitlist/import/email')
      .send({ fileName: 'referral.eml', fileData: fx('fabricated-referral-with-attachments.eml').toString('base64') });
    expect(imp.status).toBe(500);
    expect(JSON.stringify(imp.body)).not.toMatch(/not-a-dir|ENOTDIR|EEXIST/);
    const up = await agent.post(`/api/waitlist/entries/${id}/evidence`)
      .send({ fileName: 'intake.pdf', fileData: fx('fabricated-intake-form.pdf').toString('base64') });
    expect(up.status).toBe(500);

    const entries = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries');
    expect(entries.rows[0].n).toBe(1); // only the row created before the failure
    const ev = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_evidence');
    expect(ev.rows[0].n).toBe(0);

    // once storage is back, the same email imports cleanly (no stale Message-ID)
    process.env.DOCUMENT_STORAGE_PATH = root;
    const again = await agent.post('/api/waitlist/import/email')
      .send({ fileName: 'referral.eml', fileData: fx('fabricated-referral-with-attachments.eml').toString('base64') });
    expect(again.status).toBe(201);
  });
});

describe('active content is refused (baseline, not a scanner)', () => {
  const fs = require('fs');
  const path = require('path');
  const JSZip = require('jszip');
  const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures/waitlist', n));
  beforeEach(() => { process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true'; });

  test('a Word file with macros and a PDF with a launch action are refused; clean ones pass', async () => {
    const { agent } = await agentFor('admin', org.id);
    const id = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    const zip = await JSZip.loadAsync(fx('fabricated-supporting-letter.docx'));
    zip.file('word/vbaProject.bin', Buffer.from('synthetic macro storage'));
    const macroDocx = await zip.generateAsync({ type: 'nodebuffer' });
    const launchPdf = Buffer.from(fx('fabricated-intake-form.pdf').toString('latin1')
      .replace('%%EOF', '9 0 obj << /S /Launch /F (calc.exe) >> endobj\n%%EOF'), 'latin1');
    const send = (fileName, buf) => agent.post(`/api/waitlist/entries/${id}/evidence`).send({ fileName, fileData: buf.toString('base64') });

    const r1 = await send('letter.docx', macroDocx);
    expect(r1.status).toBe(415);
    expect(r1.body.error).toMatch(/macros/);
    const r2 = await send('form.pdf', launchPdf);
    expect(r2.status).toBe(415);
    expect(r2.body.error).toMatch(/launch/);
    expect((await send('letter.docx', fx('fabricated-supporting-letter.docx'))).status).toBe(201);
    expect((await send('form.pdf', fx('fabricated-intake-form.pdf'))).status).toBe(201);
  });
});

describe('retention purge (off unless a period is set)', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { purgeRemoved } = require('../../waitlist-routes');
  const fx = (n) => fs.readFileSync(path.join(__dirname, '../fixtures/waitlist', n));
  let root;
  const quiet = { warn: () => {} };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-purge-'));
    process.env.DOCUMENT_STORAGE_BACKEND = 'local';
    process.env.DOCUMENT_STORAGE_PATH = root;
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    delete process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS;
  });
  afterEach(() => {
    delete process.env.DOCUMENT_STORAGE_BACKEND;
    delete process.env.DOCUMENT_STORAGE_PATH;
    delete process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS;
  });

  async function setup() {
    const { agent } = await agentFor('owner', org.id);
    const keep = (await agent.post('/api/waitlist/entries').send(SAMPLE[0])).body.entry.id;
    const gone = (await agent.post('/api/waitlist/entries').send(SAMPLE[1])).body.entry.id;
    const send = (id, n, f) => agent.post(`/api/waitlist/entries/${id}/evidence`).send({ fileName: n, fileData: fx(f).toString('base64') });
    const liveFile = (await send(keep, 'live.pdf', 'fabricated-intake-form.pdf')).body.evidenceId;
    const removedFile = (await send(keep, 'removed.png', 'fabricated-image.png')).body.evidenceId;
    const eml = (await send(gone, 'referral.eml', 'fabricated-referral-with-attachments.eml')).body.evidenceId;
    expect((await agent.delete(`/api/waitlist/evidence/${removedFile}`)).status).toBe(200);
    expect((await agent.delete(`/api/waitlist/entries/${gone}`)).status).toBe(200);
    return { agent, keep, gone, liveFile, removedFile, eml };
  }
  const keyOf = async (id) => (await db.pool.query('SELECT storage_key FROM waitlist_evidence WHERE id = $1', [id])).rows[0]?.storage_key;
  const backdate = (days) => Promise.all([
    db.pool.query(`UPDATE waitlist_evidence SET deleted_at = NOW() - ($1::int * INTERVAL '1 day') WHERE deleted_at IS NOT NULL`, [days]),
    db.pool.query(`UPDATE waitlist_entries SET deleted_at = NOW() - ($1::int * INTERVAL '1 day') WHERE deleted_at IS NOT NULL`, [days]),
  ]);

  test('unset or invalid period: nothing is destroyed', async () => {
    const s = await setup();
    await backdate(4000);
    for (const v of [undefined, '', '0', 'abc', '30.5', '99999']) {
      if (v === undefined) delete process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS;
      else process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS = v;
      expect(await purgeRemoved({ logger: quiet })).toMatchObject({ enabled: false });
    }
    const n = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_evidence');
    expect(n.rows[0].n).toBe(5);
    expect(fs.existsSync(path.join(root, await keyOf(s.removedFile)))).toBe(true);
  });

  test('only items removed longer ago than the period go: bytes first, then rows; live data untouched', async () => {
    const s = await setup();
    process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS = '30';
    const removedKey = await keyOf(s.removedFile);
    const emlKey = await keyOf(s.eml);
    const liveKey = await keyOf(s.liveFile);

    await backdate(10); // inside the period
    expect(await purgeRemoved({ logger: quiet })).toMatchObject({ enabled: true, files: 0, entries: 0 });

    await backdate(31);
    const r = await purgeRemoved({ logger: quiet });
    expect(r).toMatchObject({ enabled: true, days: 30, files: 4, entries: 1, failed: 0 }); // removed png + eml + its 2 children
    expect(fs.existsSync(path.join(root, removedKey))).toBe(false);
    expect(fs.existsSync(path.join(root, emlKey))).toBe(false);
    expect(fs.existsSync(path.join(root, liveKey))).toBe(true);
    const left = await db.pool.query('SELECT id FROM waitlist_evidence');
    expect(left.rows.map((x) => x.id)).toEqual([s.liveFile]);
    const ents = await db.pool.query('SELECT id FROM waitlist_entries');
    expect(ents.rows.map((x) => x.id)).toEqual([s.keep]);
    const dl = await s.agent.get(`/api/waitlist/evidence/${s.liveFile}/download`).buffer(true).parse(binary);
    expect(Buffer.compare(dl.body, fx('fabricated-intake-form.pdf'))).toBe(0);

    const a = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.purged'");
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0].metadata).toMatchObject({ files: 4, entries: 1 });
  });

  test('a storage failure keeps the row (to retry) and its entry, never an orphan', async () => {
    const s = await setup();
    process.env.WAITLIST_PURGE_REMOVED_AFTER_DAYS = '30';
    await backdate(31);
    const storage = require('../../storage');
    const realGet = storage.getBackend;
    storage.getBackend = (name) => ({ ...realGet(name), remove: async () => { throw new Error('synthetic outage'); } });
    try {
      const r = await purgeRemoved({ logger: quiet });
      expect(r).toMatchObject({ files: 0, entries: 0, failed: 4 });
    } finally { storage.getBackend = realGet; }
    expect((await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_evidence')).rows[0].n).toBe(5);
    expect((await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries')).rows[0].n).toBe(2);
    // next run, storage back: completes
    expect(await purgeRemoved({ logger: quiet })).toMatchObject({ files: 4, entries: 1, failed: 0 });
    void s;
  });

  test('retention status is owner-only and reports what is waiting', async () => {
    await setup();
    const { agent: admin } = await agentFor('admin', org.id);
    expect((await admin.get('/api/waitlist/retention')).status).toBe(403);
    const { agent: owner } = await agentFor('owner', org.id);
    const r = await owner.get('/api/waitlist/retention');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ purgeEnabled: false, purgeRemovedAfterDays: null, removedEntries: 1, removedFiles: 4 });
    expect(r.body.oldestRemovedAt).toBeTruthy();
  });
});

describe('reference import from browser-read headers', () => {
  const fs = require('fs');
  const path = require('path');
  const eml = fs.readFileSync(path.join(__dirname, '../fixtures/waitlist/fabricated-referral-with-attachments.eml'));
  const { emlHeaders, messageIdDigest } = require('../../waitlist-routes');
  const h = emlHeaders(eml);
  const hdr = { fromName: h.from.name, fromEmail: h.from.email, date: h.date, messageIdHash: messageIdDigest(h.messageId) };

  test('creates the same row as file import, stores no content, works with attachments off', async () => {
    const { agent } = await agentFor('admin', org.id);
    const r = await agent.post('/api/waitlist/import/reference').send({ headers: hdr, area: 'Broome', mmmZone: 'MM5' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ mode: 'reference', extracted: 0 });
    expect(r.body.entry).toMatchObject({ contactName: 'Sample Referrer', contactEmail: 'referrer@example.test',
      dateAdded: '2026-11-10', area: 'Broome', mmmZone: 5, evidenceCount: 1 });
    const { rows } = await db.pool.query('SELECT * FROM waitlist_evidence');
    expect(rows[0]).toMatchObject({ kind: 'reference', storage_backend: 'none', file_data: null, storage_key: null,
      file_name: 'Referral email 2026-11-10.eml', message_id: 'sha256:' + messageIdDigest(h.messageId) });
    expect(JSON.stringify(rows[0])).not.toContain(h.messageId); // the raw id never reached the server
    const a = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.entry_imported'");
    expect(a.rows[0].metadata).toMatchObject({ mode: 'reference', via: 'headers' });
    expect(JSON.stringify(a.rows[0].metadata)).not.toMatch(/Sample Referrer|referrer@example/);
  });

  test('duplicates are refused across both import paths, and a retry after one is clean', async () => {
    const { agent } = await agentFor('owner', org.id);
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: hdr })).status).toBe(201);
    const again = await agent.post('/api/waitlist/import/reference').send({ headers: hdr });
    expect(again.status).toBe(409);
    expect(again.body.ref).toMatch(/^WL-/);
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    expect((await agent.post('/api/waitlist/import/email')
      .send({ fileName: 'r.eml', fileData: eml.toString('base64'), mode: 'file' })).status).toBe(409);
    // removing the row frees the Message-ID; the retry creates one new row
    const id = (await db.pool.query('SELECT id FROM waitlist_entries')).rows[0].id;
    expect((await agent.delete(`/api/waitlist/entries/${id}`)).status).toBe(200);
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: hdr })).status).toBe(201);
    const n = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries WHERE deleted_at IS NULL');
    expect(n.rows[0].n).toBe(1);
  });

  test('missing or malformed headers make a placeholder row; therapy text in the name is not kept', async () => {
    const { agent } = await agentFor('admin', org.id);
    const r1 = await agent.post('/api/waitlist/import/reference').send({ headers: {} });
    expect(r1.status).toBe(201);
    expect(r1.body.entry).toMatchObject({ contactName: 'Imported contact', contactEmail: null, area: 'To be confirmed' });
    const r2 = await agent.post('/api/waitlist/import/reference')
      .send({ headers: { fromName: 'OT assessment team', fromEmail: 'intake@example.test', messageIdHash: messageIdDigest('<syn-n@example.test>') } });
    expect(r2.status).toBe(201);
    expect(r2.body.entry.contactName).toBe('intake');
  });

  test('anything beyond the header fields is refused before a row is made', async () => {
    const { agent } = await agentFor('owner', org.id);
    for (const body of [{ headers: hdr, fileData: eml.toString('base64') }, { headers: hdr, fileName: 'r.eml' },
      { headers: { ...hdr, subject: 'OT referral' } }, { headers: { ...hdr, body: 'text' } }, { fileData: 'eA==' },
      { headers: { ...hdr, messageId: h.messageId } }, { headers: { ...hdr, messageIdHash: h.messageId } }]) {
      expect((await agent.post('/api/waitlist/import/reference').send(body)).status).toBe(400);
    }
    const n = await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries');
    expect(n.rows[0].n).toBe(0);
  });

  test.each(['therapist', 'read_only'])('%s is refused', async (role) => {
    const { agent } = await agentFor(role, org.id);
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: hdr })).status).toBe(403);
  });

  test('compatibility: rows imported earlier with a raw Message-ID still stop a digest import, and vice versa', async () => {
    const { agent } = await agentFor('owner', org.id);
    // existing style: reference import by file upload stores the raw id
    const first = await agent.post('/api/waitlist/import/email').send({ fileName: 'r.eml', fileData: eml.toString('base64'), mode: 'reference' });
    expect(first.status).toBe(201);
    expect((await db.pool.query('SELECT message_id FROM waitlist_evidence')).rows[0].message_id).toBe(h.messageId);
    const byDigest = await agent.post('/api/waitlist/import/reference').send({ headers: hdr });
    expect(byDigest.status).toBe(409);
    expect(byDigest.body.ref).toBe(first.body.entry.ref);
    // other direction: a digest row stops a later file import of the same email
    const other = Buffer.from(eml.toString('latin1').replace(h.messageId, '<syn-other@example.test>'), 'latin1');
    const d2 = messageIdDigest('<syn-other@example.test>');
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: { ...hdr, messageIdHash: d2 } })).status).toBe(201);
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    expect((await agent.post('/api/waitlist/import/email').send({ fileName: 'o.eml', fileData: other.toString('base64'), mode: 'file' })).status).toBe(409);
    expect((await agent.post('/api/waitlist/import/email').send({ fileName: 'o.eml', fileData: other.toString('base64'), mode: 'reference' })).status).toBe(409);
    expect((await db.pool.query('SELECT COUNT(*)::int AS n FROM waitlist_entries')).rows[0].n).toBe(2);
  });

  test('emails with no Message-ID cannot be de-duplicated: each import makes a row (known limit)', async () => {
    const { agent } = await agentFor('owner', org.id);
    const noId = { fromName: 'Sample Referrer', fromEmail: 'referrer@example.test', date: '2026-11-10', messageIdHash: null };
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: noId })).status).toBe(201);
    expect((await agent.post('/api/waitlist/import/reference').send({ headers: noId })).status).toBe(201);
  });
});

describe('smart read: client, referrer and company from the email and its attached form', () => {
  const { PDFDocument, StandardFonts } = require('pdf-lib');

  /** Fabricated referral: role mailbox sender, signature, and a PDF referral form. */
  async function referralEml({ messageId = '<smart-1@example.test>', withForm = true } = {}) {
    let pdfB64 = '';
    if (withForm) {
      const pdf = await PDFDocument.create();
      const page = pdf.addPage([595, 842]);
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const rows = [['Participant name:', 'Alex Example'], ['Participant phone:', '0412 000 111'],
        ['Participant email:', 'alex.family@example.test'], ['Referring organisation:', 'Coastal Care Services'],
        ['Reason for referral:', 'autism assessment and therapy']];
      rows.forEach(([k, v], i) => { page.drawText(k, { x: 50, y: 700 - i * 20, size: 11, font }); page.drawText(v, { x: 210, y: 700 - i * 20, size: 11, font }); });
      pdfB64 = Buffer.from(await pdf.save()).toString('base64').replace(/.{76}/g, '$&\r\n');
    }
    const parts = [
      'From: Coastal Care Referrals <referrals@coastal-care.example.com.au>', 'To: intake@opal.example', 'Subject: New referral',
      'Date: Tue, 10 Nov 2026 09:00:00 +0800', `Message-ID: ${messageId}`, 'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b1"', '', '--b1', 'Content-Type: text/plain; charset=utf-8', '',
      'Hi team,', '', 'Please find the referral form attached.', '', 'Kind regards,', '', 'Kim Example', 'Intake Officer',
      'Coastal Care Services', 'kim.example@coastal-care.example.com.au', '',
    ];
    if (withForm) parts.push('--b1', 'Content-Type: application/pdf; name="form.pdf"', 'Content-Disposition: attachment; filename="form.pdf"',
      'Content-Transfer-Encoding: base64', '', pdfB64);
    parts.push('--b1--', '');
    return Buffer.from(parts.join('\r\n'));
  }

  test('stored import fills the client from the form and the referrer from the signature; no therapy text in the row', async () => {
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    const { agent } = await agentFor('admin', org.id);
    const r = await agent.post('/api/waitlist/import/email').send({ fileName: 'r.eml', fileData: (await referralEml()).toString('base64'), mode: 'file' });
    expect(r.status).toBe(201);
    expect(r.body.entry).toMatchObject({
      contactName: 'Alex Example', contactPhone: '0412 000 111', contactEmail: 'alex.family@example.test',
      referrerName: 'Kim Example', referrerCompany: 'Coastal Care Services', referrerEmail: 'kim.example@coastal-care.example.com.au',
      adminNote: 'Imported by smart read: check the details',
    });
    expect(r.body.found).toEqual(expect.arrayContaining(['client name', 'client phone', 'client email', 'referrer', 'company', 'referrer email']));
    const { rows } = await db.pool.query('SELECT * FROM waitlist_entries');
    expect(JSON.stringify(rows[0])).not.toMatch(/autism|assessment|therapy|Reason/i);
    const a = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.entry_imported'");
    expect(a.rows[0].metadata.smartRead).toEqual(expect.arrayContaining(['client name']));
    expect(JSON.stringify(a.rows[0].metadata)).not.toMatch(/Alex|Kim|coastal/i);
  }, 60000);

  test('several emails in turn append rows; a repeat is a duplicate', async () => {
    process.env.WAITLIST_ATTACHMENTS_ENABLED = 'true';
    const { agent } = await agentFor('owner', org.id);
    for (const id of ['<m1@example.test>', '<m2@example.test>', '<m3@example.test>']) {
      const eml = await referralEml({ messageId: id, withForm: id !== '<m3@example.test>' });
      expect((await agent.post('/api/waitlist/import/email').send({ fileName: 'x.eml', fileData: eml.toString('base64'), mode: 'file' })).status).toBe(201);
    }
    const again = await referralEml({ messageId: '<m1@example.test>' });
    expect((await agent.post('/api/waitlist/import/email').send({ fileName: 'x.eml', fileData: again.toString('base64'), mode: 'file' })).status).toBe(409);
    const list = (await agent.get('/api/waitlist/entries')).body.entries;
    expect(list).toHaveLength(3);
    // without a form there is no client name: the sender is kept as before, the referrer still read
    const noForm = list.find((e) => e.contactName !== 'Alex Example');
    expect(noForm).toMatchObject({ referrerName: 'Kim Example', referrerCompany: 'Coastal Care Services' });
  }, 60000);

  test('header-only import fills the referrer from the sender, and reads nothing else', async () => {
    const { agent } = await agentFor('admin', org.id);
    const r = await agent.post('/api/waitlist/import/reference').send({ headers: { fromName: 'Sam Sample', fromEmail: 'sam@brightpath-supports.com.au', date: '2026-11-10' } });
    expect(r.status).toBe(201);
    expect(r.body.entry).toMatchObject({ contactName: 'Sam Sample', referrerName: 'Sam Sample', referrerCompany: 'Brightpath Supports', referrerEmail: 'sam@brightpath-supports.com.au' });
  });

  test('referrer fields are editable and screened like every free-text field', async () => {
    const { agent } = await agentFor('admin', org.id);
    const e = (await agent.post('/api/waitlist/entries').send({ ...SAMPLE[0], referrerName: 'Sam Sample', referrerCompany: 'Coastal Care', referrerEmail: 'sam@x.example' })).body.entry;
    expect(e).toMatchObject({ referrerName: 'Sam Sample', referrerCompany: 'Coastal Care', referrerEmail: 'sam@x.example' });
    expect((await agent.patch(`/api/waitlist/entries/${e.id}`).send({ referrerCompany: 'Autism Therapy Clinic' })).status).toBe(400);
    expect((await agent.patch(`/api/waitlist/entries/${e.id}`).send({ referrerEmail: 'nope' })).status).toBe(400);
    expect((await agent.patch(`/api/waitlist/entries/${e.id}`).send({ referrerCompany: 'Brightpath' })).body.entry.referrerCompany).toBe('Brightpath');
  });

  test('Excel export: an Opal-styled workbook with the referrer columns, audited', async () => {
    const { agent } = await agentFor('owner', org.id);
    await agent.post('/api/waitlist/entries').send({ ...SAMPLE[0], referrerName: 'Sam Sample', referrerCompany: 'Coastal Care' });
    const res = await agent.get('/api/waitlist/export.xlsx').buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/waitlist-all-zones-\d{4}-\d{2}-\d{2}\.xlsx/);
    const zip = await require('jszip').loadAsync(res.body);
    const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
    expect(sheet).toContain('Referrer company');
    expect(sheet).toContain('Coastal Care');
    expect(await zip.file('xl/styles.xml').async('string')).toContain('FF0F7C6C');
    expect((await agent.get('/api/waitlist/export.xlsx?zone=bogus')).status).toBe(400);
    const a = await db.pool.query("SELECT metadata FROM audit_logs WHERE action = 'waitlist.exported'");
    expect(a.rows[0].metadata).toMatchObject({ format: 'xlsx', rows: 1 });
  });
});
