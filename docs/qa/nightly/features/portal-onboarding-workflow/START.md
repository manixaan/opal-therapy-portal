/opal-feature

## Idea

Portal Onboarding Workflow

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

`backend/onboarding-journey-routes.js` and its data-access siblings
(`onboarding-offer-*.js`, `onboarding-contract-docx.js`), guarded by
`onboarding.*` permissions, with 253 passing unit tests and 61 passing
integration tests. Admin UI in `frontend/current/onboarding.js`, tab banner
at `mockup_v3.html:4675`.

## Start here

Open the admin onboarding journey board in a real browser (owner or admin
account) and walk Letter of Offer end to end: create a record, edit the
offer wording, preview it, download the PDF and docx, send it, then
generate and download the Stage 2 contract — the same pattern used for the
Finance tab and Multi Calendar Rules browser checks elsewhere in this
audit. Log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Separately,
confirm with the team whether Stage 2 SharePoint storage is still wanted —
no code references it today.

## Done means

An E2E spec or a fresh `docs/qa/BROWSER_QA_RESULTS.md` entry exercising the
journey board moves this from `tab-unproven` to `proven`; the API and
document-generation tests already pass
(`backend/tests/onboarding-journey.test.js`,
`backend/tests/integration/stage1-launch-blockers.itest.js`,
`backend/tests/integration/stage2-pilot-readiness.itest.js`).

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
