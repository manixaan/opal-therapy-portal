# Nightly tracker audit — 2026-12-19

## 1. Status line

**RAN** — 2026-12-19, ~18:10–18:30 UTC. Commit audited: `b8dbc2e`
(`origin/develop`, "feat(induction): revised inductions go live with the
deploy, keeping portal edits and assigned ones") — **the same commit the
2026-12-17 and 2026-12-18 audits read**. Zero commits have touched
`backend/` or `frontend/current/` in three audits running.

Counts across the 13 tracker features: **1 proven**, **1 built-untested**,
**1 broken** (new tonight — see below), **1 needs-refinement** (a split
card — see Automated Reminders), **7 tab-unproven**, **2 untouched** (not
coding tasks).

Tonight's one label change is **not** a reaction to new code — it's a new
test failure found on re-running tests that were previously reported
(wrongly, it turns out) as passing. See §2 and §6.

## 2. Do this first

1. **Professional Development — `broken` (new tonight).** Re-running
   `backend/tests/integration/readonly-and-hardening.itest.js` found one
   failing case: `D-6/D-7: storage failure behaviour (local backend) ›
   missing storage object → 404; write failure → 5xx with NO orphaned
   row` — a simulated storage write failure on the PD-document upload
   path returned 201 (success) instead of a 5xx, with no check yet on
   whether an orphaned database row was left behind (the test never got
   that far). **This audit's own best guess is that this is sandbox
   noise, not a real defect**: this container runs test processes as
   `root`, and `root` ignores the Unix file permission bits the test uses
   to simulate a write failure (`chmod 0o000`), while GitHub Actions' CI
   runners do not run as root. But that is a theory, not a confirmation —
   someone needs to run this same test in real CI and check which way it
   goes. See `docs/qa/nightly/features/professional-development/
   STATUS.md` for the full reasoning.
2. **Employee Personal Page (My Profile Tab)** — `built-untested`.
   Re-confirmed tonight: the leave/CPD/credential approval routes in
   `backend/profile-routes.js` correctly restrict to owner, but there is
   still **zero test coverage of the non-owner-403 path** for leave and
   CPD approval, and only half a test for credential verification.
3. **Portal Onboarding Workflow** — `tab-unproven`. The Letter of Offer
   backend and admin journey board (Onboarding tab) are guarded and pass
   290 unit + 193 integration tests (re-run and re-counted tonight — see
   §6 for a correction to last night's reported count), but no one has
   opened the board and sent a real test offer end to end.
4. **Report Templates** — `tab-unproven`. FCA, Progress Letter, and
   Client Agreement Form generation are guarded and pass 644 unit + 123
   integration tests, but no one has generated any of the three documents
   for a test client in a browser.
5. **Interactive Assessments (WHODAS)**, **Portal–Splose–Outlook
   Integration**, and **Xero Integration Works** — all `tab-unproven`,
   all in the same position as the last two nights: real, guarded,
   tested code that has never been exercised with a real test client,
   real Splose/Outlook account, or real Xero sandbox org respectively.
   Any one of the three moving forward would be real progress.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | LOO backend + admin board built, guarded, tested; no browser/E2E proof of the send flow | 290 unit / 193 integration — all pass |
| Automated Reminders | idea | needs-refinement | Snapshot built & tested, unproven in browser; 24h appt reminders don't exist yet | 1 unit file (5 tests) — pass; reminders: no code exists |
| Professional Development | idea | **broken** | CPD/PD guarded correctly, but a located test (storage write-failure handling) fails tonight — likely sandbox-root noise, not confirmed | 1 integration case fails (readonly-and-hardening.itest.js, D-6/D-7); no CPD-specific test exists |
| Report Templates | idea | tab-unproven | FCA/Templates/Letters guarded & heavily tested; zero browser proof of document generation | 644 unit / 123 integration — all pass |
| Portal–Splose–Outlook Integration Works | idea | tab-unproven | Guarded, unit-tested; E2E only covers the safety boundary (denial states), not the sync itself; no live account ever connected | 313 unit / 147 integration — all pass |
| Xero Integration Works | idea | tab-unproven | Real OAuth client code, guarded, unit-tested; browser record only shows the tab disconnected-and-gated, not real figures or a payroll push | 239 unit / 53 integration — all pass (integration count corrected tonight, see §6) |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint task | none — none exists |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive task | none — none exists |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 777 unit (shared w/ Inductions) / 81 integration — all pass |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Owner-only guards correct, but non-owner-403 path is untested on leave/CPD/credential approval | credential-scans.itest.js + audit.itest.js (27) + credential-surface-guards.test.js (28) pass; leave/CPD have no test at all |
| Inductions | idea | proven | Engine guarded, unit-tested, and covered by a detailed E2E spec (including the Splose-induction group check) | 777 unit (shared w/ Assessments) — all pass |
| Clinical resources | idea | tab-unproven | Privacy-refusal-override UI confirmed to exist and is guarded/tested; no owner walkthrough logged | 608 unit (shared w/ Opa Mobile) / 168 integration — all pass |
| Opa Mobile Companion | idea | tab-unproven | Mobile API guarded & tested; mobile client lives outside this repo, so only a device walkthrough proves it | 608 unit (shared w/ Clinical resources) / 55 integration — all pass |

## 4. Prompts for the morning

**1. Professional Development** — `/opal-critical`
> Confirm whether `backend/tests/integration/readonly-and-
> hardening.itest.js`'s "D-6/D-7: storage failure behaviour" case
> (missing/unwritable storage object on the PD-document upload path) fails
> in real CI the way it failed in tonight's audit sandbox. Run:
> `DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config
> jest.integration.config.js tests/integration/readonly-and-
> hardening.itest.js --runInBand`. If it passes in CI, this was sandbox
> noise (the audit container runs as root, which defeats the test's
> `chmod`-based failure simulation) — no code change needed, just note it
> in this feature's `STATUS.md` so the label reverts to `built-untested`.
> If it also fails in CI, `backend/profile-routes.js`'s PD-document upload
> handler needs a fix so a storage write failure returns a 5xx and leaves
> no orphaned `pd_documents` row. Done means: that test passes, confirmed
> in CI.

**2. Employee Personal Page (My Profile Tab)** — `/opal-critical`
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

**3. Portal Onboarding Workflow** — `/opal-feature`
> Open the admin journey board (`frontend/current/onboarding-journey.js`,
> backed by `backend/onboarding-journey-routes.js`) as owner/admin and
> build and send one real test offer end to end — edit, preview, download
> as PDF and as a document, confirm they look identical, click Send. Done
> means: a dated entry in `docs/qa/BROWSER_QA_RESULTS.md` showing a test
> offer sent.

**4. Report Templates** — `/opal-critical`
> Generate an FCA report (`backend/fca-routes.js` + `frontend/current/
> fca.js`), a Progress Letter and a Client Agreement Form (`backend/
> templates-routes.js`'s `progress_report` and `service_agreement`
> catalogue entries + `frontend/current/templates.js`) for a test client
> in a browser, end to end. Done means: a dated entry in
> `docs/qa/BROWSER_QA_RESULTS.md` showing all three generated.

**5. Interactive Assessments / Splose-Outlook / Xero** — pick whichever
the team gets to first (all `/opal-critical`, all the same shape: connect
or exercise a real external dependency and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`). See last night's brief
(`docs/qa/nightly/2026-12-18.md` §4, items 4/5a/5b) for the full prompts —
unchanged tonight since nothing in the code or the evidence moved.

## 5. Ideas without a start

No feature folder was newly created tonight — all 13 already existed from
prior nights. One `START.md` changed tonight because its evidence label
changed: **Professional Development**, moved from `built-untested` to
`broken` (not from new code — see §2). No other feature's label moved.

## 6. What changed since last audit

**Nothing in the code.** `git log --since="2026-12-18" -- backend
frontend/current` returns zero commits. `develop`'s HEAD is the same
commit (`b8dbc2e`) all three recent audits have read.

What changed is this audit's own findings on re-running tests, and they
are not flattering to the last two nights' bookkeeping:

- **A claimed test file does not exist.** The 2026-12-18 brief stated
  that `profile-routes.test.js` existed, ran as part of a 387-test
  onboarding/profile batch, and passed. `ls backend/tests/ | grep -i
  profile` returns nothing — there is no such file in this checkout, on
  either night's commit. This wasn't a typo-level slip: that line
  specifically described the file as having been run and having passed.
  Tonight's Portal Onboarding Workflow unit count (290 tests, 10 files)
  is the real, re-run number for that card; the gap to "387" is not fully
  explained by this one file and this audit did not try to reverse-engineer
  the rest — it reports only what it personally ran and observed.
- **An integration-test count folded in a different subsystem's tests.**
  The 2026-12-18 brief reported "15 suites, 213 tests" for Xero
  Integration Works' integration coverage — but its own "Located files"
  section says the NDIS billing/invoicing engine (`backend/billing/*`) is
  "separate from this card... not the same work." The 213 figure appears
  to include that separate engine's tests anyway. Tonight's figure (6
  suites, 53 tests) is scoped to only the Xero/accounting/payroll files
  this card actually names.
- **A test previously reported as passing now fails.** `readonly-and-
  hardening.itest.js` was listed in the 2026-12-18 Employee Personal Page
  `STATUS.md` as one of the "profile-related tests that do exist and
  pass." Re-run tonight (twice, in isolation and in a batch), its D-6/D-7
  case fails consistently. The code is unchanged, so either this is a
  genuinely flaky test, or last night's audit reported a result it did
  not actually observe, or last night's sandbox was not running as root
  the way tonight's is. This audit cannot distinguish between those from
  here — it can only report what it saw tonight and flag the discrepancy.

Taken together: tonight's numbers in §3 are ones this audit personally
ran and watched pass or fail (see §7 for the exact commands). Guard-check
and located-file claims that depend only on reading unchanged source code
(not on running anything) were spot-checked tonight — `ENABLE_WHODAS_
ASSESSMENT`'s default-off flag, the `routes-outlook-integration.js` orphan
file, the `profile-routes.js` inline `canApprove()` guard on all three
approval routes, the "Upload anyway" button in `resourcelibrary.js`, and
the absence of "offer"/"FCA"/"template" matches in the E2E specs — and all
held up. The team should treat prior nights' *test-execution* claims with
more caution than their *code-reading* claims going forward.

The 2026-12-17 audit's observation still stands, unchanged: the actively-
developed NDIS invoicing/billing engine (`backend/billing/*`) has no
tracker card of its own.

## 7. Technical detail

**Setup**: `backend/node_modules/.bin/jest` present; PostgreSQL 16 was
already running (`16/main (port 5432): online`). `npm ci`/`npm install`
were not run. Tracker fetch: `NODE_USE_ENV_PROXY=1
SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-
tracker.mjs /tmp/tracker.json` → "13 features, 19 tasks" — succeeded.

**Last-audit window**: the newest brief on `origin/claude/nightly-audit`
was `2026-12-18.md`. `git log --since="2026-12-18" --stat -- backend
frontend/current` returned 0 commits, confirmed independently by
comparing `develop`'s HEAD (`b8dbc2e`) to the commit both the 2026-12-17
and 2026-12-18 briefs say they audited (identical). A `node --check` sweep
of every `backend/*.js` file tonight found zero syntax errors.

**Unit tests run tonight**, as targeted `npx jest <files>` batches, never
the complete suite, each re-run from scratch (file lists independently
reconstructed and verified to exist, not copied from the prior brief):
- Snapshot (Automated Reminders): 1 suite / 5 tests — pass.
- Clinical resources + Opa Mobile (shared, 20 files): 20 suites / 608
  passed + 12 skipped (620 total) — pass.
- Inductions + Interactive Assessments (shared, 14 files): 14 suites /
  777 tests — pass.
- Portal Onboarding Workflow (10 files): 10 suites / 290 tests — pass.
- Employee Personal Page (`credential-surface-guards.test.js`): 1 suite /
  28 tests — pass.
- Portal–Splose–Outlook (22 files): 23 suites matched / 313 tests — pass.
- Xero/finance/billing/invoicing (21 files): 21 suites / 239 tests —
  pass (one informational Jest warning about a worker not exiting
  gracefully — a leaked timer/handle, not a test failure).
- Report Templates (16 files): 16 suites / 644 tests — pass.
- Extra profile-adjacent (`permissions.test.js`, `smart-route-
  backend.test.js`, `security.test.js`, `pd-catalogue-guards.test.js`):
  6 suites matched / 154 tests — pass.

Total unit tonight: ~112 suites, ~3,058 tests passed, 12 skipped
(pre-existing conditional cases), **0 failures**.

**Integration tests run tonight** (`DB_NAME=therapy_scheduler_audit
DB_PASSWORD=audit npx jest --config jest.integration.config.js <files>
--runInBand`, never the complete suite):
- Onboarding (6 files): 193 tests — pass (~2.7 min).
- Report Templates (3 files): 123 tests — pass (~51 s).
- WHODAS/assessments (2 files): 81 tests — pass (~28 s).
- Splose/Outlook (13 files): 147 tests — pass (~72 s).
- Clinical resources (7 files): 168 tests — pass (~84 s, one transient
  "deadlock detected" WARN during a deferred-preview-generation retry —
  handled, not a failure).
- Opa Mobile (8 files): 55 tests — pass (~33 s).
- Xero/accounting/payroll (6 files, re-scoped — see §6): 53 tests — pass
  (~23 s).
- Employee Personal Page (`credential-scans.itest.js` +
  `audit.itest.js`): 27 tests — pass (~14 s).
- **`readonly-and-hardening.itest.js`: 1 suite, 5 tests, 4 passed, 1
  failed** (D-6/D-7 storage-failure case — see §2). Re-run in isolation
  with the same result. `whoami` in this container returns `root`;
  `.github/workflows/ci.yml` has no `container:`/`user:` directive, so
  GitHub's `ubuntu-latest` runners execute as the non-root `runner` user.

Total integration tonight: 47 suites across 9 batches, 847 tests passed,
1 failed.

**Per the weekly rule**: tonight (2026-12-19 UTC, a Saturday) is not a
Sunday, so `npm test` / `npm run test:integration` were **not** run in
full — only the targeted batches above.

**Could not locate** (unchanged from prior nights, not re-investigated
tonight since nothing in the code moved): a distinct "Multi Calendar
Rules" named code path (closest match: `calendar-permissions.js`'s
read-only view-all-calendars logic). No standalone `snapshot.js`/
`accounting.js` frontend files — both render inline inside
`mockup_v3.html`. `backend/onboarding-policies/` is listed in
`CLAUDE.md`'s repo map but does not exist in this checkout.

**Dead code**: `backend/routes-outlook-integration.js` defines Outlook
OAuth routes nearly identical to `backend/routes.js`'s real ones but is
never `require`d by `server.js` — re-confirmed tonight with a direct
`grep`. Still safe to review for removal.

**Tracker write-back**: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. Run once, after classification was finalised, per the agent
prompt's instruction to do this before the git push.

**Open questions for the team** (unchanged from prior nights):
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
5. **New tonight**: is `readonly-and-hardening.itest.js`'s D-6/D-7 case
   confirmed passing in real (non-root) CI? If the team can share that
   result, it resolves whether Professional Development's `broken` label
   tonight was sandbox noise or a real finding.
