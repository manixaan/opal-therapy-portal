#!/usr/bin/env node
'use strict';

/**
 * LOCAL STAGING — the portal on localhost, run the way Azure runs it.
 *
 *   npm run local:staging                        # what origin/main holds
 *   npm run local:staging -- --ref main          # local commits not yet released
 *   npm run local:staging -- --env production    # NODE_ENV=production
 *   npm run local:staging -- --reset             # fresh synthetic data first
 *   npm run local:staging -- --offline-ai        # try Opa offline: turning Wi-Fi off "loses" this portal
 *
 * Synthetic data only. backend/.env is never read: the code is exported from
 * git into .local-staging/, and every process gets an environment built here
 * from scratch. Installs nothing, fetches nothing. See docs/LOCAL_STAGING.md.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { execFileSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUN = path.join(ROOT, '.local-staging');
const APP = path.join(RUN, 'app');
const KEYS = path.join(RUN, 'generated-keys.json');
// Fixed on purpose: --reset drops this database, so it must never be configurable.
// The "_demo" suffix is what seed-invoicing-demo.js insists on.
// Its own copy for the offline test, so branches never share a schema.
const OFFLINE_AI = process.argv.includes('--offline-ai');
const DB = OFFLINE_AI ? 'opal_local_offline_demo' : 'opal_local_staging_demo';
const DB_USER = process.env.OPAL_LOCAL_DB_USER || os.userInfo().username;
const PORT = 5040;
const APP_PORT = 5041;
// Its own hostname, because cookies on plain "localhost" are shared by every port
// and would clash with the other local portals.
const HOST = `opal-staging.localhost:${PORT}`;

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};
const MODE = option('--env', 'staging');
const REF = option('--ref', 'origin/main');
const fail = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const say = (m) => console.log(`▸ ${m}`);

if (!['staging', 'production'].includes(MODE)) fail('--env must be staging or production');
if (!REF || REF.startsWith('-')) fail('--ref needs a branch, tag or commit');

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

// ── Keys: random, this machine only, kept so encrypted rows stay readable ───
function generatedKeys() {
  if (!fs.existsSync(KEYS)) {
    const key = () => crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(KEYS, JSON.stringify({
      SESSION_SECRET: key(), TOKEN_ENCRYPTION_KEY: key(), ONBOARDING_ENCRYPTION_KEY: key(),
    }), { mode: 0o600 });
  }
  return JSON.parse(fs.readFileSync(KEYS, 'utf8'));
}

// ── Environment: mirrors deploy/{staging,prod}-provision.sh, nothing inherited ─
function buildEnv(commit) {
  const placeholder = 'local-placeholder-not-configured';
  const off = [
    'ENABLE_OUTLOOK_WRITE', 'ENABLE_SPLOSE_WRITE', 'ENABLE_AUTOMATIC_REMOTE_DELETE',
    'ENABLE_SPLOSE_CALENDAR_SYNC', 'ENABLE_SPLOSE_DRAFT_SYNC', 'ENABLE_SPLOSE_AUTO_SYNC',
    'ENABLE_SPLOSE_SUPPORT_ACTIVITIES', 'ENABLE_SPLOSE_APPOINTMENT_COPIES', 'ENABLE_TRAVEL_OUTLOOK_SYNC',
    'ENABLE_XERO_WRITE', 'ENABLE_XERO_CONTACT_CREATE', 'ENABLE_XERO_DRAFT_INVOICE_CREATE',
    'ENABLE_XERO_INVOICE_PUSH', 'ENABLE_RESOURCE_CLIENT_SUGGESTIONS',
    'ENABLE_RESOURCE_AI_SUGGESTIONS', 'ENABLE_RESOURCE_EXTERNAL_SHARING',
    'GRAPH_MAIL_ENABLED', 'PUSH_NOTIFICATIONS_ENABLED', 'INVOICE_SMS_ENABLED',
  ];
  return {
    PATH: `${path.dirname(process.execPath)}:${process.env.PATH}`,
    // An empty home, so SDKs cannot find ~/.aws, ~/.azure or ~/.pgpass.
    HOME: path.join(RUN, 'home'),
    LANG: 'en_AU.UTF-8',
    NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, 'network-guard.js'))}`,
    NODE_ENV: MODE,
    PORT: String(APP_PORT),
    APP_VERSION: commit,
    APP_BASE_URL: `https://${HOST}`, // strict modes refuse to boot without https
    ALLOWED_ORIGINS: `http://${HOST},https://${HOST}`,
    DB_HOST: '127.0.0.1', DB_PORT: '5432', DB_NAME: DB, DB_USER,
    DB_PASSWORD: placeholder, // required in strict modes; local Postgres ignores it
    ...generatedKeys(),
    MICROSOFT_CLIENT_ID: placeholder,
    MICROSOFT_CLIENT_SECRET: placeholder,
    MICROSOFT_TENANT_ID: 'common',
    MICROSOFT_REDIRECT_URI: `https://${HOST}/auth/oauth/callback`,
    SPLOSE_API_KEY: placeholder,
    SPLOSE_BASE_URL: 'http://127.0.0.1:9', // nothing listens here: fails at once
    DOCUMENT_STORAGE_BACKEND: 'local',
    DOCUMENT_STORAGE_PATH: path.join(RUN, 'documents'),
    RESOURCE_HUB_STORAGE_PATH: path.join(RUN, 'resource-hub'),
    MIGRATE_ALLOW_PRODUCTION: 'true', // as hosted; DB_HOST above is fixed to this machine
    ALLOWED_EMAILS: 'synthetic.owner@example.test',
    SYNC_MAX_AUTO_DELETE: '25', SYNC_MAX_DELETE_PERCENT: '30',
    // The kill switch also withdraws offline AI, so it is lifted for that test.
    // Cloud AI stays unreachable: nothing is configured and the network is blocked.
    AI_GLOBAL_DISABLE: OFFLINE_AI ? 'false' : 'true',
    OPA_OFFLINE_ENABLED: OFFLINE_AI ? 'true' : 'false',
    OPA_OFFLINE_CHATS_ENABLED: OFFLINE_AI ? 'true' : 'false',
    ...Object.fromEntries(off.map((k) => [k, 'false'])),
  };
}

// ── Bundle: what CI packages (backend + frontend/current, no tests, no .env) ──
function buildBundle(commit) {
  fs.rmSync(APP, { recursive: true, force: true });
  fs.mkdirSync(APP, { recursive: true });
  const tar = path.join(RUN, 'bundle.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', tar, commit, '--',
    'backend', 'frontend/current', ':(exclude)backend/tests', ':(exclude,glob)**/.env*'], { cwd: ROOT });
  execFileSync('tar', ['-xf', tar, '-C', APP]);
  fs.rmSync(tar);
  const modules = path.join(ROOT, 'backend', 'node_modules');
  if (!fs.existsSync(modules)) fail('backend/node_modules is missing — this script does not install dependencies.');
  fs.symlinkSync(modules, path.join(APP, 'backend', 'node_modules'));
  const lock = 'backend/package-lock.json';
  if (fs.readFileSync(path.join(APP, lock), 'utf8') !== fs.readFileSync(path.join(ROOT, lock), 'utf8')) {
    say(`note: ${lock} at ${REF} differs from this checkout, so installed packages may not match`);
  }
}

