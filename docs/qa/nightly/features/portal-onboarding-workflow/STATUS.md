# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window: **no** — zero commits have landed on `develop` since
  the 2026-12-12 audit (same commit, `5bcac10`); this is a re-verification
  of unchanged code.
- Created (any located code): yes
- Matches 2026-12-12's label: **yes, unchanged**

## Located files

- Routes: `backend/onboarding-journey-routes.js`, `backend/onboarding-pack-routes.js`
  (offer letter, offer wording, journey records/drafts, pack email, mark-sent)
- Letter of Offer build: `backend/onboarding-offer-docx.js`, `backend/onboarding-offer-pdf.js`,
  `backend/onboarding-offer-template.js`, `backend/onboarding-offer-letter.js`,
  `backend/onboarding-offer-email.js`
- Dynamic employee contract: `backend/onboarding-contract-docx.js` — its own header
  comment confirms it reads "the same facts as the Letter of Offer — the offer
  terms the Owner entered in" (REMUNERATION etc. filled from offer terms), so the
  "make the contract dynamic like the Letter of Offer" checklist item is already done.
- Frontend: `frontend/current/onboarding-journey.js` (admin journey board — preview
  letter, "Edit the letter", download .docx/PDF, per-item file upload/replace/preview
  via `DocPreview`), `frontend/current/onboarding.js` (employee-side wizard)
- Tab banner: `<!-- ============ ONBOARDING TAB ============ -->` in `mockup_v3.html`
- Tests: see below

## Not located

- **SharePoint write-path.** No `SharePoint`/`sharepoint` string anywhere under
  `backend/onboarding-*.js`. Stage 2's "finalise the onboarding documents and
  store them in SharePoint" checklist item has no corresponding code at all —
  documents are stored and served from the portal only.

## Guard check

Every located route sits behind `router.use('/api/onboarding/journey', requireAuth)`
or the pack router's prefix guard, then `requirePermission('onboarding.view')` or
`requirePermission('onboarding.assign')` per route. No unguarded route found.

## Tests run tonight (re-verified independently)

| File | Kind | Result |
|---|---|---|
| tests/onboarding-contract-docx.test.js | unit | pass |
| tests/onboarding-journey.test.js | unit | pass |
| tests/onboarding-offer-docx.test.js | unit | pass |
| tests/onboarding-offer-pdf.test.js | unit | pass |
| tests/onboarding-offer-template.test.js | unit | pass |
| tests/onboarding-pack.test.js | unit | pass |
| tests/onboarding-journey-frontend-guards.test.js | unit | pass |
| (7 suites, 118 tests total) | | **pass — matches 2026-12-12** |
| tests/integration/onboarding-journey.itest.js | integration | pass |
| tests/integration/onboarding-pack.itest.js | integration | pass |
| tests/integration/onboarding-portal-route.itest.js | integration | pass |
| (3 suites, 59 tests total) | | **pass — matches 2026-12-12** |

(Isolated integration DB `therapy_scheduler_auditD_test`, this worker's own
suffix for tonight's 4-way parallel run.)

**Separately noted, not counted above:** `tests/onboarding-document-reader.test.js`
(a broader onboarding-subsystem file, not in last night's narrower 7-file
list for this card) has one failing assertion tonight — "the OCR language
data is shipped with the portal" — because `node_modules/@tesseract.js-data/eng`
is absent from this sandbox's `backend/node_modules`, even though it is
correctly declared in both `package.json` and `package-lock.json`. This
reads as an incomplete install in *this* audit sandbox, not a code defect —
the hard rule against running `npm install`/`npm ci` means it cannot be
fixed or re-verified from here. Flagged honestly rather than silently
dropped or escalated to `broken`; a person with install access should
confirm the package is actually present wherever this runs for real
(staging/production), since this audit cannot confirm it either way tonight.

Not run tonight: the complete suite (not scheduled per feature — see the
brief's weekly Sunday deep run instead, which covers all of `backend/` once
tonight). As a broader sanity check, all 10 integration suites whose
filename matches `onboarding` (225 tests, including the 3 above) were also
run together and passed clean — no regression anywhere in the onboarding
integration surface tonight.

## Recency

Zero commits in tonight's window — `develop` is unchanged since the last
audit. Background only: the most recent onboarding-subsystem work before the
window closed was `9781691` (professional applicant emails — Admin Team
signature + logo, preview before sending, name guard), `5bcac10` (test:
Email 1 closes with the Admin Team signature), and `b57076a` (fixture AHPRA
expiry). None of it touches the SharePoint gap or the admin journey board's
own browser/E2E proof.

## Open tasks from the tracker

- Stage 1 checklist: "Add an editable preview on the portal" — **done** (journey
  board has preview + edit + download .docx/PDF).
  "Make preview, PDF, and document downloads look identical" — plausible from
  code but not independently re-verified tonight beyond what the unit tests cover.
  "Add a Send button that emails the letter" — present (`mark-sent`, pack email routes).
- Stage 2 checklist: "Finalise the onboarding documents and store them in
  SharePoint" — **not built** (see "Not located" above).
  "Make the employee contract dynamic" — **done**, see `onboarding-contract-docx.js`.
- Stage 3: no checklist items recorded in the tracker.

## Disagreement

Tracker stage is `idea`. The evidence shows a largely built, guarded, and tested
feature (118 unit + 59 integration tests passing) — far ahead of `idea`. The
evidence is held back from `proven` by two things only: the admin journey board
has never been exercised by an E2E spec or a `docs/qa/BROWSER_QA_RESULTS.md`
entry (only the employee-side onboarding wizard has a browser QA row), and the
SharePoint storage piece from Stage 2 doesn't exist in code at all.
