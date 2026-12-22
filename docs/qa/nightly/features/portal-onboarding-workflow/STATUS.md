# Portal Onboarding Workflow

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** needs-refinement
(consistent with 2026-12-17 through 2026-12-21: the one failing test below
is an environment dependency gap, not a code defect, so it doesn't by
itself drop this feature to `broken` — the stale checklist and the
genuinely-missing SharePoint piece are the real `needs-refinement` drivers)
**Addressed this window:** no (no commits since the last audit, 2026-12-21,
touch the located onboarding-journey/offer files — nor since 2026-12-17,
when `develop`'s HEAD last moved)
**Created (any code exists):** yes, except SharePoint storage (untouched)

## Located

- Routes: `backend/onboarding-journey-routes.js` (Letter-of-Offer preview/
  download/download.pdf, email draft/preview, mark-sent, signed preview/
  download, contract generate, task run/approve/decline), plus
  `onboarding-employee-routes.js`, `onboarding-workflow-routes.js`,
  `onboarding-pack-routes.js`, `onboarding-returns-routes.js`,
  `onboarding-payroll-routes.js`, `onboarding-defaults-routes.js`,
  `onboarding-package-docs-routes.js`, `onboarding-assignment-routes.js`,
  `onboarding-library-routes.js`, `onboarding-routes.js`.
- Data access / generation: `onboarding-journey-db.js`, `onboarding-workflow-db.js`,
  `onboarding-pack-db.js`, `onboarding-returns-db.js`, `onboarding-offer-letter.js`,
  `onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-template.js`,
  `onboarding-offer-email.js`, `onboarding-contract-docx.js` (dynamic contract —
  reuses the Letter of Offer's own `offerDocx.buildScalars()`).
- Frontend: `frontend/current/mockup_v3.html:4675` `<!-- ============ ONBOARDING TAB ============ -->`.
- No SharePoint code anywhere under `backend/` for onboarding (confirmed by grep) —
  Stage 2's SharePoint storage is genuinely `untouched`.

## Guard check

Pass. `router.use('/api/onboarding/journey', requireAuth)`, then every
individual route additionally requires `requirePermission('onboarding.view' |
'onboarding.assign')` — the delegated `onboarding.*` permission model
`.claude/rules/backend-api.md` describes (not in any role's defaults except
owner). No unguarded endpoint found.

## Tests and results (all run from `backend/`, targeted files only — no
complete suite run)

- `node --check` clean on `onboarding-journey-routes.js`, `onboarding-contract-docx.js`,
  `onboarding-defaults-routes.js`, `onboarding-pack-routes.js`.
- Unit — ran all 28 onboarding unit test files by name:
  ```
  npx jest tests/onboarding-accounts.test.js tests/onboarding-catalogue.test.js \
    tests/onboarding-contract-docx.test.js tests/onboarding-crypto.test.js \
    tests/onboarding-document-check.test.js tests/onboarding-document-reader.test.js \
    tests/onboarding-email-layout.test.js tests/onboarding-email-markup.test.js \
    tests/onboarding-engine.test.js tests/onboarding-extraction.test.js \
    tests/onboarding-form-reader.test.js tests/onboarding-frontend-guards.test.js \
    tests/onboarding-journey-frontend-guards.test.js tests/onboarding-journey.test.js \
    tests/onboarding-offer-docx.test.js tests/onboarding-offer-pdf.test.js \
    tests/onboarding-offer-template.test.js tests/onboarding-pack.test.js \
    tests/onboarding-payroll.test.js tests/onboarding-placeholder-check.test.js \
    tests/onboarding-practice.test.js tests/onboarding-reconcile.test.js \
    tests/onboarding-returns-match.test.js tests/onboarding-returns-zip.test.js \
    tests/onboarding-security.test.js tests/onboarding-starter-pack.test.js \
    tests/onboarding-wizard-link.test.js tests/onboarding-workflow-guards.test.js
  ```
  **28 suites: 27 passed, 1 failed. 703 tests: 702 passed, 1 failed.**
  The failure is `tests/onboarding-document-reader.test.js` → *"the OCR
  language data is shipped with the portal, not fetched when a document
  arrives"*: `Cannot find module '@tesseract.js-data/eng/package.json'`.
  `@tesseract.js-data/eng` is a declared dependency not present in the
  installed `node_modules` here — an environment provisioning gap, not a
  code regression (confirmed: the two commits that built this check,
  `79ab945` and `28ab180`, both predate this audit window, and nothing else
  in the file is broken). This audit must not run `npm install` to fix it.
  This is the third consecutive night this exact failure has been observed
  (first reported 2026-12-20) — still not fixed, still an environment
  provisioning gap rather than a code regression.
- Integration — ran all 10 onboarding integration files by name on a
  dedicated database:
  ```
  DB_NAME=therapy_scheduler_audit_f12b DB_PASSWORD=audit \
    npx jest --config jest.integration.config.js \
    tests/integration/onboarding-defaults.itest.js tests/integration/onboarding-induction.itest.js \
    tests/integration/onboarding-journey.itest.js tests/integration/onboarding-pack.itest.js \
    tests/integration/onboarding-payroll-xero.itest.js tests/integration/onboarding-portal-route.itest.js \
    tests/integration/onboarding-returns.itest.js tests/integration/onboarding-wizard-link.itest.js \
    tests/integration/onboarding-workflow.itest.js tests/integration/onboarding.itest.js --runInBand
  ```
  **10 suites, 225 tests, all passed.**

## Open tracker tasks vs. code — a real checklist-vs-code gap

- **Stage 1** ("Letter of Offer"): "Add an editable preview on the portal",
  "Make preview/PDF/document downloads look identical", "Add a Send button
  that emails the letter", "Test the full flow end to end" are all recorded
  `done: false` in the tracker despite matching routes already existing and
  passing tests (`.../offer/letter/preview.docx`, `/download`,
  `/download.pdf`, `/offer/email/draft`, `/offer/email/preview`,
  `/offer/mark-sent`). This is a task-checklist-vs-code gap, not a
  feature-stage disagreement (the feature's own tracker stage is `idea`
  throughout, so this is not "tracker overclaiming" under the audit's own
  disagreement rule) — but it is exactly the kind of stale checklist the
  tracker owner should hear about.
- **Stage 2** ("finalise documents"): "Finalise onboarding documents +
  SharePoint" `done: false` — confirmed: no SharePoint integration code
  exists anywhere in `backend/` for onboarding. This part is genuinely
  `untouched`. "Make the contract dynamic like the Letter of Offer"
  `done: false` despite `onboarding-contract-docx.js` already doing exactly
  that (reuses the offer letter's scalar builder).
- **Stage 3**: no detail, no checklist recorded in the tracker.

## Browser/E2E coverage

`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) flow C covers the pre-employee
onboarding/profile chain from a new therapist's own perspective — not the
owner-side journey board, Letter of Offer generation, or SharePoint — and is
now over 4 months old. No E2E spec covers this feature.

## Disagreement

None at the feature-stage level (tracker stage is `idea` throughout, so it
cannot overclaim). The real, worth-reporting gap is the task-checklist-vs-code
mismatch above, plus the genuinely failing `onboarding-document-reader`
test, plus the confirmed-absent SharePoint storage.
