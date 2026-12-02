/opal-critical

**Idea:** Portal Onboarding Workflow

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

**Decisions:** (not yet written in the tracker)

**Task — Stage 1 (Letter of Offer):** "one master version that looks
identical whether edited, previewed, or downloaded as PDF/document.
Editable on the portal, then send by email with the document attached."
Checklist — done: confirming what exists, deciding wording, creating the
master template. Not done: adding an editable preview, making
preview/PDF/doc identical, adding a Send-by-email button, testing
end-to-end.

**Task — Stage 2:** "Finalise onboarding documents and store them in both
SharePoint and the portal (under default categories on the Edit Onboarding
tab). Check the Stage 1→Stage 2 flow and every document button
(preview/edit/download/replace/remove). Simplify UI. Make the employee
contract dynamic like the Letter of Offer — read the Letter of Offer and
auto-fill details like remuneration." Checklist — done: show documents in
the portal under the default categories. Not done: finalising + SharePoint
storage, checking the Stage1→2 flow/buttons, simplifying layout, deciding
fixed-vs-dynamic contract parts, making the contract dynamic.

**Task — Stage 3:** (no explanation or checklist recorded)

## Where it lives today

`backend/onboarding-journey-routes.js` (all three stages),
`onboarding-offer-letter.js`/`-docx.js`/`-pdf.js` (Stage 1),
`onboarding-defaults-routes.js`/`onboarding-package-docs-routes.js`/
`onboarding-contract-docx.js` (Stage 2), `onboarding-learning-bridge.js`
(Stage 3, points at the `inductions` feature's Learning system).
`frontend/current/onboarding-journey.js`.

## Start here

Most of Stage 1 and the contract half of Stage 2 are further along than the
tracker checklist admits — re-verify the checklist against the actual UI
(`openRecordLetterEditor`, `createDraft` in `onboarding-journey.js`) before
assigning new work, so effort doesn't go into something already built.
SharePoint storage genuinely does not exist: it needs a scoped design
decision first (which Graph/SharePoint API, which site/library) before any
code — do that before touching `onboarding-package-docs-routes.js`. For UI
simplification, start from `drawDefaults`/`defaultsTable` in
`onboarding-journey.js`, the densest screen in Stage 2.

## Done means

An integration test added to `tests/integration/onboarding-journey.itest.js`
that exercises the Outlook-draft send step and the contract auto-fill
end-to-end, run clean against a session's own test database (not the shared
`therapy_scheduler_audit_test`), moves Stage 1 and the contract half of
Stage 2 to `proven`. SharePoint storage stays `untouched` until a design
decision is recorded in the tracker.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
