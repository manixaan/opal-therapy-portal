/opal-critical

**Idea**: Report Templates

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "FCA"
- "Progress Letter"
- "Client Agreement Form"

## Where it lives today
`backend/fca-routes.js` + `backend/fca/` (FCA), `backend/templates-
routes.js` + `backend/templates/catalogue.js` (Progress Letter/Client
Agreement Form — probably `progress_report` and `service_agreement` in the
catalogue, names don't match the tracker exactly), `backend/letter-
routes.js` (a separate legacy letter system). Frontend: `frontend/current/
fca.js`, `frontend/current/templates.js`. This is CRITICAL-level because it
touches clinical report content (FCA) and client-facing legal documents
(service agreement) — use `/opal-critical`, not `/opal-feature`.

## Start here
This is marked `/opal-critical` for the review breadth, not because the
code is broken — everything found tonight is guarded and unit/integration-
tested. Start by resolving the naming question: open `backend/templates/
catalogue.js` and confirm which catalogue id is "Progress Letter" and
which is "Client Agreement Form" (the tracker's wording doesn't match
`progress_report`/`service_agreement` literally). Then open each of the
three in a browser for a test client, generate the document, and log the
result in `docs/qa/BROWSER_QA_RESULTS.md` with a date — that's the
tracker's own next_action and the fastest way to move this card forward.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or a new E2E spec) showing
all three documents generated for a real test client. That moves this
feature from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
