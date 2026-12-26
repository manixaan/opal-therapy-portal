# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last real audit (2026-12-24): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/profile-routes.js` — leave, CPD, PD documents, credentials, work-schedule, notification-prefs, setup-status.
- `frontend/current/mockup_v3.html` lines ~4701–4977 — My Profile tab markup.

## Guard check
Pass, with a convention note. Every route is `requireAuth`. Leave/CPD approve/reject use an **inline** `canApprove(user) => user?.role === 'owner'` helper (documented as deliberate: therapist=own-only, admin=view-all, owner=approve) rather than the central `requirePermission`/`requireRole` middleware `.claude/rules/backend-api.md` calls the house convention. Functionally guarded and verified (non-owner gets 403), but worth normalizing onto `requirePermission` later. Credentials/documents cross-user access (owner reading a therapist's own documents/credentials) is tested and passes.

## Tests and results
- `npx jest tests/credential-surface-guards.test.js tests/smart-route-backend.test.js` → **41/41 passed**
- `npx jest --config jest.integration.config.js tests/integration/credential-scans.itest.js --runInBand` (isolated DB) → **22/22 passed**
- `npx jest --config jest.integration.config.js tests/integration/documents.itest.js --runInBand` → **3/3 passed**
- `npx jest --config jest.integration.config.js tests/integration/readonly-and-hardening.itest.js --runInBand` (isolated DB) → **1 failed, 4 passed**. `D-6/D-7: storage failure behaviour (local backend) › missing storage object → 404; write failure → 5xx with NO orphaned row` expects ≥500 after `chmod 0o755` removes write permission on the storage dir, got `201`. Reproduced on two separate runs. Root cause: this container runs as **root**, and root ignores directory write-permission bits, so the simulated storage failure never actually fails. Matches the tracker's own existing note that this is likely a root-sandbox artifact — still an open failing test until confirmed against a real (non-root) CI runner.
- **No test anywhere exercises `/api/profile/leave/:id/approve|reject` or `/api/profile/cpd/:id/approve|reject`** — confirmed by grepping every test file for those routes. `onboarding-security.test.js` only checks that `/api/profile/leave` is excluded from the pre-employee allowlist, not the approval boundary itself.
- No E2E spec touches the My Profile tab.

## Open tracker tasks
- Review Portal Structure — todo (a manual click-through QA task, not yet done)

## Commits in the window
None since the real last audit (2026-12-24); none since 2026-12-17.

## Disagreement with tracker
None formally. This matches the live tracker's own current call closely — the leave/CPD approval-route test gap and the storage-hardening failure are two separate, independently real problems; fixing one does not close the other. The storage-hardening failure should be confirmed on a non-root CI runner before treating it as a genuine regression, since it is very likely sandbox-only here (now the sixth consecutive audit to observe this exact D-6/D-7 failure for this reason). Note: `tests/integration/readonly-and-hardening.itest.js` mounts `profile-routes.js` directly and exercises `/api/profile/documents`/`/api/profile/credentials` — confirmed by reading the test file — so this result belongs to this feature, not to "Professional Development" (a mapping error that persisted in this branch's git history for several nights but has since been corrected in the live tracker).
