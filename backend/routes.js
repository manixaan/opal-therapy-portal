/**
 * OUTLOOK INTEGRATION ROUTES
 *
 * Safe workflow:
 * 1. User clicks "Sync Outlook" button
 * 2. Redirected to Microsoft login
 * 3. User authorizes access
 * 4. Backend fetches all Outlook events
 * 5. Stores them in app database (READ-ONLY initially)
 * 6. Frontend displays the synced events
 * 7. Only AFTER sync, enable bidirectional write access
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');

const db = require('./database');
const outlookApi = require('./outlook-oauth');
const sploseApi = require('./splose-api');
const draftSync = require('./splose-draft-sync');
const flagsDraft = () => require('./feature-flags');
const { getPermissions, requireAuth, requireRole, requirePermission, hasPermission } = require('./permissions');
const { classifyEventType } = require('./sync-utils');
const { collectCascadeTravelBlocks } = require('./travel-cascade');
const bookingRules = require('./booking-rules');

/**
 * Staged-rollout guard (Phase 10): outlook-oauth/splose-api write functions
 * throw err.code='FEATURE_DISABLED' when their flag is off. User-facing write
 * routes turn that into an explicit 403 instead of a misleading 500.
 * Returns true when the response has been sent.
 */
function handleFeatureDisabled(err, res) {
  if (err && err.code === 'FEATURE_DISABLED') {
    res.status(403).json({ error: err.message, code: 'feature_disabled' });
    return true;
  }
  return false;
}

// Lazy-load the storeNotification helper (app-routes.js registers it after routes.js)
function storeNotificationLazy(userId, payload) {
  try {
    const { storeNotification } = require('./app-routes');
    if (typeof storeNotification === 'function') return storeNotification(userId, payload);
  } catch (e) { /* app-routes not yet loaded — skip */ }
  return Promise.resolve();
}

// Track Splose sync state in-process so the /api/splose/sync-status endpoint
// can report it without a DB round-trip. Reset on successful sync.
const sploSyncState = { ok: true, lastOk: null, lastFail: null, errorMsg: null };
function recordSploSuccess() {
  sploSyncState.ok      = true;
  sploSyncState.lastOk  = new Date().toISOString();
  sploSyncState.errorMsg = null;
}
function recordSploFailure(msg) {
  sploSyncState.ok       = false;
  sploSyncState.lastFail = new Date().toISOString();
  sploSyncState.errorMsg = msg;
}

// classifyEventType is now imported from ./sync-utils (shared with server.js)

// ===== MIDDLEWARE =====

// requireAuth comes from permissions.js — the single choke point that also
// enforces the read_only write-block. This file used to define its own copy
// WITHOUT that block, which let read_only accounts hit write-shaped routes
// here (audit finding, Stage 1 fix). Never re-introduce a local requireAuth.

// ── Splose proxy access model (Stage 1 launch hardening) ─────────────────────
// Backend-enforced privacy boundary — frontend tab-hiding is cosmetic.
//   • read_only: no Splose proxy access at all (their calendar mirror is local)
//   • therapist: practitioner-scoped reads only, and only once an owner has
//     linked their profile to a Splose practitioner — fail-closed otherwise
//   • whole-practice PII (patient directory, cases, contacts) and financial
//     data (invoices, payments, support items): owner/admin only
// See docs/launch/SPLOSE_RBAC_AND_PRIVACY_MODEL.md for the full matrix.

function denySploseToReadOnly(req, res, next) {
  if (req.user?.role === 'read_only') {
    return res.status(403).json({
      error: 'Read-only accounts cannot access practice-management data',
      code: 'splose_read_only_denied',
    });
  }
  next();
}

const requireSploseAdmin = requireRole('owner', 'admin');
// RBAC hardening (2026-08-06): whole-practice PII/financial areas (Contacts,
// Activity, Billing, NDIS Cases, Dormant Cases) are OWNER-ONLY. Admin keeps
// scheduling data only (patients directory for booking, appointments,
// reference data, support-items for the travel logbook). Default-deny: adding
// a new Splose route requires an explicit tier choice here.
const requireSploseOwner = requireRole('owner');

/** Splose practitioner id linked to the signed-in user (null if unmapped). */
function ownPractitionerId(req) {
  return req.user?.tp_splose_practitioner_id || null;
}

/**
 * Practitioner-scoped access. Owner/admin pass through untouched. Therapists
 * are FORCED to their own linked practitioner (any client-supplied id is
 * overridden — it was previously an unenforced query param), and fail closed
 * with an explicit "mapping required" state when no link exists yet.
 */
function scopeSplosePractitioner(source) {
  return (req, res, next) => {
    if (req.user.role === 'owner' || req.user.role === 'admin') return next();
    const own = ownPractitionerId(req);
    if (!own) {
      return res.status(403).json({
        error: 'Your account is not linked to a Splose practitioner yet. Ask the practice owner to complete your therapist profile.',
        code: 'practitioner_mapping_required',
      });
    }
    const bag = source === 'params' ? req.params : source === 'body' ? req.body : req.query;
    if (bag.practitionerId && String(bag.practitionerId) !== String(own)) {
      return res.status(403).json({
        error: 'You can only access your own practitioner data',
        code: 'practitioner_scope_denied',
      });
    }
    bag.practitionerId = own;
    next();
  };
}

/** Fail-closed ownership check for single-appointment reads/updates. */
function assertOwnAppointment(req, appointment) {
  if (req.user.role === 'owner' || req.user.role === 'admin') return true;
  const own = ownPractitionerId(req);
  return !!own && String(appointment?.practitionerId) === String(own);
}


/**
 * Return a valid Microsoft access token for the given user, refreshing it
 * via the stored refresh_token if it has expired (or is about to). Persists
 * the new token back to the DB so subsequent calls hit the cache.
 *
 * Throws if the user has never authenticated OR if the refresh fails (e.g.
 * the refresh token was revoked) — the caller should surface a 401/400 so
 * the frontend can re-trigger the OAuth flow.
 */
async function getValidAccessToken(user) {
  if (!user || !user.access_token) {
    throw new Error('Outlook not connected');
  }

  // Treat token as expired if it lapses within the next 60s (clock skew buffer).
  const expiresAt = user.token_expires_at ? new Date(user.token_expires_at).getTime() : 0;
  const stillValid = expiresAt > Date.now() + 60_000;

  if (stillValid) {
    return user.access_token;
  }

  if (!user.refresh_token) {
    throw new Error('Access token expired and no refresh token on file — user must re-authenticate');
  }

  console.log(`🔁 Access token expired for ${user.email}; refreshing...`);
  const refreshed = await outlookApi.refreshAccessToken(user.refresh_token);

  const saved = await db.updateUserTokens(
    user.id,
    refreshed.accessToken,
    refreshed.refreshToken,
    refreshed.expiresIn,
    { ifStillConnected: true, microsoftId: user.microsoft_id }
  );
  if (saved === false) {
    // Disconnected (or another mailbox connected) while the refresh ran.
    throw Object.assign(new Error('Outlook not connected'), { code: 'OUTLOOK_DISCONNECTED' });
  }
  console.log(`✅ Refreshed access token for ${user.email} (expires in ${refreshed.expiresIn}s)`);

  // Mutate the in-memory user so the caller sees the new value too.
  user.access_token = refreshed.accessToken;
  user.refresh_token = refreshed.refreshToken;
  user.token_expires_at = new Date(Date.now() + refreshed.expiresIn * 1000);

  return refreshed.accessToken;
}

// ===== PHASE 1: OUTLOOK LOGIN & TOKEN EXCHANGE =====

/**
 * GET /auth/outlook-login
 * Starts the Microsoft OAuth flow
 * Frontend redirects user here to login
 */
router.get('/auth/outlook-login', (req, res) => {
  try {
    console.log('🔐 OAuth login endpoint called');

    // Get the return URL from the query parameter (where to redirect after auth)
    const returnUrl = req.query.returnUrl || null;
    console.log('Return URL:', returnUrl ? '✓ Provided' : '✗ Not provided');

    // Pass returnUrl into getAuthorizationUrl so it's encoded in the state param
    // and survives the Microsoft redirect round-trip without relying on session
    const authData = outlookApi.getAuthorizationUrl(returnUrl);
    console.log('Auth data received:', authData ? 'Yes' : 'No');

    if (!authData || !authData.url) {
      throw new Error('Invalid auth data returned from getAuthorizationUrl');
    }

    const { url, state } = authData;

    // Also store in session as fallback
    req.session.oauthState = state;
    req.session.outlookReturnUrl = returnUrl;
    req.session.save();

    console.log('✅ OAuth URL generated successfully');

    res.json({
      message: 'Redirect to Microsoft login',
      authUrl: url,
      instruction: 'User should navigate to: ' + url
    });
  } catch (error) {
    console.error('❌ Error initiating OAuth:', error.message);
    res.status(500).json({
      error: 'Failed to initiate Microsoft login',
      details: error.message
    });
  }
});

/**
 * GET /auth/oauth/callback
 * Microsoft redirects here after user approves
 * Exchange code for access token
 */
router.get('/auth/oauth/callback', async (req, res) => {
  try {
    const { code, state } = req.query;

    console.log('🔐 OAuth callback received');
    const stateMatches = !!state && state === req.session.oauthState;

    // OAuth state = the CSRF binding between the authorize redirect we issued
    // and this callback. Outside development a mismatch is a hard stop BEFORE
    // any token exchange. Development stays lenient (session cookies are often
    // cold when testing callbacks by hand) but logs loudly.
    if (!stateMatches) {
      const strict = process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test';
      if (strict) {
        console.error('❌ OAuth state mismatch — rejecting callback (possible CSRF or expired session)');
        return res.status(403).send(
          '<html><body style="font-family:sans-serif;padding:40px;">' +
          '<h2>Sign-in could not be verified</h2>' +
          '<p>The security state of this sign-in attempt did not match. ' +
          'Please return to the app and connect Outlook again.</p>' +
          '</body></html>'
        );
      }
      console.warn('⚠️  OAuth state mismatch (development lenient mode — continuing)');
    }

    if (!code) {
      return res.status(400).json({ error: 'Missing authorization code' });
    }

    // ── Attach the mailbox to the RIGHT portal account ──────────────────────
    // Two flows share this callback:
    //
    //  1. Portal-first (the normal flow): a signed-in portal user is
    //     connecting a mailbox from onboarding or Settings. The mailbox
    //     address is allowed to differ from the portal email (shared/admin
    //     mailboxes are legitimate). Tokens attach to the SESSION user and
    //     the session is NEVER switched. Matching by Microsoft email here
    //     previously auto-created a second account and silently swapped the
    //     session onto it — the staging "onboarding loop" bug.
    //
    //  2. Bootstrap (development/test ONLY): no portal session — the legacy
    //     Outlook-first login. Outside development/test an unauthenticated
    //     callback gets an error page and NO account is ever auto-created.
    //
    // Eligibility is decided BEFORE the token exchange so a rejected request
    // never burns the one-time authorization code.
    const oauthErrorPage = (title, message) =>
      '<html><body style="font-family:sans-serif;padding:40px;">' +
      `<h2>${title}</h2><p>${message}</p></body></html>`;

    const sessionUserId = req.session?.userId || null;
    const envName = process.env.NODE_ENV || 'development';
    const bootstrapAllowed = envName === 'development' || envName === 'test';
    if (!sessionUserId && !bootstrapAllowed) {
      console.warn('⚠️  OAuth callback without a portal session — rejected (no auto-provisioning outside development)');
      return res.status(401).send(oauthErrorPage('Sign in first',
        'Please sign in to the portal first, then connect Outlook from Settings → Integrations.'));
    }

    // This page is outside requireAuth, so the same limits are applied here: a
    // session that may only set a password or two-step sign-in connects nothing.
    if (sessionUserId) {
      const me = await db.getUser(sessionUserId);
      if (me && (me.is_active === false || me.must_change_password === true || require('./two-factor').mustSetUp(me))) {
        return res.status(403).send(oauthErrorPage('Finish setting up your sign-in first',
          'Go back to the portal, finish the steps it shows, then connect Outlook again.'));
      }
    }

    // Get token from Microsoft
    const tokenData = await outlookApi.getAccessToken(code);

    // Get user info
    const microsoftUser = await outlookApi.getMicrosoftUser(tokenData.accessToken);

    let user;
    if (sessionUserId) {
      user = await db.getUser(sessionUserId);
      if (!user) {
        return res.status(401).send(oauthErrorPage('Session expired',
          'Your portal session has expired. Please sign in again, then reconnect Outlook.'));
      }
      // ── Mailbox claim handling ─────────────────────────────────────────
      // A mailbox (microsoft_id) may be ACTIVELY connected to only one
      // portal account. Reconnecting to the same account is idempotent.
      // A row that disconnected used to keep its microsoft_id forever
      // (disconnect bug, fixed above) — such STALE claims are released here
      // so the mailbox isn't locked out; an ACTIVE claim is never stolen.
      if (microsoftUser.id && String(user.microsoft_id || '') !== String(microsoftUser.id)) {
        const holderRes = await db.pool.query(
          'SELECT id, access_token FROM users WHERE microsoft_id = $1 AND id <> $2 LIMIT 1',
          [microsoftUser.id, user.id]
        );
        const holder = holderRes.rows[0];
        if (holder && holder.access_token) {
          // Actively connected elsewhere — block, never transfer.
          await db.logAuditEvent({
            actorUserId: user.id, action: 'outlook.connect_blocked_active_claim',
            targetType: 'user', targetId: holder.id, ipAddress: req.ip,
            organisationId: user.organisation_id || null,
          }).catch(() => {});
          console.warn('⚠️  Outlook connect blocked — mailbox actively connected to another account');
          return res.status(403).send(`
            <html>
              <head><title>Mailbox already connected</title>
                <style>
                  body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #f5f5f7; }
                  .container { background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); text-align: center; max-width: 460px; }
                  h1 { color: #c0392b; margin-top: 0; font-size: 22px; }
                  p { color: #555; line-height: 1.6; }
                  a.btn { display: inline-block; margin-top: 16px; padding: 11px 22px; background: #00a8cc; color: #fff; border-radius: 8px; text-decoration: none; font-weight: 600; }
                </style>
              </head>
              <body>
                <div class="container">
                  <h1>Mailbox already connected</h1>
                  <p>This Outlook mailbox is already connected to another portal
                  account. Disconnect it from that account before connecting it
                  here. No changes were made.</p>
                  <a class="btn" href="/">Back to Settings → Integrations</a>
                </div>
              </body>
            </html>`);
        }
        if (holder) {
          // Stale claim (no active tokens) — release it, audited.
          await db.pool.query(
            'UPDATE users SET microsoft_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
            [holder.id]
          );
          await db.logAuditEvent({
            actorUserId: user.id, action: 'outlook.stale_claim_released',
            targetType: 'user', targetId: holder.id, ipAddress: req.ip,
            organisationId: user.organisation_id || null,
            metadata: { reconnectedToUserId: user.id },
          }).catch(() => {});
          console.log('♻️  Released stale Outlook mailbox claim from a disconnected account');
        }
        await db.pool.query(
          'UPDATE users SET microsoft_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
          [microsoftUser.id, user.id]
        );
      }
    } else {
      user = await db.getUserByEmail(microsoftUser.email);
      if (!user) {
        console.warn(`⚠️  No local account found for ${microsoftUser.email} — creating (development bootstrap)`);
        user = await db.createUser(microsoftUser.email, microsoftUser.id);
      } else if (microsoftUser.id && !user.microsoft_id) {
        await db.pool.query(
          'UPDATE users SET microsoft_id = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
          [microsoftUser.id, user.id]
        );
      }
      if (user.two_factor_enabled === true) throw new Error('Two-step sign-in is on for this account: sign in with the password');
      // Bootstrap flow IS the login (development only) — establish the session.
      req.session.userId = user.id;
      req.session.userEmail = user.email;
    }

    // Record WHICH mailbox is connected (address only — never token material)
    // so Settings → Integrations can display it. Guarded for pre-migration DBs.
    await db.pool.query(
      'UPDATE users SET outlook_connected_email = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [microsoftUser.email, user.id]
    ).catch(() => {});

    // Store Outlook OAuth tokens so Graph API calls work
    await db.updateUserTokens(
      user.id,
      tokenData.accessToken,
      tokenData.refreshToken,
      tokenData.expiresIn
    );

    req.session.microsoftId = microsoftUser.id;
    req.session.save();

    console.log(`✅ Outlook connected for: ${user.email} (role: ${user.role || 'owner'})`);

    // Audit the Outlook connection (identifiers only — never tokens).
    await db.logAuditEvent({
      actorUserId: user.id, action: 'outlook.connected',
      targetType: 'user', targetId: user.id, ipAddress: req.ip,
      organisationId: user.organisation_id || null,
    }).catch(() => {});

    // Decode returnUrl from state param (format: "<csrf>|<base64(returnUrl)>")
    // Fall back to session if state doesn't contain it
    let returnUrl = null;
    if (state && state.includes('|')) {
      try {
        returnUrl = Buffer.from(state.split('|')[1], 'base64').toString('utf8');
      } catch (e) {
        returnUrl = null;
      }
    }
    if (!returnUrl) {
      returnUrl = req.session.outlookReturnUrl || null;
    }

    // SAME-ORIGIN redirect back into the app (Stage 2 fix: users used to land
    // on an interstitial that mentioned "mockup_v3.html"). Only relative
    // paths are honoured — an absolute/protocol URL from state falls back to
    // '/' so the state param can never become an open redirect.
    // safeReturnPath also refuses backslashes ("/\evil.com" is "//evil.com" to a
    // browser) and anything whose resolved origin is not ours (audit L-10).
    const safeReturn = require('./request-safety').safeReturnPath(returnUrl);
    const redirectUrl = safeReturn.includes('?')
      ? safeReturn + '&outlook=connected'
      : safeReturn + '?outlook=connected';
    console.log('📍 OAuth complete — redirecting into the app');
    return res.redirect(302, redirectUrl);
  } catch (error) {
    console.error('❌ OAuth callback error:', error.message);

    // Friendly, generic error page: no raw error interpolation (the message
    // could echo attacker-influenced OAuth params), no internal filenames.
    res.status(500).send(`
      <html>
        <head><title>Outlook connection failed</title>
          <style>
            body { font-family: -apple-system, "Segoe UI", Arial, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #f5f5f7; }
            .container { background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); text-align: center; max-width: 460px; }
            h1 { color: #c0392b; margin-top: 0; font-size: 22px; }
            p { color: #555; line-height: 1.6; }
            a.btn { display: inline-block; margin-top: 16px; padding: 11px 22px; background: #00a8cc; color: #fff; border-radius: 8px; text-decoration: none; font-weight: 600; }
          </style>
        </head>
        <body>
          <div class="container">
            <h1>Outlook connection didn't complete</h1>
            <p>The Microsoft sign-in could not be finished. No changes were made.
               Please return to the portal and try again from
               Settings → Integrations. If it keeps failing, contact the
               practice owner.</p>
            <a class="btn" href="/">Back to the portal</a>
          </div>
        </body>
      </html>
    `);
  }
});

