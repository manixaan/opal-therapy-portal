# Clinical resources

Tracker stage: idea
Tracker environment: none
Evidence label: **proven** (with a staleness caveat on the browser check)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes

## Located files

`backend/resources-routes.js`, `backend/resource-hub-r2-routes.js`,
`backend/resource-library-routes.js`, `backend/resource-ingestion-routes.js`
(mounted `backend/server.js:538-550`), plus 10 supporting `resource-*.js`
modules; frontend `frontend/current/resourcehub.js`. 18 matching test
files (11 unit + 7 integration).

## Guard check

All four routers apply `requireAuth` at router level.
`resources-routes.js:35-43` additionally default-denies `role === 'admin'`
(owner manages, therapist/read_only view) — matches the file's own RBAC
comment. `resource-hub-r2-routes.js` and `resource-library-routes.js` gate
mutating routes with inline role helpers
(`requireApprover`/`requireReviewer` → `resource-governance.js:canPerformTransition`,
or `requireManager`/`requireOwnerOnly` → `requireRole`).
`resource-ingestion-routes.js` gates every admin route with inline
`requireAdmin`. Representative read/write routes sampled across all 4
files — not every single route individually line-checked, given the
volume.

## Tests and results

- Unit — all 12 matching files: **12 suites passed, 398 passed, 12
  skipped, 410 total.**
- Integration (`DB_NAME=therapy_scheduler_audit_resources DB_PASSWORD=audit`)
  — all 7 matching files: **7 suites passed, 168/168 passed.**

## Browser/E2E coverage

`docs/qa/BROWSER_QA_RESULTS.md`, row G, dated **2026-08-01**: "Therapist
sees 16 approved starter resources across 14 folders; no non-official
external URLs; folder-create 403 — ✅ 4/4."

## Open tasks from the tracker

None recorded.

## Commits in the window touching this

None in the real window (`5a27679..172c30d`). Most recent ever:
`d503061` (2026-11-07) — an induction/learning-content commit that
happens to touch a file in this glob, not the folder/approval behaviour
the browser check covered.

## Disagreement

The tracker's `claude_update` called the browser check "still-current."
Independently: it is **4 months old** (2026-08-01) with one unrelated
commit (`d503061`, 2026-11-07) landing after it — strictly stale, not
current, though that commit's own content doesn't touch the specific
folder/approval behaviour the check covered. Downgrading the staleness
claim; keeping the `proven` label since the behaviour the check covers
hasn't itself changed.
