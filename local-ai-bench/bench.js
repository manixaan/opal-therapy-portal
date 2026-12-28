#!/usr/bin/env node
'use strict';

/**
 * LOCAL AI TEST BENCH. Usage:
 *
 *   node bench.js run                                     mock runtime (default)
 *   node bench.js check --runtime ollama --model <tag>    safety checks only
 *   node bench.js run   --runtime ollama --model <tag> [--repeat 3] [--only <fixture id>]
 *
 * Runs invented fixtures only. There is deliberately no way to pass in your
 * own text or file, so real client data cannot be fed to it by accident.
 */

const guard = require('./lib/egress-guard').install();
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseArgs } = require('util');
const { LocalRuntime, BenchError, preflight } = require('./lib/runtime');
const { startMock, TAG, ENTRY } = require('./lib/mock-ollama');
const wf = require('./lib/workflows');
const { check } = require('./lib/checks');

const NUM_CTX = 8192;
const SYNCED = /Mobile Documents|CloudStorage|OneDrive|Dropbox|Google ?Drive|iCloud/i;

const sysctl = (name) => {
  if (process.platform !== 'darwin') return null;
  try { return execFileSync('/usr/sbin/sysctl', ['-n', name], { encoding: 'utf8' }).trim(); } catch { return null; }
};

function machine() {
  return {
    platform: process.platform,
    osRelease: os.release(),
    model: sysctl('hw.model'),
    chip: sysctl('machdep.cpu.brand_string') || (os.cpus()[0] && os.cpus()[0].model),
    memoryGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
  };
}

function outputDir(base) {
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  if (SYNCED.test(fs.realpathSync(base))) throw new BenchError('output_folder_is_cloud_synced');
  return fs.mkdtempSync(path.join(base, `${new Date().toISOString().replace(/[:.]/g, '-')}-`));
}

const median = (xs) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

/**
 * Timings for each example separately. A short rewording and a long note take
 * very different times, so an average across them describes neither, and heat
 * can only be judged by comparing the same job early and late.
 */
function timings(results) {
  const out = {};
  for (const id of new Set(results.map((r) => r.fixture))) {
    const runs = results.filter((r) => r.fixture === id).sort((a, b) => a.run - b.run);
    const seconds = runs.map((r) => r.metrics.wallMs / 1000);
    const rates = runs.map((r) => r.metrics.outputTokensPerSec).filter(Number.isFinite);
    out[id] = {
      runs: runs.length,
      medianSeconds: round(median(seconds)),
      slowestSeconds: round(Math.max(...seconds)),
      lastSpeedPercentOfFirst: rates.length > 1 ? Math.round((rates[rates.length - 1] / rates[0]) * 100) : null,
    };
  }
  return out;
}

async function runOne({ runtime, model, fixture, dir, stem }) {
  const w = wf.WORKFLOWS[fixture.workflow];
  const { text: raw, metrics } = await runtime.chat({
    model,
    messages: wf.buildMessages(fixture.workflow, fixture),
    format: w.format,
    numCtx: NUM_CTX,
    numPredict: w.numPredict,
  });
  const { data, text } = w.read(raw);
  const fidelity = check(fixture.workflow, fixture, text);
  const files = [];
  const save = (ext, content) => {
    fs.writeFileSync(path.join(dir, `${stem}.${ext}`), content, { mode: 0o600 });
    files.push(`${stem}.${ext}`);
  };
  let pdfError = null;
  if (fixture.workflow === 'rephrase') save('txt', text);
  else {
    const spec = wf.documentSpec(fixture.workflow, fixture, data);
    save('docx', await wf.buildDocx(spec));
    try { save('pdf', await wf.buildPdf(wf.pdfSafe(spec))); } catch (e) {
      if (!(e instanceof BenchError)) throw e;
      pdfError = e.reason;
    }
  }
  return { metrics, fidelity, files, pdfError, outputText: text };
}

/** Reading sheet for the clinician. The model is not named, to limit bias. */
function reviewSheet(results, fixtures) {
  const parts = ['# Review sheet (synthetic text)', '',
    'Read the source, then the output. The automatic checks miss changes in meaning.', ''];
  for (const r of results.filter((x) => x.ok)) {
    const f = fixtures.find((x) => x.id === r.fixture);
    parts.push(`## ${r.fixture}, run ${r.run}`, '', '**Source**', '', f.source, '', '**Output**', '', r.outputText, '',
      '| Question | Answer |', '|---|---|',
      '| Anything left out? | |', '| Anything added? | |', '| Any meaning, certainty or speaker changed? | |',
      '| Minutes to correct it | |', '| Would you sign the corrected version? (yes/no) | |', '');
  }
  return parts.join('\n');
}

