# Nightly tracker audit — 12 December 2026

## 1. Status line

**RAN** — 2026-12-12, 18:10 UTC. Commit audited: `5bcac10` (branch `develop`).
13 features in the tracker, all checked.

**Last audit: 2026-12-11, at the same commit (`5bcac10`).** Nothing has
landed on `develop` since then — the real change window is **zero commits**.
This session's bootstrap checked out a fresh `origin/develop` and so could
not see `docs/qa/nightly/` on the never-merged `claude/nightly-audit`
branch; it treated tonight as a first run and used a 14-day lookback
instead of the true zero-commit window. That mistake is corrected here and
in every feature folder — see §7. Last night's own brief flagged that the
same mistake happened on 2026-12-10 too, so this is now a three-night streak
of the same bootstrap bug; it needs a real fix, not another nightly
correction.

| proven | tab-unproven | built-untested | needs-refinement | broken | untouched |
|---|---|---|---|---|---|
| 2 | 6 | 2 | 0 | 0 | 3 |

Unchanged from 2026-12-11 — this is a quiet-night re-verification of
unchanged code, not a review of new work. Every one of tonight's 13
evidence labels was independently re-derived (fresh locate, guard-check and
targeted test run) and matches last night's label exactly. No guard was
found missing, no test failed, and no code errored on a syntax check.

## 2. Do this first

Nothing is broken, and nothing in the tracker claims more than the code
proves — every one of tonight's thirteen cards still sits at the tracker's
earliest stage, "idea", even where the code is already built and tested. So
there are no overclaiming cards to flag. The five items below are the ones
where solid, tested backend code exists but nobody has actually looked at the
screen in a browser recently — the highest-value gap tonight, because a
passing test suite cannot tell you the page renders.

1. **Calendar / booking (Portal–Splose–Outlook sync).** Scheduling, travel
   time, and the two-way Splose match are built and pass well over 200 tests,
   but the only browser check on record predates this area's heaviest recent
   rework by more than four months.
2. **Onboarding — admin journey board.** The Letter of Offer and the dynamic
   employee contract are built and fully tested, but the admin-facing journey
   board itself has never been checked in a browser, and the planned
   SharePoint write-path doesn't exist yet.
3. **Mobile Case Noting pilot.** The dictation → AI summary → save-to-portal
   backend is built, properly secured, and fully tested, but the on-device
   screens live in a separate app this audit cannot see — someone needs to
   actually use the pilot on the test device.
4. **Clinical report overlays (FCA, Progress Letter, Client Agreement Form).**
   All three are built, guarded, and covered by 749 passing tests, but none
   has been confirmed to actually open and render for a test client.
5. **Assessment tab (WHODAS 2.0).** The only assessment that is actually
   built is correctly built and tested — the rest are honestly marked as not
   yet implemented — but nobody has opened the Assessment screen in a
   browser to confirm it.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | Letter of Offer + contract built & tested; journey board + SharePoint path unproven | 118 unit + 59 integration, all pass |
| Automated Reminders | idea | untouched | Client-reminder send never started; bundled Snapshot sub-task already built | Snapshot: 5 unit + 9 integration, all pass |
| Professional Development | idea | built-untested | Two CPD systems; Resource Hub's tested, My Profile's has zero test coverage | Resource Hub: 33 integration pass; My Profile CPD: none |
| Report Templates | idea | tab-unproven | FCA/Letter/Agreement Form built & tested; never opened in a browser | 626 unit + 123 integration, all pass |
| Portal–Splose–Outlook Integration | idea | tab-unproven | Scheduling/sync built & tested; only browser proof is 4+ months stale | 210 unit + 72 integration, all pass |
| Xero Integration Works | idea | tab-unproven | Finance/payroll backend built & tested; dashboard & payroll screen unproven | 79 unit + 39 integration, all pass |
| Update Opal Docs Register | idea | untouched | Confirmed non-coding SharePoint/Excel task — nothing to locate | none applicable |
| Password Master Document | idea | untouched | Confirmed OneDrive-document task — nothing to locate | none applicable |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 built & tested; catalogue never opened in a browser | 399 unit + 81 integration, all pass |
| Employee Personal Page (My Profile) | idea | built-untested | Documents/credentials tested; leave/CPD approval has zero tests | 81 unit + 25 integration pass (none cover approval) |
| Inductions | idea | **proven** | Builder, AI helper, learner/Splose dashboards built, tested, E2E-proven | 271 unit + 68 integration pass; `tutorials.spec.js` |
| Clinical resources | idea | **proven** | Resource Hub & clinical pipeline built, tested, browser-proven | 398 unit + 168 integration pass; E2E + QA log |
| Opa Mobile Companion | idea | tab-unproven | Case-noting/calendar backend built & tested; on-device pilot unproven | 170 unit + 3 integration, all pass |

