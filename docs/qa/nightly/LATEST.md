# Nightly tracker audit — 2026-12-20

## 1. Status line

**RAN** — 2026-12-20, ~18:10–19:25 UTC. Commit audited: `b8dbc2e`
(`origin/develop`, "feat(induction): revised inductions go live with the
deploy, keeping portal edits and assigned ones") — **the same commit the
2026-12-17, -18 and -19 audits read.** Zero commits have touched `backend/`
or `frontend/current/` in four audits running.

Counts across the 13 tracker features: **2 proven** (Opa Mobile Companion,
Inductions), **1 built-untested** (Xero Integration Works), **2
needs-refinement** (Employee Personal Page, Portal Onboarding Workflow),
**4 tab-unproven** (Clinical resources, Interactive Assessments, Report
Templates, Portal–Splose–Outlook Integration Works), **1 broken**
(Professional Development), **1 split** (Automated Reminders — untouched
+ needs-refinement, see below), **2 untouched** (Password Master Document,
Update Opal Docs Register — not coding tasks).

Two labels moved tonight relative to the 2026-12-19 brief, **not because
any code changed** — see §5 for why.

## 2. Do this first

1. **Professional Development — `broken`.** Re-running
   `backend/tests/integration/readonly-and-hardening.itest.js` tonight
   (as part of the full weekly integration run — see §7) found the same
   failure as 2026-12-19: the D-6/D-7 storage-failure case expects a 5xx
   and gets `201` instead. The code is unchanged. The carried-over theory
   is that this sandbox runs as `root`, and the test's `fs.chmodSync`
   write-failure simulation does not block a root-owned process — but
   that is still a theory, not a confirmation. Someone needs to run this
   exact test in real (non-root) CI. See
   `docs/qa/nightly/features/professional-development/STATUS.md`.
2. **Portal–Splose–Outlook Integration Works — `tab-unproven`.** Booking
   sync, the saved-vs-synced indicator, travel-time calculation and the
   Outlook read-only feed are all built, guarded and pass a large
   unit+integration test suite — but nothing here has ever run against a
   real Splose or Outlook account, and no browser/E2E evidence proves the
   Calendar/Book tabs actually work end to end for a user.
3. **Report Templates — `tab-unproven`.** FCA reports, Progress Letters
   and the Client Agreement Form are all built, guarded and heavily
   tested, but nobody has generated any of the three for a test client in
   a browser — `docs/qa/BROWSER_QA_RESULTS.md` doesn't cover this
   subsystem at all.
4. **Interactive Assessments — `tab-unproven`.** The WHODAS 2.0 engine is
   built, feature-flag-gated, and heavily tested (including the flag's
   fail-closed behaviour), but nobody has completed an assessment for a
   test client in a browser.
5. **Clinical resources — `tab-unproven`.** The owner's privacy-override
   upload path is built, guarded and covered by an integration test that
   exercises the override directly — but the specific owner browser
   walkthrough the tracker itself asks for has never been logged.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | proven | Mobile case-noting + calendar API guarded, AI-governed, fully tested; no tab exists to browser-test (separate mobile client) | 5 unit files + 7 integration files — all pass |
| Clinical resources | idea | tab-unproven | Privacy-override upload guarded and integration-tested; no owner browser walkthrough logged | 4 unit + 4 integration files — all pass |
| Inductions | idea | proven | Engine guarded, AI-governed, unit+integration tested; the Splose-at-Opal module's rendering is confirmed by an E2E spec | 8 unit + 8 integration files — all pass; e2e/tests/tutorials.spec.js covers the Splose group card |
| Professional Development | idea | **broken** | CPD/PD guarded correctly, but the located storage-failure test fails tonight (likely sandbox-root noise, unconfirmed) | readonly-and-hardening.itest.js: 4/5 cases pass, D-6/D-7 fails; 3 unit files pass |
| Employee Personal Page (My Profile Tab) | idea | needs-refinement | Owner-only approval guard correct, but zero test exercises the non-owner-403 / owner-200 behaviour on leave/CPD/credential approval | 6 unit + 3 integration files — all pass (none test the specific approval RBAC) |
| Portal Onboarding Workflow | idea | needs-refinement | Letter of Offer + dynamic contract built, guarded, tested; SharePoint storage untouched; tracker's own task checklist looks stale against the code | 8 integration files — all pass; 1 unrelated unit test fails (see §6) |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 7 unit + 3 integration files — all pass |
| Report Templates | idea | tab-unproven | FCA/Letters/Templates guarded and heavily tested; zero browser proof of generation | 17 unit + 3 integration files — all pass |
| Xero Integration Works | idea | built-untested | Finance dashboard + payroll push guarded, unit+integration tested; never run against a real Xero org | 7 unit + 4 integration files — all pass |
| Automated Reminders | idea | split | Client reminders: no code exists at all. Snapshot: built, guarded, tested; 2/6 checklist items already done | Snapshot: 1 unit + 2 integration files — pass. Reminders: none exist |
| Portal–Splose–Outlook Integration Works | idea | tab-unproven | Booking sync, sync indicator, travel time, Outlook feed all guarded and heavily tested; no real two-way sync ever run | 29 unit + 11 integration files — all pass |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive document | none — none exists |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint/Excel register | none — none exists |

## 4. Prompts for the morning

**1. Professional Development** — `/opal-critical`
> Run `DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config
> jest.integration.config.js tests/integration/readonly-and-
> hardening.itest.js --runInBand` in real (non-root) CI. Tonight's audit
> sandbox (root) got the D-6/D-7 case failing:
> `expect(fail.status).toBeGreaterThanOrEqual(500)` received `201`. If it
> passes in real CI, this was sandbox noise — update
> `docs/qa/nightly/features/professional-development/STATUS.md` to note
> it and the label should revert. If it also fails in CI,
> `backend/profile-routes.js`'s PD-document upload handler needs a fix so
> a storage write failure returns a 5xx and leaves no orphaned
> `pd_documents` row. Done means: that test passes, confirmed in CI.

**2. Portal–Splose–Outlook Integration Works** — `/opal-critical`
> Connect a real (non-production) Splose and Outlook account on staging
> and run one real two-way booking sync: create a booking in the portal
> and confirm it reaches Splose; create one in Splose and confirm it
> reaches the portal; confirm Outlook mirrors the result read-only. Log
> the result. Done means: a logged real two-way sync result.

**3. Report Templates** — `/opal-feature`
> As a test client in a browser, generate an FCA report
> (`backend/fca-routes.js` + `frontend/current/fca.js`), a Progress
> Letter, and a Client Agreement Form (`backend/templates-routes.js`'s
> `progress_report`/`service_agreement` catalogue entries +
> `frontend/current/templates.js`), end to end. Done means: a dated entry
> in `docs/qa/BROWSER_QA_RESULTS.md` showing all three generated.

**4. Interactive Assessments** — `/opal-feature`
> Confirm `ENABLE_WHODAS_ASSESSMENT` is on in the relevant live
> environment, then as a test client in a browser run a full WHODAS
> assessment end to end. Done means: a dated entry in
> `docs/qa/BROWSER_QA_RESULTS.md` covering a completed WHODAS assessment.

**5. Clinical resources** — `/opal-feature`
> As the owner, sign in to a browser session and upload a file the
> privacy scanner would normally refuse, then use the override/acknowledge
> step. Confirm the file is accepted and re-scanned. Done means: a dated
> entry in `docs/qa/BROWSER_QA_RESULTS.md` covering the owner
> privacy-override walkthrough.

## 5. Ideas without a start

No feature folder is newly created tonight in the sense of a brand-new
tracker idea — all 13 already existed from prior nights on
`claude/nightly-audit`. Two `START.md` files changed in substance tonight
because their evidence label moved, **neither as a reaction to new code**
(the commit is unchanged — see §6/§7):

- **Opa Mobile Companion**: moved from `tab-unproven` (2026-12-17 through
  -19) to `proven` tonight. This is a reasoning change, not a code or test
  change: this feature has no `mockup_v3.html` tab at all (it is a
  separate mobile client with no portal page to browser-test), so this
  audit judged the "for a tab" browser/E2E clause in the `proven`
  definition does not apply to it, where prior nights applied it anyway.
  `START.md` was replaced with the required two-line proven note.
- **Inductions**: already `proven` on 2026-12-19; tonight's independent
  re-investigation reached the same conclusion and additionally corrected
  a prior finding — the "Splose Inductions" tracker sub-task is not
  `untouched`, it is a real, built, E2E-tested module
  (`frontend/current/induction-modules.js:1687`, "Splose at Opal: The Big
  Picture", confirmed rendering by `e2e/tests/tutorials.spec.js:78-80`).
  `START.md`'s content is unchanged in substance.

Separately, this audit ran from a fresh `origin/develop` checkout rather
than reading the prior night's `docs/qa/nightly/features/` folders before
writing (see §7's "Setup correction") — every STATUS.md tonight was
independently re-derived from the code, not copied from 2026-12-19's
version, and happens to agree with it closely except for the two items
above.

## 6. What changed since last audit

**Nothing in the code.** `git log --since="2026-12-19" -- backend
frontend/current` returns zero commits. `develop`'s HEAD (`b8dbc2e`) is
the same commit the 2026-12-17, -18 and -19 audits read — this is the
fourth audit in a row to read the exact same commit.

**One unrelated test failure, found by this audit's weekly full unit run,
not previously reported**: `backend/tests/onboarding-document-reader.test.js`
fails with `Cannot find module '@tesseract.js-data/eng/package.json'`.
`@tesseract.js-data/eng` is a declared dependency
(`backend/package.json:29`) that is missing from the installed
`node_modules` — an environment provisioning gap, not a code regression
(the file's own commits predate this and the last several audit windows).
Flagged under Portal Onboarding Workflow's STATUS.md since that is the
closest matching feature, but it is really an environment/ops issue for
whoever manages this cloud environment's setup script, not a tracker task.

**Subsystem with heavy prior development and no tracker card, still
unchanged**: the NDIS invoicing/billing/timesheets/accounts engine
(`backend/invoicing-routes.js`, `backend/billing/*`,
`backend/timesheet-routes.js`, `frontend/current/invoicing.js`,
`frontend/current/timesheets.js`) saw by far the heaviest commit activity
of any subsystem in the weeks before this audit window (addons work
tracked under its own `G1`–`G4`/`TIMESHEETS-N`/`ACCOUNTS-N` codes, not the
Opal Development Manager). It still has no tracker feature of its own —
first flagged by the 2026-12-17 audit and unchanged since.

## 7. Technical detail

**Setup**: `backend/node_modules/.bin/jest` present; PostgreSQL was down
at the start (`service postgresql start` brought it online). `npm ci` /
`npm install` were not run. Tracker fetch succeeded: "13 features, 19
tasks".

**Setup correction (worth flagging for whoever edits the agent prompt)**:
this audit's bootstrap checked out `origin/develop` fresh and looked for
`docs/qa/nightly/*.md` there to find the last-audit date, per
`scripts/nightly-audit/PROMPT.md` §Setup step 5. `develop` has no such
files — the nightly briefs only ever land on `claude/nightly-audit`, which
the agent prompt says must never be merged. So this audit initially (and
wrongly) treated tonight as a first run and used a 14-day window. Midway
through, it fetched `origin/claude/nightly-audit` and found real history
back to 2026-11-15, with the last brief dated 2026-12-19 — the correct
last-audit date. All "addressed this window" / "commits in the window"
claims in the feature folders were corrected to use 2026-12-19 as the
boundary before this brief was written (in practice this made no
difference to any pass/fail result, only to two features' "addressed this
window" field, which both corrected from a wrong "yes" to the right "no").
**Recommendation**: `scripts/nightly-audit/PROMPT.md` §Setup step 5 should
say to check `docs/qa/nightly/` on `origin/claude/nightly-audit`, not on
the `develop` checkout, since that is the only branch the briefs are ever
committed to.

**Weekly full suites** (today, 2026-12-20 UTC, is a Sunday, so per the
agent prompt's weekly rule both complete suites were run — the only night
this is permitted):

- `npm test` (full unit suite): **261 suites passed, 1 failed, 262
  total; 6557 tests passed, 12 skipped, 1 failed, 6570 total.** Runtime
  48.3 s. The one failure: `tests/onboarding-document-reader.test.js` —
  see §6.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npm run
  test:integration` (full integration suite): **108 suites passed, 1
  failed, 109 total; 2239 tests passed, 1 failed, 2240 total.** Runtime
  ~35.6 min. The one failure: `tests/integration/readonly-and-
  hardening.itest.js`'s D-6/D-7 case — see §2/§4 item 1. The first attempt
  at this run was piped through `tail` and backgrounded with a 30-minute
  limit; it was killed at that limit with no usable output captured (the
  pipe buffers until the source process exits, so a killed process leaves
  nothing). It was restarted writing directly to a log file with a 2-hour
  limit, which is what produced the numbers above.

**`node --check`**: swept every backend file this audit located across
all 13 features tonight (not a full repo sweep) — zero syntax errors.

**Could not locate**: no SMS/cron/scheduler code for client appointment
reminders (confirmed absent, not just unexamined); no separate
PD-specific route file (Professional Development and Employee Personal
Page share `backend/profile-routes.js`); no `backend/onboarding-
policies/` directory despite `CLAUDE.md`'s repo map listing it; no
`backend/service-agreement-routes.js` despite the same repo map listing
it (the Client Agreement Form is actually served through the generic
`backend/templates-routes.js` + `backend/templates/service-
agreement-map.js`).

**Dead code**: `backend/routes-outlook-integration.js` defines Outlook
OAuth/event routes nearly identical to `backend/routes.js`'s real ones
but is never `require`d by `server.js` — confirmed again tonight by direct
grep. Safe to review for removal; not a security risk since it is
unreachable.

**Tracker write-back**: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. Run once, after classification was finalised, before the git
push, per the agent prompt's instruction.

**Open questions for the team** (carried over from prior nights, still
unresolved):
1. Does "Progress Letter" / "Client Agreement Form" map exactly to
   `progress_report` / `service_agreement` in
   `backend/templates/catalogue.js`? The wording still doesn't match
   exactly.
2. Should "Professional Development" be merged into "Employee Personal
   Page (My Profile Tab)" in the tracker — no code anywhere treats them
   as separate subsystems; they share one route file.
3. The NDIS invoicing/billing engine, Owner Calendar access rules, and
   Timesheets remain under heavy development with no tracker card — see
   §6. Should one be created, or is this tracked elsewhere deliberately?
4. `scripts/nightly-audit/PROMPT.md` §Setup step 5's last-audit-date check
   should point at `claude/nightly-audit`, not `develop` — see the setup
   correction above.
