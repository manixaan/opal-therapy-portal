# Nightly tracker audit — 2026-12-06

## 1. Status line

**RAN.** 2026-12-06T18:10:54Z UTC (tracker fetch). Code audited: `origin/develop` at commit `9e4a09b`. **Last audit: 2026-12-05** (commit `2d81cc7`) — found on the never-merged `origin/claude/nightly-audit` branch, not on a fresh `develop`-based checkout (which only ever carries `docs/qa/nightly/README.md`). The real change window is `2d81cc7..9e4a09b`: **17 commits**, all invoicing/billing/calendar-UI/nf2f/sync-settings work. Exactly one of the 17 (`6832274`, the header sync-pill refresh) touches a tracker feature's located files — see §6.

**This session made the exact same window-detection mistake as every night from 2026-12-01 through 2026-12-05 — the sixth consecutive night.** This checkout's own fresh `develop`-based branch has no dated brief, so a naive first-run assumption (14-day lookback, 130 commits) was drawn before the error was caught — after most feature verification was already under way, but before anything was written to `docs/qa/nightly/` or pushed. See §7 for exactly what happened and what was corrected. **This audit cannot fix the root cause itself** (editing `scripts/nightly-audit/PROMPT.md` is outside `docs/qa/nightly/`, the only path this audit may touch) — see §4, prompt 1, recommended for the sixth time running.

Every evidence label, test count and guard finding below was independently re-verified against the **current** code (commit `9e4a09b`) tonight. **12 of 13 labels are unchanged from 2026-12-05**; the thirteenth (Report Templates) keeps the same label but corrects an inaccurate test count from the prior brief (see §3 and §7).

Counts across the 13 tracker features: **proven 2** · **tab-unproven 5** · **needs-refinement 3** · **built-untested 1** · **untouched 2** · **broken 0**.

**Today is Sunday UTC — the weekly deep-run night.** Both complete suites ran: `npm test` (**6279/6292 pass, 1 suite failed** — a pre-existing environment gap, not a code defect) and `npm run test:integration` (**1407/1409 pass, 2 failed** — one load-dependent timing flake confirmed clean on isolated re-run, one sandbox/root environment artifact, neither a code defect). Full detail in §7.

## 2. Do this first

1. **Fix the window-detection bug in `scripts/nightly-audit/PROMPT.md` — now six nights running.** Setup step 5 says "Note the last audit date from `docs/qa/nightly/`" without naming a branch, so a fresh `develop`-based checkout always concludes it's the first-ever run. This audit cannot edit anything outside `docs/qa/nightly/` to fix it — see the exact prompt in §4. Recommended on 2026-12-02 through -06, not yet applied.
2. **New tonight: a safety behaviour may have never been verified by CI.** `tests/integration/readonly-and-hardening.itest.js`'s "unwritable storage → 5xx, no orphaned row" case fails consistently in this sandbox — not a flake — because the test simulates a storage failure with `chmod 0o000`, and the test process runs as `root` here, which bypasses that permission check entirely, so the write silently succeeds instead of failing. If the CI runner also runs as root, this guarantee (that a failed document upload never leaves an orphaned database row) has never actually been exercised by an automated test. Worth a human check of the CI runner's user, independent of this audit.
3. **Portal - Splose - Outlook | Integration Works (Calendar/Booking tab)** — fully built and tested, but the only browser check on record is now over 4 months old and predates essentially all of this subsystem's recent rework, including tonight's own sync-pill commit. This is the tab every therapist uses daily.
4. **Portal Onboarding Workflow** — two open design questions, unchanged from prior nights: does Stage 2 still need separate SharePoint storage now the dynamic employee-contract piece already works, and what is Stage 3 actually meant to cover (code for it already exists, undocumented in the tracker)?
5. **Employee Personal Page (My Profile Tab)** — the leave and CPD request-and-approval workflow still has zero automated test coverage (documents and credentials on the same page *are* tested). This is an owner-permission and employee-data path.

