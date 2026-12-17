# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes

## Located files

Frontend tab — `PROFILE TAB` banner, script `frontend/current/profile.js`.
Backend — `backend/profile-routes.js` (leave, CPD, documents,
credentials, work-schedule, notification-prefs). Header comment
documents role behaviour: therapist sees own records, admin/owner see
all, owner approves.

## Guard check

`requireAuth` is applied per-route throughout `profile-routes.js` (28
occurrences). **Finding (unchanged from last audit):** the four routes
the tracker's own next_action names — leave approve/reject, CPD
approve/reject, plus credential verify — carry no
`requirePermission`/`requireRole` middleware. Each handler instead does
an inline check: `if (!canApprove(req.user)) return forbidden(res);`
where `canApprove(user) { return user?.role === 'owner'; }`. Functionally
correct (owner-only) but is the exact pattern `.claude/rules/backend-api.md`
warns against. Not a missing guard — a convention deviation worth fixing,
not reported as "broken: unguarded". `work-schedule/:userId` correctly
uses `requirePermission('view_all_travel')`.

## Tests (re-run tonight)

- No test file targets `/api/profile/leave` or `/api/profile/cpd` by
  name — the owner-only approve/reject/verify path the tracker
  specifically asks about is untested.
- Broader tests that touch `profile-routes.js`: `tests/security.test.js`
  (passed, ran in the 7-file/189-test mobile/snapshot batch),
  `tests/integration/documents.itest.js`,
  `tests/integration/stage2-pilot-readiness.itest.js`,
  `tests/integration/credential-scans.itest.js` — all passed tonight.
- `tests/integration/readonly-and-hardening.itest.js` — **1 of its
  tests failed again tonight**: "D-6/D-7: storage failure behaviour"
  expects a document upload to fail with ≥500 when the storage directory
  is `chmod 0o000`'d to simulate an unwritable disk, but got 201
  (success). This is a sandbox artifact: this audit environment runs the
  test process as `root`, which ignores Unix permission bits, so the
  simulated unwritable-directory scenario cannot actually block the
  write here. Not evidence of a real code defect — the same test would
  need a non-root runner to mean anything — but reported because it is a
  test that failed, not silently passed over. (4 suites run together:
  1 failed, 3 passed, 41 passed / 1 failed of 42 tests.)

## Open tasks from the tracker

- todo — "Review Portal Structure": walk every part of the My Profile tab
  and click every button; add a test confirming non-owner refused /
  owner allowed on leave/CPD/credential approval routes.

## Commits in the window touching this

None — `profile-routes.js` does not appear in the 1-day change list
since 2026-12-16.

## Disagreement note

None beyond the guard-convention note above — the tracker stage (`idea`)
roughly matches a feature that is built but not proven by a dedicated
test, consistent with "built-untested".
