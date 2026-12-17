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

## Decisions
(none recorded)

## Where it lives today

`backend/resource-file-intake.js` (the privacy-refusal override logic:
`privacyAcknowledged` / `acknowledgesAll`), `backend/resource-privacy-
{reasons,scan}.js`, `frontend/current/resourcehub.js`.

## Start here

First confirm whether a UI control actually calls the reupload-with-
`privacyAcknowledged` path — search `frontend/current/resourcehub.js`
for where an upload is resubmitted after a privacy refusal. If none
exists, that is the real gap (not just a missing browser record). If one
does exist, log in as owner, trigger a privacy refusal on a test upload,
walk the acknowledge-and-reupload flow, and record a dated result in
`docs/qa/BROWSER_QA_RESULTS.md`.

## Done means

Either a dated browser record of the override flow working, or (if no UI
path exists) a small frontend addition plus that same browser record.
Evidence label should reach `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
