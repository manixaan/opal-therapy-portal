# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed this window (since 2026-12-01): only tangentially
- Created (any code located): yes

## Located files

- **FCA**: `backend/fca-routes.js` — same code as the Interactive
  Assessments feature; `requireAuth` + `caseloadBody`. Already verified
  there (741 unit + 122 integration tests pass).
- **Progress Letter**: `backend/letter-routes.js` (`requireAuth` +
  `caseloadBody` on `/api/letters`), `frontend/current/letter.js/.css`
- **Client Agreement Form**: `backend/templates-routes.js` (`requireAuth` +
  `caseloadBody` on `/api/templates`), `backend/templates/service-agreement-map.js`,
  static templates under `backend/service-agreements/templates/*.docx`/`.pdf`,
  `frontend/current/templates.js/.css`

**Documentation note:** `CLAUDE.md`'s repository map lists
`backend/service-agreement-routes.js`, and `frontend.md` lists a standalone
`service-agreement-sign.html` page, under "Service agreements" — **neither
file currently exists**. The actual capability lives inside the generic
`templates-routes.js` / `service-agreement-map.js` system instead. Worth a
documentation fix, not a product defect.

## Tests

- Unit (9 suites, 369 tests, all pass): `letter-docx-engine`,
  `letter-frontend-helpers`, `letter-template-map`, `templates-appendices`,
  `templates-clinical-maps`, `templates-export-boundary`,
  `templates-frontend-guards`, `templates-routes`,
  `templates-service-agreement-map`
- Integration (2 suites, 82 tests, all pass): `progress-note-letters`,
  `templates`

## Open tasks from the tracker

- FCA — todo
- Progress Letter — todo
- Client Agreement Form — todo

(All three task descriptions are empty in the tracker.)

## Commits in the window touching this feature

One tangential commit (`feea32e`, caseload scoping); the core letter/
templates files were not otherwise touched.

## Disagreement

Tracker tasks are empty, stage `idea`; code shows a mature, well-tested
generic templates engine covering all three. Tracker is far behind on
build status, but matches on the missing verification — nobody has proven
any of these three render correctly for a real user.

## Browser/E2E evidence

None. No `docs/qa/BROWSER_QA_RESULTS.md` entry for Progress Letter, Client
Agreement Form, or the Templates tab. No e2e spec.
