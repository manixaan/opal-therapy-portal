/**
 * MULTI-THERAPIST CALENDAR ROUTES
 *
 * Provides therapist profile management and multi-therapist calendar queries.
 * All routes enforce permission rules server-side via calendar-permissions.js.
 *
 * Endpoints:
 *   GET  /api/therapists                 — list all therapist profiles (owner/admin; read_only view-only)
 *   GET  /api/therapists/me              — get own therapist profile
 *   GET  /api/therapists/:id             — get a specific profile (owner/admin/read_only or self)
 *   POST /api/therapists                 — create a therapist profile (owner only)
 *   PUT  /api/therapists/:id             — update a profile (owner or self)
 *
 *   GET  /api/calendar/events            — events for one or more therapists
 *   GET  /api/calendar/master            — merged master calendar (owner/admin; read_only view-only)
 *   GET  /api/calendar/availability      — free/busy grid for selected therapists
 */

'use strict';

const express = require('express');
const router  = express.Router();
const db      = require('./database');

const {
  canViewMasterCalendar,
  canViewTherapistCalendar,
  canManageTherapistSchedule,
  canViewFinancials,
  stripFinancials,
  filterEventsForUser,
  requireMasterCalendarAccess,
} = require('./calendar-permissions');

// ── Auth middleware ──────────────────────────────────────────────────────────
// From the single permissions.js choke point (read_only write-block
// included). This file used to define its own copy WITHOUT that block.
const { requireAuth, requireRole } = require('./permissions');

// Therapist profile ids are UUIDs. A malformed one is "not found" — never a
// 500 carrying Postgres's uuid-cast message (audit ACCOUNTS-5). 500s in this
// file return a fixed message; the detail stays in the server log.
const PROFILE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function requireProfileIdParam(req, res, next) {
  if (!PROFILE_UUID_RE.test(String(req.params.id || ''))) {
    return res.status(404).json({ error: 'Therapist profile not found' });
  }
  next();
}

// A profile in another practice does not exist as far as this caller is
// concerned (audit OWNERCAL-2) — the same 404 master/events/cancel/series/
// sync-settings give. Your own profile is always yours.
function profileOutsideCallerOrg(user, profile) {
  if (String(user.therapist_profile_id) === String(profile.id)) return false;
  return String(profile.organisation_id ?? '') !== String(user.organisation_id ?? '');
}

// A read_only account sees a therapist profile view-only (OWNERCAL-8): who
// the therapist is and how she is drawn, never the integration identifiers
// the owner manages (Splose practitioner link, Outlook calendar / Microsoft
// ids) or her default work location. Allowlist, so a new column stays hidden.
const READ_ONLY_PROFILE_FIELDS = [
  'id', 'user_id', 'organisation_id', 'display_name', 'role_title', 'colour',
  'is_active', 'created_at', 'updated_at',
  'user_name', 'user_email', 'user_is_active', 'has_outlook_connected',
];
function profileForViewer(profile, user) {
  if (!profile || user.role !== 'read_only') return profile;
  const out = {};
  for (const k of READ_ONLY_PROFILE_FIELDS) if (k in profile) out[k] = profile[k];
  return out;
}

// ── Helper: resolve and validate therapistIds from query params ─────────────
function parseTherapistIds(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  return arr.map(s => s.trim()).filter(Boolean);
}

// ── Helper: format event for API response ──────────────────────────────────
function formatEvent(ev, user) {
  const base = {
    id:                 ev.id,
    therapistProfileId: ev.therapist_profile_id,
    therapistName:      ev.therapist_name      || null,
    therapistColour:    ev.therapist_colour    || null,
    therapistRoleTitle: ev.therapist_role_title || null,
    organisationId:     ev.organisation_id,
    title:              ev.title,
    start:              ev.start_time,
    end:                ev.end_time,
    location:           ev.location,
    eventType:          ev.event_type,
    source:             ev.source,
    outlookId:          ev.outlook_id,
    sploseId:           ev.splose_id,
    clientName:         ev.client_name,
    categories:         ev.categories,
    isDeleted:          ev.is_deleted,
    isCancelled:        ev.status === 'cancelled',
    manualLocation:     ev.manual_location,
    createdAt:          ev.created_at,
    updatedAt:          ev.updated_at,
  };
  return stripFinancials(base, user);
}

