# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **broken**
- Addressed since the last audit (2026-12-22): no
- Created (any code exists): yes

## Located files

- `backend/onboarding-routes.js` (guarded: `router.use('/api/onboarding', requireAuth)` + per-route `requirePermission`/owner-only)
- `backend/onboarding-offer-docx.js`, `backend/onboarding-offer-pdf.js`, `backend/onboarding-offer-template.js` — Letter of Offer generation
- `backend/onboarding-contract-docx.js` — employee contract generation
- `backend/onboarding-workflow-routes.js`, `backend/onboarding-journey-routes.js`, `backend/onboarding-journey.js`, `backend/onboarding-pack.js`
- `backend/onboarding-document-reader.js`, `backend/onboarding-ocr.js`
- `backend/invite-routes.js`, `backend/register-routes.js`
- `frontend/current/onboarding.js`

Note: `backend/letter-routes.js` is a *different* feature (Progress Letters, `/api/letters/*`, guarded by `requireClinicalRead/Write`) — it belongs to the "Report Templates" tracker card, not this one.

## Tests and results

- `npx jest tests/onboarding-document-reader.test.js` → 14 pass, **1 fail**
  - Failure: `Cannot find module '@tesseract.js-data/eng/package.json'`. The package is declared but absent from `node_modules` in this sandbox — an environment/dependency gap, not a logic defect.
- `npx jest tests/onboarding-contract-docx.test.js tests/onboarding-offer-docx.test.js tests/onboarding-offer-pdf.test.js tests/onboarding-offer-template.test.js tests/onboarding-workflow-guards.test.js tests/onboarding-journey.test.js tests/onboarding-pack.test.js` → **145/145 pass**

## Open tasks from the tracker

- **Stage 1** (Letter of Offer): "Confirm what already exists", "Decide wording/layout", "Create master template" — done. "Add editable preview on the portal", "Make preview/PDF/doc downloads identical", "Add a Send button", "Test the full flow end to end" — still `todo`, despite the code already implementing an editable preview, PDF/doc generation and send paths.
- **Stage 2** (onboarding docs + dynamic contract): only "Show documents under default categories" is done. "Finalise docs to SharePoint", "Check Stage 1→2 flow/buttons", "Simplify layout", "Decide fixed vs dynamic contract fields", "Make the contract dynamic like the Letter of Offer" — all `todo`.
- **stage 3**: empty, no checklist.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches any onboarding/letter-of-offer/contract/invite/register file.

## Disagreement

Yes — the tracker's stage is `idea` with Stage 1/2 checklists mostly unchecked, but the code already implements most of what those checklists ask for (editable preview, identical PDF/doc output, send-by-email, package documents). The evidence is **ahead of** the tracker here, the opposite direction from a false "complete" claim, but still worth a human's attention since the checklists will mislead anyone reading the tracker card at face value.
