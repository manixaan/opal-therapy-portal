# Professional Development

Re-verified independently tonight, 2026-12-14 (Monday UTC, no weekly deep
run). `develop` is at the same commit (`5bcac10`) as every audit since
2026-12-10 — this is the fifth consecutive zero-commit night. Everything
below was re-derived fresh (re-located the code, re-ran the guard check,
re-ran every test file) rather than copied from last night; the result
matches 2026-12-13's label exactly.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed in change window (since 2026-12-13): no
- Created (any located code): yes
- Matches 2026-12-13's label: yes, unchanged.

## Located files

Two separate, unrelated CPD systems exist under this one tracker card:

- Resource Hub CPD (`backend/resource-hub-r2-routes.js`, routes
  `GET/POST/PATCH/DELETE /api/rh2/cpd`, `GET /api/rh2/cpd/summary`) —
  frontend panel in `frontend/current/resourcehub.js` (loaded under the
  RESOURCES TAB banner in `mockup_v3.html`).
- My Profile CPD (`backend/profile-routes.js`, routes
  `GET/POST /api/profile/cpd`, `PATCH /api/profile/cpd/:id/approve`,
  `PATCH /api/profile/cpd/:id/reject`, `DELETE /api/profile/cpd/:id`) —
  frontend under the PROFILE TAB banner in `mockup_v3.html`. Same
  submit/approve flow the "Employee Personal Page (My Profile Tab)" card's
  own folder covers from the My Profile side — see that folder for the
  tab's full picture.

## Guard check

- `/api/rh2/cpd*` sits behind `router.use('/api/rh2', requireAuth, ...)`
  and every query filters `user_id = req.user.id` — self-scoped by design.
  Not broken.
- `/api/profile/cpd` GET/POST use `requireAuth` only (correct — personal
  submission, `canViewAll`/own-record scoping inline for GET). The
  approve/reject endpoints additionally call `canApprove(req.user)`
  inline before proceeding. **Precision correction from 2026-12-13's
  notes:** `canApprove` is `user?.role === 'owner'` — literally
  **owner-only**, not "admin/owner" as last night's START.md said. An
  admin caller gets 403 from this guard too. Not broken either way; this
  only corrects who is allowed through.

## Tests run tonight

| Test | Kind | Result |
|---|---|---|
| `tests/integration/resource-hub-r2.itest.js` | integration | pass, 33/33, isolated `therapy_scheduler_audit_c_test` database |
| CPD coverage in `backend/profile-routes.js` (`/api/profile/cpd*`) | unit + integration | **none found** — no test file anywhere under `backend/tests/` references `/api/profile/cpd`, `getCPDActivities`, `createCPDActivity` or `updateCPDStatus`. The one existing reference (`onboarding-security.test.js`) only asserts the path isn't reachable pre-employment; it exercises no CPD behaviour. |

## Open tracker tasks

No task list on this card (0 tasks) — only idea/why/outcome-level fields,
all empty except the existing `claude_update`/`next_action`.

## Recency

No commits since the 2026-12-13 audit (same `develop` commit, `5bcac10`).
Neither `resource-hub-r2-routes.js` nor `profile-routes.js` has changed.

## Disagreement

Tracker stage is "idea" (implies nothing built), but one half of this card
(Resource Hub CPD) is fully built, guarded and proven by a passing test
suite. The other half (My Profile CPD submit/approve/reject — owner-only,
not admin) has real guarded code but zero test coverage anywhere in the
repo. Net: more built than "idea" suggests, but the approval path — the
part that touches another person's record — remains unverified.
