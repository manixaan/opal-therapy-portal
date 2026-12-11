# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **needs-refinement**
- Created: yes
- Addressed this window (since 2026-11-27): touched incidentally, see commit below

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

- Stage 1 (Letter of Offer) — `todo`. Fully built and tested server-side.
- Stage 2 (SharePoint storage, Edit Onboarding categories, dynamic contract) —
  `todo`. The dynamic employee contract piece is built and tested. **No real
  SharePoint API integration was found** — only a CSP allowlist entry for
  embedding `*.sharepoint.com` links (`backend/outlook-embed.js`) and a
  stylistic comment elsewhere, no actual write-path into SharePoint.
- Stage 3 — `todo`, no explanation recorded in the tracker; cannot be assessed.

## Commits in the window that touched it

- `9781691` feat(onboarding): professional applicant emails — Admin Team signature +
  logo, preview before sending, name guard (touches onboarding email, not the
  Letter of Offer / contract routes directly)

## Disagreement

The tracker stage is `idea` and every task is `todo`, but Stage 1 (Letter of
Offer) and the dynamic-contract part of Stage 2 are fully built, guarded and
tested — the tracker undersells that part. The genuine gaps that keep this at
`needs-refinement` rather than `proven`: no SharePoint write-path was found, the
admin journey board (where a person manages offers/contracts) has no browser QA
entry, and Stage 3 has no recorded scope to check against.
