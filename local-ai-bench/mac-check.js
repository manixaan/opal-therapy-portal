#!/usr/bin/env node
'use strict';

/**
 * Is this Mac ready for the test plan? Looks only. It installs nothing,
 * changes nothing and sends nothing beyond this Mac.
 *
 *   node mac-check.js [--model gemma4:e4b-it-qat]
 *
 * It repeats what the system reports. It is NOT the privacy test: only the
 * network capture in docs/OFFLINE_OPA_MAC_TEST_PLAN.md can show what Ollama
 * sends.
 */

require('./lib/egress-guard').install();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { parseArgs } = require('util');
const { LocalRuntime, preflight } = require('./lib/runtime');
// The helper's own rule, so this cannot say yes where the helper says no.
const { memoryProblem, MIN_FREE_PERCENT } = require('../offline-assist/lib/resources');

const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

/** Who is listening on Ollama's port, from `lsof -F cn`. */
function listeners(lsof) {
  const out = [];
  let command = '';
  for (const line of lsof.split('\n')) {
    if (line[0] === 'c') command = line.slice(1);
    if (line[0] === 'n') out.push({ command, address: line.slice(1) });
  }
  return out;
}

async function gather(model) {
  const { bavail, bsize } = fs.statfsSync(os.homedir());
  const { candidates } = JSON.parse(fs.readFileSync(path.join(__dirname, 'models.json'), 'utf8'));
  let setup;
  try {
    await preflight({ runtime: new LocalRuntime(), entry: candidates.find((c) => c.tag === model), ollamaHome: path.join(os.homedir(), '.ollama') });
    setup = null;
  } catch (e) { setup = e.reason || 'setup_check_failed'; }
  return {
    platform: process.platform,
    memoryBytes: os.totalmem(),
    macOS: run('/usr/bin/sw_vers', ['-productVersion']),
    hardware: run('/usr/sbin/sysctl', ['-n', 'hw.model']),
    freeBytes: bavail * bsize,
    fileVault: run('/usr/bin/fdesetup', ['status']),
    node: process.versions.node,
    packages: fs.existsSync(path.join(__dirname, '..', 'backend', 'node_modules', 'pdf-lib')),
    pressure: run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level']),
    freePercent: run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level']),
    listeners: listeners(run('/usr/sbin/lsof', ['-nP', '-iTCP:11434', '-sTCP:LISTEN', '-Fcn'])),
    variables: ['OLLAMA_HOST', 'OLLAMA_ORIGINS', 'OLLAMA_DEBUG'].filter((v) => run('/bin/launchctl', ['getenv', v])),
    setup,
  };
}

/** Each line: [result, what, detail]. STOP means do not start the test. */
function assess(f) {
  const out = [];
  const add = (ok, what, detail, otherwise = 'STOP') => out.push([ok ? 'ok' : otherwise, what, String(detail)]);
  add(f.platform === 'darwin', 'This is a Mac', f.platform === 'darwin' ? f.hardware : f.platform);
  add(f.memoryBytes >= 16 * 2 ** 30, '16 GB memory or more', `${Math.round(f.memoryBytes / 2 ** 30)} GB`);
  add(parseInt(f.macOS, 10) >= 14, 'macOS 14 or later', f.macOS || 'could not read');
  add(f.freeBytes >= 20e9, '20 GB free disk', `${Math.round(f.freeBytes / 1e9)} GB`);
  add(/FileVault is On/i.test(f.fileVault), 'Disk encryption (FileVault) on', f.fileVault || 'could not read');
  add(parseInt(f.node, 10) >= 20, 'Node 20 or later', f.node);
  add(f.packages, 'Portal packages installed', f.packages ? 'yes' : 'run npm ci in backend/');
  // Unreadable is safe (offline Opa refuses to start) but part C cannot pass.
  const readable = /^[124]$/.test(f.pressure) && /^\d+$/.test(f.freePercent);
  add(readable, 'Memory readings work', `pressure ${f.pressure || 'none'}, free ${f.freePercent || 'none'}`, 'FIX');
  if (readable) {
    const tight = memoryProblem({ pressure: Number(f.pressure), freePercent: Number(f.freePercent) }, { loading: true });
    add(!tight, 'Enough free memory for the model', tight ? `needs pressure 1 and ${MIN_FREE_PERCENT}% free: close apps or restart` : 'yes');
  }
  add(!f.variables.length, 'No risky Ollama settings', f.variables.join(', ') || 'none set');
  // The model steps come later in the guide, so "not yet" is not a failure.
  if (!f.listeners.length) add(false, 'Ollama running', 'not yet', 'later');
  else {
    const bad = f.listeners.filter((l) => !/^ollama/i.test(l.command) || !/^(127\.0\.0\.1|\[::1\]):11434$/.test(l.address));
    add(!bad.length, 'Ollama listens on this Mac only', f.listeners.map((l) => `${l.command} ${l.address}`).join(', '));
  }
  const notYet = ['model_not_approved', 'model_not_installed', 'runtime_unreachable', 'cloud_not_disabled'];
  add(f.setup === null, 'Cloud off, approved model installed', f.setup === null ? 'yes' : f.setup, notYet.includes(f.setup) ? 'later' : 'STOP');
  return out;
}

if (require.main === module) {
  const { values } = parseArgs({ options: { model: { type: 'string', default: 'gemma4:e4b-it-qat' } } });
  gather(values.model).then((facts) => {
    const lines = assess(facts);
    for (const [result, what, detail] of lines) console.log(`${result.padEnd(6)}${what.padEnd(38)}${detail}`);
    const stop = lines.some(([r]) => r === 'STOP');
    const waiting = lines.some(([r]) => r !== 'ok');
    console.log(stop ? '\nDo not start. Sort out each STOP first.'
      : waiting ? '\nNothing blocks the next step. Run this again once Ollama and the model are set up: every line must say ok before the first prompt.'
        : '\nReady to start part A. This does not show that text stays on the Mac: the network capture does.');
    process.exitCode = stop ? 2 : waiting ? 1 : 0;
  });
}

module.exports = { assess, listeners };
