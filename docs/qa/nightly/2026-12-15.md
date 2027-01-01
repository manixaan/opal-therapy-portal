# Nightly tracker audit — 2026-12-15

## 1. Status line

**RAN** — 2026-12-15, 18:10–18:55 UTC. Commit audited: `5bcac10` (branch
`develop`).

**Last audit: 2026-12-14, at the same commit (`5bcac10`).** Nothing has
landed on `develop` since then — the real change window is, again, **zero
commits**. This is the **sixth consecutive night** this has happened
(2026-12-10 through 2026-12-15). This session made, then caught and fixed,
the exact same bootstrap mistake documented in every brief since
2026-12-10 — see §7 for what happened and the still-unapplied fix, now
recommended for the sixth time.

Today is Tuesday UTC, so **no** weekly deep run tonight (that runs Sunday
UTC only) — all testing below is targeted, per feature.

| proven | tab-unproven | built-untested | needs-refinement | broken | untouched |
|---|---|---|---|---|---|
| 1 | 8 | 2 | 0 | 0 | 2 |

Two labels changed from last night's (2026-12-14) report, both because
this session re-checked rather than copied them forward, and both
downgrades: **Portal–Splose–Outlook Integration** and **Portal Onboarding
Workflow** are now explicitly `tab-unproven` (last night already called
Portal–Splose–Outlook stale; this session independently reached the same
place for both after cross-checking what the tracker's actual tasks
describe against what the one browser-QA record on file actually covers).
Clinical resources, Employee Personal Page and Professional Development
match last night's labels (`tab-unproven` / `built-untested` /
`built-untested`) once this session's own first-pass errors (see §7) were
corrected. No guard was found missing and no targeted test for any of the
13 features failed on its own merits (the two failures below are sandbox
artifacts, not product defects).

## 2. Do this first

Nothing is `broken`, and no card overclaims relative to the evidence — as
every night this week, all 13 cards still sit at the tracker's earliest
stage, "idea," even where the code is mostly built and tested, which
understates rather than overstates reality. So there's nothing in the
"tracker claims more than the evidence" category. The five items below are
ordered by risk and by how directly they touch a tab people use daily.

1. **Employee Personal Page / Professional Development — the owner-only
   leave/CPD/credential approval gate has zero test coverage.** The code
   (`canApprove()` in `backend/profile-routes.js`) looks correct by
   inspection, but nothing — no unit test, no integration test, no browser
   QA record — actually exercises a non-owner being refused or an owner
   being let through. This is exactly the class of gap CLAUDE.md calls
   CRITICAL. See `docs/qa/nightly/features/employee-personal-page-my-profile-tab/`.
2. **Portal Onboarding Workflow — the admin journey board (where offers
   are actually built) has never been opened in a browser.** The one
   browser record on file covers a new hire's own first login, which is a
   different screen. Stage 1/2's backend is solid and tested; nobody has
   looked at the board the tasks are actually about. See
   `docs/qa/nightly/features/portal-onboarding-workflow/`.
3. **Clinical resources — the only browser-QA record is stale relative to
   a real October rework.** Confirmed tonight: commits `31d5008` and
   `896ace1` reworked the privacy-upload flow after the one browser check
   on file (2026-08-01). The admin/governance screens as they exist today
   have never been seen working. See
   `docs/qa/nightly/features/clinical-resources/`.
4. **Portal–Splose–Outlook Integration — the two-way sync has never been
   stress-tested live.** Every guard and render-path test passes, but
   every browser check on record explicitly confirms the *not-connected*
   state. The tracker's own "Multi Calendar Rules" task asks for a
   real-world two-way stress test that nobody has run. See
   `docs/qa/nightly/features/portal-splose-outlook-integration-works/`.
5. **Opa Mobile Companion — the backend is fully proven; the phone app
   itself is not.** Case noting and calendar view are built, guarded,
   AI-gated, and covered by 207 passing tests, but this repo holds no
   mobile frontend and nobody has walked the pilot on the test device. See
   `docs/qa/nightly/features/opa-mobile-companion/`.