/**
 * POST /api/outlook/disconnect  (Stage 2 — there was previously NO way to
 * disconnect a mailbox, so a wrong-account sign-in was unrecoverable.)
 * Clears the caller's OWN tokens + delta state. Locally mirrored events are
 * kept (source data, soft-delete policy) and NOTHING is changed in Outlook.
 */
router.post('/api/outlook/disconnect', requireAuth, async (req, res) => {
  try {
    // microsoft_id must be cleared too — leaving it made the disconnected row
    // keep a permanent claim on the mailbox, so no OTHER account could ever
    // connect it (unique users_microsoft_id_key violation in the callback).
    await db.pool.query(
      `UPDATE users SET access_token = NULL, refresh_token = NULL,
              token_expires_at = NULL, outlook_connected_email = NULL,
              microsoft_id = NULL,
              updated_at = NOW() WHERE id = $1`, [req.user.id]);
    await db.pool.query('DELETE FROM outlook_delta_state WHERE user_id = $1', [req.user.id]);
    await db.logAuditEvent({
      actorUserId: req.user.id, action: 'outlook.disconnected',
      targetType: 'user', targetId: req.user.id, ipAddress: req.ip,
      organisationId: req.user.organisation_id || null,
    }).catch(() => {});
    res.json({
      ok: true,
      note: 'Outlook disconnected for your account. Mirrored events are kept locally; reconnecting resumes sync. Nothing was changed in Outlook itself.',
    });
  } catch (err) {
    console.error('outlook disconnect failed:', err.message);
    res.status(500).json({ error: 'Failed to disconnect Outlook' });
  }
});

/**
 * GET /auth/user
 * Returns current logged-in user info
 */
router.get('/auth/user', requireAuth, async (req, res) => {
  try {
    const user = await db.getUser(req.session.userId);
    res.json({
      id: user.id,
      email: user.email,
      hasOutlookTokens: !!user.access_token,
      outlookConnectedEmail: user.access_token ? (user.outlook_connected_email || null) : null
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get user info' });
  }
});

// ===== PHASE 2: INITIAL OUTLOOK SYNC (READ-ONLY) =====

/**
 * POST /api/sync/outlook-clear
 *
 * Clear all synced events for user
 * Prepares for fresh sync
 */
router.post('/api/sync/outlook-clear', requireAuth, async (req, res) => {
  try {
    console.log('🗑️ Clearing all events for user:', req.session.userId);

    // Only remove Outlook-sourced events — app-created events (source='app') survive.
    // After the backfill migration, source='app' correctly identifies rows with no outlook_id.
    const query = `DELETE FROM events WHERE user_id = $1 AND (source = 'outlook' OR (source != 'app' AND outlook_id IS NOT NULL))`;
    const result = await db.pool.query(query, [req.session.userId]);

    console.log(`✅ Deleted ${result.rowCount} Outlook events`);

    res.json({
      message: 'Outlook events cleared',
      deletedCount: result.rowCount
    });
  } catch (error) {
    console.error('Error clearing events:', error);
    res.status(500).json({ error: 'Failed to clear events', details: error.message });
  }
});

/**
 * POST /api/sync/outlook-initial
 *
 * SAFE INITIAL SYNC - READ-ONLY
 * Fetches all Outlook events and stores them in app database
 * Does NOT write anything back to Outlook
 *
 * Flow:
 * 1. Frontend calls this endpoint
 * 2. Backend fetches all Outlook events
 * 3. Stores them with synced_at timestamp
 * 4. Returns count of synced events
 * 5. Frontend displays them
 */
// Prevent multiple simultaneous full syncs from hammering the Microsoft API
const syncInProgress = new Set();

router.post('/api/sync/outlook-initial', requireAuth, async (req, res) => {
  const userId = req.session.userId;

  if (syncInProgress.has(userId)) {
    console.log(`⏭️  Sync already in progress for ${req.session.userEmail} — ignoring duplicate request`);
    return res.status(409).json({ error: 'Sync already in progress', message: 'Please wait for the current sync to finish.' });
  }
  syncInProgress.add(userId);

  try {
    console.log('📍 /api/sync/outlook-initial (reconciling) called');
    const user = await db.getUser(userId);

    if (!user.access_token) {
      return res.status(400).json({ error: 'Outlook not connected', message: 'User must authenticate with Microsoft first' });
    }

    let accessToken;
    try {
      accessToken = await getValidAccessToken(user);
    } catch (tokenErr) {
      console.error('🔒 Token refresh failed:', tokenErr.message);
      return res.status(401).json({ error: 'Outlook re-authentication required', details: tokenErr.message, action: 'reauthenticate' });
    }

    // ── 1. Fetch latest Outlook events (full window) ──────────────────────────
    const now = new Date();
    const windowStart = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate()).toISOString();
    const windowEnd   = new Date(now.getFullYear() + 2, now.getMonth(), now.getDate()).toISOString();

    console.log(`🔄 Fetching Outlook events for ${user.email} (${windowStart.slice(0,10)} → ${windowEnd.slice(0,10)})…`);
    const outlookEvents = await outlookApi.getOutlookCalendarEvents(accessToken, windowStart, windowEnd);
    console.log(`📥 Outlook returned ${outlookEvents.length} events`);

    // ── 2. Upsert / cancel each returned event ────────────────────────────────
    let upserted = 0, cancelled = 0, errors = 0;
    const knownOutlookIds = [];

    for (const ev of outlookEvents) {
      try {
        // Never store recurring-series masters (phantom blocks — see
        // docs/calendar/CALENDAR_RECONCILIATION_2026-07-27.md); the
        // occurrences carry the real slots.
        if (ev.type === 'seriesMaster') continue;
        const eventData = {
          type:           ev.type,
          outlookId:      ev.outlookId || ev.id,
          iCalUId:        ev.iCalUId,
          changeKey:      ev.changeKey,
          lastModifiedAt: ev.lastModifiedAt,
          title:          ev.title || '(No subject)',
          startTime:      ev.startTime,
          endTime:        ev.endTime,
          location:       ev.location || '',
          categories:     ev.categories || [],
          isCancelled:    ev.isCancelled || false,
          // Intake facts (migration 101): online meeting, all-day, response, series.
          isTeamsMeeting: !!ev.isTeamsMeeting,
          teamsJoinLink:  ev.teamsJoinLink || null,
          isAllDay:       ev.isAllDay,
          showAs:         ev.showAs,
          responseStatus: ev.responseStatus,
          isOrganizer:    ev.isOrganizer,
          seriesMasterId: ev.seriesMasterId,
          eventType:      classifyEventType(ev.categories || [], ev.isTeamsMeeting || false),
        };

        if (eventData.isCancelled) {
          cancelled++;
          await db.upsertOutlookEvent(userId, eventData); // soft-deletes locally
        } else {
          knownOutlookIds.push(eventData.outlookId);
          await db.upsertOutlookEvent(userId, eventData);
          upserted++;
        }
      } catch (err) {
        errors++;
        console.error(`❌ Failed to upsert event ${ev.outlookId || ev.id}:`, err.message);
      }
    }

    // ── 3. Reconcile: soft-delete local Outlook records not in the latest fetch ─
    // Threshold-guarded (Phase 3): empty/truncated fetches or abnormal drops
    // block the deletion batch instead of wiping the window.
    const reconcileResult = await db.reconcileOutlookWindowSafe(userId, windowStart, windowEnd, knownOutlookIds, {
      fetchComplete: outlookEvents._fetchComplete !== false,
      source: 'outlook_reconcile',
    });
    const pruned = reconcileResult.pruned;
    if (reconcileResult.blocked) {
      const { recordSafetyBlock } = require('./sync-safety');
      await recordSafetyBlock({ db, storeNotification: storeNotificationLazy }, {
        source: 'outlook_reconcile', reason: reconcileResult.reason,
        stats: reconcileResult.stats, userId,
      });
      console.warn(`🛑 Initial-sync reconcile blocked (${reconcileResult.reason}) — ${reconcileResult.candidateCount} candidate deletions skipped`);
    } else {
      console.log(`🧹 Reconcile: ${pruned.length} stale Outlook records soft-deleted`);
      pruned.forEach(r => console.log(`   ↳ removed: "${r.title}" (${String(r.start_time).slice(0,10)}) outlook_id=${r.outlook_id}`));
    }

    // ── 4. Deduplicate any surviving duplicates ───────────────────────────────
    const deduped = await db.deduplicateOutlookEvents(userId);
    if (deduped.length > 0) {
      console.log(`🔀 Dedup: ${deduped.length} duplicate Outlook records removed`);
    }

    // Intake (1 Dec 2026): classify the synced Outlook blocks for review now.
    await require('./block-review-routes').sweepForUser(userId);

    console.log(`✅ Initial sync done — upserted=${upserted}, cancelled=${cancelled}, pruned=${pruned.length}, dupes=${deduped.length}, errors=${errors}`);

    res.json({
      ok: true,
      message: 'Outlook sync completed (reconciled)',
      eventsFromOutlook: outlookEvents.length,
      upserted,
      cancelled,
      staleRemoved: pruned.length,
      duplicatesRemoved: deduped.length,
      errors,
      safety: reconcileResult.blocked
        ? { blocked: true, reason: reconcileResult.reason, skippedDeletions: reconcileResult.candidateCount }
        : { blocked: false },
    });

  } catch (error) {
    console.error('Outlook sync error:', error);
    res.status(500).json({ error: 'Sync failed', details: error.message });
  } finally {
    syncInProgress.delete(userId);
  }
});

// ===== PHASE 3: GET SYNCED EVENTS =====

/**
 * GET /api/events
 * Returns all events in the app calendar
 * Includes both user-created and Outlook-synced events
 * Optional ?from=<ISO>&to=<ISO>: only events that START in [from, to) — the
 * calendar's reloads and polls ask for the weeks around the one on screen
 * instead of the whole history (P-03). Both or neither; at most 400 days.
 */
const EVENTS_WINDOW_MAX_MS = 400 * 86400000;
router.get('/api/events', requireAuth, async (req, res) => {
  try {
    const { from, to } = req.query;
    let filters = {};
    if (from !== undefined || to !== undefined) {
      const f = new Date(String(from || '')), t = new Date(String(to || ''));
      if (typeof from !== 'string' || typeof to !== 'string' || isNaN(f.getTime()) || isNaN(t.getTime())
          || t <= f || t - f > EVENTS_WINDOW_MAX_MS) {
        return res.status(400).json({ error: 'from and to must be dates, from before to, at most 400 days apart' });
      }
      filters = { startFrom: f.toISOString(), startBefore: t.toISOString() };
    }
    const events = await db.getEvents(req.session.userId, filters);

    res.json({
      count: events.length,
      events: events,
      ...(filters.startFrom ? { window: { from: filters.startFrom, to: filters.startBefore } } : {}),
      message: `Retrieved ${events.length} events`
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get events' });
  }
});

/**
 * GET /api/events/outlook-only
 * Returns only Outlook-synced events
 * Useful for showing sync status
 */
router.get('/api/events/outlook-only', requireAuth, async (req, res) => {
  try {
    const events = await db.getEvents(req.session.userId);
    // Events from Outlook have an outlook_id field set
    const outlookEvents = events.filter(e => e.outlook_id);

    res.json({
      count: outlookEvents.length,
      events: outlookEvents,
      message: `${outlookEvents.length} events synced from Outlook`
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get Outlook events' });
  }
});

// ===== PHASE 4: CREATE EVENTS IN APP (LOCAL ONLY) =====

/**
 * POST /api/events
 * Create a new event in the app
 * Does NOT sync to Outlook yet (user has control)
 */
router.post('/api/events', requireAuth, async (req, res) => {
  try {
    const { title, start, end, description, location } = req.body;

    if (!title || !start || !end) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['title', 'start', 'end']
      });
    }

    const event = await db.createEvent(
      req.session.userId,
      {
        title,
        description,
        startTime: start,
        endTime: end,
        location,
        eventType: 'therapy',
        clientName: ''
      }
    );

    res.json({
      message: 'Event created',
      event: event,
      nextStep: 'Event is now in your calendar. You can sync to Outlook when ready.'
    });

  } catch (error) {
    console.error('Event creation error:', error);
    res.status(500).json({ error: 'Failed to create event' });
  }
});

// ===== DELTA SYNC (incremental — only what changed since last run) =====

/**
 * POST /api/sync/outlook-delta
 *
 * Called by the background poller every 5 minutes (and can be triggered
 * manually). Uses the stored deltaToken to ask Graph "what changed?" and
 * upserts / deletes only those events. Much faster than a full re-sync.
 *
 * On first call (no stored token) it bootstraps by running a full delta
 * pass to obtain the initial token — no duplicate imports.
 */
router.post('/api/sync/outlook-delta', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    // Sync settings (081): a manual run, so only on/off applies, plus the cutoff.
    const syncPrefsMod = require('./sync-preferences');
    const deltaPrefs = await syncPrefsMod.effectiveOrNull(db, userId);
    if (!syncPrefsMod.allows(deltaPrefs, 'outlook_to_portal', { manual: true })) {
      return res.status(409).json({ error: 'Outlook → portal sync is switched off in your Sync settings', code: 'sync_held' });
    }
    const user = await db.getUser(userId);
    const accessToken = await getValidAccessToken(user);
    const state = await db.getDeltaState(userId);
    const storedToken = state ? state.delta_token : null;

    console.log(`🔄 Delta sync for ${req.session.userEmail} (token: ${storedToken ? 'stored' : 'bootstrap'})`);

    let deltaResult;
    try {
      deltaResult = await outlookApi.getOutlookCalendarDelta(accessToken, storedToken);
    } catch (deltaErr) {
      const status = deltaErr.response?.status;
      if ((status === 400 || status === 410) && storedToken) {
        // Stale / invalid delta token — clear it and bootstrap fresh rather than 500ing
        console.warn(`⚠️  Delta token stale (${status}) — clearing and re-bootstrapping`);
        await db.saveDeltaState(userId, null);
        deltaResult = await outlookApi.getOutlookCalendarDelta(accessToken, null);
      } else {
        throw deltaErr;
      }
    }
    const { deleted, deltaToken: newToken } = deltaResult;
    const { kept: changed } = await syncPrefsMod.applyOutlookCutoff(db, userId, deltaResult.changed, deltaPrefs.outlook_to_portal.syncFrom);

    let upserted = 0, cancelled = 0, removed = 0;

    for (const ev of changed) {
      if (ev.type === 'seriesMaster') continue;
      if (ev.isCancelled) {
        // isCancelled = organizer cancelled the meeting — soft-delete locally.
        const gone = await db.softDeleteEventByOutlookId(userId, ev.outlookId);
        if (gone) { cancelled++; console.log(`🚫 Cancelled: "${ev.title}" (${ev.outlookId})`); }
      } else {
        await db.upsertOutlookEvent(userId, {
          ...ev,
          eventType: classifyEventType(ev.categories || [], ev.isTeamsMeeting || false),
        });
        upserted++;
      }
    }

    if (upserted > 0) await require('./block-review-routes').sweepForUser(userId);

    // @removed = event hard-deleted in Outlook — behind the deletion-volume
    // guard. When blocked, the delta token is NOT saved so the same deletions
    // are re-presented next sync (nothing is silently lost).
    let safety = { blocked: false };
    if (deleted.length > 0) {
      const { assessDeletionSafety, recordSafetyBlock } = require('./sync-safety');
      const linked = await db.pool.query(
        `SELECT COUNT(*) AS n FROM events
         WHERE user_id = $1 AND source = 'outlook' AND outlook_id IS NOT NULL
           AND (is_deleted IS NULL OR is_deleted = FALSE)`, [userId]);
      const verdict = assessDeletionSafety({
        source: 'outlook_delta',
        fetchComplete: !!newToken,
        liveCount: Number(linked.rows[0].n) - deleted.length,
        deletionCandidates: deleted.length,
        localLinkedCount: Number(linked.rows[0].n),
      });
      if (!verdict.safe) {
        safety = { blocked: true, reason: verdict.reason, skippedDeletions: deleted.length };
        await recordSafetyBlock({ db, storeNotification: storeNotificationLazy }, {
          source: 'outlook_delta', reason: verdict.reason, stats: verdict.stats, userId,
        });
      }
    }
    if (!safety.blocked) {
      for (const outlookId of deleted) {
        const gone = await db.softDeleteEventByOutlookId(userId, outlookId);
        if (gone) {
          removed++;
          console.log(`🗑️  Deleted from Outlook: ${outlookId}`);
        }
      }
    }

    if (newToken && !safety.blocked) {
      await db.saveDeltaState(userId, newToken);
    }

    console.log(`✅ Delta sync done — upserted=${upserted}, cancelled=${cancelled}, removed=${removed}${safety.blocked ? ` (⛔ ${safety.skippedDeletions} deletions blocked: ${safety.reason})` : ''}`);

    res.json({
      ok: true,
      upserted,
      cancelled,
      removed,
      safety,
      message: `Delta sync complete: ${upserted} updated, ${cancelled} cancelled, ${removed} removed`
    });

  } catch (err) {
    console.error('Delta sync error:', err.message);
    res.status(500).json({ error: 'Delta sync failed', details: err.message });
  }
});

// ===== OUTLOOK WEBHOOK ENDPOINT =====
// Receives real-time change notifications from Microsoft Graph.
// Requires WEBHOOK_BASE_URL + WEBHOOK_CLIENT_STATE env vars to be configured
// and a publicly accessible HTTPS URL (not usable on localhost).
//
// Flow:
//   1. On subscription creation, Graph sends a validation POST with ?validationToken
//      — we must echo it back as text/plain within a few seconds.
//   2. For subsequent change notifications, Graph posts a JSON body with
//      subscription details. We verify clientState then run a targeted delta sync.

