#!/usr/bin/env node
'use strict';

/**
 * Sets up Opa offline on one Mac, for the person signed in to it.
 *
 *   node install.js install   --portal https://portal.example --approve <digest> [--port 4317]
 *   node install.js package   --portal https://portal.example --approve <digest> --out <folder>
 *   node install.js uninstall
 *
 * install    copies the helper into its own folder, so it does not depend on
 *            where this was run from, and starts it at every login
 * package    makes a folder to take to another Mac, with a file to double-click
 * uninstall  stops it and deletes any saved chats. Unsent use records, Ollama and the model are kept
 *
 * --approve is the practice's decision to allow one exact model, given as its
 * 64-character digest. It is written into the copy, never into the project. A
 * package carries it, so the other Mac is not asked.
 *
 * It never installs Ollama or Node, and asks for no password.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawnSync } = require('child_process');
const { parseArgs } = require('util');

const ROOT = path.join(__dirname, '..');
const LABEL = 'au.opaltherapy.opa-offline';
// Used while running, or by this file, but never loaded with require().
const EXTRA = ['offline-assist/install.js', 'frontend/current/icons/assist-512.png', 'frontend/current/assist-format.js', 'offline-assist/page', 'offline-assist/lib/probe-child.js', 'offline-assist/lib/portal-child.js',
  'local-ai-bench/mac-check.js', 'local-ai-bench/models.json', 'backend/node_modules/pdf-lib'];
const APP_NAME = 'Opal Assist Anywhere';
const DEFAULT_MODEL = 'gemma4:e4b-it-qat';

class Stop extends Error {}

/** Exactly what the helper loads, as paths under ROOT. Whole folders for packages. */
function parts() {
  const script = `require(${JSON.stringify(path.join(__dirname, 'opa-offline.js'))});
    process.stdout.write(JSON.stringify(Object.keys(require.cache)));`;
  const loaded = JSON.parse(execFileSync(process.execPath, ['--preserve-symlinks', '-e', script], { encoding: 'utf8' }));
  const modules = fs.realpathSync(path.join(ROOT, 'backend', 'node_modules'));
  const real = fs.realpathSync(ROOT);
  const out = new Set(EXTRA);
  for (const file of loaded) {
    const f = fs.realpathSync(file);
    if (f.startsWith(modules + path.sep)) {
      const [a, b] = path.relative(modules, f).split(path.sep);
      out.add(path.join('backend/node_modules', a[0] === '@' ? path.join(a, b) : a));
    } else if (f.startsWith(real + path.sep)) out.add(path.relative(real, f));
    else throw new Stop(`Unexpected file: ${f}`);
  }
  return [...out].sort();
}

function copyTo(folder, digest) {
  for (const p of parts()) fs.cpSync(path.join(ROOT, p), path.join(folder, p), { recursive: true, dereference: true });
  const file = path.join(folder, 'local-ai-bench', 'models.json');
  const models = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entry = models.candidates.find((c) => c.tag === DEFAULT_MODEL);
  if (digest) Object.assign(entry, { approved: true, digest });
  if (!entry.approved || !entry.digest) throw new Stop(`${DEFAULT_MODEL} has not been approved. Add --approve <digest>.`);
  fs.writeFileSync(file, `${JSON.stringify(models, null, 2)}\n`);
}

/** Swap in a complete copy, or leave the old one alone. */
function installApp(home, digest) {
  const app = path.join(home, 'app');
  const [fresh, old] = [`${app}.new`, `${app}.old`];
  fs.rmSync(fresh, { recursive: true, force: true });
  copyTo(fresh, digest);
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(app)) fs.renameSync(app, old);
  fs.renameSync(fresh, app);
  fs.rmSync(old, { recursive: true, force: true });
  return app;
}

/**
 * One icon for online and offline. The portal's sign-in page can't load without
 * a connection, so people need a way in that doesn't start there. It only opens
 * an address; the helper decides where that leads.
 */
