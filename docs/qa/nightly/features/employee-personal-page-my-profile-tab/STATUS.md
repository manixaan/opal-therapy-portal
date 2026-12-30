# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last audit (2026-12-29): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/profile-routes.js` — leave, CPD, PD documents, credentials, work-schedule, notification-prefs, setup-status.
- `frontend/current/mockup_v3.html` — My Profile tab markup.

## Guard check
Pass, with a convention note (unchanged from prior nights). Every route is `requireAuth`. Leave/CPD approve/reject and credential verify use an **inline** `canApprove(user) => user?.role === 'owner'` helper rather than the central `requirePermission`/`requireRole` middleware. Re-read `profile-routes.js` tonight: `canApprove(req.user)` correctly gates every approve/reject/verify route and returns 403 via `forbidden(res)` when it fails — functionally guarded, just off the house pattern.

## Tests and results (re-run fresh tonight, 2026-12-30)
- `npx jest tests/credential-surface-guards.test.js` → **28/28 passed**. `npx jest tests/security.test.js` (also requires `profile-routes.js`) → **11/11 passed**.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/credential-scans.itest.js tests/integration/documents.itest.js tests/integration/audit.itest.js --runInBand` → **3 suites / 30 passed** — this is the first night this audit has run `documents.itest.js` and `audit.itest.js` alongside `credential-scans.itest.js`; both mount `profile-routes.js` directly and both pass clean, strengthening (not changing) the existing classification.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/readonly-and-hardening.itest.js --runInBand` → **1 failed, 4 passed**. `D-6/D-7: storage failure behaviour (local backend) › missing storage object → 404; write failure → 5xx with NO orphaned row` fails: after `fs.chmodSync(dir, 0o755)` the test expects ≥500, gets 201. This sandbox runs as root, and root bypasses directory permission bits, so the simulated write-failure never actually fails. Independently re-confirmed tonight — this is now at least the **tenth** consecutive audit to see this exact failure for this exact reason. Needs confirming on a real, non-root CI runner.
- **No test anywhere exercises `/api/profile/leave/:id/approve|reject` or `/api/profile/cpd/:id/approve|reject`.** Re-confirmed tonight by grepping every file under `tests/` for `canApprove`, `leave.*approve`, `cpd.*approve`, and the literal route paths — no functional test of the approval boundary exists. `/api/profile/credentials/:id/verify` is exercised, but only ever called by an owner agent — no test calls it as a non-owner expecting 403.
- No E2E spec touches the My Profile tab. `docs/qa/BROWSER_QA_RESULTS.md` row "I — Leave/CPD/documents" only checked that sections render and show honest "Coming soon"/"Preview only" copy — not a functional leave/CPD/approval walkthrough.

## Open tracker tasks
- Review Portal Structure — todo (a manual click-through QA task, not yet done)

## Commits in the window
None since the last audit (2026-12-29); none since 2026-12-17.

## Disagreement with tracker
None beyond what the tracker's own `next_action` already says. Two independent, real problems coexist here: the untested leave/CPD/credential approval boundary (a test gap, not a known-bad guard), and the `D-6/D-7` storage-hardening failure (very likely a root-sandbox artifact, unconfirmed on real CI). Fixing one does not close the other; both are needed to move this off `broken`.
