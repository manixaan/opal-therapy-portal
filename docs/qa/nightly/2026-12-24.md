# Nightly tracker audit — 2026-12-24

## 1. Status line

**RAN** — 2026-12-24, ~18:10–19:05 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same commit
every audit since 2026-12-17 has read; nothing has landed on `develop` in that subsystem since.

Counts: proven **2** (Opa Mobile Companion, Inductions) · built-untested **1** (Xero Integration
Works) · needs-refinement **1** (Employee Personal Page) · tab-unproven **4** (Report Templates,
Portal–Splose–Outlook Integration Works, Interactive Assessments, Clinical resources) · broken **2**
(Professional Development, Portal Onboarding Workflow) · split **1** (Automated Reminders — untouched
+ tab-unproven) · untouched **2** (Password Master Document, Update Opal Docs Register — not coding
tasks). 13 features total.

No label moved tonight. This run independently re-verified every one of the 13 feature folders from
scratch (fresh `Locate → Guard check → Run targeted tests → Recency → Classify → Compare` on each,
every test actually executed tonight rather than copied from a prior brief) and reached the same
conclusions as 2026-12-22 and 2026-12-23.

**The setup bug flagged on at least the last six nights happened again tonight, and was caught before
anything was written or pushed.** This run's bootstrap, following `scripts/nightly-audit/PROMPT.md`
§Setup step 5 literally, checked `docs/qa/nightly/` on a fresh `origin/develop`/`claude/nightly-audit`-named
local checkout and initially found nothing (the daily briefs and feature folders only ever land on
`claude/nightly-audit`, by design, since the PR is never merged) — before fetching `origin/claude/nightly-audit`
explicitly and finding the real history back to 2026-11-15. See Technical detail. **This still needs a
human to fix `scripts/nightly-audit/PROMPT.md` §Setup step 5** — this audit's hard limits keep it from
editing that file itself, and simply re-finding the bug every night is not a fix.

