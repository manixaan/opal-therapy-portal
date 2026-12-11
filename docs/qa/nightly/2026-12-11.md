# Nightly tracker audit — 2026-12-11

## 1. Status line

**RAN.** 2026-12-11T18:22:03Z UTC (tracker fetch). Code audited:
`origin/develop` at commit `5bcac10`. **Last audit: 2026-12-10** (same
commit, `5bcac10`) — found on the never-merged `origin/claude/nightly-audit`
branch, not on a fresh `develop`-based checkout (see §7 — this session made
the same mistake as every night before it). The real change window is
`5bcac10..5bcac10`: **zero commits.** Nothing has landed on `develop` since
last night — this is a quiet-night re-verification, not a review of new
work.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 7**
· **needs-refinement 0** · **built-untested 2** · **untouched 2** ·
**broken 0** — unchanged from 2026-12-10, once tonight's own mistakes
(below) were corrected.

Today is Friday UTC, not the Sunday weekly deep-run night — only targeted
tests ran; no complete suite was executed.

## 2. Do this first

No `broken` items tonight, and no disagreement where the tracker claims
*more* than the evidence supports — every feature's tracker stage is
already `idea`, the lowest possible stage.

1. **The window-detection bug in `scripts/nightly-audit/PROMPT.md` is
   still unfixed — at least the eleventh consecutive night.** Setup step 5
   says "Note the last audit date from `docs/qa/nightly/`" without naming
   a branch, so a fresh `develop`-based checkout always concludes it's the
   first-ever run and defaults to a 14-day lookback — every real brief
   lives only on `origin/claude/nightly-audit`, whose pull request is
   never merged. Tonight this happened again: four parallel per-feature
   investigations were dispatched under a wrong "first run" assumption,
   and a full writeback was posted to the tracker, before the mistake
   surfaced — only when the first `git push` to `claude/nightly-audit`
   was rejected ("stale info"). The fix needed is in §4, prompt 1. This
   audit cannot apply it itself — its hard limits permit writes only
   under `docs/qa/nightly/`.
