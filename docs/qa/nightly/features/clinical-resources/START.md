/opal-feature

**Idea**

Clinical resources

**Why**

(not yet written in the tracker)

**Who uses it**

(not yet written in the tracker)

**What they see**

(not yet written in the tracker)

**What should happen**

(not yet written in the tracker)

**Outcome**

(not yet written in the tracker)

**Decisions**

(none recorded in the tracker)

**Where it lives today**

`backend/resources-routes.js`, `resource-hub-r2-routes.js`,
`resource-library-routes.js`, `resource-ingestion-routes.js`,
`resource-file-intake.js` (the privacy-scan/override gate),
`frontend/current/resourcehub.js`. Guarded, and the override logic is
tested in `resource-library-sharepoint.itest.js` — see STATUS.md.

**Start here**

Walk through the privacy-refusal flow as owner in a real browser: upload
a file that trips `resource-privacy-scan.js`'s refusal, then find (or
confirm the absence of) a UI path to acknowledge every flagged reason and
resubmit it — `resource-file-intake.js:67-137`'s `privacyAcknowledged`
mechanism is what the backend expects. If no such UI button exists today,
say so plainly; this audit could not find one wired up, only an unrelated
*policy*-acknowledgement button in `resourcehub.js`.

**Done means**

A logged, dated browser walkthrough of the privacy-refusal → acknowledge
→ reupload path (or a clear note that the UI path doesn't exist yet),
with `resource-library-sharepoint.itest.js` staying green. Evidence
label should then move from `tab-unproven` to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
