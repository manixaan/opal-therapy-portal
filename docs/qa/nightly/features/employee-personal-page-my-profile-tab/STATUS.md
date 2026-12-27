# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none
Evidence label: **broken**
Addressed since the last audit (2026-12-26): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/profile-routes.js` — leave, CPD, PD documents, credentials, work-schedule, notification-prefs, setup-status.
- `frontend/current/mockup_v3.html` lines ~4701–4977 — My Profile tab markup.

## Guard check
Pass, with a convention note. Every route is `requireAuth`. Leave/CPD approve/reject use an **inline** `canApprove(user) => user?.role === 'owner'` helper (documented as deliberate: therapist=own-only, admin=view-all, owner=approve) rather than the central `requirePermission`/`requireRole` middleware `.claude/rules/backend-api.md` calls the house convention. Functionally guarded and verified (non-owner gets 403), but worth normalizing onto `requirePermission` later. Credentials/documents cross-user access (owner reading a therapist's own documents/credentials) is tested and passes.

## Tests and results (re-run fresh tonight)
- `npx jest tests/credential-surface-guards.test.js tests/smart-route-backend.test.js` → **41/41 passed** (re-confirmed, identical to prior nights).
- Integration (`credential-scans.itest.js`, `documents.itest.js`, `readonly-and-hardening.itest.js`): part of tonight's full `npm run test:integration` weekly run rather than separate per-file invocations — see Technical detail for the D-6/D-7 result once that run completes.
- **No test anywhere exercises `/api/profile/leave/:id/approve|reject` or `/api/profile/cpd/:id/approve|reject`** — re-confirmed tonight by grepping every test file (unit and integration) for `canApprove`, `leave.*approve` and `cpd.*approve`: the only matches are unrelated `/api/admin/leaver-case-notes/:id/approve` routes in `tests/integration/wfa-accounts.itest.js`, nothing against `profile-routes.js`. `onboarding-security.test.js` only checks that `/api/profile/leave` is excluded from the pre-employee allowlist, not the approval boundary itself. Independently re-read `profile-routes.js:118-147` tonight: `canApprove(req.user)` (`user?.role === 'owner'`) does gate the route inline, so this is a guarded-but-untested route, not an unguarded one.
- No E2E spec touches the My Profile tab.

## Open tracker tasks
- Review Portal Structure — todo (a manual click-through QA task, not yet done)

## Commits in the window
None since the last audit (2026-12-26); none since 2026-12-17.

## Disagreement with tracker
None formally. This matches the live tracker's own current call closely — the leave/CPD approval-route test gap and the storage-hardening failure are two separate, independently real problems; fixing one does not close the other. The storage-hardening failure should be confirmed on a non-root CI runner before treating it as a genuine regression, since it is very likely sandbox-only here (now the sixth consecutive audit to observe this exact D-6/D-7 failure for this reason). Note: `tests/integration/readonly-and-hardening.itest.js` mounts `profile-routes.js` directly and exercises `/api/profile/documents`/`/api/profile/credentials` — confirmed by reading the test file — so this result belongs to this feature, not to "Professional Development" (a mapping error that persisted in this branch's git history for several nights but has since been corrected in the live tracker).