function makeIcon(folder, port) {
  const app = path.join(folder, `${APP_NAME}.app`);
  const fresh = path.join(folder, `.${APP_NAME}.new.app`);
  fs.mkdirSync(folder, { recursive: true });
  fs.rmSync(fresh, { recursive: true, force: true });
  execFileSync('/usr/bin/osacompile', ['-o', fresh, '-e', `open location "http://127.0.0.1:${port}/open"`], { stdio: 'pipe' });
  const resources = path.join(fresh, 'Contents', 'Resources');
  fs.rmSync(path.join(resources, 'Assets.car'), { force: true }); // else macOS shows the plain script icon
  execFileSync('/usr/bin/sips', ['-s', 'format', 'icns', path.join(ROOT, 'frontend/current/icons/assist-512.png'), '--out', path.join(resources, 'applet.icns')], { stdio: 'pipe' });
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', fresh], { stdio: 'pipe' }); // the icon changed it
  fs.rmSync(app, { recursive: true, force: true });
  fs.renameSync(fresh, app);
  return app;
}
const iconFolder = () => path.join(os.homedir(), 'Applications');

/** Ollama's cloud features must be off before the model is ever used. */
function cloudOff(home) {
  const file = path.join(home, '.ollama', 'server.json');
  let settings = {};
  if (fs.existsSync(file)) {
    try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Stop(`${file} can't be read. Nothing was changed.`); }
    if (settings.disable_ollama_cloud === true) return false;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...settings, disable_ollama_cloud: true }, null, 2)}\n`);
  return true;
}

function writePackage(folder, portal, digest) {
  if (fs.existsSync(folder)) throw new Stop(`${folder} already exists. Choose a new folder.`);
  copyTo(path.join(folder, 'files'), digest);
  const command = path.join(folder, 'Install Opa offline.command');
  fs.writeFileSync(command, `#!/bin/bash
