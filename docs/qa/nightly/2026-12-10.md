# Nightly tracker audit — 2026-12-10

## 1. Status line

**RAN.** 2026-12-10T18:26:26Z UTC. Code audited: `origin/develop` at commit `5bcac10`.
**Last audit: 2026-12-09** (same commit, `5bcac10`). The real change window
is `5bcac10..5bcac10`: **zero commits.** Nothing has landed on `develop`
since last night — this is a quiet-night re-verification, not a review of
new work.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 7** ·
**needs-refinement 0** · **built-untested 2** · **untouched 2** ·
**broken 0**. (2026-12-09 was proven 2 / tab-unproven 6 / needs-refinement
1 / built-untested 2 / untouched 2 / broken 0 — one feature moved out of
`needs-refinement` tonight: **Automated Reminders**' Snapshot half, to
`tab-unproven`. Not a regression — a more precise read of unchanged code;
see §3.)

Today is Thursday UTC, not the weekly deep-run night — only targeted tests
ran; no complete suite was executed.

## 2. Do this first

No `broken` items tonight, and — as every brief in this series has noted —
no disagreement where the tracker claims *more* than the evidence
supports, because every feature's tracker stage is already `idea`, the
lowest possible stage. One feature *does* have a disagreement worth
flagging where the tracker's own **checklist** (not its stage) understates
what the code does — see item 4.

