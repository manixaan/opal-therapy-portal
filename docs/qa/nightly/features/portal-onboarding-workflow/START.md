/opal-feature

**Idea:** Portal Onboarding Workflow
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Stage 1" task's own notes (verbatim):**
> will have the letter of offer as the key requirement so let a rougher in the PDF doc
> and it should be editable preview that is exactly the same as the preview version and
> how the the dock looks like

**From the "Stage 2" task's own notes (verbatim):**
> Add finish the templated documents and upload to sharepoint as well as portal default
> packages under the edit onboarding tab
> ---
> documents in stage 2 need to be finalised and uploaded both to the shar[ePoint]

**From the "stage 3" task's own notes:** (not yet written in the tracker — empty)

## Where it lives today
`backend/onboarding-offer-letter.js`/`-docx.js`/`-pdf.js`, `backend/onboarding-contract-docx.js`,
`backend/onboarding-starter-pack.js`, `backend/onboarding-package-docs-routes.js`,
`backend/onboarding-journey.js`/`-routes.js`, `backend/onboarding-workflow-routes.js`.
No SharePoint upload code exists anywhere in the repo.

## Start here
Stage 1 and Stage 3 are built and tested — don't rebuild them; use the tracker checklist
to confirm them live instead. The one real gap is Stage 2's SharePoint upload: look at
how `backend/onboarding-pack.js` already "publishes" a shipped file for a pack document,
and decide whether SharePoint needs a Microsoft Graph client (there's already a Graph
pattern in `backend/graph-mail.js` for Outlook — follow that shape for auth).

## Done means
A document created or edited in Stage 2 lands in the practice's SharePoint folder, with
a new integration test alongside `backend/tests/integration/onboarding-workflow.itest.js`
proving it, and `backend/tests/onboarding-contract-docx.test.js` keeps passing.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