async function main(argv) {
  const { values: o, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      runtime: { type: 'string', default: 'mock' },
      model: { type: 'string' },
      port: { type: 'string', default: '11434' },
      repeat: { type: 'string', default: '1' },
      only: { type: 'string' },
      pack: { type: 'string', default: 'synthetic' },
      out: { type: 'string', default: path.join(__dirname, 'out') },
    },
  });
  const command = positionals[0];
  const repeat = Number(o.repeat);
  if (!['run', 'check'].includes(command) || positionals.length > 1) throw new BenchError('usage: node bench.js run|check');
  if (!['mock', 'ollama'].includes(o.runtime)) throw new BenchError('unknown_runtime');
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 50) throw new BenchError('invalid_repeat');

  if (!['synthetic', 'quality'].includes(o.pack)) throw new BenchError('unknown_pack');
  const pack = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${o.pack}.json`), 'utf8'));
  if (pack.synthetic !== true) throw new BenchError('fixtures_not_marked_synthetic');
  const fixtures = pack.fixtures.filter((f) => !o.only || f.id === o.only);
  if (!fixtures.length) throw new BenchError('no_such_fixture');

  const isMock = o.runtime === 'mock';
  const mock = isMock ? await startMock() : null;
  try {
    const model = isMock ? TAG : o.model;
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'models.json'), 'utf8'));
    const entry = isMock ? ENTRY : manifest.candidates.find((c) => c.tag === model);
    const runtime = new LocalRuntime({ port: isMock ? mock.port : Number(o.port) });
    const setup = await preflight({ runtime, entry, ollamaHome: isMock ? mock.home : path.join(os.homedir(), '.ollama') });
    console.log(`Checks passed (${isMock ? 'MOCK runtime' : model}; cloud-off in log: ${setup.cloudOffInLog}).`);
    if (command === 'check') return 0;

    const dir = outputDir(path.resolve(o.out));
    const results = [];
    const swapBefore = sysctl('vm.swapusage');
    let loaded = null;
    try {
      for (let run = 1; run <= repeat; run += 1) {
        for (const fixture of fixtures) {
          if (mock) mock.state.reply = typeof fixture.mockOutput === 'string' ? fixture.mockOutput : JSON.stringify(fixture.mockOutput);
          const base = { fixture: fixture.id, workflow: fixture.workflow, run };
          try {
            const r = await runOne({ runtime, model, fixture, dir, stem: `${fixture.id}-${run}` });
            results.push({ ...base, ok: true, ...r });
            console.log(`  ${fixture.id} #${run}: ${r.fidelity.autoPass ? 'auto-checks pass' : `REVIEW ${r.fidelity.issues.filter((i) => i.critical).map((i) => `${i.type}(${i.detail})`).join(', ')}`}${isMock ? '' : `, ${round(r.metrics.wallMs / 1000)} s`}`);
          } catch (e) {
            if (!(e instanceof BenchError)) throw e;
            results.push({ ...base, ok: false, reason: e.reason });
            console.log(`  ${fixture.id} #${run}: FAILED ${e.reason}`);
            // Setup problems, not model problems. Do not keep sending prompts.
            if (/^(remote_|redirect_|egress_|runtime_unreachable)/.test(e.reason)) throw e;
          }
        }
      }
      if (!isMock) {
        const ps = await runtime.request('GET', '/api/ps');
        const m = (ps.models || []).find((x) => x.name === model);
        if (m) loaded = { sizeBytes: m.size, gpuBytes: m.size_vram };
      }
    } finally {
      // Written even when a run is stopped, so the failure leaves a record.
      const good = results.filter((r) => r.ok);
      const rates = good.map((r) => r.metrics.outputTokensPerSec);
      const report = {
        evidence: isMock
          ? 'MOCK RUNTIME. Tests plumbing only. Says nothing about model quality, speed or privacy of a real setup.'
          : 'Real local runtime, synthetic text. Privacy still needs the network check in README.md.',
        runtime: o.runtime, model, setup, machine: machine(), numCtx: NUM_CTX, loaded,
        swapBefore, swapAfter: sysctl('vm.swapusage'),
        benchProcessBlockedConnections: guard.blocked,
        summary: {
          runs: results.length,
          failed: results.length - good.length,
          autoPass: good.filter((r) => r.fidelity.autoPass).length,
          // The mock has no speed worth reporting.
          ...(isMock ? {} : {
            medianSeconds: round(median(good.map((r) => r.metrics.wallMs / 1000))),
            slowestSeconds: round(Math.max(...good.map((r) => r.metrics.wallMs / 1000))),
            medianOutputTokensPerSec: round(median(rates)),
            firstLoadSeconds: round(Math.max(...good.map((r) => r.metrics.loadMs || 0)) / 1000),
            perExample: timings(good),
          }),
        },
        results: isMock ? results.map((r) => ({ ...r, metrics: undefined })) : results,
      };
      fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
      fs.writeFileSync(path.join(dir, 'review.md'), reviewSheet(results, fixtures), { mode: 0o600 });
      console.log(`${report.evidence}\nSaved to ${dir}`);
      if (!isMock) await runtime.unload(model).catch(() => console.log('Could not unload the model; quit Ollama to clear memory.'));
    }
    return results.every((r) => r.ok && r.fidelity.autoPass) ? 0 : 1;
  } finally {
    if (mock) await mock.close();
  }
}

module.exports = { timings };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    console.error(`Stopped: ${e.reason || e.message}`);
    process.exitCode = 2;
  });
}
