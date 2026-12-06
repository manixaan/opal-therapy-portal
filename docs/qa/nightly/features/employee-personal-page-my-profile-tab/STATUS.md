# Employee Personal Page (My Profile Tab)

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **built-untested** (re-confirmed 2026-12-06 by re-reading the guards and re-running the tests fresh against commit `9e4a09b` — unchanged from the 2026-12-05 audit)
- Addressed this window (real window: `2d81cc7..9e4a09b`, 17 commits since the 2026-12-05 audit): **no**
- Created (any located code): **yes**

## Located

- `backend/profile-routes.js` — every route `requireAuth`-guarded; no `requirePermission`/`requireRole` middleware array, but every sensitive action does an inline check instead: `canApprove(req.user)` guards leave/CPD approve+reject and credential verify; document download checks `canViewAll(req.user)` or `doc.user_id !== req.user.id`; deletes are scoped by `req.user.id` in the SQL. File header documents this — self-scoped/inline-checked by design, not a missing guard.
- Covers: leave requests + approval, CPD requests + approval, PD documents (upload/download/delete), credentials (add/verify), work-schedule, notification prefs, setup-status.
- Frontend: PROFILE TAB (`mockup_v3.html:4705`).

## Tests

- Unit: `credential-extraction.test.js`, `credential-surface-guards.test.js`, `splose-credentials.test.js`, `smart-route-backend.test.js`, `frontend-stage2-guards.test.js`, `frontend-stage3-guards.test.js`, `onboarding-security.test.js` — 7 suites, **434/434 pass**. No dedicated `profile-routes.js` unit test file exists.
- Integration (`DB_NAME=therapy_scheduler_audit_f2`): `documents.itest.js`, `credential-scans.itest.js` — **25/25 pass**. These, plus `audit.itest.js` (run in earlier nights), exercise `/api/profile/documents` and `/api/profile/credentials`.
- **Gap, unchanged from prior nights**: no test anywhere exercises `/api/profile/leave` or `/api/profile/cpd` POST/approve/reject — only a permission-prefix unit test touches the URL string. The leave/CPD approval round-trip has zero automated coverage.
- **New finding tonight (from the weekly full-suite run)**: `tests/integration/readonly-and-hardening.itest.js`'s "D-6/D-7: storage failure behaviour" case — specifically the D-7 half ("unwritable storage → 5xx and the metadata row is rolled back") — fails consistently in this sandbox, reproduced both in the full run and in an isolated re-run. Cause: the test simulates an unwritable storage directory with `fs.chmodSync(dir, 0o000)`, but the test process runs as `root` here, and root bypasses Linux DAC permission checks — so the write succeeds (201) instead of failing, and the assertion that expects >= 500 fails. This is a sandbox/environment artifact, not a `profile-routes.js` code defect — the application code under test was never actually exercised on the failure path. Whether this also silently never-tests in CI depends on whether the CI runner also runs as root; worth a human check (see the brief's "Do this first").
- `node --check profile-routes.js`: clean.

## Open tasks from the tracker

The single task "Review Portal Structure" is `todo`; its own notes (verbatim, see START.md) ask for exactly this kind of hands-on button-by-button verification, including the leave/CPD approval relationship — which is also the concrete test gap found above.

## Commits in this window touching it

None. The 17 commits since the 2026-12-05 audit are all invoicing/billing/calendar-UI work unrelated to this feature.

## Reason

The leave, CPD and documents workflow is built and correctly access-controlled. Documents and credentials already have real integration-test coverage (25/25 passing tonight). But the leave and CPD request/approve/reject workflow — the part the task notes specifically ask to be tested — has no automated test at all.
