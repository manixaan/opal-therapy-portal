/opal-critical

**Idea:** Employee Personal Page (My Profile Tab)

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

**Decisions:** (not yet written in the tracker)

## Where it lives today

- Tab markup: `frontend/current/mockup_v3.html` lines 4676–4952 (PROFILE TAB).
- Frontend logic: `frontend/current/profile.js`.
- Backend: `backend/profile-routes.js`, mounted in `backend/server.js`.
- Permissions: `backend/permissions.js` (`requireAuth`, `requirePermission`).

## Start here

Do the hands-on pass the tracker's "Review Portal Structure" task asks for:
log in as a therapist and click through every pf-card (Personal Details, Work
Locations, Leave, CPD, PD Documents, Credentials, Notifications), then as
owner approve/reject one leave request and one CPD activity the therapist
submitted, and confirm the therapist's view updates. While there, add an
integration test for leave/CPD submit+approve+reject in
`backend/tests/integration/` — copy the pattern in `documents.itest.js` (agent
login, cross-user checks, owner-only actions). Separately, consider replacing
the inline `canApprove(user) { return user?.role === 'owner'; }` in
`profile-routes.js` with a registered permission (e.g. `approve_leave`) in
`permissions.js`, matching the `view_all_travel` route in the same file.

## Done means

A new `tests/integration/profile-leave-cpd.itest.js` (or similar) passes,
covering submit → owner approve → therapist sees "approved", and submit →
owner reject → therapist sees "rejected" with the reason. Evidence label
should then move to `proven` once that integration test exists alongside a
recorded browser pass of the same click-through.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
