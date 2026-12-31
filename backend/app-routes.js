/**
 * APP ROUTES — notifications, settings, search, users
 *
 * Provides all 18 efficiency alert types:
 *  1.  Missing address on upcoming appointments
 *  2.  Long travel time warning (>threshold min)
 *  3.  Splose sync failure (stored by sync process)
 *  4.  Outlook OAuth token expiry warning (24–48 h)
 *  5.  Calendar conflict — overlapping appointments
 *  6.  Duplicate appointment — same client same day
 *  7.  Unsynced Outlook events (Outlook but no Splose match)
 *  8.  CPD hours progress — behind annual target
 *  9.  Credential expiry at 90/30/14/7 days
 * 10.  Daily schedule summary
 * 11.  Weekly workload summary
 * 12.  Dormant case follow-up escalation
 * 13.  Incomplete profile (no base location)
 * 14.  Failed Outlook write-back
 * 15.  Client missing key information
 * 16.  Billing readiness alert (Owner only)
 * 17.  Rural trip planning suggestion (>90 min trips)
 * 18.  Case note reminder (completed sessions, no note marker)
 */

'use strict';

const express = require('express');
const router  = express.Router();
const { requireAuth, requireRole, REFERRAL_PERMISSIONS, REFERRAL_DELEGABLE_ROLE } = require('./permissions');
const { pool } = require('./database');

