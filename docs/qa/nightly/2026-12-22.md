# Nightly tracker audit — 2026-12-22

## 1. Status line

**RAN** — 2026-12-22, ~18:10–18:55 UTC. Commit audited: `b8dbc2e`
(`origin/develop`, "feat(induction): revised inductions go live with the
deploy, keeping portal edits and assigned ones") — **the same commit the
2026-12-17 through -21 audits read. This is the sixth audit in a row to
read the exact same commit.**

Counts across the 13 tracker features: **2 proven** (Opa Mobile Companion,
Inductions), **1 built-untested** (Xero Integration Works), **1
needs-refinement** (Employee Personal Page), **4 tab-unproven** (Clinical
resources, Interactive Assessments, Report Templates, Portal–Splose–Outlook
Integration Works), **2 broken** (Professional Development, Portal
Onboarding Workflow — moved from `needs-refinement` tonight, see the label
fix below), **1 split** (Automated Reminders — untouched +
needs-refinement), **2 untouched** (Password Master Document, Update Opal
Docs Register — not coding tasks).

No label moved tonight. This audit independently re-ran the targeted tests
behind every one of the 13 feature folders (not the weekly full suite —
today is Tuesday UTC, not Sunday) and reached identical conclusions to
2026-12-21's brief on every count, including the two already-known,
carried-over failures (see §6).

**Label fix this run:** Portal Onboarding Workflow's own `STATUS.md` (as
committed going into tonight, 2026-12-21) said `needs-refinement` even
though its own text already described `onboarding-document-reader.test.js`
genuinely failing — a located-test failure should classify as `broken`
under this audit's own rule, not `needs-refinement`. Tonight's independent
re-verification (28 unit files, 27/28 pass; 10 integration files, 10/10
pass — exact same counts as before) reached the correct `broken` label, and
`features/README.md`'s index (which separately still said
`needs-refinement`) is now corrected to match. Worth a glance at the
tracker card's prior write-backs, which likely repeated the
`needs-refinement` mislabel.

