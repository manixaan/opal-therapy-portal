# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Created (any located code): yes
- Addressed since last audit: **no** — the last audit ran 2026-12-13 at
  commit `5bcac10` on `develop`; `origin/develop`'s tip is still `5bcac10`
  tonight (confirmed: `git log 5bcac10..origin/develop -- backend
  frontend/current` is empty). Zero commits have landed since then, and none
  in that empty range would have touched `backend/profile-routes.js` or
  `frontend/current/profile.js` in any case.
- Matches 2026-12-13's label: **yes, unchanged** (independently re-derived
  tonight, not copied forward)

## Located files

- Route file: `backend/profile-routes.js` (mounted at `server.js:518-519`,
  comment there: "My Profile data routes: leave, CPD, PD documents,
  credentials")
- Frontend: `frontend/current/profile.js`, `PROFILE TAB` banner at
  `frontend/current/mockup_v3.html:4701`
- No dedicated unit or integration test file named for this feature; its
  endpoints are exercised incidentally inside broader test files (see below).

## Guard check

Every route sits behind `requireAuth`. The four owner-only actions
(`PATCH /api/profile/leave/:id/approve`, `/reject`,
`PATCH /api/profile/cpd/:id/approve`, `/reject`, and
`PATCH /api/profile/credentials/:id/verify`) are further guarded by an
inline `canApprove(user)` check (`role === 'owner'`) rather than the
canonical `requirePermission` middleware. This is a pre-existing pattern,
not a missing guard — not reported as broken — but it departs from
`.claude/rules/backend-api.md`'s "add it to permissions.js, don't check a
role inline" convention; worth a human decision on whether to migrate it to
a named permission.

## Tests and results

- Documents + credentials ARE exercised and passing:
  - `DB_NAME=therapy_scheduler_audit_a DB_PASSWORD=audit npx jest --config
    jest.integration.config.js tests/integration/documents.itest.js
    tests/integration/credential-scans.itest.js --runInBand` → **25/25 pass**
  - Also touched incidentally (not re-run here, same endpoints): `audit.itest.js`,
    `onboarding-wizard-link.itest.js`, `readonly-and-hardening.itest.js`.
- Leave requests and CPD activities (submit, approve, reject) have **no test
  at all** — unit, integration, or otherwise. The one hit for
  `/api/profile/leave` (`tests/onboarding-security.test.js:40`) only checks
  that the path isn't treated as a pre-employee route; it never calls the
  endpoint.
- No E2E spec covers this tab (`e2e/tests/` has only `portal.spec.js` and
  `tutorials.spec.js`, neither of which exercises My Profile).
- `docs/qa/BROWSER_QA_RESULTS.md` row I ("Leave/CPD/documents", 2026-08-01)
  is stale for this feature: at that build (`188334d`/`b7e3308`) leave/CPD
  were still disabled placeholders reading "Coming soon"/"Preview only — not
  saved". The real, DB-backed leave/CPD code reviewed tonight post-dates
  that entry, so it provides no current proof.

## Open tracker tasks

- "Review Portal Structure" (todo) — a hands-on walkthrough of every section
  including the owner-side leave/CPD approve-reject link. Matches the test
  gap found above exactly.

## Disagreement

None — the tracker's own `claude_update` already names this gap accurately
("nobody has ever tested the owner approving a therapist's leave or CPD
request"); this audit confirms it independently and adds that the one
browser-QA record covering this area is now stale.
