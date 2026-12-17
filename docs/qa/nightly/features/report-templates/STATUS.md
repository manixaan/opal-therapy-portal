# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes

## Located files

- FCA → `backend/fca-routes.js` + `backend/fca/` + `frontend/current/fca.js`.
- Progress Letter → `backend/letter-routes.js` + `frontend/current/letter.js`.
  Same composition machinery as FCA; own-only drafts, no external AI.
- Client Agreement Form → **no dedicated `service-agreement-routes.js` or
  `service-agreement-sign.html` exist**, despite `CLAUDE.md`'s repo map
  listing them — the real implementation folds service agreements into a
  generic `backend/templates-routes.js` + `backend/templates/catalogue.js`
  framework instead (catalogue entries: `service_agreement`,
  `support_letter`, `progress_report`). Frontend `frontend/current/templates.js`.
  `CLAUDE.md`'s repo map is stale on this point.

## Guard check

All route files (`fca-routes.js`, `letter-routes.js`,
`templates-routes.js`) are guarded: `router.use(requireAuth)` +
`caseloadBody` (org/caseload scoping) + a per-route inline role guard
(`requireClinicalRead`/`requireClinicalWrite`/`requireTemplateRead`/
`requireTemplateWrite`) on every route. `read_only`/`owner`/`admin` are
exempt from caseload scoping but still pass the per-route clinical-role
check, so writes stay restricted to clinical roles.

## Tests (re-run tonight)

- Unit (20 files): **passed** — `fca-{docx-engine,frontend-helpers,
  heading-outline,preview-lifecycle,preview-pages,resolve-scalars,
  wizard-behaviour}.test.js`, `letter-{docx-engine,frontend-helpers,
  template-map}.test.js`, `templates-{appendices,clinical-maps,
  export-boundary,frontend-guards,routes,service-agreement-map}.test.js`,
  plus the assessment/whodas files (shared with Interactive Assessments)
  — 21 suites, 1043 tests, all passed.
- Integration: **passed** — `fca-reports.itest.js`,
  `progress-note-letters.itest.js`, `templates.itest.js` (ran together
  with `assessments.itest.js`/`whodas.itest.js`: 5 suites, 204 tests, all
  passed).
- No E2E spec. No `docs/qa/BROWSER_QA_RESULTS.md` entry for FCA/letters/
  templates.

## Open tasks from the tracker

- todo — FCA (no explanation recorded)
- todo — Progress Letter (no explanation recorded)
- todo — Client Agreement Form (no explanation recorded)

## Commits in the window touching this

None of `fca-routes.js`, `letter-routes.js`, `templates-routes.js`
appear in the 1-day change list since 2026-12-16.

## Disagreement note

Reverse disagreement: all three tasks already have real, guarded,
heavily tested code (1043 unit + 204 integration tests this run). What's
missing is a browser or E2E proof that generating an FCA report, a
Progress Letter, or a Client Agreement Form actually works end to end.
Also worth flagging: the "Client Agreement Form" task name doesn't map
to a file named anything like that — it maps to `templates-routes.js`'s
`service_agreement` catalogue entry, which may confuse whoever picks
this up next.
