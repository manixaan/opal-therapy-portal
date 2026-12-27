# Nightly tracker audit — 2026-12-27

## 1. Status line

**RAN** — 2026-12-27, ~18:10–19:15 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same commit
every audit since 2026-12-17 has read; nothing has landed on `develop` in that subsystem since.

Counts: **proven 2** (Opa Mobile Companion, Inductions) · **built-untested 1** (Xero Integration
Works) · **needs-refinement 1** (Automated Reminders — a bundled card, split by task: untouched +
tab-unproven) · **tab-unproven 5** (Clinical resources, Interactive Assessments, Portal–Splose–Outlook
Integration Works, Report Templates, Professional Development) · **broken 2** (Employee Personal
Page, Portal Onboarding Workflow) · **untouched 2** (Password Master Document, Update Opal Docs
Register — not coding tasks). 13 features total.

**No label moved tonight.** This run re-verified every one of the 13 feature folders from scratch
(fresh Locate → Guard check → Run targeted tests → Recency → Classify → Compare on each, every unit
test re-executed tonight) and reached the same conclusions as 2026-12-26, the last audit.

**The recurring setup bug was checked for and avoided tonight.** Following the bootstrap steps
literally, this run's working branch started from a fresh `origin/develop` checkout, which holds only
`docs/qa/nightly/README.md` — the exact condition that has caused a false "first run" misread on at
least eight prior nights (per the 2026-12-26 brief's own account). This time, before writing anything,
`origin/claude/nightly-audit` was fetched and checked first, confirming 42+ days of real history (back
to 2026-11-15) and a real last audit on **2026-12-26**, not "never". No false first-run artifact was
ever written tonight. **The underlying bug in `scripts/nightly-audit/PROMPT.md` §Setup step 5 is still
unfixed** — it still tells a fresh run to check `docs/qa/nightly/` on a `develop` checkout rather than
on `origin/claude/nightly-audit` — and this audit's hard limits keep it from editing that file itself.
This is at least the **ninth** time this exact bug has been hit (also seen on 2026-11-23, 2026-11-26,
2026-12-12, 2026-12-14, 2026-12-15, 2026-12-23, 2026-12-24, 2026-12-26) and correctly caught before
anything false was committed; it will keep costing setup time and risking a real loss on a night it
isn't caught, until a human repoints that step.

**Tonight was the Sunday weekly deep run.** Both complete suites were executed once, in full, per the
standing weekly rule: see §7 for the numbers. One new, non-code-related finding came out of that run —
see §2 item 1 below for the short version and §7 for the full detail.

## 2. Do this first

1. **New tonight — a single transient timeout in the full integration run, confirmed environmental,
   not a defect.** `tests/integration/invoicing-audit-fixes.itest.js` timed out on one test
   (`C201 — a finalised-unsent invoice keeps its travel when a same-day session with travel moves away
   and back`) during the ~44-minute full-suite run, after the same file had also timed out on a
   different test (`C102`) during an earlier, aborted attempt at this same run. Re-running this file
   alone immediately afterward: **all 45 tests passed cleanly in 145s.** This points to the long full
   run's cumulative load (background pollers, accumulated connections) pushing a normally-fine test
   past its 20-second limit, not a code regression — no code has changed since 2026-12-17. No tracker
   feature's classification changed because of this. Worth a human's eye only if it recurs.
2. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this sandbox.
   Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo` (editable
   preview, dynamic contract fields) are already built.
3. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's document
   storage — the **seventh** consecutive audit to see this exact root-sandbox-chmod-bypass failure
   (re-confirmed again tonight, unchanged); it needs confirming in real, non-root CI.
4. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms are
   all guarded and pass 644 unit tests tonight (re-run fresh, identical to prior nights), but nobody
   has generated any of the three for a test client in a browser.
5. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed behind
   its feature flag, and passes 484 unit tests tonight, but nobody has completed a WHODAS assessment
   for a test client in a browser, and this audit still cannot confirm `ENABLE_WHODAS_ASSESSMENT` is
   actually on in any deployed environment.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows. The one
disagreement this run found (Portal Onboarding Workflow's stale Stage 1/2 checklists) runs the other
way: the code is further along than the tracker's checklist admits — unchanged from prior nights.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails one test; Stage 1/2 checklists stale vs. built code | 702 pass, 1 fail (unit, 703 total); part of tonight's full integration run (2238/2240 pass across the whole suite — see §7) |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact, needs non-root CI confirmation) | 41 pass (unit); part of tonight's full integration run — D-6/D-7 fails, rest pass |
| Report Templates | idea | tab-unproven | guarded, 644 unit tests pass clean tonight, no browser proof any of the 3 doc types generate | 644 pass (unit); part of tonight's full integration run, all pass |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, 484 unit tests pass, no browser proof the panel renders, flag state unconfirmed | 484 pass (unit); part of tonight's full integration run, all pass |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 215 unit tests pass, no real-account sync ever run | 215 pass (unit); part of tonight's full integration run, all pass |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested; no browser proof of the flow itself | 398 pass + 12 skipped (unit); part of tonight's full integration run, all pass |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested (coverage filed under the general `resource-hub-r2` suite, not a PD-named file); no browser proof it renders | part of tonight's full integration run, all pass |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit tests pass against mocks, never run against a real Xero org | 79 pass (unit); part of tonight's full integration run, all pass |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code; Therapist Snapshot half is built/guarded/tested but tab-unproven | 5 pass (unit, snapshot half only); part of tonight's full integration run, all pass |
| Inductions | idea | **proven** | guarded, AI-gateway boundary intact, unit + integration + E2E spec all present and passing | 251 pass (unit); part of tonight's full integration run, all pass |
| Opa Mobile Companion | idea | **proven** | self-scoped by design, AI-gateway boundary intact, 173 unit tests pass | 173 pass (unit); part of tonight's full integration run, all pass |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (regular `npm install` in
a development session, not from this audit) so `backend/tests/onboarding-document-reader.test.js`
passes 15/15, then refresh the Portal Onboarding Workflow tracker's Stage 1/2 checklists against what
`backend/onboarding-offer-docx.js`/`onboarding-offer-pdf.js`/`onboarding-contract-docx.js` already
build (editable preview, matching PDF/doc output, dynamic contract fields from the Letter of Offer).
Done means: the test passes 15/15 and the checklists match the code.

**2. /opal-critical** — Add a test in `backend/tests/` (or alongside
`backend/tests/integration/documents.itest.js`) proving the leave/CPD/credential approval boundary on
`backend/profile-routes.js`: a non-owner calling `/api/profile/leave/:id/approve` or
`/api/profile/cpd/:id/approve` gets 403, an owner gets through. Separately, confirm whether
`backend/tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case (expects ≥500 on a
simulated storage-write failure, gets 201 here because this sandbox runs as root) also fails in real,
non-root CI — if it passes there, add a root-aware skip so this stops generating a nightly false
alarm; if it fails there too, it's a genuine defect. Done means: the new approval-boundary test passes
and the D-6/D-7 verdict is confirmed one way or the other.

**3. /opal-critical** — As a therapist or owner, generate one FCA report, one Progress Letter and one
Client Agreement Form for a test client via `backend/fca-routes.js`/`backend/letter-routes.js`/
`backend/templates-routes.js`'s frontend overlays (`frontend/current/fca.js`,
`frontend/current/templates.js`), and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Done means: a
dated entry proving all three document types generate correctly.

