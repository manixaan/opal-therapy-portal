/opal-feature

## Idea

Employee Personal Page (My Profile Tab)

## Why

(not yet written in the tracker)

## Who uses it

(not yet written in the tracker)

## What they see

(not yet written in the tracker)

## What should happen

(not yet written in the tracker)

## Outcome

(not yet written in the tracker)

## Decisions

(none recorded in the tracker)

## Where it lives today

`backend/profile-routes.js` (leave, CPD, PD documents, credentials — all
behind `requireAuth`, approve/reject/verify behind an inline owner-only
check) and `frontend/current/profile.js` (`PROFILE TAB` banner,
`mockup_v3.html:4701`). Documents and credentials have passing integration
tests; leave requests and CPD activities (submit, approve, reject) have
none.

## Start here

Add an integration test file, e.g. `backend/tests/integration/profile-leave-cpd.itest.js`,
copying the house pattern from `backend/tests/integration/documents.itest.js`
(supertest against the mounted router, one `agent` per role). Cover:
therapist submits a leave request and a CPD activity; owner approves one and
rejects the other; a non-owner (admin/therapist) gets 403 from
`/approve`/`/reject`/`/verify`; a therapist cannot delete another
therapist's draft. This is exactly the owner-approves-leave/CPD workflow the
tracker's own "Review Portal Structure" task asks a human to click through.

## Done means

The new integration test file passes, reaching evidence label `proven` for
the leave/CPD half of this feature. A fresh, dated entry in
`docs/qa/BROWSER_QA_RESULTS.md` (the 2026-08-01 one is stale — it predates
the real leave/CPD code) is still needed to prove the tab itself renders.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
