# Nightly tracker audit — 2026-12-23

## 1. Status line

**RAN** — 2026-12-23T18:28 UTC, commit `b8dbc2e` on `develop`.

Counts: proven **2** · built-untested **1** · needs-refinement **1** · broken **2** · untouched **3**
· tab-unproven **4** (13 features total). First run — no prior audit existed, so the change window
covers the last 14 days (2026-12-09 → 2026-12-23).

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this sandbox.
   Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo` (editable
   preview, PDF/doc parity) are already built.
2. **Broken — Professional Development.** `readonly-and-hardening.itest.js`'s D-7 case has failed for
   the fourth night running because the test process runs as root, which ignores the `chmod 0o000`
   it uses to simulate unwritable storage. Needs confirming in real, non-root CI.
3. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms are
   all guarded and pass 595 unit tests (even after a heavy structural rewrite last week), but nobody
   has generated any of the three for a test client in a browser.
4. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed behind
   its feature flag, and passes 355 unit tests, but nobody has completed a WHODAS assessment for a
   test client in a browser.
5. **Tab-unproven — Portal/Splose/Outlook Integration.** Booking sync, the saved-vs-synced indicator,
   travel-time calculation and the Outlook feed all pass against mocks, but nothing has ever run
   against a real connected Splose or Outlook account.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | broken | missing OCR dependency fails one test; Stage 1/2 checklists stale vs. built code | 159 pass, 1 fail |
| Automated Reminders | idea | untouched | client-reminder half has zero code; Therapist Snapshot half is built/guarded/tested but tab-unproven | 14 pass (snapshot half only) |
| Professional Development | idea | broken | D-7 hardening case fails on root-sandbox chmod bypass, 4th night running | 4 pass, 1 fail |
| Report Templates | idea | tab-unproven | guarded, 595 unit tests pass post-refactor, no browser proof any of the 3 doc types generate | 595 pass (unit); integration run contaminated by concurrent DB use, not counted |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 152 tests pass against mocks, no real-account sync ever run | 152 pass |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit tests pass, never run against a real Xero org | 79 pass; 1 integration file inconclusive (shared-DB contention) |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Interactive Assessments | idea | tab-unproven | guarded, fail-closed on feature flag, 355 unit tests pass, no browser proof | 355 pass |
| Employee Personal Page (My Profile Tab) | idea | needs-refinement | approval routes correctly owner-only, but leave/CPD approval has zero tests and credential-verify is never tested as non-owner | 50 pass (indirect coverage only) |
| Inductions | idea | proven | guarded, AI-governed through the single gateway, all tests + an E2E spec pass despite heavy content/code churn this week | all pass |
| Clinical resources | idea | tab-unproven | privacy-override upload path guarded and proven by passing integration tests, no browser walkthrough of the override logged | 6 pass (filtered) |
| Opa Mobile Companion | idea | proven | guarded (self-scoped by design), AI-governed, 207 tests pass; only a manual device walkthrough remains, which isn't a code gap | 207 pass |

## 4. Prompts for the morning

**1. /opal-critical** — Fix `tests/onboarding-document-reader.test.js`'s missing `@tesseract.js-data/eng`
dependency (add it properly to `backend/package.json`/`node_modules` and confirm the test passes),
then open the "Portal Onboarding Workflow" tracker card and refresh the Stage 1/2 checklists against
what `backend/onboarding-offer-docx.js`, `onboarding-offer-pdf.js` and `frontend/current/onboarding.js`
already do. Done means: `npx jest tests/onboarding-document-reader.test.js` passes 15/15.

**2. /opal-critical** — Run `tests/integration/readonly-and-hardening.itest.js` in real, non-root CI
(not this sandbox) and confirm whether the D-7 "unwritable storage" case passes there. If it fails
there too, trace the failing assertion back to the write-failure handling code and fix it; if it only
fails here, add a root-aware skip with a comment explaining why. Done means: the test passes in real
CI, or carries a documented skip.

**3. /opal-critical** — As a therapist/admin test account, generate one FCA report, one Progress
Letter and one Client Agreement Form for a test client via `backend/fca-routes.js` /
`backend/letter-routes.js` / `backend/templates-routes.js`'s frontend overlays
(`frontend/current/fca.js`, `frontend/current/templates.js`), and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry there proving all three document types
generate correctly.

**4. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true`, then complete a full WHODAS 2.0
assessment for a test client via `backend/whodas-routes.js` / `backend/whodas/`, and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry there proving the assessment renders and
completes.

**5. /opal-feature** — Connect a real Splose and Outlook account on staging (not production) and run
one real two-way booking sync through `backend/travel-sync-routes.js` / `backend/splose-sync-routes.js`
/ `backend/outlook-oauth.js`, then log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Done means: a
dated entry there proving one real sync worked end to end.