## 4. Prompts for the morning

**1. Calendar / booking browser check**
```
/opal-feature
Walk through booking a session, confirming travel time, triggering the
"changes saved but not synced" indicator, and checking the Splose two-way
match, as a therapist on staging. Located files: backend/splose-sync-routes.js,
sync-settings-routes.js, splose-draft-sync.js, outlook-oauth.js,
frontend/current/splose-sync.js, sync-settings.js, travel.js. Log a fresh,
dated entry in docs/qa/BROWSER_QA_RESULTS.md. Done means: that log entry
exists and is dated this week.
```

**2. Onboarding admin journey board**
```
/opal-feature
Confirm what "store documents in SharePoint" should mean for Stage 2 of
Portal Onboarding Workflow (no SharePoint write-path exists in code today),
then open the admin journey board in a browser as an admin and log a QA
entry. Located files: backend/onboarding-journey-routes.js,
onboarding-pack-routes.js, frontend/current/onboarding-journey.js. Done
means: a dated docs/qa/BROWSER_QA_RESULTS.md entry for the journey board.
```

**3. Mobile Case Noting pilot**
```
/opal-critical
On the test device, dictate a case note end to end, confirm the AI summary
follows the clinical pathway, and confirm it saves into the portal. Located
backend files: backend/mobile-routes.js, case-note-routes.js,
clinical-note-provider.js (already routed through backend/ai/ai-gateway.js
only). Log the result in the browser QA file; this is CRITICAL level because
it touches clinical data and the AI gateway.
```

**4. Clinical report overlays browser check**
```
/opal-feature
Open the FCA, Progress Letter, and Client Agreement Form overlays for a test
client in a browser. Located files: backend/fca-routes.js, letter-routes.js,
templates-routes.js, frontend/current/fca.js, letter.js, templates.js. Log
the result in docs/qa/BROWSER_QA_RESULTS.md. Done means: all three overlays
have a dated entry.
```

**5. Assessment tab browser check**
```
/opal-feature
Open the Assessment catalogue and complete a WHODAS 2.0 assessment in a
browser. Located files: backend/whodas-routes.js, assessments-routes.js,
frontend/current/whodas.js, assessment.js. Log the result in
docs/qa/BROWSER_QA_RESULTS.md.
```

## 5. Ideas without a start

No feature folder is new tonight — all 13 already existed from prior nights
(see §1 and §7; this session's bootstrap just couldn't see them at first).
Every `STATUS.md` was rewritten tonight as usual, from an independent
re-check; none of the 13 evidence labels changed from 2026-12-11, and no
`START.md` changed in substance.

Two folders have a `START.md` that is not a coding starting point at all,
because the idea itself isn't portal code (unchanged from previous nights):
- **Update Opal Docs Register** — an Excel/SharePoint register to build out;
  nothing to start in this repository until someone decides it should move
  into the portal.
- **Password Master Document** — a OneDrive credential document; nothing to
  start here until someone decides it should become an in-portal vault
  (which would then be CRITICAL-level work).

## 6. What changed since last audit

**Nothing.** Last audit was 2026-12-11 at commit `5bcac10`; tonight's audit
is also at `5bcac10`. Zero commits have landed on `develop` since then.

The analysis below used a 14-day lookback (2026-11-28 to 2026-12-12, 237
commits touching `backend/` or `frontend/current/`) because tonight's
session believed — wrongly, see §1/§7 — that no prior audit existed. It is
kept here as useful background on what has landed recently, but none of it
is "since last audit": all 237 commits predate or are part of the code both
last night's and tonight's audit already examined.

**By subsystem, grouped (background, not new-since-last-night):**
- **Invoicing & billing** — by far the largest share of the window: invoice
  lifecycle (revert, bulk send, manual paid/cancel), the G1–G4 "addons" fix
  series, split-screen invoicing, travel/km handling, calendar billing-status
  icons, "Needs attention" fixes. **No tracker feature covers this area at
  all** — it is under active, heavy development with no card tracking it.
- **Calendar** — drag-to-create, multi-day event spans, event panel fixes,
  cancel-vs-delete. Ties into the Splose/Outlook card's "Multi Calendar
  Rules" task.
- **Splose sync** — draft sync, activity sync, case-chooser display fix.
  Ties into Portal–Splose–Outlook Integration Works.
- **Onboarding** — professional-applicant emails, onboarding pack/journey
  routes. Ties into Portal Onboarding Workflow, and incidentally touched
  `onboarding-induction.js` (Inductions).
- **Xero** — one fix, requesting granular OAuth scopes. Ties into Xero
  Integration Works.
- **Outlook** — a title-guard fix for cancelled sessions. Ties into
  Portal–Splose–Outlook Integration Works.

