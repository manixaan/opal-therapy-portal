/opal-feature

**Idea**

Report Templates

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

`backend/fca-routes.js` + `fca/`, `backend/letter-routes.js`, and
`backend/templates-routes.js` + `templates/catalogue.js` (the
`service_agreement` catalogue entry is what actually backs "Client
Agreement Form" — there is no separate service-agreement route file).
All guarded, all with large passing unit/integration suites (see
STATUS.md).

**Start here**

Generate a Progress Letter and a Client Agreement Form for a test client
in a real browser session — this is exactly what the tracker's own
next_action asks for, and the extensive test suite does not cover it.
Open `frontend/current/letter.js` and `frontend/current/templates.js` as
your starting points; the `service_agreement` catalogue entry in
`templates/catalogue.js:117` is the Client Agreement Form.

**Done means**

A logged browser walkthrough producing a real FCA report, Progress
Letter and Client Agreement Form for a test client, with the existing
`fca-reports.itest.js` / `progress-note-letters.itest.js` /
`templates.itest.js` suites staying green. Evidence label should then
move from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