// ── Database ────────────────────────────────────────────────────────────────
const pgArgs = ['-h', '127.0.0.1', '-p', '5432', '-U', DB_USER];
const psql = (db, sql, env) => execFileSync('psql', ['-w', ...pgArgs, '-d', db, '-Atc', sql], { env, encoding: 'utf8' }).trim();

function prepareDatabase(env) {
  if (argv.includes('--reset')) {
    say(`dropping ${DB}`);
    execFileSync('dropdb', ['-w', ...pgArgs, '--if-exists', DB], { env, stdio: 'inherit' });
    for (const dir of ['documents', 'resource-hub']) fs.rmSync(path.join(RUN, dir), { recursive: true, force: true });
  }
  const exists = psql('postgres', `SELECT 1 FROM pg_database WHERE datname = '${DB}'`, env) === '1';
  if (!exists) execFileSync('createdb', ['-w', ...pgArgs, DB], { env, stdio: 'inherit' });

  const node = (args, extra = {}) => execFileSync(process.execPath, args, {
    cwd: path.join(APP, 'backend'), env: { ...env, ...extra }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  node(['migrate.js', 'up']);
  seed(env, exists, node);
  if (OFFLINE_AI) seedChats(env);
}

/** Cloud AI is unreachable here, so the chats to take offline have to be made. Invented text. */
function seedChats(env) {
  psql(DB, `
    WITH who AS (SELECT id, email FROM users WHERE email IN ('ann.demo@opal-demo.test', 'ben.demo@opal-demo.test')
        AND NOT EXISTS (SELECT 1 FROM assist_conversations c WHERE c.user_id = users.id)),
      chats(n, title, q, a) AS (VALUES
        (1, 'Wording a goal about dressing', 'Help me word a goal about getting dressed with less help in the mornings.', 'You could write: "To get dressed for the day with set-up help only, on five mornings a week, by the end of the plan." It names the activity, the level of help, how often and by when.'),
        (2, 'Ideas for a kitchen session', 'Give me three ideas for a first kitchen session.', '1. Make a cold drink, to see how they sequence steps.\n2. Unpack a small shopping bag, to look at reach and lifting.\n3. Make toast, to look at safety with heat.')),
      made AS (INSERT INTO assist_conversations (user_id, title) SELECT who.id, chats.title FROM who, chats RETURNING id, title)
    INSERT INTO assist_messages (conversation_id, role, content, created_at)
    SELECT made.id, r.role, CASE r.role WHEN 'user' THEN chats.q ELSE chats.a END, NOW() - INTERVAL '1 hour'
      FROM made JOIN chats USING (title), (VALUES (1, 'user'), (2, 'assistant')) r(o, role) ORDER BY made.id, r.o`, env);
}

function seed(env, exists, node) {
  // The marker is written last, so an interrupted seed is never mistaken for a full one.
  if (psql(DB, `SELECT to_regclass('local_staging_seeded') IS NOT NULL`, env) === 't') return;
  if (exists && psql(DB, 'SELECT COUNT(*) FROM users', env) !== '0') {
    fail('the synthetic data is incomplete — run again with --reset');
  }
  say('seeding synthetic data');
  const dev = { NODE_ENV: 'development' }; // the seed scripts refuse anything else
  for (const s of ['seed-users', 'seed-demo-calendar', 'seed-resource-hub-r2', 'seed-learning-workflows']) node([`setup/${s}.js`], dev);
  node(['scripts/seed-invoicing-demo.js'], dev);
  psql(DB, 'CREATE TABLE local_staging_seeded (at timestamptz DEFAULT now())', env);
}

// ── Front door: stands in for Azure's TLS terminator ────────────────────────
/** Wi-Fi or a cable has an address. Tailscale and the like do not count. */
const hasNetwork = () => Object.entries(os.networkInterfaces())
  .some(([name, list]) => /^en\d/.test(name) && list.some((a) => a.family === 'IPv4' && !a.address.startsWith('169.254.')));

function startFrontDoor() {
  const forwarded = (req) => ({
    ...req.headers, 'x-forwarded-proto': 'https', 'x-forwarded-for': req.socket.remoteAddress,
  });
  const front = http.createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port: APP_PORT, method: req.method, path: req.url, headers: forwarded(req) }, (r) => {
      // Safari drops Secure cookies over plain http, even from this machine, so
      // nobody could sign in there. Chrome and Edge allow them.
      const cookies = r.headers['set-cookie'];
      if (OFFLINE_AI && cookies) r.headers['set-cookie'] = cookies.map((c) => c.replace(/;\s*Secure/gi, ''));
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('The portal is not answering.'); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  front.on('upgrade', (req, socket, head) => { // Socket.IO
    const up = net.connect(APP_PORT, '127.0.0.1', () => {
      const lines = Object.entries(forwarded(req)).map(([k, v]) => `${k}: ${v}`);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  // This portal is on this machine, so losing Wi-Fi would not affect it. Act as
  // the hosted one would: no answer at all, and open connections cut.
  if (OFFLINE_AI) {
    const open = new Set();
    let up = hasNetwork();
    front.on('connection', (socket) => {
      if (!hasNetwork()) { socket.destroy(); return; }
      open.add(socket);
      socket.on('close', () => open.delete(socket));
    });
    setInterval(() => {
      const now = hasNetwork();
      if (now !== up) say(now ? 'network is back: the portal answers again' : 'no network: the portal has stopped answering');
      up = now;
      if (!now) for (const s of open) s.destroy();
    }, 1000).unref();
  }
  return new Promise((resolve, reject) => {
    front.once('error', reject);
    front.listen(PORT, '127.0.0.1', resolve);
  });
}

const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer().once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});

async function waitUntilReady(child) {
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    const ready = await fetch(`http://127.0.0.1:${APP_PORT}/ready`).then((r) => r.ok, () => false);
    if (ready) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function main() {
  for (const p of [PORT, APP_PORT]) if (!(await portFree(p))) fail(`port ${p} is in use — is local staging already running?`);
  for (const dir of ['home', 'documents', 'resource-hub']) fs.mkdirSync(path.join(RUN, dir), { recursive: true });

  const commit = git('rev-parse', '--verify', `${REF}^{commit}`);
  say(`packaging ${REF} (${commit.slice(0, 7)}) as ${MODE}`);
  buildBundle(commit);
  const env = buildEnv(commit);
  prepareDatabase(env);

  // The same startup command Azure runs: migrations, then the server.
  const child = spawn('bash', [path.join(APP, 'backend', 'startup.sh')], { env, stdio: ['ignore', 'inherit', 'inherit'] });
  const stop = () => child.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);
  child.on('exit', (code) => process.exit(code ?? 0));

  if (!(await waitUntilReady(child))) { stop(); console.error('✗ the portal did not become ready'); return; }
  await startFrontDoor();
  console.log(`\n✓ Local ${MODE} is ready: http://${HOST}\n  Sign-ins: docs/LOCAL_STAGING.md · Stop: Ctrl+C\n`);
}

main().catch((err) => fail(err.message));
