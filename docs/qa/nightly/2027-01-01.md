# Nightly tracker audit — 2027-01-01

## 1. Status line

**RAN** — 2027-01-01, ~18:10–18:40 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same
commit every audit has read since 2026-12-17 (confirmed again tonight: `git diff b8dbc2e
origin/develop --stat` is empty). No audit ran on 2026-12-31 — a one-night gap in the schedule —
so tonight is the next audit after 2026-12-30's, and it is (at least) the 14th audit in a row to
find the tree unchanged.

Counts: **proven 1** (Opa Mobile Companion) · **tab-unproven 5** (Clinical resources, Inductions,
Interactive Assessments, Report Templates, Professional Development) · **broken 3** (Employee
Personal Page, Portal Onboarding Workflow, **Portal - Splose - Outlook Integration Works — new
tonight**) · **built-untested 1** (Xero Integration Works) · **needs-refinement 1** (Automated
Reminders — a bundled card, split by task) · **untouched 2** (Password Master Document, Update
Opal Docs Register — not coding tasks). 13 features total.

**One label moved tonight, and it is a real correction, not a code regression.** Portal - Splose -
Outlook | Integration Works goes from `tab-unproven` to `broken`. Direct re-reading of
`backend/flight-routes.js` and `backend/maps-routes.js` tonight found every route guarded by
`requireAuth` alone, with no role or permission check — `server.js` mounts both with no extra
middleware. Any authenticated user, including `read_only`, can call the paid flight-lookup and
Google Maps proxy endpoints. This is the PROMPT's own "broken: unguarded endpoint" rule, and it is
not a new defect: the tracker's own cached `claude_update` field for this feature already named
this exact gap from an earlier night. At least the last three audits (2026-12-28 through
2026-12-30) filed these two files as "Supporting" under Opa Mobile Companion's STATUS.md instead,
and that feature's guard-check paragraph was written broadly enough ("No unguarded endpoint
found") to read as covering them, when it had only actually verified `mobile-routes.js` and
`case-note-routes.js`. The gap has sat unreported for several nights as a result. Opa Mobile
Companion's own routes remain correctly guarded, so its `proven` classification stands; the
misattributed guard gap is now corrected and moved to Portal - Splose - Outlook | Integration
Works, the feature whose Travel & Flights tab is the web surface for both files. Risk is low — no
personal or clinical data is exposed, only paid third-party API quota.

**Every other classification matches 2026-12-30 exactly**, and every test command cited in each
feature's `STATUS.md` was re-run fresh tonight (not copied forward) — see §7.

**No full suite ran tonight — correctly.** Today is a Friday; the weekly deep run (`npm test` /
`npm run test:integration`) is Sunday-only and last ran 2026-12-27 (next due 2027-01-03).

**No new browser QA since last audit.** `docs/qa/BROWSER_QA_RESULTS.md` was checked tonight and is
unchanged since 2026-08-23.

**Setup-step-5 bug avoided again** (see `scripts/nightly-audit/PROMPT.md` §Setup step 5, still
unfixed, still tells a fresh run to check `docs/qa/nightly/` on a `develop` checkout rather than on
`origin/claude/nightly-audit`): this run fetched and read `origin/claude/nightly-audit` before
writing anything, confirmed real dated briefs back to 2026-11-15 with a real last audit on
2026-12-30, and checked out that branch's `docs/qa/nightly/` tree as tonight's starting point.

## 2. Do this first

1. **Broken — Portal - Splose - Outlook | Integration Works (new tonight).** `backend/flight-routes.js`
   (`GET /api/flights/lookup`) and every route in `backend/maps-routes.js` sit behind `requireAuth`
   only — no role/permission check, confirmed by reading both files and their mount points in
   `server.js` directly. Add a role/permission check (matching `travel-routes.js`'s own
   `requireAuth, denyReadOnly` / `requireAnyPermission` pattern) and a test proving `read_only`
   gets 403.
2. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this
   sandbox. Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo`
   (editable preview, dynamic contract fields) are already built.
3. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's
   document storage — the eleventh consecutive audit to see this exact root-sandbox-chmod-bypass
   failure; it needs confirming on real, non-root CI.
4. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms
   are all guarded and pass their targeted tests tonight, but nobody has generated any of the three
   for a test client in a browser. Also unconfirmed: whether "Client Agreement Form" actually means
   the `service_agreement` catalogue entry.
5. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed behind
   its feature flag, and passes its targeted tests tonight, but nobody has completed a WHODAS
   assessment for a test client in a browser, and this audit still cannot confirm
   `ENABLE_WHODAS_ASSESSMENT` is actually on in any deployed environment.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows, except
the carried-forward Automated Reminders "minimise" checklist item (unchanged from prior nights —
see its `STATUS.md`). The Portal Onboarding Workflow disagreement runs the other way: the code is
further along than the tracker's checklist admits.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal - Splose - Outlook Integration | idea | **broken** (new tonight) | `flight-routes.js`/`maps-routes.js` guarded by `requireAuth` only, no role check | 32/32 unit suites pass; 16/16 integration suites pass (168 tests) |
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails 1 of 28 unit suites; Stage 1/2 checklists stale vs. built code | 27/28 unit suites pass (1 fail); 9/9 integration suites pass (217 tests) |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact) | 2/2 unit suites pass; 3/3 integration suites pass (30 tests) + readonly-and-hardening 4/5 (1 known fail) |
| Report Templates | idea | tab-unproven | guarded, targeted tests pass, no browser proof any of the 3 doc types generate; "Client Agreement Form" mapping unconfirmed | 6/6 unit suites pass; 3/3 integration suites pass (123 tests) |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, targeted tests pass, no browser proof, flag state unconfirmed | 7/7 unit suites pass; 2/2 integration suites pass (81 tests) |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested; no browser proof of the override flow itself | 12/12 unit suites pass; 7/7 integration suites pass (168 tests) |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested; no browser proof it renders | shares Clinical resources' unit files; 1 of the 7 integration suites above (`resource-hub-r2.itest.js`, 33 tests) |
| Xero Integration Works | idea | built-untested | guarded owner-only, targeted tests pass against mocks, never run against a real Xero org | 7/7 unit suites pass; 4/4 integration suites pass (39 tests) |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code (`untouched`); Therapist Snapshot half is built/guarded/tested but tab-unproven | 1/1 unit suite pass; 2/2 integration suites pass (9 tests) |
| Inductions | idea | tab-unproven | guarded, AI-gateway boundary intact, targeted tests pass; E2E spec exists but every test in it is skipped, never executed | 6/6 unit suites pass; 2/2 integration suites pass (51 tests) |
| Opa Mobile Companion | idea | **proven** | self-scoped by design (own routes only), AI-gateway boundary intact, targeted tests pass; not a web tab, so the E2E-coverage clause doesn't gate it | 7/7 unit suites pass; 8/8 integration suites pass (55 tests) |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Add a role/permission check to `GET /api/flights/lookup`
(`backend/flight-routes.js`) and every route in `backend/maps-routes.js` — match
`backend/travel-routes.js`'s own `requireAuth, denyReadOnly` pattern or
`requireAnyPermission('manage_own_schedule','manage_all_schedules')`. Add a test proving a
`read_only` user gets 403 on both. Done means: the new test passes and both files match the rest
of this subsystem's guard convention.

**2. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (a regular
`npm install` in a development session, not from this audit) so
`backend/tests/onboarding-document-reader.test.js` passes, then refresh the Portal Onboarding
Workflow tracker's Stage 1/2 checklists against what `backend/onboarding-offer-docx.js` /
`onboarding-offer-pdf.js` / `onboarding-contract-docx.js` already build.

**3. /opal-critical** — Add a test in `backend/tests/` proving the leave/CPD/credential approval
boundary on `backend/profile-routes.js`: a non-owner calling `/api/profile/leave/:id/approve`,
`/api/profile/cpd/:id/approve` or `/api/profile/credentials/:id/verify` gets 403, an owner gets
through. Separately, confirm whether `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7
case also fails in real, non-root CI.

**4. /opal-critical** — As a therapist or owner, generate one FCA report, one Progress Letter and
one Client Agreement Form for a test client, and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Confirm whether "Client Agreement Form" means the
`service_agreement` catalogue entry in `backend/templates/service-agreement-map.js`.

