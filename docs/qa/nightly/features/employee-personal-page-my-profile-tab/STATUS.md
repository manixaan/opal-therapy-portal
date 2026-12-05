# Employee Personal Page (My Profile Tab)

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **built-untested** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- backend/profile-routes.js — every route requireAuth-guarded; leave/CPD approve-reject additionally checks an inline canApprove(user) => user.role === 'owner' (functionally correct, but not the canonical requirePermission middleware the backend-api rule asks for — worth normalising, not a security hole)
- Covers: leave requests + approval, CPD requests + approval, documents (upload/download/delete), credentials (add/verify)
- Frontend: PROFILE TAB (mockup_v3.html:4703)

## Tests

- Unit: No dedicated profile-routes.js unit test file exists
- Integration: documents and credentials ARE exercised: tests/integration/documents.itest.js, readonly-and-hardening.itest.js, audit.itest.js all hit /api/profile/documents and /api/profile/credentials and pass. Leave and CPD request/approve/reject have NO test coverage anywhere in the suite (grepped the full tests/ tree for 'profile/leave' and 'profile/cpd' — only a path-allowlist unit test mentions the URL string, nothing exercises the behaviour).

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

The leave, CPD and documents workflow is built and correctly access-controlled. Documents and credentials already have real integration-test coverage. But the leave and CPD request/approve/reject workflow — the part the task notes specifically ask to be tested — has no automated test at all.
