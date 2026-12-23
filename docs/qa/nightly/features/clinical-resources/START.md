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

`backend/resource-library-routes.js` (upload-with-privacy-override, replace-with-override),
`backend/resource-file-intake.js` (the privacy-scan/override logic). Guarded to owner/admin, and
proven by 6 passing integration tests at the API level.

## Start here

1. As an owner test account, upload a resource file that trips the privacy scan (a "bare pattern" per
   the existing test's naming), confirm the privacy-refusal checklist appears, then use the override
   ("upload anyway") and confirm it actually completes.
2. Log the result in `docs/qa/BROWSER_QA_RESULTS.md` — the existing Resource Hub entry there ("G —
   Resource Hub") doesn't cover this override flow, only starter-resource visibility and folder-create
   permissions.
3. If you run `tests/integration/resource-library-sharepoint.itest.js` as a whole file, ignore
   failures in the unrelated SharePoint-live-sync blocks — filter with `-t "privacy refusal"` to see
   just this feature's tests.

## Done means

A `docs/qa/BROWSER_QA_RESULTS.md` entry proving the privacy-override upload path works for an owner in
a browser. Evidence label moves to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