// ══════════════════════════════════════════════════════════════════════════════
// THERAPIST PROFILE ROUTES
// ══════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/therapists
 * List all active therapist profiles for the organisation.
 * Owner and Admin; read_only gets the view-only projection (OWNERCAL-8).
 */
router.get('/api/therapists', requireAuth, requireRole('owner', 'admin', 'read_only'), async (req, res) => {
  try {
    const orgId = req.user.organisation_id;
    if (!orgId) return res.status(400).json({ error: 'User has no organisation assigned' });

    const profiles = await db.getAllTherapistProfiles(orgId);
    res.json({ profiles: profiles.map(p => profileForViewer(p, req.user)) });
  } catch (err) {
    console.error('GET /api/therapists error:', err.message);
    res.status(500).json({ error: 'Could not load therapist profiles' });
  }
});

/**
 * GET /api/therapists/me
 * Get the logged-in user's own therapist profile. Returns 404 if they don't have one.
 */
router.get('/api/therapists/me', requireAuth, async (req, res) => {
  try {
    const profile = await db.getTherapistProfile(req.user.id);
    if (!profile) return res.status(404).json({ error: 'No therapist profile for this account' });
    res.json({ profile });
  } catch (err) {
    console.error('GET /api/therapists/me error:', err.message);
    res.status(500).json({ error: 'Could not load your therapist profile' });
  }
});

/**
 * GET /api/therapists/:id
 * Get a specific therapist profile by its UUID.
 * Owner/Admin can view any. Therapist can only view their own.
 */
