/opal-critical

**Idea:** Portal Onboarding Workflow

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

No decisions are recorded on this feature card. (A decision is recorded on
the Stage 2 *task* instead — see "Start here" below.)

## Where it lives today

- **Stage 1 (Letter of Offer):** built and tested — `backend/onboarding-journey-routes.js`
  plus `onboarding-offer-{docx,pdf,template,letter,email}.js`. Preview/download/PDF,
  email draft/preview/mark-sent, verify/decline/withdraw/skip all exist and pass.
- **Stage 2 (documents/contract):** built and tested for storage-in-portal and
  `Contract of Employment.docx` generation — `onboarding-pack-routes.js`,
  `onboarding-package-docs-routes.js`, `onboarding-contract-docx.js`. SharePoint
  storage and the dynamic (LOO-fed) contract are **not built**.
- **stage 3:** the tracker never says what this covers. The nearest code is
  `onboarding-induction.js` — induction readiness, Email 3, and completion.
- **Admin UI:** `frontend/current/mockup_v3.html:4675`, the "ONBOARDING TAB" block.

## Start here

1. Open `frontend/current/mockup_v3.html` at the ONBOARDING TAB block and walk
   the journey board as an admin: create a record, generate the Letter of Offer,
   mark it sent, verify it, generate the Stage 2 contract. Nothing has ever
   checked this in a real browser.
2. Decide, with Anthony: does Stage 2 still need SharePoint storage, or does
   "under the portal's default categories" (already built) satisfy it?
3. Write down what `stage 3` is actually meant to cover — the tracker card for
   it is empty; `onboarding-induction.js`'s readiness/Email-3/completion logic
   is the best current guess.
4. If the walkthrough holds up, add an E2E spec (copy the shape of
   `e2e/tests/portal.spec.js`) that drives the journey board end to end, so
   this stops being `tab-unproven` on every future audit.

## Done means

A new Playwright spec under `e2e/tests/` drives the Letter of Offer and Stage 2
contract flow end to end and passes, moving this feature from `tab-unproven` to
`proven`. Until then, `onboarding-journey.itest.js` (33/33) and
`onboarding-journey-frontend-guards.test.js` (54/54) are the strongest existing
evidence the API side works.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
