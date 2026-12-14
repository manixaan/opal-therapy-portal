/opal-critical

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

`backend/resources-routes.js`, `backend/resource-hub-r2-routes.js`,
`backend/resource-library-routes.js`, `backend/resource-ingestion-routes.js`,
and their supporting `backend/resource-*.js` modules (governance, privacy scan,
cleanroom content, file intake/quality/storage, recycle bin). Frontend:
`frontend/current/resourcehub.js` + `resourcelibrary.js`, mounted in the
RESOURCES TAB in `mockup_v3.html`. All guarded, all 566 unit+integration tests
pass.

## Start here

Open the portal on staging as owner and as therapist. Walk the R2 surface
that the August browser QA never touched: the ingestion/governance admin
screens (owner), a privacy-refused upload and its "Upload anyway" override,
and a therapist's read-only Resource Hub view. Log a fresh, dated entry in
`docs/qa/BROWSER_QA_RESULTS.md` (copy row G's format) naming today's build
commit. No code change is expected — this is a verification task.

## Done means

A new, dated `docs/qa/BROWSER_QA_RESULTS.md` entry covering the R2 admin
screens reaches evidence label `proven` (the existing 566 passing tests
already satisfy the "guarded + tested" half).

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
