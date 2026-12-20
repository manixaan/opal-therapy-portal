/opal-feature

## Idea
Report Templates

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

## Where it lives today
`backend/fca-routes.js`, `backend/letter-routes.js`,
`backend/templates-routes.js` (this last one also serves the Client
Agreement Form), with `frontend/current/fca.js` and
`frontend/current/templates.js` as the panels. Heavily rebuilt in the last
few days, with the tests updated alongside — see `STATUS.md`. Guarded and
well tested at the API layer; nothing proves the panel renders in a
browser.

## Start here
As a test client in a browser, generate an FCA report, a Progress Letter,
and a Client Agreement Form, and confirm each previews, downloads (PDF and
DOCX), and looks consistent — exactly the tracker's own next_action. Log
the result in `docs/qa/BROWSER_QA_RESULTS.md` following the format of its
existing flows (A–J); this subsystem currently has no entry there at all.

## Done means
A dated entry in `docs/qa/BROWSER_QA_RESULTS.md` covering all three
document types. The backend side already passes
`backend/tests/integration/fca-reports.itest.js`,
`progress-note-letters.itest.js`, and `templates.itest.js`; once the
browser walkthrough is logged, this feature reaches `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