// ─────────────────────────────────────────────────────────────
//  STARTUP: ensure app-level tables
// ─────────────────────────────────────────────────────────────
async function ensureAppTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      settings   JSONB NOT NULL DEFAULT '{}',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS org_settings (
      org_id     TEXT PRIMARY KEY DEFAULT 'opal',
      settings   JSONB NOT NULL DEFAULT '{}',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS user_notifications (
      id             SERIAL PRIMARY KEY,
      user_id        UUID REFERENCES users(id) ON DELETE CASCADE,
      type           TEXT,
      title          TEXT NOT NULL,
      message        TEXT NOT NULL,
      severity       TEXT DEFAULT 'info' CHECK (severity IN ('info','warning','error','success')),
      status         TEXT DEFAULT 'unread'  CHECK (status IN ('unread','read','dismissed')),
      related_entity TEXT,
      action_payload JSONB,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_user_notif_user ON user_notifications(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_notif_status ON user_notifications(status);
  `);
}
ensureAppTables().catch(err => console.warn('⚠️  app-tables init:', err.message));

// ─────────────────────────────────────────────────────────────
//  HELPER: store a durable notification (idempotent by type)
// ─────────────────────────────────────────────────────────────
async function storeNotification(userId, { type, title, message, severity = 'info', relatedEntity, actionPayload }) {
  try {
    // Avoid spamming: if same type already unread/read today, skip
    const existing = await pool.query(
      `SELECT id FROM user_notifications
       WHERE user_id = $1 AND type = $2 AND status != 'dismissed'
         AND created_at > NOW() - INTERVAL '24 hours'
       LIMIT 1`,
      [userId, type]
    );
    if (existing.rows.length) return;

    await pool.query(
      `INSERT INTO user_notifications (user_id, type, title, message, severity, status, related_entity, action_payload)
       VALUES ($1,$2,$3,$4,$5,'unread',$6,$7)`,
      [userId, type, title, message, severity, relatedEntity || null, actionPayload ? JSON.stringify(actionPayload) : null]
    );
  } catch (e) {
    // Silent — table may not be ready
  }
}

// ─────────────────────────────────────────────────────────────
//  NOTIFICATIONS — GET
// ─────────────────────────────────────────────────────────────
router.get('/api/notifications', requireAuth, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  const role   = req.user?.role || 'therapist';

  try {
    // Run live checks (idempotent — skips if already stored today)
    await runAllSystemChecks(userId, role).catch(() => {});

    // Fetch persisted + ephemeral notifications
    const stored = await pool.query(
      `SELECT id::text, type, title, message, severity, status,
              related_entity AS "relatedEntityType",
              action_payload AS "actionPayload",
              created_at AS "createdAt"
       FROM user_notifications
       WHERE user_id = $1 AND status != 'dismissed'
       ORDER BY
         CASE severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT 60`,
      [userId]
    );

    // Ephemeral: live checks that don't need persistence
    const ephemeral = await buildEphemeralNotifications(userId, role);

    res.json({ notifications: [...stored.rows, ...ephemeral] });
  } catch (err) {
    console.error('Notifications GET error:', err.message);
    res.json({ notifications: [] });
  }
});

// ─────────────────────────────────────────────────────────────
//  RUN ALL SYSTEM CHECKS (stores durable notifications)
// ─────────────────────────────────────────────────────────────
async function runAllSystemChecks(userId, role) {
  await Promise.allSettled([
    checkCredentialExpiry(userId),
    checkIncompleteProfile(userId),
    // "Finish your credentials" after the first-login wizard — one live
    // reminder, gone once the key ones are on file or it is dismissed.
    require('./credential-reminder').syncNotification(pool, userId),
    checkOutlookTokenExpiry(userId),
    checkCalendarConflicts(userId),
    checkLongTravelTrips(userId),
    checkMissingAddresses(userId),
    checkUnsyncedOutlookEvents(userId),
    checkCpdHoursProgress(userId),
    checkDormantCaseEscalation(userId, role),
    checkFailedWritebacks(userId),
    checkRuralTrips(userId),
    checkCaseNoteReminders(userId),
    checkClientMissingInfo(userId, role),
    ...(role === 'owner' ? [checkBillingReadiness(userId)] : []),
    ...(role === 'owner' || role === 'admin' ? [checkIncompleteTeamProfiles(userId)] : []),
  ]);
}

// ─────────────────────────────────────────────────────────────
//  EPHEMERAL CHECKS (generated fresh, not persisted)
// ─────────────────────────────────────────────────────────────
async function buildEphemeralNotifications(userId, role) {
  const results = [];

  // Daily schedule summary
  try {
    const today = await pool.query(
      `SELECT COUNT(*) AS cnt, MIN(start_time) AS first_start, MAX(end_time) AS last_end
       FROM events
       WHERE user_id = $1 AND is_deleted IS NOT TRUE
         AND DATE(start_time AT TIME ZONE 'Australia/Perth') = CURRENT_DATE AT TIME ZONE 'Australia/Perth'
         AND event_type = 'therapy'`,
      [userId]
    );
    const row = today.rows[0];
    const cnt = parseInt(row?.cnt || 0);
    if (cnt > 0) {
      const firstTime = row.first_start ? new Date(row.first_start).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', timeZone: 'Australia/Perth' }) : '';
      results.push({
        id: 'ephemeral-daily-schedule',
        type: 'daily_schedule',
        severity: 'info',
        title: `Today: ${cnt} appointment${cnt > 1 ? 's' : ''}`,
        message: `First appointment at ${firstTime}. Open Calendar for your full day view.`,
        status: 'unread',
        relatedEntityType: 'calendar',
        createdAt: new Date().toISOString(),
      });
    }
  } catch (e) {}

  // Weekly workload summary (show on Mondays or if requested)
  try {
    const dow = new Date().getDay(); // 1 = Monday
    if (dow === 1) {
      const week = await pool.query(
        `SELECT COUNT(*) AS sessions,
                COALESCE(SUM(EXTRACT(EPOCH FROM (end_time - start_time))/3600), 0)::numeric(5,1) AS hours,
                COALESCE(SUM(travel_time_minutes), 0) AS travel_min
         FROM events
         WHERE user_id = $1 AND is_deleted IS NOT TRUE
           AND event_type = 'therapy'
           AND start_time >= DATE_TRUNC('week', NOW() - INTERVAL '7 days')
           AND start_time < DATE_TRUNC('week', NOW())`,
        [userId]
      );
      const r = week.rows[0];
      const sessions = parseInt(r?.sessions || 0);
      const hours    = parseFloat(r?.hours || 0);
      const travelKm = Math.round((parseInt(r?.travel_min || 0) / 60) * 65); // rough 65 km/h average
      if (sessions > 0) {
        results.push({
          id: 'ephemeral-weekly-summary',
          type: 'weekly_summary',
          severity: 'info',
          title: `Last week: ${sessions} sessions, ${hours}h`,
          message: `Approximately ${travelKm} km travelled. Open Travel Logbook for detailed records.`,
          status: 'unread',
          relatedEntityType: 'logbook',
          createdAt: new Date().toISOString(),
        });
      }
    }
  } catch (e) {}

  return results;
}

// ─────────────────────────────────────────────────────────────
//  CHECK 1: CREDENTIAL EXPIRY (90 / 30 / 14 / 7 days)
// ─────────────────────────────────────────────────────────────
async function checkCredentialExpiry(userId) {
  const rows = await pool.query(
    `SELECT credential_name, expiry_date, credential_type
     FROM credentials
     WHERE user_id = $1 AND status = 'active' AND expiry_date IS NOT NULL
       AND expiry_date BETWEEN NOW() AND NOW() + INTERVAL '90 days'
     ORDER BY expiry_date ASC`,
    [userId]
  );

  for (const c of rows.rows) {
    const daysLeft = Math.ceil((new Date(c.expiry_date) - new Date()) / 86400000);
    const severity = daysLeft <= 7 ? 'error' : daysLeft <= 14 ? 'warning' : daysLeft <= 30 ? 'warning' : 'info';
    const urgency  = daysLeft <= 7 ? 'URGENT: ' : '';
    await storeNotification(userId, {
      type: `cred_expiry_${c.credential_name.replace(/\s+/g,'_').toLowerCase()}`,
      title: `${urgency}${c.credential_name} expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
      message: `Renew your ${c.credential_name} before ${new Date(c.expiry_date).toLocaleDateString('en-AU')} to avoid scheduling restrictions.`,
      severity,
      relatedEntity: 'profile',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 2: INCOMPLETE PROFILE (own — no base location)
// ─────────────────────────────────────────────────────────────
async function checkIncompleteProfile(userId) {
  // Authoritative source for an employee's base work location is
  // users.default_work_location (JSONB, written by onboarding and
  // My Profile → Work Locations). therapist_profiles has no base_location
  // column — the previous query threw on every run and the check never fired.
  const res = await pool.query(
    `SELECT default_work_location FROM users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const loc = res.rows[0]?.default_work_location;
  const hasBase = loc && typeof loc === 'object' && Object.keys(loc).length > 0;
  if (!hasBase) {
    await storeNotification(userId, {
      type: 'profile_missing_base_location',
      title: 'Base work location not set',
      message: 'Travel time cannot be calculated without a base location. Go to My Profile → Work Locations to add it.',
      severity: 'warning',
      relatedEntity: 'profile',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 3: OUTLOOK TOKEN EXPIRY (warn 48 h before)
// ─────────────────────────────────────────────────────────────
async function checkOutlookTokenExpiry(userId) {
  // Stage 2 fix: the ACCESS token expires hourly and is auto-refreshed by the
  // poller, so warning on token_expires_at fired a false "expires in 1 hours"
  // alarm for every connected user every day — training people to ignore the
  // one alert that matters. What actually matters is that the sync has
  // STOPPED MOVING (revoked refresh token, throttling, poller death), so
  // warn only when the delta sync is stalled.
  const res = await pool.query(
    `SELECT u.access_token, d.last_synced_at
       FROM users u
       LEFT JOIN outlook_delta_state d ON d.user_id = u.id
      WHERE u.id = $1 LIMIT 1`,
    [userId]
  );
  if (!res.rows.length) return;
  const { access_token, last_synced_at } = res.rows[0];
  if (!access_token || !last_synced_at) return; // not connected / first sync pending
  const hoursSince = (Date.now() - new Date(last_synced_at)) / 3600000;
  if (hoursSince > 24) {
    await storeNotification(userId, {
      type: 'outlook_sync_stalled',
      title: 'Outlook sync appears to have stopped',
      message: `Your calendar last synced ${Math.round(hoursSince)} hours ago. Go to Settings → Integrations and reconnect Outlook, or contact the practice owner.`,
      severity: 'error',
      relatedEntity: 'integration',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 4: CALENDAR CONFLICTS (overlapping therapy events)
// ─────────────────────────────────────────────────────────────
async function checkCalendarConflicts(userId) {
  // Find pairs of therapy events that overlap within the next 14 days
  const res = await pool.query(
    `SELECT a.title AS a_title, b.title AS b_title,
            a.start_time AS a_start, b.start_time AS b_start
     FROM events a
     JOIN events b ON a.user_id = b.user_id
       AND a.id < b.id
       AND a.event_type = 'therapy' AND b.event_type = 'therapy'
       AND a.is_deleted IS NOT TRUE AND b.is_deleted IS NOT TRUE
       AND a.status != 'cancelled' AND b.status != 'cancelled'
       AND a.start_time < b.end_time AND a.end_time > b.start_time
       AND a.start_time >= NOW()
       AND a.start_time <= NOW() + INTERVAL '14 days'
     WHERE a.user_id = $1
     LIMIT 5`,
    [userId]
  );

  if (res.rows.length > 0) {
    const cnt = res.rows.length;
    const ex  = res.rows[0];
    const dateStr = new Date(ex.a_start).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Australia/Perth' });
    await storeNotification(userId, {
      type: 'calendar_conflict',
      title: `${cnt} scheduling conflict${cnt > 1 ? 's' : ''} detected`,
      message: `Overlapping appointments found — e.g. "${ex.a_title}" and "${ex.b_title}" on ${dateStr}. Review your calendar to resolve.`,
      severity: 'error',
      relatedEntity: 'calendar',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 5: LONG TRAVEL TRIPS (> 45 min by default)
// ─────────────────────────────────────────────────────────────
async function checkLongTravelTrips(userId) {
  // Get user's threshold from settings (default 45 min)
  let threshold = 45;
  try {
    const stg = await pool.query(`SELECT settings FROM user_settings WHERE user_id = $1`, [userId]);
    threshold = stg.rows[0]?.settings?.travelWarnThresholdMin || 45;
  } catch (e) {}

  if (!threshold || threshold === 0) return; // user disabled warning

  const res = await pool.query(
    `SELECT title, start_time, travel_time_minutes
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND travel_time_minutes > $2
       AND start_time BETWEEN NOW() AND NOW() + INTERVAL '7 days'
     ORDER BY travel_time_minutes DESC LIMIT 3`,
    [userId, threshold]
  );

  if (res.rows.length > 0) {
    const worst = res.rows[0];
    const dateStr = new Date(worst.start_time).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Australia/Perth' });
    await storeNotification(userId, {
      type: 'long_travel_warning',
      title: `Long travel detected: ${worst.travel_time_minutes} min to "${worst.title}"`,
      message: `${res.rows.length} upcoming appointment${res.rows.length > 1 ? 's' : ''} require${res.rows.length === 1 ? 's' : ''} travel over ${threshold} min. Next: ${dateStr}.`,
      severity: 'warning',
      relatedEntity: 'calendar',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 6: MISSING ADDRESSES on upcoming appointments
// ─────────────────────────────────────────────────────────────
async function checkMissingAddresses(userId) {
  // Events in the next 7 days with no location and no travel time (indicating unresolved address)
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND event_type = 'therapy'
       AND (location IS NULL OR location = '' OR location = 'unknown')
       AND start_time BETWEEN NOW() AND NOW() + INTERVAL '7 days'`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'missing_address_upcoming',
      title: `${cnt} upcoming appointment${cnt > 1 ? 's' : ''} missing address`,
      message: `Travel time cannot be calculated for ${cnt} appointment${cnt > 1 ? 's' : ''} in the next 7 days. Open each appointment to add a location.`,
      severity: cnt >= 3 ? 'error' : 'warning',
      relatedEntity: 'calendar',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 7: UNSYNCED OUTLOOK EVENTS
// ─────────────────────────────────────────────────────────────
async function checkUnsyncedOutlookEvents(userId) {
  // Therapy events that came from Outlook but have no Splose ID — may be entered directly in Outlook
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND source = 'outlook'
       AND (splose_id IS NULL OR splose_id = '')
       AND event_type = 'therapy'
       AND start_time >= NOW() - INTERVAL '14 days'`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'unsynced_outlook_events',
      title: `${cnt} Outlook appointment${cnt > 1 ? 's' : ''} not in Splose`,
      message: `${cnt} calendar event${cnt > 1 ? 's' : ''} from Outlook ${cnt > 1 ? 'have' : 'has'} no matching Splose record. Check your Splose appointments are complete.`,
      severity: 'warning',
      relatedEntity: 'calendar',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 8: CPD HOURS PROGRESS
// ─────────────────────────────────────────────────────────────
async function checkCpdHoursProgress(userId) {
  const currentYear = new Date().getFullYear();
  const CPD_TARGET  = 30; // OT Australia standard

  const res = await pool.query(
    `SELECT COALESCE(SUM(hours), 0)::numeric(5,1) AS total_hours
     FROM cpd_activities
     WHERE user_id = $1
       AND EXTRACT(YEAR FROM COALESCE(completed_date, created_at)) = $2`,
    [userId, currentYear]
  );

  const hoursLogged = parseFloat(res.rows[0]?.total_hours || 0);
  const hoursNeeded = CPD_TARGET - hoursLogged;
  const dayOfYear   = Math.floor((Date.now() - new Date(currentYear, 0, 0)) / 86400000);
  const yearProgress = dayOfYear / 365;

  // Alert if significantly behind pace
  const expectedHours = CPD_TARGET * yearProgress;
  const deficit = expectedHours - hoursLogged;

  if (hoursLogged < CPD_TARGET) {
    if (deficit >= 10 || (yearProgress > 0.75 && hoursNeeded > 5)) {
      await storeNotification(userId, {
        type: 'cpd_hours_behind',
        title: `CPD hours: ${hoursLogged}/${CPD_TARGET}h logged this year`,
        message: hoursNeeded > 0
          ? `You need ${hoursNeeded.toFixed(1)} more hours to meet your ${CPD_TARGET}h annual CPD target. Log activities in My Profile → CPD.`
          : `Great work — you've met your ${CPD_TARGET}h CPD target for ${currentYear}!`,
        severity: deficit >= 10 ? 'warning' : 'info',
        relatedEntity: 'profile',
      });
    }
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 9: DORMANT CASE ESCALATION
// ─────────────────────────────────────────────────────────────
async function checkDormantCaseEscalation(userId, role) {
  if (role !== 'admin' && role !== 'owner') return;
  // Clients with therapy events but none in the last 6 weeks
  const res = await pool.query(
    `SELECT client_name, MAX(start_time) AS last_seen
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND event_type = 'therapy'
       AND client_name IS NOT NULL AND client_name != ''
     GROUP BY client_name
     HAVING MAX(start_time) < NOW() - INTERVAL '42 days'
     ORDER BY last_seen ASC
     LIMIT 10`,
    [userId]
  );

  const cnt = res.rows.length;
  if (cnt > 0) {
    const oldest = res.rows[0];
    const weeksAgo = Math.floor((Date.now() - new Date(oldest.last_seen)) / (86400000 * 7));
    await storeNotification(userId, {
      type: 'dormant_case_escalation',
      title: `${cnt} client${cnt > 1 ? 's' : ''} inactive for 6+ weeks`,
      message: `"${oldest.client_name}" last seen ${weeksAgo} weeks ago. Review dormant cases to plan follow-up or discharge.`,
      severity: 'warning',
      relatedEntity: 'dormant',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 10: FAILED OUTLOOK WRITE-BACKS
// ─────────────────────────────────────────────────────────────
async function checkFailedWritebacks(userId) {
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest
     FROM sync_log sl
     JOIN events e ON e.id = sl.event_id
     WHERE e.user_id = $1
       AND sl.status = 'failed'
       AND sl.target = 'outlook'
       AND sl.created_at > NOW() - INTERVAL '24 hours'`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'outlook_writeback_failed',
      title: `${cnt} Outlook write-back${cnt > 1 ? 's' : ''} failed`,
      message: `${cnt} calendar update${cnt > 1 ? 's' : ''} could not be written to Outlook in the last 24 hours. Check Settings → Integrations or reconnect your account.`,
      severity: 'error',
      relatedEntity: 'integration',
      actionPayload: { action: 'reconnect_outlook', path: '/api/auth/outlook' },
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 11: RURAL TRIPS (>90 min single trip)
// ─────────────────────────────────────────────────────────────
async function checkRuralTrips(userId) {
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt, MAX(travel_time_minutes) AS max_min
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND travel_time_minutes > 90
       AND start_time BETWEEN NOW() AND NOW() + INTERVAL '14 days'`,
    [userId]
  );

  const cnt    = parseInt(res.rows[0]?.cnt || 0);
  const maxMin = parseInt(res.rows[0]?.max_min || 0);
  if (cnt >= 2) {
    await storeNotification(userId, {
      type: 'rural_trip_planning',
      title: `${cnt} rural trips upcoming (up to ${maxMin} min travel)`,
      message: `You have ${cnt} trips over 90 minutes in the next 2 weeks. Consider clustering clients by region to reduce total travel. Check Travel & Flights for planning options.`,
      severity: 'info',
      relatedEntity: 'travel',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 12: CASE NOTE REMINDERS
// ─────────────────────────────────────────────────────────────
async function checkCaseNoteReminders(userId) {
  // Therapy events completed in the last 48 hours with a Splose ID but flagged as needing notes
  // We use custom_metadata->>'case_note_status' = 'pending' as a marker set by the app
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND event_type = 'therapy'
       AND end_time < NOW()
       AND end_time > NOW() - INTERVAL '48 hours'
       AND splose_id IS NOT NULL
       AND (custom_metadata->>'case_note_status' = 'pending'
            OR custom_metadata->>'case_note_status' IS NULL)`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'case_note_reminder',
      title: `${cnt} session${cnt > 1 ? 's' : ''} may need case notes`,
      message: `${cnt} appointment${cnt > 1 ? 's' : ''} completed in the last 48 hours. Check Splose to ensure case notes are recorded.`,
      severity: 'warning',
      relatedEntity: 'calendar',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 13: CLIENT MISSING KEY INFORMATION
// ─────────────────────────────────────────────────────────────
async function checkClientMissingInfo(userId, role) {
  // Only Admin/Owner can see cross-client data
  if (role !== 'admin' && role !== 'owner') return;

  const res = await pool.query(
    `SELECT COUNT(DISTINCT client_name) AS cnt
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND event_type = 'therapy'
       AND client_name IS NOT NULL AND client_name != ''
       AND (location IS NULL OR location = '' OR location = 'unknown')
       AND start_time >= NOW() - INTERVAL '30 days'`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'client_missing_address',
      title: `${cnt} client${cnt > 1 ? 's' : ''} missing address`,
      message: `${cnt} active client${cnt > 1 ? 's have' : ' has'} no resolvable address in recent appointments. Update location details to enable travel calculation.`,
      severity: 'warning',
      relatedEntity: 'contacts',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 14: BILLING READINESS (Owner only)
// ─────────────────────────────────────────────────────────────
async function checkBillingReadiness(userId) {
  // Completed therapy events in the last 30 days that have a Splose ID but
  // no record of billing (using sync_status as proxy: 'pending' = not fully processed)
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt
     FROM events
     WHERE user_id = $1 AND is_deleted IS NOT TRUE
       AND event_type = 'therapy'
       AND status = 'confirmed'
       AND end_time BETWEEN NOW() - INTERVAL '30 days' AND NOW()
       AND splose_id IS NOT NULL
       AND sync_status = 'pending'`,
    [userId]
  );

  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'billing_readiness',
      title: `${cnt} completed session${cnt > 1 ? 's' : ''} may need billing review`,
      message: `${cnt} therapy session${cnt > 1 ? 's' : ''} from the last 30 days appear unprocessed. Review in Splose billing or the Billing tab to confirm claims.`,
      severity: 'warning',
      relatedEntity: 'billing',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  CHECK 15: INCOMPLETE TEAM PROFILES (Admin/Owner)
// ─────────────────────────────────────────────────────────────
async function checkIncompleteTeamProfiles(userId) {
  const res = await pool.query(
    `SELECT COUNT(*) AS cnt FROM users WHERE profile_completed = false`
  );
  const cnt = parseInt(res.rows[0]?.cnt || 0);
  if (cnt > 0) {
    await storeNotification(userId, {
      type: 'team_profiles_incomplete',
      title: `${cnt} team member${cnt > 1 ? 's' : ''} with incomplete profile`,
      message: `Incomplete profiles affect travel calculation accuracy. Remind staff to complete their profile including base work location.`,
      severity: 'warning',
      relatedEntity: 'profile',
    });
  }
}

// ─────────────────────────────────────────────────────────────
//  PATCH notification status
// ─────────────────────────────────────────────────────────────
router.patch('/api/notifications/:id', requireAuth, async (req, res) => {
  const { id }     = req.params;
  const { status } = req.body;
  const userId     = req.user?.id || req.session.userId;

  if (!['read', 'dismissed'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status. Use "read" or "dismissed".' });
  }

  // Ephemeral notifications (prefixed with 'ephemeral-' or 'sys-') aren't in the DB
  if (!/^\d+$/.test(id)) {
    return res.json({ ok: true, note: 'ephemeral' });
  }

  try {
    await pool.query(
      `UPDATE user_notifications SET status = $1 WHERE id = $2 AND user_id = $3`,
      [status, parseInt(id, 10), userId]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update notification' });
  }
});

// ─────────────────────────────────────────────────────────────
//  POST mark-all-read
// ─────────────────────────────────────────────────────────────
router.post('/api/notifications/mark-all-read', requireAuth, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  try {
    await pool.query(
      `UPDATE user_notifications SET status = 'read'
       WHERE user_id = $1 AND status = 'unread'`,
      [userId]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update notifications' });
  }
});

// ─────────────────────────────────────────────────────────────
//  EXPORT helper for other route files to store notifications
// ─────────────────────────────────────────────────────────────
module.exports.storeNotification = storeNotification;

// ─────────────────────────────────────────────────────────────
//  SETTINGS — GET
// ─────────────────────────────────────────────────────────────
const DEFAULT_USER_SETTINGS = {
  // Display
  displayName: '',
  timeFormat: '12',

  // Calendar
  calendarDefaultView: 'week',
  calendarStartHour: 7,
  calendarEndHour: 18,
  weekStartsOn: 1,           // 1=Monday, 0=Sunday
  showWeekends: true,        // full Mon-Sun week (matches Outlook); Settings can hide
  showSploseEvents: true,
  showOutlookEvents: true,
  showTravelBlocks: true,
  showIdleGaps: true,

  // Appointment defaults
  defaultAppointmentDurationMinutes: 60,
  defaultBookingType: 'therapy',

  // Travel
  enableTravelCalculation: true,
  travelWarnThresholdMin: 45,
  travelFromBase: true,
  travelReturnBase: false,

  // Report / billing targets (personal)
  reportPreferences: {
    dailyBillableTargetHours: 5.0,
    weeklyBillableTargetHours: 25.0,
    showDailyReportOnLogin: false,
    showWeeklyReportOnMonday: false,
    includeTravel: true,
    includeIdleGaps: true,
    includeCpdSuggestions: true,
    includeLunchSuggestions: true,
  },

  // Notifications
  notificationPreferences: {
    dailySchedule: true,
    missingLocation: true,
    credentialExpiry: true,
    credWarnDays: 30,
    cpdReminders: true,
    profileIncomplete: true,
    conflicts: true,
    longTravelWarn: true,
    syncFailures: true,
    writebackFailures: true,
    dormantEnabled: true,
    dormantWeekThreshold: 6,
  },
};

router.get('/api/settings', requireAuth, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  const role   = req.user?.role || 'therapist';

  try {
    const userRes = await pool.query(
      `SELECT settings FROM user_settings WHERE user_id = $1`, [userId]
    );
    const userSettings = { ...DEFAULT_USER_SETTINGS, ...(userRes.rows[0]?.settings || {}) };

    let orgSettings = {};
    try {
      const orgRes = await pool.query(`SELECT settings FROM org_settings WHERE org_id = 'opal' LIMIT 1`);
      const full = orgRes.rows[0]?.settings || {};
      orgSettings = role === 'owner' ? full : { kilometreRate: full.kilometreRate || 0.88 };
    } catch (e) {}

    res.json({ settings: userSettings, orgSettings });
  } catch (err) {
    res.json({ settings: DEFAULT_USER_SETTINGS, orgSettings: {} });
  }
});

// ─────────────────────────────────────────────────────────────
//  SETTINGS — PATCH (user)
// ─────────────────────────────────────────────────────────────
// Calendar legend colour choices: lower-cased category name → Outlook preset
// id (preset0–preset24). The whole map is replaced on each save; entries with
// an unknown preset or an oversized name are dropped, a non-object is refused.
const CATEGORY_PRESET_RE = /^preset(?:[0-9]|1[0-9]|2[0-4])$/;
function sanitizeCategoryColours(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const out = {};
  Object.keys(input).slice(0, 60).forEach(name => {
    const key = String(name).trim().toLowerCase();
    const preset = input[name];
    if (!key || key.length > 80 || typeof preset !== 'string' || !CATEGORY_PRESET_RE.test(preset)) return;
    out[key] = preset;
  });
  return out;
}

// Categories the user made with right-click › Categorise › New category
// (7 Dec 2026): [{ name, preset }], at most 40, names unique (any case).
function sanitizeCustomCategories(input) {
  if (!Array.isArray(input)) return null;
  const out = [], seen = new Set();
  for (const c of input.slice(0, 40)) {
    if (!c || typeof c !== 'object') continue;
    const name = String(c.name || '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 60 || seen.has(name.toLowerCase())) continue;
    if (typeof c.preset !== 'string' || !CATEGORY_PRESET_RE.test(c.preset)) continue;
    seen.add(name.toLowerCase());
    out.push({ name, preset: c.preset });
  }
  return out;
}

router.patch('/api/settings', requireAuth, async (req, res) => {
  const userId  = req.user?.id || req.session.userId;
  const allowed = [
    'displayName','timeFormat',
    'calendarDefaultView','calendarStartHour','calendarEndHour',
    'weekStartsOn','showWeekends',
    'showSploseEvents','showOutlookEvents','showTravelBlocks','showIdleGaps',
    'enableTravelCalculation','travelWarnThresholdMin','travelFromBase','travelReturnBase',
    'defaultAppointmentDurationMinutes','defaultBookingType',
    'reportPreferences','notificationPreferences','calendarCategoryColours','calendarCustomCategories',
  ];

  const payload = {};
  allowed.forEach(k => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });
  if (payload.calendarCategoryColours !== undefined) {
    const colours = sanitizeCategoryColours(payload.calendarCategoryColours);
    if (!colours) return res.status(400).json({ error: 'Invalid calendar colours' });
    payload.calendarCategoryColours = colours;
  }
  if (payload.calendarCustomCategories !== undefined) {
    const cats = sanitizeCustomCategories(payload.calendarCustomCategories);
    if (!cats) return res.status(400).json({ error: 'Invalid categories' });
    payload.calendarCustomCategories = cats;
  }

  try {
    // Merge with existing settings (don't blow away keys not in this request)
    await pool.query(
      `INSERT INTO user_settings (user_id, settings, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE
         SET settings   = user_settings.settings || $2,
             updated_at = NOW()`,
      [userId, JSON.stringify(payload)]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('Save user settings error:', err.message);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

// ─────────────────────────────────────────────────────────────
//  SETTINGS — PATCH (organisation, owner only)
// ─────────────────────────────────────────────────────────────
router.patch('/api/settings/organisation', requireAuth, requireRole('owner'), async (req, res) => {
  // businessAddress/Phone/Email/website are the letterhead of generated
  // correspondence (see fca/data-layers.js loadOrganisationSettings). They are
  // owner-only like everything else here, and until an owner sets them the
  // progress-note letter reports them MISSING and refuses to generate rather
  // than inventing a business address.
  const allowed = ['name','kilometreRate','featureFlags','syncSettings','dataRetention',
    'businessAddress','businessPhone','businessEmail','website'];
  const payload = {};
  allowed.forEach(k => { if (req.body[k] !== undefined) payload[k] = req.body[k]; });

  // Always enforce autoFitClients = false
  if (payload.featureFlags) payload.featureFlags.autoFitClients = false;

  try {
    await pool.query(
      `INSERT INTO org_settings (org_id, settings, updated_at)
       VALUES ('opal', $1, NOW())
       ON CONFLICT (org_id) DO UPDATE
         SET settings   = org_settings.settings || $1,
             updated_at = NOW()`,
      [JSON.stringify(payload)]
    );
    // Audit which settings keys changed (new values live in org_settings).
    await require('./database').logAuditEvent({
      actorUserId: req.user.id, action: 'org_settings.changed',
      targetType: 'organisation', targetId: 'opal', ipAddress: req.ip,
      organisationId: req.user.organisation_id,
      metadata: { changedKeys: Object.keys(payload) },
    }).catch(() => {});
    res.json({ ok: true });
  } catch (err) {
    console.error('Save org settings error:', err.message);
    res.status(500).json({ error: 'Failed to save organisation settings' });
  }
});

// ─────────────────────────────────────────────────────────────
//  SETTINGS — GET organisation (full, owner) or public fields
// ─────────────────────────────────────────────────────────────
router.get('/api/settings/organisation', requireAuth, async (req, res) => {
  const role = req.user?.role || 'therapist';
  try {
    const orgRes = await pool.query(`SELECT settings FROM org_settings WHERE org_id = 'opal' LIMIT 1`);
    const full = orgRes.rows[0]?.settings || {};
    const DEFAULT_ORG = { name: 'Opal Therapy', kilometreRate: 0.88,
      featureFlags: { outlookWriteBack: true, dailyWeeklyReports: true, interactiveHelp: true, idleGapSuggestions: true } };
    const merged = { ...DEFAULT_ORG, ...full };
    // Non-owners only see public fields
    if (role !== 'owner') {
      return res.json({ orgSettings: { kilometreRate: merged.kilometreRate } });
    }
    res.json({ orgSettings: merged });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────
//  SETTINGS — Integration status
// ─────────────────────────────────────────────────────────────
router.get('/api/settings/integrations/status', requireAuth, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  const statuses = {};

  // Splose: check if the last sync attempt succeeded (look for recent sync failure notification)
  try {
    const fail = await pool.query(
      `SELECT id FROM user_notifications WHERE user_id = $1 AND type = 'splose_sync_failure'
       AND status != 'dismissed' AND created_at > NOW() - INTERVAL '5 minutes' LIMIT 1`,
      [userId]
    );
    statuses.splose = { connected: fail.rowCount === 0, lastChecked: new Date().toISOString() };
  } catch (e) {
    statuses.splose = { connected: null, error: 'Status unavailable' };
  }
  // Outlook-only mirror: whether Splose still feeds the calendar (legacy
  // coupling, env-gated) or serves patient/client data only (the default).
  statuses.splose.calendarSyncEnabled = require('./feature-flags').isSploseCalendarSyncEnabled();

  // Outlook: check if user has a non-expired OAuth token
  try {
    const userRow = await pool.query(
      `SELECT access_token, token_expires_at, email, outlook_connected_email FROM users WHERE id = $1`, [userId]
    );
    const u = userRow.rows[0];
    const hasToken = !!(u && u.access_token);
    const expired = hasToken && u.token_expires_at && new Date(u.token_expires_at) < new Date();
    statuses.outlook = {
      connected: hasToken && !expired,
      expired: expired,
      // The connected MAILBOX — may legitimately differ from the portal
      // email (shared/admin mailboxes). Falls back to the portal email for
      // pre-migration rows.
      email: u?.outlook_connected_email || u?.email || null,
      lastChecked: new Date().toISOString(),
    };
  } catch (e) {
    statuses.outlook = { connected: null, error: 'Status unavailable' };
  }

  // Google Maps: check if key is configured (env var)
  const gmapsKey = process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_API_KEY || '';
  statuses.googleMaps = { connected: gmapsKey.length > 10, lastChecked: new Date().toISOString() };

  res.json({ statuses });
});

// ─────────────────────────────────────────────────────────────
//  AUTH — Change password
// ─────────────────────────────────────────────────────────────
/**
 * Per-user rate limit for the password-change endpoint.
 *
 * The endpoint takes the CURRENT password, which makes it an oracle: without a
 * limit, a session borrowed for ten seconds could be used to confirm a guessed
 * password at machine speed. Hand-rolled in-memory, matching the login limiter
 * in auth.js — the deployment is a single App Service instance and adding a
 * store dependency for this would buy nothing.
 */
const PW_WINDOW_MS = 15 * 60 * 1000;
const PW_MAX_ATTEMPTS = 8;
const _pwAttempts = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of _pwAttempts) {
    if (entry.resetAt <= now) _pwAttempts.delete(key);
  }
}, 10 * 60 * 1000).unref();

function passwordChangeRateLimit(req, res, next) {
  const key = req.user?.id || req.session?.userId || req.ip;
  const now = Date.now();
  const entry = _pwAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    _pwAttempts.set(key, { count: 1, resetAt: now + PW_WINDOW_MS });
    return next();
  }
  entry.count += 1;
  if (entry.count > PW_MAX_ATTEMPTS) {
    const mins = Math.ceil((entry.resetAt - now) / 60000);
    return res.status(429).json({
      error: `Too many attempts. Please try again in ${mins} minute${mins === 1 ? '' : 's'}.`,
      code: 'rate_limited',
    });
  }
  return next();
}

// ─────────────────────────────────────────────────────────────
//  AUTH — Change password
//
//  Also the exit from the forced-change gate. A temporary password reaches
//  exactly this endpoint and nothing else (see requireAuth in permissions.js),
//  and the UPDATE below is what releases it: the same statement that sets the
//  new hash clears must_change_password and password_is_temporary, so the
//  temporary credential cannot outlive its replacement even by one request.
// ─────────────────────────────────────────────────────────────
router.post('/api/auth/change-password', requireAuth, passwordChangeRateLimit, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  const { currentPassword, newPassword } = req.body || {};

  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Both currentPassword and newPassword are required' });
  }
  // The SAME policy the registration and reset paths enforce. This route
  // previously checked only a length of 8, so "aaaaaaaa" was accepted — which
  // mattered little while every password came from the register form, and
  // matters a great deal now that this is the screen a brand-new employee
  // meets on their first sign-in.
  const { validatePassword } = require('./auth');
  const policyProblem = validatePassword(newPassword);
  if (policyProblem) return res.status(400).json({ error: policyProblem });

  if (currentPassword === newPassword) {
    return res.status(400).json({ error: 'New password must be different from current password' });
  }

  try {
    // bcryptjs is the installed dependency — require('bcrypt') crashed this
    // route with MODULE_NOT_FOUND on every call (handover KNOWN_ISSUES #1).
    const bcrypt = require('bcryptjs');
    const userRow = await pool.query(
      `SELECT password_hash, password_is_temporary, must_change_password
         FROM users WHERE id = $1`, [userId]
    );
    if (!userRow.rows[0]) return res.status(404).json({ error: 'User not found' });
    if (!userRow.rows[0].password_hash) {
      return res.status(400).json({ error: 'This account has no password set. Use the invitation link instead.' });
    }

    const match = await bcrypt.compare(currentPassword, userRow.rows[0].password_hash);
    if (!match) return res.status(400).json({ error: 'Current password is incorrect' });

    const wasTemporary = userRow.rows[0].password_is_temporary === true;
    const newHash = await bcrypt.hash(newPassword, 12);
    await pool.query(
      `UPDATE users
          SET password_hash = $1,
              password_is_temporary = FALSE,
              must_change_password = FALSE,
              temp_password_expires_at = NULL,
              password_changed_at = NOW(),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2`,
      [newHash, userId]
    );

    // Every OTHER session for this user ends. reset-password already does
    // this; change-password did not, which meant a session an attacker had
    // taken survived the very action a user takes to lock them out.
    try {
      await pool.query(
        `DELETE FROM sessions WHERE sess->>'userId' = $1 AND sid <> $2`,
        [String(userId), req.sessionID]
      );
    } catch (sessErr) {
      console.warn('Session cleanup after password change failed:', sessErr.message);
    }
    await require('./two-factor').forgetDevices(userId);

    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: userId, action: 'password.changed',
      targetType: 'user', targetId: userId, ipAddress: req.ip,
      metadata: { replacedTemporary: wasTemporary },
    }).catch(() => {});

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      message: 'Password updated successfully',
      replacedTemporary: wasTemporary,
      // Where the caller should go now that the gate is released. A first-time
      // employee lands on their onboarding rather than a dashboard they have
      // no context for.
      next: wasTemporary ? 'onboarding' : 'portal',
    });
  } catch (err) {
    console.error('Change password error:', err.message);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

/** Test seam, matching auth.js's _resetLoginRateLimit. */
function _resetPasswordChangeRateLimit() { _pwAttempts.clear(); }

// ─────────────────────────────────────────────────────────────
//  SEARCH
// ─────────────────────────────────────────────────────────────
router.get('/api/search', requireAuth, async (req, res) => {
  const q    = (req.query.q || '').trim();
  const role = req.user?.role || 'therapist';
  const uid  = req.user?.id || req.session.userId;

  if (!q || q.length < 2) return res.json({ results: [] });

  const ql = `%${q.toLowerCase()}%`;
  const results = [];

  await Promise.allSettled([
    // Clients (via recent events — patients table may not exist)
    (async () => {
      const qry = role === 'therapist'
        ? `SELECT DISTINCT client_name, client_id
           FROM events
           WHERE user_id = $1 AND client_name IS NOT NULL AND LOWER(client_name) LIKE $2
             AND is_deleted IS NOT TRUE
           ORDER BY client_name LIMIT 6`
        : `SELECT DISTINCT client_name, client_id
           FROM events
           WHERE client_name IS NOT NULL AND LOWER(client_name) LIKE $1
             AND is_deleted IS NOT TRUE
           ORDER BY client_name LIMIT 6`;
      const params = role === 'therapist' ? [uid, ql] : [ql];
      const r = await pool.query(qry, params);
      r.rows.forEach(row => results.push({
        group: 'Clients', icon: '👤',
        title: row.client_name, sub: 'Client',
        tag: 'Client', navigateTo: 'contacts',
      }));
    })(),

    // Appointments / calendar events
    (async () => {
      const qry = role === 'therapist'
        ? `SELECT title, start_time, location FROM events
           WHERE user_id = $1 AND LOWER(title) LIKE $2
             AND is_deleted IS NOT TRUE AND start_time >= NOW() - INTERVAL '30 days'
           ORDER BY ABS(EXTRACT(EPOCH FROM (start_time - NOW())))
           LIMIT 5`
        : `SELECT title, start_time, location FROM events
           WHERE LOWER(title) LIKE $1
             AND is_deleted IS NOT TRUE AND start_time >= NOW() - INTERVAL '30 days'
           ORDER BY ABS(EXTRACT(EPOCH FROM (start_time - NOW())))
           LIMIT 5`;
      const params = role === 'therapist' ? [uid, ql] : [ql];
      const r = await pool.query(qry, params);
      r.rows.forEach(row => results.push({
        group: 'Calendar', icon: '🗓️',
        title: row.title,
        sub: row.start_time ? new Date(row.start_time).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : '',
        tag: 'Event', navigateTo: 'calendar',
      }));
    })(),

    // Credentials
    (async () => {
      const r = await pool.query(
        `SELECT credential_name, credential_type, expiry_date FROM credentials
         WHERE user_id = $1 AND LOWER(credential_name) LIKE $2 LIMIT 4`,
        [uid, ql]
      );
      r.rows.forEach(row => results.push({
        group: 'Credentials', icon: '📜',
        title: row.credential_name,
        sub: row.expiry_date ? `Expires ${new Date(row.expiry_date).toLocaleDateString('en-AU')}` : row.credential_type,
        tag: 'Credential', navigateTo: 'profile',
      }));
    })(),

    // CPD activities
    (async () => {
      const r = await pool.query(
        `SELECT title, provider, completed_date, hours FROM cpd_activities
         WHERE user_id = $1 AND LOWER(title) LIKE $2 LIMIT 4`,
        [uid, ql]
      );
      r.rows.forEach(row => results.push({
        group: 'CPD', icon: '🎓',
        title: row.title,
        sub: [row.provider, row.hours ? row.hours + 'h' : ''].filter(Boolean).join(' · '),
        tag: 'CPD', navigateTo: 'profile',
      }));
    })(),

    // Leave requests
    (async () => {
      const r = await pool.query(
        `SELECT leave_type, start_date, end_date, status FROM leave_requests
         WHERE user_id = $1 AND LOWER(leave_type) LIKE $2 LIMIT 3`,
        [uid, ql]
      );
      r.rows.forEach(row => results.push({
        group: 'Leave', icon: '🏖️',
        title: row.leave_type + ' Leave',
        sub: `${new Date(row.start_date).toLocaleDateString('en-AU')} · ${row.status}`,
        tag: 'Leave', navigateTo: 'profile',
      }));
    })(),
  ]);

  // Settings sections
  const settingsSections = [
    { label: 'My Settings', desc: 'Personal preferences', section: 'my-settings' },
    { label: 'Calendar Settings', desc: 'View, hours, event visibility', section: 'calendar-settings' },
    { label: 'Travel Settings', desc: 'Km rate, calculation options', section: 'travel-settings' },
    { label: 'Notification Settings', desc: 'Alerts and reminders', section: 'notif-settings' },
    { label: 'Integrations', desc: 'Splose, Outlook, Google Maps', section: 'integration-settings' },
    { label: 'Security', desc: 'Password, sessions, MFA', section: 'security-settings' },
  ];
  if (role === 'owner') {
    settingsSections.push({ label: 'Business Settings', desc: 'Org config, feature flags', section: 'business-settings' });
    settingsSections.push({ label: 'Users & Roles', desc: 'Manage team members', section: 'user-management' });
  }
  settingsSections.forEach(s => {
    if (s.label.toLowerCase().includes(q.toLowerCase()) || s.desc.toLowerCase().includes(q.toLowerCase())) {
      results.push({ group: 'Settings', icon: '⚙️', title: s.label, sub: s.desc, tag: 'Settings', navigateTo: 'settings', settingsSection: s.section });
    }
  });

  // Navigation shortcuts
  const navItems = [
    { label: 'My Profile', tab: 'profile', icon: '👤', desc: 'Leave, CPD, credentials' },
    { label: 'Smart Booking', tab: 'book', icon: '📅', desc: 'Create a new appointment' },
    { label: 'Calendar', tab: 'calendar', icon: '🗓️', desc: 'View your schedule' },
    { label: 'Contacts', tab: 'contacts', icon: '📋', desc: 'Clients and referrers' },
    { label: 'Activity', tab: 'activity', icon: '📊', desc: 'Session activity log' },
    { label: 'NDIS Cases', tab: 'ndis', icon: '📁', desc: 'NDIS case management' },
    { label: 'Dormant Cases', tab: 'dormant', icon: '⚠️', desc: 'Inactive clients' },
    { label: 'Travel Logbook', tab: 'logbook', icon: '🚗', desc: 'ATO travel records' },
    { label: 'Settings', tab: 'settings', icon: '⚙️', desc: 'App preferences and integrations' },
    ...(role !== 'therapist' ? [{ label: 'Billing', tab: 'billing', icon: '💳', desc: 'Invoices and payments' }] : []),
  ];
  navItems.forEach(n => {
    if (n.label.toLowerCase().includes(q.toLowerCase()) || n.desc.toLowerCase().includes(q.toLowerCase())) {
      results.push({ group: 'Navigation', icon: n.icon, title: n.label, sub: n.desc, tag: 'Page', navigateTo: n.tab });
    }
  });

  res.json({ results });
});

// ─────────────────────────────────────────────────────────────
//  USERS LIST (Owner only)
// ─────────────────────────────────────────────────────────────
router.get('/api/users', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, email, role, display_name, profile_completed, created_at
       FROM users ORDER BY created_at ASC`
    );
    res.json({ users: result.rows });
  } catch (err) {
    console.error('Users list error:', err.message);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

// ─────────────────────────────────────────────────────────────
//  FORCE SYNC endpoint (referenced by Settings page)
// ─────────────────────────────────────────────────────────────
router.post('/api/sync/force', requireAuth, requireRole('owner', 'admin'), async (req, res) => {
  // Settings → "Sync now". Awaits a REAL delta-sync pass and returns its
  // stats (previously this fire-and-forgot an import that server.js did not
  // export, i.e. it always reported success while doing nothing).
  //
  // The runner is resolved from app settings first so tests can inject a stub
  // without loading server.js (which starts timers and listens on a port).
  try {
    const runner = req.app.get('forceSyncRunner')
      || (() => { const s = require('./server'); return s.runDeltaSyncForAllUsers; })();

    if (typeof runner !== 'function') {
      return res.status(503).json({ ok: false, error: 'Sync runner unavailable' });
    }

    const stats = await runner({ manual: true });

    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: req.user.id, action: 'sync.manual_triggered',
      targetType: 'sync', targetId: 'outlook_delta', ipAddress: req.ip,
      metadata: stats || null,
    }).catch(() => {});

    res.json({
      ok: true,
      started: true,
      completed: true,
      usersProcessed: stats?.usersProcessed ?? 0,
      eventsCreatedOrUpdated: stats?.upserted ?? 0,
      eventsCancelled: stats?.cancelled ?? 0,
      eventsDeleted: stats?.removed ?? 0,
      deletionsBlockedBySafety: stats?.blockedDeletions ?? 0,
      warnings: stats?.warnings ?? [],
      errors: stats?.errors ?? [],
    });
  } catch (err) {
    console.error('Force sync error:', err.message);
    res.status(500).json({ ok: false, error: 'Sync failed', details: err.message });
  }
});

// ─────────────────────────────────────────────────────────────
//  SUPPORT — Bug report
// ─────────────────────────────────────────────────────────────
router.post('/api/support/bug-report', requireAuth, async (req, res) => {
  const userId = req.user?.id || req.session.userId;
  const { message } = req.body || {};

  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'Message is required' });
  }

  try {
    // Store as a persistent notification so it's visible in the admin panel
    await storeNotification(userId, {
      type:     `bug_report_${Date.now()}`, // unique key so multiple reports are stored
      title:    'Bug report submitted',
      message:  message.trim().slice(0, 1000),
      severity: 'info',
      relatedEntity: 'support',
    });

    // Also write to console so it appears in backend logs
    const userRow = await pool.query(`SELECT email FROM users WHERE id = $1`, [userId]);
    const email = userRow.rows[0]?.email || userId;
    console.log(`🐛 Bug report from ${email}: ${message.trim()}`);

    res.json({ ok: true });
  } catch (err) {
    console.error('Bug report error:', err.message);
    res.status(500).json({ error: 'Failed to submit bug report' });
  }
});

// ─────────────────────────────────────────────────────────────
//  APP INFO — version + environment
// ─────────────────────────────────────────────────────────────
let _pkgVersion = null;
function getAppVersion() {
  if (_pkgVersion) return _pkgVersion;
  try {
    const pkg = require('./package.json');
    _pkgVersion = pkg.version || '1.0.0';
  } catch (_) {
    _pkgVersion = '1.0.0';
  }
  return _pkgVersion;
}

router.get('/api/app-info', requireAuth, (req, res) => {
  const env = process.env.NODE_ENV || 'development';
  const version = getAppVersion();
  res.json({
    version,
    label: `v${version} (Opal Therapy)`,
    environment: env.charAt(0).toUpperCase() + env.slice(1),
  });
});

// ═══════════════════════════════════════════════════════════════════════════
//  ADMIN USER MANAGEMENT
//  Owner-only routes to list, approve, role-change, suspend, and activate users.
// ═══════════════════════════════════════════════════════════════════════════

const emailSvcAdmin = require('./email');

// Every owner account action takes a user UUID. A malformed id is the
// caller's mistake, answered as a 404 here — not a 500 from Postgres's uuid
// cast (audit ACCOUNTS-6). Runs after requireAuth/requireRole so an
// anonymous or non-owner caller still gets 401/403 first.
const ADMIN_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
//
// The id is then canonicalised to lower case (audit ACCOUNTS-R1-1). Postgres
// matches a uuid in any case, but the handlers' self-checks
// (`id === req.user.id`), ownerGuardedUpdate's last-owner test and the
// session purge compare strings — an UPPER-CASE copy of the caller's own id
// used to slip past all three and let a sole owner remove herself.
function requireUserIdParam(req, res, next) {
  if (!ADMIN_UUID_RE.test(String(req.params.id || ''))) {
    return res.status(404).json({ error: 'User not found' });
  }
  req.params.id = String(req.params.id).toLowerCase();
  next();
}

/**
 * GET /api/admin/users
 * Returns all users with rich status info. Owner-only.
 */
router.get('/api/admin/users', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.name, u.display_name, u.role, u.role_title,
              u.account_status, u.email_verified, u.is_active,
              u.profile_completed, u.onboarding_step,
              u.default_work_location, u.work_location_schedule,
              u.approved_at, u.suspended_at,
              u.last_login_at, u.created_at,
              approver.display_name AS approved_by_name,
              (u.access_token IS NOT NULL AND u.access_token != '') AS has_outlook,
              (u.microsoft_id IS NOT NULL) AS has_mailbox_claim,
              u.outlook_connected_email
         FROM users u
         LEFT JOIN users approver ON approver.id = u.approved_by_user_id
        ORDER BY u.created_at DESC`
    );
    // Enrich each user with completeness flags
    const users = rows.map(u => ({
      id:               u.id,
      email:            u.email,
      name:             u.name || u.display_name || u.email.split('@')[0],
      displayName:      u.display_name,
      role:             u.role,
      roleTitle:        u.role_title,
      accountStatus:    u.account_status || 'active',
      emailVerified:    !!u.email_verified,
      isActive:         !!u.is_active,
      profileCompleted: !!u.profile_completed,
      onboardingStep:   u.onboarding_step,
      hasOutlook:       !!u.has_outlook,
      hasMailboxClaim:  !!u.has_mailbox_claim,
      outlookConnectedEmail: u.outlook_connected_email || null,
      hasWorkLocation:  !!(u.default_work_location || u.work_location_schedule),
      approvedAt:       u.approved_at,
      approvedBy:       u.approved_by_name,
      suspendedAt:      u.suspended_at,
      lastLoginAt:      u.last_login_at,
      createdAt:        u.created_at,
    }));
    res.json({ users });
  } catch (err) {
    console.error('GET /api/admin/users error:', err);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

/**
 * A manual onboarding whose invitation is on hold: its account is changed only
 * by approving the invitation or cancelling the onboarding. Restoring or
 * re-roling it here would switch the account on without the approval.
 */
async function refuseIfInviteHeld(req, res, next) {
  try {
    const held = await require('./onboarding-manual').heldForUser(req.params.id, req.user.organisation_id);
    if (!held) return next();
    return res.status(409).json({
      error: 'This person\'s invitation is on hold. Approve and send it here, or cancel their onboarding in the Onboarding tab.',
      code: 'invite_on_hold',
    });
  } catch (err) {
    console.error('invitation hold check failed:', err.message);
    return res.status(500).json({ error: 'Could not check this account. Nothing was changed.' });
  }
}

/**
 * PATCH /api/admin/users/:id/approve
 * Approve a pending_approval account and make it active. Owner-only.
 */
router.patch('/api/admin/users/:id/approve', requireAuth, requireRole('owner'), requireUserIdParam, async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `UPDATE users SET account_status = 'active', approved_by_user_id = $1, approved_at = NOW(),
                        is_active = TRUE, updated_at = NOW()
         WHERE id = $2 AND account_status = 'pending_approval'
           AND organisation_id IS NOT DISTINCT FROM $3
         RETURNING id, email, name, display_name, role`,
      [req.user.id, id, req.user.organisation_id || null]
    );
    if (!rows[0]) {
      // pending_verification is deliberately NOT approvable (audit H-1):
      // approving it skipped the only proof that the person who registered
      // holds the mailbox — someone else could have registered that address.
      const cur = await pool.query(
        'SELECT account_status FROM users WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2',
        [id, req.user.organisation_id || null]).catch(() => ({ rows: [] }));
      if (cur.rows[0]?.account_status === 'pending_verification') {
        return res.status(409).json({
          error: 'This account is waiting for its owner to verify their email address. It can be approved once they have clicked the link in the verification email.',
          code: 'pending_verification',
        });
      }
      return res.status(404).json({ error: 'User not found or already active' });
    }

    // (Was pool.logAuditEvent?.call(...) — pool has no such method, so the
    //  optional chain silently skipped approval auditing entirely.)
    const dbModApprove = require('./database');
    await dbModApprove.logAuditEvent({
      actorUserId: req.user.id, action: 'account.approved', targetType: 'user', targetId: id,
      ipAddress: req.ip, metadata: { newStatus: 'active' },
    }).catch(() => {});

    // Notify the user their account is approved
    emailSvcAdmin.sendAccountApprovedEmail({
      toEmail: rows[0].email,
      name:    rows[0].display_name || rows[0].name,
      role:    rows[0].role,
    }).catch(() => {});

    console.log(`✅ Account approved: ${rows[0].email} by ${req.user.email}`);
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error('PATCH approve error:', err);
    res.status(500).json({ error: 'Failed to approve account' });
  }
});

/**
 * GET /api/admin/people
 * Owner: ONE row per person for Settings → Users & Roles — every account in
 * this organisation plus every invite that has not become an account yet.
 * Carries what the Owner needs to finish setting someone up (role, status,
 * therapist profile, Splose practitioner, Outlook mailbox, pending invite).
 * Never tokens, never invite tokens. Org-scoped — unlike the older
 * /api/admin/users and /api/admin/team-setup views this one only shows the
 * caller's own organisation.
 */
router.get('/api/admin/people', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const orgId = req.user.organisation_id || null;
    const [users, invites, holds] = await Promise.all([
      pool.query(`
        SELECT u.id, u.email, u.name, u.display_name, u.role, u.role_title,
               u.account_status, u.email_verified, u.is_active,
               u.profile_completed, u.last_login_at, u.created_at,
               u.activated_from_onboarding_at, u.employment_type,
               (SELECT COUNT(*)::int FROM timesheets t WHERE t.user_id = u.id AND t.status = 'pending') AS pending_timesheets,
               (u.access_token IS NOT NULL AND u.access_token <> '') AS outlook_connected,
               u.outlook_connected_email,
               tp.id AS therapist_profile_id,
               tp.display_name AS therapist_display_name,
               tp.splose_practitioner_id,
               d.last_synced_at AS outlook_last_synced_at
          FROM users u
          LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
          LEFT JOIN outlook_delta_state d ON d.user_id = u.id
         WHERE u.organisation_id IS NOT DISTINCT FROM $1
         ORDER BY u.created_at`, [orgId]),
      pool.query(`
        SELECT id, email, role, display_name_hint, invited_at, expires_at, status
          FROM user_invites
         WHERE organisation_id IS NOT DISTINCT FROM $1 AND status = 'pending'
           -- Onboarding invitations are redeemed on /onboarding-invite and
           -- managed from Onboarding; their copy-link/resend here produced a
           -- dead /register link (audit M-2).
           AND onboarding_assignment_id IS NULL
         ORDER BY invited_at DESC`, [orgId]),
      // Manual onboardings whose invitation waits for the Owner's approval.
      require('./onboarding-manual').holdsForOrg(orgId),
    ]);

    const now = Date.now();
    const inviteByEmail = new Map();
    for (const i of invites.rows) {
      const key = String(i.email || '').toLowerCase();
      if (!inviteByEmail.has(key)) inviteByEmail.set(key, i);
    }
    const inviteShape = (i) => i ? ({
      id: i.id, role: i.role, invitedAt: i.invited_at, expiresAt: i.expires_at,
      expired: !!(i.expires_at && new Date(i.expires_at).getTime() < now),
    }) : null;

    const people = users.rows.map(u => {
      const email = String(u.email || '').toLowerCase();
      const inv = inviteByEmail.get(email);
      if (inv) inviteByEmail.delete(email);
      return {
        kind: 'user',
        id: u.id, email: u.email,
        name: u.display_name || u.name || u.email.split('@')[0],
        role: u.role, roleTitle: u.role_title || null,
        accountStatus: u.account_status || 'active',
        isActive: !!u.is_active, emailVerified: !!u.email_verified,
        profileCompleted: !!u.profile_completed,
        fromOnboarding: !!u.activated_from_onboarding_at || u.role === 'pre_employee',
        lastLoginAt: u.last_login_at, createdAt: u.created_at,
        therapistProfile: { exists: !!u.therapist_profile_id, id: u.therapist_profile_id || null, displayName: u.therapist_display_name || null },
        splosePractitionerId: u.splose_practitioner_id ? String(u.splose_practitioner_id) : null,
        employmentType: u.employment_type || 'full_time',
        pendingTimesheets: u.pending_timesheets || 0,
        outlook: {
          connected: !!u.outlook_connected,
          email: u.outlook_connected ? (u.outlook_connected_email || u.email) : null,
          lastSyncedAt: u.outlook_last_synced_at || null,
        },
        invite: inviteShape(inv),
        inviteHold: holds.get(u.id) || null,
        isMe: u.id === req.user.id,
      };
    });
    for (const inv of inviteByEmail.values()) {
      people.push({
        kind: 'invite',
        id: inv.id, email: inv.email,
        name: inv.display_name_hint || inv.email.split('@')[0],
        role: inv.role, roleTitle: null,
        accountStatus: 'invited', isActive: false, emailVerified: false, profileCompleted: false,
        fromOnboarding: false, lastLoginAt: null, createdAt: inv.invited_at,
        therapistProfile: { exists: false, id: null, displayName: null },
        splosePractitionerId: null,
        outlook: { connected: false, email: null, lastSyncedAt: null },
        invite: inviteShape(inv),
        isMe: false,
      });
    }
    res.json({ people });
  } catch (err) {
    console.error('GET /api/admin/people error:', err);
    res.status(500).json({ error: 'Failed to load people' });
  }
});

/**
 * POST /api/admin/people/:id/approve-invite   { confirmOutstanding?: boolean }
 * The Owner is happy with a manual onboarding: the invitation is created and
 * sent, and everything supplied on paper is ticked off in the starter's list.
 * Anything still missing or unchecked is named first and needs a second yes.
 */
router.post('/api/admin/people/:id/approve-invite', requireAuth, requireRole('owner'), requireUserIdParam, async (req, res) => {
  const manual = require('./onboarding-manual');
  const lifecycle = require('./onboarding-lifecycle');
  try {
    const assignment = await manual.heldForUser(req.params.id, req.user.organisation_id);
    if (!assignment) return res.status(404).json({ error: 'There is no invitation on hold for this person.', code: 'not_on_hold' });

    const s = await manual.stateFor(assignment);
    if ((!s.ready || s.unplaced) && req.body?.confirmOutstanding !== true) {
      return res.status(409).json({
        error: 'Some documents are still missing or not checked yet.', code: 'documents_outstanding',
        missing: s.missing.map((m) => m.title), toCheck: s.toCheck.map((m) => m.title), unplaced: s.unplaced,
      });
    }

    const outcome = await lifecycle.releaseAssignment({
      org: assignment.organisation_id, assignment, approvedByOwner: true,
      actor: { id: req.user.id, name: req.user.name, email: req.user.email },
    });
    // The invitation is out: a failure to tick items off must not read as "not sent".
    const { getAssignment } = require('./onboarding-db');
    await manual.syncRequirements(await getAssignment(assignment.organisation_id, assignment.id))
      .catch((err) => console.error('approve-invite: list not brought in step:', err.message));

    const sent = outcome.emailResult?.sent === true;
    await require('./onboarding-audit').auditOnboarding(req, 'manual_invitation_approved', {
      targetType: 'onboarding_assignment', targetId: assignment.id,
      metadata: {
        assignmentId: assignment.id, subjectUserId: outcome.userId, inviteId: outcome.invite.id, requirementCount: outcome.issued,
        emailSent: sent, emailSkipped: outcome.emailResult?.skipped || false, emailFailed: outcome.emailResult?.failed || false,
      },
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true, emailSent: sent, onboardingUrl: sent ? null : outcome.onboardingUrl,
      message: sent ? 'Approved — the invitation has been emailed.' : 'Approved, but the email was not sent. Copy the invitation link and send it to them yourself.',
    });
  } catch (err) {
    if (err instanceof lifecycle.LifecycleError) return res.status(err.status).json(err.body);
    console.error('approve-invite error:', err.message);
    res.status(500).json({ error: 'Could not approve the invitation' });
  }
});

/**
 * GET /api/admin/team-setup
 * Owner/admin: per-member setup-completion view for onboarding a new
 * therapist (Stage 2), doubling as the Outlook connection debug view —
 * WHICH mailbox each user connected, whether sync is moving, never tokens.
 */
router.get('/api/admin/team-setup', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const q = await pool.query(`
      SELECT u.id, u.email, u.name, u.display_name, u.role, u.account_status,
             u.is_active, u.profile_completed,
             (u.default_work_location IS NOT NULL) AS travel_base_set,
             (u.access_token IS NOT NULL) AS outlook_connected,
             u.outlook_connected_email,
             tp.id AS therapist_profile_id,
             tp.display_name AS therapist_display_name,
             tp.splose_practitioner_id,
             d.last_synced_at AS outlook_last_synced_at
        FROM users u
        LEFT JOIN therapist_profiles tp ON tp.user_id = u.id
        LEFT JOIN outlook_delta_state d ON d.user_id = u.id
       ORDER BY u.created_at`);
    res.json({
      members: q.rows.map(r => ({
        id: r.id, email: r.email, name: r.display_name || r.name, role: r.role,
        accountStatus: r.account_status, isActive: r.is_active,
        onboardingComplete: !!r.profile_completed,
        therapistProfile: { exists: !!r.therapist_profile_id, id: r.therapist_profile_id || null, displayName: r.therapist_display_name || null },
        splosePractitionerId: r.splose_practitioner_id || null,
        outlook: {
          connected: !!r.outlook_connected,
          email: r.outlook_connected ? (r.outlook_connected_email || r.email) : null,
          lastSyncedAt: r.outlook_last_synced_at || null,
        },
        travelBaseSet: !!r.travel_base_set,
      })),
    });
  } catch (err) {
    console.error('GET /api/admin/team-setup error:', err);
    res.status(500).json({ error: 'Failed to load team setup status' });
  }
});

/**
 * Run one owner account change (role / suspend / deactivate) inside a
 * transaction that first locks every active owner row in the caller's
 * organisation (audit ACCOUNTS-7). Two owners demoting, suspending or
 * deactivating each other at the same moment used to both succeed and leave
 * the practice with no owner at all. Under the lock the second request sees
 * the first one's result: if the caller is no longer an active owner, or the
 * change would leave no active owner, nothing is written and the caller gets
 * a clear 409. Returns { rows } on success or { refused: {status, body} }.
 */
async function ownerGuardedUpdate(req, targetId, sql, params) {
  const orgId = req.user.organisation_id || null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owners = await client.query(
      `SELECT id FROM users
        WHERE organisation_id IS NOT DISTINCT FROM $1
          AND role = 'owner' AND is_active = TRUE AND account_status = 'active'
        ORDER BY id
        FOR UPDATE`, [orgId]);
    // uuids compared case-insensitively — Postgres treats them that way, so
    // the last-owner test must too (audit ACCOUNTS-R1-1).
    const ownerIds = owners.rows.map((r) => String(r.id).toLowerCase());
    const target = String(targetId).toLowerCase();
    if (!ownerIds.includes(String(req.user.id).toLowerCase())) {
      await client.query('ROLLBACK');
      return { refused: { status: 409, body: {
        error: 'Your owner access changed while this was being saved. Nothing was changed — reload the page.',
        code: 'caller_not_owner' } } };
    }
    if (!ownerIds.some((oid) => oid !== target)) {
      await client.query('ROLLBACK');
      return { refused: { status: 409, body: {
        error: 'The practice must always keep at least one active owner. Nothing was changed.',
        code: 'last_owner' } } };
    }
    const { rows } = await client.query(sql, params);
    await client.query('COMMIT');
    return { rows };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * PATCH /api/admin/users/:id/role
 * Change a user's role. Owner-only.
 * Body: { role: 'owner'|'admin'|'therapist' }
 */
router.patch('/api/admin/users/:id/role', requireAuth, requireRole('owner'), requireUserIdParam, refuseIfInviteHeld, async (req, res) => {
  const { id } = req.params;
  const { role } = req.body || {};
  if (!['owner','admin','therapist','read_only'].includes(role)) {
    return res.status(400).json({ error: 'role must be owner, admin, therapist, or read_only' });
  }
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot change your own role' });
  try {
    const result = await ownerGuardedUpdate(req, id,
      // Referral grants belong to administrators only, so leaving that role
      // removes them; becoming one again is a fresh decision for the Owner.
      `UPDATE users SET role = $1, updated_at = NOW(),
              permissions = CASE WHEN $4::boolean AND jsonb_typeof(permissions) = 'array'
                THEN (SELECT COALESCE(jsonb_agg(p ORDER BY n), '[]'::jsonb)
                        FROM jsonb_array_elements(permissions) WITH ORDINALITY AS t(p, n)
                       WHERE NOT (p <@ $5::jsonb))
                ELSE permissions END
        WHERE id = $2 AND organisation_id IS NOT DISTINCT FROM $3
        RETURNING id, email, role`,
      [role, id, req.user.organisation_id || null, role !== REFERRAL_DELEGABLE_ROLE, JSON.stringify(REFERRAL_PERMISSIONS)]
    );
    if (result.refused) return res.status(result.refused.status).json(result.refused.body);
    const { rows } = result;
    if (!rows[0]) return res.status(404).json({ error: 'User not found' });

    // A therapist must never silently lack a therapist_profile (Stage 2):
    // promoting to therapist provisions one immediately.
    if (role === 'therapist') {
      await require('./database').ensureTherapistProfile(id).catch(err =>
        console.error('ensureTherapistProfile on role change failed:', err.message));
    }

    // Use db module for audit (it has logAuditEvent)
    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: req.user.id, action: 'role.changed', targetType: 'user', targetId: id,
      ipAddress: req.ip, metadata: { newRole: role },
    }).catch(() => {});

    console.log(`🔄 Role changed: ${rows[0].email} → ${role} by ${req.user.email}`);
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error('PATCH role error:', err);
    res.status(500).json({ error: 'Failed to change role' });
  }
});

/**
 * POST /api/admin/users/:id/release-outlook  (owner-only)
 * Administrative release of a user's Outlook mailbox claim — for zombie or
 * abandoned accounts that still hold microsoft_id (+tokens) but can no
 * longer sign in to disconnect themselves. Clears the TARGET user's tokens,
 * connected email, delta state and microsoft_id. Nothing is changed in
 * Outlook itself. Audited.
 */
/**
 * Release a user's Outlook connection: tokens, connected email, microsoft_id
 * and delta state. Shared by the owner's explicit release and by suspend /
 * deactivate (audit M-4 — a leaver's tokens used to stay live and their
 * calendar kept syncing every cycle). Nothing is changed in Outlook itself.
 * Returns the updated row, or null when the user does not exist.
 */
async function releaseOutlookConnection(userId) {
  const { rows } = await pool.query(
    `UPDATE users SET access_token = NULL, refresh_token = NULL,
            token_expires_at = NULL, outlook_connected_email = NULL,
            microsoft_id = NULL, updated_at = NOW()
      WHERE id = $1
      RETURNING id, email`, [userId]);
  if (!rows.length) return null;
  await pool.query('DELETE FROM outlook_delta_state WHERE user_id = $1', [userId]).catch(() => {});
  return rows[0];
}

/**
 * Owner account actions only ever touch people in the caller's own
 * organisation — the same scope as GET /api/admin/people, employment-type and
 * the owner Splose link (audit ACCOUNTS-2). Someone elsewhere is "not found".
 */
async function userInCallersOrg(req, userId) {
  const { rows } = await pool.query(
    'SELECT 1 FROM users WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2',
    [userId, req.user.organisation_id || null]);
  return rows.length > 0;
}

router.post('/api/admin/users/:id/release-outlook', requireAuth, requireRole('owner'), requireUserIdParam, async (req, res) => {
  const { id } = req.params;
  try {
    if (!(await userInCallersOrg(req, id))) return res.status(404).json({ error: 'User not found' });
    const released = await releaseOutlookConnection(id);
    if (!released) return res.status(404).json({ error: 'User not found' });
    await require('./database').logAuditEvent({
      actorUserId: req.user.id, action: 'outlook.claim_released_by_owner',
      targetType: 'user', targetId: id, ipAddress: req.ip,
      organisationId: req.user.organisation_id || null,
    }).catch(() => {});
    res.json({
      ok: true,
      note: 'Outlook connection released for that account. Nothing was changed in Outlook itself; the mailbox can now be connected elsewhere.',
    });
  } catch (err) {
    console.error('release-outlook failed:', err.message);
    res.status(500).json({ error: 'Failed to release the Outlook connection' });
  }
});

/**
 * PATCH /api/admin/users/:id/suspend
 * Suspend an active account. Owner-only.
 * Body: { reason?: string }
 */
router.patch('/api/admin/users/:id/suspend', requireAuth, requireRole('owner'), requireUserIdParam, refuseIfInviteHeld, async (req, res) => {
  const { id } = req.params;
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot suspend your own account' });
  const { reason } = req.body || {};
  try {
    const result = await ownerGuardedUpdate(req, id,
      `UPDATE users SET account_status = 'suspended', is_active = FALSE,
                        suspended_by_user_id = $1, suspended_at = NOW(), suspended_reason = $2,
                        updated_at = NOW()
         WHERE id = $3 AND account_status = 'active'
           AND organisation_id IS NOT DISTINCT FROM $4
         RETURNING id, email, name`,
      [req.user.id, reason || null, id, req.user.organisation_id || null]
    );
    if (result.refused) return res.status(result.refused.status).json(result.refused.body);
    const { rows } = result;
    if (!rows[0]) return res.status(404).json({ error: 'User not found or not active' });

    // Invalidate all sessions for suspended user
    await pool.query(`DELETE FROM sessions WHERE sess->>'userId' = $1`, [id]).catch(() => {});
    // …and their Outlook connection, so their calendar stops syncing (M-4).
    // They reconnect from Settings → Integrations if re-activated.
    await releaseOutlookConnection(id).catch((e) => console.error('suspend: Outlook release failed:', e.message));

    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: req.user.id, action: 'account.suspended', targetType: 'user', targetId: id,
      ipAddress: req.ip, metadata: { reason: reason || null },
    }).catch(() => {});

    console.log(`🚫 Account suspended: ${rows[0].email} by ${req.user.email}`);
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error('PATCH suspend error:', err);
    res.status(500).json({ error: 'Failed to suspend account' });
  }
});

