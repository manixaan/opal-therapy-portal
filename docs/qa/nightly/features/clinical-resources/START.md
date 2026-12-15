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

(none recorded in the tracker)

## Where it lives today

`backend/resources-routes.js`, `resource-hub-r2-routes.js`,
`resource-library-routes.js`, `instrument-register-routes.js`,
`resource-ingestion-routes.js`; `frontend/current/resourcehub.js`,
`resourcelibrary.js`. All guarded, all covered by 398 passing unit tests
and a passing integration suite. The gap is purely human-eyes verification
of the current UI.

## Start here

Walk through the Resource Hub's admin/governance screens as an owner in a
browser, specifically the privacy-refusal and "Upload anyway" flow added
in commits `31d5008`/`896ace1` — this is the part that has never been
checked since it was built. Follow the pattern of the existing (stale)
Browser QA row G in `docs/qa/BROWSER_QA_RESULTS.md` and replace it with a
fresh dated entry.

## Done means

A new, dated `docs/qa/BROWSER_QA_RESULTS.md` row (or e2e spec) confirms the
privacy-refusal/"Upload anyway" flow works as built. Once that exists, this
feature moves to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