(Carried forward, lower priority: Interactive Assessments, Report
Templates and Xero Integration Works are all `tab-unproven` for the same
reason — built and tested, never seen in a browser — see §3.)

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Backend fully built/guarded/tested; no device-side proof | 173 unit + 34 integration, all pass |
| Clinical resources | idea | tab-unproven | Built/tested; Aug browser-QA record predates Oct's privacy-upload rework | 410 unit (398 pass/12 skip) + 168 integration, all pass |
| Inductions | idea | **proven** | Built, tested, e2e spec (`tutorials.spec.js`) exists; "Splose Inductions" has no dedicated code | 306 unit + 133 integration, all pass |
| Employee Personal Page (My Profile Tab) | idea | **built-untested** | Documents/credentials tested; owner-only leave/CPD/credential-verify approval has zero test coverage | 405 unit + 89 integration (88 pass, 1 sandbox-root false failure) |
| Interactive Assessments | idea | tab-unproven | Deeply tested but no browser/e2e proof for any of the three pages | 741 unit + 122 integration, all pass |
| Password Master Document | idea | untouched | Not a code deliverable (OneDrive doc) | none |
| Update Opal Docs Register | idea | untouched | Not a code deliverable (Excel/SharePoint) | none |
| Xero Integration Works | idea | tab-unproven | Dashboard/payroll built+tested but never exercised live; untracked invoice-push subsystem active | 72 unit + 39 integration, all pass |
| Portal - Splose - Outlook Integration Works | idea | **tab-unproven** | Guards/rendering proven; browser record is stale and never covered a live two-way sync | 233 unit + 122 integration, all pass |
| Report Templates | idea | tab-unproven | Letter/Templates built+tested, no browser proof | 369 unit + 82 integration, all pass |
| Professional Development | idea | **built-untested** | Same code as Employee Personal Page — same untested approval gate; likely a duplicate tracker card | (shared with Employee Personal Page) |
| Automated Reminders | idea | tab-unproven\* | Therapist Snapshot built+unproven; Appt Reminders not started at all | 5 unit + 9 integration, all pass |
| Portal Onboarding Workflow | idea | **tab-unproven** | Stage 1/2 built, guarded, deeply tested; the admin journey board itself has never been browser-checked | 660/661 unit (1 sandbox dependency gap) + 173 integration, all pass |

\* task-level split — see `docs/qa/nightly/features/automated-reminders/STATUS.md`.
Bolded labels are the ones this session corrected mid-run after catching
its own first-pass errors — see §7.

## 4. Prompts for the morning

**1 — Employee Personal Page / Professional Development: test the approval gate**
```
/opal-critical
backend/profile-routes.js guards the owner-only leave/CPD/credential-verify
approve routes with an inline canApprove() check, but no test anywhere
exercises it. Add backend/tests/profile-routes.test.js (none exists)
covering: a non-owner gets 403 on PATCH /api/profile/leave/:id/approve,
PATCH /api/profile/cpd/:id/approve, and PATCH /api/profile/credentials/:id/verify;
an owner gets through. Follow the supertest-against-mounted-router pattern
in backend/tests/security.test.js. Before starting, ask whether this is the
same work as the "Professional Development" tracker card (same code, same
gap) and should be done once, not twice.
Done when: the new test passes and confirms both the refusal and the
owner path.
```

**2 — Portal Onboarding Workflow: open the journey board in a browser**
```
/opal-feature
Log in as owner/admin and open the onboarding journey board
(frontend/current/onboarding-journey.js, backed by
backend/onboarding-journey-routes.js): create a draft, build a Letter of
Offer, assign a package, walk a document to "release". The backend is
built and tested (833 tests pass) - this is a verification task. Follow
backend/tests/integration/onboarding-journey.itest.js for what each step
should do. Log the result in docs/qa/BROWSER_QA_RESULTS.md. Separately,
ask the tracker owner what "stage 3" covers - its description is empty.
Done when: a logged walkthrough of the journey board exists.
```

