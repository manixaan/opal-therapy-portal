# Report Templates

- Tracker stage: idea | Tracker environment: none
- Evidence label: **tab-unproven**
- Created (code exists): yes
- Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
  audit — **zero commits**, nothing has landed on `develop` overnight): no
- Disagreement: none (tracker stage is "idea", the lowest stage, so it cannot overstate the evidence; the evidence is in fact far ahead of the stage)

## Located files
- FCA: `backend/fca-routes.js` (mounted `/api/fca`) + `backend/fca/` (docx engine, data layers, letter/template maps, document ids).
- Progress Letter: `backend/letter-routes.js` (mounted `/api/letters`) — `LETTER_DOCUMENT_TYPE = 'progress_note_letter'`.
- Client Agreement Form: no file or route is named "client agreement" or "agreement form" anywhere in the repo. The closest and most plausible match is the generic document composer `backend/templates-routes.js` (mounted `/api/templates`) + `backend/templates/catalogue.js`, whose catalogue includes a `service_agreement` ("Service Agreement") document type alongside `support_letter`, `progress_report`, `progress_note` and `fca`. This is an inference, not a confirmed mapping — the tracker task itself never names "Service Agreement", so a person still needs to confirm this.
- Frontend: `frontend/current/fca.js`, `frontend/current/letter.js`, `frontend/current/templates.js`, all rendered as wizard overlays from inside the Case Notes tab's client panel (`mockup_v3.html` ~line 5720-5726, ~29025-29030). No standalone "Report Templates" tab exists.

## Tests run tonight
- Unit (all pass, 15 files / 626 tests): `fca-docx-engine`, `fca-frontend-helpers`, `fca-preview-lifecycle`, `fca-preview-pages`, `fca-resolve-scalars`, `fca-wizard-behaviour`, `letter-docx-engine`, `letter-frontend-helpers`, `letter-template-map`, `templates-appendices`, `templates-clinical-maps`, `templates-export-boundary`, `templates-frontend-guards`, `templates-routes`, `templates-service-agreement-map`.
- Integration (pass, 3 files / 123 tests): `tests/integration/fca-reports.itest.js`, `tests/integration/progress-note-letters.itest.js`, `tests/integration/templates.itest.js`, DB `therapy_scheduler_audit_a`. (Expected `WARN ... splose client list unavailable {"error":"splose down"}` lines are the tests correctly handling no Splose access in this sandbox, not failures.)
- E2E: none found.
- Browser QA: no entry in `docs/qa/BROWSER_QA_RESULTS.md` for FCA, the Progress Letter, Templates, or a Service/Client Agreement.

## Guard check
Every located route sits behind `requireAuth` plus `requireClinicalRead`/`requireClinicalWrite` (fca, letters) or `requireTemplateRead`/`requireTemplateWrite` (templates — the header comment confirms these reuse the same clinical read/write split and client-access rules as FCA, admin excluded outright). No unguarded endpoint found. No TODO/FIXME in any of the three route files.

## Open tracker tasks
- "FCA", "Progress Letter", "Client Agreement Form" — all `todo`, all with no description beyond the title; nothing further to compare against.

## Recency
Zero commits in the real window — `origin/develop` HEAD is still `5bcac10`,
identical to what the 2026-12-09 audit already examined. No file above has
changed since that audit; the `feea32e` caseload-scoping commit noted on a
previous night still predates this window.

## Continuity note
Unchanged from the 2026-12-09 audit in substance and in every test result.
No regression, no new finding. The Client Agreement Form mapping remains
unconfirmed by a person.
