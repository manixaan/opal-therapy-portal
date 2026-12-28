#!/usr/bin/env node
'use strict';

/**
 * node opa-offline.js run  <config.json>    start the service
 * node opa-offline.js check <config.json>   say whether this Mac is ready
 * node opa-offline.js plist <config.json>   print a macOS LaunchAgent file
 */

// First, before anything that could open a connection.
require('../local-ai-bench/lib/egress-guard').install();

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { LocalRuntime } = require('../local-ai-bench/lib/runtime');
const { Service } = require('./lib/service');
const { Prober } = require('./lib/probe');
const { Permission } = require('./lib/permission');
const { Assistant } = require('./lib/assistant');
const { Outbox } = require('./lib/outbox');
const { Chats } = require('./lib/chats');
const keychain = require('./lib/keychain');
const { portalCall } = require('./lib/portal-call');

const LABEL = 'au.opaltherapy.opa-offline';

function readConfig(file) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const url = new URL(c.portalUrl);
  // Plain http would let any Wi-Fi network pretend to be the portal.
  // *.localhost never leaves this Mac (local staging uses it).
  if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1' && !url.hostname.endsWith('.localhost')) throw new Error('portalUrl must use https');
  if (typeof c.model !== 'string' || !c.model) throw new Error('model is required');
  const port = c.port === undefined ? 4317 : c.port;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('port must be 1024-65535');
  return { portalUrl: url.origin, model: c.model, port };
}

/** A macOS notification. The words are ours, never the user's. */
function notify({ title, body }) {
  if (process.platform !== 'darwin') { console.log(`[alarm] ${title}: ${body}`); return; }
  execFile('/usr/bin/osascript', ['-e',
    'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv) sound name "Glass"\nend run',
    title, body], { timeout: 5000 }, (e) => { if (e) console.log(JSON.stringify({ event: 'notification_failed' })); });
}

/** Open a page in the usual browser without taking over the screen. */
function openTab(url) {
  if (process.platform !== 'darwin') { console.log(`[open] ${url}`); return; }
  execFile('/usr/bin/open', ['-g', url], { timeout: 5000 }, (e) => { if (e) console.log(JSON.stringify({ event: 'open_failed' })); });
}

/** Homebrew's real path has the version in it and vanishes on an upgrade. Prefer the link to it. */
function nodePath() {
  return ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find((p) => {
    try { return fs.realpathSync(p) === fs.realpathSync(process.execPath); } catch { return false; }
  }) || process.execPath;
}

function plist(configFile, script = __filename) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const args = [nodePath(), script, 'run', path.resolve(configFile)].map((a) => `    <string>${esc(a)}</string>`).join('\n');
  const log = esc(path.join(os.homedir(), 'Library', 'Logs', 'opa-offline.log'));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict>
</plist>`;
}

/**
 * Node prints the text it was handling when it crashes on bad input, and the
 * LaunchAgent keeps that output in a file. Log the kind of error and nothing
 * else, then stop; macOS starts it again.
 */
function crashSafely(log) {
  process.on('uncaughtException', (e) => {
    log({ event: 'crashed', reason: String((e && (e.code || e.name)) || 'unknown') });
    process.exit(1);
  });
}

async function main([command, configFile]) {
  if (!['run', 'check', 'plist'].includes(command) || !configFile) throw new Error('usage: node opa-offline.js run|check|plist <config.json>');
  const config = readConfig(configFile);
  if (command === 'plist') { console.log(plist(configFile)); return; }

  const { candidates } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'local-ai-bench', 'models.json'), 'utf8'));
  const assistant = new Assistant({
    runtime: new LocalRuntime(),
    entry: candidates.find((c) => c.tag === config.model),
    ollamaHome: path.join(os.homedir(), '.ollama'),
  });
  if (command === 'check') {
    const problem = await assistant.problem();
    console.log(problem ? `Not ready: ${problem}` : 'Model setup is ready.');
    process.exitCode = problem ? 1 : 0;
    return;
  }

  const log = (o) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }));
  crashSafely(log);
  const folder = path.dirname(path.resolve(configFile));
  const service = new Service({
    prober: new Prober(config.portalUrl),
    permission: new Permission(path.join(folder, 'permission.json')),
    assistant,
    outbox: new Outbox(path.join(folder, 'outbox'), { log }),
    chats: new Chats({ root: path.join(folder, 'chats'), keychain, call: portalCall(config.portalUrl), portalUrl: config.portalUrl, notify, log }),
    portalUrl: config.portalUrl,
    openTab,
    notify,
    port: config.port,
    log,
  });
  const port = await service.start();
  console.log(JSON.stringify({ at: new Date().toISOString(), event: 'started', port }));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => service.stop().then(() => process.exit(0)));
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(`Stopped: ${e.message}`); process.exitCode = 2; });
}

module.exports = { readConfig, plist, crashSafely };
