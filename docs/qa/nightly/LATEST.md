# Nightly tracker audit — 2026-12-29

## 1. Status line

**RAN** — 2026-12-29, ~18:10–18:45 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same
commit every audit has read since 2026-12-17; nothing has landed on `develop` in `backend/` or
`frontend/current/` since then (the twelfth consecutive night this is true).

Counts: **proven 1** (Opa Mobile Companion) · **tab-unproven 6** (Clinical resources, Inductions,
Interactive Assessments, Portal – Splose – Outlook Integration Works, Report Templates,
Professional Development) · **broken 2** (Employee Personal Page, Portal Onboarding Workflow) ·
**built-untested 1** (Xero Integration Works) · **needs-refinement 1** (Automated Reminders — a
bundled card, split by task) · **untouched 2** (Password Master Document, Update Opal Docs
Register — not coding tasks). 13 features total.

**No label moved tonight.** Every classification matches last night's (2026-12-28) exactly. This
is a pure re-confirmation night: the code is identical, and every test command cited in each
feature's `STATUS.md` was re-run fresh tonight — not copied forward from last night's numbers —
and every result matched exactly.

**No full suite ran tonight — correctly.** Today is a Tuesday; the weekly deep run (`npm test` /
`npm run test:integration`) is Sunday-only and last ran 2026-12-27 (next due 2027-01-03). Every
test result below was run directly, per feature, tonight, in three combined batches to limit
database setup/teardown overhead — the combined-batch sums were cross-checked against each
feature's expected per-file count before being trusted (see §7).

**The recurring Setup-step-5 bug was checked for and avoided again.** This run's working branch
started from a fresh `origin/develop` checkout (as instructed), which holds only
`docs/qa/nightly/README.md` under that path. Before writing anything, this audit fetched and read
`origin/claude/nightly-audit` and confirmed real dated briefs back to 2026-11-15, with a real last
audit on **2026-12-28**, not "never". No false first-run artifact was written tonight. The
underlying bug in `scripts/nightly-audit/PROMPT.md` §Setup step 5 is still unfixed — it still
tells a fresh run to check `docs/qa/nightly/` on a `develop` checkout rather than on
`origin/claude/nightly-audit` — and this audit's hard limits keep it from editing that file. This
is at least the **twelfth** time this exact bug has been hit. It needs a human to repoint that
step.