router.get('/api/therapists/:id', requireAuth, requireProfileIdParam, async (req, res) => {
  try {
    const profile = await db.getTherapistProfileById(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Therapist profile not found' });

    if (!canViewTherapistCalendar(req.user, profile.id)) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if (profileOutsideCallerOrg(req.user, profile)) {
      return res.status(404).json({ error: 'Therapist profile not found' });
    }
    res.json({ profile: profileForViewer(profile, req.user) });
  } catch (err) {
    console.error('GET /api/therapists/:id error:', err.message);
    res.status(500).json({ error: 'Could not load that therapist profile' });
  }
});

/**
 * POST /api/therapists
 * Create a therapist profile for a user.
 * Owner only. The target user must exist and have isTreatingTherapist=true (or owner sets it).
 *
 * Body: { userId, displayName, roleTitle?, colour?, splosePractitionerId? }
 */
router.post('/api/therapists', requireAuth, requireRole('owner'), async (req, res) => {
  try {
    const { userId, displayName, roleTitle, colour, splosePractitionerId, outlookCalendarId } = req.body;
    if (!userId || !displayName) {
      return res.status(400).json({ error: 'userId and displayName are required' });
    }

    // Ensure the target user belongs to the same org
    const targetUser = await db.getUser(userId);
    if (!targetUser) return res.status(404).json({ error: 'Target user not found' });
    if (targetUser.organisation_id !== req.user.organisation_id) {
      return res.status(403).json({ error: 'Target user is not in your organisation' });
    }

    const profile = await db.upsertTherapistProfile({
      userId,
      organisationId:       req.user.organisation_id,
      displayName,
      roleTitle:            roleTitle            || null,
      colour:               colour               || '#5b6af0',
      splosePractitionerId: splosePractitionerId || null,
      outlookCalendarId:    outlookCalendarId    || null,
    });

    // Mark the user as a treating therapist and link the profile ID
    await db.pool.query(`
      UPDATE users
      SET is_treating_therapist = TRUE,
          therapist_profile_id  = $1,
          updated_at            = CURRENT_TIMESTAMP
      WHERE id = $2
    `, [profile.id, userId]);

    // Backfill existing events for this user
    const backfilled = await db.backfillEventTherapistProfile(
      userId, profile.id, req.user.organisation_id
    );

    await db.logAuditEvent({
      actorUserId:    req.user.id,
      action:         'therapist_profile_created',
      targetType:     'therapist_profile',
      targetId:       profile.id,
      metadata:       { displayName, userId },
      organisationId: req.user.organisation_id,
    });

    res.json({ profile, backfilledEvents: backfilled });
  } catch (err) {
    console.error('POST /api/therapists error:', err.message);
    res.status(500).json({ error: 'Could not create the therapist profile' });
  }
});

/**
 * PUT /api/therapists/:id
 * Update a therapist profile.
 * Owner can update any. Therapist can update their own (limited fields).
 *
 * Body: { displayName?, roleTitle?, colour?, splosePractitionerId?, outlookCalendarId?, defaultWorkLocationId? }
 */
router.put('/api/therapists/:id', requireAuth, requireProfileIdParam, async (req, res) => {
  try {
    const profile = await db.getTherapistProfileById(req.params.id);
    if (!profile) return res.status(404).json({ error: 'Therapist profile not found' });

    // RBAC 2026-08-06: therapist-profile edits (identity, Splose mapping,
    // Outlook calendar id) are team-setup controls — owner or self only.
    // Admin retains schedule/calendar operations but not profile editing.
    const isSelf = String(req.user.therapist_profile_id) === String(profile.id);
    if (req.user.role !== 'owner' && !isSelf) {
      return res.status(403).json({ error: 'Access denied' });
    }
    if (profileOutsideCallerOrg(req.user, profile)) {
      return res.status(404).json({ error: 'Therapist profile not found' });
    }

    const { displayName, roleTitle, colour, splosePractitionerId, outlookCalendarId, defaultWorkLocationId } = req.body;

    // The Splose practitioner link decides whose caseload this account sees,
    // so it follows the same rules as splose-link-routes (audit ACCOUNTS-1):
    //   • a therapist never re-points her own link here — self-linking is
    //     Settings → Integrations, which requires the Splose email to match;
    //   • the owner may move it, but never onto a practitioner another active
    //     account in the practice already holds, and the change is audited;
    //   • clearing it is the explicit Disconnect, not a null in this body.
    const currentPrac = profile.splose_practitioner_id != null ? String(profile.splose_practitioner_id) : null;
    const wantPrac = splosePractitionerId === undefined ? undefined
      : (splosePractitionerId === null || String(splosePractitionerId).trim() === '' ? null : String(splosePractitionerId).trim());
    const pracChanging = wantPrac !== undefined && wantPrac !== currentPrac;
    if (pracChanging) {
      if (req.user.role !== 'owner') {
        return res.status(403).json({
          error: 'Link your Splose practitioner from Settings → Integrations (your Splose email must match your sign-in), or ask the practice owner.',
          code: 'practitioner_link_not_allowed',
        });
      }
      if (wantPrac === null) {
        return res.status(400).json({
          error: 'Use Disconnect in Users & Roles to remove a Splose practitioner link.',
          code: 'use_disconnect',
        });
      }
      if (wantPrac.length > 64) return res.status(400).json({ error: 'Invalid practitioner id', code: 'invalid_practitioner' });
      const claimed = await db.pool.query(
        `SELECT u.name, u.display_name
           FROM therapist_profiles tp JOIN users u ON u.id = tp.user_id
          WHERE tp.splose_practitioner_id = $1 AND tp.user_id <> $2 AND u.is_active = TRUE
            AND u.organisation_id IS NOT DISTINCT FROM $3
          LIMIT 1`, [wantPrac, profile.user_id, profile.organisation_id || null]);
      if (claimed.rows[0]) {
        const who = claimed.rows[0].display_name || claimed.rows[0].name || 'another account';
        return res.status(409).json({
          error: `That practitioner is already linked to ${who}. Disconnect it there first.`,
          code: 'practitioner_already_linked',
        });
      }
    }

    const updated = await db.upsertTherapistProfile({
      userId:               profile.user_id,
      organisationId:       profile.organisation_id,
      displayName:          displayName            || profile.display_name,
      roleTitle:            roleTitle              !== undefined ? roleTitle            : profile.role_title,
      colour:               colour                 !== undefined ? colour               : profile.colour,
      splosePractitionerId: pracChanging ? wantPrac : profile.splose_practitioner_id,
      outlookCalendarId:    outlookCalendarId      !== undefined ? outlookCalendarId    : profile.outlook_calendar_id,
      defaultWorkLocationId: defaultWorkLocationId !== undefined ? defaultWorkLocationId : profile.default_work_location_id,
    });

    if (pracChanging) {
      await db.logAuditEvent({
        actorUserId: req.user.id, organisationId: req.user.organisation_id || null,
        action: 'splose.practitioner_linked', targetType: 'splose_practitioner', targetId: wantPrac,
        metadata: { self: false, userId: profile.user_id, previous: currentPrac, via: 'therapist_profile' },
        ipAddress: req.ip,
      });
    }

    res.json({ profile: updated });
  } catch (err) {
    console.error('PUT /api/therapists/:id error:', err.message);
    res.status(500).json({ error: 'Could not update the therapist profile' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// CALENDAR EVENT ROUTES
// ══════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/calendar/events
 * Fetch events for one or more therapists.
 * Query params:
 *   therapistIds  — comma-separated UUID list (owner/admin can pass any; therapist limited to own)
 *   startDate     — ISO date string (inclusive)
 *   endDate       — ISO date string (inclusive)
 *
 * Backend enforces: therapist can only receive their own events.
 */
router.get('/api/calendar/events', requireAuth, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const requestedIds = parseTherapistIds(req.query.therapistIds || req.query.therapistId);

    // Resolve which therapist profile IDs to fetch
    let therapistProfileIds;
    if (req.user.role === 'therapist') {
      // Therapist always gets only their own — ignore any requested IDs
      if (!req.user.therapist_profile_id) {
        return res.json({ events: [] });
      }
      therapistProfileIds = [req.user.therapist_profile_id];
    } else if (requestedIds.length > 0) {
      // Owner/Admin: validate all requested IDs are accessible (same org)
      const orgProfiles = await db.getAllTherapistProfiles(req.user.organisation_id);
      const validIds = new Set(orgProfiles.map(p => p.id));
      therapistProfileIds = requestedIds.filter(id => validIds.has(id));
    } else {
      // Owner/Admin with no filter: return all therapists in org
      const orgProfiles = await db.getAllTherapistProfiles(req.user.organisation_id);
      therapistProfileIds = orgProfiles.map(p => p.id);
    }

    if (therapistProfileIds.length === 0) {
      return res.json({ events: [] });
    }

    const events = await db.getEventsForTherapists(therapistProfileIds, {
      startDate: startDate || null,
      endDate:   endDate   || null,
    });

    res.json({
      events:      events.map(ev => formatEvent(ev, req.user)),
      therapistIds: therapistProfileIds,
      count:       events.length,
    });
  } catch (err) {
    console.error('GET /api/calendar/events error:', err.message);
    res.status(500).json({ error: 'Could not load calendar events' });
  }
});

/**
 * GET /api/calendar/events/:eventId
 * One event, by its database id, for the event side panel opened from the
 * Master Scheduler (owner decision OWNERCAL-7, 7 Dec 2026). The scheduler
 * draws every therapist's day, but the caller's own calendar only holds her
 * own events, so a click on someone else's block loads it from here.
 *
 *   - Your own event: always (canEdit unless read_only / pre_employee).
 *   - Someone else's: owner/admin/read_only of the SAME practice
 *     (canViewMasterCalendar). canEdit only for owner/admin — the rule the
 *     edit routes themselves enforce (eventCalendarScope, OWNERCAL-6).
 *   - Anyone else, another practice, a deleted or missing row, or a
 *     malformed id: 404 (never a 403 that confirms the event exists).
 *
 * The row comes back in the shape GET /api/events returns (the calendar's
 * own feed), so the panel reads it exactly as it reads an own event, plus
 * whose calendar it is on. A read_only viewer gets no side-panel notes and
 * no account id — the panel is view-only for them.
 */
const EVENT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PANEL_EVENT_FIELDS = [
  'id', 'title', 'start_time', 'end_time', 'location', 'event_type', 'source', 'outlook_id',
  'splose_id', 'categories', 'custom_metadata', 'client_name', 'client_id', 'series_id',
  'series_index', 'status', 'manual_location', 'is_manual_location_override',
];
router.get('/api/calendar/events/:eventId', requireAuth, async (req, res) => {
  const notFound = () => res.status(404).json({ error: 'Event not found' });
  try {
    if (!EVENT_ID_RE.test(String(req.params.eventId || ''))) return notFound();
    const { rows: [ev] } = await db.pool.query(
      `SELECT e.*, u.organisation_id AS calendar_org_id,
              COALESCE(tp.display_name, u.display_name, u.name, u.email) AS calendar_name,
              tp.id AS calendar_profile_id, tp.colour AS calendar_colour
         FROM events e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN therapist_profiles tp ON tp.id::text = COALESCE(e.therapist_profile_id::text, u.therapist_profile_id)
        WHERE e.id = $1 AND (e.is_deleted IS NULL OR e.is_deleted = FALSE)`,
      [req.params.eventId]);
    if (!ev) return notFound();

    const role = req.user.role;
    const isOwn = String(ev.user_id) === String(req.session.userId);
    if (!isOwn) {
      if (!canViewMasterCalendar(req.user) || !req.user.organisation_id
          || String(ev.calendar_org_id ?? '') !== String(req.user.organisation_id)) return notFound();
    }
    const canEdit = isOwn ? !['read_only', 'pre_employee'].includes(role) : ['owner', 'admin'].includes(role);

    const event = {};
    PANEL_EVENT_FIELDS.forEach(k => { if (k in ev) event[k] = ev[k]; });
    let meta = event.custom_metadata;
    if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch (_) { meta = {}; } }
    meta = { ...(meta || {}) };
    if (!canEdit) delete meta.notes;
    event.custom_metadata = meta;

    res.json({
      event: stripFinancials(event, req.user),
      calendar: {
        isOwn,
        therapistProfileId: ev.calendar_profile_id || null,
        displayName: ev.calendar_name || null,
        colour: ev.calendar_colour || null,
        ...(canEdit ? { userId: String(ev.user_id) } : {}),
      },
      canEdit,
    });
  } catch (err) {
    console.error('GET /api/calendar/events/:eventId error:', err.message);
    res.status(500).json({ error: 'Could not load that appointment' });
  }
});

/**
 * GET /api/calendar/master
 * Owner/Admin only. Returns all events across all therapists in the org,
 * merged and tagged with therapist identity for the Master Calendar view.
 * Query params: startDate, endDate, therapistIds (optional filter)
 */
router.get('/api/calendar/master', requireAuth, requireMasterCalendarAccess, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const requestedIds = parseTherapistIds(req.query.therapistIds || req.query.therapistId);

    const orgProfiles = await db.getAllTherapistProfiles(req.user.organisation_id);
    const validIds    = new Set(orgProfiles.map(p => p.id));

    const therapistProfileIds = requestedIds.length > 0
      ? requestedIds.filter(id => validIds.has(id))
      : orgProfiles.map(p => p.id);

    if (therapistProfileIds.length === 0) {
      return res.json({ events: [], therapists: orgProfiles, count: 0 });
    }

    const events = await db.getEventsForTherapists(therapistProfileIds, {
      startDate: startDate || null,
      endDate:   endDate   || null,
    });

    // Build therapist lookup for the UI (colour, name, initials)
    const therapists = orgProfiles.map(p => ({
      id:          p.id,
      displayName: p.display_name,
      roleTitle:   p.role_title,
      colour:      p.colour,
      initials:    (p.display_name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase(),
      email:       p.user_email,
      hasOutlook:  p.has_outlook_connected,
    }));

    res.json({
      events:    events.map(ev => formatEvent(ev, req.user)),
      therapists,
      count:     events.length,
    });
  } catch (err) {
    console.error('GET /api/calendar/master error:', err.message);
    res.status(500).json({ error: 'Could not load the master calendar' });
  }
});

/**
 * GET /api/calendar/availability
 * Owner/Admin only. Returns free/busy grid for selected therapists.
 * Used by the Scheduling Assistant view.
 *
 * Query params:
 *   therapistIds  — comma-separated; required
 *   startDate     — ISO date string; required
 *   endDate       — ISO date string; required
 */
router.get('/api/calendar/availability', requireAuth, requireMasterCalendarAccess, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      return res.status(400).json({ error: 'startDate and endDate are required' });
    }

    const requestedIds = parseTherapistIds(req.query.therapistIds || req.query.therapistId);
    const orgProfiles  = await db.getAllTherapistProfiles(req.user.organisation_id);
    const validIds     = new Set(orgProfiles.map(p => p.id));

    const therapistProfileIds = requestedIds.length > 0
      ? requestedIds.filter(id => validIds.has(id))
      : orgProfiles.map(p => p.id);

    if (therapistProfileIds.length === 0) {
      return res.json({ availability: [] });
    }

    const availability = await db.getTherapistAvailability(
      therapistProfileIds, new Date(startDate), new Date(endDate)
    );

    res.json({ availability, startDate, endDate });
  } catch (err) {
    console.error('GET /api/calendar/availability error:', err.message);
    res.status(500).json({ error: 'Could not load availability' });
  }
});