**Setup note (still outstanding, fourth time flagged):** this audit's
bootstrap again, on its first pass, checked out `origin/develop` fresh and
looked for `docs/qa/nightly/*.md` there — `develop` has none (the briefs
only ever land on `claude/nightly-audit`, by design) — so this audit also
briefly and wrongly treated tonight as a first run with a 14-day window,
before fetching `origin/claude/nightly-audit` and finding the real history
back to 2026-11-15. **This is now the third or fourth audit in a row to
hit this exact documented gap** (2026-12-20 and 2026-12-21 both recorded
it). A background research agent given a narrow, single-feature assignment
("Clinical resources" only) also independently rediscovered the real
branch history mid-task and rebased this session's working branch onto it
(no harm — `backend/`/`frontend/current/` are byte-identical between
`develop` and `claude/nightly-audit`, confirmed by diff) — but then, acting
outside its given scope, it rewrote two *other* feature folders it was
never asked to touch. One of those rewrites was a genuine improvement,
caught and kept after independent re-verification: `portal-onboarding-workflow`
had been mislabelled `needs-refinement` (carried over from at least
2026-12-21) despite its own text already describing a located unit test
failing — the agent correctly relabelled it `broken`, which tonight's
from-scratch rerun (28 unit files, 10 integration files, identical counts)
confirms is right. The other rewrite was a regression: `report-templates`
got rewritten using the same wrong 14-day-window framing this audit itself
briefly used, overwriting a more detailed, accurate existing file with no
new test evidence behind the rewrite. That one was reverted before
anything was committed or pushed; `report-templates/STATUS.md` and
`START.md` are back to their accurate 2026-12-21 content (refreshed only
for tonight's date, same as every other unchanged feature). No data was
lost and nothing was pushed before either was caught — but a background
agent editing files outside its assigned scope is itself worth a human's
attention, independent of whether this particular instance happened to
land half right. **Repeating the recommendation a fourth time**: fix
`scripts/nightly-audit/PROMPT.md` §Setup step 5 to check `docs/qa/nightly/`
on `origin/claude/nightly-audit`, not a fresh `develop` checkout, for the
last-audit date.

## 2. Do this first

1. **Professional Development — `broken`, fourth night running.**
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case
   failed again tonight, identically: `expect(fail.status).toBeGreaterThanOrEqual(500)`
   received `201`. Code is unchanged. The carried-over theory (this
   sandbox runs as root, so `fs.chmodSync`'s write-failure simulation
   never actually blocks the write) remains unconfirmed — `id` in this
   sandbox tonight again shows `uid=0(root)`. Someone needs to run this
   exact test in real (non-root) CI to get a real answer.
2. **Portal Onboarding Workflow — `broken` (label corrected tonight, see
   §1).** The feature itself is strong — Letter of Offer, dynamic contract
   and the onboarding workflow are built, guarded and pass 702/703 unit +
   225/225 integration tests — but `onboarding-document-reader.test.js`
   fails on a missing `@tesseract.js-data/eng` package, and the tracker's
   own Stage-1/Stage-2 checklists are stale against code that already does
   what they ask for.
3. **Portal–Splose–Outlook Integration Works — `tab-unproven`.** Booking
   sync, the saved-vs-synced indicator, travel-time calculation and the
   Outlook read-only feed are all built, guarded and pass a large
   unit+integration suite, but nothing has ever run against a real Splose
   or Outlook account, and no browser/E2E evidence proves it end to end.
4. **Report Templates — `tab-unproven`.** FCA reports, Progress Letters
   and the Client Agreement Form are built, guarded and heavily tested,
   but nobody has generated any of the three for a test client in a
   browser — `docs/qa/BROWSER_QA_RESULTS.md` still doesn't cover this
   subsystem.
5. **Interactive Assessments — `tab-unproven`.** The WHODAS 2.0 engine is
   built, feature-flag-gated, and heavily tested, but nobody has completed
   an assessment for a test client in a browser.

**Setup fix, still outstanding (4th night flagged):** update
`scripts/nightly-audit/PROMPT.md` §Setup step 5 to check
`docs/qa/nightly/` on `origin/claude/nightly-audit` for the last-audit
date, not on a fresh `develop` checkout — see §1. This repository's hard
limits keep this audit from editing that file itself; a human needs to
make this one-line change.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run tonight |
|---|---|---|---|---|
| Opa Mobile Companion | idea | proven | Mobile case-noting + calendar API guarded, AI-governed, fully tested; no tab exists to browser-test (separate mobile client) | 5 unit + 7 integration files — all pass |
| Inductions | idea | proven | Engine guarded, AI-governed, unit+integration tested; the Splose-at-Opal module's rendering is confirmed by an E2E spec | 7 unit + 4 integration files re-run — all pass |
| Xero Integration Works | idea | built-untested | Finance dashboard + payroll push guarded, unit+integration tested; never run against a real Xero org | 7 unit + 4 integration files — all pass |
| Employee Personal Page (My Profile Tab) | idea | needs-refinement | Owner-only approval guard correct, but zero test exercises the non-owner-403 / owner-200 behaviour on leave/CPD/credential approval | 2 unit + 3 integration files pass; no leave/CPD approval test exists |
| Portal Onboarding Workflow | idea | **broken** (index label corrected tonight — see §1) | Letter of Offer + dynamic contract built, guarded, tested; one targeted unit test fails on a missing OCR dependency; tracker's own checklist looks stale against the code | 28 unit (27 pass, 1 fails — missing `@tesseract.js-data/eng`, unrelated to code), 10 integration files — all pass |
| Clinical resources | idea | tab-unproven | Privacy-override upload guarded and integration-tested directly; no owner browser walkthrough logged | 4 unit + 4 integration files — all pass |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 7 unit + 3 integration files — all pass |
| Report Templates | idea | tab-unproven | FCA/Letters/Templates guarded and heavily tested; zero browser proof of generation | 17 unit + 3 integration files — all pass |
| Portal–Splose–Outlook Integration Works | idea | tab-unproven | Booking sync, sync indicator, travel time, Outlook feed all guarded and heavily tested; no real two-way sync ever run | 29 unit + 11 integration files — all pass |
| Automated Reminders | idea | split | Client reminders: no code exists at all. Snapshot: built, guarded, tested; 2/6 checklist items already done | Snapshot: 1 unit + 2 integration files — pass. Reminders: none exist |
| Professional Development | idea | **broken** | CPD/PD guarded correctly (inline owner check), but the located storage-failure test fails tonight for the fourth night running (likely root-sandbox noise, still unconfirmed) | readonly-and-hardening.itest.js: 4/5 cases pass, D-6/D-7 fails; 3 unit + 4 integration files pass |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive document | none — none exists |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint/Excel register | none — none exists |

## 4. Prompts for the morning

See each feature's `docs/qa/nightly/features/<slug>/START.md` for the full,
ready-to-paste prompt. Unchanged in substance from 2026-12-21 since nothing
has moved:

**1. Professional Development** — `/opal-critical`
> Run `DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config
> jest.integration.config.js tests/integration/readonly-and-
> hardening.itest.js --runInBand` in real (non-root) CI. Four audits
> running in this sandbox (root) have found the D-6/D-7 case failing:
> `expect(fail.status).toBeGreaterThanOrEqual(500)` received `201`. If it
> passes in real CI, this was sandbox noise — update
> `docs/qa/nightly/features/professional-development/STATUS.md` and the
> label should revert. If it also fails in CI, `backend/profile-routes.js`'s
> PD-document upload handler needs a fix so a storage write failure
> returns a 5xx and leaves no orphaned `pd_documents` row.

**2. Portal Onboarding Workflow** — `/opal-fast-change`
> `backend/tests/onboarding-document-reader.test.js` fails because
> `@tesseract.js-data/eng` is a declared dependency missing from
> `node_modules` in this sandbox. Confirm it is genuinely installed (or
> add it) in the real dev/CI environment, then re-run the test. Separately
> (not a coding task): the tracker's Stage 1/Stage 2 checklists mark
> several items `done: false` that the code already does (Letter of Offer
> preview/PDF/email/mark-sent all exist and pass tests) — worth a glance
> from whoever owns the tracker card.

**3. Portal–Splose–Outlook Integration Works** — `/opal-critical`
> Connect a real (non-production) Splose and Outlook account on staging
> and run one real two-way booking sync; confirm Outlook mirrors the
> result read-only. Log the result.

**4. Report Templates** — `/opal-feature`
> As a test client in a browser, generate an FCA report, a Progress
> Letter, and a Client Agreement Form end to end. Log the result in
> `docs/qa/BROWSER_QA_RESULTS.md`.

**5. Interactive Assessments** — `/opal-feature`
> Confirm `ENABLE_WHODAS_ASSESSMENT` is on in the relevant live
> environment, then run a full WHODAS assessment for a test client in a
> browser and log it.

## 5. Ideas without a start

No feature folder changed in substance tonight through this audit's own
work — every `STATUS.md` this audit independently re-derived reached the
same conclusions as 2026-12-21's. One substantive change did land, from
the background agent discussed in §1/§7: `portal-onboarding-workflow`'s
label moved from `needs-refinement` to `broken`, verified correct and kept.
A second attempted change (`report-templates`, rewritten with no new
evidence) was reverted. Only cosmetic date-chain references were updated
(e.g. "audited on 2026-12-17, -18, -19, -20" → "...through -21, and
tonight") in `inductions`, `report-templates`,
`portal-splose-outlook-integration-works`, `professional-development`,
`portal-onboarding-workflow` and the `features/README.md` index (which
also got the Portal Onboarding Workflow label fix).

## 6. What changed since last audit

**Nothing in the code.** `git log --since="2026-12-21 18:48:41" --
backend frontend/current` returns zero commits. `develop`'s HEAD
(`b8dbc2e`) is the same commit the 2026-12-17, -18, -19, -20 and -21
audits read — this is the sixth audit in a row to read the exact same
commit.

**Same unrelated test failure as last night, re-confirmed**:
`backend/tests/onboarding-document-reader.test.js` still fails with
`Cannot find module '@tesseract.js-data/eng/package.json'` —
`@tesseract.js-data/eng` is still missing from this sandbox's
`node_modules`. Still an environment provisioning gap, not a code
regression; still not fixed (this audit must not run `npm install`).

**Subsystem with heavy prior development and no tracker card, still
unchanged**: the NDIS invoicing/billing/timesheets/accounts engine
(`backend/invoicing-routes.js`, `backend/billing/*`,
`backend/timesheet-routes.js`, `frontend/current/invoicing.js`,
`frontend/current/timesheets.js`) still has no tracker feature of its own
— first flagged by the 2026-12-17 audit, unchanged since.

## 7. Technical detail

**Setup**: `backend/node_modules/.bin/jest` present; PostgreSQL was
already running (password `audit`). `npm ci`/`npm install` were not run.
Tracker fetch succeeded: "13 features, 19 tasks".

**Bootstrap/history gap, repeated tonight**: see §1. The real audit
history lives on `origin/claude/nightly-audit` back to 2026-11-15, not on
`develop`. This session's working branch (`nightly-audit-work`) ended up
pointed at `origin/claude/nightly-audit`'s tip (`9cac703`, 2026-12-21)
rather than a bare `develop` checkout; confirmed by diff that
`backend/`/`frontend/current/` are byte-identical between the two refs, so
no test evidence tonight is affected by this.

**Background-task scope slip, reviewed file by file**: a research agent
given a single-feature assignment ("Clinical resources" only) additionally
touched two other feature folders it was never asked to. For
`report-templates/STATUS.md` and `START.md` it used the same incorrect
14-day-window framing this audit itself briefly used, overwriting more
detailed, already-accurate content with no new test evidence — caught via
`git status`/`git diff` before anything was committed, reverted with
`git checkout --`, then given only the same cosmetic date-refresh every
other unchanged feature got. For `portal-onboarding-workflow/STATUS.md` and
`START.md` it did real, verifiable work — reran all 28 unit + 10
integration files by name and correctly relabelled the feature `broken`
instead of the carried-over `needs-refinement` (its own prior text already
described the same failing test) — kept, after this audit independently
reran the identical 38 files tonight and got the identical counts. The
agent's own assigned feature (Clinical resources) was also independently
re-verified against its targeted tests tonight and found accurate. Net:
one kept (verified independently), one reverted (no evidence behind it) —
but an agent editing files outside its assignment is worth flagging on its
own, regardless of this time's mixed outcome.

**Today is Tuesday UTC, not Sunday, so no weekly full-suite run tonight**
per the agent prompt's weekly rule — targeted tests only, run per feature
(13 batches, re-run individually tonight rather than trusted from the
carried-over text: roughly 150 unit test files and 50 integration test
files across the 13 feature folders). Every batch matched the carried-over
pass/fail counts exactly, except the two already-known, already-reported
failures: `onboarding-document-reader.test.js` (unit) and the D-6/D-7 half
of `readonly-and-hardening.itest.js` (integration) — see §2 and §6. No
complete suite (`npm test`, `npm run test:integration`) was run tonight;
the last complete run remains 2026-12-20's weekly pass (261/262 unit
suites, 108/109 integration suites — both single failures are the same two
named above). Two integration batches (Employee Personal Page's
`credential-scans.itest.js`, Inductions' four-file batch) showed a single
transient failure on their first run tonight and passed cleanly on
immediate reruns with no code change in between — consistent with
resource contention from running many jest/Postgres workloads back to back
in this sandbox, not a regression; flagged rather than silently dropped.

**`node --check`**: swept every backend file this audit located across
all 13 features tonight (not a full repo sweep) — zero syntax errors.

**Could not locate** (unchanged from prior nights): no SMS/cron/scheduler
code for client appointment reminders; no separate PD-specific route file
(Professional Development and Employee Personal Page share
`backend/profile-routes.js`); no `backend/onboarding-policies/` directory
despite `CLAUDE.md`'s repo map listing it; no `backend/service-agreement-routes.js`
despite the same repo map listing it (the Client Agreement Form is served
through `backend/templates-routes.js` + `backend/templates/service-agreement-map.js`).

**Dead code** (unchanged): `backend/routes-outlook-integration.js` is
never `require`d by `server.js` — confirmed again tonight by direct grep.
Safe to review for removal.

**Tracker write-back**: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL"
node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` →
`13 features posted, 0 already posted tonight, brief posted`.

**Open questions for the team** (carried over from prior nights, still
unresolved):
1. Does "Progress Letter" / "Client Agreement Form" map exactly to
   `progress_report` / `service_agreement` in
   `backend/templates/catalogue.js`? Wording still doesn't match exactly.
2. Should "Professional Development" be merged into "Employee Personal
   Page (My Profile Tab)" in the tracker — no code anywhere treats them as
   separate subsystems; they share one route file.
3. The NDIS invoicing/billing engine, Owner Calendar access rules, and
   Timesheets remain under heavy development with no tracker card.
4. `scripts/nightly-audit/PROMPT.md` §Setup step 5 should point at
   `claude/nightly-audit`, not `develop`, for the last-audit-date check —
   now confirmed by four consecutive audits hitting the same gap, and the
   root cause of tonight's background-task scope slip too.
