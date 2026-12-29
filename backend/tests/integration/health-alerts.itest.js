'use strict';

/**
 * Health alerts: each failure the portal records is announced once, by email
 * when an address is set, with counts only. Real Postgres; email is a fake.
 */

const { db, truncateAll, seedUser, seedOrganisation, closePool } = require('./helpers');
const HA = require('../../health-alerts');

const NOW = new Date();
let sent, tracked, logged, failSend;
const env = { HEALTH_ALERT_EMAIL: 'Owner@opal.test' };
const go = (over = {}) => HA.tick({
  pool: db.pool, now: NOW, env,
  send: async (m) => { if (failSend) throw Object.assign(new Error('secret detail'), { code: 'EDOWN' }); sent.push(m); return { sent: true }; },
  track: (name, p) => tracked.push({ name, ...p }),
  log: { error: (m, p) => logged.push([m, p]) }, ...over,
});
const alerts = () => sent.filter((m) => !/alerts are on/.test(m.subject));

let org, user;
beforeEach(async () => {
  await truncateAll();
  sent = []; tracked = []; logged = []; failSend = false;
  org = await seedOrganisation('Alert Practice');
  user = await seedUser({ role: 'owner', organisation_id: org.id, name: 'Quill Synthetic' });
  await db.pool.query('DELETE FROM invoicing_dirty_events');
  await db.pool.query('DELETE FROM audit_logs');
});
afterAll(closePool);

const drafts = (last, error = null, tz = 'Australia/Perth') => db.pool.query(
  `INSERT INTO billing_settings (organisation_id, auto_drafts_enabled, auto_drafts_last_date, auto_drafts_last_error, timezone) VALUES ($1, TRUE, $2, $3, $4)
     ON CONFLICT (organisation_id) DO UPDATE SET auto_drafts_enabled = TRUE, auto_drafts_last_date = $2, auto_drafts_last_error = $3, timezone = $4`, [org.id, last, error, tz]);
const perth = (back) => HA.localDate(NOW, 'Australia/Perth', back);
const failedLogins = (n, ago = '1 minute') => db.pool.query(
  `INSERT INTO audit_logs (action, target_type, target_id, created_at) SELECT 'login_failed', 'user', 'someone@x.test', LOCALTIMESTAMP - $2::interval FROM generate_series(1, $1::int)`, [n, ago]);
async function sploseRow(status, ago) {
  const { rows: [e] } = await db.pool.query(
    `INSERT INTO events (user_id, title, start_time, end_time, organisation_id, client_name) VALUES ($1, 'Wilhelmina Private', NOW(), NOW() + INTERVAL '1 hour', $2, 'Wilhelmina Private') RETURNING id`, [user.id, org.id]);
  await db.pool.query(
    `INSERT INTO splose_sync_queue (user_id, event_id, action, status, error, updated_at) VALUES ($1, $2, 'create', $3, 'Wilhelmina Private refused', NOW() - $4::interval)`, [user.id, e.id, status, ago]);
}

test('nothing wrong: only the one-off "alerts are on" email, once', async () => {
  await drafts(perth(1));
  await failedLogins(5);
  await sploseRow('failed', '3 days');
  await sploseRow('publishing', '2 minutes');
  expect(await go()).toEqual([]);
  expect(await go()).toEqual([]);
  expect(sent.map((m) => m.subject)).toEqual([expect.stringContaining('health alerts are on')]);
  expect(sent[0].to).toBe('Owner@opal.test');
});

test('a night of drafts that never finished is announced; today still to run is not', async () => {
  await drafts(perth(2), 'The overnight drafts could not finish.');
  expect(await go()).toEqual([{ alert: 'overnight_drafts', count: 1, emailed: true }]);
  await db.pool.query('DELETE FROM audit_logs');
  await drafts(perth(1), 'The overnight drafts could not finish.');   // failing now, still being retried
  expect(await go()).toEqual([]);
});

test('drafts that have never once worked, and an unusable time zone, are both announced', async () => {
  await drafts(null, 'The overnight drafts could not finish.');
  expect((await go()).map((a) => a.alert)).toEqual(['overnight_drafts']);
  await db.pool.query('DELETE FROM audit_logs');
  await drafts(perth(1), null, 'Not/AZone');
  expect((await go()).map((a) => a.alert)).toEqual(['overnight_drafts']);
});

test('drafts switched off are nobody\'s problem', async () => {
  await drafts(perth(9), 'old');
  await db.pool.query('UPDATE billing_settings SET auto_drafts_enabled = FALSE');
  expect(await go()).toEqual([]);
});