No `broken` items tonight, and no disagreement where the tracker claims *more* than the evidence supports. All disagreements found run the other way — the tracker's `idea` stage understates reality for Inductions, Clinical resources, Employee Personal Page, Portal Onboarding Workflow, and Portal-Splose-Outlook (see §3).

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting + calendar API built, guarded, tested; mobile app's own screens live in a different project so nothing here proves the on-device pilot works | 170/170 pass · 34/34 pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, large passing test suite; only browser check is 4+ months old, predates recent rework incl. tonight's sync-pill change | 254/254 pass · 133/133 pass |
| Automated Reminders | idea | needs-refinement | Therapist Snapshot built & tested but missing its minimise-animation checklist item; Automated Client Appt Reminders has no code at all | 5/5 pass · 9/9 pass |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 built & tested but never browser-checked; Stage 2's SharePoint piece is genuinely missing; Stage 3 undefined in the tracker though code exists | 199/199 pass · 116/116 pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, live E2E spec covers the tab | 398/398 pass (+12 skipped) · 168/168 pass |
| Inductions | idea | **proven** | Learning/induction system built, guarded, 271+68 tests pass, live E2E spec (`tutorials.spec.js`) covers owner + learner views incl. the Splose group | 271/271 pass · 68/68 pass |
| Professional Development | idea | needs-refinement | Still ambiguous between two real, separately-built, differently-tested subsystems — needs a tracker decision (3rd night unresolved) | My Profile CPD: untested · Resource Hub CPD: 33/33 pass |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD/documents built & guarded; documents+credentials tested (25/25); leave+CPD approval has no test; a storage-failure test is unverifiable under this sandbox's root user (see §2) | 434/434 pass · 25/25 pass |
| Interactive Assessments | idea | tab-unproven | Assessment tab built, guarded (admin correctly excluded from clinical data), fully tested; never browser-checked | 484/484 pass · 81/81 pass |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA/Progress Letter/Client Agreement Form all built, guarded, fully tested; none ever browser-checked | 625/626 pass (1 load-flake, clean on re-run) · 123/123 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Finance tab + payroll automation built, guarded, fully tested; neither ever browser-checked (only the older Accounting tab was, months ago) | 79/79 pass · 39/39 pass |

## 4. Prompts for the morning

**1 — fix the window-detection bug (no Opal skill — this is the audit tooling, not the portal):**
```
Edit scripts/nightly-audit/PROMPT.md Setup step 5. It currently says
"Note the last audit date from docs/qa/nightly/ (newest YYYY-MM-DD.md)"
without naming a branch. A fresh develop-based checkout never has any
dated briefs there (they only ever live on origin/claude/nightly-audit,
since that branch's PRs are never merged), so every night concludes it's
the first-ever run under a wrong 14-day lookback. Change step 5 to
explicitly fetch origin/claude/nightly-audit and check ITS docs/qa/nightly/
for the newest dated brief, and change the Deliver section's
`git checkout -B claude/nightly-audit` so it builds from
origin/claude/nightly-audit (fetch + checkout + commit on top), never from
develop, which silently discards prior audit history unless the mistake is
caught before pushing. This exact fix has now been recommended by SIX
consecutive nightly briefs (2026-12-01 through 2026-12-06) without being
applied.
```

**2 — check whether CI runs as root**
```
No Opal skill needed — this is an infrastructure/CI question, not a code
change. Check what user the GitHub Actions runner (.github/workflows/ci.yml)
executes backend/tests/integration under. If it's root (or any user that
owns the test-fixture directory), tests/integration/readonly-and-hardening.itest.js's
D-6/D-7 case ("unwritable storage → 5xx, no orphaned row") can never
actually fail the write it's trying to provoke, because chmod-based
permission denial doesn't apply to root. That means this safety guarantee —
a failed document upload never leaves an orphaned database row — has
possibly never been exercised by an automated test, in CI or in any nightly
audit sandbox. If confirmed, the fix is a test change (e.g. a non-root test
user, or a different failure-injection technique), which is development
work outside this audit's report-only scope.
```

**3 — Portal - Splose - Outlook | Integration Works**
```
/opal-feature
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Walk through booking a client on the Calendar tab: confirm travel time
auto-calculates, the "saved but not synced" indicator appears and clears on
sync, the Portal/Splose booking ends up matching both ways, and the header
sync pill's new "pull Splose and Outlook now" button (6832274) works as
expected. Log the result in docs/qa/BROWSER_QA_RESULTS.md — the current
entry predates this subsystem's recent rework.
```

