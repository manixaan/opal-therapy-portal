/opal-feature

## Idea
Professional Development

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
`backend/resource-hub-r2-routes.js` (`/api/rh2/pd*`, `/api/rh2/cpd*`) and
`frontend/current/resourcehub.js` (`#resources/pd` view). Backend is fully
tested: `backend/tests/pd-catalogue-guards.test.js` and
`backend/tests/integration/resource-hub-r2.itest.js` both pass in full.

## Start here
Open a browser against a local server (see the `run` skill), log in as a
therapist, go to Resources → Professional Development, and confirm the
catalogue list, an event's detail view, and the CPD tracker actually render
and the "add CPD entry" form submits. Follow the pattern already used for
the Resource Hub's other views in `docs/qa/BROWSER_QA_RESULTS.md` (see
entry "I — Leave/CPD/documents" for the kind of detail to record) and add a
new entry there for Professional Development specifically. If it renders
cleanly, add a short Playwright case to `e2e/tests/portal.spec.js` so the
proof survives past one manual check.

## Done means
`docs/qa/BROWSER_QA_RESULTS.md` has a dated entry for the PD catalogue and
CPD tracker rendering correctly (or an E2E spec covers it), moving the
evidence label from `tab-unproven` to `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb
