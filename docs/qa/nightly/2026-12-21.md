# Nightly tracker audit — 2026-12-21

## 1. Status line

**RAN** — 2026-12-21, ~18:10–19:10 UTC. Commit audited: `b8dbc2e`
(`origin/develop`, "feat(induction): revised inductions go live with the
deploy, keeping portal edits and assigned ones") — **the same commit the
2026-12-17 through -20 audits read. This is the fifth audit in a row to
read the exact same commit.**

Counts across the 13 tracker features, unchanged from 2026-12-20: **2
proven** (Opa Mobile Companion, Inductions), **1 built-untested** (Xero
Integration Works), **2 needs-refinement** (Employee Personal Page, Portal
Onboarding Workflow), **4 tab-unproven** (Clinical resources, Interactive
Assessments, Report Templates, Portal–Splose–Outlook Integration Works),
**1 broken** (Professional Development), **1 split** (Automated Reminders
— untouched + needs-refinement), **2 untouched** (Password Master
Document, Update Opal Docs Register — not coding tasks).

No label moved tonight. This audit independently re-ran the targeted
tests behind every feature folder (not the weekly full suite — today is
Monday UTC, not Sunday) and reached identical conclusions to 2026-12-20's
brief on every count.

**Setup note (worth fixing):** this audit's bootstrap again, on its first
pass, checked out `origin/develop` fresh and looked for
`docs/qa/nightly/*.md` there — `develop` has none (the briefs only ever
land on `claude/nightly-audit`, by design), so this audit also briefly and
wrongly treated tonight as a first run with a 14-day window before
fetching `origin/claude/nightly-audit` and finding the real history back
to 2026-11-15. **This is the second audit in a row to hit this exact
documented gap** — 2026-12-20's brief already recommended fixing
`scripts/nightly-audit/PROMPT.md` §Setup step 5 to check
`docs/qa/nightly/` on `origin/claude/nightly-audit` instead of `develop`,
and that fix had not been made by tonight. Repeating the recommendation
below. No data was lost — the real branch history was found and built on
before anything was finalized or pushed, same as last night.

## 2. Do this first

1. **Professional Development — `broken`, third night running.**
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case
   failed again tonight, identically: `expect(fail.status).toBeGreaterThanOrEqual(500)`
   received `201`. Code is unchanged. The carried-over theory (this
   sandbox runs as root, so `fs.chmodSync`'s write-failure simulation
   never actually blocks the write) remains unconfirmed — `id` in this
   sandbox tonight again shows `uid=0(root)`. Someone needs to run this
   exact test in real (non-root) CI to get a real answer.
2. **Portal–Splose–Outlook Integration Works — `tab-unproven`.** Booking
   sync, the saved-vs-synced indicator, travel-time calculation and the
   Outlook read-only feed are all built, guarded and pass a large
   unit+integration suite, but nothing has ever run against a real Splose
   or Outlook account, and no browser/E2E evidence proves it end to end.
3. **Report Templates — `tab-unproven`.** FCA reports, Progress Letters
   and the Client Agreement Form are built, guarded and heavily tested,
   but nobody has generated any of the three for a test client in a
   browser — `docs/qa/BROWSER_QA_RESULTS.md` still doesn't cover this
   subsystem.
4. **Interactive Assessments — `tab-unproven`.** The WHODAS 2.0 engine is
   built, feature-flag-gated, and heavily tested, but nobody has completed
   an assessment for a test client in a browser.
5. **Clinical resources — `tab-unproven`.** The owner's privacy-override
   upload path is built, guarded and integration-tested directly — but the
   specific owner browser walkthrough the tracker itself asks for has
   never been logged.

**Setup fix, still outstanding:** update `scripts/nightly-audit/PROMPT.md`
§Setup step 5 to check `docs/qa/nightly/` on `origin/claude/nightly-audit`
for the last-audit date, not on a fresh `develop` checkout — see the setup
note above. This repository's hard limits keep this audit from editing
that file itself; a human needs to make this one-line change.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run tonight |
|---|---|---|---|---|
| Opa Mobile Companion | idea | proven | Mobile case-noting + calendar API guarded, AI-governed, fully tested; no tab exists to browser-test (separate mobile client) | 5 unit + 7 integration files — all pass |
| Inductions | idea | proven | Engine guarded, AI-governed, unit+integration tested; the Splose-at-Opal module's rendering is confirmed by an E2E spec | 8 unit + 4 integration files re-run — all pass |
| Xero Integration Works | idea | built-untested | Finance dashboard + payroll push guarded, unit+integration tested; never run against a real Xero org | 6 unit + 4 integration files — all pass |
| Employee Personal Page (My Profile Tab) | idea | needs-refinement | Owner-only approval guard correct, but zero test exercises the non-owner-403 / owner-200 behaviour on leave/CPD/credential approval | 2 unit files pass (credentials only); no leave/CPD approval test exists |
| Portal Onboarding Workflow | idea | needs-refinement | Letter of Offer + dynamic contract built, guarded, tested; tracker's own checklist looks stale against the code; SharePoint storage genuinely untouched | 28 unit (27 pass, 1 fails — missing OCR dependency, unrelated), 8 integration files — all pass |
| Clinical resources | idea | tab-unproven | Privacy-override upload guarded and integration-tested directly; no owner browser walkthrough logged | 11 unit + 7 integration files — all pass |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 6 unit + 2 integration files — all pass |
| Report Templates | idea | tab-unproven | FCA/Letters/Templates guarded and heavily tested; zero browser proof of generation | 18 unit + 3 integration files — all pass |
| Portal–Splose–Outlook Integration Works | idea | tab-unproven | Booking sync, sync indicator, travel time, Outlook feed all guarded and heavily tested; no real two-way sync ever run | 21 unit + 9 integration files — all pass |
| Automated Reminders | idea | split | Client reminders: no code exists at all. Snapshot: built, guarded, tested; 2/6 checklist items already done | Snapshot: 1 unit + 2 integration files — pass. Reminders: none exist |
| Professional Development | idea | **broken** | CPD/PD guarded correctly (inline owner check), but the located storage-failure test fails tonight for the third night running (likely root-sandbox noise, still unconfirmed) | readonly-and-hardening.itest.js: 4/5 cases pass, D-6/D-7 fails; 2 unit files pass |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive document | none — none exists |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint/Excel register | none — none exists |

## 4. Prompts for the morning

See each feature's `docs/qa/nightly/features/<slug>/START.md` for the full,
ready-to-paste prompt. Unchanged from 2026-12-20 since nothing has moved:

**1. Professional Development** — `/opal-critical`
> Run `DB_NAME=<yours>_test DB_PASSWORD=<yours> npx jest --config
> jest.integration.config.js tests/integration/readonly-and-
> hardening.itest.js --runInBand` in real (non-root) CI. Three audits
> running in this sandbox (root) have found the D-6/D-7 case failing:
> `expect(fail.status).toBeGreaterThanOrEqual(500)` received `201`. If it
> passes in real CI, this was sandbox noise — update
> `docs/qa/nightly/features/professional-development/STATUS.md` and the
> label should revert. If it also fails in CI, `backend/profile-routes.js`'s
> PD-document upload handler needs a fix so a storage write failure
> returns a 5xx and leaves no orphaned `pd_documents` row.

**2. Portal–Splose–Outlook Integration Works** — `/opal-critical`
> Connect a real (non-production) Splose and Outlook account on staging
> and run one real two-way booking sync; confirm Outlook mirrors the
> result read-only. Log the result.

**3. Report Templates** — `/opal-feature`
> As a test client in a browser, generate an FCA report, a Progress
> Letter, and a Client Agreement Form end to end. Log the result in
> `docs/qa/BROWSER_QA_RESULTS.md`.

**4. Interactive Assessments** — `/opal-feature`
> Confirm `ENABLE_WHODAS_ASSESSMENT` is on in the relevant live
> environment, then run a full WHODAS assessment for a test client in a
> browser and log it.

**5. Clinical resources** — `/opal-feature`
> As the owner, upload a file the privacy scanner would normally refuse,
> use the override/acknowledge step, confirm the file is accepted and
> re-scanned, and log the result.

## 5. Ideas without a start

No feature folder changed in substance tonight. All 13 already existed
from prior nights; this audit's independent re-derivation of every
`STATUS.md` reached the same conclusions as 2026-12-20's, so no `START.md`
needed replacing. Only cosmetic date-chain references were updated (e.g.
"audited on 2026-12-17, -18, -19" → "...through -20, and tonight") in
`report-templates`, `inductions`, `portal-splose-outlook-integration-works`,
`professional-development` and the `features/README.md` index.

## 6. What changed since last audit

**Nothing in the code.** `git log --since="2026-12-20" -- backend
frontend/current` returns zero commits. `develop`'s HEAD (`b8dbc2e`) is
the same commit the 2026-12-17, -18, -19 and -20 audits read — this is the
fifth audit in a row to read the exact same commit.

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

**Setup**: `backend/node_modules/.bin/jest` present; PostgreSQL was down
at the start (`service postgresql start` brought it online, password
`audit`). `npm ci`/`npm install` were not run. Tracker fetch succeeded:
"13 features, 19 tasks". See §1 for the setup-correction note (checked out
`develop` first per the written procedure, then had to fetch
`origin/claude/nightly-audit` to find the real audit history — this is
the second night in a row the written procedure has caused this, and it
is still not fixed in `scripts/nightly-audit/PROMPT.md`).

**Today is Monday UTC, not Sunday, so no weekly full-suite run tonight**
per the agent prompt's weekly rule — targeted tests only, run per feature
(13 batches covering ~150 unit files and ~45 integration files that match
a located feature). Every batch passed except the two carried-over,
already-known failures: `onboarding-document-reader.test.js` (unit) and
the D-6/D-7 half of `readonly-and-hardening.itest.js` (integration) — see
§2 and §6. No complete suite (`npm test`, `npm run test:integration`) was
run tonight; the last complete run was 2026-12-20's weekly pass (261/262
unit suites, 108/109 integration suites — both single failures are the
same two named above).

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
first pass (before the real branch history was found, using a wrongly
first-run-derived classification): `13 features posted, 0 already posted
tonight, brief posted`. Once the real history was found and this audit's
classification was corrected to match it, `post-tracker.mjs` was run a
second time with corrected `claude_update`/`next_action` text for all 13
features: `0 features posted, 13 already posted tonight, brief posted` —
per the script's own design, the summary fields (`claude_update`,
`next_action`) are always refreshed on every run, so the tracker now shows
the corrected text; only the once-per-night activity-feed row and
feature-thread message still carry the first (less accurate) pass's
wording. Worth a human glance at tonight's feature-thread messages for
that reason.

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
   now confirmed by two consecutive audits hitting the same gap.
