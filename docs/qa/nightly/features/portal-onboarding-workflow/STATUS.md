# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes
- Addressed this window (since 2026-12-10, the last real audit — develop has not moved): no

## Located files

- Routes: `backend/onboarding-journey-routes.js` (Letter of Offer preview/download/
  download.pdf/email/send/mark-sent/signed/verify/decline/withdraw/skip, dynamic
  contract generation), `backend/onboarding-pack-routes.js`, and the other
  `backend/onboarding-*-routes.js` files (workflow, defaults, returns, payroll,
  assignment, library, employee)
- Generation: `backend/onboarding-offer-docx.js`, `backend/scripts/build-contract-template.js`
  (the dynamic employee contract reads the offer's own values — remuneration,
  classification, award — rather than being hand-typed)
- Frontend: `frontend/current/onboarding.js`, Onboarding tab in `mockup_v3.html`
- Tests: 6 unit files (`onboarding-offer-docx`, `-offer-pdf`, `-offer-template`,
  `-contract-docx`, `-journey`, `-workflow-guards`) + `tests/integration/onboarding-journey.itest.js`

## Guard check

Every `/api/onboarding/journey/...` route located sits behind
`requirePermission('onboarding.assign')` (writes) or `requirePermission('onboarding.view')`
(reads) — no unguarded endpoint found.

## Tests run

- Unit: `tests/onboarding-offer-docx.test.js`, `tests/onboarding-offer-pdf.test.js`,
  `tests/onboarding-offer-template.test.js`, `tests/onboarding-contract-docx.test.js`,
  `tests/onboarding-journey.test.js`, `tests/onboarding-workflow-guards.test.js` — **136/136 pass**
- Integration: `tests/integration/onboarding-journey.itest.js` (`DB_NAME=therapy_scheduler_audit2_test`) — **33/33 pass**
- Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row C covers the employee-facing
  onboarding/profile chain (login → `/onboarding` → setup card), not the admin
  journey board where offers/contracts are managed.

## Open tasks from the tracker

- Stage 1 (Letter of Offer) — `todo`. Fully built and tested server-side; the
  tracker's own checklist for this stage (editable preview, identical
  preview/PDF/doc rendering, send-by-email) is already satisfied in code.
- Stage 2 (SharePoint storage, Edit Onboarding categories, dynamic contract) —
  `todo`. The dynamic employee contract piece is built and tested. **No real
  SharePoint API integration was found** — only a CSP allowlist entry for
  embedding `*.sharepoint.com` links (`backend/outlook-embed.js`) and a
  stylistic comment elsewhere, no actual write-path into SharePoint.
- Stage 3 — `todo`, no explanation recorded in the tracker; cannot be assessed.

## Commits in the window

Zero. `origin/develop` HEAD (`5bcac10`) is byte-identical to the commit the
2026-12-10 audit examined. (`9781691`, the onboarding-email signature
commit found by tonight's incorrect 14-day lookback, landed before that
commit and is already covered by earlier briefs on
`origin/claude/nightly-audit`.)

## Disagreement

The tracker stage is `idea` and every task is `todo`, but Stage 1 (Letter of
Offer) and the dynamic-contract part of Stage 2 are fully built, guarded and
tested — the tracker undersells that part significantly. This is a
verification gap more than a build gap: the real work left is confirming
the SharePoint-storage intent (nothing calls a SharePoint API today), a
current browser check of the admin journey board (where a person manages
offers/contracts — never checked), and getting Stage 3's scope written
down. Labelled `tab-unproven` rather than `needs-refinement` because the
code for what the tracker actually describes (Letter of Offer, dynamic
contract) is complete and tested; what remains is proof, a decision, and
an undefined third stage, not missing implementation.