**No new browser QA since last audit.** `docs/qa/BROWSER_QA_RESULTS.md` was checked tonight and is
unchanged since 2026-08-23 — none of the browser walkthroughs this audit (and prior audits) have
asked for have been logged, so no feature's tab-coverage gap closed tonight.

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this
   sandbox. Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo`
   (editable preview, dynamic contract fields) are already built.
2. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's
   document storage — the **ninth** consecutive audit to see this exact root-sandbox-chmod-bypass
   failure; it needs confirming on real, non-root CI.
3. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms
   are all guarded and pass 204 unit + 123 integration tests tonight, but nobody has generated any
   of the three for a test client in a browser. Also unconfirmed: whether "Client Agreement Form"
   actually means the `service_agreement` catalogue entry.
4. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed
   behind its feature flag, and passes 502 unit + 81 integration tests tonight, but nobody has
   completed a WHODAS assessment for a test client in a browser, and this audit still cannot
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
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails 1 of 703 unit tests; Stage 1/2 checklists stale vs. built code | 702 pass, 1 fail (unit); 217 pass (integration) |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact) | 28 pass (unit); 22 pass + 4 pass/1 fail (integration) |
| Report Templates | idea | tab-unproven | guarded, 204 unit + 123 integration tests pass, no browser proof any of the 3 doc types generate; "Client Agreement Form" mapping unconfirmed | 204 pass (unit); 123 pass (integration) |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, 502 unit + 81 integration tests pass, no browser proof the panel renders, flag state unconfirmed | 502 pass (unit); 81 pass (integration) |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 536 unit + 154 integration tests pass, Travel & Flights tab itself is shipped disabled ("Coming soon") | 536 pass (unit); 154 pass (integration) |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested; no browser proof of the override flow itself | 398 pass + 12 skipped (unit); 168 pass (integration) |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested (coverage filed under the general `resource-hub-r2` suite); no browser proof it renders | 33 pass (integration, run directly tonight) |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit + 39 integration tests pass against mocks, never run against a real Xero org | 79 pass (unit); 39 pass (integration) |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code (`untouched`); Therapist Snapshot half is built/guarded/tested but tab-unproven | 5 pass (unit, snapshot half only); 9 pass (integration) |
| Inductions | idea | tab-unproven | guarded, AI-gateway boundary intact, 251 unit + 51 integration tests pass; E2E spec exists but every test in it is skipped, never executed | 251 pass (unit); 51 pass (integration) |
| Opa Mobile Companion | idea | **proven** | self-scoped by design, AI-gateway boundary intact, 192 unit + 55 integration tests pass; not a web tab, so the E2E-coverage clause doesn't gate it | 192 pass (unit); 55 pass (integration) |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (a regular
`npm install` in a development session, not from this audit) so
`backend/tests/onboarding-document-reader.test.js` passes 703/703, then refresh the Portal
Onboarding Workflow tracker's Stage 1/2 checklists against what `backend/onboarding-offer-docx.js`
/ `onboarding-offer-pdf.js` / `onboarding-contract-docx.js` already build. Done means: the test
passes 703/703 and the checklists match the code.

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

None tonight. No feature's `START.md` changed — every classification matched last night's exactly,
so no feature crossed into or out of `proven`.

## 6. What changed since last audit

Window since the last audit (2026-12-28): **zero** commits touch `backend/` or
`frontend/current/`. The whole tree has been unchanged since 2026-12-17 — the twelfth consecutive
night this has been true. No subsystem changed in this window, so there is nothing new to group by
subsystem and no untracked subsystem to flag.

## 7. Technical detail

**Setup**

- PostgreSQL was found stopped at audit start (`service postgresql status` → down) and started
  successfully. `backend/node_modules/.bin/jest` was present; no `npm ci`/`npm install` was run.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks, succeeded
  on the first attempt.
- The setup-bug check was done correctly: `origin/claude/nightly-audit` was fetched and read
  before any feature folder or brief was written tonight.
- `origin/develop` confirmed byte-identical to the last audited commit (`git diff b8dbc2e
  origin/develop --stat` → empty).

**`node --check`**: swept all 216 top-level `.js` files in `backend/` tonight — zero syntax errors
(warnings only, from an experimental undici flag, not from any file).

**`node scripts/check-asset-pins.js`**: clean — every pin matches the shell this commit would
ship.

**Test execution tonight, in three combined batches (to limit repeated DB setup/teardown)**

- *Unit tests*: run per feature group as in prior nights, each group isolated and verified
  against its own expected count before being trusted (e.g. the 281-test Inductions+AI-boundary
  run was split back into 251 induction-specific + 30 shared AI-gateway-boundary tests to match
  the per-feature figures in §3; the 192-test Opa Mobile run was split into 183 + 9 for the same
  reason).
- *Integration batch 1* (Onboarding, Snapshot, Professional Development/resource-hub-r2, Report
  Templates): 15 suites / 382 tests, **all passed**. Sum cross-checked: 217 + 9 + 33 + 123 = 382.
- *Integration batch 2* (Splose/Outlook, Xero, Interactive Assessments, Employee Personal Page,
  Inductions): 25 suites / 352 tests, **1 failed** (the known D-6/D-7 case), 351 passed. Sum
  cross-checked: 154 + 39 + 81 + 22 + 5 + 51 = 352.
- *Integration batch 3* (remaining Clinical Resources files, Opa Mobile): 14 suites / 190 tests,
  **all passed**. Sum cross-checked: 135 + 55 = 190.
- Combined integration total tonight: 54 suites / 924 tests run, 1 genuine (known, pre-existing)
  failure.

**Could not locate** (re-confirmed tonight, unchanged from prior nights): no SMS/cron/scheduler
code for client appointment reminders (confirmed absent by fresh grep, not just unexamined — the
only "reminder" hits in `mobile-routes.js` are the internal `snapshot_reminders` staff task table);
no PD-specific route file; no file or catalogue entry explicitly named "Client Agreement Form".

**Genuine, non-transient findings carried forward, unchanged**

- `tests/integration/readonly-and-hardening.itest.js` — the D-6/D-7 case fails deterministically
  (reproduced again tonight): a simulated storage-write failure returns 201 instead of ≥500,
  because this sandbox runs as root and root ignores directory write-permission bits. Ninth
  consecutive audit to observe this. Needs confirming against a real non-root CI runner.
- `tests/onboarding-document-reader.test.js` — 1 of 703 fails:
  `Cannot find module '@tesseract.js-data/eng/package.json'`. Confirmed again tonight: the package
  is genuinely absent from `backend/node_modules`. Not installed, per this audit's hard limits.
- `backend/routes-outlook-integration.js` exists but is never `require`d from `backend/server.js`
  — dead code, harmless, re-confirmed tonight.

**What could not be fully verified**

- No E2E suite was run (RELEASE-only); `tutorials.spec.js` exists but every test is skipped
  without staging credentials (re-confirmed by grep tonight).
- `ENABLE_WHODAS_ASSESSMENT`'s actual value in any deployed environment could not be checked from
  this read-only sandbox.
- `docs/qa/BROWSER_QA_RESULTS.md` is unchanged since 2026-08-23 — none of the browser walkthroughs
  this and prior audits have requested have been logged yet.

**Tracker write-back**

`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs
/tmp/writeback.json` — see result recorded after this brief was drafted, before the git push, per
the standing rule.

**Open questions for the team** (raised on prior nights, still open)

- Confirm `ENABLE_WHODAS_ASSESSMENT`'s value in staging/production.
- Confirm the D-6/D-7 storage-hardening failure against a real, non-root CI runner.
- Confirm whether "Client Agreement Form" means the `service_agreement` catalogue entry.
- Decide whether to turn on the Travel & Flights tab (shipped disabled) now that its backend has
  47 passing test files behind it.
- Confirm whether "Create minimise function on snapshot" (marked done) should be satisfied by the
  existing close-and-shrink animation, or needs a real minimize-while-open state.
- A human should repoint `scripts/nightly-audit/PROMPT.md` §Setup step 5 at
  `origin/claude/nightly-audit` instead of a fresh `develop` checkout — this is at least the
  twelfth night the bug has had to be caught by hand.
