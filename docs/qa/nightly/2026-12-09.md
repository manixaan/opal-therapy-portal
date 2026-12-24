# Nightly tracker audit — 2026-12-09

## 1. Status line

**RAN.** 2026-12-09T18:26:33Z UTC. Code audited: `origin/develop` at commit
`5bcac10`. **Last audit: 2026-12-08** (commit `dbcedb8`) — found on the
never-merged `origin/claude/nightly-audit` branch, not on a fresh
`develop`-based checkout (see §7, "Process note" — this audit hit the same
long-standing bug the last several briefs have flagged, and had to recover
from it mid-run). The real change window is `dbcedb8..5bcac10`: **8
commits**, all from today, split between onboarding emails/journey work and
invoicing/calendar/Splose-sync work.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 6** ·
**needs-refinement 1** · **built-untested 2** · **untouched 2** ·
**broken 0**. (2026-12-08 was proven 2 / tab-unproven 5 / needs-refinement 3
/ built-untested 1 / untouched 2 / broken 0 — two features moved out of
`needs-refinement` tonight on fresh re-verification: Portal Onboarding
Workflow to `tab-unproven`, Professional Development to `built-untested`.
Neither is a regression; both are a more precise read of unchanged code.)

Today is Wednesday UTC, not the weekly deep-run night — only targeted tests
ran; no complete suite was executed.

## 2. Do this first

No `broken` items tonight, and no disagreement where the tracker claims
*more* than the evidence supports — every feature's tracker stage is
already `idea`, the lowest possible stage, so it cannot overstate anything.
Several features are built and tested well past "idea" and would benefit
from a stage update (see §3), but that is a tracker housekeeping note, not
an urgent item.

1. **The window-detection bug in `scripts/nightly-audit/PROMPT.md` is still
   unfixed — at least nine nights running.** Setup step 5 says "Note the
   last audit date from `docs/qa/nightly/`" without naming a branch, so a
   fresh `develop`-based checkout always concludes it's the first-ever run
   and defaults to a 14-day lookback. Tonight that mistake actually
   happened (three per-feature investigations ran under the wrong window
   before being caught and corrected — see §7), and a naive git merge of
   the two branches' histories would have silently discarded eight days of
   prior audit history if not handled carefully. This audit cannot edit
   anything outside `docs/qa/nightly/` to fix the root cause — see the
   exact prompt in §4.
2. **Portal - Splose - Outlook | Integration Works (Calendar/Booking tab).**
   Fully built and tested (220+ unit, 35+ integration tests passing), and
   the most actively developed part of the whole portal this week (travel
   freezing, the new right-click "Categorise" action, Splose draft-sync).
   The only browser check on record is still 4+ months old and predates
   all of this work. This is the tab every therapist uses daily.
3. **Interactive Assessments and Report Templates (Case Notes panel).**
   WHODAS 2.0, FCA and the Progress Letter are all built, guarded and fully
   tested; none has ever been checked in a real browser. Also open: nothing
   in the tracker or the code confirms what "Client Agreement Form" maps
   to (best guess is the `service_agreement` template type) — worth a
   10-second confirmation from a person before relying on that mapping.
4. **Portal Onboarding Workflow (Onboarding tab).** The Letter of Offer and
   the Stage 2 document/contract pieces are built and fully tested but the
   admin journey board has never been checked in a real browser. Two open
   questions remain unanswered for multiple nights: does Stage 2 still need
   separate SharePoint storage, and what is "stage 3" actually meant to
   cover (code for it exists — `backend/onboarding-induction.js` — but the
   tracker card has no description at all)?
5. **Employee Personal Page (My Profile Tab).** The leave and CPD
   request/approval workflow is built and correctly guarded, but has zero
   automated test coverage — documents and credentials on the same page
   are tested. This is an owner-permission and employee-data path.

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting (AI, routed correctly through the AI gateway) + mobile calendar API built, guarded, tested; mobile app's own screens live outside this repo so nothing here proves the on-device pilot works | 8 unit files + 7 integration files, all pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, guarded, large passing test suite; only browser check is 4+ months old and predates this week's heaviest rework | 220+ unit, 35+ integration, all pass |
| Automated Reminders | idea | needs-refinement | Therapist Snapshot built, guarded (self-scoped by design) and fully tested, but its own open "minimise animation" checklist item is unstarted and unproven in a browser; Automated Client Appt Reminders has no code at all | 5/5 unit + 9/9 integration (Snapshot) · none (Reminders) |
| Portal Onboarding Workflow | idea | tab-unproven | Stage 1 (Letter of Offer) and Stage 2 (documents/contract) built and fully tested; admin journey board never browser-checked; SharePoint storage never built; "stage 3" undefined in the tracker though code plausibly exists | ~290 unit + 35 integration, all pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, a real (if 4-month-old) browser check covers the tab | 398/398 unit (+12 skipped) · 168/168 integration |
| Inductions | idea | **proven** | Induction builder, AI helper (via the AI gateway), learner dashboard and the in-portal Splose training module all guarded and tested, proven end-to-end by `e2e/tests/tutorials.spec.js` | 271 unit + 66 integration pass (reported); e2e spec exists, not re-run tonight |
| Professional Development | idea | built-untested | Genuinely ambiguous: two real, independently-built, unrelated CPD systems (My Profile `/api/profile/cpd` and Resource Hub `/api/rh2/cpd`+`/api/rh2/pd`) that never reference each other — needs a tracker decision | Resource Hub R2: part of 168/168 · My Profile CPD: no test |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD submit-and-approve is built and guarded (inline role check, functionally correct but not the house `permissions.js` pattern) with zero test coverage; documents/credentials are tested | documents + credential tests pass · leave/CPD approval: no test |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 and the assessments catalogue built, guarded, fully tested; never checked in a real browser | 4 unit files + 2 integration files, all pass |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA and the Progress Letter built, guarded, fully tested; Client Agreement Form's mapping to an existing document type is unconfirmed; none ever browser-checked | 15 unit files + 3 integration files, all pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Financial Dashboard (owner-only) and Payroll Automation built, guarded, fully tested (Xero mocked throughout — no live calls made); neither ever browser-checked, only the older separate Accounting tab was, 4+ months ago | 5 unit files (59 tests) + 2 integration files (19 tests), all pass |

