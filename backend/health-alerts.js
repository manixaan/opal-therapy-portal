'use strict';

/**
 * HEALTH ALERTS — tell a person when background work has quietly failed.
 *
 * Every few minutes this looks, read-only, for trouble that nobody would see
 * on a screen until it mattered:
 *
 *   overnight_drafts   a night's invoice drafts never finished
 *   splose_sends       a change to Splose failed, or is stuck half-sent
 *   invoice_updates    an invoice stopped following the calendar (gave up)
 *   failed_sign_ins    an unusual number of wrong passwords in 15 minutes
 *
 * Each one goes to the log and to Application Insights (`health.alert`), and
 * by email to HEALTH_ALERT_EMAIL (comma-separated) when that is set. One email
 * per problem per day. The record of what was sent lives in audit_logs, so a
 * restart does not send it again. The first time an address is set it gets one
 * "alerts are on" email: proof that delivery works.
 *
 * Privacy: counts only. No names, addresses, appointments or error text.
 *
 * What this cannot do: report that the portal itself, or its database, is down.
 * That needs a check from outside (deploy/health-alerts-azure.sh).
 */

const REPEAT_HOURS = 24;
// More than this in 15 minutes. Sign-in refuses (and does not record) more than
// 10 tries per address or per email, so one guesser never shows more than about 10.
const FAILED_SIGN_INS = 7;
const EVERY_MS = 5 * 60 * 1000;

const count = async (q, sql, params) => Number((await q.query(sql, params)).rows[0].n);

/** Calendar date in `tz`, `back` days before now; null when the zone is unusable. */
function localDate(now, tz, back = 0) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(now.getTime() - back * 86400000));
  } catch (_) { return null; }
}

const CHECKS = {
  overnight_drafts: {
    title: 'Overnight invoice drafts did not finish',
    advice: 'Open Invoicing and press "Complete invoicing" for the current week. If you have only just switched automatic drafts back on, you can ignore this.',
    async find(q, now) {
      const { rows } = await q.query(
        `SELECT COALESCE(timezone, 'Australia/Perth') AS tz, to_char(auto_drafts_last_date, 'YYYY-MM-DD') AS last, auto_drafts_last_error IS NOT NULL AS failed
           FROM billing_settings WHERE auto_drafts_enabled = TRUE`);
      return rows.filter((r) => {
        const yesterday = localDate(now, r.tz, 1);
        if (!yesterday) return true;                 // no usable time zone: its nights can never run
        return r.last ? r.last < yesterday : r.failed;
      }).length;
    },
  },
  splose_sends: {
    title: 'Changes did not reach Splose',
    advice: 'Open the Sync tab, look at the changes marked as failed, and check them in Splose before sending again.',
    find: (q, now) => count(q,
      `SELECT COUNT(*) AS n FROM splose_sync_queue
        WHERE (status = 'failed' AND updated_at > $1::timestamptz - INTERVAL '24 hours'
               -- "do this one in Splose by hand": raised on purpose, not a failure
               AND NOT (COALESCE(payload->>'target', '') = 'activity' AND COALESCE(payload->>'sploseActivityId', '') <> ''))
           OR (status = 'publishing' AND updated_at < $1::timestamptz - INTERVAL '30 minutes')`, [now]),
  },
  invoice_updates: {
    title: 'Some invoices stopped following the calendar',
    advice: 'Open Invoicing and press "Complete invoicing" for the weeks you changed recently. This message can repeat for up to a week after that; if the invoices look right, you can ignore it.',
    find: (q, now) => count(q,
      `SELECT COUNT(*) AS n FROM invoicing_dirty_events
        WHERE attempts >= 5 AND changed_at > $1::timestamptz - INTERVAL '7 days'`, [now]),
  },
  failed_sign_ins: {
    title: 'Unusual number of failed sign-ins',
    advice: 'If nobody was having trouble signing in, someone may be guessing passwords. Accounts lock themselves for a while after repeated failures.',
    // audit_logs.created_at has no time zone: compared with the database's own clock.
    async find(q) {
      const n = await count(q,
        `SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'login_failed' AND created_at > LOCALTIMESTAMP - INTERVAL '15 minutes'`);
      return n > FAILED_SIGN_INS ? n : 0;
    },
  },
};

const recipients = (env = process.env) => String(env.HEALTH_ALERT_EMAIL || '')
  .split(',').map((s) => s.trim()).filter((s) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(s));

const portalName = () => (process.env.NODE_ENV === 'production' ? 'Opal portal' : `Opal portal (${process.env.NODE_ENV || 'development'})`);

const record = (q, key, metadata) => q.query(
  `INSERT INTO audit_logs (action, target_type, target_id, metadata) VALUES ('health_alert', 'system', $1, $2::jsonb)`,
  [key, JSON.stringify(metadata)]);

async function email(send, to, title, lines) {
  const { escapeHtml } = require('./email');
  const r = await send({
    to: to.join(', '), subject: `${portalName()}: ${title}`, text: lines.join('\n\n'),
    html: lines.map((l) => `<p style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937">${escapeHtml(l)}</p>`).join(''),
  });
  return !!(r && r.sent);
}

