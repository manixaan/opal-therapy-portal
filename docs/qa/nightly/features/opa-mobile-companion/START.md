/opal-critical

(This touches clinical case notes and the AI gateway, so it runs under
`/opal-critical` even though the backend is largely proven.)

## Idea

Opa Mobile Companion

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

`backend/mobile-routes.js`, `backend/mobile-calendar.js`,
`backend/mobile-event-edit.js`, `backend/mobile-notes-owing.js`,
`backend/case-note-routes.js`, `backend/clinical-note-provider.js`. All
guarded, all tested (173 unit + 34 integration tests pass). No frontend tab
exists in this repo — the client is a native mobile app on a test device.

## Start here

The backend is done and tested; the only real gap is device verification.
Walk through Case Noting (dictate → AI summary → save) and Calendar View on
the test device per the tracker task's own checklist, following the pattern
already used for the mobile integration tests in
`backend/tests/integration/mobile-crm.itest.js`. Log the result in
`docs/qa/BROWSER_QA_RESULTS.md` (or an equivalent device-QA log) rather than
writing new backend code — there is no missing backend piece to build.

## Done means

A human walkthrough of both pilot flows is logged (pass/fail with notes),
and `docs/qa/BROWSER_QA_RESULTS.md` gets a Mobile row. Once that exists, this
feature moves to `proven`.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
