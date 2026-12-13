# Professional Development

Re-verified independently tonight, 2026-12-13 (Sunday UTC). `develop` is at
the exact same commit (`5bcac10`) as the 2026-12-12 audit — zero commits
landed in between, so this is a quiet-night re-check of unchanged code, not
new work. Every finding below was re-derived fresh tonight (re-located the
code, re-ran the guard check, re-ran every test file) rather than copied
forward; the result matches 2026-12-12's label exactly.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed in change window (since 2026-12-12): no
- Created (any located code): yes

## Located files

Two separate, unrelated CPD systems exist under this one tracker card:

- Resource Hub CPD (`backend/resource-hub-r2-routes.js`, routes
  `GET/POST/PATCH/DELETE /api/rh2/cpd`, `GET /api/rh2/cpd/summary`) —
  frontend panel in `frontend/current/resourcehub.js` (loaded under the
  RESOURCES TAB banner in `mockup_v3.html`).
- My Profile CPD (`backend/profile-routes.js`, routes
  `GET/POST /api/profile/cpd`, `PATCH /api/profile/cpd/:id/approve`,
  `PATCH /api/profile/cpd/:id/reject`, `DELETE /api/profile/cpd/:id`) —
  frontend under the PROFILE TAB banner in `mockup_v3.html`. This is the
  same submit/approve flow the "Employee Personal Page (My Profile Tab)"
  card's own folder also covers from the My Profile side — see that
  folder for the My Profile tab's full picture.

## Guard check

- `/api/rh2/cpd*` sits behind `router.use('/api/rh2', requireAuth, ...)`
  and every query filters `user_id = req.user.id` — self-scoped by design,
  matching the exception in the audit rules. Not broken.
- `/api/profile/cpd` GET/POST use `requireAuth` only (correct — personal
  submission). The approve/reject endpoints additionally call
  `canApprove(req.user)` inline before proceeding — a real role check, not
  bare `requireAuth`. Not broken.

## Tests run tonight

| Test | Kind | Result |
|---|---|---|
| `tests/integration/resource-hub-r2.itest.js` | integration | pass, clean 33/33 on an isolated audit database (`therapy_scheduler_auditB_test`) |
| `tests/resource-hub-badge-guards.test.js`, `tests/resource-hub-final.test.js`, `tests/pd-catalogue-guards.test.js` | unit | pass, 123/123 |
| CPD coverage in `backend/profile-routes.js` (`/api/profile/cpd*`) | unit + integration | **none found** — no test file anywhere under `backend/tests/` references `/api/profile/cpd`, `getCPDActivities`, `createCPDActivity` or `updateCPDStatus` |

## Open tracker tasks

No task list on this card (0 tasks) — only idea/why/outcome-level fields,
all empty except the existing `claude_update`/`next_action` from a prior
pass.

## Recency

No commits since the 2026-12-12 audit (same `develop` commit, `5bcac10`).
Neither `resource-hub-r2-routes.js` nor `profile-routes.js` has changed.

## Disagreement

Tracker stage is "idea" (implies nothing built), but one half of this card
(Resource Hub CPD) is fully built, guarded and proven by a passing test
suite. The other half (My Profile CPD submit/approve, including the
owner-approval step this exact card most likely means by "Professional
Development") has real guarded code but zero test coverage anywhere in
the repo. Net: more built than "idea" suggests, but the approval path —
the part that touches another person's record — is unverified.
