# Portal Onboarding Workflow — status

**Tracker stage:** idea · **Environment:** none
**Evidence label:** tab-unproven
**Created:** yes — all three stages have working backend code
**Addressed this window:** yes — Stage 1's offer emails changed 2026-12-09 and 2026-12-03

## Located files

Stage 1 — Letter of Offer:
- `backend/onboarding-journey-routes.js` (preview/download/download.pdf, email draft/preview/mark-sent, verify/decline/withdraw/skip)
- `backend/onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-template.js`, `onboarding-offer-letter.js`, `onboarding-offer-email.js`

Stage 2 — documents / contract:
- `backend/onboarding-pack-routes.js`, `onboarding-pack.js`, `onboarding-pack-db.js`
- `backend/onboarding-package-docs-routes.js` (per-package document upload/replace/remove/reorder/history — the "default categories" surface)
- `backend/onboarding-contract-docx.js` (generates "Contract of Employment.docx")

Stage 3 — the tracker leaves this stage's own description blank. The closest code match:
- `backend/onboarding-induction.js` — "Phase 3 — readiness, Email 3, and completion" (pure logic, driven from `onboarding-journey-routes.js`; not a separate router)

Frontend: `frontend/current/mockup_v3.html:4675` `<!-- ============ ONBOARDING TAB ============ -->` (the admin "Edit Onboarding" surface). No standalone admin-journey JS file was found beyond that tab block.

Not found: SharePoint document storage (no `sharepoint` string anywhere in the Stage 2 files — resource-library-routes.js and outlook-embed.js have it, onboarding does not) and the "read the Letter of Offer and auto-fill remuneration into the contract" dynamic-contract behaviour Stage 2 describes.

## Guard check

Every located router mounts `requireAuth` on its prefix plus a per-route `requirePermission(...)`/`requireAnyPermission(...)`: `onboarding-journey-routes.js:473` (`router.use('/api/onboarding/journey', requireAuth)`, every route below it carries `onboarding.view`/`onboarding.assign`/`onboarding.activate`), `onboarding-package-docs-routes.js:55` likewise. No unguarded endpoint found in this scope.

## Tests run (backend/)

Unit — all pass:
- `onboarding-journey.test.js` 26/26
- `onboarding-journey-frontend-guards.test.js` 54/54
- `onboarding-offer-docx.test.js` 11/11
- `onboarding-offer-pdf.test.js` 7/7
- `onboarding-offer-template.test.js` 4/4
- `onboarding-pack.test.js` 9/9
- `onboarding-contract-docx.test.js` 7/7
- `onboarding-frontend-guards.test.js` 49/49
- `onboarding-workflow-guards.test.js` 81/81
- `onboarding-security.test.js` 42/42

Integration — all pass (`DB_NAME=therapy_scheduler_audit_onb DB_PASSWORD=audit`):
- `onboarding-journey.itest.js` 33/33
- `onboarding-induction.itest.js` 2/2

Browser/E2E: **none that cover this admin surface.** `e2e/tests/portal.spec.js` only waits for the `/onboarding` URL as part of login routing; it never opens the journey board. `docs/qa/BROWSER_QA_RESULTS.md` flow C ("Onboarding/profile chain", dated 2026-08-01, ✅ 7/7) covers the *employee* self-onboarding wizard only — not the HR-side Letter of Offer / Stage 2 / Stage 3 admin flow this tracker card is actually about.

## Open tasks from the tracker

All three tracker tasks (`Stage 1`, `Stage 2`, `stage 3`) are status `todo`. Stage 2's own checklist still has "Finalise onboarding documents and store them in SharePoint" and "Decide: agree which parts of the employee contract are fixed vs dynamic" open and unchecked. `stage 3` has no written explanation in the tracker at all.

## Commits in the window (since 2026-11-25) touching this subsystem

- `5bcac10` 2026-12-09 test(onboarding): Email 1 closes with the Admin Team signature, not the signatory
- `9781691` 2026-12-09 feat(onboarding): professional applicant emails — Admin Team signature + logo, preview before sending, name guard

Both are Stage 1 email wording changes; Stage 2 and Stage 3 code did not change in this window.

## Disagreement

None under the strict definition — the tracker stage is `idea`, the lowest possible stage, so it cannot overstate what the evidence shows. Worth flagging anyway: Stage 1 and Stage 2 are both far more built and tested than "idea" suggests, and Stage 3 has no tracker description at all despite having working, tested code behind it.
