# Portal Onboarding Workflow

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** needs-refinement
**Addressed this window:** no (the located onboarding-journey files have no
commits in the last 14 days; a related file, `backend/onboarding-document-reader.js`,
also has none, but see the unit-test finding below)
**Created (any code exists):** yes, except SharePoint storage (untouched)

## Located

- Routes: `backend/onboarding-journey-routes.js` (Letter-of-Offer preview/download/download.pdf, email draft/preview, mark-sent, signed preview/download, contract generate, task run/approve/decline), plus `backend/onboarding-employee-routes.js`, `onboarding-workflow-routes.js`, `onboarding-pack-routes.js`, `onboarding-returns-routes.js`, `onboarding-payroll-routes.js`, `onboarding-defaults-routes.js`, `onboarding-package-docs-routes.js`, `onboarding-assignment-routes.js`, `onboarding-library-routes.js`, `onboarding-routes.js`
- Data access: `backend/onboarding-journey-db.js`, `onboarding-workflow-db.js`, `onboarding-pack-db.js`, `onboarding-returns-db.js`, document-generation helpers `onboarding-offer-letter.js`, `onboarding-offer-docx.js`, `onboarding-offer-pdf.js`, `onboarding-offer-template.js`, `onboarding-offer-email.js`, and **`onboarding-contract-docx.js`** (the dynamic-contract feature — reuses `offerDocx.buildScalars()` so "the contract and the letter agree")
- Frontend: `frontend/current/mockup_v3.html:4675` `<!-- ============ ONBOARDING TAB ============ -->`. No separately-named "EDIT ONBOARDING" banner was found by name — it may be a sub-view inside the same tab (not confirmed).

## Guard check

Pass. `router.use('/api/onboarding/journey', requireAuth)`, then every route
additionally requires `requirePermission('onboarding.view' | 'onboarding.assign'
| 'onboarding.review' | 'onboarding.activate')` — the delegated `onboarding.*`
permission model `.claude/rules/backend-api.md` describes. No unguarded
endpoint found.

## Tests and results

- `node --check`: clean on `onboarding-journey-routes.js`, `onboarding-contract-docx.js`, `onboarding-defaults-routes.js`, `onboarding-pack-routes.js`.
- Unit — **`backend/tests/onboarding-document-reader.test.js` FAILS** in the
  weekly full unit run: `Cannot find module '@tesseract.js-data/eng/package.json'`.
  `@tesseract.js-data/eng` is a declared dependency (`backend/package.json:29`)
  that is missing from the installed `node_modules` — an environment
  provisioning gap, not a code regression (the two commits that built this
  file, `79ab945` "every returned document is read" and `28ab180` "the
  composed Contract of Employment is read when it comes back", both predate
  this audit window). Reported here, not fixed — fixing it would require
  `npm install`, which this audit must not run.
- Unit — all other onboarding unit tests pass.
- Integration — `tests/integration/onboarding-journey.itest.js`,
  `onboarding.itest.js`, `onboarding-pack.itest.js`, `onboarding-defaults.itest.js`,
  `onboarding-returns.itest.js`, `onboarding-payroll-xero.itest.js`,
  `onboarding-portal-route.itest.js`, `onboarding-induction.itest.js`: **all
  pass** (weekly full integration run: 108/109 suites passed overall; the
  one failure is unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in `onboarding-journey-routes.js`, `onboarding-contract-docx.js`,
`onboarding-offer-letter.js`, `onboarding-offer-docx.js`, `onboarding-offer-pdf.js`,
`onboarding-offer-template.js`, `onboarding-offer-email.js`.

## Open tracker tasks — a real disagreement between the tracker's checklist and the code

- **Stage 1** ("Letter of Offer"): "Add an editable preview on the portal",
  "Make preview/PDF/document downloads look identical", "Add a Send button
  that emails the letter", "Test the full flow end to end" are all marked
  `done: false` in the tracker **despite matching routes already existing**
  (`.../offer/letter/preview.docx`, `/download`, `/download.pdf`,
  `/offer/email/draft`, `/offer/email/preview`, `/offer/mark-sent`). This is
  a task-checklist-vs-code gap, not a feature-stage disagreement (the
  feature's own tracker stage is `idea` throughout, so it is not
  overclaiming per the audit's disagreement rule).
- **Stage 2** ("finalise documents"): "Finalise onboarding documents +
  SharePoint" `done: false` — **no SharePoint integration code exists
  anywhere in `backend/` for onboarding; this part is genuinely untouched.**
  "Check Stage1→Stage2 button flow" `done: false`. "Make the contract
  dynamic like the Letter of Offer" `done: false` **despite**
  `onboarding-contract-docx.js` already doing exactly that.
- **Stage 3**: no detail, no checklist recorded.

## Browser/E2E coverage

`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) flow C covered the
pre-employee onboarding/profile chain from a new therapist's perspective —
not the owner-side journey board, Letter of Offer, or SharePoint — and is
now 4+ months old. No E2E spec covers this feature.

## Disagreement

None at the feature-stage level (tracker stage is `idea` throughout). The
real gap is the task-checklist-vs-code one described above, which this
audit reports but does not fix or edit on the tracker.