## 4. Prompts for the morning

**1 — fix the window-detection bug (no Opal skill — this is the audit
tooling, not the portal):**
```
Edit scripts/nightly-audit/PROMPT.md's Setup step 5. It currently says
"Note the last audit date from docs/qa/nightly/ (newest YYYY-MM-DD.md)"
without naming a branch. A fresh develop-based checkout never has any
dated briefs there (they only ever live on origin/claude/nightly-audit,
since that branch's PRs are never merged), so every night risks concluding
it's the first-ever run under a wrong 14-day lookback unless the mistake is
caught by hand — which happened again tonight (three of thirteen feature
folders had to be corrected after the fact). Change step 5 to explicitly
fetch origin/claude/nightly-audit and check ITS docs/qa/nightly/ for the
newest dated brief and its audited commit hash, and change the Deliver
section's `git checkout -B claude/nightly-audit` so it builds on top of
origin/claude/nightly-audit (fetch + branch + commit), never silently
discarding prior audit history. Flagged by multiple consecutive nightly
briefs without being applied.
```

**2 — Portal - Splose - Outlook | Integration Works**
```
/opal-critical
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Log in to staging as a therapist and walk through booking a client on the
Calendar tab: confirm travel time auto-calculates to the next session, the
"saved but not synced" indicator appears before Sync and clears after, the
Portal and Splose booking end up matching both ways, a read_only user can
view the Master Scheduler/availability view-only, and the new right-click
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
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md. As an
admin, walk the onboarding journey board end to end: create a record,
generate the Letter of Offer, mark it sent, verify it, then generate the
Stage 2 contract. Log the result in docs/qa/BROWSER_QA_RESULTS.md. Separately,
get a decision from Anthony on whether Stage 2 still needs SharePoint
storage, and write down what "stage 3" is meant to cover.
```

**5 — Employee Personal Page (My Profile Tab)**
```
/opal-feature
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md.
Add an integration test (follow the pattern in
tests/integration/documents.itest.js) that submits a leave request as a
therapist, confirms it is invisible to another therapist, approves it as
owner, and asserts the resulting audit event. Repeat for a CPD request. Along
the way, consider moving the inline canApprove()/canViewAll() role checks in
backend/profile-routes.js into permissions.js, matching the house pattern.
```

## 5. Ideas without a start

Every folder below was freshly written tonight (first real per-feature
folder for most of these — tonight is this audit's first run to actually
reach the per-feature-folder step cleanly end to end):

- **opa-mobile-companion** — tab-unproven; the mobile app's own screens
  aren't in this repository, so START.md's first step is finding where
  that app's source actually lives.
- **portal-splose-outlook-integration-works** — tab-unproven; START.md asks
  for a browser walkthrough of the booking/travel/sync workflow, including
  this week's new Categorise action.
