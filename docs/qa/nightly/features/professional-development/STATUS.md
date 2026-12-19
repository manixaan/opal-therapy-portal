Feature: Professional Development
Tracker stage: idea · Tracker environment: none
Evidence label: broken
Addressed in change window (since last audit, 2026-12-18): no — 0 commits since then; develop unchanged
Created (any located code): yes — but entirely as a sub-section of the My Profile tab, not a separate feature

## Located files
- `backend/profile-routes.js` (mounted `server.js:518`) — all CPD
  (Continuing Professional Development) and PD-document endpoints: `GET/POST
  /api/profile/cpd`, `PATCH .../:id/approve`, `PATCH .../:id/reject`,
  `DELETE /api/profile/cpd/:id`, `GET/POST /api/profile/documents`,
  `GET .../:id/download`, `DELETE .../:id`. (`app-routes.js` only has a
  notification check, `checkCpdHoursProgress()` — no CRUD routes live
  there.)
- Frontend: `frontend/current/profile.js` renders the CPD section
  (`loadCPDSection()`, `_renderCPDTherapistView`/`_renderCPDApprovalView`,
  the `modal-cpd-request` modal), inside the "PROFILE TAB"
  (`mockup_v3.html:4701`).

## Guard check
All nine CPD/document routes carry `requireAuth`. There is no separate
`requirePermission` middleware — role/ownership logic is inline:
`canApprove(user)` restricts approve/reject to `role === 'owner'`;
`canViewAll(user)` gates org-wide vs. own-only reads; delete/download
enforce ownership in the handler, with audit logging on document access.
No unguarded routes; no TODO/FIXME.

## Correction to a prior-night claim
Last night's brief said `profile-routes.test.js` existed, ran as part of a
387-test batch, and passed. **That file does not exist anywhere in
`backend/tests/`** (`ls tests/ | grep -i profile` returns nothing). This
audit re-ran the relevant unit batches from scratch tonight rather than
trusting that line; see "Tests and results" below for what was actually
observed. There is still no CPD-specific test file — that part of the
prior claim was accurate.

## Tests and results — why this is `broken` tonight, not `built-untested`
No CPD-specific test file exists. `backend/tests/permissions.test.js`
mocks `getCPDActivities` only incidentally, as part of a broader db mock,
and `backend/tests/pd-catalogue-guards.test.js` is unrelated — it guards
the Resource Hub's "professional development catalogue" (learning
content), not CPD activities. No `*.itest.js` exercises the CPD/approve
routes specifically.

Re-running `backend/tests/integration/readonly-and-hardening.itest.js`
tonight (`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest
--config jest.integration.config.js tests/integration/readonly-and-
hardening.itest.js --runInBand`) — a file this card's own code is exercised
by, via the `pd_documents` PD-document upload path — **one test fails**:

```
D-6/D-7: storage failure behaviour (local backend) › missing storage
object → 404; write failure → 5xx with NO orphaned row
expect(received).toBeGreaterThanOrEqual(expected)
Expected: >= 500
Received:    201
```

The test makes the storage directory unwritable (`fs.chmodSync(dir,
0o000)`) and expects the PD-document upload to fail with a 5xx and no
orphaned `pd_documents` row. It got a 201 (success) instead — the write
went through anyway.

**Likely root cause, not yet confirmed**: this audit sandbox runs as
`root` (`whoami` → `root`). On Linux, `root` ignores file-permission bits,
so `chmod 0o000` does not actually block root from writing — the test's
failure-simulation technique silently stops working, independent of
anything in `profile-routes.js` or the storage layer. `.github/workflows/
ci.yml` has no `container:`/`user:` override, so GitHub's `ubuntu-latest`
runners execute as the non-root `runner` user, where this same chmod would
likely still block the write as intended. This strongly suggests tonight's
failure is a property of this audit's own environment, not of the product
— but it has not been confirmed by actually running the test in CI, and
this audit's rule is to report an observed failure as `broken` regardless,
not to wave it away on a theory.

Per this audit's own classify rule ("broken — a located test fails"), this
card moves to `broken` tonight. **Action for a person, not this audit**:
confirm in actual CI (non-root) whether this test passes; if it does,
tonight's failure was sandbox noise and the label reverts to
`built-untested` next run; if it also fails in CI, this is a real D-6/D-7
regression in the storage write-failure path and needs a fix.

`docs/qa/BROWSER_QA_RESULTS.md` row I ("Leave/CPD/documents") only records
that the profile sections render and show no fake-success strings — a
smoke check, not functional, auth, or failure-mode coverage.

## Open tasks from tracker
None — the only card-level instruction is the next_action itself.

## Commits in this window
None — 0 commits since the last audit (2026-12-18); develop hasn't moved.

## Disagreement
None in the "tracker claims more than evidence" sense. The evidence still
supports the tracker's own next_action: CPD and PD documents are not a
distinct subsystem — same route file, same frontend file, same database
module, same QA row as "Employee Personal Page (My Profile Tab)". Tonight
adds a second, more urgent item: verify the D-6/D-7 storage-failure test
in a real (non-root) environment before deciding whether this is a true
regression.
