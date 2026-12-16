# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-02): yes
- Created at all (any located code): yes — this is a large, built subsystem

## Located files

Routes (all mounted in `backend/server.js:582-599`): `onboarding-journey-routes.js`,
`onboarding-workflow-routes.js`, `onboarding-pack-routes.js`,
`onboarding-returns-routes.js`, `onboarding-payroll-routes.js`,
`onboarding-defaults-routes.js`, `onboarding-package-docs-routes.js`,
`onboarding-assignment-routes.js`, `onboarding-library-routes.js`,
`onboarding-employee-routes.js`, `onboarding-routes.js`.

Letter of Offer generation: `onboarding-offer-letter.js`,
`onboarding-offer-docx.js`, `onboarding-offer-pdf.js`,
`onboarding-offer-email.js`, `onboarding-offer-template.js`.

Data access: `onboarding-journey-db.js`, `onboarding-workflow-db.js` and
sibling `*-db.js` files.

Frontend: `frontend/current/onboarding-journey.js` (the admin journey
board — builds offers, previews/downloads/emails the Letter of Offer) and
`frontend/current/onboarding.js` (the employee-facing onboarding wizard,
`ONBOARDING TAB` banner at `mockup_v3.html:4675`). Could not confirm which
HTML page hosts the admin journey board itself — it does not appear to be
a `mockup_v3.html` tab.

Not found: `backend/onboarding-policies/` (named in `CLAUDE.md`'s repo map)
does not exist in this checkout — the map may be stale.

## Guard check

`onboarding-journey-routes.js:473` — `router.use('/api/onboarding/journey', requireAuth)`,
and every route additionally carries `requirePermission('onboarding.view')`
or `requirePermission('onboarding.assign')`. Correctly guarded.

## Tests

- Unit (28 files, `tests/onboarding-*.test.js`): **702 passed, 1 failed, 703 total.**
  The one failure — `onboarding-document-reader.test.js` › "the OCR
  language data is shipped with the portal, not fetched when a document
  arrives" — is `Cannot find module '@tesseract.js-data/eng/package.json'`.
  This is a missing npm package in this sandbox's `node_modules`, not a
  code defect; the test asserts a file the dependency itself should ship.
  Flagging as an environment gap, not a regression.
- Integration (10 files): **225 passed, 225 total.**
  `onboarding-journey.itest.js`, `onboarding-workflow.itest.js`,
  `onboarding-pack.itest.js`, `onboarding.itest.js`,
  `onboarding-portal-route.itest.js`, `onboarding-payroll-xero.itest.js`,
  `onboarding-defaults.itest.js`, `onboarding-induction.itest.js`,
  `onboarding-returns.itest.js`, `onboarding-wizard-link.itest.js`.
- No E2E spec. No `docs/qa/BROWSER_QA_RESULTS.md` entry for the admin
  journey board — the one browser-QA record on file (flow C, 2026-08-01)
  covers the employee's onboarding/profile setup card, a different screen.

## Open tasks from the tracker

- todo — Stage 1 (Letter of Offer: editable preview, identical PDF/doc
  download, Send button) — checklist shows "add editable preview",
  "make downloads look identical" and "add Send button" still unchecked,
  though the code for offer docx/pdf/email generation exists and is tested.
- todo — Stage 2 (SharePoint + portal storage under Edit Onboarding
  default categories)
- todo — stage 3 (no detail recorded)

## Commits in the window touching this

- `9781691 feat(onboarding): professional applicant emails — Admin Team
  signature + logo, preview before sending, name guard`
- `5bcac10 test(onboarding): Email 1 closes with the Admin Team signature,
  not the signatory`

Both land on the offer-email path specifically.

## Disagreement note

Reverse disagreement: the tracker stage is `idea`, but the evidence shows
a large, heavily guarded, heavily tested subsystem already built — far
beyond "idea". What's actually missing is narrower than the tracker
implies: not the code, but a browser session proving the admin journey
board itself (building an offer end to end) works, which is exactly what
the tracker's own `next_action` already asks for.
