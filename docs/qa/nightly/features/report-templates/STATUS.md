# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes (code exists for 2 of the 3 tasks; see below)
- Addressed since the last audit (2026-12-30): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17

## Located files

Shared template/document engine, guarded by `requireAuth` plus `requireTemplateRead` /
`requireTemplateWrite` or `requireClinicalRead` / `requireClinicalWrite` per route:

- **FCA** (task "FCA"): `backend/fca-routes.js`, `backend/fca/` (`docx-engine.js`, `heading-outline.js`, `template-map.js`, `templates/fca-v1.docx`), `frontend/current/fca.js` / `.css`.
- **Progress Letter** (task "Progress Letter"): `backend/letter-routes.js`, `backend/templates/progress-report-map.js`, `backend/fca/templates/progress-report-v1.docx`, `frontend/current/letter.js`.
- **Client Agreement Form** (task "Client Agreement Form"): no file or catalogue entry named "client agreement" exists. Closest match is `templates/catalogue.js`'s `service_agreement` entry, backed by `backend/templates/service-agreement-map.js` and `backend/service-agreements/templates/*.docx`/`*.pdf`. A plausible match by description, unconfirmed.
- Shared surface: `backend/templates-routes.js`, `backend/templates/catalogue.js`, `backend/templates/compose.js`, `frontend/current/templates.js` / `.css` (pinned `templates.js?v=11` / `templates.css?v=11`, matching `tests/templates-frontend-guards.test.js`).

## Guard check

Pass on all three route files: `requireAuth` at the router level, then a specific clinical/template read-or-write permission on every route. No unguarded endpoint found.

## Tests run tonight (re-run fresh, 2027-01-01, all passed)

| File | Kind | Result |
|---|---|---|
| `tests/fca-docx-engine.test.js` | unit | pass (part of 204/204 group run) |
| `tests/fca-heading-outline.test.js` | unit | pass |
| `tests/fca-preview-pages.test.js` | unit | pass |
| `tests/fca-resolve-scalars.test.js` | unit | pass |
| `tests/templates-routes.test.js` | unit | pass |
| `tests/templates-frontend-guards.test.js` | unit | pass |
| `tests/integration/fca-reports.itest.js` | integration | pass (41/41) |
| `tests/integration/templates.itest.js` | integration | pass (27/27) |
| `tests/integration/progress-note-letters.itest.js` | integration | pass (55/55) |

Unit group: 6 suites / 204 tests passed. Integration group: 3 suites / 123 tests passed (run as part of tonight's combined 15-suite/382-test batch). `node --check` clean on every located backend file.

## Tab proof

No `e2e/tests/*.spec.js` file and no `docs/qa/BROWSER_QA_RESULTS.md` entry covers the Templates/FCA/Letter destination.

## Commits since 2026-12-17 (none since the last audit on 2026-12-30)

None.

## Disagreement

None against tracker stage (still `idea`, the floor). Flag instead: the tracker's "Client Agreement Form" task has no confirmed located code — the `service_agreement` catalogue entry is a plausible match but unverified.

## Open tasks from the tracker

- "FCA" (todo), "Progress Letter" (todo), "Client Agreement Form" (todo) — all have empty checklists in the tracker.