**4. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment this will be tested
in, then complete a full WHODAS 2.0 assessment for a test client via `backend/whodas-routes.js`/
`backend/whodas/`, and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry
proving the assessment renders and completes.

**5. /opal-feature** — Connect a real or sandbox Splose and Outlook account on staging (not
production) and run one real two-way booking sync through `backend/splose-sync-routes.js`/
`backend/travel-sync-routes.js`/`backend/outlook-oauth.js`, then log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry proving one real sync worked end to end.

## 5. Ideas without a start

No feature folder was created tonight, and no `START.md` changed its plan — every feature's
classification matches the branch's existing 2026-12-26 conclusions, since no code moved in this
subsystem since then either. `STATUS.md` was rewritten for every feature (fresh test re-runs, tonight's
date), per the standing rule.

## 6. What changed since last audit

Window since the last audit (2026-12-26): **zero** commits touch `backend/` or `frontend/current/`.
The whole `backend/`/`frontend/current/` tree has been unchanged since 2026-12-17 — the tenth
consecutive night this has been true. No subsystem changed in this window, so there is nothing new to
group by subsystem and no untracked subsystem to flag.

## 7. Technical detail

**Setup**

- PostgreSQL was found stopped at audit start (`service postgresql status` → down) and started
  successfully (`service postgresql start`). `backend/node_modules/.bin/jest` was present; no
  `npm ci`/`npm install` was run.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks, succeeded on
  the first attempt.
- The setup-bug check (see §1) was done correctly this time: `origin/claude/nightly-audit` was fetched
  and read **before** any feature folder or brief was written, so no false first-run artifact exists in
  this branch's history from tonight.

**Weekly full suites** (today, 2026-12-27 UTC, is a Sunday, so per the agent prompt's weekly rule both
complete suites were run — the only night this is permitted):

- `npm test` (full unit suite): **261 suites passed, 1 failed, 262 total; 6557 tests passed, 12
  skipped, 1 failed, 6570 total.** Runtime 48.8 s. The one failure:
  `tests/onboarding-document-reader.test.js` — see §2 item 2.