**3 — Clinical resources: re-verify the privacy-upload rework in a browser**
```
/opal-feature
Resource Hub's privacy-refusal / "Upload anyway" flow
(backend/resources-routes.js and friends) was reworked in October
(commits 31d5008, 896ace1) after the one browser-QA record on file
(2026-08-01, row G). Walk through it as an owner: trigger a privacy
refusal, use "Upload anyway" where the refusal is only emails/dates/phone
numbers, confirm the checklist explanation renders. Log a fresh, dated
row in docs/qa/BROWSER_QA_RESULTS.md replacing the stale one.
Done when: the new row exists and the flow is confirmed working.
```

**4 — Portal-Splose-Outlook: live two-way sync stress test**
```
/opal-critical
Connect a real Splose practitioner profile and a real Outlook mailbox on
staging and run the two-way sync the tracker's "Multi Calendar Rules" task
describes: create a booking, move it, check travel time, confirm the
save-vs-sync marker, confirm both sides reflect the change. Every guard
and render-path test already passes (355 tests) - none of them exercised
a live connection, and the existing browser QA (2026-08-01) explicitly
never connected either. Log the result in docs/qa/BROWSER_QA_RESULTS.md.
Done when: a real-world two-way stress-test result is logged.
```

**5 — Opa Mobile Companion device verification**
```
/opal-critical
Walk through Case Noting (dictate -> AI summary -> save) and Calendar View
on the Opa Mobile test device, per the tracker's own checklist. The
backend (backend/mobile-routes.js, case-note-routes.js,
clinical-note-provider.js) is fully built, guarded and tested (207 tests
pass) - this is a device-side verification task, not a backend build. Log
pass/fail in a device-QA note or docs/qa/BROWSER_QA_RESULTS.md.
Done when: both pilot flows are walked through and logged.
```

## 5. Ideas without a start

Every one of the 13 feature folders under `docs/qa/nightly/features/` was
re-verified tonight (none are new — the folders and their history go back
to 2026-11-15; this session nearly, and wrongly, treated tonight as a
first run — see §7). Six folders' `STATUS.md`/`START.md` changed from last
night's content: the five corrected labels above, plus routine refresh of
the other eight whose evidence didn't change.

## 6. What changed since last audit (2026-12-14 → now)

**Zero commits.** `develop` is still at `5bcac10`, authored 2026-12-09.
This is the sixth consecutive night of this. For reference — not as "new"
activity, since every commit below was already in scope for every audit
since 2026-12-10 and already reported — the most recently landed work
(before `develop` stalled) was concentrated in:

- **Billing/invoicing** (`backend/billing/**`, `invoicing-routes.js`) —
  the largest single area by file-touch count. Mostly Xero invoice
  push/void/renumber fixes (see Xero Integration Works) and general
  invoicing correctness work.
- **Calendar/scheduling/travel**, **Splose/Outlook sync**, **Onboarding**,
  **Resources/mobile/case notes** — see each feature's own `STATUS.md` for
  the specific commits; none are new tonight.

### Subsystems with no matching tracker feature (carried forward, still true)

- **`backend/timesheet-routes.js` / `backend/timesheets.js`** — contractor
  timesheets, a Contractor/Full-time switch, and therapist caseload
  scoping. Still has no tracker card.
- **`backend/billing/xero-invoice-push.js`** — automatic Opal→Xero invoice
  push. Still not represented by either Xero Integration Works task.
- **`backend/nf2f-routes.js`**, `block-review.js`, `event-cancel.js`,
  `event-move.js`, `event-type-routes.js`, `calendar-permissions.js`,
  `splose-caseload.js`, `booking-rules.js`, `client-addresses.js`,
  `feature-flags.js`, `invite-routes.js`, `scheduler-routes.js`,
  `series-routes.js`, `sync-backfill.js` — smaller fixes within the
  general calendar/booking/invite machinery, still untracked.

## 7. Technical detail

### The recurring bootstrap bug — hit again tonight, caught before any damage

