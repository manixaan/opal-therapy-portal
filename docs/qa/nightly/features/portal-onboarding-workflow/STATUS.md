# Portal Onboarding Workflow

Tracker stage: idea · Tracker environment: none · Evidence label: **needs-refinement**
Addressed in change window (2026-11-18 to 2026-12-02): no — no commits touched
any located file in that period.
Created at all: yes — the three-stage journey (offer → documentation →
induction) is built, guarded and unit-tested; one checked sub-part
(SharePoint storage) genuinely does not exist.

## Located

Three-stage journey, mounted as `onboarding-journey-routes.js` (comment:
"offer → documentation → induction"), frontend `frontend/current/onboarding-journey.js`
(stepper: Letter of Offer / Onboarding Documentation / Internal Induction).

- **Stage 1 — Letter of Offer.** `onboarding-offer-letter.js` (terms),
  `onboarding-offer-docx.js` (the one master .docx, filled from terms),
  `onboarding-offer-pdf.js` ("the PDF, from the same .docx the employee is
  sent" — PDF is rendered by reading the docx bytes, not a second template,
  so preview/download/PDF cannot disagree by construction). The frontend
  already has `openRecordLetterEditor()` (wording edit), an inline
  `#oj-letter-preview` live preview host, Download (.docx)/Download (PDF)
  buttons, and `createDraft()` → "Create the Outlook draft with the letter
  attached" (the Owner still presses Send in Outlook; this is a deliberate
  design choice per the code comment "Nothing is sent... the Owner reads it
  and presses Send there", not a missing feature).
- **Stage 2 — Documentation.** `onboarding-defaults-routes.js` +
  `onboarding-package-docs-routes.js` (default document categories, edited
  from the "Edit onboarding" tab in `onboarding-journey.js`, `drawDefaults`/
  `defaultsTable` — preview/replace/remove buttons per document, grouped by
  section). Employee contract: `onboarding-contract-docx.js` — already reads
  "the offer terms the Owner entered in Stage 1... so the letter and the
  contract can never disagree" and fills remuneration, dates, award,
  signatory, etc. dynamically via `OPAL_COE_*` Word content controls.
  **SharePoint:** searched the whole repo (`grep -rli "sharepoint\|graph.microsoft"`)
  — every hit is either Outlook/Graph mail-and-calendar code
  (`graph-mail.js`, `graph-identity.js`, `outlook-oauth.js`, `routes.js`) or
  a "SharePoint-style" folder-browsing UI comment in the unrelated Resource
  Library (`resource-library-routes.js`, `frontend/current/resourcelibrary.js`).
  No SharePoint document-upload integration exists anywhere — confirmed, not
  assumed.
- **Stage 3 — Internal Induction.** A pointer, not a fourth learning engine:
  `onboarding-learning-bridge.js` assigns the existing Learning workflow (see
  the `inductions` feature folder) when the onboarding record is released,
  or tracks an external-course certificate upload. No dedicated route file —
  guards live in the callers (`onboarding-journey-routes.js`).

## Guard check

Every route guarded: `router.use('/api/onboarding/journey', requireAuth)`
plus `requirePermission('onboarding.view'|'onboarding.assign'|'onboarding.review'|'onboarding.activate')`
per route; `onboarding-defaults-routes.js` adds `onboarding.manage_packages`
for template edits. No unguarded endpoint found.

## Tests run tonight

- `npx jest tests/onboarding-journey.test.js tests/onboarding-journey-frontend-guards.test.js
  tests/onboarding-offer-docx.test.js tests/onboarding-offer-pdf.test.js
  tests/onboarding-offer-template.test.js tests/onboarding-pack.test.js
  tests/onboarding-workflow-guards.test.js tests/onboarding-contract-docx.test.js
  tests/onboarding-frontend-guards.test.js` → **248 passed, 0 failed** (9 suites).
- No unit test file exists for `onboarding-defaults-routes.js`,
  `onboarding-package-docs-routes.js` or `onboarding-learning-bridge.js`
  specifically — covered only at the integration level
  (`onboarding-defaults.itest.js`, `onboarding-workflow.itest.js`).
- Integration: attempted but **inconclusive** — the shared
  `therapy_scheduler_audit_test` database was being concurrently
  truncated/reseeded by another session during this run (same symptom
  recorded tonight in the `inductions` and `professional-development`
  folders). No reliable integration result obtained; not attributed to this
  code.

## Open tasks from the tracker

- Stage 1 — todo. Checklist marks "editable preview", "preview/PDF/doc
  identical", "Send-by-email button" and "end-to-end testing" as not done.
- Stage 2 — todo. Checklist marks SharePoint storage, the Stage1→2 flow/
  button check, UI simplification, and the dynamic contract as not done.
- Stage 3 — todo, no notes recorded.

## Commits in window

None.

## Disagreement with tracker

Yes, and it is uneven across the one card's sub-parts:
- Stage 1's "editable preview" and "preview/PDF/doc identical" are
  substantially already true (one master .docx, PDF read from the same
  bytes, a wording editor with an inline preview) even though the checklist
  says not done.
- Stage 2's "making the contract dynamic" is also already true
  (`onboarding-contract-docx.js` auto-fills from the Letter of Offer) even
  though the checklist says not done.
- Stage 2's SharePoint storage is confirmed to not exist at all, matching
  the tracker's own suspicion — this is the one sub-part where the tracker
  is accurate about what is missing.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.
