# Nightly tracker audit — 2026-12-30

## 1. Status line

**RAN** — 2026-12-30, ~18:11–19:15 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same
commit every audit has read since 2026-12-17; nothing has landed on `develop` in `backend/` or
`frontend/current/` since then (the **thirteenth** consecutive night this is true).

Counts: **proven 1** (Opa Mobile Companion) · **tab-unproven 6** (Clinical resources, Inductions,
Interactive Assessments, Portal – Splose – Outlook Integration Works, Report Templates,
Professional Development) · **broken 2** (Employee Personal Page, Portal Onboarding Workflow) ·
**built-untested 1** (Xero Integration Works) · **needs-refinement 1** (Automated Reminders — a
bundled card, split by task) · **untouched 2** (Password Master Document, Update Opal Docs
Register — not coding tasks). 13 features total.

**No label moved tonight.** Every classification matches last night's (2026-12-29) exactly. This
is a pure re-confirmation night: the code is identical, and every test command cited in each
feature's `STATUS.md` was re-run fresh tonight — not copied forward from last night's numbers —
and every result matched. As extra reconfirmation beyond what prior nights checked, tonight also
ran `tests/security.test.js`, `tests/integration/documents.itest.js` and
`tests/integration/audit.itest.js` (all three mount `profile-routes.js` directly) and
`tests/ai-single-gateway-guards.test.js`, `tests/integration/opa.itest.js`,
`tests/integration/case-note-approval-edit.itest.js`, `tests/integration/case-note-deidentification.itest.js`
for Opa Mobile Companion — all passed, strengthening rather than changing the existing
classifications.

**No full suite ran tonight — correctly.** Today is a Wednesday; the weekly deep run (`npm test` /
`npm run test:integration`) is Sunday-only and last ran 2026-12-27 (next due 2027-01-03). Every
test result below was run directly, per feature, tonight, in two combined batches (104 unit files,
then 45 integration files) plus a handful of individually-run files to close small gaps found
during tonight's re-verification — see §7 for the exact commands and totals.

**The recurring Setup-step-5 bug was checked for and avoided again.** This run's working branch
started from a fresh `origin/develop` checkout (as instructed), which holds only
`docs/qa/nightly/README.md` under that path. Before writing anything, this audit fetched and read
`origin/claude/nightly-audit` and confirmed real dated briefs back to 2026-11-15, with a real last
audit on **2026-12-29**, not "never". No false first-run artifact was written tonight. The
underlying bug in `scripts/nightly-audit/PROMPT.md` §Setup step 5 is still unfixed — it still
tells a fresh run to check `docs/qa/nightly/` on a `develop` checkout rather than on
`origin/claude/nightly-audit` — and this audit's hard limits keep it from editing that file. This
is at least the **thirteenth** time this exact bug has been hit. It needs a human to repoint that
step.

**No new browser QA since last audit.** `docs/qa/BROWSER_QA_RESULTS.md` was checked tonight and is
unchanged since 2026-08-23 — none of the browser walkthroughs this audit (and prior audits) have
asked for have been logged, so no feature's tab-coverage gap closed tonight.

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this
   sandbox (declared in `backend/package.json` but absent from `backend/node_modules` — confirmed
   again tonight). Separately, the tracker's Stage 1/2 checklists are stale — several items marked
   `todo` (editable preview, dynamic contract fields) are already built.
2. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's
   document storage — the **tenth** consecutive audit to see this exact root-sandbox-chmod-bypass
   failure; it needs confirming on real, non-root CI.
3. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms
   are all guarded and pass their targeted unit and integration tests tonight, but nobody has
   generated any of the three for a test client in a browser. Also unconfirmed: whether "Client
   Agreement Form" actually means the `service_agreement` catalogue entry.
4. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed
   behind its feature flag, and passes its targeted unit and integration tests tonight, but nobody
   has completed a WHODAS assessment for a test client in a browser, and this audit still cannot
   confirm `ENABLE_WHODAS_ASSESSMENT` is actually on in any deployed environment.
5. **Disagreement — Automated Reminders (carried forward).** The tracker's "Therapist Snapshot"
   checklist marks "Create minimise function on snapshot" as done, but the report panel has only a
   close-and-shrink animation, not a true minimize-while-open state. Worth a two-minute human
   check before trusting that checkbox.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows, except