router.post(
  '/api/webhooks/outlook',
  require('express').raw({ type: '*/*' }),   // raw body — Graph sends JSON as text
  async (req, res) => {
    // Step 1 — subscription validation
    if (req.query.validationToken) {
      return res
        .set('Content-Type', 'text/plain; charset=utf-8')
        .send(req.query.validationToken);
    }

    // Respond 202 immediately — Graph requires < 3 s response time
    res.sendStatus(202);

    // Step 2 — process notification payload asynchronously
    setImmediate(async () => {
      try {
        const body          = JSON.parse(req.body.toString('utf8'));
        const notifications = body.value || [];
        const clientState   = process.env.WEBHOOK_CLIENT_STATE || 'opal-scheduler-webhook';

        for (const notification of notifications) {
          if (notification.clientState !== clientState) continue;

          // Subscription map shared with server.js via webhook-state.js
          // (no require('./server') — that was circular and untestable)
          const { webhookSubscriptions } = require('./webhook-state');
          const userId = webhookSubscriptions.get(notification.subscriptionId);
          if (!userId) continue;

          // Trigger an immediate delta sync for this user so changes appear at once
          console.log(`🔔 Webhook notification received — triggering delta sync for ${userId}`);
          // Live accounts only (audit M-4), as the 90-second poller: a
          // suspended or deactivated user's tokens are never refreshed or used.
          const { rows } = await db.pool.query(
            `SELECT id, email, access_token, refresh_token, token_expires_at FROM users
              WHERE id = $1 AND is_active = TRUE AND account_status = 'active'`,
            [userId]
          );
          if (!rows.length) continue;
          // Sync settings (081): a push is automatic — off or manual-only skips it.
          const hookPrefsMod = require('./sync-preferences');
          const hookPrefs = await hookPrefsMod.effectiveOrNull(db, userId);
          if (!hookPrefsMod.allows(hookPrefs, 'outlook_to_portal')) continue;

          const outlookApi  = require('./outlook-oauth');
          const state       = await db.getDeltaState(userId);
          let   storedToken = state?.delta_token || null;
          const user        = rows[0];
          let   accessToken;
          try {
            if (!user.access_token) throw new Error('no token');
            // Tokens are stored encrypted ("enc:…") when TOKEN_ENCRYPTION_KEY is
            // set — staging and production. This raw read must decrypt them as
            // db.getUser() and the poller do; sending the ciphertext to Graph got
            // a 401 on every push, so changes waited for the 90-second poll.
            // decrypt() passes plaintext (development) through unchanged.
            const { decrypt } = require('./crypto-utils');
            const exp = user.token_expires_at ? new Date(user.token_expires_at) : null;
            if (!exp || (exp - Date.now()) < 60000) {
              const refreshed = await outlookApi.refreshAccessToken(decrypt(user.refresh_token));
              await db.updateUserTokens(userId, refreshed.accessToken, refreshed.refreshToken, refreshed.expiresIn);
              accessToken = refreshed.accessToken;
            } else {
              accessToken = decrypt(user.access_token);
            }
          } catch (_) { continue; }

          try {
            const hookDelta = await outlookApi.getOutlookCalendarDelta(accessToken, storedToken);
            const { deleted, deltaToken: newToken } = hookDelta;
            const { kept: changed } = await hookPrefsMod.applyOutlookCutoff(db, userId, hookDelta.changed, hookPrefs.outlook_to_portal.syncFrom);

            let upserted = 0, removed = 0;
            const BATCH = 20;
            for (let i = 0; i < changed.length; i += BATCH) {
              await Promise.all(changed.slice(i, i + BATCH).map(async ev => {
                if (ev.isCancelled) { await db.softDeleteEventByOutlookId(userId, ev.outlookId); }
                else                {
                  await db.upsertOutlookEvent(userId, {
                    ...ev,
                    eventType: classifyEventType(ev.categories || [], ev.isTeamsMeeting || false),
                  });
                  upserted++;
                }
              }));
            }
            // Deletion-volume guard (same as the poller): blocked ⇒ skip the
            // batch AND skip the token save so deletions re-present next sync.
            let webhookDeleteBlocked = false;
            if (deleted.length > 0) {
              const { assessDeletionSafety, recordSafetyBlock } = require('./sync-safety');
              const linked = await db.pool.query(
                `SELECT COUNT(*) AS n FROM events
                 WHERE user_id = $1 AND source = 'outlook' AND outlook_id IS NOT NULL
                   AND (is_deleted IS NULL OR is_deleted = FALSE)`, [userId]);
              const verdict = assessDeletionSafety({
                source: 'outlook_delta',
                fetchComplete: !!newToken,
                liveCount: Number(linked.rows[0].n) - deleted.length,
                deletionCandidates: deleted.length,
                localLinkedCount: Number(linked.rows[0].n),
              });
              if (!verdict.safe) {
                webhookDeleteBlocked = true;
                await recordSafetyBlock({ db, storeNotification: storeNotificationLazy }, {
                  source: 'outlook_delta', reason: verdict.reason, stats: verdict.stats, userId,
                });
              }
            }
            if (!webhookDeleteBlocked) {
              for (let i = 0; i < deleted.length; i += BATCH) {
                await Promise.all(deleted.slice(i, i + BATCH).map(async id => {
                  const g = await db.softDeleteEventByOutlookId(userId, id);
                  if (g) removed++;
                }));
              }
            }
            if (newToken && !webhookDeleteBlocked) await db.saveDeltaState(userId, newToken);
            console.log(`✅ Webhook delta sync: +${upserted} updated, -${removed} removed`);

            const { getIo } = require('./webhook-state');
            const io = getIo();
            if (io && (upserted > 0 || removed > 0)) {
              io.to(`user:${userId}`).emit('calendarUpdated', { upserted, cancelled: 0, removed });
            }
          } catch (deltaErr) {
            // Stale token — clear so next poll re-bootstraps
            if (deltaErr.response?.status === 400 || deltaErr.response?.status === 410) {
              await db.saveDeltaState(userId, null);
            }
          }
        }
      } catch (err) {
        console.error('⚠️  Webhook processing error:', err.message);
      }
    });
  }
);

// ===== SYNC STATUS =====

/**
 * GET /api/calendar/reconcile?start=YYYY-MM-DD&end=YYYY-MM-DD
 * Owner/admin debug: compares Microsoft Graph (source of truth) with the
 * local mirror for the CALLER's connected mailbox. Read-only; REDACTED —
 * returns ids/times/counts only, never subjects or bodies.
 */
router.get('/api/calendar/reconcile', requireAuth, requireRole('owner', 'admin'), async (req, res) => {
  try {
    const { start, end } = req.query;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) {
      return res.status(400).json({ error: 'start and end required (YYYY-MM-DD)' });
    }
    const user = await db.getUser(req.session.userId);
    if (!user?.access_token) return res.status(409).json({ error: 'No Outlook connection on this account' });
    const axios = require('axios'); // was missing — success path threw ReferenceError → 500
    // Perth week boundaries → UTC
    const sUtc = new Date(start + 'T00:00:00+08:00').toISOString();
    const eUtc = new Date(end + 'T23:59:59+08:00').toISOString();
    const accessToken = await getValidAccessToken(user);

    // Graph truth (expanded occurrences; masters never appear in calendarView)
    let gItems = [];
    let url = `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${encodeURIComponent(sUtc)}&endDateTime=${encodeURIComponent(eUtc)}&$top=200&$select=id,start,end,isCancelled,type`;
    while (url) {
      const r = await axios.get(url, { headers: { Authorization: `Bearer ${accessToken}` } });
      gItems.push(...(r.data.value || []));
      url = r.data['@odata.nextLink'] || null;
    }
    const gActive = gItems.filter(i => !i.isCancelled);
    const gIds = new Set(gActive.map(i => i.id));

    const { rows: local } = await db.pool.query(
      `SELECT id, outlook_id, start_time, end_time, source, event_type,
              COALESCE(is_deleted,false) AS is_deleted
         FROM events WHERE user_id = $1 AND start_time >= $2 AND start_time <= $3`,
      [user.id, sUtc, eUtc]);
    const activeLocal = local.filter(r => !r.is_deleted);
    const localIds = new Set(activeLocal.filter(r => r.outlook_id).map(r => r.outlook_id));

    res.json({
      window: { start: sUtc, end: eUtc, timezone: 'Australia/Perth' },
      outlookActive: gActive.length,
      localActive: activeLocal.length,
      localTombstoned: local.length - activeLocal.length,
      matches: activeLocal.filter(r => r.outlook_id && gIds.has(r.outlook_id)).length,
      appEventsNotInOutlook: activeLocal
        .filter(r => r.outlook_id && !gIds.has(r.outlook_id))
        .map(r => ({ localId: r.id, outlookId: r.outlook_id, start: r.start_time, type: r.event_type })),
      outlookEventsMissingFromApp: gActive
        .filter(i => !localIds.has(i.id))
        .map(i => ({ outlookId: i.id, start: i.start?.dateTime, graphType: i.type })),
      appInternalEvents: activeLocal.filter(r => !r.outlook_id).length,
    });
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('calendar reconcile error:', err.response?.status || err.message);
    res.status(500).json({ error: 'Reconcile failed' });
  }
});

/**
 * GET /api/sync-status
 * Check if Outlook is connected and last sync time
 */
router.get('/api/sync-status', requireAuth, async (req, res) => {
  try {
    const user = await db.getUser(req.session.userId);
    // Counts only — this runs on every page load and every freshness poll,
    // and loading the whole event history to count it was the single
    // heaviest query in the first minutes after a refresh.
    const counts = await db.countEvents(req.session.userId);
    const outlookCount = counts.outlook;

    // STRICTLY PER-USER (Stage 2 fix). The old org-wide fallback reported
    // "connected" with ANOTHER member's mailbox whenever anyone in the org
    // had a token — suppressing the Connect banner for a new therapist and
    // leaving them an empty calendar under a green pill showing someone
    // else's email. Never report a connection the signed-in user does not
    // personally have.
    const outlookConnected = !!user.access_token;
    // The connected MAILBOX may differ from the portal email (shared/admin
    // mailboxes) — prefer the recorded mailbox address.
    const connectedEmail = outlookConnected
      ? (user.outlook_connected_email || user.email)
      : null;

    // Real last-sync time for honest freshness display (Stage 2).
    const delta = await db.pool.query(
      'SELECT last_synced_at FROM outlook_delta_state WHERE user_id = $1', [req.session.userId]);
    const lastSyncedAt = delta.rows[0]?.last_synced_at || null;

    res.json({
      outlookConnected,
      connectedAs:        connectedEmail,
      lastSyncedAt,
      totalEvents:        counts.total,
      outlookSyncedEvents: outlookCount,
      status: !outlookConnected ? 'not_connected'
        : (outlookCount > 0 ? 'synced'
        : (lastSyncedAt ? 'synced_empty' : 'waiting_first_sync')),
      message: !outlookConnected ? 'Outlook is not connected for your account'
        : outlookCount > 0
          ? `${outlookCount} events synced from Outlook`
          : (lastSyncedAt ? 'Synced — no events in the mirror window yet' : 'Waiting for first sync'),
    });
  } catch (error) {
    console.error('Sync status error:', error);
    res.status(500).json({ error: 'Failed to get sync status' });
  }
});

/**
 * GET /api/sync/diagnostics
 *
 * Returns a health snapshot of the local sync state:
 * - Outlook event counts, ghost candidates, possible duplicates
 * - Last 10 sync_log errors
 *
 * Useful for diagnosing sync drift without reading the full DB.
 */
router.get('/api/sync/diagnostics', requireAuth, requireRole('owner', 'admin'), async (req, res) => {
  try {
    const pool = db.pool;

    // Overall event stats
    const statsResult = await pool.query(`
      SELECT
        COUNT(*)                                                          AS "totalEvents",
        COUNT(*) FILTER (WHERE is_deleted IS NOT TRUE)                   AS "activeEvents",
        COUNT(*) FILTER (WHERE is_deleted = TRUE)                        AS "deletedEvents",
        COUNT(*) FILTER (WHERE outlook_id IS NULL AND is_deleted IS NOT TRUE) AS "eventsWithoutOutlookId",
        COUNT(*) FILTER (WHERE splose_id  IS NULL AND is_deleted IS NOT TRUE) AS "eventsWithoutSploseId"
      FROM events
    `);

    // Possible duplicates — same outlook_id appearing more than once
    const dupResult = await pool.query(`
      SELECT outlook_id, COUNT(*) AS count, ARRAY_AGG(id) AS event_ids
      FROM events
      WHERE outlook_id IS NOT NULL
      GROUP BY outlook_id
      HAVING COUNT(*) > 1
      ORDER BY count DESC
      LIMIT 20
    `);

    // Ghost candidates — active Outlook-sourced events not synced in the last 3 hours
    const ghostResult = await pool.query(`
      SELECT COUNT(*) AS "ghostCandidates"
      FROM events
      WHERE source = 'outlook'
        AND (is_deleted IS NULL OR is_deleted = FALSE)
        AND outlook_id IS NOT NULL
        AND (synced_at IS NULL OR synced_at < NOW() - INTERVAL '3 hours')
    `);

    // Last 10 sync_log errors
    const errResult = await pool.query(`
      SELECT id, event_id, action, source, target, error_message, created_at
      FROM sync_log
      WHERE status = 'error'
      ORDER BY created_at DESC
      LIMIT 10
    `);

    // Last delta sync timestamp per user
    const deltaResult = await pool.query(`
      SELECT u.email, d.last_synced_at
      FROM outlook_delta_state d
      JOIN users u ON u.id = d.user_id
      ORDER BY d.last_synced_at DESC NULLS LAST
      LIMIT 1
    `);

    const stats = statsResult.rows[0];
    const { syncSafetyState } = require('./sync-safety');
    res.json({
      featureFlags: require('./feature-flags').featureFlagState(),
      syncSafety: syncSafetyState,
      outlookSync: {
        lastSyncAt:             deltaResult.rows[0]?.last_synced_at || null,
        totalEvents:            Number(stats.totalEvents),
        activeEvents:           Number(stats.activeEvents),
        deletedEvents:          Number(stats.deletedEvents),
        eventsWithoutOutlookId: Number(stats.eventsWithoutOutlookId),
        eventsWithoutSploseId:  Number(stats.eventsWithoutSploseId),
      },
      possibleDuplicates: dupResult.rows,
      ghostCandidates:    Number(ghostResult.rows[0]?.ghostCandidates || 0),
      syncErrors:         errResult.rows,
    });
  } catch (err) {
    console.error('Sync diagnostics error:', err.message);
    res.status(500).json({ error: 'Failed to get sync diagnostics', details: err.message });
  }
});

/**
 * GET /api/sync/reconcile?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 *
 * DEV TOOL — calendar comparison report.
 * Fetches live Outlook events for the given date range, compares them against
 * the local DB, and returns a structured diff showing matched, missing, stale,
 * duplicate, cancelled, and app-created records.
 * Useful for diagnosing why the app calendar differs from Outlook.
 */
router.get('/api/sync/reconcile', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required (YYYY-MM-DD)' });
    }

    const user = await db.getUser(userId);
    const accessToken = await getValidAccessToken(user);

    const windowStart = new Date(startDate + 'T00:00:00Z').toISOString();
    const windowEnd   = new Date(endDate   + 'T23:59:59Z').toISOString();

    // 1. Live Outlook events for the window
    const outlookEvents = await outlookApi.getOutlookCalendarEvents(accessToken, windowStart, windowEnd);
    const outlookMap = new Map();
    for (const ev of outlookEvents) {
      outlookMap.set(ev.outlookId || ev.id, ev);
    }

    // 2. Local DB records for the window (including soft-deleted, so we can surface them)
    const allLocal = await db.pool.query(`
      SELECT * FROM events
      WHERE user_id = $1
        AND start_time >= $2 AND start_time <= $3
      ORDER BY start_time ASC
    `, [userId, windowStart, windowEnd]);

    const rows = allLocal.rows;

    // 3. Build the report
    const report = {
      window: { startDate, endDate },
      summary: { outlook: outlookEvents.length, local: rows.length },
      items: [],
    };

    const seenOutlookIds = new Set();

    for (const local of rows) {
      const oid = local.outlook_id;
      const outlookMatch = oid ? outlookMap.get(oid) : null;
      seenOutlookIds.add(oid);

      let status;
      if (local.is_deleted) {
        status = outlookMatch ? 'soft_deleted_but_in_outlook' : 'soft_deleted';
      } else if (local.source === 'app' && !oid) {
        status = 'app_only';
      } else if (local.source === 'app' && oid && !outlookMatch) {
        status = 'app_created_outlook_deleted';
      } else if (!oid) {
        status = 'no_outlook_id';
      } else if (!outlookMatch) {
        status = 'stale_missing_in_outlook';
      } else {
        const titleMatch   = (local.title || '') === (outlookMatch.title || '');
        const startMatch   = String(local.start_time).slice(0,19) === String(outlookMatch.startTime || '').slice(0,19);
        const changedFields = [];
        if (!titleMatch) changedFields.push('title');
        if (!startMatch) changedFields.push('start_time');
        status = changedFields.length > 0 ? 'matched_with_diff' : 'matched';
      }

      report.items.push({
        status,
        local: {
          id:          local.id,
          source:      local.source,
          is_deleted:  local.is_deleted,
          title:       local.title,
          start:       local.start_time,
          end:         local.end_time,
          outlook_id:  local.outlook_id,
          ical_uid:    local.outlook_ical_uid,
          change_key:  local.outlook_change_key,
          synced_at:   local.synced_at,
        },
        outlook: outlookMatch ? {
          id:          outlookMatch.outlookId || outlookMatch.id,
          iCalUId:     outlookMatch.iCalUId,
          changeKey:   outlookMatch.changeKey,
          title:       outlookMatch.title,
          start:       outlookMatch.startTime,
          end:         outlookMatch.endTime,
          isCancelled: outlookMatch.isCancelled,
          showAs:      outlookMatch.showAs,
          type:        outlookMatch.type,
          lastModifiedAt: outlookMatch.lastModifiedAt,
        } : null,
      });
    }

    // 4. Outlook events with no matching local record
    for (const [oid, ev] of outlookMap) {
      if (!seenOutlookIds.has(oid)) {
        report.items.push({
          status: ev.isCancelled ? 'outlook_cancelled_no_local' : 'in_outlook_missing_locally',
          local: null,
          outlook: {
            id:          ev.outlookId || ev.id,
            iCalUId:     ev.iCalUId,
            changeKey:   ev.changeKey,
            title:       ev.title,
            start:       ev.startTime,
            end:         ev.endTime,
            isCancelled: ev.isCancelled,
            showAs:      ev.showAs,
            type:        ev.type,
            lastModifiedAt: ev.lastModifiedAt,
          },
        });
      }
    }

    // Sort by start time
    report.items.sort((a, b) => {
      const ta = a.local?.start || a.outlook?.start || '';
      const tb = b.local?.start || b.outlook?.start || '';
      return ta < tb ? -1 : ta > tb ? 1 : 0;
    });

    // Compute summary counts
    const counts = {};
    for (const item of report.items) {
      counts[item.status] = (counts[item.status] || 0) + 1;
    }
    report.summary.byStatus = counts;

    console.log(`🔍 Reconcile (${startDate} → ${endDate}): ${JSON.stringify(counts)}`);
    res.json(report);

  } catch (err) {
    console.error('Reconcile error:', err.message);
    res.status(500).json({ error: 'Reconcile failed', details: err.message });
  }
});

/**
 * POST /api/sync/cleanup
 *
 * ONE-TIME CLEANUP — soft-deletes all local Outlook-sourced records that are
 * not present in the current Outlook calendar (full 4-year window). Preserves
 * app-created events. Safe to run multiple times. Returns a summary log.
 */
