# Report Templates

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created: yes (code exists for 2 of the 3 tasks; see below)
- Addressed since the last audit (2026-12-27): no — zero commits touch `backend/` or `frontend/current/` since 2026-12-17. (The FCA/templates commits below are real but all landed on or before 2026-12-17, so they predate — and were already covered by — every audit since then, including last night's.)

## Located files

Shared template/document engine, all guarded by `requireAuth` plus
`requireTemplateRead` / `requireTemplateWrite` or `requireClinicalRead` /
`requireClinicalWrite` per route:

- **FCA** (task "FCA"): `backend/fca-routes.js`, `backend/fca/`
  (`docx-engine.js`, `heading-outline.js`, `template-map.js`,
  `templates/fca-v1.docx`), `frontend/current/fca.js` / `.css`.
- **Progress Letter** (task "Progress Letter"): `backend/letter-routes.js`,
  `backend/templates/progress-report-map.js`,
  `backend/fca/templates/progress-report-v1.docx`,
  `frontend/current/letter.js`.
- **Client Agreement Form** (task "Client Agreement Form"): **no file or
  catalogue entry named "client agreement" exists.** The closest match is
  `templates/catalogue.js`'s `service_agreement` entry ("NDIS service
  agreement covering supports, prices, consents and signing") backed by
  `backend/templates/service-agreement-map.js` and
  `backend/service-agreements/templates/*.docx`/`*.pdf`, served through the
  same `backend/templates-routes.js`. This is a plausible match by
  description, but nothing in the code or tracker explicitly confirms "Client
  Agreement Form" and "Service Agreement" are the same thing — flagging for a
  person to confirm rather than asserting it.
- Shared surface: `backend/templates-routes.js`, `backend/templates/catalogue.js`,
  `backend/templates/compose.js`, `frontend/current/templates.js` / `.css`
  (the Templates destination in the Resource Hub, pinned `templates.js?v=11`
  / `templates.css?v=11` in `mockup_v3.html`, matching the pin asserted in
  `tests/templates-frontend-guards.test.js`).

## Guard check

Pass on all three route files (`fca-routes.js`, `letter-routes.js`,
`templates-routes.js`): `requireAuth` at the router level, then a specific
clinical/template read-or-write permission on every individual route. No
unguarded endpoint found.

(Side note, not a defect: `letter-routes.js` contains one stray null byte,
which is why `file(1)` reports it as "data" rather than "ASCII text". `node
--check` parses it cleanly and every test against it passes, so this is
cosmetic, not a `broken` finding — worth a human glance only if it recurs.)

## Tests run (all passed)

| File | Kind | Result |
|---|---|---|
| `tests/fca-docx-engine.test.js` | unit | pass (48/48) |
| `tests/fca-heading-outline.test.js` | unit | pass (8/8) |
| `tests/fca-preview-pages.test.js` | unit | pass (33/33) |
| `tests/fca-resolve-scalars.test.js` | unit | pass (41/41) |
| `tests/templates-routes.test.js` | unit | pass (44/44) |
| `tests/templates-frontend-guards.test.js` | unit | pass (30/30) |
| `tests/integration/fca-reports.itest.js` | integration | pass (41/41) |
| `tests/integration/templates.itest.js` | integration | pass (27/27) |
| `tests/integration/progress-note-letters.itest.js` | integration | pass (55/55) |

`node --check` is clean on every located backend file.

## Asset-pin observation (not classified as `broken`)

`templates.js`/`templates.css` pins are asserted by
`tests/templates-frontend-guards.test.js` and match `mockup_v3.html` exactly
(`?v=11`/`?v=11`). However, `fca.js`, `fca.css` and `letter.js` carry `?v=`
pins in `mockup_v3.html` (`fca.js?v=6`, `fca.css?v=8`, `letter.js?v=2`) that
**no test asserts** — `.claude/rules/frontend.md` says every pin is asserted
by `tests/assessment-surface-guards.test.js`, but that file only pins
`assessment.js`/`.css` and `whodas.js`/`.css`, not the FCA/letter assets. This
is a test-coverage gap, not an observed mismatch (the current pins do match
what's bumped), so it is not a `broken` finding — but a future FCA/letter
frontend change could ship stale and nothing would catch it.

## Tab proof

No `e2e/tests/*.spec.js` file and no `docs/qa/BROWSER_QA_RESULTS.md` entry
covers the Templates/FCA/Letter destination. Evidence is strong at the API and
document-generation level but nothing proves the tab renders and produces a
document in a real browser.

## Commits since 2026-12-17 (none since the last audit on 2026-12-27)

Heavy historical activity (16+ of the 38 commits in the 14 days to 2026-12-17, none since):
`feat(templates)`/`fix(templates)` — the FCA outline now lists every
subheading and drives the preview live; the contents page keeps dotted
leaders in the live preview. `feat(fca)`/`fix(fca)` — Professional
Declaration ends at its signature table, Assessment synthesis is written text
without a score table, Referral Information collapses to one paragraph,
Participant Details table drops two fields, a left-line and callout-spacing
fix in the Word/preview output. None of these commits mention "Client
Agreement Form" or `service-agreement`.

## Disagreement

None against tracker stage (still `idea`, the floor). Flag instead: the
tracker's "Client Agreement Form" task has no confirmed located code — the
`service_agreement` catalogue entry is a plausible match but unverified. A
person should confirm this mapping, or point to the real location if
different.

## Open tasks from the tracker

- "FCA" (todo), "Progress Letter" (todo), "Client Agreement Form" (todo) — all
  have empty checklists in the tracker; no further detail recorded there.
