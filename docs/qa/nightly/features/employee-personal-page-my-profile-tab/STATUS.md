# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last audit (2026-12-27): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/profile-routes.js` — leave, CPD, PD documents, credentials, work-schedule, notification-prefs, setup-status.
- `frontend/current/mockup_v3.html` lines ~4701–4977 — My Profile tab markup.

## Guard check
Pass, with a convention note (unchanged from prior nights). Every route is `requireAuth`. Leave/CPD approve/reject and credential verify use an **inline** `canApprove(user) => user?.role === 'owner'` helper (the file's own header documents this as deliberate: therapist=own-only, admin=view-all, owner=approve/verify) rather than the central `requirePermission`/`requireRole` middleware `.claude/rules/backend-api.md` calls the house convention. Read `profile-routes.js:124-179, 261-296, 859-875` tonight: `canApprove(req.user)` correctly gates every approve/reject/verify route and returns 403 via `forbidden(res)` when it fails — functionally guarded, not unguarded, just off the house pattern.

## Tests and results (re-run fresh tonight)
- `npx jest tests/credential-surface-guards.test.js` → **28/28 passed**.
- `DB_NAME=therapy_scheduler_auditc DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/credential-scans.itest.js --runInBand` → **22/22 passed**.
- `DB_NAME=therapy_scheduler_auditc DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/readonly-and-hardening.itest.js --runInBand` → **1 failed, 4 passed**. `D-6/D-7: storage failure behaviour (local backend) › missing storage object → 404; write failure → 5xx with NO orphaned row` fails: after `fs.chmodSync(dir, 0o755)` the test expects the write to fail with ≥500, but it succeeds with 201 (`Expected: >= 500, Received: 201`). This sandbox runs as root, and root bypasses directory permission bits, so the simulated write-failure never actually fails. Independently re-confirmed tonight — this is at least the **eighth** consecutive audit to see this exact failure for this exact reason (the 2026-12-27 brief logged it as the seventh). It needs confirming on a real, non-root CI runner before anyone treats it as a genuine regression or "fixes" it by loosening the test.
- **No test anywhere exercises `/api/profile/leave/:id/approve|reject` or `/api/profile/cpd/:id/approve|reject`.** Re-confirmed tonight by grepping every file under `tests/` for `canApprove`, `leave.*approve`, `cpd.*approve`, and the literal route paths: the only matches are unrelated `/api/admin/leaver-case-notes/:id/approve` routes in `tests/integration/wfa-accounts.itest.js`. `tests/onboarding-security.test.js` only asserts `/api/profile/leave` is excluded from the pre-employee path allowlist — not a functional test of the approval boundary. `/api/profile/credentials/:id/verify` IS exercised, but only ever called by an owner agent (`tests/integration/audit.itest.js:163`, `tests/integration/credential-scans.itest.js:232,267,285,299,316`) — no test calls it as a non-owner expecting 403.
- No E2E spec touches the My Profile tab. `docs/qa/BROWSER_QA_RESULTS.md` row "I — Leave/CPD/documents" (✅ 3/3) only checked that sections render and show honest "Coming soon"/"Preview only" copy — not a functional leave/CPD/approval walkthrough.

## Open tracker tasks
- Review Portal Structure — todo (a manual click-through QA task, not yet done)

## Commits in the window
None since the last audit (2026-12-27); none since 2026-12-17.

## Disagreement with tracker
None beyond what the tracker's own `next_action` already says. Two independent, real problems coexist here: the untested leave/CPD/credential approval boundary (a test gap, not a known-bad guard — the guard itself checks out on inspection), and the `D-6/D-7` storage-hardening failure (very likely a root-sandbox artifact, unconfirmed on real CI). Fixing one does not close the other; both are needed to move this off `broken`.
