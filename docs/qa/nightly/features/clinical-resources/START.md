/opal-feature

**Idea**: Clinical resources

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

No tasks recorded on this card beyond the next_action itself.

## Where it lives today
`backend/resource-file-intake.js` (privacy-override gating logic),
`backend/resource-library-routes.js` (wires it into the upload endpoint),
`frontend/current/resourcelibrary.js` (the "Upload anyway" UI — this is
the file to open, not `resourcehub.js`).

## Start here
The audit already answered the tracker's own open question: yes, a UI
path for the privacy-refusal override exists, in the Library upload modal
(`frontend/current/resourcelibrary.js`'s `renderOverride()`/
`uploadAnyway()`). Nothing to build. Log into the portal as owner, upload
a file to the Resource Library that trips the privacy scan with only
bare-pattern matches (email/date/phone, no client identifier), tick every
flagged reason, click "Upload anyway", and confirm the upload succeeds and
is audited. Write the dated result into `docs/qa/BROWSER_QA_RESULTS.md`.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry showing the override walked
through as owner. That moves this feature from `tab-unproven` to `proven`.

Tracker: af1cdfa3-7519-401a-8549-0fd812ae62e7