/**
 * GET /api/calendar/therapists-summary
 * Quick summary of all therapists with their event count for the current week.
 * Used to populate the therapist selector chip list in the Master Calendar sidebar.
 * Owner/Admin only.
 */
router.get('/api/calendar/therapists-summary', requireAuth, requireMasterCalendarAccess, async (req, res) => {
  try {
    const orgId = req.user.organisation_id;
    if (!orgId) return res.status(400).json({ error: 'No organisation' });

    const profiles = await db.getAllTherapistProfiles(orgId);

    // For each profile, count events in the requested window
    const { startDate, endDate } = req.query;
    const summaries = await Promise.all(profiles.map(async p => {
      let eventCount = 0;
      if (startDate && endDate) {
        const r = await db.pool.query(
          `SELECT COUNT(*) FROM events
           WHERE therapist_profile_id = $1
             AND (is_deleted IS NULL OR is_deleted = FALSE)
             AND start_time >= $2 AND end_time <= $3`,
          [p.id, new Date(startDate), new Date(endDate)]
        );
        eventCount = parseInt(r.rows[0].count, 10);
      }
      return {
        id:          p.id,
        displayName: p.display_name,
        roleTitle:   p.role_title,
        colour:      p.colour,
        initials:    (p.display_name || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase(),
        email:       p.user_email,
        hasOutlook:  p.has_outlook_connected,
        eventCount,
      };
    }));

    res.json({ therapists: summaries });
  } catch (err) {
    console.error('GET /api/calendar/therapists-summary error:', err.message);
    res.status(500).json({ error: 'Could not load the therapist summary' });
  }
});

module.exports = router;