item 5 above. The other disagreement on record (Portal Onboarding Workflow's stale Stage 1/2
checklists) runs the other way: the code is further along than the tracker's checklist admits.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails 1 of 27 unit suites (703 tests: 702 pass, 1 fail); Stage 1/2 checklists stale vs. built code | 27/28 unit suites pass (1 fail); 9/9 integration suites pass |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact, 10th night running) | 2/2 unit suites pass; 4/5 integration suites pass (readonly-and-hardening D-6/D-7 fails) |
| Report Templates | idea | tab-unproven | guarded, targeted unit + integration tests pass, no browser proof any of the 3 doc types generate; "Client Agreement Form" mapping unconfirmed | 6/6 unit suites pass; 2/2 integration suites pass |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, targeted unit + integration tests pass, no browser proof the panel renders, flag state unconfirmed | 16/16 unit suites pass; 2/2 integration suites pass |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, targeted unit + integration tests pass, Travel & Flights tab itself is shipped disabled ("Coming soon") | 24/24 unit suites pass; 11/11 integration suites pass |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested; no browser proof of the override flow itself | 12/12 unit suites pass; 7/7 integration suites pass |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested (coverage filed under the general `resource-hub-r2` suite); no browser proof it renders | 1/1 unit suite pass; 1/1 integration suite pass (shares `resource-hub-r2.itest.js` with Clinical resources) |
| Xero Integration Works | idea | built-untested | guarded owner-only, targeted unit + integration tests pass against mocks, never run against a real Xero org | 7/7 unit suites pass; 4/4 integration suites pass |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code (`untouched`); Therapist Snapshot half is built/guarded/tested but tab-unproven | 1/1 unit suite pass (snapshot half only); 2/2 integration suites pass |
| Inductions | idea | tab-unproven | guarded, AI-gateway boundary intact, targeted unit + integration tests pass; E2E spec exists but every test in it is skipped, never executed | 4/4 unit suites pass; 4/4 integration suites pass |
| Opa Mobile Companion | idea | **proven** | self-scoped by design, AI-gateway boundary intact, targeted unit + integration tests pass; not a web tab, so the E2E-coverage clause doesn't gate it | 10/10 unit suites pass; 8/8 integration suites pass |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

Suite counts above are per-feature file groupings re-derived tonight from each feature's located
code (see each `STATUS.md` for the exact file list and command); several files are shared across
more than one feature (e.g. `resource-hub-r2.itest.js` between Clinical resources and Professional
Development, the `fca`/`letter`/`templates` family between Report Templates and Interactive
Assessments) and are not double-counted in the combined batch totals in §7.

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (a regular
`npm install` in a development session, not from this audit) so
`backend/tests/onboarding-document-reader.test.js` passes, then refresh the Portal Onboarding
Workflow tracker's Stage 1/2 checklists against what `backend/onboarding-offer-docx.js` /
`onboarding-offer-pdf.js` / `onboarding-contract-docx.js` already build. Done means: the test
passes and the checklists match the code.