**This session repeated, then caught, the same mistake documented in
every brief since 2026-12-10.** The scheduled task's bootstrap (not
`PROMPT.md` itself) does `git fetch origin develop` then
`git checkout -B nightly-audit-work origin/develop` before `PROMPT.md`'s
own Setup step 5 ever runs. Because this audit's output lives only on the
never-merged `claude/nightly-audit` branch, a fresh `develop` checkout
makes `docs/qa/nightly/` look empty, and step 5's literal instruction
("on the first run, treat the last 14 days as the window") gets wrongly
triggered every single night. This session made exactly that mistake:
pulled the tracker snapshot, ran all 13 features' locate → guard →
targeted-test → classify → compare sequence under a wrong "first run"
framing, built the feature folders and the brief, posted the write-back
to the tracker, and was about to `git checkout -B claude/nightly-audit` +
force-push — which would have **destroyed 30 nights of audit history**
(2026-11-15 through 2026-12-14) — when `git push --force-with-lease`
itself rejected it ("stale info"), because this session had never fetched
the real branch.

**Recovery:** fetched `origin/claude/nightly-audit`, read its most recent
brief (2026-12-14) in full, and found it had already independently
reached — and explained in detail — three conclusions this session's
first pass had gotten wrong:

1. **Clinical resources** was marked `proven` here on the first pass; the
   2026-12-14 brief had already demoted it to `tab-unproven` because the
   one browser-QA record predates an October privacy-upload rework.
   Independently confirmed tonight (commits `31d5008`, `896ace1` exist and
   postdate the 2026-08-01 QA record) and corrected.
2. **Employee Personal Page / Professional Development** were marked
   `proven` here on the first pass; the 2026-12-14 brief had already found
   the owner-only leave/CPD approval gate has zero test coverage.
   Independently confirmed tonight (`grep` for `canApprove`,
   `profile/leave.*approve`, `profile/cpd.*approve` across all of
   `backend/tests/` returns nothing) and corrected to `built-untested`.
3. **Portal Onboarding Workflow** was marked `proven` here on the first
   pass based on Browser QA row C; re-reading that row shows it covers a
   new hire's own first login, not the admin-facing journey board the
   tracker's Stage 1/2/3 tasks are actually about. Corrected to
   `tab-unproven`, matching the 2026-12-14 brief's framing for the same
   underlying gap.

**Portal–Splose–Outlook Integration** was marked `proven*` (with a caveat)
on this session's first pass; on rereading the 2026-12-14 brief's framing
for the same evidence (stale browser QA, never a live two-way test), this
session judged the caveat too large for a `proven` label and corrected it
to plain `tab-unproven`, consistent with the prior night's conclusion.

Every other label this session reached independently matched the prior
night's, which is some confidence they're not both wrong in the same way.

**Merging in the real history also surfaced three more precise findings
from the 2026-12-14 session that this session's independent re-check
hadn't found, and has now verified and folded in:**

1. "Professional Development" actually covers **two separate, unrelated
   CPD systems** — My Profile CPD (untested approval gate, as above) and
   Resource Hub CPD (`backend/resource-hub-r2-routes.js`'s `cpd_eligible`/
   `cpd_hours` fields on learning resources, which **is** fully tested).
   Confirmed in source tonight. See that feature's `STATUS.md`.
2. `canApprove()` in `backend/profile-routes.js` is `user?.role === 'owner'`
   — literally **owner-only**, not "owner/admin" as this session's first
   pass said. Confirmed by reading the source. Doesn't change any label,
   just the precision of who the untested gate is meant to stop.
3. Portal Onboarding Workflow's Stage 2 asks for final documents to be
   stored "in both SharePoint and the portal" — **no SharePoint write-path
   exists in code at all** (`grep -i sharepoint backend/onboarding-*.js`
   returns nothing). Confirmed tonight; added to that feature's
   `STATUS.md` as an explicit gap.

The write-back to the tracker (§ below) was posted **twice** tonight — see
that section for exactly what that means for the tracker's activity feed.
The branch was then rebuilt correctly: this session's genuinely-fresh
files (all 13 `STATUS.md`/`START.md`, the dated brief, `LATEST.md`,
`features/README.md`) were merged with the real
`origin/claude/nightly-audit` history via `git merge`, keeping tonight's
content for every path both sides touched and letting all 30 prior dated
briefs come in untouched. No history was lost.

**Recommending, for the sixth time:** a human should either (a) change the
scheduled task's stored bootstrap to fetch `origin/claude/nightly-audit`
before `PROMPT.md`'s Setup step 5 runs, or (b) merge that branch's
`docs/qa/nightly/` history into `develop`, so a fresh checkout has it and
this stops recurring. Five nights of near-identical recommendations
haven't fixed it; this is now costing real verification time every night
it happens.