Three previously-uncertain integration-test results were resolved clean tonight by running them
serially and alone instead of concurrently: `tests/integration/whodas.itest.js` (53/53, not run at all
on prior nights), `tests/integration/fca-reports.itest.js` + `tests/integration/templates.itest.js`
(41/41 + 27/27, flagged unreliable on 2026-12-23 from concurrent-DB contamination), and
`tests/integration/onboarding-payroll-xero.itest.js` (8/8, flagged "inconclusive" on prior nights for
the same reason). None of these changes a feature's evidence label — they confirm existing labels with
firmer evidence, or in WHODAS's case add evidence for the first time.

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this sandbox.
   Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo` (editable
   preview, PDF/doc parity) are already built.
2. **Broken — Professional Development.** `readonly-and-hardening.itest.js`'s D-7 case has failed for
   the **fifth** night running because the test process runs as root, which ignores the `chmod 0o000`
   it uses to simulate unwritable storage. Needs confirming in real, non-root CI.
3. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms are
   all guarded and pass 271+239 unit tests plus 41+27 integration tests tonight (a clean, isolated
   re-run), but nobody has generated any of the three for a test client in a browser.
4. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed behind
   its feature flag, and passes 355 unit tests plus 53 integration tests (run clean for the first time
   tonight), but nobody has completed a WHODAS assessment for a test client in a browser.
5. **Tab-unproven — Portal/Splose/Outlook Integration.** Booking sync, the saved-vs-synced indicator,
   travel-time calculation and the Outlook feed all pass against mocks (143 unit + 9 integration
   tests), but nothing has ever run against a real connected Splose or Outlook account.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows (the one
disagreement this run found — Portal Onboarding Workflow's stale checklists — runs the other way: the
code is further along than the tracker's checklist admits).

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | broken | missing OCR dependency fails one test; Stage 1/2 checklists stale vs. built code | 159 pass, 1 fail (unit); 8/8 pass (integration, clean) |
| Automated Reminders | idea | split (untouched + tab-unproven) | client-reminder half has zero code; Therapist Snapshot half is built/guarded/tested but tab-unproven | 5 pass (unit) + 9 pass (integration) — snapshot half only |
| Professional Development | idea | broken | D-7 hardening case fails on root-sandbox chmod bypass, 5th night running | 4 pass, 1 fail (integration) |
| Report Templates | idea | tab-unproven | guarded, 510 unit tests pass post-refactor, 68 integration tests pass clean tonight, no browser proof any of the 3 doc types generate | 510 pass (unit); 68/68 pass (integration, clean) |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 143 unit + 9 integration tests pass, no real-account sync ever run | 152 pass |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, 355 unit + 53 integration tests pass (integration run clean for the first time), no browser proof the panel renders | 408 pass |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit tests pass, both integration files now pass clean and alone, never run against a real Xero org | 79 pass (unit); 11 pass (integration, clean) |
| Clinical resources | idea | tab-unproven | guarded to owner/admin, 6 integration tests pass (name-filtered), no browser proof of the override flow itself | 6 pass |
| Employee Personal Page | idea | needs-refinement | correctly guarded (inline owner check) but leave/CPD approval has zero tests; credential verify never tested as non-owner | 28 pass (indirect coverage only) |
| Inductions | idea | proven | guarded, AI-gateway boundary intact, unit + integration + E2E spec all present and passing despite heavy content/code churn | 279 pass (unit); 32 pass (integration) |
| Opa Mobile Companion | idea | proven | self-scoped by design, AI-gateway boundary intact, 173 unit + 34 integration tests pass | 207 pass |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (regular `npm install` in
a development session, not from this audit) so `tests/onboarding-document-reader.test.js` passes
15/15, then refresh the Portal Onboarding Workflow tracker's Stage 1/2 checklists against what
`backend/onboarding-offer-docx.js` / `onboarding-offer-pdf.js` / `frontend/current/onboarding.js`
already build (editable preview, matching PDF/doc output, send-by-email). Done means: the test passes
and the checklists match the code.

**2. /opal-critical** — Confirm whether `tests/integration/readonly-and-hardening.itest.js`'s D-7 case
(storage-write failure, `backend/tests/integration/readonly-and-hardening.itest.js` lines 99–129)
passes in real, non-root CI (GitHub Actions), not this root-running sandbox. If it fails there too,
it's a genuine defect in the write-failure handling path; if it passes, add a root-aware skip so this
stops generating a nightly false alarm. Done means: a CI run result, or a documented skip.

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

No feature folder was created tonight, and no START.md changed its plan or evidence label — every
feature's classification matches the branch's existing 2026-12-22/23 conclusions, since no code moved
in this subsystem since then either. Four START.md files had a small factual caveat updated (not the
plan itself) now that a previously-uncertain or unrun integration test has a clean result:
`interactive-assessments`, `report-templates`, `xero-integration-works`, and a "fourth night" → "fifth
night" count bump in `professional-development`. STATUS.md was rewritten for every feature (fresh test
re-runs, tonight's date), per the standing rule.

## 6. What changed since last audit

Window since the real last audit (2026-12-23): **zero** commits touch `backend/` or
`frontend/current/`. The whole `backend/`/`frontend/current/` tree has been unchanged since
2026-12-17 — the seventh consecutive night this has been true. No subsystem changed in this window,
so there is nothing new to group by subsystem and no untracked subsystem to flag.

## 7. Technical detail

**Setup**

- PostgreSQL was already running (`service postgresql status` → `16/main (port 5432): online`); the
  environment's setup script had already installed `backend/node_modules` (`ls backend/node_modules/.bin/jest`
  confirmed present).
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks.
- **The recurring setup bug, again:** this run's bootstrap literally followed `scripts/nightly-audit/PROMPT.md`
  §Setup step 5 — checked a fresh `origin/develop` checkout for the newest `docs/qa/nightly/YYYY-MM-DD.md`,
  found only `README.md`, and briefly treated tonight as a first run with a 14-day window — before
  fetching `origin/claude/nightly-audit` and finding the real history (38 days of briefs plus 13 feature
  folders). The local working branch was then rebuilt from `origin/claude/nightly-audit` (confirmed
  byte-identical to `origin/develop` outside `docs/qa/nightly/` via `git diff origin/develop
  origin/claude/nightly-audit -- backend frontend deploy e2e .github`, zero output) before any test ran
  or any file was written, so nothing was lost or force-pushed over. This is at least the **sixth**
  night this exact bug has been hit and caught; it keeps costing setup time and risking a real loss on
  a night it isn't caught. `scripts/nightly-audit/PROMPT.md` §Setup step 5 needs a human to repoint it
  at `origin/claude/nightly-audit`.

**Verification method**

Every feature was re-verified serially by this run alone (no sub-agent fan-out tonight), specifically
to avoid the shared-`DB_NAME` contention that affected three integration-test files on 2026-12-23.
Each test command below ran to completion before the next started.

**Full list of commands run and results**

- Unit (no DB): `snapshot-hours.test.js` 5/5 · `induction-registry/assign-learning-guards/assessment-surface-guards`
  247/247 · `whodas-external-completion/whodas-frontend-guards/whodas-scoring/whodas-templates` 355/355 ·
  `mobile-routes/case-note-routes/mobile-calendar/mobile-event-edit/mobile-move` 173/173 ·
  `onboarding-contract-docx/offer-docx/offer-pdf/offer-template/workflow-guards/journey/pack/document-reader`
  159/160 (1 fail: missing `@tesseract.js-data/eng`) · `travel-parity/travel-sync-routes/calendar-travel-minutes/splose-link-routes/splose-draft-sync/outlook-mirror`
  143/143 · `fca-docx-engine/heading-outline/preview-pages/resolve-scalars/frontend-helpers/preview-lifecycle/wizard-behaviour`
  271/271 · `templates-routes/frontend-guards/appendices/clinical-maps/export-boundary/service-agreement-map/letter-template-map`
  239/239 · `finance-flags/finance-routes/onboarding-payroll/xero-payroll-api/xero-payroll-mapping/xero-payroll-sync/xero-scopes`
  79/79 · `credential-surface-guards` 28/28 · `ai-gateway-boundary/ai-single-gateway-guards` 30/30
  (re-checked as part of confirming the Inductions and Opa Mobile Companion AI boundaries).
- Integration (`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit`, `--runInBand`, run one file at a
  time, serially): `snapshot.itest.js` + `snapshot-billable-hours.itest.js` 9/9 ·
  `resource-library-sharepoint.itest.js -t "privacy refusal"` 6/6 · `learning-admin.itest.js` 32/32 ·
  `whodas.itest.js` 53/53 (new tonight) · `mobile-crm.itest.js` 11/11 · `mobile-event-edit.itest.js`
  6/6 · `mobile-move.itest.js` 4/4 · `case-note-approval-edit.itest.js` 4/4 ·
  `case-note-client-link.itest.js` 4/4 · `case-note-deidentification.itest.js` 2/2 ·
  `case-note-workspace.itest.js` 3/3 · `travel-outlook-sync.itest.js` 9/9 ·
  `readonly-and-hardening.itest.js` 4/5 (1 fail: root-sandbox chmod bypass, D-7) ·
  `fca-reports.itest.js` 41/41 (clean) · `templates.itest.js` 27/27 (clean) ·
  `finance-routes.itest.js` 3/3 (clean — note below) · `onboarding-payroll-xero.itest.js` 8/8 (clean).

**A count correction from 2026-12-23**

That brief recorded `finance-routes.itest.js` as "pass on a clean retry (11/11)". Tonight's clean run
of the same file reports 3 passed, 3 total (`grep -c "test(\|it("` on the file also shows 4 `test(`
calls, one presumably conditionally skipped). This run could not reconcile the discrepancy without
digging into 2026-12-23's raw sub-agent output, which this run does not have. Recorded here rather
than silently carried forward; tonight's own observed count (3/3, clean, passing) is what this brief
relies on. Worth a human spot-check if the exact count matters.

**What could not be fully verified**

- No E2E suite was run (RELEASE-only per `.claude/rules/tests.md`); E2E specs were only checked for
  existence where relevant (confirmed present for Inductions).
- `tests/integration/resource-library-sharepoint.itest.js` was only run name-filtered to "privacy
  refusal" — the whole file was not re-run unfiltered tonight, since the prior nights already
  established the unfiltered failures are unrelated SharePoint-live-sync blocks requiring a real
  SharePoint connection this sandbox doesn't have.

**Tracker write-back**

`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json`
→ `post-tracker: 13 features posted, 0 already posted tonight, brief posted`. All 13 features updated
cleanly on the first attempt; no hand-crafted PATCH/POST/DELETE calls were made.

**Open questions for the team**

- **Repeating the setup-bug recommendation (at least the 6th night running):** update
  `scripts/nightly-audit/PROMPT.md` §Setup step 5 to check `docs/qa/nightly/` on
  `origin/claude/nightly-audit`, not a fresh `develop` checkout, for the last-audit date. This
  repository's hard limits keep this audit from editing that file itself.
- Should the invoicing subsystem (`wfa-invoicing.itest.js` and friends) get its own tracker card? It's
  accumulating real test coverage with no card to show for it (raised 2026-12-23, still open).
- "Professional Development" as a tracker title doesn't match its content (an infra-hardening test).
  Worth renaming or re-filing (raised 2026-12-23, still open).
- "Automated Reminders" bundles two very different pieces of work (an unbuilt client-SMS feature and
  an already-built Therapist Snapshot). Consider splitting it into two cards so the single evidence
  label stops hiding the snapshot's real progress (raised 2026-12-23, still open).
- `finance-routes.itest.js`'s test count (see the count-correction note above) is worth a human
  spot-check — this run cannot tell whether 2026-12-23's "11/11" or tonight's "3/3" (or both, at
  different points of the file's history) is the accurate figure.
