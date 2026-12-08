# Employee Personal Page (My Profile Tab)

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **built-untested** (re-confirmed 2026-12-08 — documents/credentials integration re-run fresh tonight, 25/25 pass, matching 2026-12-07 exactly; unchanged since 2026-12-05)
- Addressed this window (real window: `df80f88..dbcedb8`, 2 commits since the 2026-12-07 audit): **no**
- Created (any located code): **yes**

## Located

- `backend/profile-routes.js` — every route `requireAuth`-guarded; no `requirePermission`/`requireRole` middleware array, but every sensitive action does an inline check instead: `canApprove(req.user)` guards leave/CPD approve+reject and credential verify; document download checks `canViewAll(req.user)` or `doc.user_id !== req.user.id`; deletes are scoped by `req.user.id` in the SQL. File header documents this — self-scoped/inline-checked by design, not a missing guard.
- Covers: leave requests + approval, CPD requests + approval, PD documents (upload/download/delete), credentials (add/verify), work-schedule, notification prefs, setup-status.
- Frontend: PROFILE TAB (`mockup_v3.html:4705`).

## Tests

- Unit: `credential-extraction.test.js`, `credential-surface-guards.test.js`, `splose-credentials.test.js`, `smart-route-backend.test.js`, `frontend-stage2-guards.test.js`, `frontend-stage3-guards.test.js`, `onboarding-security.test.js` — 7 suites, **434/434 pass**. No dedicated `profile-routes.js` unit test file exists.
- Integration (`DB_NAME=therapy_scheduler_audit`): `documents.itest.js`, `credential-scans.itest.js` — **25/25 pass**. These exercise `/api/profile/documents` and `/api/profile/credentials`.
- **Gap, unchanged from prior nights**: no test anywhere exercises `/api/profile/leave` or `/api/profile/cpd` POST/approve/reject — only a permission-prefix unit test touches the URL string. The leave/CPD approval round-trip has zero automated coverage.
- **Carried forward, not re-tested tonight** (only runs under the weekly full-suite, and today is not the Sunday deep-run night): `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 "storage failure behaviour" case fails under this sandbox because the test process still runs as `root` (`whoami` re-confirmed tonight) and root bypasses the `chmod 0o000` permission denial the test relies on. Environment artifact, not a `profile-routes.js` defect — see the 2026-12-06 brief for the full analysis. Still an open question for whether CI's runner has the same gap.
- `node --check profile-routes.js`: clean.

## Open tasks from the tracker

The single task "Review Portal Structure" is `todo`; its own notes (verbatim, see START.md) ask for exactly this kind of hands-on button-by-button verification, including the leave/CPD approval relationship — which is also the concrete test gap found above.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to this feature.

## Reason

The leave, CPD and documents workflow is built and correctly access-controlled. Documents and credentials already have real integration-test coverage (25/25 passing tonight). But the leave and CPD request/approve/reject workflow — the part the task notes specifically ask to be tested — has no automated test at all.
