/opal-feature

## Idea
Clinical resources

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

## Where it lives today
`backend/resource-library-routes.js`, `backend/resource-file-intake.js`
(the privacy-override gate), `backend/resource-privacy-scan.js`, and the
Resources tab in `frontend/current/mockup_v3.html` (banner
`RESOURCES TAB (Resource Hub R1)`, line 5529). Guarded, and covered by
integration tests (`backend/tests/integration/resource-library-sharepoint.itest.js`
exercises the override path directly) — see `STATUS.md`.

## Start here
As the owner, sign in to a browser session and upload a file that the
privacy scanner would normally refuse, then use the override/acknowledge
step the tracker describes. Confirm the file is accepted, the reasons shown
match `resource-privacy-reasons.js`, and the upload is re-scanned. Log the
result in `docs/qa/BROWSER_QA_RESULTS.md` the way flow G (Resource Hub) was
logged there — this is a manual/QA step, not new code.

## Done means
A dated entry in `docs/qa/BROWSER_QA_RESULTS.md` covering the owner
privacy-override walkthrough. The backend side already passes
`backend/tests/integration/resource-library-sharepoint.itest.js`; once the
browser walkthrough is logged, this feature reaches `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
