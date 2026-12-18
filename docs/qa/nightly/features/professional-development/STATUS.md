Feature: Professional Development
Tracker stage: idea · Tracker environment: none
Evidence label: built-untested
Addressed in change window (since last audit, 2026-12-17): no — 0 commits since then; develop unchanged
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

## Tests and results
No CPD-specific test file exists. `backend/tests/permissions.test.js`
mocks `getCPDActivities` only incidentally, as part of a broader db mock,
and `backend/tests/pd-catalogue-guards.test.js` is unrelated — it guards
the Resource Hub's "professional development catalogue" (learning
content), not CPD activities. No `*.itest.js` exercises the CPD routes
specifically either. (`profile-routes.test.js`, run tonight as part of the
387-test onboarding/profile batch, passed, but does not specifically
exercise the CPD endpoints per the located-code review.)

`docs/qa/BROWSER_QA_RESULTS.md` row I ("Leave/CPD/documents") only records
that the profile sections render and show no fake-success strings — a
smoke check, not functional or auth coverage.

## Open tasks from tracker
None — the only card-level instruction is the next_action itself.

## Commits in this window
None — 0 commits since the last audit (2026-12-17); develop hasn't moved.

## Disagreement
None in the "tracker claims more than evidence" sense. But the evidence
strongly supports the tracker's own next_action: CPD and PD documents are
not a distinct subsystem — same route file, same frontend file, same
database module, same QA row as "Employee Personal Page (My Profile Tab)".
There is nothing here that isn't also covered by that card.
