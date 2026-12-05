# Nightly tracker audit — 2026-12-05

## 1. Status line

**RAN**, with one process incident the team should know about (see §7).
2026-12-05T18:11:03Z UTC (tracker fetch). Code audited: `origin/develop` at
commit `2d81cc7`. **Last audit: 2026-12-04** (commit `172c30d`) — found on
the never-merged `origin/claude/nightly-audit` branch, not on a fresh
`develop`-based checkout (which only ever carries
`docs/qa/nightly/README.md`; the dated briefs only ever live on
`claude/nightly-audit`, since that branch's PRs are never merged). The real
change window is `172c30d..2d81cc7`: **one commit**, and it touches only
invoicing/billing files unrelated to any of the 13 tracker features — see
§6.

**This session made the exact same mistake as 2026-12-01, 2026-12-02,
2026-12-03 and 2026-12-04 — the fifth consecutive night.** This checkout
checked its fresh `develop`-based branch for the newest dated brief, found
none, and proceeded under a mistaken 14-day lookback (120 commits) before
the error was caught — after all 13 features had already been verified
against current code, but before the branch was pushed, so no incorrect
history reached `origin/claude/nightly-audit`. See §7 for exactly what
happened and what was corrected.

Every evidence label, test count and guard finding below was independently
re-verified against the **current** code (commit `2d81cc7`) tonight and is
accurate regardless of the window mistake — **all 13 labels are unchanged
from 2026-12-04.** Only the "addressed this window" and "what changed"
framing was initially wrong and has been corrected throughout.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 5** ·
**needs-refinement 3** · **built-untested 1** · **untouched 2** ·
**broken 0**.

Today is Saturday UTC, so this was not a weekly deep-run night; the
complete suites were not run.

## 2. Do this first

1. **Fix the window-detection bug in `scripts/nightly-audit/PROMPT.md` —
   now five nights running.** Setup step 5 says "Note the last audit date
   from `docs/qa/nightly/`" without naming a branch. A fresh
   `develop`-based checkout's own `docs/qa/nightly/` never has a dated
   brief (they only ever live on `claude/nightly-audit`, whose PRs are
   never merged back to `develop`), so every night wrongly concludes it's
   the first-ever run. This audit is not permitted to edit anything outside
   `docs/qa/nightly/`, so it cannot fix this itself — see the exact prompt
   in §4. Recommended on 2026-12-02, -03, -04 and now -05, not yet applied.
2. **Portal Onboarding Workflow** — two open design questions: does Stage 2
   still need separate SharePoint storage now the dynamic employee-contract
   piece already works, and what is Stage 3 actually meant to cover?
   Neither is a code defect — both need a human decision.
3. **Portal - Splose - Outlook | Integration Works (Calendar/Booking tab)**
   — fully built and tested, but the only browser check on record is
   months old and predates essentially all of this subsystem's recent
   rework. This is the tab every therapist uses daily.
4. **Employee Personal Page (My Profile Tab)** — the leave and CPD
   request-and-approval workflow has zero automated test coverage
   (documents and credentials on the same page *are* tested). This is an
   owner-permission and employee-data path.
5. **Professional Development** — this tracker card is ambiguous: it could
   mean the CPD-approval workflow on My Profile, or the professional-
   development catalogue in the Resource Hub. Both exist, both work, but
   the card can't carry one honest evidence label until it's clear which
   one it tracks (or it's split into two cards).

No `broken` items tonight, and no disagreement where the tracker claims
*more* than the evidence supports. The two disagreements found both run the
other way — see §3 (Clinical resources, Inductions, both understated by the
tracker's `idea` stage).

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting + calendar API built, guarded, tested; mobile app's own screens live in a different project so nothing here proves the on-device pilot works | 187/187 pass · 34/34 pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, huge passing test suite; only browser check is months old, predates recent rework | 764/764 pass · 155/155 pass |
| Automated Reminders | idea | needs-refinement | Therapist Snapshot built & tested but missing the minimise control; Automated Client Appt Reminders has no code at all | 5/5 pass · 9/9 pass |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 built & tested but never browser-checked; Stage 2's SharePoint piece is genuinely missing; Stage 3 undefined | 653/654 pass (1 couldn't run, env gap) · 218/218 pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, live E2E spec covers the tab | 398/398 pass (+12 skipped) · 168/168 pass |
| Inductions | idea | **proven** | Learning/induction system built, guarded, 271+68 tests pass, live E2E spec covers owner + learner views | 271/271 pass · 68/68 pass |
| Professional Development | idea | needs-refinement | Ambiguous between two real, separately-built, differently-tested subsystems — needs a tracker decision | (see the two candidate features) |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD/documents built & guarded; documents+credentials are tested, leave+CPD approval has no test at all | documents/credentials tested via 3 shared itest files; leave/CPD: none |
| Interactive Assessments | idea | tab-unproven | Assessment tab built, guarded (admin correctly excluded from clinical data), fully tested; never browser-checked | pass (shared run, see §7) · 122 combined pass |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA/Progress Letter/Client Agreement Form all built, guarded, fully tested; none ever browser-checked | pass (shared run, see §7) · 204/204 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Finance tab + payroll automation built, guarded, fully tested; neither ever browser-checked (only the older Accounting tab was, months ago) | 79/79 pass · 31/31 pass |

## 4. Prompts for the morning

**1 — fix the window-detection bug (no Opal skill — this is the audit
tooling, not the portal):**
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
caught before pushing. This exact fix has now been recommended by FIVE
consecutive nightly briefs (2026-12-02 through 2026-12-05) without being
applied.
```

**2 — Portal Onboarding Workflow**
```
/opal-critical
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md.
Decide with the team whether Stage 2 still needs separate SharePoint storage
now that the dynamic employee-contract piece (backend/onboarding-contract-docx.js)
already reads the Letter of Offer and fills in remuneration etc., and write
down what Stage 3 is meant to cover (no description exists in the tracker
yet). This is a decision task, not a bug fix — no code change needed first.
```

**3 — Portal - Splose - Outlook | Integration Works**
```
/opal-feature
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Walk through booking a client on the Calendar tab: confirm travel time
auto-calculates, the "saved but not synced" indicator appears and clears on
sync, and the Portal/Splose booking ends up matching both ways. Log the
result in docs/qa/BROWSER_QA_RESULTS.md — the current entry predates this
subsystem's recent rework.
```

**4 — Employee Personal Page (My Profile Tab)**
```
/opal-critical
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md.
Add an integration test in backend/tests/integration/ (follow the pattern in
documents.itest.js) covering: a therapist submits a leave request, a
non-owner gets 403 on approve, the owner approves it, and the status
updates. Repeat for CPD — both share backend/profile-routes.js's
canApprove() gate.
```

**5 — Professional Development**
```
/opal-feature
Read docs/qa/nightly/features/professional-development/START.md. This card
is ambiguous between the CPD-approval workflow on My Profile and the
professional-development catalogue in the Resource Hub. There's no code
task here yet — get a decision on which one this card tracks (or split it
into two cards) before doing any further work on it.
```

## 5. Ideas without a start

No feature's evidence label changed tonight — all 13 are unchanged from
2026-12-04 (independently re-verified, not merely carried forward). Per the
agent prompt's rule, `START.md` is rewritten only when a label changes or a
feature newly reaches/leaves `proven`; neither happened, so every `START.md`
in `docs/qa/nightly/features/` is untouched tonight. Only each `STATUS.md`
was refreshed, to record tonight's independent re-confirmation and the
correct (empty) change window.

## 6. What changed since last audit

**One commit** touched `backend/` or `frontend/current/` in the real window
(`172c30d..2d81cc7`, 2026-12-04 to 2026-12-05):

- `2d81cc7` — "feat(invoicing): travel lines show the drive itself, timed —
  not the session's 11:30." Touches `backend/billing/invoice-lifecycle.js`,
  `backend/billing/travel-line-source.js`, `frontend/current/invoicing.js`,
  a `mockup_v3.html` asset-pin bump, and three test files. **No tracker
  feature covers this** — invoicing/billing is a mature, already-shipped
  subsystem, not one of the 13 tracker "idea" cards. It does not touch any
  of the 13 features' located files, so "addressed this window" is **no**
  for all 13 tonight.

(The 120-commit, 14-day list this session initially pulled under the window
mistake is not reproduced here — every one of those commits predates
2026-12-04's audit and was already covered by that or an earlier night's
run. See §7.)

## 7. Technical detail

**The window-detection mistake, in full**

Setup step 5 of `scripts/nightly-audit/PROMPT.md` reads: "Note the last
audit date from `docs/qa/nightly/` (newest `YYYY-MM-DD.md`). ... On the
first run, treat the last 14 days as the window." This session's bootstrap
checked out `origin/develop` into a fresh local branch, where
`docs/qa/nightly/` contains only `README.md` — every dated brief lives
exclusively on `origin/claude/nightly-audit`, whose pull requests are never
merged back to `develop`. Finding no dated brief, this session concluded
(wrongly) that it was the first-ever run, computed a 14-day window
(2026-11-21 onward, 120 commits), and proceeded to verify all 13 features
and generate feature folders under that mistaken framing.

The error was caught **after** all 13 features had been located, guard-
checked and test-run against the current codebase (that evidence is
unaffected and stands), but **before** `git push`. On inspecting
`origin/claude/nightly-audit` directly, this session found a continuous
run history back to 2026-11-15, with 2026-12-04 as the actual last audit,
and — per that brief's own §7 — this is the fifth consecutive night the
identical mistake has occurred (2026-12-01 through 2026-12-05).
**Correction applied:** the local `claude/nightly-audit` branch was reset
to build on top of `origin/claude/nightly-audit`'s real tip rather than
`develop`, so no history was lost and no force-push was needed; the 13
`STATUS.md` files were rewritten to reflect the correct one-commit window
(all "addressed" become `no`); `START.md` files were left untouched because
no label actually changed; this brief was rewritten with accurate framing;
and the tracker write-back (§ below) was re-posted with a corrected summary.

Independent re-verification tonight reached **the same evidence label for
all 13 features** as 2026-12-04's audit, which is strong cross-session
confirmation that the labels themselves are sound even though tonight's
first-pass framing was not.

**Setup**
- `git fetch origin develop` + `git checkout -B nightly-audit-work
  origin/develop` — clean working tree, no conflicts.
- `ls backend/node_modules/.bin/jest` — present. `service postgresql status`
  was `down`; started it with `service postgresql start` per the Setup
  instructions (no `npm ci`/`npm install` run).
- `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — succeeded:
  13 features, 19 tasks.

**Tests run tonight** (all from `backend/`, each a named-file invocation,
never a complete-suite command):
- Unit: 134 files covering every located feature — **3,467 passed, 0
  failed** (12 skipped in the resource-hub batch). One file,
  `tests/onboarding-document-reader.test.js`, could not run:
  `Cannot find module '@tesseract.js-data/eng/package.json'`. This package
  is declared in `backend/package.json` but absent from `node_modules` in
  this sandbox. Not a code defect — reinstalling it requires `npm install`,
  which this audit is not permitted to run. Flagged, not treated as
  `broken`.
- Integration (`DB_NAME=therapy_scheduler_audit[N]`, each isolated and
  appended with `_test` by `tests/integration/env.js`): 53 files — **887
  passed, 0 failed**.

**Could not locate**
- No client-facing appointment-reminder code anywhere in `backend/`
  (Automated Reminders).
- No SharePoint wiring for onboarding documents specifically (Portal
  Onboarding Workflow) — SharePoint integration exists, but for the
  Resource Hub (`backend/resource-library-routes.js`), unrelated to
  onboarding.
- No single file obviously answers "what is Stage 3" for Portal Onboarding
  Workflow — flagged as an open question, not guessed at.

**Open questions for the team**
- The window-detection bug fix (§2 item 1, §4 prompt 1) — this needs a
  human or a session authorised to edit `scripts/` to apply it; this audit
  cannot.
- Portal Onboarding Workflow Stage 2 (SharePoint) and Stage 3 scope.
- Which subsystem the "Professional Development" card is meant to track.
- Whether a Contractor Timesheets subsystem and an `Assist` AI-assistant
  subsystem (both with real recent history, neither with a tracker card)
  should get cards of their own — noted by this session while the window
  was still (wrongly) believed to be 14 days; not re-verified under the
  correct 1-commit window since neither is new tonight.
- Whether `@tesseract.js-data/eng` should be added to this environment's
  setup script so the OCR document-reader test can run on future nights.

**Write-back**: `post-tracker.mjs /tmp/writeback.json` ran twice — once
under the mistaken framing (`13 features posted, 0 already posted tonight,
brief posted`), and again after correcting `brief.summary` to remove the
false "first run" claim (the per-feature `claude_update` / `next_action`
text never mentioned the window and needed no change, so the tool correctly
skipped re-posting them: `0 features posted, 13 already posted tonight,
brief posted`). Both runs are idempotent per the tool's own design; the
brief text visible on the tracker now reflects the corrected summary.