router.post('/api/sync/cleanup', requireAuth, async (req, res) => {
  try {
    const userId = req.session.userId;
    const dryRun = req.query.dryRun === '1' || req.body?.dryRun === true;
    const user = await db.getUser(userId);
    const accessToken = await getValidAccessToken(user);

    const now = new Date();
    const windowStart = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate()).toISOString();
    const windowEnd   = new Date(now.getFullYear() + 2, now.getMonth(), now.getDate()).toISOString();

    console.log(`🧹 Running one-time cleanup for ${user.email}${dryRun ? ' (DRY RUN)' : ''}…`);

    // Fetch full Outlook event set
    const outlookEvents = await outlookApi.getOutlookCalendarEvents(accessToken, windowStart, windowEnd);
    const knownIds = outlookEvents
      .filter(ev => !ev.isCancelled)
      .map(ev => ev.outlookId || ev.id);

    // Safety gate: refuse batch deletion on empty/truncated fetches. Cleanup is
    // manual and intentionally allowed to exceed the automatic-cycle volume
    // thresholds, but never on unusable upstream evidence.
    if (outlookEvents._fetchComplete === false || knownIds.length === 0) {
      const { recordSafetyBlock } = require('./sync-safety');
      const reason = knownIds.length === 0 ? 'empty_remote_result' : 'incomplete_fetch';
      await recordSafetyBlock({ db, storeNotification: storeNotificationLazy }, {
        source: 'cleanup', reason,
        stats: { liveCount: knownIds.length, fetchComplete: outlookEvents._fetchComplete !== false, deletionCandidates: null, localLinkedCount: null },
        userId,
      });
      return res.status(409).json({ ok: false, blocked: true, reason,
        message: 'Cleanup refused: Outlook returned an empty or truncated event list. No events were deleted.' });
    }

    // Dry run: report what WOULD be removed, change nothing.
    if (dryRun) {
      const { rows: wouldDelete } = await db.pool.query(`
        SELECT id, title, outlook_id, start_time FROM events
        WHERE user_id = $1 AND source = 'outlook' AND outlook_id IS NOT NULL
          AND (is_deleted IS NULL OR is_deleted = FALSE)
          AND outlook_id != ALL($2::text[])
      `, [userId, knownIds]);
      return res.json({
        ok: true, dryRun: true,
        wouldRemoveStale: wouldDelete.length,
        wouldRemoveCancelled: outlookEvents.filter(e => e.isCancelled).length,
        staleSample: wouldDelete.slice(0, 20).map(r => ({ title: r.title, start: r.start_time })),
      });
    }

    // Mark cancelled Outlook events as deleted locally
    let cancelledCount = 0;
    for (const ev of outlookEvents.filter(e => e.isCancelled)) {
      const r = await db.softDeleteEventByOutlookId(userId, ev.outlookId || ev.id);
      if (r) cancelledCount++;
    }

    // Soft-delete all stale Outlook-sourced local records
    const staleRows = await db.cleanupStaleOutlookEvents(userId, knownIds);

    // Dedup duplicates
    const dupeRows = await db.deduplicateOutlookEvents(userId);

    const log = staleRows.map(r => ({ title: r.title, outlook_id: r.outlook_id, start: r.start_time }));

    console.log(`✅ Cleanup complete: ${staleRows.length} stale, ${cancelledCount} cancelled, ${dupeRows.length} dupes removed`);
    if (log.length > 0) {
      log.forEach(r => console.log(`   ↳ "${r.title}" (${String(r.start).slice(0,10)}) ${r.outlook_id}`));
    }

    res.json({
      ok: true,
      staleRemoved: staleRows.length,
      cancelledRemoved: cancelledCount,
      duplicatesRemoved: dupeRows.length,
      removedEvents: log,
    });

  } catch (err) {
    console.error('Cleanup error:', err.message);
    res.status(500).json({ error: 'Cleanup failed', details: err.message });
  }
});

/**
 * GET /api/outlook/categories
 * Returns the user's Outlook master category list with colour presets.
 * Used to colour-code calendar events using Ann's own Outlook category scheme.
 */
router.get('/api/outlook/categories', requireAuth, async (req, res) => {
  try {
    const user = await db.getUser(req.session.userId);
    const accessToken = await getValidAccessToken(user);
    const axios = require('axios');
    const response = await axios.get('https://graph.microsoft.com/v1.0/me/outlook/masterCategories', {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10000,
    });
    res.json({ data: response.data.value || [] });
  } catch (err) {
    console.error('Outlook categories error:', err.message);
    res.status(500).json({ error: 'Failed to fetch Outlook categories', details: err.message });
  }
});

// ═══════════════════════════════════════════════════════════
//  SPLOSE API ROUTES
//  All routes are auth-guarded and proxy to the Splose v1 API.
//  The frontend never calls Splose directly — all calls go
//  through here so the API key stays server-side.
// ═══════════════════════════════════════════════════════════

/**
 * GET /api/splose/status
 * Quick connection test — confirms key is valid.
 */
router.get('/api/splose/status', requireAuth, denySploseToReadOnly, async (req, res) => {
  const userId = req.user?.id || req.session?.userId;
  try {
    const result = await sploseApi.testConnection();
    recordSploSuccess();
    res.json({ ...result, syncState: sploSyncState });
  } catch (err) {
    recordSploFailure(err.message);
    if (userId) {
      storeNotificationLazy(userId, {
        type: 'splose_sync_failed',
        title: 'Splose connection failed',
        message: `Could not connect to Splose: ${err.message}. Calendar data may be out of date. Check Settings → Integrations.`,
        severity: 'error',
        relatedEntity: 'integration',
        actionPayload: { action: 'retry_splose_sync', path: '/api/splose/status' },
      }).catch(() => {});
    }
    res.status(500).json({ ok: false, message: err.message, syncState: sploSyncState });
  }
});

/**
 * GET /api/splose/sync-status
 * Returns current in-process Splose sync health without triggering a live call.
 * calendarSyncEnabled tells the frontend whether Splose appointments still
 * feed the calendar (legacy coupling) or Splose is patients-only — the header
 * pill and loadSploseAppointmentsIntoSessions read this flag.
 */
router.get('/api/splose/sync-status', requireAuth, denySploseToReadOnly, (req, res) => {
  res.json({
    ...sploSyncState,
    calendarSyncEnabled: require('./feature-flags').isSploseCalendarSyncEnabled(),
    draftSyncEnabled: require('./feature-flags').isSploseDraftSyncEnabled(),
  });
});

/**
 * GET /api/splose/services
 * Returns all services (appointment + support-activity types).
 */
router.get('/api/splose/services', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    const services = await sploseApi.getServices();
    res.json({ data: services });
  } catch (err) {
    console.error('Splose services error:', err.message);
    res.status(500).json({ error: 'Failed to fetch services', details: err.message });
  }
});

/**
 * GET /api/splose/practitioners
 */
router.get('/api/splose/practitioners', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    const practitioners = await sploseApi.getPractitioners();
    res.json({ data: practitioners });
  } catch (err) {
    console.error('Splose practitioners error:', err.message);
    res.status(500).json({ error: 'Failed to fetch practitioners', details: err.message });
  }
});

/**
 * GET /api/splose/locations
 */
router.get('/api/splose/locations', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    const locations = await sploseApi.getLocations();
    res.json({ data: locations });
  } catch (err) {
    console.error('Splose locations error:', err.message);
    res.status(500).json({ error: 'Failed to fetch locations', details: err.message });
  }
});

/**
 * Build a formatted address string from an object that may have address components
 * under several possible field names (Splose has changed these across versions).
 * Returns null if not enough information is present.
 */
function buildFormattedAddress(obj) {
  if (!obj) return null;

  // Try a pre-built formatted address first
  if (obj.formattedAddress && obj.formattedAddress.trim()) return obj.formattedAddress.trim();

  // Gather components, trying every possible field name
  const street = obj.addressL1 || obj.address || obj.streetAddress || obj.addressLine1 || obj.street || null;
  const suburb = obj.suburb    || obj.city    || obj.town          || null;
  const state  = obj.state     || obj.province || null;
  const post   = obj.postalCode|| obj.postcode || obj.zip          || null;

  const parts = [street, suburb, state, post].filter(Boolean);
  if (parts.length === 0) return null;

  return parts.join(', ');
}

/**
 * Determine whether a formatted address string is suitable for Google Maps routing.
 * A valid routing address needs at least a street name and suburb/city.
 * We deliberately do NOT require a postcode, state abbreviation, or house number —
 * "Smith Street, Willetton" is good enough for Maps to geocode.
 */
function isRoutableAddress(addr) {
  if (!addr || typeof addr !== 'string') return false;
  const clean = addr.trim();
  if (clean.length < 6) return false;                 // too short to be meaningful
  if (/^(unknown|n\/a|none|tbc|tbd|-+)$/i.test(clean)) return false;
  // Must contain at least one comma (street, suburb) OR two or more words
  return clean.includes(',') || clean.split(/\s+/).length >= 3;
}

/**
 * GET /api/splose/appointments?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&practitionerId=...
 */
router.get('/api/splose/appointments', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('query'), async (req, res) => {
  try {
    const { startDate, endDate, practitionerId } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required (YYYY-MM-DD)' });
    }

    // Fetch appointments first (required), everything else in parallel (non-fatal for enrichment)
    const appointments = await sploseApi.getAppointments(startDate, endDate, practitionerId || null);
    let patients = [], suppItems = [], locations = [];
    await Promise.allSettled([
      sploseApi.getPatients().then(r => require('./client-addresses').overlayAddresses(r, req.user.organisation_id)).then(r => { patients  = r; }).catch(e => console.warn('patients fetch (non-fatal):', e.message)),
      sploseApi.getSupportItems().then(r => { suppItems = r; }).catch(() => {}),
      sploseApi.getLocations().then(r => { locations = r; }).catch(() => {}),
    ]);

    // Build lookup maps
    const patientMap = {};
    patients.forEach(p => { patientMap[p.id] = p; });

    // locationId → { title, address, suburb, state, postalCode }
    const locationMap = {};
    locations.forEach(l => { locationMap[l.id] = l; });

    // Map appointmentId → appointmentAddress from support items (Splose billing address)
    // Support items sometimes carry the actual visit address on NDIS claims.
    const travelAddressMap = {};
    suppItems.forEach(s => {
      // Try every plausible field name for the appointment-level address
      const addr = s.appointmentAddress || s.serviceAddress || s.visitAddress || s.travelAddress || null;
      const apptId = s.appointmentId || s.appointment_id || null;
      if (apptId && addr) travelAddressMap[String(apptId)] = addr;
    });

    // Enrich each appointment
    const enriched = appointments.map(appt => {
      const patientId = appt.patients?.[0]?.patientId;
      const patient   = patientId ? patientMap[patientId] : null;
      const location  = appt.locationId ? locationMap[appt.locationId] : null;

      // ── Splose venue/clinic location ──────────────────────────────────────
      // This is WHERE the session is booked (e.g. the clinic room), NOT necessarily
      // where Ann needs to drive. For mobile visits this may be a "Mobile" type
      // location with no useful address.
      const locationAddress = location ? buildFormattedAddress(location) : null;
      const locationIsMobile = location &&
        /\b(mobile|home visit|community|client.?s?\s*home|client\s*address)\b/i.test(location.title || '');

      // ── Patient home address ──────────────────────────────────────────────
      // Built from every possible Splose patient address field.
      const patientAddress = patient ? buildFormattedAddress(patient) : null;

      // Log what we found for diagnosis (only on first call to avoid log spam)
      if (patient && !patientAddress) {
        // Identifier only — never log patient names/addresses (audit H6)
        console.warn(`[location-debug] Patient ${patient.id} — no routable address found`);
      }

      // ── Billing/travel address from support items ─────────────────────────
      const travelAddress = travelAddressMap[String(appt.id)] || null;

      // ── Best routing address (priority order) ─────────────────────────────
      // 1. Splose billing/travel address (recorded on NDIS claim — most accurate)
      // 2. Patient home address (where mobile visits go)
      // 3. Venue/clinic location — ONLY if it's not a mobile/generic placeholder
      const routingAddress = travelAddress
        || patientAddress
        || (!locationIsMobile ? locationAddress : null)
        || null;

      // Address source label for the frontend
      const addressSource = travelAddress   ? 'splose_billing'
        : patientAddress   ? 'patient_record'
        : locationAddress && !locationIsMobile ? 'splose_location'
        : 'none';

      // Routing validity
      const isRoutable = isRoutableAddress(routingAddress);

      // Missing reason (shown in the detail panel)
      const missingReason = isRoutable ? null
        : travelAddress   ? 'Splose billing address present but not routable'
        : patientAddress  ? 'Patient address present but incomplete (no street address?)'
        : locationIsMobile ? 'Splose location is Mobile — patient address needed'
        : locationAddress  ? 'Splose venue address found but patient-home address unavailable'
        : !patient         ? 'No patient linked to this appointment'
        : 'No address found in Splose (check patient profile)';

      return {
        ...appt,
        patientName:      patient ? `${patient.firstname} ${patient.lastname}` : null,
        // Structured address components
        patientAddress:   patientAddress  || null,
        patientAddressComponents: patient ? {
          street:   patient.addressL1  || null,
          suburb:   patient.suburb     || null,
          state:    patient.state      || null,
          postcode: patient.postalCode || null,
        } : null,
        suburb:           patient?.suburb     || location?.suburb     || null,
        postalCode:       patient?.postalCode || location?.postalCode || null,
        state:            patient?.state      || location?.state      || null,
        // Splose venue context
        locationName:     location?.title     || null,
        locationAddress:  locationAddress     || null,
        locationSuburb:   location?.suburb    || null,
        locationIsMobile: locationIsMobile    || false,
        // Routing fields
        travelAddress,
        routingAddress,
        addressSource,
        isRoutable,
        missingReason:    isRoutable ? null : missingReason,
        // Diagnostic: raw address fields from patient record
        // Raw-field debug payload: development only (was leaking on staging)
        _patientRawAddress: process.env.NODE_ENV === 'development' ? patient?._rawAddressFields : undefined,
      };
    });

    recordSploSuccess();
    res.json({ data: enriched, count: enriched.length });
  } catch (err) {
    console.error('Splose appointments error:', err.message);
    recordSploFailure(err.message);
    const userId = req.user?.id || req.session?.userId;
    if (userId) {
      storeNotificationLazy(userId, {
        type: 'splose_sync_failed',
        title: 'Splose appointment sync failed',
        message: `Calendar data could not be loaded from Splose: ${err.message}. You may be viewing stale data.`,
        severity: 'error',
        relatedEntity: 'integration',
        actionPayload: { action: 'retry_splose_sync' },
      }).catch(() => {});
    }
    res.status(500).json({ error: 'Failed to fetch appointments', details: err.message });
  }
});

/**
 * GET /api/splose/debug/raw-appointment/:id
 * Returns the completely unmodified Splose API response for one appointment.
 * Use this to see exactly what fields Splose sends without any app mapping.
 * Dev/diagnostic only — requires auth.
 */
router.get('/api/splose/debug/raw-appointment/:id', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const c = sploseApi._client ? sploseApi._client() : null;
    if (!c) {
      // Fallback: use axios directly with the same config
      const axios = require('axios');
      const response = await axios.get(
        `${(process.env.SPLOSE_BASE_URL || 'https://api.splose.com')}/v1/appointments/${req.params.id}`,
        { headers: { Authorization: `Bearer ${sploseApi.getApiKey()}` } }
      );
      return res.json({ raw: response.data, source: 'direct-axios' });
    }
    const response = await c.get(`/appointments/${req.params.id}`);
    res.json({ raw: response.data, source: 'splose-client' });
  } catch (err) {
    res.status(500).json({ error: err.message, status: err.response?.status });
  }
});

/**
 * GET /api/splose/debug/raw-patient/:id
 * Returns the completely unmodified Splose API response for one patient.
 * This is the primary diagnostic for seeing which address fields Splose actually sends.
 */
router.get('/api/splose/debug/raw-patient/:id', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const axios = require('axios');
    const response = await axios.get(
      `${(process.env.SPLOSE_BASE_URL || 'https://api.splose.com')}/v1/patients/${req.params.id}`,
      { headers: { Authorization: `Bearer ${sploseApi.getApiKey()}` } }
    );
    const raw = response.data;
    // Highlight all address-related fields so it's easy to spot in the response
    const addressFields = {};
    const addressKeys = ['address', 'addressL1', 'addressL2', 'addressLine1', 'addressLine2',
      'streetAddress', 'street', 'suburb', 'city', 'town', 'state', 'province',
      'postalCode', 'postcode', 'zip', 'country', 'formattedAddress',
      'homeAddress', 'serviceAddress', 'billingAddress', 'primaryAddress',
      'location', 'locationText'];
    addressKeys.forEach(k => { if (raw[k] !== undefined) addressFields[k] = raw[k]; });

    res.json({
      patientId: req.params.id,
      addressFieldsFound: addressFields,
      allFields: Object.keys(raw),
      raw,
    });
  } catch (err) {
    res.status(500).json({ error: err.message, status: err.response?.status });
  }
});

/**
 * GET /api/splose/debug/location-report?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Returns a full location diagnostic table for every appointment in the date range.
 * Shows exactly why each appointment is or isn't routable.
 */
router.get('/api/splose/debug/location-report', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) return res.status(400).json({ error: 'startDate and endDate required' });

    const appointments = await sploseApi.getAppointments(startDate, endDate, null);
    let patients = [], locations = [], suppItems = [];
    await Promise.allSettled([
      sploseApi.getPatients().then(r => { patients  = r; }).catch(() => {}),
      sploseApi.getLocations().then(r => { locations = r; }).catch(() => {}),
      sploseApi.getSupportItems().then(r => { suppItems = r; }).catch(() => {}),
    ]);

    const patientMap  = Object.fromEntries(patients.map(p => [p.id, p]));
    const locationMap = Object.fromEntries(locations.map(l => [l.id, l]));
    const travelMap   = {};
    suppItems.forEach(s => {
      const addr = s.appointmentAddress || s.serviceAddress || s.visitAddress || null;
      const id   = s.appointmentId || s.appointment_id;
      if (id && addr) travelMap[String(id)] = addr;
    });

    const report = appointments.map(appt => {
      const patient  = patientMap[appt.patients?.[0]?.patientId] || null;
      const location = locationMap[appt.locationId] || null;
      const patientAddr   = patient  ? buildFormattedAddress(patient)  : null;
      const locationAddr  = location ? buildFormattedAddress(location) : null;
      const travelAddr    = travelMap[String(appt.id)] || null;
      const routingAddr   = travelAddr || patientAddr || locationAddr || null;

      return {
        appointmentId:      appt.id,
        start:              appt.start,
        patientName:        patient ? `${patient.firstname} ${patient.lastname}` : '(no patient)',
        patientId:          patient?.id || null,
        sploselLocationName: location?.title || null,
        sploselLocationId:   appt.locationId || null,
        // What Splose actually has
        rawPatientAddressFields: patient?._rawAddressFields || null,
        // What we built
        patientFormattedAddress: patientAddr,
        locationFormattedAddress: locationAddr,
        travelAddressFromBilling: travelAddr,
        resolvedRoutingAddress:   routingAddr,
        addressSource: travelAddr ? 'splose_billing' : patientAddr ? 'patient_record' : locationAddr ? 'splose_location' : 'none',
        isRoutable:   isRoutableAddress(routingAddr),
        missingReason: isRoutableAddress(routingAddr) ? null : (
          !patient ? 'no patient linked' :
          !patientAddr && !patient?._rawAddressFields?.suburb ? 'patient has no address in Splose' :
          patientAddr ? 'partial address (no street?)' :
          patient?._rawAddressFields?.suburb ? 'suburb only — no street address in Splose' :
          'unknown'
        ),
      };
    });

    res.json({ count: report.length, report });
  } catch (err) {
    console.error('location-report error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/splose/appointments/:id
 */
router.get('/api/splose/appointments/:id', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    const appointment = await sploseApi.getAppointment(req.params.id);
    if (!assertOwnAppointment(req, appointment)) {
      return res.status(403).json({ error: 'You can only access your own appointments', code: 'practitioner_scope_denied' });
    }
    res.json(appointment);
  } catch (err) {
    console.error('Splose appointment error:', err.message);
    res.status(500).json({ error: 'Failed to fetch appointment', details: err.message });
  }
});