/**
 * PATCH /api/admin/users/:id/activate
 * Re-activate a suspended or deactivated account. Owner-only.
 */
router.patch('/api/admin/users/:id/activate', requireAuth, requireRole('owner'), requireUserIdParam, refuseIfInviteHeld, async (req, res) => {
  const { id } = req.params;
  try {
    // One Splose practitioner, one ACTIVE account (splose-link-routes). While
    // someone is suspended or deactivated their practitioner counts as free,
    // so the owner may have linked it to someone else since. Restoring them
    // then would put two live accounts on one caseload (audit ACCOUNTS-4) —
    // refuse it, say who holds the practitioner, and change nothing. The
    // owner disconnects one of the two in Users & Roles and restores again.
    const { rows } = await pool.query(
      `UPDATE users SET account_status = 'active', is_active = TRUE,
                        suspended_by_user_id = NULL, suspended_at = NULL, suspended_reason = NULL,
                        updated_at = NOW()
         WHERE id = $1 AND account_status IN ('suspended','deactivated')
           AND organisation_id IS NOT DISTINCT FROM $2
           AND NOT EXISTS (
             SELECT 1 FROM therapist_profiles mine
               JOIN therapist_profiles other
                 ON other.splose_practitioner_id = mine.splose_practitioner_id
                AND other.user_id <> mine.user_id
               JOIN users ou ON ou.id = other.user_id
              WHERE mine.user_id = users.id
                AND mine.splose_practitioner_id IS NOT NULL
                AND ou.is_active = TRUE
                AND ou.organisation_id IS NOT DISTINCT FROM $2)
         RETURNING id, email, name`,
      [id, req.user.organisation_id || null]
    );
    if (!rows[0]) {
      const clash = await pool.query(
        `SELECT ou.name, ou.display_name, mine.splose_practitioner_id
           FROM users u
           JOIN therapist_profiles mine ON mine.user_id = u.id AND mine.splose_practitioner_id IS NOT NULL
           JOIN therapist_profiles other ON other.splose_practitioner_id = mine.splose_practitioner_id AND other.user_id <> u.id
           JOIN users ou ON ou.id = other.user_id AND ou.is_active = TRUE
                        AND ou.organisation_id IS NOT DISTINCT FROM $2
          WHERE u.id = $1 AND u.organisation_id IS NOT DISTINCT FROM $2
            AND u.account_status IN ('suspended','deactivated')
          LIMIT 1`, [id, req.user.organisation_id || null]);
      if (clash.rows[0]) {
        const who = clash.rows[0].display_name || clash.rows[0].name || 'another account';
        return res.status(409).json({
          error: `Their Splose practitioner is now linked to ${who}. Disconnect it from one of them in Users & Roles, then restore this account. Nothing was changed.`,
          code: 'practitioner_now_linked_elsewhere',
        });
      }
      return res.status(404).json({ error: 'User not found or already active' });
    }

    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: req.user.id, action: 'account.activated', targetType: 'user', targetId: id,
      ipAddress: req.ip,
    }).catch(() => {});

    console.log(`✅ Account re-activated: ${rows[0].email} by ${req.user.email}`);
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    console.error('PATCH activate error:', err);
    res.status(500).json({ error: 'Failed to activate account' });
  }
});

