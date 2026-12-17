# Interactive Assessments

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes

## Located files

`backend/assessments-routes.js` (catalogue/history/share framework),
`backend/whodas-routes.js` + `backend/whodas/` (template registry,
integrity-checked at boot per `server.js`), frontend
`frontend/current/whodas.js` / `assessment.js`, roots `#whodas-root` /
`#assessment-root`.

Code confirms the tracker's own claim verbatim: `assessments-routes.js`
states the second implemented instrument needs no new route file — i.e.
**WHODAS is the only implemented instrument**; the catalogue/history
framework is generic but nothing else is wired in.

**Important fact not in the tracker:** WHODAS is gated behind
`ENABLE_WHODAS_ASSESSMENT`, which **defaults to `false`**
(`backend/.env.example`) — release is gated on WHO copyright licensing
clearance. A browser check done with the default config would see
nothing.

## Guard check

`whodas-routes.js` and `assessments-routes.js` both use `requireAuth` +
`caseloadBody` + a per-route inline role guard (`requireCatalogue`
[includes `read_only`]/`requireClinicalRead`/`requireClinicalWrite`) —
fully guarded.

## Tests (re-run tonight)

- Unit: `assessment-catalogue.test.js`, `whodas-{external-completion,
  frontend-guards,scoring,templates}.test.js` — **passed** (ran together
  with the 20 Report Templates unit files: 21 suites, 1043 tests, all
  passed).
- Integration: `assessments.itest.js`, `whodas.itest.js` — **passed**
  (ran together with the 5-file Report Templates integration batch: 5
  suites, 204 tests, all passed).
- No E2E spec, no browser-QA entry found specifically for the Assessment
  tab.

## Open tasks from the tracker

- todo — Assessment Review: review every assessment in the tab; only
  WHODAS 2.0 is fully set up today.

## Commits in the window touching this

None — `assessments-routes.js`, `whodas-routes.js` do not appear in the
1-day change list since 2026-12-16.

## Disagreement note

None on scope — the tracker's own description matches the code exactly.
Flagging the `ENABLE_WHODAS_ASSESSMENT` default-off switch as additional
context the tracker doesn't currently record.