/**
 * POST /api/splose/appointments
 * Create a new appointment in Splose.
 * Body: { start, end, serviceId, locationId, practitionerId, patientId, caseId, note? }
 */
router.post('/api/splose/appointments', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('body'), async (req, res) => {
  try {
    const { start, end, serviceId, locationId, practitionerId, patientId, caseId, note } = req.body;
    if (!start || !end || !serviceId || !locationId || !practitionerId || !patientId || !caseId) {
      return res.status(400).json({
        error: 'Missing required fields',
        required: ['start', 'end', 'serviceId', 'locationId', 'practitionerId', 'patientId', 'caseId'],
      });
    }
    // Her own caseload only (spec 3 Dec 2026, B2). Owner/admin practice-wide.
    const refused = await require('./splose-caseload').refuseOutsideCaseload(req, [patientId]);
    if (refused) return res.status(refused.status).json({ error: refused.error, code: refused.code });
    const appointment = await sploseApi.createAppointment(req.body);
    console.log(`✅ Appointment created in Splose: ${appointment.id}`);
    res.status(201).json(appointment);
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Splose create appointment error:', err.message);
    res.status(500).json({ error: 'Failed to create appointment in Splose', details: err.message });
  }
});

/**
 * PUT /api/splose/appointments/:id
 * Update (reschedule) an appointment.
 */
router.put('/api/splose/appointments/:id', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    // Therapists may only touch their own appointments — verify ownership
    // BEFORE any write attempt (the write itself is still flag-gated).
    if (req.user.role !== 'owner' && req.user.role !== 'admin') {
      const existing = await sploseApi.getAppointment(req.params.id);
      if (!assertOwnAppointment(req, existing)) {
        return res.status(403).json({ error: 'You can only modify your own appointments', code: 'practitioner_scope_denied' });
      }
      if (req.body && req.body.practitionerId) req.body.practitionerId = ownPractitionerId(req);
    }
    const appointment = await sploseApi.updateAppointment(req.params.id, req.body);
    res.json(appointment);
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Splose update appointment error:', err.message);
    res.status(500).json({ error: 'Failed to update appointment', details: err.message });
  }
});

/**
 * GET /api/splose/busy-time-types
 * Returns the list of busy-time type objects { id, title, colour } from Splose.
 * These IDs are required when creating busy-time blocks — they are NOT the same
 * as service IDs used for client appointments.
 */
router.get('/api/splose/busy-time-types', requireAuth, denySploseToReadOnly, async (req, res) => {
  try {
    const types = await sploseApi.getBusyTimeTypes();
    res.json({ data: types });
  } catch (err) {
    console.error('Splose busy-time-types error:', err.message);
    res.status(500).json({ error: 'Failed to fetch busy-time types', details: err.message });
  }
});

/**
 * GET /api/splose/busy-times?startDate=...&endDate=...&practitionerId=...
 */
router.get('/api/splose/busy-times', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('query'), async (req, res) => {
  try {
    const { startDate, endDate, practitionerId } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required' });
    }
    const busyTimes = await sploseApi.getBusyTimes(startDate, endDate, practitionerId || null);
    const types = await sploseApi.getBusyTimeTypes();
    res.json({ data: busyTimes, types });
  } catch (err) {
    console.error('Splose busy-times error:', err.message);
    res.status(500).json({ error: 'Failed to fetch busy times', details: err.message });
  }
});

/**
 * POST /api/splose/busy-times
 * Create a busy-time block (travel, admin, lunch, etc.)
 */
router.post('/api/splose/busy-times', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('body'), async (req, res) => {
  try {
    const result = await sploseApi.createBusyTime(req.body);
    res.status(201).json(result);
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Splose create busy-time error:', err.message);
    res.status(500).json({ error: 'Failed to create busy time', details: err.message });
  }
});

/**
 * GET /api/splose/patients
 * Full patient list for the patient picker.
 */
router.get('/api/splose/patients', requireAuth, requireSploseAdmin, async (req, res) => {
  try {
    // A client Splose has no address for takes the one entered in the portal (6 Dec 2026).
    const patients = await require('./client-addresses').overlayAddresses(await sploseApi.getPatients(), req.user.organisation_id);
    res.json({ data: patients, count: patients.length });
  } catch (err) {
    console.error('Splose patients error:', err.message);
    res.status(500).json({ error: 'Failed to fetch patients', details: err.message });
  }
});

/**
 * GET /api/splose/my-patients
 * The clients a signed-in user may book: owner/admin get the practice
 * directory; a therapist gets ONLY the clients whose open Splose case is
 * assigned to their linked practitioner (Splose's own per-client assignment —
 * the explicit model docs/launch/SPLOSE_RBAC_AND_PRIVACY_MODEL.md asked for
 * instead of reopening the directory). Unmapped therapists fail closed.
 */
router.get('/api/splose/my-patients', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('query'), async (req, res) => {
  try {
    const own = (req.user.role === 'owner' || req.user.role === 'admin') ? null : String(req.query.practitionerId);
    const patients = await require('./client-addresses').overlayAddresses(await sploseApi.getPatients(), req.user.organisation_id);
    let mine = patients;
    if (own) {
      // fresh: a case the therapist just opened in Splose must show straight
      // away, not after the 10-minute list cache expires.
      const cases = (await sploseApi.fetchAllCases({ fresh: true })).filter(c => !c.archived && !c.deletedAt && c.isOpen !== false);
      const allowed = new Set(cases.filter(c => String(c.practitionerId) === own).map(c => String(c.patientId)));
      mine = patients.filter(p => allowed.has(String(p.id)));
    }
    const data = mine.map(({ _rawAddressFields, ...p }) => p);
    res.json({ data, count: data.length, scope: own ? 'caseload' : 'practice' });
  } catch (err) {
    console.error('Splose my-patients error:', err.message);
    res.status(500).json({ error: 'Failed to fetch your clients', details: process.env.NODE_ENV === 'development' ? err.message : undefined });
  }
});

/**
 * POST /api/splose/patients
 */
router.post('/api/splose/patients', requireAuth, requireSploseAdmin, async (req, res) => {
  try {
    // Goes through splose-api so the ENABLE_SPLOSE_WRITE gate applies. The
    // previous direct-axios call here bypassed the write flag entirely
    // (audit finding C2) — never call Splose directly from a route.
    const patient = await sploseApi.createPatient(req.body);
    res.status(201).json(patient);
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Splose create patient error:', err.message);
    res.status(500).json({ error: 'Failed to create patient', details: err.response?.data || err.message });
  }
});

/**
 * GET /api/splose/patients/:id
 */
router.get('/api/splose/patients/:id', requireAuth, requireSploseAdmin, async (req, res) => {
  try {
    const patient = await sploseApi.getPatient(req.params.id);
    res.json(patient);
  } catch (err) {
    console.error('Splose patient error:', err.message);
    res.status(500).json({ error: 'Failed to fetch patient', details: err.message });
  }
});

/**
 * GET /api/splose/cases?patientId=...
 * Returns active cases for a patient — needed to get caseId for appointment write.
 */
router.get('/api/splose/cases', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const { patientId } = req.query;
    // Splose /cases uses cursor-only pagination — no patientId filter param accepted.
    // Fetch all cases and filter in Node.
    const allCases = await sploseApi.fetchAllCases();
    let cases = allCases.filter(c => !c.archived && !c.deletedAt);
    if (patientId) cases = cases.filter(c => String(c.patientId) === String(patientId));
    res.json({ data: cases });
  } catch (err) {
    console.error('Splose cases error:', err.message, err.response?.data);
    res.status(500).json({ error: 'Failed to fetch cases', details: err.response?.data || err.message });
  }
});

/**
 * GET /api/splose/contacts
 * Returns all contacts (plan managers, referrers, GPs, etc.)
 */
router.get('/api/splose/contacts', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const contacts = await sploseApi.getContacts();
    res.json({ data: contacts.filter(c => !c.archived) });
  } catch (err) {
    console.error('Splose contacts error:', err.message);
    res.status(500).json({ error: 'Failed to fetch contacts', details: err.message });
  }
});

/**
 * GET /api/splose/invoices?patientId=...
 * Returns invoices, optionally filtered by patient.
 */
router.get('/api/splose/invoices', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const { patientId, startDate, endDate } = req.query;
    const params = {};
    if (patientId) params.patientId = patientId;
    if (startDate) params.startDate = startDate;
    if (endDate)   params.endDate   = endDate;
    const invoices = await sploseApi.getInvoices(params);
    res.json({ data: invoices.filter(i => !i.isArchived) });
  } catch (err) {
    console.error('Splose invoices error:', err.message);
    res.status(500).json({ error: 'Failed to fetch invoices', details: err.message });
  }
});

/**
 * GET /api/splose/availabilities/:practitionerId?startDate=...&endDate=...
 */
router.get('/api/splose/availabilities/:practitionerId', requireAuth, denySploseToReadOnly, scopeSplosePractitioner('params'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required' });
    }
    const avail = await sploseApi.getAvailabilities(req.params.practitionerId, startDate, endDate);
    res.json({ data: avail });
  } catch (err) {
    console.error('Splose availabilities error:', err.message);
    res.status(500).json({ error: 'Failed to fetch availabilities', details: err.message });
  }
});

/**
 * GET /api/splose/payments
 * Returns all payments (receipts).
 */
router.get('/api/splose/payments', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const payments = await sploseApi.getPayments();
    const active = payments.filter(p => !p.archived && !p.archivedAt);
    console.log(`Splose payments loaded: ${active.length} records`);
    res.json({ data: active });
  } catch (err) {
    console.error('Splose payments error:', err.message);
    res.status(500).json({ error: 'Failed to fetch payments', details: err.message });
  }
});

/**
 * GET /api/splose/support-activities
 */
router.get('/api/splose/support-activities', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const all = await sploseApi.getSupportActivities();
    console.log(`Splose support-activities loaded: ${all.length} records`);
    res.json({ data: all.filter(s => !s.archived && !s.deletedAt) });
  } catch (err) {
    console.error('Splose support-activities error:', err.message);
    res.status(500).json({ error: 'Failed to fetch support activities', details: err.message });
  }
});

/**
 * GET /api/splose/support-items
 * Returns support items (travel logs, NDIS line items).
 */
router.get('/api/splose/support-items', requireAuth, requireSploseAdmin, async (req, res) => {
  try {
    const all = await sploseApi.getSupportItems();
    console.log(`Splose support-items loaded: ${all.length} records`);
    res.json({ data: all.filter(i => !i.deletedAt) });
  } catch (err) {
    console.error('Splose support-items error:', err.message);
    res.status(500).json({ error: 'Failed to fetch support items', details: err.message });
  }
});

/**
 * GET /api/splose/dormant-cases
 *
 * Returns clients whose most-recent Splose appointment (by startDate) is older
 * than 6 weeks (42 days) ago, or who have NO appointments at all.
 *
 * Algorithm:
 *  1. Load all patients from Splose.
 *  2. For each patient, fetch their appointments over the last 12 months.
 *     (We use a wide window so we don't miss infrequent clients.)
 *  3. Find the most-recent appointment date per patient.
 *  4. Flag anyone whose most-recent date is > 42 days ago (or null).
 *  5. Return sorted by lastActivity ascending (oldest first).
 */