### Setup

- `service postgresql start` — PostgreSQL was down at the start of the
  run; started successfully (16/main on port 5432).
- `ls backend/node_modules/.bin/jest` — present.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` →
  "fetch-tracker: 13 features, 19 tasks -> /tmp/tracker.json"

### Anomalies explained (not swept under the rug)

1. **`readonly-and-hardening.itest.js` "D-7" failed** (expected ≥500, got
   201). This sandbox runs Node as **root**, so a `chmod 0o000` on the
   test's temp directory doesn't block a write — root ignores POSIX
   permission bits. Could not be confirmed as a real guard failure or a
   real pass; needs checking on an environment where the app runs as a
   non-root service account.
2. **`resource-library.itest.js` hit a "deadlock detected" on `TRUNCATE`**
   when run in the same Jest invocation as six sibling integration files.
   Re-run alone: 53/53 passed. Attributed to shared-DB connection
   contention in this sandbox, not a product defect.
3. **`onboarding-document-reader.test.js` "the OCR language data is
   shipped with the portal" failed to resolve the module path.**
   `@tesseract.js-data` and `tesseract.js` are declared in
   `backend/package.json` (lines 29, 49) but are **not installed** in
   this sandbox's `backend/node_modules`. This governance property could
   not be verified tonight — worth checking that CI's own `npm ci`
   actually installs these.

### Documentation mismatch noticed in passing

`CLAUDE.md`'s repository map lists `backend/service-agreement-routes.js`,
and `.claude/rules/frontend.md` lists a standalone
`service-agreement-sign.html` page, under "Service agreements" — neither
file exists. The capability (Client Agreement Form) lives inside the
generic `backend/templates-routes.js` / `backend/templates/service-agreement-map.js`
system instead. Report only — not fixed here.

### Open questions for the team

1. Should the scheduled task's bootstrap be fixed per §7 above, so a
   seventh consecutive night of this doesn't happen?
2. Is "Professional Development" meant to be the same tracker card as
   "Employee Personal Page (My Profile Tab)"? Both point at the same CPD
   code with the same untested approval gate.
3. What does "stage 3" of Portal Onboarding Workflow actually cover? Its
   tracker description is empty, and Stage 1/2 already cover everything
   describable from the other two tasks.
4. Should `backend/timesheet-routes.js`/`timesheets.js` (contractor
   timesheets) get its own tracker card?
5. Is `backend/billing/xero-invoice-push.js` meant to be part of "Xero
   Integration Works", or does it need its own card?
6. Why has `develop` not advanced in six nights despite evident ongoing
   development activity? Worth checking whether work is landing on
   unmerged feature branches instead.

### Write-back

Run **twice** tonight, and the second run's residue needs a human's
attention:

1. First run (before the corrections in this §7 were made): `post-tracker:
   13 features posted, 0 already posted tonight, brief posted`. This
   posted the *wrong* (first-pass "proven") `claude_update`/`next_action`
   for 5 features, plus one assistant thread message and one activity-feed
   row per feature for tonight.
2. Second run (after corrections, with the right `writeback.json`):
   `post-tracker: 0 features posted, 13 already posted tonight, brief
   posted`. The script always refreshes `claude_update`/`next_action`
   unconditionally (confirmed by reading `post-tracker.mjs` — the `PATCH`
   runs before its idempotence check), so **the feature cards now show
   the corrected text**. But the activity-feed row and assistant thread
   message for each feature are only posted once per `audit_date` by
   design, and that first (wrong) post already consumed tonight's slot —
   **the activity feed and the five affected features' Claude threads
   still show the original, incorrect "proven" framing**, even though the
   card itself is now correct. There is no sanctioned way to correct
   those from this script (it's the only sanctioned write path, and it
   has no "replace tonight's message" option). A human should know the
   card text and the thread/activity text disagree for: Clinical
   resources, Employee Personal Page, Professional Development,
   Portal–Splose–Outlook Integration, Portal Onboarding Workflow.
