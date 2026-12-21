# Report Templates

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** tab-unproven
**Addressed this window:** no — the heavy activity below was on
2026-12-16/17, already covered by the 2026-12-17 audit; zero commits have
touched `backend/`/`frontend/current/` since (develop's HEAD, `b8dbc2e`,
is unchanged across the 2026-12-17 through -20 audits and tonight's (2026-12-21))
**Created (any code exists):** yes

## Located

- Routes: `backend/fca-routes.js` (`/api/fca`), `backend/letter-routes.js` (`/api/letters`), `backend/templates-routes.js` (`/api/templates` — this also serves the Client/Service Agreement Form; see note)
- Data access: `backend/fca/` (`docx-engine.js`, `template-map.js`, `heading-outline.js`, `resolve-scalars.js`, `templates/fca-v1.docx`), `backend/templates/` (`catalogue.js`, `compose.js`, `service-agreement-map.js`, `progress-report-map.js`), `backend/service-agreements/templates/*.docx`
- Frontend: no standalone tab — panels inside the Case Notes tab via
  `#fca-root` (`mockup_v3.html:29034`), `#fca-hub-entry` (5723),
  `#templates-root` (5729, loaded by `templates.js?v=11`); `frontend/current/fca.js`, `frontend/current/templates.js`

## Note — repo map correction

`CLAUDE.md`'s repo map lists `backend/service-agreement-routes.js` for
"Service agreements". No such file exists; the Client Agreement Form /
Service Agreement is actually served through the generic
`backend/templates-routes.js` + `backend/templates/catalogue.js` +
`backend/templates/service-agreement-map.js`. This is a stale repo-map
entry, not a functional defect — worth fixing in `CLAUDE.md` separately
from this audit (which does not edit `backend/`, `frontend/`, or any CLAUDE.md).

## Guard check

Pass. `fca-routes.js` — `router.use('/api/fca', requireAuth)` +
`requireClinicalRead`/`Write` per route; `letter-routes.js` — same pattern
(confirmed with `grep -a` since the file contains non-UTF8 bytes that make
plain `grep`/`file` treat it as binary — `node --check` and `grep -a` both
work cleanly on it; worth a one-line flag as unusual, not broken);
`templates-routes.js` — same pattern, covering the Client/Service Agreement
Form too.

## Tests and results

- `node --check`: clean on all 13 located backend files.
- Unit — `backend/tests/fca-docx-engine.test.js`, `fca-frontend-helpers.test.js`,
  `fca-heading-outline.test.js`, `fca-preview-lifecycle.test.js`,
  `fca-preview-pages.test.js`, `fca-resolve-scalars.test.js`,
  `fca-wizard-behaviour.test.js`, `letter-docx-engine.test.js`,
  `letter-frontend-helpers.test.js`, `letter-template-map.test.js`,
  `templates-appendices.test.js`, `templates-clinical-maps.test.js`,
  `templates-export-boundary.test.js`, `templates-frontend-guards.test.js`,
  `templates-routes.test.js`, `templates-service-agreement-map.test.js`,
  `interview-templates.test.js`: **all pass** (weekly full unit run).
- Integration — `backend/tests/integration/fca-reports.itest.js`,
  `progress-note-letters.itest.js`, `templates.itest.js`: **all pass**
  (weekly full integration run: 108/109 suites passed overall; the one
  failure is unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in any of the 13 located backend files.

## Recency (predates the current change window — see header)

Heavily touched 2026-12-16/17: rewrote `fca/template-map.js`,
`fca/templates/fca-v1.docx` (5 binary revisions), `fca/docx-engine.js`,
added `fca/heading-outline.js` (163 lines), extended `templates-routes.js`
(+160 lines) and `templates/catalogue.js`, and rewrote
`frontend/current/templates.js` (+537/-145) and `frontend/current/fca.js`.
The matching test files (`fca-docx-engine.test.js`, `fca-resolve-scalars.test.js`,
`fca-preview-pages.test.js`, the new `fca-heading-outline.test.js`,
`templates-routes.test.js`, `templates-frontend-guards.test.js`,
`assessment-surface-guards.test.js`, `tests/integration/fca-reports.itest.js`)
were updated in the same commits — the tests tracked the code changes.

## Why `tab-unproven`

`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01) does not cover FCA, Letters,
Templates, Service Agreement, or Assessments at all (its flows A–J cover
login, invite/register, onboarding/profile, Outlook, Calendar shell, Splose
boundaries, Resource Hub, Accounting, Leave/CPD, and direct-URL
permissions). No E2E spec covers this feature either. Given heavy,
well-tested backend coverage but zero browser/E2E proof the
preview/generate/download panel actually renders and works for a user,
this is proven at the API layer but unproven that the panel renders.

## Open tracker tasks

- "FCA", "Progress Letter", "Client Agreement Form" — all `todo`, no
  checklists recorded.

## Disagreement

None.
