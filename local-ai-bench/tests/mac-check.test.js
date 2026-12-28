'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assess, listeners } = require('../mac-check');

// Invented readings. They show the rules work, not what a real Mac prints.
const GOOD = {
  platform: 'darwin', memoryBytes: 16 * 2 ** 30, macOS: '26.1', hardware: 'Mac16,12', freeBytes: 60e9,
  fileVault: 'FileVault is On.', node: '20.11.0', packages: true, pressure: '1', freePercent: '62',
  listeners: [{ command: 'ollama', address: '127.0.0.1:11434' }], variables: [], setup: null,
};
const results = (change) => assess({ ...GOOD, ...change }).filter(([r]) => r !== 'ok').map(([r, what]) => `${r} ${what}`);

test('a ready Mac is all ok', () => assert.deepEqual(results({}), []));

test('each blocker is a STOP', () => {
  for (const change of [
    { platform: 'linux' }, { memoryBytes: 8 * 2 ** 30 }, { macOS: '13.7' }, { macOS: '' }, { freeBytes: 5e9 },
    { fileVault: 'FileVault is Off.' }, { fileVault: '' }, { node: '18.0.0' }, { packages: false }, { variables: ['OLLAMA_HOST'] },
    { listeners: [{ command: 'ollama', address: '*:11434' }] },
    { listeners: [{ command: 'ssh', address: '127.0.0.1:11434' }] },
    { setup: 'cloud_model_present' }, { setup: 'model_digest_mismatch' },
  ]) assert.match(results(change).join(), /^STOP/, JSON.stringify(change));
});

test('steps not reached yet are "later", and unreadable memory is "FIX"', () => {
  assert.deepEqual(results({ listeners: [], setup: 'model_not_approved' }), ['later Ollama running', 'later Cloud off, approved model installed']);
  assert.deepEqual(results({ pressure: '' }), ['FIX Memory readings work']);
});

test('memory too tight for the helper is a STOP, not an ok', () => {
  for (const change of [{ pressure: '2' }, { pressure: '4' }, { freePercent: '39' }, { pressure: '2', freePercent: '35' }]) {
    assert.deepEqual(results(change), ['STOP Enough free memory for the model'], JSON.stringify(change));
  }
  assert.deepEqual(results({ freePercent: '40' }), []);
});

test('reads lsof output, including several listeners', () => {
  assert.deepEqual(listeners('p12\ncollama\nf3\nn127.0.0.1:11434\np40\ncssh\nf5\nn*:11434'),
    [{ command: 'ollama', address: '127.0.0.1:11434' }, { command: 'ssh', address: '*:11434' }]);
});