cd "$(dirname "$0")/files/offline-assist" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then echo "Node 20 or later is needed first: https://nodejs.org"; exit 1; fi
node install.js install --portal '${portal}'
echo
read -n 1 -s -r -p "Press any key to close."
`, { mode: 0o755 });
}

const get = (port, route) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port, path: route, agent: false }, (res) => {
    let raw = '';
    res.on('data', (d) => { raw += d; });
    res.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
  }).on('error', () => resolve(null));
});

const launchctl = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'pipe' });
const agentFile = () => path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const domain = () => `gui/${process.getuid()}`;
function stopAgent() { try { launchctl('bootout', `${domain()}/${LABEL}`); } catch { /* was not running */ } }

const homeFolder = () => path.join(os.homedir(), 'Library', 'Application Support', 'OpaOffline');

/** Delete every saved copy of chats, unless something in one was never sent. */
async function removeCopies(home, { force = false, keychain = require('./lib/keychain') } = {}) {
  const root = path.join(home, 'chats');
  const ids = fs.existsSync(root) ? fs.readdirSync(root).filter((f) => /^[0-9a-f-]{36}$/.test(f)) : [];
  const unsent = ids.reduce((n, id) => { try { return n + fs.readdirSync(path.join(root, id, 'turns')).length; } catch { return n; } }, 0);
  if (unsent && !force) throw new Stop(`Saved chats on this Mac hold ${unsent} offline message(s) not yet sent. Open them while online first, or add --delete-unsent.`);
  for (const id of ids) await keychain.remove(id).catch(() => {});
  fs.rmSync(root, { recursive: true, force: true });
}

async function install({ portal, port, digest, force }) {
  const say = (m) => console.log(`- ${m}`);
  const home = homeFolder();
  if (!fs.existsSync('/Applications/Ollama.app')) {
    cloudOff(os.homedir());
    throw new Stop('Ollama is needed first. Its cloud features have been turned off ready for it. Install it from https://ollama.com/download, open it once, then run this again.');
  }
  if (cloudOff(os.homedir())) throw new Stop('Ollama\'s cloud features were on and are now off. Quit Ollama, open it again, then run this again.');

  // 0 all ok, 1 something still to come (the model, say), 2 a STOP.
  const check = spawnSync(process.execPath, [path.join(ROOT, 'local-ai-bench', 'mac-check.js')], { stdio: 'inherit' });
  if (check.status !== 0 && check.status !== 1) throw new Stop('sort out each STOP above first. Nothing was installed.');

  const ollama = '/Applications/Ollama.app/Contents/Resources/ollama';
  if (!execFileSync(ollama, ['list'], { encoding: 'utf8' }).includes(DEFAULT_MODEL)) {
    say('downloading the AI model (6.1 GB, once)');
    execFileSync(ollama, ['pull', DEFAULT_MODEL], { stdio: 'inherit' });
  }

  const { readConfig, plist } = require('./opa-offline');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const config = path.join(home, 'config.json');
  const next = `${config}.new`;
  fs.writeFileSync(next, JSON.stringify({ portalUrl: portal, model: DEFAULT_MODEL, port }, null, 2), { mode: 0o600 });
  readConfig(next); // refuses a bad address before anything is replaced
  // Permission, and any copy of chats, belong to one portal.
  let before = null;
  try { before = JSON.parse(fs.readFileSync(config, 'utf8')).portalUrl; } catch { /* first install */ }
  if (before && before !== portal) await removeCopies(home, { force });
  stopAgent();
  const app = installApp(home, digest);
  if (before !== portal) fs.rmSync(path.join(home, 'permission.json'), { force: true });
  fs.renameSync(next, config);
  say('helper copied to its own folder');

  const main = path.join(app, 'offline-assist', 'opa-offline.js');
  execFileSync(process.execPath, [main, 'check', config], { stdio: 'inherit' });
  fs.mkdirSync(path.dirname(agentFile()), { recursive: true });
  fs.writeFileSync(agentFile(), plist(config, main));
  // Straight after stopping the old one, macOS can briefly refuse.
  for (let i = 0; ; i += 1) {
    try { launchctl('bootstrap', domain(), agentFile()); break; } catch (e) {
      if (i === 5) throw new Stop(`macOS would not start the helper: ${String(e.stderr).trim()}`);
      await new Promise((r) => { setTimeout(r, 1000); });
    }
  }
  makeIcon(iconFolder(), port);
  say(`"${APP_NAME}" is in your Applications folder. It works online and offline`);
  let state = null;
  for (let i = 0; i < 30 && !(state && state.connection !== 'starting' && state.readyForOutage); i += 1) {
    await new Promise((r) => { setTimeout(r, 1000); });
    state = await get(port, '/api/state');
  }
  if (!state) throw new Stop('The helper did not start. See ~/Library/Logs/opa-offline.log');
  say(state.readyForOutage ? 'running, and ready for the next outage' : `running, but not ready yet: ${state.setupProblem}`);
  console.log(`\nLast step: while online, open "${APP_NAME}" and sign in. Then open it once more.`);
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { values: o } = parseArgs({ args: rest, options: { portal: { type: 'string' }, port: { type: 'string', default: '4317' }, approve: { type: 'string' }, out: { type: 'string' }, 'delete-unsent': { type: 'boolean' } } });
  if (command === 'uninstall') {
    // Nothing would be left running to delete it after 7 days.
    await removeCopies(homeFolder(), { force: o['delete-unsent'] });
    stopAgent();
    fs.rmSync(agentFile(), { force: true });
    fs.rmSync(path.join(iconFolder(), `${APP_NAME}.app`), { recursive: true, force: true });
    console.log('Stopped, and it will not start again. Unsent use records, Ollama and the model are still on this Mac.');
    return;
  }
  if (!['install', 'package'].includes(command) || !o.portal) throw new Stop('usage: node install.js install|package --portal <https address>, or uninstall');
  // Also the reason it is safe to write into a shell script above.
  const portal = new URL(o.portal).origin;
  if (!/^https?:\/\/[a-z0-9.:-]+$/.test(portal)) throw new Stop('That portal address is not usable.');
  const digest = o.approve;
  if (digest !== undefined && !/^[0-9a-f]{64}$/.test(digest)) throw new Stop('--approve needs the full 64-character digest.');
  if (command === 'package') {
    if (!o.out) throw new Stop('--out is needed');
    writePackage(path.resolve(o.out), portal, digest);
    console.log(`Made ${path.resolve(o.out)}`);
    return;
  }
  if (process.platform !== 'darwin') throw new Stop('This works on a Mac only.');
  await install({ portal, port: Number(o.port), digest, force: o['delete-unsent'] });
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(`Stopped: ${e.message}`); process.exitCode = 1; });
}

module.exports = { removeCopies, parts, copyTo, makeIcon, installApp, cloudOff, writePackage };