1. **The window-detection bug in `scripts/nightly-audit/PROMPT.md` is
   still unfixed — at least the tenth consecutive night.** Setup step 5
   says "Note the last audit date from `docs/qa/nightly/`" without naming
   a branch, so a fresh `develop`-based checkout always concludes it's the
   first-ever run and defaults to a 14-day lookback — every real brief
   lives only on `origin/claude/nightly-audit`, whose pull request is
   never merged. Tonight this happened again: four parallel per-feature
   investigations were dispatched before the mistake was caught (the
   bootstrap checked `docs/qa/nightly/` on a `develop`-based branch, found
   only `README.md`, and concluded "first run"). It was caught mid-run, a
   `git fetch origin claude/nightly-audit` turned up the full history back
   to 2026-11-15, the two branches were merged (resolving every
   feature-folder conflict in favour of tonight's fresh investigation),
   and every affected STATUS.md's "Recency" section was corrected before
   this brief was written. No incorrect classification reached the
   tracker write-back — the correction only changed recency notes, never
   an evidence label. This audit cannot fix the root cause itself: its
   hard limits permit writes only under `docs/qa/nightly/`, and the fix
   belongs in `scripts/nightly-audit/PROMPT.md`. The exact edit needed is
   in §4.
2. **Portal - Splose - Outlook | Integration Works (Calendar/Booking
   tab).** Fully built and tested (236+ unit, 84+ integration tests passing
   in tonight's representative sample), and by a wide margin the
   most-changed subsystem in the repository's recent history (travel
   freezing, Cancel-vs-Delete, event-type swap, the Categorise action,
   Outlook push-sweep). The only browser check on record is still 4+
   months old and predates all of that work. This is the tab every
   therapist uses daily.
3. **Interactive Assessments and Report Templates (Case Notes panel).**
   WHODAS 2.0, the assessments catalogue, FCA and the Progress Letter are
   all built, guarded and fully tested; none has ever been checked in a
   real browser. Also still open: nothing in the tracker or the code
   confirms what "Client Agreement Form" maps to (best guess remains the
   `service_agreement` template type in `backend/templates/catalogue.js`)
   — worth a 10-second confirmation from a person.
4. **Portal Onboarding Workflow (Onboarding tab) — checklist disagrees
   with the code, not just the stage.** The tracker's own checklist marks
   "Add an editable preview," "Make preview/PDF/document downloads look
   identical," "Add a Send button that emails the letter," and "Make the
   employee contract dynamic" all as **not done** — tonight's
   re-verification found all four already built and covered by passing
   tests (253 unit + 61 integration tests). The admin onboarding journey
   board itself has still never been checked in a browser. SharePoint
   storage for Stage 2 genuinely was not built (no reference anywhere),
   and "stage 3" remains undefined in the tracker.
5. **Employee Personal Page (My Profile Tab).** The leave and CPD
   request/approval workflow is built and guarded (an inline role check,
   functionally correct but not the house `permissions.js` pattern), but
   has zero automated test coverage — documents and credentials on the
   same page are tested.

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting (AI, routed correctly through the AI gateway) + mobile calendar API built, guarded, tested; the mobile app's own screens live in a separate codebase, so nothing here proves the on-device pilot works | 13 unit files (275 tests) + 8 integration files (55 tests), all pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, guarded, large passing test suite (representative sample run, not exhaustive); only browser check is 4+ months old and predates the heaviest recent rework | 12 unit files (236 tests) + 8 integration files (84 tests), all pass — representative sample |
| Automated Reminders | idea | tab-unproven (Snapshot) / untouched (Appt Reminders) | Therapist Snapshot built, guarded (self-scoped by design) and fully tested; its "minimise animation" checklist item turns out to already be implemented (`reportPanelGenie`), so the real gap is the missing browser check, not missing code. Automated Client Appt Reminders has no code at all | 1 unit file (5 tests) + 2 integration files (9 tests) (Snapshot) · none (Reminders) |
| Portal Onboarding Workflow | idea | tab-unproven | Stage 1 (Letter of Offer) and Stage 2 (documents/contract) built and fully tested, including the dynamic-contract and send-by-email pieces the tracker's own checklist still marks undone; admin journey board never browser-checked; SharePoint storage never built; "stage 3" undefined in the tracker | 9 unit files (253 tests) + 3 integration files (61 tests), all pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, a real (if 4-month-old) browser check covers the tab | 398/398 unit (+12 skipped) · 168/168 integration |
| Inductions | idea | **proven** | Induction builder, AI helper (via the AI gateway), learner dashboard and the in-portal Splose training module all guarded and tested, proven end-to-end by `e2e/tests/tutorials.spec.js` | 266 unit + 133 integration tests pass; e2e spec exists, not re-run tonight |
| Professional Development | idea | built-untested | Genuinely ambiguous: two real, independently-built, unrelated CPD systems (My Profile `/api/profile/cpd` and Resource Hub `/api/rh2/cpd`+`/api/rh2/pd`) that never reference each other — needs a tracker decision | Resource Hub R2: part of tonight's integration run · My Profile CPD: no test |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD submit-and-approve is built and guarded (inline role check, functionally correct but not the house `permissions.js` pattern) with zero test coverage; documents/credentials are tested | documents + credential tests pass · leave/CPD approval: no test |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 and the assessments catalogue built, guarded, fully tested; never checked in a real browser | unit + integration tests pass (unchanged from 2026-12-09) |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA and the Progress Letter built, guarded, fully tested; Client Agreement Form's mapping to an existing document type is unconfirmed; none ever browser-checked | 15 unit files (626 tests) + 3 integration files (123 tests), all pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Financial Dashboard (owner-only) and Payroll Automation built, guarded, fully tested (Xero mocked throughout — no live calls made); neither ever browser-checked, only the older separate Accounting tab was, 4+ months ago | 7 unit files (77 tests) + 4 integration files (39 tests), all pass |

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
is caught by hand — which has now happened on at least ten consecutive
nights. Change step 5 to explicitly fetch origin/claude/nightly-audit and
check ITS docs/qa/nightly/ for the newest dated brief and its audited
commit hash, and change the Deliver section's `git checkout -B
claude/nightly-audit` so it builds on top of origin/claude/nightly-audit
(fetch + branch + commit), never silently risking prior audit history on
push. Flagged by at least the last two consecutive nightly briefs without
being applied.
```

**2 — Portal - Splose - Outlook | Integration Works**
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

**3 — Interactive Assessments & Report Templates**
```
/opal-feature
Read docs/qa/nightly/features/interactive-assessments/START.md and
docs/qa/nightly/features/report-templates/START.md. First confirm with a
person whether "Client Agreement Form" means the existing service_agreement
template in backend/templates/catalogue.js or something not yet built. Then,
as a therapist, open the Case Notes panel for a test client and generate a
preview of WHODAS 2.0, FCA, the Progress Letter and the confirmed Client
Agreement Form. Log each result in docs/qa/BROWSER_QA_RESULTS.md.
```

**4 — Portal Onboarding Workflow**
```
/opal-critical
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md. First,
re-check the tracker's Stage 1/Stage 2 checklist against the code: editable
preview, identical preview/PDF/doc rendering, send-by-email, and the
dynamic employee contract are all already built and tested (see STATUS.md)
— tick them off rather than re-building them. Then, as an admin, walk the
onboarding journey board end to end: create a record, generate the Letter
of Offer, mark it sent, verify it, then generate the Stage 2 contract. Log
the result in docs/qa/BROWSER_QA_RESULTS.md. Separately, get a decision on
whether Stage 2 still needs SharePoint storage, and write down what
"stage 3" is meant to cover.
```

**5 — Employee Personal Page (My Profile Tab)**
```
/opal-feature
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md.
Add an integration test (follow the pattern in
tests/integration/documents.itest.js) that submits a leave request as a
therapist, confirms it is invisible to another therapist, approves it as
owner, and asserts the resulting audit event. Repeat for a CPD request.
Along the way, consider moving the inline canApprove()/canViewAll() role
checks in backend/profile-routes.js into permissions.js, matching the
house pattern.
```

## 5. Ideas without a start

No feature folder changed classification tonight except one:

- **automated-reminders** — Snapshot's half moved from `needs-refinement`
  (2026-12-09) to `tab-unproven` tonight, because re-reading
  `frontend/current/reports.js` found the "minimise animation" checklist
  item the tracker still shows as undone is already implemented
  (`reportPanelGenie`, a scale-and-fade shrink toward the header icon).
  START.md was updated to point at a browser check instead of a build
  task for that half.

Every other folder's evidence label, and every other START.md, is
unchanged from 2026-12-09 — there was nothing to re-derive since no code
changed, only to re-confirm. **clinical-resources** and **inductions**
remain `proven`, still carrying their two-line "proven" START.md notes.
**password-master-document** and **update-opal-docs-register** remain
`untouched` by design (OneDrive document, Excel register) with START.md
files that say plainly no Claude Code session applies.

## 6. What changed since last audit

**Nothing.** The real window is `5bcac10..5bcac10` — `origin/develop` HEAD
is byte-identical to what the 2026-12-09 audit examined. Zero commits
landed on `backend/` or `frontend/current/` overnight. Every finding in §3
is therefore a fresh re-verification of unchanged code, not a review of
new work, and the one classification change (§5) came from reading the
code more carefully, not from a code change.

## 7. Technical detail

**Setup:** `backend/node_modules/.bin/jest` present; PostgreSQL `16/main`
already online on port 5432 (no start needed). Tracker fetch —
`node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → "13
features, 19 tasks".

**Window-detection bug, caught mid-run:** this audit's bootstrap (handed
down from the scheduler, not from `PROMPT.md`) checks out a fresh branch
from `origin/develop` and finds only `docs/qa/nightly/README.md` there —
no dated briefs — because every real brief lives only on
`origin/claude/nightly-audit`, whose pull request is never merged. Four
parallel per-feature investigations were dispatched under an incorrect
"first run, 14-day lookback" assumption before this was noticed. It was
caught when the first `git push` to `claude/nightly-audit` was rejected
("fetch first") — a `git fetch origin claude/nightly-audit` turned up 25
prior dated briefs (2026-11-15 through 2026-12-09) and a complete
13-feature folder set. The two branches were merged
(`git merge origin/claude/nightly-audit`, resolving every feature-folder
add/add conflict in favour of tonight's fresh investigation, correct since
STATUS.md/START.md are rewritten nightly by design), the real window was
recomputed as `5bcac10..5bcac10` (zero commits — `develop` has not moved
since the commit the 2026-12-09 brief already audited), and every affected
STATUS.md's "Recency" section was corrected in follow-up commits before
this brief was written. No incorrect classification reached the tracker
write-back — every correction touched only recency notes, never an
evidence label, and every underlying guard/test finding was independently
re-derived from the current code, not copied from the 2026-12-09 brief.

**Commands run:** per feature, `npx jest tests/<file>.test.js` for every
located unit test file, and `DB_NAME=therapy_scheduler_audit_<a|b|c|d>
DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/<file>.itest.js --runInBand` for every located
integration test file, run in four parallel, isolated investigations (one
per feature cluster, each with its own throwaway integration database to
avoid cross-talk). The two largest subsystems (Portal-Splose-Outlook
Integration, and to a lesser extent Opa Mobile Companion) were sampled
representatively rather than run file-by-file in full, and each STATUS.md
says explicitly which files were run versus which exist but weren't. No
complete suite, no E2E run, no deploy, no live Splose/Xero/Outlook/Azure
call. `node --check` passed on every backend file read.

**Could not locate:** the Opa Mobile Companion app's own screens (not in
this repository); a confirmed code mapping for "Client Agreement Form";
which subsystem "Professional Development" and "stage 3" of Portal
Onboarding Workflow are actually meant to track (both are open tracker
questions, not missing code).

**Open questions for the team:** (1) apply the window-detection fix in §4
item 1 — now flagged on at least ten consecutive nights; (2) name which
CPD system "Professional Development" tracks, or split the card; (3)
confirm the Client Agreement Form mapping; (4) decide whether Stage 2 of
onboarding still needs SharePoint storage and what "stage 3" covers; (5)
re-check the Stage 1/Stage 2 onboarding checklist against the code — four
items it marks undone are already built and tested; (6) consider moving
`clinical-resources` and `inductions` off the `idea` stage, since both are
`proven`; (7) consider re-checking Automated Reminders' "minimise
animation" checklist item, which already appears to be implemented.

**Tracker write-back:** `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. All 13 tracker cards' `claude_update`/`next_action` were updated,
each non-proven feature's Claude thread got its starter prompt (the two
`proven` features — Clinical resources, Inductions — got none, per the
script's contract), and one activity row per feature plus one workspace
row were added. No stage, environment, task, decision or any
person-written field was touched. This ran before the git push below, per
the standing instruction.