**4 — Portal Onboarding Workflow**
```
/opal-critical
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md.
Decide with the team whether Stage 2 still needs separate SharePoint storage
now that the dynamic employee-contract piece (backend/onboarding-contract-docx.js)
already reads the Letter of Offer and fills in remuneration etc., and write
down what Stage 3 is meant to cover (backend/onboarding-journey.js already
has a working but undocumented concept for it). This is a decision task, not
a bug fix — no code change needed first.
```

**5 — Employee Personal Page (My Profile Tab)**
```
/opal-critical
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md.
Add an integration test in backend/tests/integration/ (follow the pattern in
documents.itest.js) covering: a therapist submits a leave request, a
non-owner gets 403 on approve, the owner approves it, and the status
updates. Repeat for CPD — both share backend/profile-routes.js's
canApprove() gate.
```

## 5. Ideas without a start

No feature's evidence label changed tonight — 12 of 13 are unchanged from 2026-12-05 (independently re-verified, not merely carried forward); the thirteenth (Report Templates) keeps its label but corrects a test-count error from the prior brief (see §7). Per the agent prompt's rule, `START.md` is rewritten only when a label changes or a feature newly reaches/leaves `proven`; neither happened, so every `START.md` in `docs/qa/nightly/features/` is untouched tonight. Only each `STATUS.md` was refreshed, to record tonight's independent re-confirmation, the correct change window, and two new findings (the readonly-and-hardening sandbox artifact on Employee Personal Page; a confirmed timing flake on Portal-Splose-Outlook).

## 6. What changed since last audit

**17 commits** touched `backend/` or `frontend/current/` in the real window (`2d81cc7..9e4a09b`, 2026-12-05 to 2026-12-06), all invoicing/billing/calendar-UI/nf2f/sync-settings work (invoicing is a mature, already-shipped subsystem, not one of the 13 tracker "idea" cards):

- `9e4a09b`, `becec0b`, `df2a281`, `561a4d2` — invoicing QA follow-ups: email-not-configured warnings, race-condition fix so the invoice page never shows a stale pre-action read, Finalise button feedback and disabled state.
- `188c783` — nf2f: block panel shows the whole block as billed once allocated untimed.
- `6832274` — **sync**: header sync pill now pulls Splose and Outlook on click (`backend/sync-settings-routes.js`) — **the one commit touching a tracker feature** (Portal - Splose - Outlook | Integration Works).
- `485b2c6`, `cae74a2` — calendar: Outlook-style time dropdown; split-screen click no longer blanks/rebuilds the calendar.
- `623bb2d`, `59b9247`, `03315aa`, `69f1faa`, `0e5ba55`, `dc0d194`, `1e66fcf`, `a8da5c7`, `5413ec1` — invoicing: Needs-attention/calendar-split UX, motion/animation polish, the "Check Splose invoicing" watch (migration 110), invoice-follows-calendar-until-sent (migration 109), client-event lookup index (migration 111).

No subsystem changed that has no tracker feature at all (invoicing/billing already has none, as in every prior night).

## 7. Technical detail

**The window-detection mistake, in full (sixth occurrence)**

Setup step 5 of `scripts/nightly-audit/PROMPT.md` reads: "Note the last audit date from `docs/qa/nightly/` (newest `YYYY-MM-DD.md`). ... On the first run, treat the last 14 days as the window." This session's bootstrap checked out `origin/develop` into a fresh local branch (`nightly-audit-work`), where `docs/qa/nightly/` contains only `README.md` — every dated brief lives exclusively on `origin/claude/nightly-audit`. Finding no dated brief, this session initially proceeded under a 14-day/130-commit assumption. The error was caught by directly inspecting `origin/claude/nightly-audit`, which shows a continuous run history back to 2026-11-15 with 2026-12-05 as the actual last audit — the sixth consecutive night this exact mistake has occurred (2026-12-01 through 2026-12-06, per each prior night's own §7).

**Correction applied:** feature verification (locate/guard/test/classify) had already started under the wrong framing, but no incorrect "addressed this window" text was written to any file before the correction — all 13 STATUS.md files in this delivery use the correct window (`2d81cc7..9e4a09b`, 17 commits). The delivery branch is built on top of `origin/claude/nightly-audit`'s real history (fetched and checked out, not recreated from `develop`), so no prior audit history is discarded and no force-push is used.

**Report Templates test-count correction**

