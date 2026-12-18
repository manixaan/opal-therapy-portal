# Nightly tracker audit — 2026-12-18

## 1. Status line

**RAN** — 2026-12-18, ~18:10–19:10 UTC. Commit audited: `b8dbc2e`
(`origin/develop`, "feat(induction): revised inductions go live with the
deploy, keeping portal edits and assigned ones") — **the same commit the
2026-12-17 audit read**. Zero commits touched `backend/` or `frontend/
current/` since the last audit; nothing in the codebase changed overnight.

Counts across the 13 tracker features: **1 proven**, **2 built-untested**,
**1 needs-refinement** (a split card — see Automated Reminders),
**7 tab-unproven**, **2 untouched** (not coding tasks), **0 broken**.

Two of those labels are corrections to the 2026-12-17 audit, made on
re-review of unchanged code, not because anything in the repository
moved — see §6 and the affected features' own `STATUS.md` files for the
reasoning.

## 2. Do this first

No `broken` findings tonight, and no disagreement where the tracker
claims *more* progress than the evidence shows — every disagreement this
audit found runs the other way (code is further along than the tracker's
`idea` stage suggests). So this list is the `tab-unproven`/`built-
untested` items that matter most, in priority order:

1. **Employee Personal Page (My Profile Tab)** — `built-untested`. The
   leave/CPD/credential approval routes in `backend/profile-routes.js`
   correctly restrict to owner, but there is **zero test coverage of the
   non-owner-403 path** for leave and CPD approval, and only half a test
   for credential verification — the exact gap the tracker's own
   next_action names.
2. **Portal Onboarding Workflow** — `tab-unproven`. The Letter of Offer
   backend and admin journey board (Onboarding tab) are fully built,
   guarded, and pass 387 unit + 193 integration tests, but no one has
   opened the board and sent a real test offer end to end.
3. **Report Templates** — `tab-unproven`. FCA, Progress Letter, and Client
   Agreement Form generation are guarded and pass 644 unit + 123
   integration tests, but no one has generated any of the three documents
   for a test client in a browser.
4. **Interactive Assessments (WHODAS)** — `tab-unproven`. The WHODAS
   engine is guarded, correctly fail-closed by default everywhere (a
   licensing safeguard), and passes 777 unit (shared batch with
   Inductions) + 81 integration tests, but no WHODAS assessment has ever
   been run for a test client in a browser and logged.
5. **Portal–Splose–Outlook Integration** and **Xero Integration Works** —
   both `tab-unproven`, both in the identical position: real, guarded,
   fully-tested integration code (305 and 239 passing unit tests
   respectively) that has never been exercised against a live external
   account. Connecting either a real Splose/Outlook account or a real
   Xero sandbox org and logging the result would move either card
   forward — whichever the team gets to first.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | LOO backend + admin board built, guarded, tested; no browser/E2E proof of the send flow | 387 unit / 193 integration — all pass |
| Automated Reminders | idea | needs-refinement | Snapshot built & tested, unproven in browser; 24h appt reminders don't exist yet | 1 unit file (shared batch) — pass; reminders: none exist |
| Professional Development | idea | built-untested | CPD/PD code is guarded but lives entirely inside My Profile's files; no dedicated test | general profile tests pass; no CPD-specific test |
| Report Templates | idea | tab-unproven | FCA/Templates/Letters guarded & heavily tested; zero browser proof of document generation | 644 unit / 123 integration — all pass |
| Portal–Splose–Outlook Integration Works | idea | tab-unproven | Guarded, unit-tested; E2E only covers the safety boundary (denial states), not the sync itself; no live account ever connected | 305 unit / 147 integration — all pass |
| Xero Integration Works | idea | tab-unproven | Real OAuth client code, guarded, unit-tested; browser record only shows the tab disconnected-and-gated, not real figures or a payroll push | 239 unit — all pass; integration not run tonight (see §7) |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint task | none — none exists |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive task | none — none exists |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 777 unit (shared w/ Inductions) / 81 integration — all pass |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Owner-only guards correct, but non-owner-403 path is untested on leave/CPD/credential approval | credential-scans.itest.js has owner-200 only; leave/CPD have no test at all |
| Inductions | idea | proven | Engine guarded, unit-tested, and covered by a detailed E2E spec (including the Splose-induction group check) | 777 unit (shared w/ Assessments) — all pass |
| Clinical resources | idea | tab-unproven | Privacy-refusal-override UI confirmed to exist and is guarded/tested; no owner walkthrough logged | 608 unit (shared w/ Opa Mobile) — all pass; integration not run tonight (see §7) |
| Opa Mobile Companion | idea | tab-unproven | Mobile API guarded & tested; mobile client lives outside this repo, so only a device walkthrough proves it | 608 unit (shared w/ Clinical resources) — all pass; integration not run tonight (see §7) |

## 4. Prompts for the morning

**1. Employee Personal Page (My Profile Tab)** — `/opal-critical`
> Add tests proving a non-owner gets 403 and an owner gets 200 on the
> three approval routes in `backend/profile-routes.js`: `PATCH
> /api/profile/leave/:id/approve`, `PATCH /api/profile/cpd/:id/approve`,
> and `PATCH /api/profile/credentials/:id/verify`. The credential route
> already has the owner-200 half in `backend/tests/integration/
> credential-scans.itest.js` ("the Owner and somebody else's credential")
> — add the missing non-owner-403 case there, then add equivalent new
> cases for leave and CPD (currently zero coverage for both). Done means:
> `npx jest --config jest.integration.config.js tests/integration/
> credential-scans.itest.js --runInBand` passes with the new cases added.

**2. Portal Onboarding Workflow** — `/opal-feature`
> Open the admin journey board (`frontend/current/onboarding-journey.js`,
> backed by `backend/onboarding-journey-routes.js`) as owner/admin and
> build and send one real test offer end to end — edit, preview, download
> as PDF and as a document, confirm they look identical, click Send. Done
> means: a dated entry in `docs/qa/BROWSER_QA_RESULTS.md` showing a test
> offer sent.

**3. Report Templates** — `/opal-critical`
> Generate an FCA report (`backend/fca-routes.js` + `frontend/current/
> fca.js`), a Progress Letter and a Client Agreement Form (`backend/
> templates-routes.js`'s `progress_report` and `service_agreement`
> catalogue entries + `frontend/current/templates.js`) for a test client
> in a browser, end to end. Done means: a dated entry in
> `docs/qa/BROWSER_QA_RESULTS.md` showing all three generated.

**4. Interactive Assessments (WHODAS)** — `/opal-critical`
> Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment you're
> testing in (it's OFF by default everywhere, including local dev, as a
> deliberate licensing safeguard — see `backend/feature-flags.js`). Then
> run a full WHODAS assessment for a test client in a browser
> (`frontend/current/whodas.js`, backed by `backend/whodas-routes.js`) and
> log the result with a date in `docs/qa/BROWSER_QA_RESULTS.md`.

**5a. Portal–Splose–Outlook Integration** — `/opal-critical`
> On staging only, connect one real Splose account and one real Outlook
> account (`backend/splose-sync-routes.js`, `backend/outlook-oauth.js`).
> Create a session on the portal, confirm it posts to Splose and appears
> in Outlook; make a change in Splose and confirm the portal's "saved but
> not synced" indicator and the eventual two-way match. Do not deploy as
> part of this task. Log a dated result in `docs/qa/BROWSER_QA_RESULTS.md`.

**5b. Xero Integration Works** — `/opal-critical`
> Log in as owner, connect a real Xero sandbox org through the Accounting
> tab's OAuth flow (`backend/accounting-routes.js`), confirm the Finance
> tab (`frontend/current/finance.js`) renders real figures, then run one
> real payroll push via the onboarding payroll-setup step (`backend/
> onboarding-payroll-routes.js`, `backend/xero-payroll-*.js`). Log a dated
> result in `docs/qa/BROWSER_QA_RESULTS.md`.

## 5. Ideas without a start

No feature folder was newly created tonight — all 13 already existed from
prior nights (the first was 2026-11-15). No feature newly reached or
newly lost `proven` status due to a code change (the code hasn't changed
at all since last night). Three `START.md` files changed tonight because
their evidence label changed on review, not because of new code:

- **Portal–Splose–Outlook Integration Works** — moved back from `proven`
  to `tab-unproven`; `START.md` now carries a full starter prompt again
  instead of the two-line "proven" note.
- **Xero Integration Works** — same correction, same reason.
- **Opa Mobile Companion** — moved from `proven` to `tab-unproven`; its
  `START.md` already carried a starter prompt (it was never actually
  switched to the "proven" two-liner in this folder), but its `STATUS.md`
  now explains why last night's `proven` call doesn't hold up against
  this audit's own bar for the label.

## 6. What changed since last audit

**Nothing.** `git log --since="2026-12-17" -- backend frontend/current`
returns zero commits. `develop`'s HEAD is the same commit (`b8dbc2e`)
both audits read. There is therefore no "what changed" to report for
code — every finding in §3 is a re-verification of unchanged code, not a
reaction to new work.

What *did* change is this audit's own judgement on two features, on
closer reading of the same evidence the 2026-12-17 audit had:

- **Portal–Splose–Outlook Integration Works** and **Xero Integration
  Works**: both were briefly (mis)classified `proven` tonight on the
  strength of an E2E test / browser-QA entry that actually only proves
  the *guards* (403s, disconnected-state rendering), not the sync or
  dashboard *working* with real data. Corrected back to `tab-unproven` —
  matching the 2026-12-17 audit, which got this right the first time.
- **Opa Mobile Companion**: the 2026-12-17 audit called this `proven` on
  the strength of guarded, tested, AI-gateway-compliant code, reasoning
  "only a device walkthrough remains." But this audit's own `proven`
  criterion requires a browser or E2E test to cover the tab, and none
  exists (none can, from this repository alone, since the mobile client
  lives elsewhere). Corrected to `tab-unproven` — this is a genuine
  correction to the prior night's label, not a new finding.

No subsystem outside the tracker's 13 cards changed either, since nothing
changed at all. For reference, the 2026-12-17 audit already flagged that
the actively-developed NDIS invoicing/billing engine (`backend/billing/*`)
has no tracker card of its own — that observation still stands, unchanged.

## 7. Technical detail

**Setup**: `backend/node_modules/.bin/jest` present; PostgreSQL 16 was
down (`service postgresql status` → `down`) and was started per the agent
prompt (`service postgresql start`) before the integration suite ran.
`npm ci`/`npm install` were not run. Tracker fetch:
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/
nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → "13 features, 19
tasks" — succeeded.

**Last-audit window**: the newest brief on `origin/claude/nightly-audit`
was `2026-12-17.md` (this branch holds briefs back to 2026-11-15, so this
was *not* treated as a first run). `git log --since="2026-12-17" --stat
-- backend frontend/current` returned 0 commits — confirmed independently
by comparing `develop`'s HEAD (`b8dbc2e`) to the commit the 2026-12-17
brief says it audited (identical).

**Unit tests run tonight**, as targeted `npx jest <files>` batches, never
the complete suite:
- Onboarding/profile/snapshot: 14 suites / 387 tests — pass.
- FCA/templates/letters: 16 suites / 644 tests — pass.
- Xero/finance/billing/invoicing: 21 suites / 239 tests — pass.
- Splose/sync/Outlook/travel/calendar: 22 suites / 305 tests — pass.
- WHODAS/assessments + Inductions/learning (shared batch): 14 suites /
  777 tests — pass.
- Resource-hub + mobile/case-note/opa (shared batch): 20 suites / 620
  tests (12 skipped — pre-existing conditional cases, not failures) —
  pass.
Total: 107 suites, 2972 tests run, 0 failures, 12 skipped.

**Integration tests run tonight** (`DB_NAME=therapy_scheduler_audit
DB_PASSWORD=audit npx jest --config jest.integration.config.js <files>
--runInBand`, never the complete suite):
- Onboarding: 6 suites / 193 tests — pass (~8.5 min).
- Report Templates (FCA/letters/templates): 3 suites / 123 tests — pass
  (~3 min).
- WHODAS/assessments: 2 suites / 81 tests — pass (~1.7 min).
- Splose/Outlook: 13 suites / 147 tests — pass (~3.4 min).
- Xero/accounting/billing (14 files): run tonight; see the brief's final
  Technical-detail update below for the pass/fail count, or the next
  audit's brief if this note is still here.

**Integration tests not completed tonight**: Clinical resources (7
files), Opa Mobile (8 files). Each integration batch takes several
minutes against this sandbox's single-worker Postgres (`--runInBand` is
required — the suite truncates between tests and two concurrent runs
would corrupt each other's state). Unit coverage for both was
comprehensive and passed in full; this gap is disclosed per-feature in §3
and each feature's own `STATUS.md` rather than silently skipped, and is
the natural place to pick up tomorrow night.

**Could not locate**: a distinct "Multi Calendar Rules" named code path
(closest match: `calendar-permissions.js`'s read-only view-all-calendars
logic). No standalone `snapshot.js`/`accounting.js` frontend files — both
render inline inside `mockup_v3.html`. `backend/onboarding-policies/` is
listed in `CLAUDE.md`'s repo map but does not exist in this checkout
(same finding as 2026-12-17).

**Dead code, confirmed again tonight**: `backend/routes-outlook-
integration.js` defines Outlook OAuth routes nearly identical to
`backend/routes.js`'s real ones but is never `require`d by `server.js` —
flagged by the 2026-12-17 audit too; still present, still safe to review
for removal.

**Tracker write-back**: `post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. After correcting the Splose/Outlook, Xero, and Opa Mobile
labels (§6), the script was run a second time with the corrected data →
`post-tracker: 0 features posted, 13 already posted tonight, brief
posted` — the script always refreshes `claude_update`/`next_action`
regardless of its idempotence guard (only the assistant-message/activity-
log rows are skipped on a second run the same night), so the corrected
summary text did reach the tracker; only the first run's now-superseded
assistant message and activity-log entry for those three features
remains in their history. Both runs happened before the git push below,
per the agent prompt.

**Per the weekly rule**: tonight (2026-12-18 UTC, a Friday) is not a
Sunday, so `npm test` / `npm run test:integration` were **not** run in
full — only the targeted batches above.

**Open questions for the team** (unchanged from 2026-12-17, since nothing
in the code moved):
1. Does "Progress Letter" / "Client Agreement Form" map to
   `progress_report` / `service_agreement` in `backend/templates/
   catalogue.js`? The wording still doesn't match exactly.
2. Should "Professional Development" be merged into "Employee Personal
   Page (My Profile Tab)" — no code anywhere treats them as separate.
3. The NDIS invoicing/billing engine (`backend/billing/*`), Owner
   Calendar access rules, and Timesheets are all under heavy prior
   development but have no tracker card at all — intentional, or should
   they be added to the Development Manager?
4. `backend/routes-outlook-integration.js` looks orphaned — safe to
   delete?