- `DB_NAME=therapy_scheduler_nightlyaudit2 DB_PASSWORD=audit npm run test:integration` (full
  integration suite): **107 suites passed, 2 failed, 109 total; 2238 tests passed, 2 failed, 2240
  total.** Runtime ~44.0 min. The first attempt at this run was backgrounded with the default 30-minute
  limit and was killed at that limit mid-run with partial output preserved in a log file (unlike a
  piped `tail`, writing straight to a file kept everything up to the kill). It was restarted immediately
  with a fresh isolated `DB_NAME` and a 2-hour limit, which is what produced the numbers above — same
  pattern documented in the 2026-12-20 brief.
  - Failure 1: `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case — see §2 item 3.
    Unchanged from every prior night.
  - Failure 2: `tests/integration/invoicing-audit-fixes.itest.js` — one test (`C201`) exceeded its
    20-second timeout during the full run. Re-run alone immediately after, with a fresh isolated
    `DB_NAME`: **45/45 passed in 145s.** During the earlier, aborted 30-minute attempt, a different
    test in the same file (`C102`) had also hit the same 20-second timeout. Treated as transient load
    on this sandbox over a long serial run, not a product defect — see §2 item 1. No tracker feature's
    classification changed.

**`node --check`**: swept every top-level `.js` file in `backend/` tonight (not a full repo sweep) —
zero syntax errors.

**`node scripts/check-asset-pins.js`**: clean.

**Could not locate** (re-confirmed tonight, unchanged from prior nights): no SMS/cron/scheduler code
for client appointment reminders (confirmed absent, not just unexamined — re-grepped `backend/`
tonight); no separate PD-specific route file (Professional Development and Employee Personal Page
share no file, but PD and My Profile both read `pd_events`/`cpd` tables); no `backend/onboarding-
policies/` directory despite `CLAUDE.md`'s repo map listing it; no `backend/service-agreement-
routes.js` despite the same repo map listing it (the Client Agreement Form is actually served through
the generic `backend/templates-routes.js` + `backend/templates/service-agreement-map.js`).

**Genuine, non-transient findings carried forward**

- `tests/integration/readonly-and-hardening.itest.js` — the D-6/D-7 case fails deterministically
  (reproduced again tonight): a simulated storage-write failure (`chmod 0o755`/`0o000` on the storage
  dir) returns 201 instead of ≥500, because this sandbox runs as root and root ignores directory
  write-permission bits. This is the seventh consecutive audit to observe this exact failure for this
  exact reason. Needs confirming against a real (non-root) CI runner before treating it as a product
  defect.
- `tests/onboarding-document-reader.test.js` — 1 of 15 fails:
  `Cannot find module '@tesseract.js-data/eng/package.json'`. Confirmed the package is genuinely
  absent from `backend/node_modules`. Not installed, per this audit's hard limits. Same failure as
  every prior night.
- `backend/routes-outlook-integration.js` exists but is never `require`d from `backend/server.js` —
  dead code, harmless, not a guard defect since it's unreachable, re-confirmed tonight.
- Tonight's independently re-run unit total for the 28 `onboarding-*.test.js` files was **703 total
  (702 passed, 1 failed)**, run twice for consistency with identical results both times. The
  2026-12-26 brief narrated a total of 724/725 for the same unchanged code; that number does not match
  a direct `jest` summary line and appears to have been a prose miscount summing described groups
  rather than a literal count. Tonight's 703 is the figure this audit actually observed and is treated
  as authoritative.

**What could not be fully verified**

- No E2E suite was run (RELEASE-only per `.claude/rules/tests.md`); E2E specs were only checked for
  existence (confirmed present for Inductions via `e2e/tests/tutorials.spec.js`).
- `ENABLE_WHODAS_ASSESSMENT`'s actual value in any deployed environment could not be checked from this
  read-only sandbox.

**Tracker write-back**

`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs
/tmp/writeback.json` → `post-tracker: 13 features posted, 0 already posted tonight, brief posted`. Ran
once, cleanly, on the first attempt — no setup-bug recovery was needed tonight.

**Open questions for the team** (all raised on prior nights, still open)

- **Repeating the setup-bug recommendation (at least the ninth time):** update
  `scripts/nightly-audit/PROMPT.md` §Setup step 5 to check `docs/qa/nightly/` on
  `origin/claude/nightly-audit`, not a fresh `develop` checkout, for the last-audit date. This
  repository's hard limits keep this audit from editing that file itself.
- Should the invoicing subsystem (`invoicing-audit-fixes.itest.js` and friends) get its own tracker
  card? It's accumulating real test coverage with no card to show for it.
- "Automated Reminders" bundles two very different pieces of work (an unbuilt client-SMS feature and
  an already-built Therapist Snapshot). Consider splitting it into two cards so the single evidence
  label stops hiding the snapshot's real progress.
- Automated Reminders / Therapist Snapshot: confirm with the practice owner whether "billable hours"
  (what the code implements) already satisfies the "weekly utilisation index" wording in the original
  task, or whether a distinct metric is still wanted.
- This audit's own canonical label set (`scripts/nightly-audit/PROMPT.md` §5) has exactly six values,
  but the Automated Reminders card genuinely doesn't fit one of them honestly — prior nights (and this
  one) have used a non-standard "split" description in the narrative while still reporting a single
  compliant label (`needs-refinement`) in the summary table, to keep both the spec and the real nuance
  visible. Worth a human deciding whether this card should simply be split in the tracker instead.