router.get('/api/splose/dormant-cases', requireAuth, requireSploseOwner, async (req, res) => {
  try {
    const thresholdDays = parseInt(req.query.days || '42', 10);
    const now = new Date();
    const cutoff = new Date(now - thresholdDays * 24 * 60 * 60 * 1000);

    // 1. Fetch all patients
    console.log('[dormant] fetching patients...');
    const patients = await sploseApi.getPatients();
    console.log(`[dormant] got ${patients.length} patients`);
    const activePatients = patients.filter(p => !p.deletedAt && !p.archivedAt);

    // 2. Fetch appointments for a rolling 12-month window
    const endDate   = now.toISOString().slice(0, 10);
    const startDate = new Date(now - 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    console.log(`[dormant] fetching appointments ${startDate} → ${endDate}...`);
    const allAppts  = await sploseApi.getAppointments(startDate, endDate);
    console.log(`[dormant] got ${allAppts.length} appointments`);
    // Reports and non-face-to-face work are Splose appointments too (23 Dec 2026):
    // they are not the client being seen.
    const { workKind } = require('./billing/splose-billing-source');
    const indirect = new Set((await sploseApi.getServices()).filter(s => workKind(s.code) !== 'direct').map(s => String(s.id)));

    // 3. Build a map: patientId → most-recent appointment startDate
    const lastApptMap = new Map(); // patientId → Date
    for (const appt of allAppts) {
      // appointmentPatients is an array of { patientId, ... }
      const participants = appt.patients || appt.appointmentPatients || [];
      const apptDate = appt.start ? new Date(appt.start) : null;
      if (!apptDate || indirect.has(String(appt.serviceId))) continue;
      for (const ap of participants) {
        const pid = ap.patientId || ap.id;
        if (!pid) continue;
        const existing = lastApptMap.get(String(pid));
        if (!existing || apptDate > existing) lastApptMap.set(String(pid), apptDate);
      }
    }

    // 4. Flag dormant patients
    const dormant = [];
    for (const p of activePatients) {
      const lastAppt = lastApptMap.get(String(p.id));
      const isDormant = !lastAppt || lastAppt < cutoff;
      if (!isDormant) continue;

      const weeksAgo = lastAppt
        ? Math.floor((now - lastAppt) / (7 * 24 * 60 * 60 * 1000))
        : null;

      dormant.push({
        patient: {
          id:         p.id,
          firstname:  p.firstname,
          lastname:   p.lastname,
          ndisNumber: p.ndisNumber || null,
          email:      p.email || null,
          phone:      p.phoneNumbers?.[0]?.phoneNumber || null,
        },
        lastActivity:  lastAppt ? lastAppt.toISOString().slice(0, 10) : null,
        weeksAgo:      weeksAgo,
        hasEverBooked: !!lastAppt,
      });
    }

    // 5. Sort: never-booked first, then by oldest last-activity
    dormant.sort((a, b) => {
      if (!a.lastActivity && !b.lastActivity) return 0;
      if (!a.lastActivity) return -1;
      if (!b.lastActivity) return 1;
      return new Date(a.lastActivity) - new Date(b.lastActivity);
    });

    res.json({ data: dormant, thresholdDays, checkedAt: now.toISOString() });
  } catch (err) {
    console.error('Dormant cases error:', err.message);
    res.status(500).json({ error: 'Failed to check dormant cases', details: err.message });
  }
});

// ═══════════════════════════════════════════════════════════
//  OUTLOOK WRITE-BACK ROUTES
//
//  These routes push changes from the app back to the user's
//  Outlook calendar via Microsoft Graph. All calls are proxied
//  through the backend so the OAuth token stays server-side.
//
//  Write permission is already granted: the OAuth scope
//  Calendars.ReadWrite is requested at login, so any connected
//  user's token can create, update, and delete events.
// ═══════════════════════════════════════════════════════════

/**
 * POST /api/outlook/events
 * Create a new event in the user's Outlook calendar from the app.
 * If dbEventId is provided, the returned outlookId is stored in the local DB
 * record so future syncs match on it rather than creating a duplicate.
 *
 * Body: { dbEventId?, title, startTime, endTime, location?, categories?, sploseId?,
 *         targetTherapistUserId? }
 *
 * targetTherapistUserId — owner/admin only. If set, the event is written to
 * that user's Outlook calendar using their stored access token instead of the
 * caller's. Ignored (silently falls back to caller) for non-owner/admin callers.
 */
// One booking per click (booking-rules.js): repeats of a requestId get the first answer.
const BOOKING_REQUESTS = bookingRules.createIdempotencyStore();
router.post('/api/outlook/events', requireAuth, async (req, res) => {
  // LOCAL-FIRST (29 Sep 2026): the portal calendar is the system of record and
  // works with no Outlook account at all. The event is saved to the portal
  // database FIRST; Outlook is a best-effort mirror of the calendar owner's own
  // mailbox. Previously the event was written only after Outlook accepted it,
  // so an expired or missing Outlook sign-in silently lost the booking (the
  // browser drew a tile that vanished on the next refresh).
  try {
    const requestId = bookingRules.cleanRequestId(req.body.requestId);
    if (requestId) {
      const key = req.session.userId + ':' + requestId;
      let claim = BOOKING_REQUESTS.claim(key);
      if (!claim.fresh) {
        const first = await claim.wait;
        if (first) return res.status(first.status).json(Object.assign({}, first.body, { duplicate: true }));
        claim = BOOKING_REQUESTS.claim(key); // the first attempt failed — this one may try
      }
      if (claim.fresh) {
        const json = res.json.bind(res);
        res.json = (body) => { claim.settle(res.statusCode, body); return json(body); };
      }
    }

    const r = await createBookingCore(req, req.body);
    res.status(r.status).json(r.body);
  } catch (err) {
    console.error('Event create error:', err.message);
    res.status(500).json({ error: 'Could not save the event' });
  }
});

/**
 * Create one booking: portal row first, then client link, MMM zone, Splose
 * draft queue and the owner's Outlook mirror. Shared by POST
 * /api/outlook/events and the repeats of a recurring series
 * (series-routes.js), so every repeat is booked exactly like a single one.
 * Returns { status, body }; never throws for a rule failure.
 */
async function createBookingCore(req, body) {
  const { dbEventId, title, startTime, endTime, location, categories,
          sploseId, targetTherapistUserId } = body;

  // Client rules are the server's as well as the panel's: a direct service or
  // a requested report without a client is refused before anything is written.
  const checked = bookingRules.validateBooking(body);
  if (!checked.ok) return { status: 400, body: { error: checked.error } };
  const booking = checked.booking;

  if (!title || !startTime || !endTime) {
    return { status: 400, body: { error: 'title, startTime, and endTime are required' } };
  }
  if (req.user?.role === 'read_only' || req.user?.role === 'pre_employee') {
    return { status: 403, body: { error: 'Your account cannot create bookings' } };
  }

  // A therapist books only under clients on her own Splose caseload (spec
  // 3 Dec 2026, B2). Owner/admin are practice-wide. Fail-closed.
  {
    const ids = [];
    if (booking) {
      if (booking.clientId) ids.push(booking.clientId);
      for (const c of booking.clients || []) ids.push(c.clientId);
    }
    if (body.splose && body.splose.patientId != null) ids.push(body.splose.patientId);
    const refused = await require('./splose-caseload').refuseOutsideCaseload(req, ids);
    if (refused) return { status: refused.status, body: { error: refused.error, code: refused.code } };
  }

  // Whose calendar the event belongs to
  let targetUser;
  const callerIsManager = ['owner', 'admin'].includes(req.user?.role);
  if (targetTherapistUserId && callerIsManager) {
    targetUser = await db.getUser(targetTherapistUserId);
    if (!targetUser || (req.user.organisation_id && targetUser.organisation_id !== req.user.organisation_id)) {
      return { status: 404, body: { error: 'Target therapist user not found' } };
    }
  } else {
    targetUser = await db.getUser(req.session.userId);
  }

  // 1. Save to the portal — authoritative, never depends on Outlook.
  let localDbId = dbEventId || null;
  if (localDbId) {
    // Mirroring an existing row: it must be on the target calendar.
    const own = await db.pool.query('SELECT 1 FROM events WHERE id = $1 AND user_id = $2', [localDbId, targetUser.id]);
    if (!own.rows.length) return { status: 404, body: { error: 'Event not found' } };
  } else {
    const row = await db.createEvent(targetUser.id, {
      title,
      startTime,
      endTime,
      location: location || '',
      categories: categories || [],
      sploseId: sploseId || null,
      eventType: classifyEventType(categories || [], false),
    });
    localDbId = row.id;
    // Ownership stamps the master scheduler and practitioner queries rely on.
    await db.pool.query(
      `UPDATE events e SET
          therapist_profile_id = COALESCE(e.therapist_profile_id, (SELECT tp.id FROM therapist_profiles tp WHERE tp.user_id = e.user_id LIMIT 1)),
          organisation_id      = COALESCE(e.organisation_id, (SELECT u.organisation_id FROM users u WHERE u.id = e.user_id))
        WHERE e.id = $1`, [localDbId]);
  }

  // The booking type and its client (if any) stay on the event. A report or
  // non-face-to-face client lives here, NOT in client_id: client_id marks a
  // Splose appointment, and the reconciler would offer to publish it.
  // One writer with the block review's confirm (booking-apply.js): booking,
  // client link and MMM zone, each step non-fatal as before.
  await require('./booking-apply').applyBooking(db.pool, localDbId, {
    booking: localDbId ? booking : null,
    clientLink: body.splose && body.splose.patientId ? { id: String(body.splose.patientId), name: body.splose.patientName || null } : null,
    mmm: !dbEventId && body.mmmZone != null
      ? { zone: body.mmmZone, address: location || '', userId: req.session.userId, explicit: body.mmmExplicit === true } : null,
    tolerant: true,
  });

  // 2. Draft-and-publish (058): a client booking that names its Splose client
  //    is queued for "Sync Splose" — nothing is written to Splose here.
  let sploseQueued = null;
  // Sync settings (081): which directions this calendar runs, and from when.
  // Unreadable settings → null → nothing is copied anywhere (the booking is
  // still saved here, and "Sync now" can carry it later).
  const syncPrefs = await require('./sync-preferences').effectiveOrNull(db, targetUser.id);
  const sp81 = require('./sync-preferences');
  if (body.splose && body.splose.patientId && flagsDraft().isSploseDraftSyncEnabled()
      && sp81.allows(syncPrefs, 'portal_to_splose', { manual: true, start: startTime })) {
    try {
      const sp = body.splose;
      const qrow = await draftSync.enqueueChange(db, {
        userId: targetUser.id, createdBy: req.session.userId, eventId: localDbId, action: 'create',
        payload: {
          start: new Date(startTime).toISOString(), end: new Date(endTime).toISOString(),
          patientId: sp.patientId, serviceId: sp.serviceId || null, locationId: sp.locationId || null,
          practitionerId: sp.practitionerId || null, caseId: sp.caseId || null,
          note: typeof sp.note === 'string' ? sp.note.slice(0, 500) : '',
          summary: title, sessionType: sp.sessionType || null,
        },
      });
      sploseQueued = qrow ? qrow.id : null;
      if (qrow) require('./splose-sync-routes').notifyQueued(targetUser.id);
      await db.pool.query(`UPDATE events SET client_id = $2, client_name = COALESCE(client_name, $3) WHERE id = $1`,
        [localDbId, String(sp.patientId), sp.patientName || null]).catch(() => {});
    } catch (qErr) {
      console.warn('⚠️  Splose draft queue failed (non-fatal):', qErr.message);
    }
  }
  // A requested report is copied to Splose as an appointment (splose-activity-sync.js).
  // Non-face-to-face work waits for its timer; travel and case noting never go.
  if (localDbId && booking && booking.group === 'report') {
    try { await require('./splose-activity-sync').queueReport(db, localDbId, req.session.userId); }
    catch (qErr) { console.warn('⚠️  Splose activity queue failed (non-fatal):', qErr.message); }
  }

  // 3. Mirror to the calendar owner's own Outlook, when connected. Never to
  //    another person's mailbox: a copy there would come back through that
  //    person's delta sync as a duplicate appointment on their calendar.
  //    A fresh booking (no dbEventId) answers as soon as the portal has it and
  //    the Outlook copy follows in the background (21 Dec 2026): the Graph
  //    round trip was most of the wait before the tile appeared.
  let outlookId = null;
  let outlookStatus = 'not_connected';
  const mirrorFields = { title, startTime, endTime, location: location || '', categories: categories || [], sploseId: sploseId || null };
  if (targetUser && targetUser.access_token && !sp81.allows(syncPrefs, 'portal_to_outlook', { start: startTime })) {
    // Switched off, manual-only, or before the sync-from date: kept in the
    // portal; "Sync now" on the Sync settings page can still send it.
    outlookStatus = 'held';
  } else if (targetUser && targetUser.access_token && !flagsDraft().isOutlookWriteEnabled()) {
    outlookStatus = 'disabled';
  } else if (targetUser && targetUser.access_token && !dbEventId && await owedCopyRecorded(localDbId)) {
    queueOutlookMirror(targetUser.id, () => mirrorNewBookingInBackground(targetUser.id, localDbId, mirrorFields));
    outlookStatus = 'queued';
  } else if (targetUser && targetUser.access_token) {
    const m = await mirrorBookingToOutlook(targetUser, localDbId, mirrorFields);
    outlookId = m.outlookId;
    outlookStatus = m.outlookStatus;
  }

  console.log(`✅ Event saved: ${localDbId} — "${title}" (Outlook: ${outlookStatus})`);
  // dbId: the local row id, so the frontend can offer Cmd+Z undo
  // (DELETE /api/outlook/events/:dbId) for a fresh booking.
  return { status: 201, body: {
    ok: true, dbId: localDbId, sploseQueued,
    outlookId, savedToOutlook: outlookStatus === 'synced', outlookStatus,
  } };
}

/**
 * The durable half of a background copy: an open 'copy_owed' record, written
 * BEFORE the booking is answered, that the push sweep settles after a restart.
 * False (it could not be written) → the caller waits for Outlook instead, so
 * no copy is ever owed only in memory.
 */
async function owedCopyRecorded(localDbId) {
  try { await require('./outlook-push-sweep').openOwed(db, localDbId); return true; }
  catch (e) { console.warn('⚠️  Outlook copy not recorded, writing it now instead:', e.message); return false; }
}

/**
 * Write one portal booking into its owner's Outlook. Returns
 * { outlookId, outlookStatus } and never throws: a failure is recorded on the
 * row and in sync_log, where the Outlook push sweep (100) retries it.
 */
async function mirrorBookingToOutlook(targetUser, localDbId, fields) {
  const linkedId = async () => {
    const r = await db.pool.query('SELECT outlook_id FROM events WHERE id = $1', [localDbId]);
    return (r.rows[0] && r.rows[0].outlook_id) || null;
  };
  try {
    const accessToken = await getValidAccessToken(targetUser);
    const result = await outlookApi.createOutlookEvent(accessToken, {
      ...fields,
      appEventId: localDbId,
      // Graph drops a repeat of this POST (a sweep retry after a lost answer).
      transactionId: `opal-${localDbId}`,
    });
    const linked = await linkedId();
    if (linked && linked !== result.outlookId) {
      // The sweep got there first: keep its copy, not a second one.
      await outlookApi.deleteOutlookEvent(accessToken, result.outlookId)
        .catch((e) => console.warn('⚠️  Second Outlook copy not removed:', e.message));
      return { outlookId: linked, outlookStatus: 'synced' };
    }
    await db.updateEventOutlookId(localDbId, result.outlookId);
    return { outlookId: result.outlookId, outlookStatus: 'synced' };
  } catch (outlookErr) {
    if (outlookErr && outlookErr.code === 'FEATURE_DISABLED') return { outlookId: null, outlookStatus: 'disabled' };
    if (outlookErr && outlookErr.code === 'OUTLOOK_DISCONNECTED') return { outlookId: null, outlookStatus: 'not_connected' };
    console.warn('⚠️  Outlook mirror failed (booking kept in the portal):', outlookErr.response?.data || outlookErr.message);
    const marked = await db.updateEventWriteError(localDbId, outlookErr.message, { onlyIfUnlinked: true }).catch(() => null);
    if (marked === false) {
      // Failed late: the sweep has linked it meanwhile, so nothing is wrong.
      const linked = await linkedId().catch(() => null);
      if (linked) return { outlookId: linked, outlookStatus: 'synced' };
    }
    // Left for the Outlook push sweep (100), which retries with backoff.
    await db.pool.query(
      `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, 'created', 'app', 'outlook', 'failed', $2)`,
      [localDbId, outlookErr.message]).catch(() => {});
    try {
      const { storeNotification } = require('./app-routes');   // deduplicated per day
      if (typeof storeNotification === 'function') {
        await storeNotification(targetUser.id, {
          type: 'outlook_writeback_failed',
          title: 'Appointment not in Outlook yet',
          message: 'A booking is saved in the portal but could not be added to Outlook. It will be retried automatically.',
          severity: 'error', relatedEntity: 'integration', actionPayload: { action: 'reconnect_outlook' },
        });
      }
    } catch (_) { /* notifications unavailable — the sweep still retries */ }
    return { outlookId: null, outlookStatus: 'failed' };
  }
}

/**
 * Background Outlook copies, one chain per calendar so a series' repeats (and
 * quick successive bookings) reach Graph one at a time and in order.
 */
const OUTLOOK_MIRROR_CHAINS = new Map();
function queueOutlookMirror(userId, job) {
  const key = String(userId);
  const prev = OUTLOOK_MIRROR_CHAINS.get(key) || Promise.resolve();
  const next = prev.then(job).catch((err) => console.warn('⚠️  Background Outlook mirror failed:', err && err.message));
  OUTLOOK_MIRROR_CHAINS.set(key, next);
  next.then(() => { if (OUTLOOK_MIRROR_CHAINS.get(key) === next) OUTLOOK_MIRROR_CHAINS.delete(key); });
  return next;
}
/** Settles once every queued background Outlook copy has finished (tests, shutdown). */
async function waitForOutlookMirrors() {
  while (OUTLOOK_MIRROR_CHAINS.size) await Promise.all([...OUTLOOK_MIRROR_CHAINS.values()]);
}

/**
 * The background copy of a fresh booking. Everything is read again when its
 * turn comes: the row (an edit wins, an undone booking is skipped), the
 * person's connection and their sync settings. The owed record is closed only
 * when Outlook matches the portal; every other ending leaves it open for the
 * push sweep — moved mid-write (sent again), undone mid-write (removed). A
 * session cancelled meanwhile keeps its copy, renamed and free, as any other
 * cancelled session does (event-cancel.js).
 */
async function mirrorNewBookingInBackground(userId, localDbId, fields) {
  const sweep = require('./outlook-push-sweep');
  const readRow = async () => (await db.pool.query(
    `SELECT id, title, start_time, end_time, location, outlook_id,
            COALESCE(is_deleted, FALSE) AS is_deleted, LOWER(COALESCE(status, '')) = 'cancelled' AS cancelled
       FROM events WHERE id = $1`, [localDbId])).rows[0];
  const gone = (r) => !r || r.is_deleted;
  const before = await readRow();
  if (gone(before) || before.outlook_id) return;
  const user = await db.getUser(userId);
  if (!user || !user.access_token) return;   // disconnected while it waited
  const prefs = await require('./sync-preferences').effectiveOrNull(db, userId);
  if (!require('./sync-preferences').allows(prefs, 'portal_to_outlook', { start: before.start_time })) return;
  const sent = sweep.outlookDetails(before);   // +08:00, as every other Outlook write
  const m = await mirrorBookingToOutlook(user, localDbId, { ...fields, ...sent });
  if (m.outlookStatus !== 'synced') return;
  const after = await readRow();
  if (gone(after)) { await removeUndoneCopy(userId, localDbId, m.outlookId); return; }
  if (JSON.stringify(sweep.outlookDetails(after)) !== JSON.stringify(sent)) {
    await db.pool.query(
      `UPDATE events SET sync_status = 'pending', last_modified_by = 'app' WHERE id = $1`, [localDbId]);
    if (after.cancelled !== before.cancelled) {
      try { await sweep.settleLinked({ db, outlookApi }, await getValidAccessToken(await db.getUser(userId)), user, localDbId); }
      catch (e) { console.warn('⚠️  Outlook copy not yet marked cancelled (will be retried):', e.message); }
    }
    return;
  }
  await sweep.closeOwed(db, localDbId, { cancelled: before.cancelled });
}

/** Take an undone booking out of Outlook now; on failure the sweep keeps trying. */
async function removeUndoneCopy(userId, localDbId, outlookId) {
  try {
    const token = await getValidAccessToken(await db.getUser(userId));
    await require('./outlook-push-sweep').removeCopy({ db, outlookApi }, token, { id: localDbId, outlook_id: outlookId });
  } catch (e) { console.warn('⚠️  Undone booking still in Outlook (will be retried):', e.message); }
}

/**
 * PATCH /api/events/:dbId/travel
 * The session's own answer to where the therapist is before it and where they
 * go after it (custom_metadata.travel). Portal-only: travel legs never reach
 * Splose or Outlook. Body: { before: spec|null, after: spec|null } where spec
 * is { kind:'base', id } or { kind:'address', address, suburb?, label? }.
 */
// Optional route facts a Smart Booking leg carries with its destination
// (Return Home / Go Somewhere Else): the routed minutes and metres, where the
// destination was picked (purpose), and its Google place. All optional; bad
// values are dropped, never stored.
function cleanTravelFacts(v, out) {
  const num = (x, max) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= max ? Math.round(x) : null);
  const travelMin = num(v.travelMin, 24 * 60);
  if (travelMin !== null) out.travelMin = travelMin;
  const distanceMeters = num(v.distanceMeters, 2000000);
  if (distanceMeters !== null) out.distanceMeters = distanceMeters;
  if (v.purpose === 'home' || v.purpose === 'elsewhere') out.purpose = v.purpose;
  if (typeof v.placeId === 'string' && /^[A-Za-z0-9_-]{1,300}$/.test(v.placeId)) out.placeId = v.placeId;
  if (typeof v.destinationId === 'string' && /^[0-9a-f-]{36}$/i.test(v.destinationId)) out.destinationId = v.destinationId;
  const lat = Number(v.lat), lng = Number(v.lng);
  if (v.lat != null && v.lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    out.lat = lat; out.lng = lng;
  }
  if (typeof v.routedAt === 'string' && Number.isFinite(Date.parse(v.routedAt))) out.routedAt = new Date(Date.parse(v.routedAt)).toISOString();
  return out;
}
function cleanTravelSpec(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'object') return undefined;
  if (v.kind === 'base') {
    if (typeof v.id !== 'string' || !v.id || v.id.length > 64) return undefined;
    return cleanTravelFacts(v, { kind: 'base', id: v.id });
  }
  if (v.kind === 'address') {
    const address = typeof v.address === 'string' ? v.address.trim().slice(0, 200) : '';
    if (!address) return undefined;
    const out = { kind: 'address', address };
    if (typeof v.suburb === 'string' && v.suburb.trim()) out.suburb = v.suburb.trim().slice(0, 80);
    if (typeof v.label  === 'string' && v.label.trim())  out.label  = v.label.trim().slice(0, 80);
    return cleanTravelFacts(v, out);
  }
  return undefined;
}
/* A travel leg the therapist dragged: minutes from where the system placed it
   (arrival legs: from the event's start; the leg home: from its end). The
   leg itself — who, from where, to where, how long — is still computed. */
function cleanTravelOffset(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > 12 * 60) return undefined;
  return v;
}
/**
 * Whose calendar an event is on, and may this caller change it?
 * (Owner decision 6 Dec 2026, audit OWNERCAL-6.) The event's own calendar,
 * or an owner/admin of the SAME practice — the rule cancel/reinstate
 * (event-cancel-routes) and repeat (series-routes) already use. Therapists
 * and contractors stay own-only.
 *
 * Returns { userId, forOther }: the calendar each route then scopes its own
 * queries to (`... AND user_id = scope.userId`), so a caller who may not
 * touch the row still gets the route's ordinary 404. Only an owner/admin
 * costs an extra lookup; for anyone else, and for an owner/admin on their
 * own row, another practice's row or a row that does not exist, the scope is
 * the caller's own calendar — exactly the own-only behaviour from before.
 * Deleted rows are included: each route keeps its own is_deleted rule, and
 * undo needs the tombstone.
 *
 * Every change made on someone else's calendar is audit-logged with the
 * actor and forUser (auditForOther below), as a cancel is. Anything the
 * calendar itself does — sync settings, Splose queue, Outlook token — stays
 * the calendar owner's (scope.userId), never the actor's.
 */
const EVENT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function eventCalendarScope(req, dbId) {
  const own = { userId: String(req.session.userId), forOther: false };
  if (!req.user || !['owner', 'admin'].includes(req.user.role) || !req.user.organisation_id) return own;
  if (!EVENT_UUID_RE.test(String(dbId || ''))) return own;
  const { rows: [ev] } = await db.pool.query(
    `SELECT e.user_id, u.organisation_id AS owner_org
       FROM events e JOIN users u ON u.id = e.user_id
      WHERE e.id = $1`, [dbId]);
  if (!ev || String(ev.user_id) === String(req.session.userId)) return own;
  if (String(ev.owner_org) !== String(req.user.organisation_id)) return own;
  return { userId: String(ev.user_id), forOther: true };
}
/**
 * Every :dbId on the calendar edit routes is an events.id (UUID). Anything
 * else cannot be an event, so it is a 404 "Event not found" before any query
 * runs — never a 500 carrying Postgres's "invalid input syntax" text
 * (OWNERCAL-R1-1). Runs after requireAuth, so a signed-out caller still gets
 * the 401.
 */
function requireEventUuid(req, res, next) {
  if (!EVENT_UUID_RE.test(String(req.params.dbId || ''))) return res.status(404).json({ error: 'Event not found' });
  next();
}
/**
 * Audit a change made on another person's calendar (identifiers only). As
 * cancel does: the change is already saved, so a failed audit write is
 * logged loudly rather than turning a saved change into a 500.
 */
async function auditForOther(req, scope, action, dbId, metadata = {}) {
  if (!scope || !scope.forOther) return;
  await db.logAuditEvent({
    actorUserId: req.session.userId, organisationId: req.user && req.user.organisation_id || null,
    action, targetType: 'event', targetId: String(dbId), ipAddress: req.ip,
    metadata: { forUser: scope.userId, ...metadata },
  }).catch(err => console.error(`⚠️  Audit ${action} for ${dbId} failed:`, err.message));
}