The 2026-12-05 brief recorded the integration run of `fca-reports.itest.js` + `progress-note-letters.itest.js` + `templates.itest.js` as "204/204 pass". Tonight's independent re-verification — run twice, once during feature research and once again directly against a separate isolated database — consistently gets **123/123 pass** for the same three files. Since none of the 17 commits in this window touch any of those files, the test count could not have changed between the two audits; 123 is treated as the accurate count and 204 as a documentation error in the 2026-12-05 brief, not a regression. No action needed beyond this correction.

**Setup**
- `git fetch origin develop` + `git checkout -B nightly-audit-work origin/develop` — clean working tree, no conflicts.
- `ls backend/node_modules/.bin/jest` — present. `service postgresql status` was `down`; started it with `service postgresql start` per the Setup instructions (no `npm ci`/`npm install` run).
- `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — succeeded: 13 features, 19 tasks.

**Tests run tonight, per-feature (targeted, never a complete-suite command during feature verification)** — see §3's table for the authoritative counts; verification work was parallelised across four background research passes plus this session's own direct work, each using an isolated `DB_NAME=therapy_scheduler_audit[_fN]` database.

**Weekly deep run (today is Sunday UTC)**
- `npm test` (full unit suite): **244 suites passed, 1 failed, 245 total; 6279 tests passed, 12 skipped, 1 failed, 6292 total.** The one failure is `tests/onboarding-document-reader.test.js` — `Cannot find module '@tesseract.js-data/eng/package.json'`, a package declared in `backend/package.json` but absent from `node_modules` in this sandbox. Not a code defect; `npm install` is not permitted for this audit. Unchanged from every prior night's finding.
- `npm run test:integration` (full integration suite, `DB_PASSWORD=audit`, default `therapy_scheduler_test` database): **93 suites passed, 2 failed, 95 total; 1407 tests passed, 2 failed, 1409 total.**
  - `tests/integration/splose-draft-sync.itest.js` — one test ("auto-sync — the queue writes itself after a quiet period") failed under the full suite's concurrent load; confirmed clean on an immediate isolated re-run (23/23 pass across the two files re-run together). Timing flake, not a defect.
  - `tests/integration/readonly-and-hardening.itest.js` — the D-6/D-7 "storage failure behaviour" case fails consistently, in the full run and again in isolation: the test simulates an unwritable storage directory with `fs.chmodSync(dir, 0o000)`, but this sandbox's test process runs as `root` (confirmed via `whoami`), and root bypasses Linux DAC permission checks — the write succeeds (201) instead of failing, so the assertion expecting >= 500 fails. Environment artifact, not a `profile-routes.js` defect — see §2 item 2 for why this may also mean the real behaviour has never been verified in CI.
  - The original background run of this suite hit this session's 30-minute background-task limit mid-run and was killed; it was restarted with a longer timeout and ran to completion. No test content was lost — the first attempt's partial output was discarded, not merged.

**Could not locate**
- No client-facing appointment-reminder code anywhere in `backend/` (Automated Reminders) — unchanged.
- No SharePoint wiring for onboarding documents specifically (Portal Onboarding Workflow) — unchanged.
- No written tracker description for "Stage 3" (Portal Onboarding Workflow), though `onboarding-journey.js` already has a working, undocumented concept for it.

**Open questions for the team**
- The window-detection bug fix (§2 item 1, §4 prompt 1) — needs a human or a session authorised to edit `scripts/`; this audit cannot.
- Whether the CI runner executes integration tests as root (§2 item 2, §4 prompt 2) — if so, `readonly-and-hardening.itest.js`'s D-6/D-7 case has likely never genuinely passed anywhere, only appeared to.
- Portal Onboarding Workflow Stage 2 (SharePoint) and Stage 3 scope — unchanged, now unresolved across multiple nights.
- Which subsystem the "Professional Development" card is meant to track — unchanged, now unresolved for 3 nights.
- Whether `@tesseract.js-data/eng` should be added to this environment's setup script so the OCR document-reader test can run on future nights — unchanged.
- A small frontend documentation nit surfaced tonight while auditing Clinical resources (not affecting its evidence label): the `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->` banner in `mockup_v3.html` at line 5531 sits in front of the unrelated Purchasing-queue section; the real Resources tab (`id="view-resources"`) is at line 5638 with no banner of its own, breaking the repo's own "grep the TAB banners to navigate" convention.

**Write-back**: `post-tracker.mjs /tmp/writeback.json` ran from `backend/` after this brief was finalised — see the commit for its result line.