**5. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment this will be
tested in, then complete a full WHODAS 2.0 assessment for a test client, and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`.

## 5. Ideas without a start

No feature crossed into or out of `proven` tonight. `portal-splose-outlook-integration-works/START.md`
was rewritten to reflect its new `broken` classification (was a `tab-unproven`-flavoured prompt).

## 6. What changed since last audit

Window since the last audit (2026-12-30): **zero** commits touch `backend/` or `frontend/current/`.
The whole tree has been unchanged since 2026-12-17.

## 7. Technical detail

**Setup**
- PostgreSQL was online at audit start. `backend/node_modules/.bin/jest` present; no
  `npm ci`/`npm install` run.
- Tracker fetch: succeeded on the first attempt — 13 features, 19 tasks.
- The setup-bug check was done correctly: `origin/claude/nightly-audit` fetched and its
  `docs/qa/nightly/` tree checked out as tonight's starting point before anything was written.
- `origin/develop` confirmed byte-identical to the last audited commit (`git diff b8dbc2e
  origin/develop --stat` → empty).

**Unit tests** — one combined batch, 110 files: `npx jest <110 files>` → **109 suites passed, 1
failed; 2945 passed, 1 failed, 12 skipped, 2958 total.** The one failure is
`tests/onboarding-document-reader.test.js` (`Cannot find module '@tesseract.js-data/eng/package.json'`
— confirmed again tonight that `backend/node_modules/@tesseract.js-data` does not exist on disk).

**Integration tests** — two batches tonight, 56 files total, none shared with the unit batch:

- Batch 1, 40 files (every feature except Portal - Splose - Outlook's travel/Splose/Outlook
  files): `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config
  jest.integration.config.js <40 files> --runInBand` → the first attempt reported 4 failures in
  `tests/integration/onboarding.itest.js` only; a standalone re-run of that one file alone (after
  confirming nothing else was running) passed **49/49** clean, isolating the failure to a
  self-inflicted cause (below). Corrected result: **40/40 suites passed, 773/773 tests passed.**
- Batch 2, 16 files (the Portal - Splose - Outlook integration files, found by listing
  `tests/integration/` for splose/travel/calendar/outlook/block-review/scheduler names — this
  audit's own gap, not re-run from a prior night's list): → **16/16 suites passed, 168/168 tests
  passed**, clean on the first attempt.
- Combined: **56/56 integration suites passed, 941/941 tests passed.**

`tests/integration/readonly-and-hardening.itest.js` (not part of either batch — run separately
because it is the one known-flaky file): first attempt, run *concurrently* with Batch 1 by mistake,
hit `error: deadlock detected` in `truncateAll()` — both jest processes were truncating the same
`therapy_scheduler_audit_test` database at once. This was the actual cause of the 4 failures in
`onboarding.itest.js` above, not a product defect: two processes sharing one `_test` database is
exactly what `.claude/rules/tests.md` warns corrupts concurrent runs, and this audit caused it
against itself. A clean standalone re-run (after confirming no other jest process was running) gives
the trustworthy result: **1 failed, 4 passed** — the same D-6/D-7 storage-hardening case (root
bypasses the simulated permission-denied write) every recent audit has reported.

**Guard re-verification**: `backend/flight-routes.js` and `backend/maps-routes.js` read directly
tonight — every route guarded by `requireAuth` only (`grep -n "router\.\(get\|post\|use\)"` on both
files; `grep` of `server.js`'s mount points confirms no extra middleware). `backend/travel-routes.js`
and `travel-sync-routes.js` re-checked at the same time — both properly guarded
(`requireAuth`+`denyReadOnly` / `requireAnyPermission`), so the gap is isolated to the flight/maps
proxies. `backend/routes-outlook-integration.js` re-confirmed never mounted anywhere (dead code).

**Could not locate**: no code anywhere matches "Splose Inductions" or "Automated Client Appt
Reminders" — both re-confirmed `untouched`/no-code tonight by fresh grep.

**Open questions for the team**: whether "Client Agreement Form" means the `service_agreement`
catalogue entry (Report Templates); whether `ENABLE_WHODAS_ASSESSMENT` is on anywhere deployed
(Interactive Assessments); whether the Therapist Snapshot "minimise" checklist item should be
marked done against the existing animation or left open (Automated Reminders); whether "Clinical
resources" means the whole Resource Hub or a narrower clinical-content subset (carried from earlier
audits); and whether the flight/maps guard gap should simply reuse `requireAnyPermission('manage_own_schedule','manage_all_schedules')` or a narrower permission, since neither route currently has one to extend (Portal - Splose - Outlook).

**Tracker write-back**: `post-tracker: 13 features posted, 0 already posted tonight, brief posted` — succeeded on the first attempt.

**PR**: `claude/nightly-audit` → opened/updated as usual; never merged by this audit.