/**
 * PATCH /api/admin/users/:id/deactivate
 * Permanently deactivate an account. Data is preserved. Owner-only.
 */
router.patch('/api/admin/users/:id/deactivate', requireAuth, requireRole('owner'), requireUserIdParam, refuseIfInviteHeld, async (req, res) => {
  const { id } = req.params;
  if (id === req.user.id) return res.status(400).json({ error: 'You cannot deactivate your own account' });
  try {
    const result = await ownerGuardedUpdate(req, id,
      `UPDATE users SET account_status = 'deactivated', is_active = FALSE, updated_at = NOW()
         WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2
           AND account_status IN ('active','suspended')
         RETURNING id, email, name, m365_object_id, m365_disabled_at`,
      [id, req.user.organisation_id || null]
    );
    if (result.refused) return res.status(result.refused.status).json(result.refused.body);
    const { rows } = result;
    if (!rows[0]) {
      // Only a live (active or suspended) account can be deactivated — the
      // only states the panel offers it in (audit ACCOUNTS-3). Deactivating
      // a pending registration and then "restoring" it used to make an
      // unverified mailbox a live account, and a repeat deactivate re-ran the
      // audit and the Microsoft 365 offboarding.
      const cur = await pool.query(
        'SELECT account_status FROM users WHERE id = $1 AND organisation_id IS NOT DISTINCT FROM $2',
        [id, req.user.organisation_id || null]);
      const status = cur.rows[0]?.account_status;
      if (!status) return res.status(404).json({ error: 'User not found' });
      if (status === 'deactivated') {
        return res.status(409).json({ error: 'This account is already deactivated.', code: 'already_deactivated' });
      }
      return res.status(409).json({
        error: 'Only an active or suspended account can be deactivated. A registration that has not been approved or verified cannot sign in already.',
        code: 'not_deactivatable',
      });
    }

    await pool.query(`DELETE FROM sessions WHERE sess->>'userId' = $1`, [id]).catch(() => {});
    await releaseOutlookConnection(id).catch((e) => console.error('deactivate: Outlook release failed:', e.message));

    const dbMod = require('./database');
    await dbMod.logAuditEvent({
      actorUserId: req.user.id, action: 'account.deactivated', targetType: 'user', targetId: id,
      ipAddress: req.ip,
    }).catch(() => {});

    // Offboard the Microsoft 365 side too: disable sign-in, end sessions,
    // release the licence back to the pool. Never deletes. A Graph failure is
    // reported, not fatal — the portal account is already closed, and the
    // Owner can finish the Microsoft side in the admin centre.
    const m365 = await offboardMicrosoft365(req, rows[0]);

    console.log(`🗑️  Account deactivated: ${rows[0].email} by ${req.user.email}`);
    res.json({ ok: true, user: { id: rows[0].id, email: rows[0].email, name: rows[0].name }, m365 });
  } catch (err) {
    console.error('PATCH deactivate error:', err);
    res.status(500).json({ error: 'Failed to deactivate account' });
  }
});

