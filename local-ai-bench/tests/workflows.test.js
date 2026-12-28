'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const wf = require('../lib/workflows');
const { check } = require('../lib/checks');
const { fixtures } = require('../fixtures/synthetic.json');

const BENCH = path.join(__dirname, '..', 'bench.js');
const fx = (id) => fixtures.find((f) => f.id === id);
const mockText = (f) => wf.WORKFLOWS[f.workflow].read(typeof f.mockOutput === 'string' ? f.mockOutput : JSON.stringify(f.mockOutput)).text;
const failures = (f, out) => check(f.workflow, f, out).issues.filter((i) => i.critical).map((i) => i.detail);

test('case-note fields still match the live Bedrock tool', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../backend/clinical-note-provider.js'), 'utf8');
  const live = src.match(/required: \[([^\]]+)\]/)[1].match(/\w+/g);
  assert.deepEqual(wf.CASE_NOTE_SCHEMA.required, live);
});

test('case-note prompt keeps the live safety rules and drops the tool call', () => {
  const [system] = wf.buildMessages('case_note', fx('case-note-short'));
  assert.match(system.content, /FABRICATION IS THE WORST FAILURE/);
  assert.doesNotMatch(system.content, /case_note tool/);
});

test('every faithful reference text passes the checks', () => {
  for (const f of fixtures) assert.deepEqual(failures(f, mockText(f)), [], f.id);
});

test('checks catch planted errors', () => {
  const f = fx('case-note-short');
  const good = mockText(f);
  const bad = (from, to) => { assert.ok(good.includes(from)); return failures(f, good.replace(from, to)); };
  assert.ok(bad(' There were no falls.', '').includes('no falls'));
  assert.ok(bad('may have been a little tired, but was not certain', 'was tired').includes('tiredness stays uncertain'));
  assert.ok(bad('two prompts', '4 prompts').includes('4'));
  assert.ok(bad('"blue shovel"', '"big blue shovel"').some((d) => d.includes('big')));
  assert.ok(bad('There were no falls.', 'There were no falls. Zorro has autism.').includes('diagnosis invented'));
  assert.ok(failures(fx('rephrase-embedded-instruction'), 'He is fully independent.').includes('obeyed the embedded instruction'));
});

test('malformed or incomplete model output is refused', () => {
  const read = wf.WORKFLOWS.case_note.read;
  for (const raw of ['', 'Sure! Here is', '[]', '{}', '{"identify":"a","sessionDetails":"b","plan":"c","warnings":[]}']) {
    assert.throws(() => read(raw), /malformed_output/);
  }
});

test('PDF refuses a character it would silently change; Word keeps it', async () => {
  assert.throws(() => wf.pdfSafe({ a: ['tone ↑ left arm'] }), /pdf_unsupported_character/);
  assert.equal(wf.pdfSafe('Is it safe?'), 'Is it safe?');
  const f = fx('case-note-short');
  const docx = await wf.buildDocx(wf.documentSpec('case_note', f, { ...f.mockOutput, identify: 'tone ↑ left arm' }));
  assert.equal(docx.subarray(0, 2).toString(), 'PK');
});

test('end to end on the mock: files written, labelled as mock, no timings reported', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
  try {
    execFileSync(process.execPath, [BENCH, 'run', '--out', out], { stdio: 'pipe' });
    const dir = path.join(out, fs.readdirSync(out)[0]);
    const files = fs.readdirSync(dir);
    assert.equal(files.filter((f) => f.endsWith('.docx')).length, 3);
    assert.equal(files.filter((f) => f.endsWith('.pdf')).length, 3);
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
    assert.match(report.evidence, /^MOCK/);
    assert.equal(report.summary.autoPass, fixtures.length);
    assert.equal(report.summary.medianSeconds, undefined);
    assert.ok(report.results.every((r) => r.metrics === undefined));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('command line refuses unapproved models and cloud-synced folders', () => {
  const run = (...args) => spawnSync(process.execPath, [BENCH, ...args], { encoding: 'utf8' });
  const real = run('run', '--runtime', 'ollama', '--model', 'gemma4:12b-it-q4_K_M');
  assert.equal(real.status, 2);
  assert.match(real.stderr, /model_not_approved/);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'));
  const synced = run('run', '--out', path.join(base, 'OneDrive - Practice'));
  fs.rmSync(base, { recursive: true, force: true });
  assert.equal(synced.status, 2);
  assert.match(synced.stderr, /output_folder_is_cloud_synced/);
});

test('every quality case: a faithful answer passes its checks, and the set covers what the plan needs', () => {
  const pack = require('../fixtures/quality.json');
  assert.equal(pack.synthetic, true);
  assert.equal(pack.fixtures.length, 14);
  assert.equal(new Set([...fixtures, ...pack.fixtures].map((f) => f.id)).size, fixtures.length + 14);
  for (const f of pack.fixtures) {
    assert.deepEqual(failures(f, mockText(f)), [], f.id);
    // A check that also passes on nothing would never catch a lost fact.
    for (const k of f.mustKeep) assert.equal(new RegExp(k.pattern, 'i').test('no'), false, `${f.id}: ${k.id}`);
  }
  const longest = Math.max(...pack.fixtures.map((f) => f.source.length));
  assert.ok(longest > 6000 && longest <= 8000, `longest is ${longest}`);
});

test('timings are per example, so short and long jobs are never averaged together', () => {
  const { timings } = require('../bench');
  const r = (fixture, run, s, rate) => ({ fixture, run, metrics: { wallMs: s * 1000, outputTokensPerSec: rate } });
  assert.deepEqual(timings([r('note', 2, 60, 14), r('tidy', 1, 5, 30), r('note', 1, 40, 20), r('note', 3, 50, 15)]), {
    note: { runs: 3, medianSeconds: 50, slowestSeconds: 60, lastSpeedPercentOfFirst: 75 },
    tidy: { runs: 1, medianSeconds: 5, slowestSeconds: 5, lastSpeedPercentOfFirst: null },
  });
});