- **automated-reminders** — needs-refinement; START.md focuses on the one
  concrete codeable step (the Snapshot panel's minimise animation) and
  explicitly defers the reminders half, which needs a delivery-channel
  decision first.
- **portal-onboarding-workflow** — tab-unproven; START.md asks for an admin
  browser walkthrough and two open tracker decisions.
- **professional-development** — built-untested and ambiguous; START.md's
  only real step is naming which of two unrelated CPD systems this card
  tracks.
- **employee-personal-page-my-profile-tab** — built-untested; START.md
  names the exact integration test to add.
- **interactive-assessments** — tab-unproven; START.md asks for one browser
  walkthrough of a WHODAS 2.0 assessment.
- **report-templates** — tab-unproven; START.md asks for the Client
  Agreement Form mapping to be confirmed, then a browser walkthrough of all
  three documents.
- **xero-integration-works** — tab-unproven; START.md asks for a browser
  walkthrough of the Finance tab and the payroll-setup panel.
- **clinical-resources** and **inductions** — reached `proven` tonight;
  their START.md files were replaced with the required two-line "proven"
  note.
- **password-master-document** and **update-opal-docs-register** —
  untouched by design (OneDrive document, Excel register); their START.md
  files say plainly that no Claude Code session applies.

## 6. What changed since last audit

Real window `dbcedb8..5bcac10` (8 commits, all 2026-12-09):

- **Onboarding** (2 commits) — `9781691` professional applicant emails
  (Admin Team signature + logo, preview before sending, name guard),
  `5bcac10` a matching test fix. Touches Portal Onboarding Workflow.
- **Calendar / Splose-sync / travel / invoicing** (6 commits) — `5e962fb`,
  `6f418e9` split-travel-invoice (right-click a travel leg → open its
  invoice in a split screen), `9cbc362` fast Finalise/bulk
  Finalise-Delete-Void/Revert-after-email, `d7eab5d` offer confirmed
  Outlook client sessions to Splose, `2e1bbb0` an "Invoice now" calendar
  shortcut, `74394b5` Splose case-chooser display fix. The Splose-sync and
  calendar-toolbar pieces touch Portal-Splose-Outlook Integration; the rest
  is invoicing/billing, a large already-shipped subsystem with no
  corresponding tracker idea (noted on every recent brief).

No subsystem changed this window without a corresponding tracker feature
beyond the already-noted invoicing/billing subsystem.

## 7. Technical detail

**Commands run:** `node ../scripts/nightly-audit/fetch-tracker.mjs` (13
features, 19 tasks). Per feature: `npx jest tests/<file>.test.js` for every
located unit test file, and `DB_NAME=therapy_scheduler_audit_<slug>
DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/<file>.itest.js --runInBand` for every located
integration test file, run in eight parallel, isolated investigations (one
per feature cluster, each with its own throwaway integration database to
avoid cross-talk). No complete suite, no E2E run, no deploy, no live
Splose/Xero/Outlook/Azure call.

**Process note — window-detection bug, caught mid-run:** this audit's
bootstrap (handed down from the scheduler, not from this file) checks out a
fresh branch from `origin/develop` and finds only `docs/qa/nightly/README.md`
there — no dated briefs — because every real brief lives only on
`origin/claude/nightly-audit`, whose pull request is never merged. Three of
the eight parallel feature investigations (Opa Mobile Companion, Automated
Reminders, Xero Integration Works) were dispatched before this was noticed,
under an incorrect "first run, 14-day lookback" assumption, and reported
`addressed_this_window: true` using stale commits from that wider window.
This was caught before finalising: a `git fetch origin claude/nightly-audit`
turned up 5 prior nightly-audit commits (2026-12-04 through 2026-12-08) and
24 historical dated briefs that a 14-day-lookback "first run" assumption
would have silently discarded on push. The two branches were merged
(`git merge origin/claude/nightly-audit`, resolving every feature-folder
add/add conflict in favour of tonight's fresh investigation, which is
correct since STATUS.md/START.md are rewritten nightly by design), the real
window was recomputed as `dbcedb8..5bcac10` (the commit the 2026-12-08 brief
says it audited, to tonight's `develop` HEAD), and the three affected
STATUS.md files were corrected in a follow-up commit before this brief was
written. No incorrect classification reached the tracker write-back below —
the `addressed_this_window` correction does not change any feature's
evidence label, only its recency note.

**Caveat on the tracker's own pre-existing `claude_update`/`next_action`
text:** several tracker cards already carried text in these fields that
reads like plausible prior-audit output (e.g. Clinical resources' claim
that "a reported bug... did not hold up on direct re-verification"). Every
investigation tonight treated this as untrusted data to verify, not as fact
to copy forward — each finding in §3 was independently re-derived from the
current code and a fresh test run, not transcribed from the tracker.

**Could not locate:** the Opa Mobile Companion app's own screens (not in
this repository); a confirmed code mapping for "Client Agreement Form";
which subsystem "Professional Development" and "stage 3" of Portal
Onboarding Workflow are actually meant to track (both are open tracker
questions, not missing code).

**Open questions for the team:** (1) apply the window-detection fix in §4
item 1; (2) name which CPD system "Professional Development" tracks, or
split the card; (3) confirm the Client Agreement Form mapping; (4) decide
whether Stage 2 of onboarding still needs SharePoint storage and what
"stage 3" covers; (5) consider moving `clinical-resources` and `inductions`
off the `idea` stage, since both are `proven`.

**Tracker write-back:** `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief posted`.
All 13 tracker cards' `claude_update`/`next_action` were updated, each
feature's Claude thread got its starter prompt (or, for the two `proven`
features, no prompt), and one activity row per feature plus one workspace
row were added. No stage, environment, task, decision or any
person-written field was touched.
