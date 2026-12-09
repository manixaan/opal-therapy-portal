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

## Decisions
(none recorded)

## Where it lives today
- FCA: `backend/fca-routes.js` + `backend/fca/`. Guarded, unit- and integration-tested.
- Progress Letter: `backend/letter-routes.js`. Guarded, unit- and integration-tested.
- Client Agreement Form: not confirmed. The best candidate is the `service_agreement` document type inside `backend/templates-routes.js` / `backend/templates/catalogue.js`, which is also guarded and tested — but nothing in the tracker or the code names it "Client Agreement Form", so this needs a person to confirm before relying on it.
- All three render as wizard overlays inside the Case Notes tab's client panel; there is no standalone "Report Templates" tab.

## Start here
Two separate things are needed, in order:
1. A person confirms whether "Client Agreement Form" means the existing `service_agreement` template in `backend/templates/catalogue.js`, or something not yet built.
2. Once confirmed, open the Case Notes tab as a therapist, generate a preview of each of FCA, the Progress Letter, and the confirmed Client Agreement Form for a test client, and log the result in `docs/qa/BROWSER_QA_RESULTS.md` (or a new `e2e/tests/*.spec.js`). No code change is needed for either step.

## Done means
A browser QA entry or E2E spec proving each of the three documents previews correctly for a therapist, and a tracker decision recording what "Client Agreement Form" maps to. That moves this feature from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