/**
 * Disable the user's Microsoft 365 account and release its licence.
 * @returns {Promise<{attempted:boolean, disabled:boolean, licencesReleased:number, reason:string|null}>}
 */
async function offboardMicrosoft365(req, user) {
  const graphIdentity = require('./graph-identity');
  if (!user || !user.m365_object_id) return { attempted: false, disabled: false, licencesReleased: 0, reason: null };
  if (user.m365_disabled_at) return { attempted: false, disabled: true, licencesReleased: 0, reason: null };
  const cfg = graphIdentity.configState();
  if (!cfg.ok) return { attempted: false, disabled: false, licencesReleased: 0, reason: cfg.message };
  try {
    const result = await graphIdentity.decommission(user.m365_object_id);
    await pool.query('UPDATE users SET m365_disabled_at = NOW(), updated_at = NOW() WHERE id = $1', [user.id]);
    await require('./database').logAuditEvent({
      actorUserId: req.user.id, action: 'account.m365_disabled', targetType: 'user', targetId: user.id,
      ipAddress: req.ip,
      metadata: { m365Disabled: true, licencesReleased: result.licencesReleased },
    }).catch(() => {});
    return { attempted: true, disabled: true, licencesReleased: result.licencesReleased, reason: null };
  } catch (err) {
    const classified = graphIdentity.classify(err);
    console.warn(`⚠️  Microsoft 365 offboarding failed for ${user.id}: ${classified.code}`);
    return { attempted: true, disabled: false, licencesReleased: 0, reason: classified.message };
  }
}

// ─────────────────────────────────────────────────────────────
//  Export router
// ─────────────────────────────────────────────────────────────
module.exports = Object.assign(router, {
  storeNotification,
  _resetPasswordChangeRateLimit,
});
