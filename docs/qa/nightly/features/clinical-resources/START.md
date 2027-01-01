/opal-fast-change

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

## Decisions
(none recorded)

## Where it lives today
`backend/resource-library-routes.js` (privacy-refusal override), `backend/resource-hub-r2-routes.js`, `backend/resources-routes.js`, `frontend/current/resourcehub.js`.

## Start here
No code change is indicated — the automated coverage (398+168 passing tests) already exercises the privacy-refusal checklist and the "upload anyway for bare patterns only" override. What's missing is a logged browser walkthrough: log in as owner or admin, open the Resource Library, upload a document containing an NDIS number (should refuse outright) and one with only a bare pattern like an email (should offer "upload anyway"), confirm the checklist UI matches `tests/resource-library-frontend-guards.test.js`'s expectations, and record the result in `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means
A new, dated row in `docs/qa/BROWSER_QA_RESULTS.md` covering the privacy-refusal override in the Resource Library UI. The automated side is already `proven`-grade; this single browser check moves the whole feature to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
