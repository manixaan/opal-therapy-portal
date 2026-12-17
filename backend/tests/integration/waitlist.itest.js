'use strict';

/**
 * WAITLIST — integration tests. Real Express routes, real sessions, real SQL
 * (migration 054). Fabricated sample data only.
 *
 * Boundary first: the waitlist is owner/admin only and must be refused at the
 * API — a hidden tab is not a control. Then the spreadsheet lifecycle (add,
 * edit, remove), MMM zone switching (All / MM1–MM7 / unzoned) with counts,
 * the therapy-data screen, .eml evidence (off by default, opaque, private
 * download) and the CSV / PDF exports.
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
});
afterAll(async () => {
  delete process.env.WAITLIST_EMAIL_EVIDENCE_ENABLED;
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
