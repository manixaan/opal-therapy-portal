# Nightly tracker audit — 2026-11-29

## 1. Status line

**RAN** · 2026-11-29 18:10 UTC onward · commit audited: `400eee8` (tip of
`origin/develop`) — 15 commits landed since the last audit (2026-11-28, commit
`d8c861c`). Today is Sunday UTC, so this is the **weekly deep run**: the complete
`npm test` and `npm run test:integration` suites both ran, in addition to each
feature's targeted tests.

**13 features reviewed.** Proven: **1** · Needs refinement: **4** · Built but
untested: **3** · Tab/page unproven: **3** · Untouched (nothing to build in
the portal): **2** · Broken: **0**.

## 2. Do this first

1. **Employee Personal Page (My Profile Tab)** — the leave and CPD
   owner-approval round trip still has **no automated test anywhere in the
   repository**, re-confirmed tonight by grepping every test file (zero hits
   for `updateLeaveStatus`/`updateCPDStatus`/the approve-reject routes).
   Employment-sensitive data; unchanged for many nights running.
2. **A new Cancel-vs-Delete session feature landed tonight with no browser
   check.** `backend/event-cancel-routes.js` / `event-cancel.js` /
   `frontend/current/session-cancel.js` are well guarded and well tested (a
   new unit file + a new integration file, both passing, plus two existing
   tests updated to match), but the feature's own commit message says
   plainly: "Not checked in a browser: no dev server for this worktree." It
   touches invoicing eligibility, the Splose cancel queue and the Outlook
   title import — real risk surface for something never seen rendered.
3. **Xero Integration Works — real progress, still not proven live.**
   Tonight's `fix(xero)` commit corrects the OAuth scope list
   (`accounting.transactions`/`accounting.reports.read` → granular
   `accounting.invoices`/`accounting.payments.read`/
   `accounting.reports.profitandloss.read`) because Xero apps created after
   2 March 2026 reject the old broad scopes — a real blocker on every
   previous attempt. A second commit fixes the staging/production config
   script and the owner checklist's production callback URL. Together these
   are groundwork, not proof: nobody has yet attempted a live OAuth connect
   with a real Xero app since the fix. This is now the single most
   actionable item in the whole tracker.
