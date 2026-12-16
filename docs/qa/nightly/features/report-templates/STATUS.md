# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-02): yes (caseload-scoping
  wiring only, not a feature change — see commits below)
- Created at all (any located code): yes

## Located files

- FCA → `backend/fca-routes.js` + `backend/fca/` + `frontend/current/fca.js`
  (`?v=5`, `mockup_v3.html:182`), root `#fca-root` (`:29034`).
- Progress Letter → `backend/letter-routes.js` + `frontend/current/letter.js`
  (`?v=2`, `:183`). Same composition machinery as FCA per its own header
  comment; own-only drafts, no external AI.
- Client Agreement Form → **no dedicated `service-agreement-routes.js` or
  `service-agreement-sign.html` exist**, despite `CLAUDE.md`'s repo map
  listing them — the real implementation folds service agreements into a
  generic `backend/templates-routes.js` + `backend/templates/catalogue.js`
  framework instead (catalogue entries: `service_agreement`,
  `support_letter`, `progress_report`). Frontend `frontend/current/templates.js`
  (`?v=10`, `:186`). `CLAUDE.md`'s repo map is stale on this point — worth
  a correction next time someone edits it.

## Guard check

All four route files (`fca-routes.js`, `letter-routes.js`,
`templates-routes.js`) are fully guarded: `router.use(requireAuth)` +
`caseloadBody` (org/caseload scoping) + a per-route inline role guard
(`requireClinicalRead`/`requireClinicalWrite`/`requireTemplateRead`/
`requireTemplateWrite`) on every single route — verified line-by-line.
`read_only`/`owner`/`admin` are exempt from caseload scoping but still
pass the per-route clinical-role check, so writes stay restricted to
clinical roles. Proper permission middleware, just named inline rather
than imported from `permissions.js` — not a guard gap.

## Tests

- Unit (20 files): **1025 passed, 1025 total** — `fca-{docx-engine,
  frontend-helpers,preview-lifecycle,preview-pages,resolve-scalars,
  wizard-behaviour}.test.js`, `letter-{docx-engine,frontend-helpers,
  template-map}.test.js`, `templates-{appendices,clinical-maps,
  export-boundary,frontend-guards,routes,service-agreement-map}.test.js`,
  plus the assessment/whodas files reported under Interactive Assessments.
- Integration: **passed** — `fca-reports.itest.js`,
  `progress-note-letters.itest.js`, `templates.itest.js` (part of a
  5-file/204-test batch).
- No E2E spec. No `docs/qa/BROWSER_QA_RESULTS.md` entry for FCA/letters/
  templates.

## Open tasks from the tracker

- todo — FCA (no explanation recorded)
- todo — Progress Letter (no explanation recorded)
- todo — Client Agreement Form (no explanation recorded)

## Commits in the window touching this

Only `feea32e feat(timesheets,caseload): contractor timesheets,
Contractor/Full time switch, therapist caseload scoping` touched these
route files (6-10 line diffs each) — the caseload-scoping middleware
wiring, not a feature change.

## Disagreement note

Reverse disagreement: all three tasks already have real, guarded, heavily
tested code (1025 unit + a chunk of 204 integration tests). What's
missing is a browser or E2E proof that generating an FCA report, a
Progress Letter, or a Client Agreement Form actually works end to end —
exactly what the tracker's own next_action for this card already asks
for (generate a Progress Letter and a Client Agreement Form for a test
client). Also worth flagging: the "Client Agreement Form" task name
doesn't map to a file named anything like that — it maps to
`templates-routes.js`'s `service_agreement` catalogue entry, which may
confuse whoever picks this up next.
