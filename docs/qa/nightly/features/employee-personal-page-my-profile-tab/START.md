/opal-feature

## Idea
Employee Personal Page (My Profile Tab)

## Why
(not yet written in the tracker)

## Who uses it
(not yet written in the tracker)

## What they see
(not yet written in the tracker)

## What should happen
(not yet written in the tracker)

## Outcome
(not yet written in the tracker)

## Decisions
(none recorded)

## Where it lives today
`backend/profile-routes.js` (leave, CPD, PD documents, credentials,
work-schedule, notification prefs), `frontend/current/profile.js`, the
"PROFILE TAB" block in `mockup_v3.html`. Documents and credentials are
tested (`tests/integration/documents.itest.js`,
`tests/integration/credential-scans.itest.js`). Leave and CPD submit/approve
are built and guarded but have no test.

## Start here
Open `backend/profile-routes.js` and add an integration test — follow the
pattern in `tests/integration/documents.itest.js` — that: submits a leave
request as a therapist, confirms it is invisible to another therapist,
approves it as owner via `PATCH /api/profile/leave/:id/approve`, and asserts
the audit row from `db.logAuditEvent`. Repeat for
`/api/profile/cpd/:id/approve`. While there, consider moving the inline
`canApprove()`/`canViewAll()` role checks into `permissions.js` as a proper
permission, matching the house pattern.

## Done means
A new `tests/integration/profile-leave-cpd.itest.js` (or similar) exists and
passes, exercising submit → approve and submit → reject for both leave and
CPD, each asserting the resulting audit event. That moves this feature from
`built-untested` to `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
