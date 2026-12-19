Feature: Report Templates
Tracker stage: idea · Tracker environment: none
Evidence label: tab-unproven
Addressed in change window (since last audit, 2026-12-18): no — 0 commits
since then; develop unchanged. (The heavy FCA/templates restructuring
mentioned below all predates 2026-12-17 and was already covered by that
night's audit.)
Created (any located code): yes — extensively

## Located files
- `backend/fca-routes.js` — FCA (Functional Capacity Assessment): client
  profile, drafts CRUD, `preview.docx`, `generate`, document download,
  presets.
- `backend/templates-routes.js` + `backend/templates/catalogue.js` — a
  5-template catalogue (`progress_report`, `service_agreement`,
  `support_letter`, `progress_note`, plus an `fca` entry). "Progress
  Letter" most likely maps to `progress_report`; "Client Agreement Form"
  most likely maps to `service_agreement` — the tracker's wording doesn't
  match the catalogue's names exactly, worth checking with the team.
- `backend/letter-routes.js` — a separate legacy/offer-letter subsystem
  (draft/generate/download/contacts). No obvious "Client Agreement Form"
  route here either.
- Frontend: `frontend/current/templates.js` (1966 lines) and
  `frontend/current/fca.js` (3007 lines) — both render a live preview
  (debounced ~250ms) plus explicit "Download Word document"/"Download PDF"
  buttons; nothing auto-downloads. No literal "TEMPLATES"/"FCA" tab banner
  text, only nav IDs (`fca-hub-entry`, `templates-root`).

## Guard check
`fca-routes.js`: `router.use('/api/fca', requireAuth)` plus
`requireClinicalRead`/`requireClinicalWrite` on all 15 routes.
`templates-routes.js`: `router.use('/api/templates', requireAuth)` plus
`requireTemplateRead`/`requireTemplateWrite` on all 14 routes.
`letter-routes.js`: `router.use('/api/letters', requireAuth)` plus
`requireClinicalRead`/`requireClinicalWrite` on all 10 routes. No unguarded
routes in any of the three files. No TODO/FIXME. (Note: `letter-routes.js`
contains embedded NUL bytes that make it read as binary to `grep` — still
valid JS; worth a look in case it's an encoding artefact from a past edit.)

## Tests and results
Unit — ran tonight, **all pass**: `fca-docx-engine.test.js`, `fca-frontend-
helpers.test.js`, `fca-heading-outline.test.js`, `fca-preview-
lifecycle.test.js`, `fca-preview-pages.test.js`, `fca-resolve-
scalars.test.js`, `fca-wizard-behaviour.test.js`, `letter-docx-
engine.test.js`, `letter-frontend-helpers.test.js`, `letter-template-
map.test.js`, `templates-appendices.test.js`, `templates-clinical-
maps.test.js`, `templates-export-boundary.test.js`, `templates-frontend-
guards.test.js`, `templates-routes.test.js`, `templates-service-
agreement-map.test.js` — 16 suites, 644 tests, 0 failures.

Integration — ran tonight, **all pass**: `fca-reports.itest.js`,
`progress-note-letters.itest.js`, `templates.itest.js` — 3 suites, 123
tests, 0 failures (CRITICAL-risk: clinical report content).

**Key finding**: zero matches for "FCA", "Progress Letter", "Client
Agreement Form", or "Templates" in either E2E spec or in
`docs/qa/BROWSER_QA_RESULTS.md`. No human has logged a browser walkthrough
generating any of these three documents — only automated tests exist.

## Open tasks from tracker
- "FCA" (todo), "Progress Letter" (todo), "Client Agreement Form" (todo) —
  no further detail recorded on any of the three.

## Commits in this window
None since the last audit (2026-12-18). There *was* very active recent
history before that — `backend/fca/docx-engine.js`, `heading-
outline.js`, `template-map.js`, `resolve-scalars.js`, `templates/fca-
v1.docx`, `backend/templates-routes.js`, `backend/templates/
catalogue.js`, `compose.js`, `progress-report-map.js`, `frontend/
current/templates.js`, `templates.css`, `fca.js`, `fca.css`, restructuring
FCA report sections (Referral Information, Participant Details,
Professional Declaration, Assessment synthesis) and building a live FCA
heading outline that drives the preview — but all of it predates
2026-12-17 and was already reflected in that night's audit.

## Disagreement
None against the tracker's stage (it already correctly says `idea`/no
browser proof yet). This card's next_action (generate all three documents
for a test client in a browser) remains the single most valuable thing a
person could do on it — unchanged from last night's assessment, since the
code hasn't changed either.