// Emails that went out but could not be written down (a full database refuses
// writes): remembered here, so they are not sent again every five minutes.
const sentUnrecorded = new Map();
const recordSent = async (q, key, metadata) => {
  sentUnrecorded.set(key, Date.now());
  await record(q, key, metadata);
  sentUnrecorded.delete(key);
};
const sentLately = (key) => Date.now() - (sentUnrecorded.get(key) || 0) < REPEAT_HOURS * 3600000;

/**
 * One look. Returns the problems announced this time. `send`, `track` and `log`
 * are passed in by tests. A check that cannot run is itself logged, never thrown.
 */
async function tick({ pool, now = new Date(), send, track, log, env = process.env } = {}) {
  const db = pool || require('./database').pool;
  const doSend = send || ((m) => require('./email').sendTemplated(m));
  const doTrack = track || ((n, p) => require('./telemetry').trackEvent(n, p));
  const out = log || require('./logger').createLogger('health-alerts');
  const to = recipients(env);
  const announced = [];

  // One instance at a time, so two copies of the app never both write. The
  // lock belongs to this connection and is freed even if the process dies.
  const c = await db.connect();
  let broken;
  const onError = (e) => { broken = e; };
  c.on('error', onError);
  try {
    const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(hashtext('opal-health-alerts')) AS ok`);
    if (!l.ok) return announced;
    try {
      if (to.length) {
        const key = `alerts_on:${to.map((a) => a.toLowerCase()).sort().join(',')}`.slice(0, 255);
        const told = await count(c, `SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'health_alert' AND target_id = $1`, [key]);
        if (!told && !sentLately(key)) {
          try {
            if (await email(doSend, to, 'health alerts are on', [
              'This address will now get an email if overnight invoice drafts, sends to Splose or invoice updates fail, or if there is an unusual number of failed sign-ins.',
              'Nothing is wrong. This message only shows that alerts can reach you.'])) await recordSent(c, key, { emailed: true });
          } catch (e) { out.error('health alert email could not be sent', { code: e && e.code }); }
        }
      }
      for (const [key, check] of Object.entries(CHECKS)) {
        try {
          // A problem whose email failed is still owed, even once it has passed.
          const { rows: [owed] } = to.length ? await c.query(
            `SELECT id, metadata->>'count' AS n FROM audit_logs a WHERE action = 'health_alert' AND target_id = $1
                AND metadata->>'owed' = 'true' AND created_at > LOCALTIMESTAMP - INTERVAL '3 days'
                AND NOT EXISTS (SELECT 1 FROM audit_logs b WHERE b.action = 'health_alert' AND b.target_id = $1
                                   AND b.metadata->>'emailed' = 'true' AND b.created_at >= a.created_at)
              ORDER BY created_at DESC LIMIT 1`, [key]) : { rows: [] };
          const n = (await check.find(c, now)) || Number((owed && owed.n) || 0);
          if (!n || sentLately(key)) continue;
          // Already announced today — by email, if there is anyone to email.
          const recent = await count(c,
            `SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'health_alert' AND target_id = $1
                AND created_at > LOCALTIMESTAMP - make_interval(hours => $2) AND (NOT $3::boolean OR metadata->>'emailed' = 'true')`,
            [key, REPEAT_HOURS, to.length > 0]);
          if (recent) continue;
          if (!owed) {
            out.error(`health alert: ${check.title}`, { alert: key, count: n });
            doTrack('health.alert', { alert: key, count: n });
          }
          let emailed = false;
          if (to.length) {
            try { emailed = await email(doSend, to, check.title, [`${check.title} (${n}).`, check.advice, 'You will get at most one email a day about this while it lasts.']); }
            catch (e) { out.error('health alert email could not be sent', { alert: key, code: e && e.code }); }
          }
          if (emailed) await recordSent(c, key, { count: n, emailed });
          else if (!to.length) await record(c, key, { count: n, emailed });
          else if (!owed) await record(c, key, { count: n, emailed, owed: true });   // the next look tries again
          announced.push({ alert: key, count: n, emailed });
        } catch (e) {
          out.error('health check could not run', { alert: key, code: e && e.code });
        }
      }
    } finally {
      await c.query(`SELECT pg_advisory_unlock(hashtext('opal-health-alerts'))`).catch((e) => { broken = broken || e; });
    }
  } finally {
    c.removeListener('error', onError);
    c.release(broken || undefined);
  }
  return announced;
}

/** Started once from server.js. HEALTH_ALERTS=off stops it. */
function start() {
  if (process.env.NODE_ENV === 'test' || String(process.env.HEALTH_ALERTS || '').toLowerCase() === 'off') return;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.error('health alerts could not run:', e && e.code ? e.code : 'error'); }
    finally { busy = false; }
  };
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, EVERY_MS).unref();
}

module.exports = { tick, start, recipients, localDate, CHECKS, _forget: () => sentUnrecorded.clear() };