router.patch('/api/events/:dbId/travel', requireAuth, requireEventUuid, async (req, res) => {
  try {
    if (req.user.role === 'read_only' || req.user.role === 'pre_employee') {
      return res.status(403).json({ error: 'Your account cannot change bookings' });
    }
    // Only the fields the body names change: a leg's moved time
    // (beforeOffsetMin / afterOffsetMin) survives a where-from/where-to edit
    // and vice versa.
    const body = req.body || {};
    const before = 'before' in body ? cleanTravelSpec(body.before) : null;
    const after  = 'after'  in body ? cleanTravelSpec(body.after)  : null;
    if (before === undefined || after === undefined) {
      return res.status(400).json({ error: 'before/after must be null, { kind: "base", id } or { kind: "address", address }' });
    }
    const beforeOffset = 'beforeOffsetMin' in body ? cleanTravelOffset(body.beforeOffsetMin) : null;
    const afterOffset  = 'afterOffsetMin'  in body ? cleanTravelOffset(body.afterOffsetMin)  : null;
    if (beforeOffset === undefined || afterOffset === undefined) {
      return res.status(400).json({ error: 'beforeOffsetMin/afterOffsetMin must be null or whole minutes within ±12 hours' });
    }
    // What happens between this session and the next: go straight there, or
    // home in between. null = automatic (home when there is time).
    const next = 'next' in body ? (body.next === null ? null : (body.next === 'direct' || body.next === 'home' ? body.next : undefined)) : null;
    if (next === undefined) return res.status(400).json({ error: 'next must be null, "direct" or "home"' });
    // Where a desk-work block happens (28 Oct 2026): at home, where the
    // therapist already is, or null = automatic (home when there is time).
    const desk = 'desk' in body ? (body.desk === null ? null : (body.desk === 'home' || body.desk === 'here' ? body.desk : undefined)) : null;
    if (desk === undefined) return res.status(400).json({ error: 'desk must be null, "home" or "here"' });
    // Not driving this leg (29 Oct 2026): true, or null to drive it again.
    const flag = (k) => (k in body ? (body[k] === null ? null : (body[k] === true ? true : undefined)) : null);
    const noDriveBefore = flag('noDriveBefore'), noDriveAfter = flag('noDriveAfter');
    if (noDriveBefore === undefined || noDriveAfter === undefined) return res.status(400).json({ error: 'noDriveBefore/noDriveAfter must be true or null' });
    // Online session (29 Nov 2026): the drive may still happen (a café for a video
    // call), but its travel is never billed. true, or null for face to face.
    const online = flag('online');
    if (online === undefined) return res.status(400).json({ error: 'online must be true or null' });
    const travel = {}, replaced = [];
    if ('before' in body) { replaced.push('before'); if (before) travel.before = before; }
    if ('after'  in body) { replaced.push('after');  if (after)  travel.after  = after; }
    if ('beforeOffsetMin' in body) { replaced.push('beforeOffsetMin'); if (beforeOffset !== null) travel.beforeOffsetMin = beforeOffset; }
    if ('afterOffsetMin'  in body) { replaced.push('afterOffsetMin');  if (afterOffset  !== null) travel.afterOffsetMin  = afterOffset; }
    if ('next' in body) { replaced.push('next'); if (next) travel.next = next; }
    if ('desk' in body) { replaced.push('desk'); if (desk) travel.desk = desk; }
    if ('noDriveBefore' in body) { replaced.push('noDriveBefore'); if (noDriveBefore) travel.noDriveBefore = true; }
    if ('noDriveAfter'  in body) { replaced.push('noDriveAfter');  if (noDriveAfter)  travel.noDriveAfter  = true; }
    if ('online' in body) { replaced.push('online'); if (online) travel.online = true; }
    const scope = await eventCalendarScope(req, req.params.dbId);
    const r = await db.pool.query(
      `UPDATE events
          SET custom_metadata = COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('travel',
                (COALESCE(custom_metadata->'travel', '{}'::jsonb) - $4::text[]) || $3::jsonb),
              updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND (is_deleted IS NULL OR is_deleted = FALSE)
        RETURNING id, custom_metadata`,
      [req.params.dbId, scope.userId, JSON.stringify(travel), replaced]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Event not found' });
    await auditForOther(req, scope, 'calendar.event_travel_changed', req.params.dbId, { fields: replaced });
    res.json({ ok: true, travel: (r.rows[0].custom_metadata || {}).travel || {} });
  } catch (err) {
    console.error('Event travel plan error:', err.message);
    res.status(500).json({ error: 'Could not save the travel plan' });
  }
});

/**
 * PATCH /api/events/:dbId/notes   { notes: "<html from the side panel's notes editor>" }
 * The side panel's notes (19 Nov 2026). They used to live only in the
 * browser's localStorage under the tile's per-load id, so they vanished on
 * every reload. Stored on the event (custom_metadata.notes), portal-only —
 * never sent to Outlook or Splose. Cleaned to the editor's own formatting
 * (rich-notes.js) before storing. Own events, or an owner/admin of the same
 * practice (OWNERCAL-6, audited); read-only refused.
 */
router.patch('/api/events/:dbId/notes', requireAuth, requireEventUuid, async (req, res) => {
  try {
    if (req.user.role === 'read_only' || req.user.role === 'pre_employee') {
      return res.status(403).json({ error: 'Your account cannot change bookings' });
    }
    const raw = req.body && req.body.notes;
    if (raw !== null && typeof raw !== 'string') return res.status(400).json({ error: 'notes must be text' });
    const { sanitizeNotesHtml, textLength, MAX_LEN } = require('./rich-notes');
    if (typeof raw === 'string' && raw.length > MAX_LEN * 2) return res.status(400).json({ error: 'Notes are too long' });
    const html = sanitizeNotesHtml(raw || '');
    // Refused, never truncated (a cut garbled the end and still said "Saved").
    if (html.length > MAX_LEN) return res.status(400).json({ error: `Notes are too long — keep them under ${MAX_LEN.toLocaleString('en-AU')} characters`, code: 'too_long' });
    const empty = !textLength(html);
    const scope = await eventCalendarScope(req, req.params.dbId);
    const r = await db.pool.query(
      `UPDATE events
          SET custom_metadata = CASE WHEN $3::boolean
                THEN COALESCE(custom_metadata, '{}'::jsonb) - 'notes'
                ELSE COALESCE(custom_metadata, '{}'::jsonb) || jsonb_build_object('notes', jsonb_build_object('html', $4::text, 'updatedAt', NOW(), 'updatedBy', $5::text))
              END,
              updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND (is_deleted IS NULL OR is_deleted = FALSE)
        RETURNING id`,
      [req.params.dbId, scope.userId, empty, html, String(req.session.userId)]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Event not found' });
    await auditForOther(req, scope, 'calendar.event_notes_changed', req.params.dbId, { cleared: empty });
    res.json({ ok: true, notes: empty ? null : { html } });
  } catch (err) {
    console.error('Event notes save error:', err.message);
    res.status(500).json({ error: 'Could not save the notes' });
  }
});

/**
 * PATCH /api/events/:dbId/categories   { categories: ["Case management", …] }
 * Right-click › Categorise (owner, 7 Dec 2026), as in Outlook: the event's
 * categories set its colour on the calendar and its row in the legend. Only
 * the categories change — never the booking type, so billing is unaffected.
 * Saved on the event; mirrored to the Outlook copy when it has one and
 * portal → Outlook sync allows it (best effort, as the location write-back).
 * Own events, or an owner/admin of the same practice; read-only refused.
 */
router.patch('/api/events/:dbId/categories', requireAuth, requireEventUuid, async (req, res) => {
  try {
    if (req.user.role === 'read_only' || req.user.role === 'pre_employee') {
      return res.status(403).json({ error: 'Your account cannot change bookings' });
    }
    const raw = req.body && req.body.categories;
    if (!Array.isArray(raw) || raw.length > 10 || raw.some(c => typeof c !== 'string')) {
      return res.status(400).json({ error: 'categories must be a list of up to 10 names' });
    }
    const seen = new Set();
    const categories = [];
    for (const c of raw) {
      const name = c.replace(/\s+/g, ' ').trim();
      if (!name) continue;
      if (name.length > 60) return res.status(400).json({ error: 'A category name is at most 60 characters' });
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      categories.push(name);
    }
    const scope = await eventCalendarScope(req, req.params.dbId);
    const r = await db.pool.query(
      `UPDATE events SET categories = $3::text[], updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND (is_deleted IS NULL OR is_deleted = FALSE)
        RETURNING outlook_id`,
      [req.params.dbId, scope.userId, categories]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Event not found' });
    await auditForOther(req, scope, 'calendar.event_categories_changed', req.params.dbId, { count: categories.length });

    const outlookId = r.rows[0].outlook_id;
    let savedToOutlook = false;
    if (outlookId) {
      try {
        const prefs = await require('./sync-preferences').effectiveOrNull(db, scope.userId);
        if (require('./sync-preferences').allowsLinked(prefs, 'portal_to_outlook')) {
          const user = await db.getUser(scope.userId);
          const accessToken = await getValidAccessToken(user);
          await outlookApi.updateOutlookEvent(accessToken, outlookId, { categories });
          savedToOutlook = true;
        }
      } catch (mirrorErr) {
        console.warn(`🏷️  Categories saved; Outlook mirror skipped: ${mirrorErr.message}`);
      }
    }
    res.json({ ok: true, categories, savedToOutlook });
  } catch (err) {
    if (err && err.status === 404) return res.status(404).json({ error: 'Event not found' });
    if (err && err.status === 403) return res.status(403).json({ error: 'Not allowed' });
    console.error('Event categories save error:', err.message);
    res.status(500).json({ error: 'Could not save the categories' });
  }
});

/**
 * PATCH /api/outlook/events/:dbId/location
 * Write the routing address back to the corresponding Outlook event.
 * Also persists the manual_location override to the local DB row so it
 * survives page reloads and is protected from future Outlook sync overwrites.
 *
 * Body: { location, lat?, lng? }
 */
router.patch('/api/outlook/events/:dbId/location', requireAuth, requireEventUuid, async (req, res) => {
  try {
    const { dbId } = req.params;
    const { location, lat, lng } = req.body;

    if (!location) {
      return res.status(400).json({ error: 'location is required' });
    }

    // Ownership BEFORE the write (10 Oct 2026): the address used to be saved
    // first, so a 404 for someone else's event came after their row already
    // carried the new address and the override that stops Outlook repairing it.
    // Own calendar, or an owner/admin of the same practice (OWNERCAL-6).
    const scope = await eventCalendarScope(req, dbId);
    const ev = await db.pool.query(
      'SELECT outlook_id FROM events WHERE id = $1 AND user_id = $2',
      [dbId, scope.userId]
    );
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });

    // Persist to local DB (sets is_manual_location_override = TRUE)
    await db.updateEventManualLocation(dbId, { address: location, lat: lat || null, lng: lng || null });
    // A zone picked at booking was for the old address; billing re-reads the new one.
    await require('./billing/session-mmm-store').clearBookingZone(db.pool, { eventId: dbId, userId: scope.userId })
      .catch(e => console.warn('⚠️  Session MMM zone not cleared (non-fatal):', e.message));
    // Identifiers only — the address itself is not copied into the audit log.
    await auditForOther(req, scope, 'calendar.event_location_changed', dbId);

    const outlookId = ev.rows[0].outlook_id;
    if (!outlookId) {
      // Saved locally; no Outlook event to push to yet
      console.log(`📍 Location saved to DB (no Outlook ID yet) for ${dbId}: "${location}"`);
      return res.json({ ok: true, savedToDb: true, savedToOutlook: false, reason: 'no_outlook_id' });
    }

    // Sync settings (081): portal → Outlook switched off or manual-only.
    const locPrefs = await require('./sync-preferences').effectiveOrNull(db, scope.userId);
    if (!require('./sync-preferences').allowsLinked(locPrefs, 'portal_to_outlook')) {
      return res.json({ ok: true, savedToDb: true, savedToOutlook: false, reason: 'sync_held' });
    }

    // The location is saved; Outlook is a best-effort mirror — through the
    // calendar owner's own token (the row lives in their mailbox).
    try {
      const user = await db.getUser(scope.userId);
      const accessToken = await getValidAccessToken(user);
      await outlookApi.updateOutlookEvent(accessToken, outlookId, { location });
    } catch (mirrorErr) {
      console.warn(`📍 Location saved; Outlook mirror skipped: ${mirrorErr.message}`);
      await db.pool.query(
        `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, 'updated', 'app', 'outlook', 'failed', $2)`,
        [dbId, mirrorErr.message]
      ).catch(() => {});
      return res.json({ ok: true, savedToDb: true, savedToOutlook: false, reason: 'outlook_unavailable' });
    }

    // Log successful write-back
    await db.pool.query(
      `INSERT INTO sync_log (event_id, action, source, target, status) VALUES ($1, 'updated', 'app', 'outlook', 'success')`,
      [dbId]
    ).catch(() => {});

    console.log(`📍 Location written to Outlook ${outlookId}: "${location}"`);
    res.json({ ok: true, savedToDb: true, savedToOutlook: true, outlookId });
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Outlook location update error:', err.response?.data || err.message);
    const userId = req.user?.id || req.session?.userId;
    const { dbId } = req.params;
    if (dbId) {
      await db.pool.query(
        `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, 'updated', 'app', 'outlook', 'failed', $2)`,
        [dbId, err.message]
      ).catch(() => {});
    }
    if (userId) {
      storeNotificationLazy(userId, {
        type: 'outlook_writeback_failed',
        title: 'Outlook write-back failed',
        message: `Location update could not be written to Outlook: ${err.message}. Check Settings → Integrations.`,
        severity: 'error',
        relatedEntity: 'integration',
        actionPayload: { action: 'reconnect_outlook' },
      }).catch(() => {});
    }
    res.status(500).json({ error: 'Failed to update Outlook location' });
  }
});

/**
 * PATCH /api/outlook/events/:dbId
 * Update the title, time, or location of an existing Outlook event.
 * Only fields provided in the body are changed (partial update).
 *
 * Outlook-only mirror semantics: the LOCAL row is saved first (the app edit is
 * authoritative), then the change is propagated to Outlook via Graph PATCH.
 * A Graph failure degrades gracefully — the local change persists, the row is
 * marked sync_status='pending', a sync_log row + notification record the
 * failure, and the next delta sync / retry reconciles the mirror.
 *
 * LOCAL-FIRST (29 Sep 2026): an event with no Outlook copy, or a server with
 * Outlook write-back switched off, is still edited in the portal — the
 * calendar works without Outlook. Only the mirror step is skipped.
 *
 * Own calendar, or an owner/admin of the same practice (OWNERCAL-6): the
 * change is made on the owner's calendar (their sync settings, Splose queue
 * and Outlook) and audited with the actor and forUser.
 *
 * Body: { title?, startTime?, endTime?, location? }
 */
router.patch('/api/outlook/events/:dbId', requireAuth, requireEventUuid, async (req, res) => {
  try {
    const { dbId } = req.params;
    const { title, startTime, endTime, location } = req.body;

    const scope = await eventCalendarScope(req, dbId);
    const ev = await db.pool.query(
      'SELECT outlook_id FROM events WHERE id = $1 AND user_id = $2',
      [dbId, scope.userId]
    );
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });

    // The save itself (local-first write, Splose queue, Outlook mirror) lives
    // in event-move.js so the phone's move takes exactly the same road.
    const r = await require('./event-move').moveEvent({
      userId: scope.userId, actorId: req.session.userId, dbId,
      outlookId: ev.rows[0].outlook_id, fields: { title, startTime, endTime, location },
    });
    await auditForOther(req, scope, 'calendar.event_updated', dbId, {
      fields: ['title', 'startTime', 'endTime', 'location'].filter(k => req.body[k] !== undefined),
    });
    // Same response the portal has always had.
    const { splose, ...body } = r;
    if (body.outlookStatus === 'failed' || body.outlookStatus === 'saved') delete body.outlookStatus;
    res.json(body);
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Outlook update error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Failed to update Outlook event' });
  }
});

/**
 * DELETE /api/outlook/events/:dbId
 * Remove an event from Outlook AND soft-delete the local record.
 * If Outlook returns 404 (already deleted), we still soft-delete locally.
 *
 * CASCADE (2026-08-09): travel blocks that belong to the event go with it —
 * explicitly linked blocks (related_event_id, migration 016) always; legacy
 * unlinked blocks via the conservative adjacency rule in travel-cascade.js.
 * Each cascaded block is soft-deleted locally + best-effort deleted in Graph.
 *
 * ?dryRun=1 — preview only: reports what WOULD be deleted (the event plus its
 * travel-block cascade) without touching the DB or Graph. The frontend uses
 * this to render an accurate confirmation message before deleting.
 */
router.delete('/api/outlook/events/:dbId', requireAuth, requireEventUuid, async (req, res) => {
  try {
    // Own calendar, or an owner/admin of the same practice (OWNERCAL-6).
    const scope = await eventCalendarScope(req, req.params.dbId);
    const r = await deleteEventCore(req, req.params.dbId, {
      calendarUserId: scope.userId,
      dryRun: req.query.dryRun === '1' || req.query.dryRun === 'true',
      // ?cascade=0 — a "Swap type" replacement (25 Nov 2026): the new booking
      // sits in the very same slot, so the travel around it still serves it.
      noCascade: req.query.cascade === '0' || req.query.cascade === 'false',
      reasonId: req.body && req.body.reasonId,
    });
    res.status(r.status).json(r.body);
  } catch (err) {
    console.error('Outlook delete error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Failed to delete event' });
  }
});

/**
 * Remove one of the caller's events (the DELETE route above, and the phone's
 * rebook — mobile-event-edit.js). The DELETE route may pass calendarUserId:
 * an event on a calendar the caller manages, already checked by
 * eventCalendarScope (OWNERCAL-6); the actor stays the signed-in user.
 * Same order as ever: Splose cancel queued, Outlook copies removed
 * best-effort, local soft-delete, audit.
 * Returns { status, body }; throws only for an unexpected failure.
 */
