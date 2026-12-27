'use strict';

/**
 * THE LAPTOP COMES FIRST. Before loading a model, and every two seconds while
 * it works, ask macOS whether memory is tight. If it is, the AI gives way.
 * If the answer cannot be read, treat it as tight.
 */

const { execFile } = require('child_process');

// Share of memory macOS must report as available before a model is loaded.
// A starting value: a 6 GB model is about 38% of 16 GB. Tune on a real Mac.
const MIN_FREE_PERCENT = 40;

const sysctl = (name) => new Promise((resolve) => {
  execFile('/usr/sbin/sysctl', ['-n', name], { timeout: 2000 }, (err, out) => {
    const n = Number(String(out).trim());
    resolve(err || String(out).trim() === '' || !Number.isFinite(n) ? null : n);
  });
});

async function readMac() {
  const [pressure, freePercent] = await Promise.all([
    sysctl('kern.memorystatus_vm_pressure_level'), // 1 normal, 2 warning, 4 critical
    sysctl('kern.memorystatus_level'),
  ]);
  return { pressure, freePercent };
}

/** null when there is room, else a reason. */
function memoryProblem({ pressure, freePercent }, { loading }) {
  if (pressure !== 1) return 'memory_busy';
  if (loading && !(freePercent >= MIN_FREE_PERCENT)) return 'memory_busy';
  return null;
}

module.exports = { readMac, memoryProblem, MIN_FREE_PERCENT };
