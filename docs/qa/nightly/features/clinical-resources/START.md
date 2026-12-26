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
`backend/resource-library-routes.js` + `backend/resource-file-intake.js` +
`backend/resource-privacy-reasons.js` implement the privacy-refusal override.
Guarded correctly, and — contrary to what the tracker currently says — the
success path, the replace path and the refusal paths are all covered by a
passing integration test (`tests/integration/resource-library-sharepoint.itest.js:715`).

## Start here
The backend is solid; do not re-build it. Log in as owner in a browser, go to
Resource Hub → Library, upload a document that contains an overridable pattern
(e.g. a bare email or date, never a real client identifier), acknowledge the
checklist `resource-privacy-reasons.js` builds, and confirm the upload
completes and is tagged `privacyOverridden: true` in the UI the same way the
test asserts it server-side. Also first update the tracker's own note — it
currently claims there is no test coverage, which this audit found untrue.

## Done means
A dated browser walkthrough log of the override flow as owner, with
`tests/integration/resource-library-sharepoint.itest.js` still green. Evidence
label moves from `tab-unproven` to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
