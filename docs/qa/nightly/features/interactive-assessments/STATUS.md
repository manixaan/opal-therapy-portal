# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-02): yes (caseload-scoping
  wiring only, not a feature change)
- Created at all (any located code): yes

## Located files

`backend/assessments-routes.js` (catalogue/history/share framework),
`backend/whodas-routes.js` + `backend/whodas/` (template registry,
integrity-checked at boot per `server.js:694-718`), frontend
`frontend/current/whodas.js` (`?v=5`) / `assessment.js` (`?v=3`), roots
`#whodas-root` (`mockup_v3.html:22046`) and `#assessment-root` (`:29046`).

Code confirms the tracker's own claim verbatim: `assessments-routes.js:8`
states "the second implemented instrument needs no new route file" — i.e.
**WHODAS is the only implemented instrument**; the catalogue/history
framework is generic but nothing else is wired in. This is agreement with
the tracker, not a disagreement.

**Important fact not in the tracker:** WHODAS is gated behind
`ENABLE_WHODAS_ASSESSMENT`, which **defaults to `false`**
(`backend/.env.example:230`) — `server.js:651-653` comment says release is
gated on WHO copyright licensing clearance. So even the one "fully set
up" instrument may not be live depending on environment configuration.
Worth surfacing to whoever reviews the assessment tab — a browser check
done with the default config would see nothing.

## Guard check

`whodas-routes.js` and `assessments-routes.js` both use `requireAuth` +
`caseloadBody` + a per-route inline role guard (`requireCatalogue`
[includes `read_only`]/`requireClinicalRead`/`requireClinicalWrite`) —
fully guarded, verified per-route.

## Tests

- Unit: `assessment-catalogue.test.js`, `whodas-{external-completion,
  frontend-guards,scoring,templates}.test.js` — **passed** (part of the
  20-file/1025-test batch shared with Report Templates).
- Integration: `assessments.itest.js`, `whodas.itest.js` — **passed**
  (part of the 5-file/204-test batch shared with Report Templates).
- No E2E spec, no browser-QA entry found specifically for the Assessment
  tab (one unrelated "Assessment" mention exists elsewhere in
  `docs/qa/BROWSER_QA_RESULTS.md`, not a dedicated entry for this tab).

## Open tasks from the tracker

- todo — Assessment Review: "Ann will go through every assessment
  already listed in the Assessment tab. Only WHODAS 2.0 is fully set up
  today; the rest are pending or unconfirmed."

## Commits in the window touching this

Only `feea32e` (caseload scoping) — `assessments-routes.js` (+6),
`whodas-routes.js` (+10).

## Disagreement note

None on scope — the tracker's own description of "only WHODAS is fully
set up" matches the code exactly. Flagging the `ENABLE_WHODAS_ASSESSMENT`
default-off switch as additional context the tracker doesn't currently
record.