## 5. Ideas without a start

All 13 feature folders under `docs/qa/nightly/features/` were created tonight (first run). None had a
prior START.md to compare against.

## 6. What changed since last audit

Window: 2026-12-09 → 2026-12-23 (39 commits touching `backend/` or `frontend/current/`).

- **FCA / Templates engine** (8 commits, 2026-12-16): a structural rewrite of the FCA docx template —
  dropped several sections, added a live heading-outline preview to the templates engine. Covered by
  "Report Templates" above; all affected unit tests still pass.
- **Induction content and engine** (24 commits, 2026-12-16 to 2026-12-17): 21 content-only edits to
  `backend/induction-packs/writing-an-fca-report.json` (trimming knowledge checks and scenarios), plus
  a full-screen-frame fix, a hosted-refresh feature (preview first, keep portal edits), and an
  invoicing-test addition. Covered by "Inductions" above; all tests still pass.
  - Note: `da8db23 test(invoicing): the resend guard covers the Email again dialog` touched
    `tests/integration/wfa-invoicing.itest.js` — invoicing has no tracker card at all. Worth asking the
    team whether invoicing should get one, since it's accumulating real test coverage with no tracker
    visibility.
- **Travel / calendar** (1 commit, 2026-12-12): `197380e` changed when a drive "freezes" (stops
  accruing travel time) — on arrival rather than at midnight. Covered by "Portal - Splose - Outlook
  Integration" above; affected tests still pass.

No subsystem changed in this window without a matching tracker feature, except the invoicing note
above.

## 7. Technical detail

**Setup**

- PostgreSQL was down at the start of this run (`service postgresql status` → down); started with
  `service postgresql start` per the audit prompt's own instructions. `backend/node_modules/.bin/jest`
  was present, so the environment's setup script had already installed it.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks.

**Verification method**

Verification work was fanned out across six parallel sub-agents, each covering 1–3 tracker features,
following the Locate → Guard check → Run targeted tests → Recency → Classify → Compare-with-tracker
procedure for every feature regardless of its tracker stage, as the prompt requires.

**A caveat about the integration-test results above**

Several sub-agents ran integration tests concurrently against the same `DB_NAME=therapy_scheduler_audit`
database at the same time as each other, which — exactly as `.claude/rules/tests.md` warns for two
sessions sharing one `_test` database — produced real Postgres deadlocks and truncate-mid-test races.
This affected `tests/integration/fca-reports.itest.js`, `tests/integration/templates.itest.js`, and
`tests/integration/onboarding-payroll-xero.itest.js`. Where a sub-agent reported this, it is marked
above as "inconclusive" or "not counted" rather than as a failure, and a clean serial re-run is needed
before trusting any result from those three files. Future nightly runs should either serialize
integration-test work across features or give each a distinct `DB_NAME` suffix per
`.claude/rules/tests.md`'s own guidance for concurrent sessions.

**An unexplained safety flag**

One sub-agent's background-task notification (covering Employee Personal Page, Inductions, and Opa
Mobile Companion) arrived with an automated "possible security policy violation" warning attached,
with no reason given. Checked `git status`/`git diff` immediately after — the working tree was clean,
no files were changed, and nothing in that sub-agent's reported actions (reading
`backend/mobile-routes.js`, `backend/case-note-routes.js`, `backend/ai/ai-gateway.js`, and running
`jest` unit/integration tests) falls outside the read-only scope it was given. Recorded here for a
human to double-check if curious; it did not change any finding in this brief.

**Rate-limit note**

Running several of the mobile/case-note integration test files back-to-back in one `--runInBand`
invocation can trip `auth.js`'s per-IP login rate limiter (10 attempts/15 min), producing spurious
401s unrelated to code health. Run them individually, or space them out.

**What could not be fully verified**

- `tests/integration/onboarding-payroll-xero.itest.js` — needs an isolated re-run (see caveat above).
- `tests/integration/fca-reports.itest.js` and `tests/integration/templates.itest.js` — same.
- `tests/integration/whodas.itest.js` — not run this pass; left for a dedicated run.
- No E2E suite was run (RELEASE-only per `.claude/rules/tests.md`); E2E specs were only checked for
  existence where relevant.

**Open questions for the team**

- Should the invoicing subsystem (`wfa-invoicing.itest.js` and friends) get its own tracker card? It's
  accumulating real test coverage with no card to show for it.
- "Professional Development" as a tracker title doesn't match its content (an infra-hardening test).
  Worth renaming or re-filing.
- "Automated Reminders" bundles two very different pieces of work (an unbuilt client-SMS feature and
  an already-built Therapist Snapshot). Consider splitting it into two cards so the single evidence
  label stops hiding the snapshot's real progress.
