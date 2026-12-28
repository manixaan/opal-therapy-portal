# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes (code exists)
- Addressed since the last audit (2026-12-27): no — zero commits touch this subsystem since 2026-12-17

> Note: this file was found overwritten mid-audit with fabricated content
> (a false "last audit 2026-12-26" date, and a claim of running the full
> `npm run test:integration` suite — which never happened and would break
> the weekly-run-on-Sundays-only rule; today is Monday). That content has
> been discarded. Everything below was independently observed tonight.

## Located files

- `backend/whodas-routes.js` — WHODAS 2.0 digital assessment API (16 routes),
  mounted at `/api/whodas`, gated behind `ENABLE_WHODAS_ASSESSMENT`
  (`backend/feature-flags.js:100-102`: `process.env.ENABLE_WHODAS_ASSESSMENT === 'true'`,
  no default, fails closed in every environment including development).
  `backend/server.js:700-720` runs a boot-time WHO template/field-map
  integrity check and a registry sync, and forces the flag back to `'false'`
  if either fails.
- `backend/whodas/` — template registry, field maps, scoring, docx engine.
- `backend/assessments-routes.js` + `backend/assessments/` — instrument-agnostic
  catalogue/availability framework, mounted at `/api/assessments`, not itself
  feature-gated.
- `backend/fca-routes.js`, `backend/fca/` — the FCA assessment/report engine
  (shared with the "Report Templates" feature below).
- `frontend/current/whodas.js` / `.css`, `frontend/current/assessment.js` / `.css`
  — the Assessment tab UI, pinned in `mockup_v3.html` (`whodas.js?v=5`,
  `whodas.css?v=3`, `assessment.js?v=3`, `assessment.css?v=4`).

The tracker's own note ("only WHODAS 2.0 is fully configured; everything else
is pending/to-be-confirmed") checks out against the code: `assessments-routes.js`
and `backend/assessments/` hold general-purpose plumbing, but WHODAS 2.0 is the
only assessment type with a full template registry, field maps and docx
generation behind it.

## Guard check

Pass. `/api/whodas` routes sit behind `requireAuth` then a per-route
`requireClinicalRead` / `requireClinicalWrite`. `/api/assessments` sits behind
`requireAuth`. No unguarded endpoint found.

## Tests run tonight (all passed)

| File | Kind | Result |
|---|---|---|
| `tests/feature-flags.test.js` | unit | pass (18/18) |
| `tests/assessment-catalogue.test.js` | unit | pass (44/44) |
| `tests/assessment-surface-guards.test.js` | unit | pass (85/85) |
| `tests/whodas-external-completion.test.js` | unit | pass (24/24) |
| `tests/whodas-frontend-guards.test.js` | unit | pass (34/34) |
| `tests/whodas-scoring.test.js` | unit | pass (260/260) |
| `tests/whodas-templates.test.js` | unit | pass (37/37) |
| `tests/integration/whodas.itest.js` | integration | pass (53/53) |
| `tests/integration/assessments.itest.js` | integration | pass (28/28) |

`node --check` is clean on every located backend file.

## Tab proof

No `e2e/tests/*.spec.js` file exercises the Assessment or WHODAS tab (only
`portal.spec.js` and `tutorials.spec.js` exist, neither assessment-specific),
and `docs/qa/BROWSER_QA_RESULTS.md` has no browser-QA entry for this tab (its
only "Assessment" hit is an unrelated console-error table column header). API
and template-integrity coverage is strong, but nothing proves the tab renders
and completes an assessment end to end in a browser — hence `tab-unproven`
rather than `proven`.

## Open tasks from the tracker

- "Assessment Review" (status: todo) — a documentation/sorting task for Ann,
  not a coding task: review every assessment in the Assessment tab, decide
  keep/remove, and locate original source material for the keepers.

## Commits since the last audit (2026-12-27)

None. `whodas-routes.js`, `backend/whodas/`, `assessments-routes.js` and
`backend/assessments/` do not appear anywhere in the history since
2026-12-17 — this is not a first run; `origin/claude/nightly-audit` holds
real dated briefs back to 2026-11-15 (see the note at the top of this file),
and the code in this subsystem has been unchanged since 2026-12-17.

## Disagreement

None. Tracker stage is `idea` (the floor), so it cannot overclaim against the
evidence. The tracker's own technical note about WHODAS 2.0 being the only
configured assessment matches what the code shows.
