# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed in this change window (since 2026-12-02): no
- Created at all (any located code): yes

## Located files

Frontend tab — `PROFILE TAB` banner at `mockup_v3.html:4701`, script
`frontend/current/profile.js` (`?v=13` pin). Backend —
`backend/profile-routes.js` (leave, CPD, documents, credentials,
work-schedule, notification-prefs). Header comment documents role
behaviour: therapist sees own records, admin/owner see all, owner
approves.

## Guard check

`requireAuth` is applied per-route throughout `profile-routes.js` (every
route checked, 28 occurrences). **Finding:** the four routes the tracker's
own next_action names — leave approve/reject (lines 124, 154), CPD
approve/reject (261, 282), plus credential verify (859) — carry no
`requirePermission`/`requireRole` middleware. Each handler instead does an
inline check: `if (!canApprove(req.user)) return forbidden(res);` where
`canApprove(user) { return user?.role === 'owner'; }` (line 35). This is
functionally correct (owner-only) but is the exact pattern
`.claude/rules/backend-api.md` warns against: *"Adding a permission means
adding it there [permissions.js], not checking a role inline."* Not a
missing guard — a convention deviation worth fixing, not reporting as
"broken: unguarded". `work-schedule/:userId` (line 1155) correctly uses
`requirePermission('view_all_travel')`.

## Tests

- No test file targets `/api/profile/leave` or `/api/profile/cpd` by name
  — the owner-only approve/reject/verify path the tracker specifically
  asks about is untested.
- Broader tests that touch `profile-routes.js`: `tests/security.test.js`
  (passed, part of an 8-file/217-test batch), `tests/integration/documents.itest.js`,
  `tests/integration/stage2-pilot-readiness.itest.js`,
  `tests/integration/credential-scans.itest.js` — all passed.
- `tests/integration/readonly-and-hardening.itest.js` — **1 of its tests
  failed**: "D-6/D-7: storage failure behaviour" expects a document
  upload to fail with ≥500 when the storage directory is `chmod 0o000`'d
  to simulate an unwritable disk, but got 201 (success). Verified this is
  a sandbox artifact: this audit environment runs the test process as
  `root`, which ignores Unix permission bits, so the simulated
  unwritable-directory scenario cannot actually block the write here.
  This is not evidence of a real code defect — the same test would need
  a non-root runner to mean anything — but it is reported because it is
  a test that failed, not silently passed over.

## Open tasks from the tracker

- todo — "Review Portal Structure": walk every part of the My Profile tab
  and click every button; add a test confirming non-owner refused /
  owner allowed on leave/CPD/credential approval routes.

## Commits in the window touching this

None — `profile-routes.js` does not appear in the 14-day change list.

## Disagreement note

None beyond the guard-convention note above — the tracker stage (`idea`)
roughly matches a feature that is built but not proven by a dedicated
test, consistent with "built-untested".