**2. /opal-critical** — Add a test in `backend/tests/` proving the leave/CPD/credential approval
boundary on `backend/profile-routes.js`: a non-owner calling `/api/profile/leave/:id/approve`,
`/api/profile/cpd/:id/approve` or `/api/profile/credentials/:id/verify` gets 403, an owner gets
through. Separately, confirm whether `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7
case also fails in real, non-root CI — if it passes there, add a root-aware skip so this stops
generating a nightly false alarm; if it fails there too, it's a genuine defect. Done means: the new
approval-boundary test passes and the D-6/D-7 verdict is confirmed one way or the other.

**3. /opal-critical** — As a therapist or owner, generate one FCA report, one Progress Letter and
one Client Agreement Form for a test client via `backend/fca-routes.js` / `backend/letter-routes.js`
/ `backend/templates-routes.js`'s frontend overlays (`frontend/current/fca.js`,
`frontend/current/templates.js`), and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. While
there, confirm whether "Client Agreement Form" in the tracker means the `service_agreement`
catalogue entry in `backend/templates/service-agreement-map.js`. Done means: a dated entry proving
all three document types generate correctly, and the Client Agreement Form mapping confirmed or
corrected.

**4. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment this will be
tested in, then complete a full WHODAS 2.0 assessment for a test client via
`backend/whodas-routes.js` / `backend/whodas/`, and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry proving the assessment renders and
completes.

**5. /opal-fast-change** — Open `frontend/current/reports.js` and the report-modal markup in
`mockup_v3.html`, confirm with the practice owner whether "Create minimise function on snapshot"
(marked done in the tracker) should mean the existing close-and-shrink-to-anchor animation, or a
true minimize-while-still-open state (which does not exist). Done means: the tracker checklist and
the code agree, whichever way that goes.

## 5. Ideas without a start

No feature crossed into or out of `proven` tonight. One `START.md` was corrected without changing
its classification: **Report Templates** claimed "FCA and Progress Letter... under heavy active
development (16+ commits in the last 14 days)" — re-checked tonight with
`git log --since="14 days ago" -- fca-routes.js fca/ letter-routes.js templates-routes.js templates/`,
which returns zero commits. That claim was stale (true on an earlier night whose 14-day window
still reached into real FCA development, now rolled past it) and has been corrected in place; the
evidence label stays `tab-unproven`.

## 6. What changed since last audit

Window since the last audit (2026-12-29): **zero** commits touch `backend/` or `frontend/current/`.
The whole tree has been unchanged since 2026-12-17 — the thirteenth consecutive night this has
been true. No subsystem changed in this window, so there is nothing new to group by subsystem and
no untracked subsystem to flag.

## 7. Technical detail

**Setup**

- PostgreSQL was found stopped at audit start (`service postgresql status` → down) and started
  successfully. `backend/node_modules/.bin/jest` was present; no `npm ci`/`npm install` was run.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks, succeeded
  on the first attempt.
- The setup-bug check was done correctly: `origin/claude/nightly-audit` was fetched and read
  before any feature folder or brief was written tonight, and the existing `docs/qa/nightly/` tree
  was checked out from that branch as tonight's starting point rather than rebuilt from scratch.
- `origin/develop` confirmed byte-identical to the last audited commit (`git diff b8dbc2e
  origin/develop --stat` → empty).

**Unit tests** — one combined batch, 104 files spanning every feature with located code:
`npx jest <104 files>` → **103 suites passed, 1 failed; 3442 passed, 1 failed, 12 skipped, 3455
total.** The one failure is `tests/onboarding-document-reader.test.js` (`Cannot find module
'@tesseract.js-data/eng/package.json'` — confirmed again tonight that
`backend/node_modules/@tesseract.js-data` does not exist on disk, though it is declared in
`backend/package.json`). Five more files were run individually after the combined batch to close
gaps found during tonight's research: `tests/security.test.js` (11/11), `tests/snapshot-hours.test.js`
(5/5), `tests/ai-gateway-boundary.test.js` + `tests/ai-single-gateway-guards.test.js` +
`tests/clinical-note-provider.test.js` (3 suites / 40 tests) — all passed.

**Integration tests** — one combined batch, 45 files: `DB_NAME=therapy_scheduler_audit
DB_PASSWORD=audit npx jest --config jest.integration.config.js <45 files> --runInBand` → **45
suites passed, 856 tests passed, 0 failed.** Three more files were run individually after:
`tests/integration/documents.itest.js` + `tests/integration/audit.itest.js` +
`tests/integration/credential-scans.itest.js` re-run together (3 suites / 30 tests passed —
`documents.itest.js` and `audit.itest.js` had not been attributed to Employee Personal Page by any
prior audit; both mount `profile-routes.js` and both pass), `tests/integration/readonly-and-hardening.itest.js`
alone (1 failed, 4 passed — the known D-6/D-7 case, 10th consecutive night), and
`tests/integration/opa.itest.js` + `tests/integration/case-note-approval-edit.itest.js` +
`tests/integration/case-note-deidentification.itest.js` together (3 suites / 27 tests passed, Opa
Mobile Companion).

**Could not locate**: no code anywhere matches "Splose Inductions" (an empty tracker task under
Inductions) or "Automated Client Appt Reminders" (the client-facing 24hr reminder half of
Automated Reminders) — both re-confirmed `untouched`/no-code tonight by fresh grep, consistent with
every prior audit.

**Open questions for the team**: whether "Client Agreement Form" means the `service_agreement`
catalogue entry (Report Templates); whether `ENABLE_WHODAS_ASSESSMENT` is on anywhere deployed
(Interactive Assessments); whether the Therapist Snapshot "minimise" checklist item should be
marked done against the existing animation or left open for a real minimize state (Automated
Reminders); and whether "Clinical resources" as a tracker idea means the whole Resource Hub or a
narrower clinical-content subset (unchanged open question, carried from earlier audits).

**Tracker write-back**: `post-tracker: 13 features posted, 0 already posted tonight, brief posted`
— succeeded on the first attempt.

**PR**: `claude/nightly-audit` → opened/updated as usual; never merged by this audit.