No commits in the window touched Clinical resources, Report Templates (until
one scoping commit, see below), Interactive Assessments (same), Employee
Personal Page, Professional Development, Automated Reminders, or Opa Mobile
Companion's case-noting path, other than the single caseload-scoping commit
`feea32e` which touched `fca-routes.js`, `letter-routes.js`,
`templates-routes.js`, `whodas-routes.js`, and `assessments-routes.js`
together, and three commits (`37c1211`, `59e2afa`, `ff735c7`) touching the
mobile case-noting backend.

**Flag for the team:** the Invoicing & Billing subsystem has had ~150+ of
this window's 237 commits and no tracker card. If this audit should be
checking it nightly too, it needs a feature card; right now it is invisible
to this process.

## 7. Technical detail

**Recurring bootstrap bug — needs a real fix.** This session's bootstrap
instructions (from the scheduled task, not from `PROMPT.md` itself) ran
`git fetch origin develop` then `git checkout -B nightly-audit-work
origin/develop` before reading `PROMPT.md`. Because the nightly audit's
output lives only on the never-merged `claude/nightly-audit` branch (the
PR is never merged, per the hard limits), checking out a fresh `develop`
makes `docs/qa/nightly/` look empty, so Setup step 5 ("note the last audit
date") finds nothing and the session wrongly treats every night as a first
run with a 14-day lookback. 2026-12-11's brief reports hitting this same
bug and self-correcting it after the fact ("this session made the same
mistake as every night before it"); today's run is now a known third
occurrence (2026-12-10, 2026-12-11, 2026-12-12). This time it was caught
and corrected before commit (see §1, §5, §6, and the correction note added
to the top of every feature's `STATUS.md`) by fetching
`origin/claude/nightly-audit` directly and comparing commit hashes, rather
than trusting the `develop`-only checkout. **Recommended real fix:** the
scheduled task's bootstrap should check out (or at least fetch and diff
against) `origin/claude/nightly-audit`'s `docs/qa/nightly/` tree — not
`origin/develop` — before Setup step 5 runs, or step 5 itself should
explicitly fetch that branch rather than assuming the current working tree
has the prior history. All 27 historical dated briefs (2026-11-15 through
2026-12-11) were restored into this commit from `origin/claude/nightly-audit`
so they are not lost to the force-push in §Deliver.

**Setup.** PostgreSQL was found stopped and was started
(`service postgresql start`) before any test ran. `backend/node_modules`
was already present. Tracker snapshot pulled via
`NODE_USE_ENV_PROXY=1 SUPABASE_URL=$SUPABASE_URL node
../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — 13 features,
19 tasks.

**Verification work was split across four parallel sub-agents**, each taking
3–4 features through the full locate → guard-check → targeted-test →
classify → compare sequence and writing their own `STATUS.md`/`START.md`
files. No complete suite (`npm test`, `npm run test:integration`,
`npm run test:e2e:local`) was run anywhere — today is Saturday UTC, not the
Sunday weekly deep-run night.

**Concurrency caveat.** PROMPT.md's example integration command hard-codes
`DB_NAME=therapy_scheduler_audit`. Running that literally from four parallel
sub-agents at once caused at least one observed spurious integration-test
failure (a 401 from a cross-run truncate colliding with another sub-agent's
test, on `resource-hub-r2.itest.js`) that cleared cleanly on an immediate,
isolated re-run. Two sub-agents worked around this by suffixing their own
`DB_NAME` (e.g. `therapy_scheduler_auditg2`, `..._g3`); all integration
results reported above are the clean, isolated re-run results, not the first
colliding run. **Recommendation for future nightly runs:** either run
verification serially, or give each parallel worker its own `DB_NAME` suffix
from the start, rather than the shared literal name in the PROMPT.md example.

**Other things noted, not escalated:**
- Automated Reminders' tracker checklist ticks "Create minimise function on
  snapshot" as done, but no minimise control exists in
  `frontend/current/reports.js` or its modal markup — only a close button.
  Worth a person re-checking that tick.
- `backend/resource-ingestion-routes.js` and the OAuth-callback route in the
  Xero area use an inline role check rather than the usual
  `requirePermission`/`requireRole` middleware. Both are documented and
  functionally equivalent to the house pattern — noted, not flagged as
  `broken`.

**Write-back.** `scripts/nightly-audit/post-tracker.mjs` run against
`/tmp/writeback.json` covering all 13 features. Result: `post-tracker: 13
features posted, 0 already posted tonight, brief posted`.

**Open questions for the team:**
- The nightly audit's bootstrap needs a real fix so it stops losing its own
  history every night (see the recurring-bug note above) — worth a short
  task to change the scheduled task's bootstrap or `PROMPT.md` Setup step.
- Should Invoicing & Billing get its own tracker card, given the volume of
  work already landing there?
- For Password Master Document: should this become an in-portal credential
  vault (CRITICAL-level, since it would store login secrets), or stay a
  OneDrive document indefinitely?