test('Splose: a recent failure and a send stuck half-way are counted, with no client details anywhere', async () => {
  await sploseRow('failed', '1 hour');
  await sploseRow('publishing', '2 hours');
  await db.pool.query('DELETE FROM invoicing_dirty_events');
  expect(await go()).toEqual([{ alert: 'splose_sends', count: 2, emailed: true }]);
  expect(JSON.stringify([sent, tracked, logged])).not.toMatch(/Wilhelmina|Quill/);
  const { rows } = await db.pool.query(`SELECT metadata FROM audit_logs WHERE target_id = 'splose_sends'`);
  expect(rows).toEqual([{ metadata: { count: 2, emailed: true } }]);
});

test('an invoice that gave up following the calendar is announced', async () => {
  await db.pool.query(`INSERT INTO invoicing_dirty_events (event_id, user_id, attempts) VALUES (gen_random_uuid(), $1, 5), (gen_random_uuid(), $1, 4)`, [user.id]);
  expect(await go()).toEqual([{ alert: 'invoice_updates', count: 1, emailed: true }]);
});

test('failed sign-ins: 7 in 15 minutes is ordinary, 8 is not, older ones do not count', async () => {
  await failedLogins(7); await failedLogins(50, '20 minutes');
  expect(await go()).toEqual([]);
  await failedLogins(1);
  expect(await go()).toEqual([{ alert: 'failed_sign_ins', count: 8, emailed: true }]);
});

test('one email a day per problem, again the next day, across restarts', async () => {
  await failedLogins(30);
  await go(); await go();
  expect(alerts()).toHaveLength(1);
  await db.pool.query(`UPDATE audit_logs SET created_at = created_at - INTERVAL '25 hours' WHERE action = 'health_alert'`);
  await go();
  expect(alerts()).toHaveLength(2);
});

test('an email that could not be sent is tried again, and its reason is not logged in words', async () => {
  await failedLogins(30);
  failSend = true;
  expect(await go()).toEqual([{ alert: 'failed_sign_ins', count: 30, emailed: false }]);
  expect(JSON.stringify(logged)).not.toContain('secret detail');
  failSend = false;
  expect(await go()).toEqual([{ alert: 'failed_sign_ins', count: 30, emailed: true }]);
});

test('an email that failed is still sent after the problem has passed, and logged once', async () => {
  await failedLogins(30); failSend = true;
  await go(); await go();
  expect(tracked).toHaveLength(1);
  await db.pool.query(`DELETE FROM audit_logs WHERE action = 'login_failed'`);
  failSend = false;
  await go(); await go();
  expect(alerts()).toHaveLength(1);
});

test('a database that refuses writes does not cause an email every five minutes', async () => {
  await failedLogins(30);
  await db.pool.query(`CREATE FUNCTION ha_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'read-only'; END $$`);
  await db.pool.query(`CREATE TRIGGER ha_refuse BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ha_refuse()`);
  const solo = { env: { HEALTH_ALERT_EMAIL: 'full@opal.test' } };
  try { await go(solo); await go(solo); await go(solo); } finally { await db.pool.query('DROP FUNCTION ha_refuse() CASCADE'); }
  expect(sent).toHaveLength(2);                 // "alerts are on" and the alert, once each
  HA._forget();
});

test('Splose: a "do it by hand" reminder is not a failure', async () => {
  await sploseRow('failed', '1 hour');
  await db.pool.query(`UPDATE splose_sync_queue SET payload = '{"target":"activity","sploseActivityId":"5"}'`);
  await db.pool.query('DELETE FROM invoicing_dirty_events');
  expect(await go()).toEqual([]);
});

test('no address: logged and sent to monitoring once a day; an address added later still gets it', async () => {
  await failedLogins(30);
  await go({ env: {} }); await go({ env: {} });
  expect(sent).toEqual([]);
  expect(tracked).toEqual([{ name: 'health.alert', alert: 'failed_sign_ins', count: 30 }]);
  await go();
  expect(alerts()).toHaveLength(1);
});

test('one check that cannot run does not silence the others, and no lock is left behind', async () => {
  await failedLogins(30);
  const real = HA.CHECKS.splose_sends.find;
  HA.CHECKS.splose_sends.find = async (q) => q.query('SELECT * FROM no_such_table');
  try { expect((await go()).map((a) => a.alert)).toEqual(['failed_sign_ins']); } finally { HA.CHECKS.splose_sends.find = real; }
  expect(logged.some(([m]) => /could not run/.test(m))).toBe(true);
  const { rows: [l] } = await db.pool.query(`SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
  expect(l.n).toBe(0);
});

test('two copies of the app looking at once send one email', async () => {
  await failedLogins(30);
  await Promise.all([go(), go(), go()]);
  expect(alerts()).toHaveLength(1);
});

test('only real addresses are used', () => {
  expect(HA.recipients({ HEALTH_ALERT_EMAIL: ' a@b.test, nonsense, c@d.test ' })).toEqual(['a@b.test', 'c@d.test']);
  expect(HA.recipients({})).toEqual([]);
});
