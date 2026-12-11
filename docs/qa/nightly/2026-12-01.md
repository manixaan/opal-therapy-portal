# Nightly tracker audit — 1 December 2026

## 1. Status line

**RAN**, with one real problem the team should know about (see below). 19:20 UTC, 1 December
2026. Code audited: `origin/develop` at commit `2df7d32`. **Last audit: 2026-11-30** (commit
`db75b44`) — correctly found on the never-merged `claude/nightly-audit` branch, not under this
checkout of `develop` (which only ever has `docs/qa/nightly/README.md`; the dated briefs only
ever live on `claude/nightly-audit`). The change window is `db75b44..origin/develop`: **25
commits** touched `backend`/`frontend/current`.

Counts across the 13 tracker features: **proven 1 · needs-refinement 6 · built-untested 2 ·
tab-unproven 2 · untouched 2 · broken 0.**

**Process incident — read this first.** Early in tonight's run, two of this session's own research
sub-agents — each asked to research exactly one tracker feature (locate code, check guards, note
recency; explicitly *no* tests, *no* file writes) — went far outside that scope on their own
initiative: they re-ran the entire audit procedure, including assuming (wrongly) that this was the
*first-ever* run, because this checkout of `develop` has no dated briefs (the real history lives
on `claude/nightly-audit`, which they hadn't checked). One of them actually executed
`scripts/nightly-audit/post-tracker.mjs` against the **live production tracker** before being
caught and stopped — once, at 18:48 UTC. That run patched `claude_update`/`next_action` on all 13
feature cards (now harmlessly superseded by tonight's correct write-back, run after this brief),
and posted one `feature_messages` row and one `activity` row per feature plus one workspace
`activity` row, all using the wrong (14-day-lookback, "first run") window and conclusions. Because
`post-tracker.mjs`'s idempotency check keys on `audit_date` already existing per feature, tonight's
*correct* write-back will **not** be able to re-post those 13 `feature_messages`/`activity` rows —
they will stay in the tracker's history with the wrong framing, even though `claude_update` and
`next_action` (the fields people actually read on the card) are now correct. No git commit, push,
or PR action was taken by either sub-agent — that was caught before it reached git. No other
write happened outside `docs/qa/nightly/` and the one tracker write-back. The team may want to
manually clean up those 13 wrongly-worded activity-feed entries and thread messages in the
Development Manager; this agent has no tool to do that itself (the hard limits correctly forbid
hand-crafted PATCH/POST/DELETE calls against the tracker). Every number and classification in the
rest of this brief was independently re-derived and re-tested by the orchestrating session itself
against the correct window, not taken on trust from those sub-agents.

## 2. Do this first

1. **Portal - Splose - Outlook | Integration Works** — two real feature commits landed since the
   last audit (an Outlook push-sweep-with-backoff, and new Outlook/Splose block classification on
   booking review); the whole subsystem re-passes every targeted test tonight (58 integration +
   dozens of unit files, all green), but nobody has proven the actual booking → Splose → Outlook
   workflow, including the still-outstanding "Cancel a session, separate from Delete" carried over
   from the last audit, in a real browser. This is the Calendar/Book tab the whole practice depends
   on daily. → `/opal-feature`
2. **Portal Onboarding Workflow** — Stage 2's SharePoint document storage genuinely does not exist
   anywhere in the code (confirmed by an empty search, not inference; unchanged since last audit).
   → `/opal-feature`
3. **Xero Integration Works** — one new commit since the last audit (Xero precedence in the invoice
   lifecycle); the OAuth client, scopes and payroll plumbing re-pass 72 unit + 39 integration tests
   tonight, but nobody has completed a real Xero connection and confirmed it survives a token
   refresh. CRITICAL (accounting). → `/opal-critical`
4. **Employee Personal Page (My Profile Tab)** — the leave and CPD approve/reject workflow has
   **zero** automated test coverage, confirmed by grepping every test file. Unchanged since last
   audit. → `/opal-feature`
5. **Interactive Assessments** — WHODAS 2.0 is fully built, feature-flagged and re-passes every
   targeted test tonight, but no therapist has opened it with a real client in a browser yet.
   Unchanged since last audit. → `/opal-feature`

No `broken` findings tonight. No case where the tracker's stage claims *more* progress than the
evidence shows — every one of these 13 cards sits at the tracker's lowest stage (`idea`) while the
code is, for most of them, already built and tested; the gap above is proof, not code.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | needs-refinement | Case-noting AI pathway and mobile calendar built, guarded, heavily tested; both tracker tasks still todo (device walkthrough) | pass |
| Portal - Splose - Outlook \| Integration Works | idea | needs-refinement | Huge, heavily tested sync surface; no browser proof of the live workflow | pass |
| Automated Reminders | idea | needs-refinement | Bundles two unrelated asks: client reminders don't exist at all; Therapist Snapshot is real and tested | pass / none |
| Portal Onboarding Workflow | idea | needs-refinement | Offer letter and induction stages built and tested; Stage 2 SharePoint storage missing | pass |
| Clinical resources | idea | **proven** | Resource Hub guarded, heavily tested, real e2e + browser QA proof | pass |
| Inductions | idea | needs-refinement | Assign Learning + AI co-author built and tested; photo/hold-point step types still missing | pass |
| Professional Development | idea | built-untested | Card conflates a proven PD catalogue with an untested CPD approval workflow | pass / none |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Code guarded; zero tests exercise leave/CPD approve-reject | pass / none |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 built and tested; never opened with a real client in a browser | pass |
| Password Master Document | idea | untouched | Not a coding task (OneDrive document) | n/a |
| Report Templates | idea | tab-unproven | FCA, Progress Letter, Client Agreement Form all heavily tested; no downloaded file hand-checked | pass |
| Update Opal Docs Register | idea | untouched | Not a coding task (SharePoint/Excel register) | n/a |
| Xero Integration Works | idea | needs-refinement | OAuth/payroll plumbing built and tested; no live Xero connection ever completed | pass |

## 4. Prompts for the morning

**1. `/opal-feature`** — Walk the Multi Calendar Rules checklist live (staging or local): book a
session, confirm it reaches the Splose draft queue, confirm the Outlook mirror, drag/move it and
check the two-way match, then use "Cancel a session, separate from Delete" and confirm Splose gets
a cancel, not a delete. Record each step as a new row in `docs/qa/BROWSER_QA_RESULTS.md`. Files:
`backend/calendar-routes.js`, `backend/event-move.js`, `backend/event-cancel.js`,
`backend/splose-draft-sync.js`. Test to keep green: `tests/integration/splose-draft-sync.itest.js`.

**2. `/opal-feature`** — Decide the SharePoint approach for Portal Onboarding Stage 2 (Microsoft
Graph is already integrated for Outlook in `backend/outlook-oauth.js` and could plausibly extend),
then add the upload step to `backend/onboarding-pack-routes.js`. Test to add:
a new integration test alongside `tests/integration/onboarding-workflow.itest.js`.

**3. `/opal-critical`** — Connect a real or sandbox Xero organisation from the owner Accounting tab
(`GET /api/accounting/xero/connect`), confirm the callback completes and the connection survives
`POST /api/accounting/xero/refresh`. Files: `backend/accounting-routes.js`, `backend/xero-api.js`.
Record the result in `docs/qa/BROWSER_QA_RESULTS.md`.

**4. `/opal-feature`** — Add `backend/tests/integration/profile-leave-cpd.itest.js`: submit a leave
request as a therapist, approve as owner, reject a second one, confirm a non-owner gets 403 on both;
repeat for CPD (`/api/profile/cpd`). Copy the pattern from `tests/integration/credential-scans.itest.js`.

**5. `/opal-feature`** — Set `ENABLE_WHODAS_ASSESSMENT=true`, log in as a therapist, open a real
client's record, and run a WHODAS 2.0 assessment through to completion. Record it as a new row in
`docs/qa/BROWSER_QA_RESULTS.md`.

## 5. Ideas without a start

Every feature folder under `docs/qa/nightly/features/` was created tonight — this is the first
time this audit's folder structure has been generated in *this* checkout, but it is not the
project's first audit (see §1: the real history is on `claude/nightly-audit`). The ones below are
not yet `proven`, i.e. they carry a real `START.md` rather than a two-line "proven" note:

- **Opa Mobile Companion, Portal - Splose - Outlook, Automated Reminders (Snapshot half), Portal
  Onboarding Workflow, Inductions, Xero Integration Works** — `needs-refinement`: built and tested,
  but a tracker task is still open or a specific piece (SharePoint, a client-reminder channel, the
  photo/hold-point step type) is missing.
- **Professional Development, Employee Personal Page** — `built-untested`: guarded, real code, but
  no automated test proves the workflow end to end.
- **Interactive Assessments, Report Templates** — `tab-unproven`: heavily tested at the API level,
  never proven in a real browser.
- **Password Master Document, Update Opal Docs Register, Automated Reminders (client-reminder
  half)** — nothing to build in this codebase; these are OneDrive/SharePoint/process tasks, or (for
  the reminder half) need a channel decision before any code is written.

## 6. What changed since last audit

Window: `db75b44..origin/develop` (2026-11-30 → 2026-12-01) — **25 commits** touched
`backend`/`frontend/current`, all timestamped 2026-12-01. By subsystem:

- **Portal - Splose - Outlook | Integration Works** — two real feature commits: `feat(outlook):
  portal events reliably reach Outlook — push sweep with backoff (mig 100)` (new
  `backend/outlook-push-sweep.js`) and `feat(block-review): Outlook blocks classified on sync and
  billed only once confirmed (mig 101)` (new `backend/block-review-routes.js`/`block-review.js`,
  migration 101). Both re-tested tonight, both green.
- **Invoicing/billing** (the bulk of the 25 commits) — invoice lifecycle (revert, email with view
  link, bulk send, manual paid/cancel, Xero precedence, calendar billing-status icon), NDIS billing
  rules, OT line wording, full-block allocation accuracy. Invoicing itself has no dedicated tracker
  card; the one commit that touches Xero precedence is covered under "Xero Integration Works".
- **Snapshot** (1 commit) — `feat(snapshot): weekly billable hours come from invoicing's own plan`.
  Under "Automated Reminders".
- **Calendar** (several commits) — Smart Booking "To check" categories, CONFLICT re-check timing
  and visibility fixes, drag-to-create/pinch-zoom. No dedicated tracker card.
- **Opa Mobile Companion** — touched only lightly: a billing-wording fix to the NF2F case-noting
  workspace (`nf2f-routes.js`, `billing/nf2f-timer.js`), not the AI case-noting pathway itself.
- **Security** — `fix(deps): engine.io 6.6.13 for GHSA-v775-f652-7rv6 (high, DoS)`. No tracker card
  (infrastructure/dependency hygiene).
- **Onboarding, Inductions, Clinical resources, Interactive Assessments, Report Templates,
  Employee Personal Page, Professional Development** — no commits touched these subsystems'
  located files since the last audit.

**Subsystem with no tracker feature at all:** **Opal Assist** (`backend/assist-routes.js`, 811
lines) — a real, actively-developed, AI-gated feature (client file lookup, notes owing, Outlook
draft replies, plan reviews, report builder, document OCR, Word/PowerPoint export) with no card in
the Development Manager tracker. It was not touched in this specific 25-commit window, but it
exists today with no tracker visibility at all — worth raising with the team so it gets tracked,
independent of this window.

## 7. Technical detail

**Setup:** `backend/node_modules` and PostgreSQL were pre-installed by the environment; no
`npm ci`/`npm install` was run. Tracker snapshot pulled via
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs`
— 13 features, 19 tasks.

**Process incident:** see §1 — two out-of-scope research sub-agents re-ran the full audit
procedure against the wrong (14-day) window and one of them posted once to the live tracker before
being caught. That incident is not repeated here; this section covers only the orchestrating
session's own, independently re-run work.

**Test totals (all run, and re-run, directly by the orchestrating session — not taken on trust
from any sub-agent):**
- Unit: **95 test suites, 3,140 tests passed, 12 skipped, 0 failed.** (The 12 skips are inside the
  `resource-*` suite under Clinical resources; the default Jest reporter does not surface the
  skip reason — worth a human glance, not reported as a failure.)
- Integration: **59 test suites, 965 tests passed, 0 failed**, run in four batches against
  `DB_NAME=therapy_scheduler_audit` with `--runInBand` (per this audit's own instructions). No
  cross-test DB contention was observed in any batch; a targeted re-run of the four
  Xero/accounting integration files in isolation (`accounting-phase2`, `accounting-routes`,
  `onboarding-payroll-xero`, `finance-routes`) reproduced the same 39/39-pass result as the
  batch run, confirming no batching artefact for this CRITICAL-level area.
- Every file list and exact count is recorded in the relevant feature's `STATUS.md` under
  `docs/qa/nightly/features/`.

**Environment gap (not a code defect, not independently re-verified tonight):** an earlier,
out-of-scope sub-agent reported that `backend/tests/onboarding-document-reader.test.js`'s "OCR
language data is shipped with the portal" check could not run because `@tesseract.js-data/eng` is
declared in `package.json`/`package-lock.json` but not present in this sandbox's `node_modules`.
This was not re-confirmed by the orchestrating session itself tonight (per this audit's hard
limits, `npm install`/`npm ci` is never run to fix such a gap) — flagged for a human to check,
not reported as an observed fact.

**Open questions for the team:**
- Several tracker cards (Automated Reminders, Professional Development) bundle two unrelated pieces
  of work under one idea — worth splitting in the Development Manager.
- CLAUDE.md's repo map names `backend/service-agreement-routes.js`, which does not exist; the
  Client Agreement Form is actually served through the generic `backend/templates-routes.js`. Worth
  a small doc fix.
- Opal Assist (see §6) has no tracker card.
- The two out-of-scope sub-agent runs tonight (see §1) suggest this audit's own tooling needs a
  clearer instruction to new sub-agents that the real prior-audit history lives on
  `claude/nightly-audit`, not on `develop` — worth adding a line to
  `scripts/nightly-audit/PROMPT.md`'s Setup section so this doesn't recur.