4. **"Opal Assist" and the Calendar/Book tab's general UI still have no
   tracker card.** No change tonight (none of the 15 commits touched
   `assist-routes.js`), but this has now been flagged for multiple
   consecutive nights: Opal Assist is a real, guarded, AI-gateway-routed
   feature (practice-wide chat, Outlook drafts, plan reviews, a report
   builder, notes-owing, scanned-PDF OCR) with zero representation in the
   13-feature Development Manager tracker, and the Calendar/Book tab's own
   UI (now including tonight's Cancel-vs-Delete feature) sits only partially
   under "Portal - Splose - Outlook Integration Works."
5. **Interactive Assessments** — WHODAS 2.0 is fully built and heavily tested
   (484 unit + 81 integration tests), but nobody has opened the Assessment
   surface as a therapist with a real client and confirmed it renders and
   works. Unchanged for many nights.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Why | Tests run |
|---|---|---|---|---|
| Employee Personal Page (My Profile Tab) | idea | built-untested | Guarded and partly tested; the leave/CPD approval round trip has zero test coverage | unit 404/404 (guard-only), int 42/42 + 4/5* |
| Professional Development | idea | built-untested | Shares Employee Personal Page's code and its untested CPD-approval round trip | unit 398/410 (shared) + 46/46, int 232/232 (shared) |
| Automated Reminders | idea | built-untested | Client reminders: zero code anywhere. Snapshot: real, working code (minimise animation verified wired) with no dedicated test | unit: none dedicated, int 9/9 |
| Xero Integration Works | idea | tab-unproven | OAuth-scope fix + deploy-checklist fix landed tonight (real prerequisite progress); every test still mocks the Xero client; real sandbox connection never confirmed live | unit 132/132 (9 suites), int 96/96 (6 suites) |
| Report Templates | idea | tab-unproven | All 3 document types generate correctly under test; no hand-check of a downloaded file | unit 626/626, int 123/123 |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 fully tested; nothing proves it renders for a therapist with a real client | unit 484/484, int 81/81 |
| Inductions | idea | needs-refinement | Learner side E2E-proven (`tutorials.spec.js`); owner-side builder/AI-helper checklist almost entirely open | unit 271/271, int 68/68 |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 solid; Stage 2's SharePoint storage and dynamic contract confirmed still missing; Stage 3 empty | unit 653/654**, int 216/216 |
| Portal - Splose - Outlook Integration Works | idea | needs-refinement | New Cancel-vs-Delete feature landed tonight, well tested but never browser-checked; "Multi Calendar Rules" human stress-test checklist still open | unit 53/53 suites, int 11/11 files |
| Opa Mobile Companion | idea | needs-refinement | API fully tested; Case Noting task still open and the required device walkthrough hasn't happened | unit 170/170, int 34/34 |
| Clinical resources | idea | **proven** | Guarded, fully tested, real E2E + browser-QA proof, no open task | unit 398/410 (12 skipped), int 168/168 |
| Update Opal Docs Register | idea | untouched | Explicitly an Excel/SharePoint task, correctly has no code | none applicable |
| Password Master Document | idea | untouched | Explicitly a OneDrive document task, correctly has no code | none applicable |

\* Employee Personal Page's integration figure: `credential-scans`+`documents` (25) +
`audit`+`stage2-pilot-readiness` (17) = 42, plus `readonly-and-hardening.itest.js`
(4 passed, 1 failed — a root/chmod sandbox artifact re-confirmed tonight, not a
code defect).
\*\* Portal Onboarding Workflow's one unit failure (`onboarding-document-reader.test.js`)
is a missing OCR language-data package in this sandbox, not a code defect — the same
single failure the complete `npm test` run surfaced tonight. The complete
`npm run test:integration` run surfaced its own single known artifact
(`readonly-and-hardening.itest.js`'s root/chmod case, see Technical detail) — the
figures above already include it inside Employee Personal Page's row.

Nothing failed tonight in the full regression run except the two confirmed
sandbox-only artifacts noted above (OCR package, root/chmod permissions) — both
independently re-run and re-confirmed, not carried forward from a prior night's note.

## 4. Prompts for the morning

**1 — /opal-feature**
> Add an integration test (follow `tests/integration/stage2-pilot-readiness.itest.js`)
> that: a therapist submits a leave request, the owner approves it via
> `PATCH /api/profile/leave/:id/approve`, and the therapist sees the updated
> status — then repeat for reject, and for `/api/profile/cpd/:id/approve|reject`.
> Files: `backend/profile-routes.js`, `frontend/current/profile.js`.

**2 — /opal-feature**
> Start the portal locally (not against staging — no outbound Azure/Splose/
> Xero/Outlook calls) and walk the Cancel-vs-Delete flow by hand: cancel a
> session, confirm it stays greyed on the calendar, two-finger-click its menu,
> Reinstate it, and cancel one more with "Under 48 hours" charge ticked.
> Confirm the Outlook event renames to "Cancelled: …" and the Splose queue
> picks up the cancel. Record the result in `docs/qa/BROWSER_QA_RESULTS.md`.
> Files: `backend/event-cancel-routes.js`, `backend/event-cancel.js`,
> `frontend/current/session-cancel.js`.

**3 — /opal-critical**
> Tonight's `fix(xero)` commit (`3d63d14`) corrected the OAuth scope list so
> a newly-created Xero app will actually accept the connection request.
> Get a Xero developer sandbox app, run `bash deploy/staging-xero-config.sh`
> per the corrected `deploy/XERO_OWNER_ACTIONS_CHECKLIST.md`, sign in as the
> owner on staging, and open Accounting → Xero Connection → Connect Xero.
> Confirm in `docs/qa/BROWSER_QA_RESULTS.md` whether the connection now
> succeeds. Files: `backend/accounting-routes.js`, `backend/xero-api.js`,
> `backend/xero-payroll-*.js`.

**4 — /opal-fast-change** (not a build prompt — a decision)
> Decide whether "Opal Assist" (`backend/assist-routes.js`,
> `frontend/current/assist*.js`) and the Calendar/Book tab's general UI
> (`mockup_v3.html`'s Calendar tab, now including the new Cancel-vs-Delete
> feature) get their own tracker cards. Both are real, well-governed,
> growing pieces of the portal with no representation in the 13-feature
> tracker.

**5 — /opal-feature**
> Sign in as a therapist on staging, open a real client's profile, confirm
> `ENABLE_WHODAS_ASSESSMENT` is on, and complete one full WHODAS 2.0
> assessment end to end. Record it in `docs/qa/BROWSER_QA_RESULTS.md`. Files:
> `backend/whodas-routes.js`, `frontend/current/whodas.js`.

## 5. Ideas without a start

No feature folder newly appeared tonight — all 13 already existed from prior
nights. No `START.md` needed a wholesale rewrite either, except the two cards
tonight's commits actually touched:

- **Xero Integration Works** — `START.md` updated to note the OAuth scope fix
  and that a live connection attempt is now actually likely to succeed,
  where previously it would have failed outright against a new Xero app.
- **Portal - Splose - Outlook Integration Works** — `START.md` updated to
  add the new Cancel-vs-Delete feature to the human browser-walkthrough it
  already recommends, since that feature's own commit message says it was
  never checked in a browser.

Every other `START.md` was re-checked against tonight's independently-run
tests and found still accurate, with only small test-count refreshes noted
inline in each `STATUS.md`.

## 6. What changed since last audit

15 commits landed since the last audit (2026-11-28, commit `d8c861c`):

- **Calendar / session cancel** — 8 commits (`f4ca62b`, `7666729` merge,
  `da4362f`, `66c5065`, `282dcee`, `5c4bb0d`, `f660c40`, `400eee8`): a new
  Cancel-vs-Delete session feature (greyed-out cancelled sessions, a
  cancellation record, Splose queue integration, an Outlook title guard),
  plus travel-leg stripe styling and an event-panel footer wrap fix. Maps to
  **Portal - Splose - Outlook Integration Works** — see that card.
- **Xero / invoicing** — 7 commits (`3d63d14`, `007a87a`, `888a98e`,
  `6e2e90a`, `da0c421`, `4964e39`, `5fe99ca`): a granular OAuth scope fix, a
  deploy-checklist/config-script correction, live background invoice drafts,
  one-click Dismiss, online-session travel-billing exclusion and invoice
  tidy-ups, and simplifying the Invoicing tab to two sub-tabs while most of
  it is hidden. Maps to **Xero Integration Works** — see that card.

No commits this window touched: Report Templates, Interactive Assessments,
Employee Personal Page, Professional Development, Inductions, Clinical
Resources, Portal Onboarding Workflow, Opa Mobile Companion, Password
Master Document, or Update Opal Docs Register's located files (there are
none for the latter two). Everything reported "no new commits" above was
independently re-verified against the current code and tests tonight via
the complete regression suites — none of it was carried forward unchecked
from a prior night's write-up.

## 7. Technical detail

**Setup.** PostgreSQL was down at the start of the run (`service postgresql
start` brought it up — password `audit`, as the environment's setup script
configured). `backend/node_modules/.bin/jest` existed already; `npm ci`/`npm
install` were never run. Tracker snapshot fetched with
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features,
19 tasks.

**The `docs/qa/nightly/` continuity gap, same as every prior night.** A fresh
checkout of `origin/develop` never carries this directory's dated history —
it lives only on `claude/nightly-audit`, which is never merged back. This
run fetched `origin/claude/nightly-audit` and copied `docs/qa/nightly/`
forward before doing anything else, so the last-audit date (2026-11-28) and
every feature folder's prior-night content were available from the start.

**Commands run** (all from `backend/`): `node --check` on every located route
file including tonight's new `event-cancel-routes.js`/`event-cancel.js` (all
clean); targeted `npx jest tests/<files>.test.js` per feature group; targeted
`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config
jest.integration.config.js tests/integration/<files>.itest.js --runInBand`
per feature group. **Because today is Sunday UTC, the weekly deep run also
executed the complete suites:**
- `npm test` → **233 suites passed, 1 failed (234 total); 6177 tests passed,
  1 failed, 12 skipped (6190 total).** The one failure is
  `tests/onboarding-document-reader.test.js` ("the OCR language data is
  shipped with the portal, not fetched when a document arrives") — a missing
  `@tesseract.js-data/eng` package in this sandbox, the same artifact noted
  on every prior night it has been checked, not a code defect.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npm run test:integration`
  → **86 suites passed, 1 failed (87 total); 1298 tests passed, 1 failed
  (1299 total).** Time: 1008s. The one failure is the same
  `readonly-and-hardening.itest.js` "D-6/D-7: storage failure behaviour"
  case noted on prior nights: it `chmod`s a directory to `0o755` expecting a
  write to then fail, but this sandbox runs as root, which ignores Unix
  permission bits, so the upload succeeds (201) instead of failing —
  confirmed again tonight as an environment artifact, not a code defect.
  No other failures; the new `event-cancel.itest.js` and every Xero/
  invoicing integration file passed clean inside this run.

**Not located / open questions:**
- **Professional Development** has no idea/why/who text and is ambiguous
  between the Resource-Hub PD catalogue and the CPD approval workflow already
  tracked under Employee Personal Page. Needs a human decision before any
  code work.
- **Multi Calendar Rules**, **Case Noting**, and **Review Portal Structure**
  tasks all explicitly ask for a human to stress-test or walk through a live
  workflow — none of that can be replaced by a test, and none of it was
  attempted tonight.
- Tonight's new Cancel-vs-Delete feature's own commit message flags it was
  never checked in a browser. This audit did not start a local server either
  — doing so risks outbound calls at boot to Azure/Splose/Xero/Outlook, which
  this audit's hard limits forbid touching.
- `backend/routes.js` is a 3000+ line legacy catch-all. It was not audited
  route-by-route tonight (disproportionate for a targeted check); it gained
  5 lines tonight (`da0c421`, travel-billing exclusion) and was spot-checked
  for a guard, which it still has.

**Tracker write-back:** `post-tracker: 13 features posted, 0 already posted
tonight, brief posted` — every feature card's `claude_update`/`next_action`
was refreshed, each got one starter-prompt assistant message (except Clinical
Resources, which is proven), and the workspace activity feed got tonight's
summary row.
