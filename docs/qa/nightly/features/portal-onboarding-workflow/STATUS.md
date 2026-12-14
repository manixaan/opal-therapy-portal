# Portal Onboarding Workflow

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Created (any located code): yes
- Addressed since last audit: **no** — the last audit ran 2026-12-13 at
  commit `5bcac10` on `develop`; `origin/develop`'s tip is still `5bcac10`
  tonight (confirmed: `git log 5bcac10..origin/develop -- backend
  frontend/current` is empty). Zero commits have landed since then — this is
  a re-verification of unchanged code, not new work.
- Matches 2026-12-13's label: **yes, unchanged** (independently re-derived,
  not copied)

## Correction to this audit's own first pass

An earlier pass tonight misread `backend/onboarding-contract-docx.js` as
still a static template (a case-sensitive grep for `remuneration` missed
the `REMUNERATION` tag) and classified this feature `needs-refinement`.
Re-checked directly: the file's `TAGS` list includes `OPAL_COE_REMUNERATION`,
and `buildScalars()` sets it from `loo.OPAL_LOO_REMUNERATION` — the Letter
of Offer's own computed value. `tests/onboarding-contract-docx.test.js`
asserts this directly ("says the same as the Letter of Offer":
`expect(c.OPAL_COE_REMUNERATION).toBe(l.OPAL_LOO_REMUNERATION)`), and that
test passes. The "make the employee contract dynamic" checklist item is
**done**, not open. Label corrected to `tab-unproven` below.

## Located files

- Routes: `backend/onboarding-journey-routes.js`, `backend/onboarding-pack-routes.js`
  (mounted under `/api/onboarding*` in `backend/server.js:582-599`)
- Letter of Offer: `backend/onboarding-offer-docx.js`, `onboarding-offer-template.js`,
  `onboarding-offer-pdf.js`, `onboarding-offer-letter.js`, `onboarding-offer-email.js`
- Dynamic employee contract: `backend/onboarding-contract-docx.js` (reads
  the Letter of Offer's own computed remuneration — see above)
- Journey/admin board: `frontend/current/onboarding-journey.js` (preview,
  edit, download .docx/PDF, mark-sent, per-item upload/replace via `DocPreview`)
- Employee-side wizard: `frontend/current/onboarding.js`
- Tab banner: `<!-- ============ ONBOARDING TAB ============ -->`,
  `frontend/current/mockup_v3.html:4675`

## Not located

- **SharePoint write-path.** No `SharePoint`/`sharepoint` string anywhere
  under `backend/onboarding-*.js` (the only backend hits are unrelated:
  Resource Hub library routes, the Outlook embed helper). Stage 2's
  "finalise the onboarding documents and store them in SharePoint"
  checklist item has no corresponding code — documents are stored and
  served from the portal only.

## Guard check

Every located route sits behind `requireAuth`, applied across the whole
`/api/onboarding*` prefix per the mounting comments in `server.js:580-588`.
No unguarded endpoint found.

## Tests run tonight (independently re-run, not copied from last night)

- Unit — `npx jest tests/onboarding-offer-docx.test.js tests/onboarding-offer-pdf.test.js
  tests/onboarding-offer-template.test.js tests/onboarding-contract-docx.test.js
  tests/onboarding-journey.test.js tests/onboarding-pack.test.js
  tests/onboarding-journey-frontend-guards.test.js` → **7 suites, all pass**
- Integration — `DB_NAME=therapy_scheduler_audit_a DB_PASSWORD=audit npx jest
  --config jest.integration.config.js tests/integration/onboarding-journey.itest.js
  tests/integration/onboarding-pack.itest.js
  tests/integration/onboarding-portal-route.itest.js --runInBand` →
  **3 suites, 39 + 20 = 59 tests, all pass**
- `node --check` on the core files above → clean, no TODO/FIXME in them.
- No E2E spec and no `docs/qa/BROWSER_QA_RESULTS.md` entry covers the
  admin-facing journey board itself (row C in that file covers the
  employee-side onboarding wizard, a different screen).

Note: this card's subsystem is large (28 `onboarding-*.js` files). As with
last night, only the files matching this card's own named deliverables were
run — not the full onboarding suite.

## Open tracker tasks

- Stage 1 (todo) — the docx/PDF/email build exists and is tested; the
  checklist's own "preview/PDF/download look identical" and "Send button"
  items are plausible from the code but still unchecked on the card.
- Stage 2 (todo) — SharePoint storage is not built (see "Not located").
  The dynamic-contract item, despite being marked `done:false` on the
  checklist, is actually implemented and tested (see correction above) — a
  person should tick it off.
- Stage 3 (todo) — no description recorded yet.

## Recency

Zero commits since the last audit (`5bcac10`, 2026-12-13). The most recent
onboarding-subsystem work before that was `9781691` (professional applicant
emails — signature/preview/name-guard) and `5bcac10` itself (a test fix for
the same). Neither touches the SharePoint gap or the journey board's own
browser/E2E proof.

## Disagreement

Tracker stage is `idea`. The evidence shows a largely built, guarded and
tested feature (118 unit + 59 integration tests passing across the files
that match this card) — well ahead of `idea`. It is held at `tab-unproven`
rather than `proven` by two things only: the admin journey board has never
been exercised by an E2E spec or a `docs/qa/BROWSER_QA_RESULTS.md` entry
(only the employee-side wizard has one), and the SharePoint storage piece
from Stage 2 doesn't exist in code at all.