async function deleteEventCore(req, dbId, { dryRun = false, noCascade = false, reasonId = null, calendarUserId = null } = {}) {
  {
    // Whose calendar the row is on. Only the DELETE route passes another
    // person's id, after eventCalendarScope; every other caller (the phone's
    // rebook) removes the signed-in user's own row.
    const calUserId = calendarUserId || req.session.userId;
    const actorId = req.session.userId;
    // An already soft-deleted row is gone: a second DELETE (owner then admin,
    // or a double click) is a 404 with no second audit row (OWNERCAL-D1-2).
    const ev = await db.pool.query(
      `SELECT outlook_id, title, start_time, end_time, splose_id, user_id, source FROM events
        WHERE id = $1 AND user_id = $2 AND (is_deleted IS NULL OR is_deleted = FALSE)`,
      [dbId, calUserId]
    );
    if (!ev.rows.length) return { status: 404, body: { error: 'Event not found' } };

    const { outlook_id: outlookId, title, start_time: startTime, end_time: endTime } = ev.rows[0];
    const sploseLinkedId = ev.rows[0].splose_id;

    // ── Collect the travel-block cascade ────────────────────────────────────
    // Candidates: every surviving event for this user explicitly linked to the
    // deleted event, plus everything within a ±1 day window (the adjacency
    // rule needs the neighbouring non-travel events too). Selection itself is
    // pure — see travel-cascade.js.
    let cascade = [];
    if (!noCascade) try {
      const params = [calUserId, dbId];
      let windowSql = '';
      if (startTime && endTime) {
        windowSql = `OR (start_time >= $3::timestamptz - interval '1 day'
                     AND start_time <= $4::timestamptz + interval '1 day')`;
        params.push(startTime, endTime);
      }
      const candidates = await db.pool.query(
        `/* cascade-candidates */
         SELECT id, title, event_type, outlook_id, related_event_id, start_time, end_time
         FROM events
         WHERE user_id = $1 AND id != $2
           AND (is_deleted IS NULL OR is_deleted = FALSE)
           AND (related_event_id = $2 ${windowSql})`,
        params
      );
      cascade = collectCascadeTravelBlocks(
        { id: dbId, start_time: startTime, end_time: endTime },
        candidates.rows || []
      );
    } catch (cascadeErr) {
      // Cascade collection must never block the delete itself.
      console.warn(`⚠️ Travel-block cascade lookup failed (non-fatal): ${cascadeErr.message}`);
      cascade = [];
    }

    const travelBlockIds    = cascade.map((b) => b.id);
    const travelBlockTitles = cascade.map((b) => b.title);

    if (dryRun) {
      return { status: 200, body: {
        ok: true, dryRun: true, title,
        deleted: 0,
        travelBlocksDeleted: cascade.length,
        travelBlockIds, travelBlockTitles,
      } };
    }

    // Draft-and-publish (058): cancelling a Splose-linked appointment queues a
    // Splose cancellation (reason chosen at review); a pending create that
    // never reached Splose is simply discarded. The local soft-delete below
    // still happens, so the queue row survives via the events FK (soft delete).
    // Sync settings (081): a direction switched off leaves the other side as it is.
    const delPrefs = await require('./sync-preferences').effectiveOrNull(db, calUserId);
    if (flagsDraft().isSploseDraftSyncEnabled()
        && require('./sync-preferences').allowsLinked(delPrefs, 'portal_to_splose', { manual: true })) {
      try {
        if (await draftSync.mayNeedCancel(db, dbId, sploseLinkedId)) {
          const qrow = await draftSync.enqueueChange(db, {
            userId: calUserId, createdBy: actorId, eventId: dbId, action: 'cancel',
            payload: { reasonId: reasonId ? Number(reasonId) : null, summary: title,
                       start: startTime ? new Date(startTime).toISOString() : null, end: endTime ? new Date(endTime).toISOString() : null },
          });
          if (qrow) require('./splose-sync-routes').notifyQueued(calUserId);
        }
      } catch (qErr) { console.warn('⚠️  Splose draft queue (cancel) failed (non-fatal):', qErr.message); }
    }
    // A report or non-face-to-face block's Splose copies go with it.
    try { await require('./splose-activity-sync').queueEventDeleted(db, dbId, req.session.userId); }
    catch (qErr) { console.warn('⚠️  Splose activity queue (cancel) failed (non-fatal):', qErr.message); }

    // ── Best-effort Graph deletes (event + cascaded travel blocks) ──────────
    let deletedFromOutlook = false;
    // What happened to the main event's Outlook copy: not_linked | not_connected
    // | deleted | disabled | failed.
    let outlookStatus = outlookId ? 'not_connected' : 'not_linked';
    const outlookTargets = [
      ...(outlookId ? [{ outlookId, title, isMain: true }] : []),
      ...cascade.filter((b) => b.outlook_id).map((b) => ({ outlookId: b.outlook_id, title: b.title, isMain: false })),
    ];
    if (outlookTargets.length && !require('./sync-preferences').allowsLinked(delPrefs, 'portal_to_outlook')) {
      // Held: the Outlook copies stay; "Sync now" offers to remove them later.
      outlookStatus = outlookId ? 'held' : outlookStatus;
    } else if (outlookTargets.length) {
      // Only the calendar owner's own token (10 Oct 2026), as the create path:
      // the rows live in their mailbox, and another person's token can only
      // miss (404) or act on that person's calendar instead.
      let accessToken = null;
      try {
        accessToken = await getValidAccessToken(await db.getUser(calUserId));
      } catch (tokenErr) {
        console.warn(`⚠️ Outlook delete skipped (non-fatal): ${tokenErr.message}`);
      }
      if (accessToken) {
        for (const target of outlookTargets) {
          try {
            await outlookApi.deleteOutlookEvent(accessToken, target.outlookId);
            if (target.isMain) { deletedFromOutlook = true; outlookStatus = 'deleted'; }
            console.log(`🗑️ Deleted from Outlook: ${target.outlookId} — "${target.title}"`);
          } catch (outlookErr) {
            // Treat ALL Outlook errors as non-fatal for delete — the event may
            // already be gone (ErrorItemNotFound / 404) or the token may be
            // temporarily invalid. Always proceed with the local soft-delete
            // so the UI stays consistent.
            if (target.isMain) outlookStatus = outlookErr.code === 'FEATURE_DISABLED' ? 'disabled' : 'failed';
            console.warn(`⚠️ Outlook delete skipped (non-fatal): ${outlookErr.message}`);
          }
        }
      }
    }

    // No Outlook id does not prove there is no copy: a create may have been
    // cut off after Outlook saved it. The push sweep looks for it afterwards.
    if (!outlookId && ev.rows[0].source === 'app' && flagsDraft().isOutlookWriteEnabled()
        && require('./sync-preferences').allowsLinked(delPrefs, 'portal_to_outlook')) {
      try {
        const owner = await db.getUser(calUserId);
        if (owner && owner.access_token) await require('./outlook-push-sweep').openOwed(db, dbId);
      } catch (e) { console.warn('⚠️  Outlook copy check not recorded (non-fatal):', e.message); }
    }

    // Soft-delete locally — this is the authoritative action. Guarded so of
    // two concurrent deletes only one tombstones the row and audits; the other
    // is a 404 (OWNERCAL-D1-2).
    const tomb = await db.pool.query(`
      UPDATE events
      SET is_deleted = TRUE, deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND user_id = $2 AND (is_deleted IS NULL OR is_deleted = FALSE)
      RETURNING id
    `, [dbId, calUserId]);
    if (tomb && Array.isArray(tomb.rows) && tomb.rows.length === 0 && tomb.rowCount === 0) {
      return { status: 404, body: { error: 'Event not found' } };
    }
    // Its background Outlook copy may have landed after outlook_id was read
    // above: that copy has to go too, now or by the push sweep.
    if (!outlookId && flagsDraft().isOutlookWriteEnabled()) {
      try {
        const late = await db.pool.query('SELECT outlook_id FROM events WHERE id = $1 AND is_deleted = TRUE', [dbId]);
        const lateId = late.rows[0] && late.rows[0].outlook_id;
        if (lateId && require('./sync-preferences').allowsLinked(delPrefs, 'portal_to_outlook')) {
          await require('./outlook-push-sweep').openOwed(db, dbId);
          queueOutlookMirror(calUserId, () => removeUndoneCopy(calUserId, dbId, lateId));
        }
      } catch (e) { console.warn('⚠️  Late Outlook copy check failed (non-fatal):', e.message); }
    }

    // Soft-delete the cascaded travel blocks (user-scoped, same tombstone shape)
    if (travelBlockIds.length) {
      await db.pool.query(`
        UPDATE events
        SET is_deleted = TRUE, deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ANY($1) AND user_id = $2
      `, [travelBlockIds, calUserId]);
    }

    // Audit (identifiers only — established pattern)
    await db.logAuditEvent({
      actorUserId: actorId, action: 'calendar.event_deleted',
      targetType: 'event', targetId: dbId, ipAddress: req.ip,
      metadata: { forUser: calUserId, travelBlocksDeleted: travelBlockIds.length, travelBlockIds },
    }).catch(() => {});

    return { status: 200, body: {
      ok: true, deletedFromOutlook, outlookStatus, title,
      deleted: 1,
      travelBlocksDeleted: travelBlockIds.length,
      travelBlockIds, travelBlockTitles,
    } };
  }
}

/**
 * POST /api/outlook/events/:dbId/restore
 * Undo a soft-delete (Cmd+Z, 2026-08-09): un-tombstones the event row plus the
 * specific cascaded travel-block ids the caller got back from the DELETE.
 *
 * Body: { travelBlockIds?: [] } — each id is validated (caller's own row,
 * event_type='travel', currently soft-deleted); ids that don't check out are
 * silently dropped, exactly mirroring the cascade's conservatism.
 *
 * LOCAL-FIRST: the rows are restored in the DB unconditionally. Outlook is
 * best-effort — for every restored row that HAD an outlook_id we re-create the
 * Graph event (the old one was deleted) and store the NEW outlook_id; a Graph
 * failure leaves the row restored locally with sync_status='pending' plus a
 * sync_log failure note (the established degradation pattern).
 *
 * 404 — not the caller's event; 409 — the event is not deleted.
 */
router.post('/api/outlook/events/:dbId/restore', requireAuth, requireEventUuid, async (req, res) => {
  try {
    const { dbId } = req.params;

    // Own calendar, or an owner/admin of the same practice (OWNERCAL-6) —
    // the delete route's rule, so an owner's delete can be undone.
    const scope = await eventCalendarScope(req, dbId);
    const calUserId = scope.userId;
    const ev = await db.pool.query(
      `SELECT id, outlook_id, title, start_time, end_time, location, categories, is_deleted
       FROM events WHERE id = $1 AND user_id = $2`,
      [dbId, calUserId]
    );
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });
    if (!ev.rows[0].is_deleted) {
      return res.status(409).json({ error: 'Event is not deleted — nothing to restore' });
    }

    // Validate the requested travel-block ids: caller's own, travel, tombstoned.
    const requestedIds = (Array.isArray(req.body?.travelBlockIds) ? req.body.travelBlockIds : [])
      .filter((x) => typeof x === 'string' && x);
    let travelRows = [];
    if (requestedIds.length) {
      try {
        const tb = await db.pool.query(
          `/* restore-travel-validation */
           SELECT id, outlook_id, title, start_time, end_time, location, categories
           FROM events
           WHERE id = ANY($1) AND user_id = $2
             AND event_type = 'travel' AND is_deleted = TRUE`,
          [requestedIds, calUserId]
        );
        travelRows = tb.rows || [];
      } catch (valErr) {
        // Malformed ids (bad UUID etc.) must not block restoring the event itself.
        console.warn(`⚠️ Travel-block restore validation failed (non-fatal): ${valErr.message}`);
        travelRows = [];
      }
    }
    const travelBlockIds = travelRows.map((r) => r.id);

    // Un-soft-delete locally — the authoritative action (event + validated blocks)
    const restoreIds = [dbId, ...travelBlockIds];
    await db.pool.query(
      `UPDATE events
       SET is_deleted = FALSE, deleted_at = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE id = ANY($1) AND user_id = $2`,
      [restoreIds, calUserId]
    );

    // ── Best-effort Graph re-creates for rows that HAD an Outlook event ─────
    // The original Graph events were deleted with the cascade, so restoring
    // means creating NEW ones and storing the new ids.
    const graphTargets = [
      ...(ev.rows[0].outlook_id ? [{ ...ev.rows[0], dbRowId: dbId }] : []),
      ...travelRows.filter((r) => r.outlook_id).map((r) => ({ ...r, dbRowId: r.id })),
    ];
    let outlookRecreated = 0, outlookPending = 0;
    // not_linked | not_connected | synced | disabled | failed
    let outlookStatus = graphTargets.length ? 'not_connected' : 'not_linked';
    if (graphTargets.length) {
      // Only the calendar owner's own token (10 Oct 2026), as the create path:
      // createOutlookEvent writes to whoever owns the token, and a copy in
      // another person's mailbox comes back through their delta sync as a
      // duplicate appointment on their calendar. No token → rows stay pending.
      let accessToken = null;
      try {
        accessToken = await getValidAccessToken(await db.getUser(calUserId));
      } catch (tokenErr) {
        console.warn(`⚠️ Outlook restore skipped (non-fatal): ${tokenErr.message}`);
      }
      let disabled = false;
      for (const target of graphTargets) {
        let recreated = false;
        if (accessToken) {
          try {
            const created = await outlookApi.createOutlookEvent(accessToken, {
              title:      target.title,
              startTime:  target.start_time,
              endTime:    target.end_time,
              location:   target.location || '',
              categories: Array.isArray(target.categories) ? target.categories : [],
              appEventId: target.dbRowId,
              sploseId:   null,
            });
            // Link through the same release-and-link transaction as a new
            // booking: a delta tick that imported the re-created event in the
            // gap would otherwise trip events_user_outlook_unique here and
            // leave the row pointing at the deleted Graph event (10 Oct 2026).
            // The row is the caller's — the SELECTs above are user-scoped.
            await db.updateEventOutlookId(target.dbRowId, created.outlookId);
            await db.pool.query(
              `UPDATE events SET last_modified_by = 'app' WHERE id = $1 AND user_id = $2`,
              [target.dbRowId, calUserId]
            );
            await db.pool.query(
              `INSERT INTO sync_log (event_id, action, source, target, status) VALUES ($1, 'created', 'app', 'outlook', 'success')`,
              [target.dbRowId]
            ).catch(() => {});
            outlookRecreated += 1;
            recreated = true;
            console.log(`♻️ Restored to Outlook: ${created.outlookId} — "${target.title}"`);
          } catch (graphErr) {
            if (graphErr.code === 'FEATURE_DISABLED') disabled = true;
            console.warn(`⚠️ Outlook re-create failed (non-fatal): ${graphErr.message}`);
            await db.pool.query(
              `INSERT INTO sync_log (event_id, action, source, target, status, error_message) VALUES ($1, 'created', 'app', 'outlook', 'failed', $2)`,
              [target.dbRowId, graphErr.message]
            ).catch(() => {});
          }
        }
        if (!recreated) {
          // Local-first degradation: row stays restored, flagged for reconciliation.
          outlookPending += 1;
          await db.pool.query(
            `UPDATE events SET sync_status = 'pending' WHERE id = $1 AND user_id = $2`,
            [target.dbRowId, calUserId]
          ).catch(() => {});
        }
      }
      if (accessToken) outlookStatus = !outlookPending ? 'synced' : (disabled ? 'disabled' : 'failed');
    }

    // Audit (identifiers + counts only — established pattern)
    await db.logAuditEvent({
      actorUserId: req.session.userId, action: 'calendar.event_restored',
      targetType: 'event', targetId: dbId, ipAddress: req.ip,
      metadata: {
        forUser: calUserId,
        travelBlocksRestored: travelBlockIds.length, travelBlockIds,
        outlookRecreated, outlookPending,
      },
    }).catch(() => {});

    res.json({
      ok: true, restored: 1, title: ev.rows[0].title,
      travelBlocksRestored: travelBlockIds.length, travelBlockIds,
      outlookRecreated, outlookPending, outlookStatus,
    });
  } catch (err) {
    console.error('Outlook restore error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Failed to restore event' });
  }
});

/**
 * POST /api/outlook/travel-blocks
 * Create a travel time block in Outlook — used when the app calculates travel
 * segments between sessions so Ann's Outlook calendar shows the driving time.
 * Also creates a local DB record (event_type='travel') so we can track/delete.
 *
 * Body: { start, end, fromLabel, toLabel, fromAddress?, toAddress?, travelMin,
 *         relatedEventId? }
 *
 * relatedEventId (migration 016) links the travel block to the appointment it
 * serves so deleting the appointment cascades to the block. Validated against
 * the caller's own events; silently dropped when it doesn't check out.
 */
router.post('/api/outlook/travel-blocks', requireAuth, async (req, res) => {
  try {
    const { start, end, fromLabel, toLabel, fromAddress, toAddress, travelMin, relatedEventId } = req.body;
    if (!start || !end) {
      return res.status(400).json({ error: 'start and end are required' });
    }

    // Validate the linkage target: must be the caller's own, non-deleted event.
    let linkedEventId = null;
    if (relatedEventId) {
      try {
        const link = await db.pool.query(
          `SELECT id FROM events WHERE id = $1 AND user_id = $2
             AND (is_deleted IS NULL OR is_deleted = FALSE)`,
          [relatedEventId, req.session.userId]
        );
        if (link.rows.length) linkedEventId = link.rows[0].id;
      } catch (_) { /* invalid UUID etc. — leave unlinked */ }
    }

    const user = await db.getUser(req.session.userId);
    const accessToken = await getValidAccessToken(user);

    const title    = `🚗 Travel: ${fromLabel || 'Origin'} → ${toLabel || 'Destination'}`;
    const location = toAddress || toLabel || '';
    const body     = `Auto-generated travel block (${travelMin || '?'} min).\nFrom: ${fromAddress || fromLabel || 'unknown'}\nTo: ${toAddress || toLabel || 'unknown'}`;

    const result = await outlookApi.createOutlookEvent(accessToken, {
      title,
      startTime:  start,
      endTime:    end,
      location,
      categories: ['Travel'],
      appEventId: null,
      sploseId:   null,
    });

    // Create a local DB record so travel blocks can be found and cleaned up
    const localEvent = await db.createEvent(req.session.userId, {
      title,
      description: body,
      startTime:   start,
      endTime:     end,
      location,
      eventType:   'travel',
      outlookId:   result.outlookId,
      categories:  ['Travel'],
    });

    // Mark as app-created and already synced; stamp the appointment linkage
    // so deleting the appointment cascades to this block (migration 016).
    await db.pool.query(
      `UPDATE events SET source = 'app', sync_status = 'synced', last_modified_by = 'app',
              related_event_id = $2
       WHERE id = $1`,
      [localEvent.id, linkedEventId]
    );

    // Log success
    await db.pool.query(
      `INSERT INTO sync_log (event_id, action, source, target, status) VALUES ($1, 'created', 'app', 'outlook', 'success')`,
      [localEvent.id]
    ).catch(() => {});

    console.log(`🚗 Travel block pushed to Outlook: ${result.outlookId} — ${title}`);
    res.status(201).json({ ok: true, outlookId: result.outlookId, dbId: localEvent.id, relatedEventId: linkedEventId });
  } catch (err) {
    if (handleFeatureDisabled(err, res)) return;
    console.error('Travel block create error:', err.response?.data || err.message);
    const userId = req.user?.id || req.session?.userId;
    if (userId) {
      storeNotificationLazy(userId, {
        type: 'outlook_writeback_failed',
        title: 'Travel block write to Outlook failed',
        message: `A travel time block could not be added to your Outlook calendar: ${err.message}. Try reconnecting Outlook in Settings.`,
        severity: 'warning',
        relatedEntity: 'integration',
        actionPayload: { action: 'reconnect_outlook' },
      }).catch(() => {});
    }
    res.status(500).json({ error: 'Failed to create travel block in Outlook', details: err.message });
  }
});

module.exports = router;
module.exports.cleanTravelSpec = cleanTravelSpec;
module.exports.getValidAccessToken = getValidAccessToken;
module.exports.createBookingCore = createBookingCore;
module.exports.waitForOutlookMirrors = waitForOutlookMirrors;
module.exports.deleteEventCore = deleteEventCore;