2. **Employee Personal Page (My Profile Tab).** The leave-approval and
   CPD-approval actions (an owner approving a therapist's request) have
   **zero automated test coverage** anywhere in the repo, despite being
   the highest-risk part of the feature (RBAC + another person's data).
   The same gap exists in the overlapping "Professional Development" CPD
   system (see item 5) — see §7 for a caveat on this item's tracker
   message.
3. **Portal - Splose - Outlook | Integration Works (Calendar/Booking
   tab).** Fully built and tested (679 passing tests), but the only
   browser check on record (`docs/qa/BROWSER_QA_RESULTS.md`) is dated
   2026-08-01 — 4+ months old, predating the heaviest recent rework
   (travel freezing, Cancel-vs-Delete, event-type swap, the Categorise
   action, Outlook push-sweep, split-travel-invoice). This is the tab
   every therapist uses daily. Tonight's first pass incorrectly called
   this `proven` on the strength of that stale check; corrected to
   `tab-unproven` before this was committed (§7).
4. **Report Templates (Case Notes panel) — a new correction tonight.**
   FCA, Progress Letter, and now confirmed Client Agreement Form (served
   by the generic `backend/templates-routes.js`, not the unwired
   `backend/service-agreements/templates/` folder tonight's first pass
   searched) are all built, guarded and tested (774 tests). None has ever
   been checked in a real browser.
5. **Professional Development.** Two real, independently-built, unrelated
   CPD systems exist (`backend/profile-routes.js`'s `/api/profile/cpd`,
   and Resource Hub's `/api/rh2/cpd`) that never reference each other —
   needs a tracker decision on which (or both) this card tracks. The
   Resource Hub half is tested; the My Profile half shares item 2's
   zero-coverage gap.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting (AI, routed correctly through the AI gateway) + mobile calendar API built, guarded, tested; the mobile app's own screens live in a separate codebase, so nothing here proves the on-device pilot works | 207 pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, guarded, large passing test suite; only browser check is 4+ months old and predates the heaviest recent rework | 679 pass |
| Automated Reminders | idea | tab-unproven (Snapshot) / untouched (Appt Reminders) | Therapist Snapshot built, guarded (self-scoped by design) and tested, including a checklist item ("minimise animation") already implemented but still marked undone; Automated Client Appt Reminders has no code at all | 14 pass (Snapshot) · none (Reminders) |
| Portal Onboarding Workflow | idea | tab-unproven | Letter of Offer and the dynamic employee contract built, guarded, tested; admin journey board never browser-checked; SharePoint storage never built; "stage 3" undefined in the tracker | 169 pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, tested, browser-QA'd | 110 pass |
| Inductions | idea | **proven** | Induction builder, AI helper (via the AI gateway), learner dashboard and the Splose training module all guarded and tested, proven end-to-end by `e2e/tests/tutorials.spec.js` | 99 pass + e2e spec exists |
| Professional Development | idea | built-untested | Two unrelated CPD systems — Resource Hub's is tested; My Profile's submit-and-approve flow has zero test coverage | 79 pass (Resource Hub) · My Profile CPD: none |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Documents/credentials tested and browser-confirmed; leave/CPD approve-reject has no test at all | 32 pass; approve/reject: none |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 fully built and tested; the rest correctly marked source-required; never checked in a real browser | 72 pass |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | none expected |
| Report Templates | idea | tab-unproven | FCA, Progress Letter and Client Agreement Form (corrected tonight — see §7) all built, guarded, tested; none ever browser-checked | 774 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | none expected |
| Xero Integration Works | idea | tab-unproven | Financial Dashboard (owner-only, browser-QA'd) and Payroll Automation built, guarded, tested (Xero mocked throughout — no live calls made); only the payroll-setup screen still lacks browser/E2E proof | 95 pass |

## 4. Prompts for the morning

**1 — fix the window-detection bug (no Opal skill — this is the audit
tooling, not the portal):**
```
Edit scripts/nightly-audit/PROMPT.md's Setup step 5. It currently says
"Note the last audit date from docs/qa/nightly/ (newest YYYY-MM-DD.md)"
without naming a branch. A fresh develop-based checkout never has any
dated briefs there (they only ever live on origin/claude/nightly-audit,
since that branch's PRs are never merged), so every night risks concluding
it's the first-ever run under a wrong 14-day lookback unless the mistake
is caught by hand — which has now happened on at least eleven consecutive
nights, including once after a tracker writeback was already posted.
Change step 5 to explicitly `git fetch origin claude/nightly-audit` and
check ITS docs/qa/nightly/ for the newest dated brief and its audited
commit hash, and change the Deliver section's `git checkout -B
claude/nightly-audit` so it builds on top of origin/claude/nightly-audit
from the start, never risking prior audit history or a stale tracker
writeback on push. Flagged on every recent brief without being applied.
```

**2 — Employee Personal Page (My Profile Tab) and Professional Development**
```
/opal-critical
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md
(and docs/qa/nightly/features/professional-development/START.md for the
related CPD-system question). Add an integration test (follow the pattern
in tests/integration/documents.itest.js) that submits a leave request as a
therapist, confirms it is invisible to another therapist, approves it as
owner, and asserts the resulting audit event. Repeat for
/api/profile/cpd's submit-approve-reject flow — this single route family
covers both features' gap.
```

**3 — Portal - Splose - Outlook | Integration Works**
```
/opal-critical
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Log in to staging as a therapist and walk through booking a client on the
Calendar tab: confirm travel time auto-calculates to the next session, the
"saved but not synced" indicator appears before Sync and clears after, the
Portal and Splose booking end up matching both ways, a read_only user can
view the Master Scheduler/availability view-only, and the right-click
"Categorise" action sets an event's colour/legend row. Log the result in
docs/qa/BROWSER_QA_RESULTS.md — the current entry predates all of this
subsystem's recent rework.
```

**4 — Report Templates**
```
/opal-feature
Read docs/qa/nightly/features/report-templates/START.md. As a therapist,
open the Case Notes panel for a test client and generate a preview of
WHODAS 2.0, FCA, the Progress Letter, and the Client Agreement Form
(frontend/current/templates.js). Log each result in
docs/qa/BROWSER_QA_RESULTS.md. Separately — not blocking — raise with the
team whether the unwired backend/service-agreements/templates/ folder
should be removed now that templates-routes.js serves this for real.
```

**5 — Portal Onboarding Workflow**
```
/opal-critical
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md. The
Letter of Offer and dynamic employee contract are already built and
tested — don't re-build them. Walk the admin onboarding journey board end
to end as an admin: create a record, generate the Letter of Offer, mark it
sent, verify it, then generate the Stage 2 contract. Log the result in
docs/qa/BROWSER_QA_RESULTS.md. Separately, get a decision on whether Stage
2 still needs SharePoint storage, and write down what "stage 3" is meant
to cover.
```

## 5. Ideas without a start

No feature folder changed evidence label from 2026-12-10's committed
state tonight — once tonight's own window-detection and research mistakes
were corrected (§7), every label landed back where 2026-12-10 left it.
Nothing to re-derive since no code changed on `develop`, only to
re-confirm (and, for four features, to re-confirm *correctly* after a
flawed first pass). `clinical-resources` and `inductions` remain `proven`,
still carrying their two-line "proven" START.md notes.
`password-master-document` and `update-opal-docs-register` remain
`untouched` by design (OneDrive document, Excel register).

## 6. What changed since last audit

**Nothing.** The real window is `5bcac10..5bcac10` — `origin/develop` HEAD
is byte-identical to what the 2026-12-10 audit examined. Zero commits
landed on `backend/` or `frontend/current/` overnight. Every finding in §3
is therefore a fresh re-verification of unchanged code.

As on every recent brief: a large, mature NDIS billing/invoicing subsystem
(`backend/billing/*`, `backend/invoicing-routes.js`,
`frontend/current/invoicing.js`) continues to have no tracker feature of
its own. It did not change tonight (nothing did), but it's worth a person
finally deciding whether it needs a card — this has now been noted on
every recent night without a decision recorded.

## 7. Technical detail

**Setup:** `backend/node_modules/.bin/jest` present; PostgreSQL was found
stopped and started with `service postgresql start` (password `audit`).
Tracker fetch — `node ../scripts/nightly-audit/fetch-tracker.mjs
/tmp/tracker.json` → "13 features, 19 tasks".

**The window-detection mistake, in full (eleventh occurrence, and the
worst outcome yet).** This session's bootstrap checked out a fresh branch
from `origin/develop`, found only `docs/qa/nightly/README.md`, and
concluded "first run, 14-day lookback." Unlike most prior nights, this
was **not** caught before real work and a tracker writeback happened:
four parallel sub-agent investigations ran a full audit under the wrong
window, `docs/qa/nightly/{2026-12-11.md,LATEST.md,features/**}` were
written, `scripts/nightly-audit/post-tracker.mjs` was run (13 features
posted, including an assistant message carrying a starter prompt into
five features' Claude threads), and only then did `git push origin
claude/nightly-audit` fail ("stale info"). `git fetch origin
claude/nightly-audit` turned up 26 prior dated briefs (2026-11-15 through
2026-12-10) and a complete 13-feature folder set with different evidence
labels for four features. Comparing the two investigations line by line
found:
- **Portal - Splose - Outlook | Integration Works**: tonight's first pass
  called it `proven` without checking the date on the only browser
  evidence; it's 2026-08-01, 4+ months stale. Corrected to `tab-unproven`.
- **Report Templates**: tonight's first pass searched only
  `backend/service-agreement-routes.js` (named in the top-level
  `CLAUDE.md` map but **does not exist**) and concluded Client Agreement
  Form was unbuilt. It's actually built via `backend/templates-routes.js`
  (`service_agreement` template type, `backend/templates/service-agreement-map.js`,
  frontend `templates.js`) — 262 tests, re-run tonight and passing.
  Corrected; evidence label stays `tab-unproven` (now for all three tasks
  on the same unproven-in-browser basis, not "2 of 3 built").
- **Professional Development**: tonight's first pass checked only
  Resource Hub's `/api/rh2/cpd` and called it `tab-unproven`. It missed
  that `backend/profile-routes.js`'s separate `/api/profile/cpd` exists
  and has zero tests. Corrected to `built-untested`.
- **Portal Onboarding Workflow** and **Automated Reminders**: tonight's
  first pass classified these `needs-refinement` by reading the
  tracker's task `status: todo` literally — but every task on every one
  of the 13 features is `todo`; that field carries no signal here. Both
  corrected to the prior nights' established reading (`tab-unproven` /
  split `tab-unproven`+`untouched`), which looks at whether the *code*
  has a real gap, not the task metadata.

No incorrect classification was left standing in the committed brief —
every correction above was independently re-verified against the current
code tonight (guards re-read, the relevant tests re-run), not copied
blind from 2026-12-10. **One thing could not be corrected**: the tracker
writeback already sent an assistant message with a flawed starter prompt
to five features' Claude threads
(`portal-splose-outlook-integration-works`, `report-templates`,
`professional-development`, `automated-reminders`,
`portal-onboarding-workflow`) before the mistake was found.
`post-tracker.mjs` only ever inserts `feature_messages` rows and will
skip re-posting one for a feature already marked done for tonight's
`audit_date` — there is no sanctioned way to retract it. A corrected
writeback was sent afterward (same script, same hard limits) so every
feature's `claude_update`/`next_action` — which `post-tracker.mjs` always
refreshes regardless of idempotence — reflects tonight's final, corrected
state; only the earlier Claude-thread message for those five features is
stale. Anyone opening those five threads tonight should read the feature
card's current `claude_update`, or this brief, over the first message in
the thread.

**Commands run:** per feature, `npx jest tests/<file>.test.js` for every
located unit test file, and `DB_NAME=therapy_scheduler_audit{1,2,3,4}
DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/<file>.itest.js --runInBand` for every located
integration test file, run in four parallel, isolated investigations.
After the correction, `templates-routes.test.js`,
`templates-service-agreement-map.test.js`, `templates-clinical-maps.test.js`,
`templates-export-boundary.test.js`, `templates-appendices.test.js`,
`templates-frontend-guards.test.js`, `letter-template-map.test.js` (235
tests) and `tests/integration/templates.itest.js` (27 tests,
`therapy_scheduler_audit_final_test`) were run directly by the
coordinating session. No complete suite, no E2E run, no deploy, no live
Splose/Xero/Outlook/Azure call. `node --check` passed on every backend
file read.

**Could not locate:** the Opa Mobile Companion app's own screens (not in
this repository); which subsystem "Professional Development" and
"stage 3" of Portal Onboarding Workflow are actually meant to track (both
open tracker questions, not missing code).

**Open questions for the team:** (1) apply the window-detection fix in §4
item 1 — now flagged on at least eleven consecutive nights, and tonight
shows the cost of not fixing it (a stale message landed in five Claude
threads); (2) name which CPD system "Professional Development" tracks, or
split the card; (3) decide whether Stage 2 of onboarding still needs
SharePoint storage and what "stage 3" covers; (4) decide whether
`backend/service-agreements/templates/` (unwired) should be removed now
that `templates-routes.js` serves Client Agreement Form for real; (5)
consider moving `clinical-resources` and `inductions` off the `idea`
stage, since both are `proven`; (6) finally decide whether the
billing/invoicing subsystem (§6) needs a tracker card, after several
nights of this note going unactioned.

**Tracker write-back:** `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` was run
twice tonight. First, under the flawed initial pass, for all 13 features:
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. Second, after the correction, for just the 5 features whose
evidence label changed (`portal-splose-outlook-integration-works`,
`report-templates`, `professional-development`, `automated-reminders`,
`portal-onboarding-workflow`): `post-tracker: 0 features posted, 5 already
posted tonight, brief posted`. The script always `PATCH`es
`claude_update`/`next_action` before checking idempotence, so this second
run did refresh those two fields on all 5 to the corrected text — "0
posted" refers only to the Claude-thread message/activity row, which the
script correctly skipped re-sending since one was already posted tonight
for each (the stale-message limitation described above). No stage,
environment, task, decision or any person-written field was touched by
either run. Both ran before the (corrected) git push, per the standing
instruction.
