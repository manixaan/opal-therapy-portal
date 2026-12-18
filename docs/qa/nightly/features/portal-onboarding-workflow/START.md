/opal-feature

**Idea**: Portal Onboarding Workflow

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim:**
- Stage 1: "will have the letter of offer as the key requirement so let a
  rougher in the PDF doc and it should be editable preview that is exactly
  the same as the preview version... additionally there are some buttons
  where if you click send it allows you to send the email with the
  attached document" — checklist marks the editable preview, identical
  preview/PDF/doc rendering, and the Send button as not done.
- Stage 2: "documents in stage 2 need to be finalised and uploaded both to
  the sharepoint and the portal... Check the workflow from stage 1 to 2 if
  the buttons all work... I want this document [employee contract] to be
  also quite dynamic similar to how we've done the LOO... reads the Letter
  of Offer and fills in those categories like renumeration."
- Stage 3: no detail recorded.

## Where it lives today
`backend/onboarding-journey-routes.js` (journey board, LOO preview/
download/email, dynamic contract generation), plus `onboarding-pack-
routes.js`, `onboarding-workflow-routes.js`, `onboarding-defaults-
routes.js`, `onboarding-package-docs-routes.js`. Frontend:
`frontend/current/onboarding-journey.js` (admin board + editable preview +
Send button). All guarded, all unit-tested (387 passing tests tonight).

## Start here
The backend and the admin-board UI already implement everything the Stage 1
checklist asks for — the checklist itself looks out of date, not the code.
Before building anything new, open the admin journey board as owner/admin
and actually send one test offer end to end (this is also the tracker's own
next_action). If something in that walkthrough doesn't work, that's the
real Stage 1 gap to fix, not a from-scratch build. Copy the pattern of
`frontend/current/templates.js`'s preview/download wiring if the
preview/PDF/doc parity needs rework.

## Done means
An E2E spec (none exists today under `e2e/tests/`) or a dated entry in
`docs/qa/BROWSER_QA_RESULTS.md` that shows a real test offer built and sent
end to end. That would move this feature from `tab-unproven` to `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
