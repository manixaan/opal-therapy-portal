/opal-feature

**Idea**: Opa Mobile Companion

**Why**: (not yet written in the tracker — see task notes below)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

**Case Noting task notes** (verbatim, condensed): "...a series of little
icons in the mobile application... the case noting uses artificial
intelligence where it follows a strict clinical pathway... Currently the
pilot project is built. But rigorous testing is required... there will be
no listing of what any sorts it'll just be testing so verifying the
operation..."

**Calendar View**: no explanation text recorded.

## Where it lives today

The backend API for both is built, guarded and fully tested (see
STATUS.md). The mobile app's own screens are not in this repository at
all — they live wherever the native/mobile client project is kept.

## Start here

This is a device-pilot verification task, not a backend coding task — the
API side is already proven. Find the mobile app's own repository/project
(ask whoever built the pilot where it lives, since it is not here), walk
through dictation → AI case-note summary → save-to-portal on the test
device, and record the result. If a backend gap is found during that walk,
it's `backend/case-note-routes.js` or `backend/clinical-note-provider.js`.

## Done means

A recorded pilot walkthrough (where it should live is TBD — this
repository has no `docs/qa/BROWSER_QA_RESULTS.md`-equivalent for the
mobile app). Backend evidence label would move from `tab-unproven` to
`proven` once that walkthrough exists and is referenced from here.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
