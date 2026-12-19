Feature: Employee Personal Page (My Profile Tab)
Tracker stage: idea · Tracker environment: none
Evidence label: built-untested
Addressed in change window (since last audit, 2026-12-18): no — 0 commits since then; develop unchanged
Created (any located code): yes

## Located files
All in `backend/profile-routes.js` (mounted `server.js:518`):
- Leave approval: `PATCH /api/profile/leave/:id/approve` (line 124)
- CPD approval: `PATCH /api/profile/cpd/:id/approve` (line 261)
- Credential approval: `PATCH /api/profile/credentials/:id/verify` (line 859)
(`app-routes.js` has no leave/CPD approval routes at all — only the
unrelated owner-only `PATCH /api/admin/users/:id/approve`, account
approval.)
Frontend: the "PROFILE TAB" banner is at `mockup_v3.html:4701` (also
referenced at 3770/18585/28125); profile-tab logic lives partly inline in
`mockup_v3.html` and partly in `frontend/current/profile.js` (confirmed by
cross-checking the Professional Development feature's investigation, which
found `profile.js` rendering the CPD section specifically).

## Guard check — the key finding
All three approval routes carry `requireAuth` plus an **inline** guard,
not the standard `requirePermission`/`requireRole` middleware used
elsewhere in this codebase:
```
function canApprove(user) { return user?.role === 'owner'; }
```
Each route reads `if (!canApprove(req.user)) return forbidden(res);` before
proceeding — `forbidden()` returns 403. **All three are correctly
restricted to owner.** This is not a missing guard; it's a hand-rolled one
that works but doesn't match the house pattern
(`.claude/rules/backend-api.md`: "adding a permission means adding it [to
permissions.js], not checking a role inline").

## Tests and results
This is where the tracker's own next_action is genuinely unmet:
- **Leave approve**: no test anywhere exercises `/api/profile/leave/:id/
  approve` — zero coverage of this security boundary.
- **CPD approve**: no test anywhere exercises `/api/profile/cpd/:id/
  approve` — zero coverage.
- **Credential verify**: partial. `backend/tests/integration/credential-
  scans.itest.js` has an owner-200 case (an owner successfully verifying a
  credential) but no non-owner-403 case — the therapist actor in that file
  only creates the credential, never attempts to verify it.

Per `.claude/rules/tests.md`: "assert the guard, not only the payload: an
endpoint test that never checks the 403 path is half a test." That
describes all three routes here — two have no test at all, one has half a
test.

Other profile-related tests that do exist and pass tonight, re-run and
confirmed: `credential-surface-guards.test.js` (28 tests), `audit.itest.js`
+ `credential-scans.itest.js` (27 tests combined), `onboarding-
security.test.js` (incidental only, part of the Portal Onboarding Workflow
batch).

**One correction and one new finding, both shared with "Professional
Development" via the same file**: last night's brief claimed a
`profile-routes.test.js` existed and passed as part of a 387-test batch —
no such file exists anywhere in `backend/tests/`; that was a bad claim,
corrected tonight. Separately, re-running `readonly-and-
hardening.itest.js` tonight (previously reported as passing) now fails one
case, D-6/D-7 storage-failure handling — but that subtest hits the
`pd_documents`/PD-document upload path, not the leave/CPD/credential-verify
routes this card is about. Full detail and the likely (sandbox-root)
root cause are in `../professional-development/STATUS.md`; it does not
change this card's own gap or its `built-untested` label, since the three
routes this card tracks (leave approve, CPD approve, credential verify)
are unaffected and the D-6/D-7 case was never about them.

`docs/qa/BROWSER_QA_RESULTS.md` row I ("Leave/CPD/documents") is a
rendering/smoke check only — "profile sections render; no fake-success
strings; disabled features read 'Coming soon'" — not an auth test.

## Open tasks from tracker
- "Review Portal Structure" — todo, no further detail recorded.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); develop hasn't moved.

## Disagreement
None against the tracker's stage. But this is the clearest, most
actionable finding of the night: the guard behaviour is correct, but its
own next_action — "add a test proving non-owner is refused and owner is
let through" — is accurate and still open for all three approval routes,
on a sensitive-data (employment/leave/clinical-credential) surface.
