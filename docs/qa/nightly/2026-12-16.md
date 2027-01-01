# Nightly tracker audit — 2026-12-16

## 1. Status line

**RAN** · 2026-12-16 18:10 UTC · commit `5bcac10` (origin/develop) ·
13 features audited — **proven: 2 · tab-unproven: 6 · built-untested: 2
· needs-refinement: 1 (mixed) · untouched: 2 · broken: 0**

This is the first run of this audit — no prior brief exists, so the
change window is the last 14 days (2026-12-02 → 2026-12-16), not "since
the last audit".

## 2. Do this first

No code is broken and no tracker card claims more than the evidence
supports — every disagreement found runs the other way (the code is
**ahead** of the tracker, not behind it). The single most important
thing in tonight's run is in §6, not this list: roughly 90% of all
development activity in the last 14 days — invoicing, the main calendar,
timesheets, accounts/owner-calendar — has **no tracker card at all**.
Everything below is real but secondary to that.

1. **Portal Onboarding Workflow** (Onboarding tab, used daily by every
   new hire) — backend is extensive, guarded and tested (702/703 unit,
   225/225 integration), but nobody has opened the admin journey board
   in a browser and built a test offer end to end. → `tab-unproven`.
2. **Portal - Splose - Outlook Integration** — the sync engine is fully
   tested in isolation (513 tests), but no real connected account has
   ever completed a live two-way sync. This is shared scheduling
   infrastructure — a silent real-world failure here affects every
   calendar. → `tab-unproven`, CRITICAL.
3. **Xero Integration Works** — Financial Dashboard and Payroll
   Automation both have real, audited, owner-gated, tested code, but no
   one has connected a Xero sandbox and watched real figures render or a
   real payroll push happen. → `tab-unproven`, CRITICAL (money-moving).
4. **Report Templates** (FCA / Progress Letter / Client Agreement Form)
   — 1025 unit + a chunk of 204 integration tests pass, but no browser
   session has generated a real document for a real test client. Note:
   "Client Agreement Form" has no file of that name — it's the
   `service_agreement` entry in `templates/catalogue.js`.
5. **Clinical resources** — the privacy-refusal upload-override logic is
   genuinely tested (`resource-library-sharepoint.itest.js`), but this
   audit could not find a UI button that actually triggers the
   "acknowledge and reupload" path — only an unrelated policy-
   acknowledgement button. Worth confirming the UI path exists at all
   before the owner's browser walkthrough.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | huge built/guarded/tested subsystem; admin journey board never browser-tested | 702/703 unit (1 env-caused fail), 225/225 integration |
| Automated Reminders | idea | needs-refinement (mixed) | appt reminders: no code at all; Therapist Snapshot: proven, just needs a browser log | Snapshot: 1 unit + 2 integration files, all pass; reminders: none exist |
| Professional Development | idea | built-untested | no distinct code — same CPD routes as "Employee Personal Page"; tracker already suspects duplicate card | `pd-catalogue-guards.test.js` passes but tests a different (content-catalogue) system |
| Report Templates | idea | tab-unproven | FCA/Letter/Templates routes guarded + heavily tested; no browser/E2E proof of document generation | 20 unit files / 1025 tests, 3 integration files (part of 204) — all pass |
| Portal - Splose - Outlook Integration | idea | tab-unproven | sync engine guarded + heavily tested in isolation; no live connected-account proof | 30 unit files / 406 tests, 10 integration files (part of 107) — all pass |
| Xero Integration Works | idea | tab-unproven | Finance/Accounting/Payroll routes guarded + audited + tested; no live Xero sandbox proof | unit tests pass (shared batch), finance-routes.itest.js + onboarding-payroll-xero.itest.js pass |
| Update Opal Docs Register | idea | untouched | not a coding task — SharePoint register update | none apply |
| Password Master Document | idea | untouched | not a coding task — OneDrive document | none apply |
| Interactive Assessments | idea | tab-unproven | only WHODAS implemented (matches tracker); also gated behind a flag that defaults off | unit + integration tests pass (shared batches) |
| Employee Personal Page (My Profile Tab) | idea | built-untested | owner-only leave/CPD/credential routes use an inline role check, not a named permission, and have no dedicated test | security.test.js + 3 integration files pass; 1 unrelated integration test fails (see Technical detail) |
| Inductions | idea | proven | built, guarded, unit+integration+E2E-tested; "Splose Inductions" confirmed to already be covered by "Portal Inductions" | 7 unit files + 4 integration files pass; tutorials.spec.js covers the tab (not run, policy) |
| Clinical resources | idea | tab-unproven | upload-override logic is real and tested, but no proof a UI path to trigger it exists | 12 unit files + 7 integration files pass |
| Opa Mobile Companion | idea | proven | Case Noting (AI-gateway-compliant) and Calendar View both guarded, self-scoped-by-design, tested; no portal tab exists to browser-test (separate client) | 5 unit files + 7 integration files pass |

## 4. Prompts for the morning

**1. Portal Onboarding Workflow**
```
/opal-feature
Open the onboarding journey board (backend/onboarding-journey-routes.js,
frontend/current/onboarding-journey.js) as owner/admin in a real browser
and build a test offer end to end: preview, download as PDF and as a
document, confirm they match, then send it. Log the result in
docs/qa/BROWSER_QA_RESULTS.md. The 702/703 unit + 225/225 integration
tests already pass; this is the one proof they don't cover. See
docs/qa/nightly/features/portal-onboarding-workflow/START.md.
```

**2. Portal - Splose - Outlook Integration**
```
/opal-critical
Connect a real Splose account and a real Outlook account on STAGING
(never production) and run one real two-way booking sync: create a
session on one side, confirm it appears on the other, then change each
side and confirm backend/sync-preferences.js's conflict rules behave as
documented. 513 unit+integration tests already pass against the sync
logic in isolation; this is the one connected-account proof that's
missing. See docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
```

**3. Xero Integration Works**
```
/opal-critical
Connect a Xero SANDBOX org (never production) as owner and confirm the
Finance tab (backend/finance-routes.js, frontend/current/finance.js)
renders real figures, and that a payroll push through
backend/xero-payroll-sync.js actually reaches Xero. Everything is
audited and tested already; only the live round-trip is unproven. See
docs/qa/nightly/features/xero-integration-works/START.md.
```

**4. Report Templates**
```
/opal-feature
Generate a real FCA report, a Progress Letter, and a Client Agreement
Form (backend/templates/catalogue.js's `service_agreement` entry — there
is no separate service-agreement file despite what CLAUDE.md's repo map
says) for a test client in a real browser session. 1025 unit + a chunk
of 204 integration tests already pass. See
docs/qa/nightly/features/report-templates/START.md.
```

**5. Clinical resources**
```
/opal-feature
Try to trigger the privacy-refusal upload flow in backend/resource-file-intake.js
as owner in a real browser, then look for a UI path to acknowledge every
flagged reason and resubmit (the backend expects a `privacyAcknowledged`
array — see resource-library-sharepoint.itest.js for how it's tested).
If no such button exists in frontend/current/resourcehub.js today, say
so plainly rather than assuming it's there. See
docs/qa/nightly/features/clinical-resources/START.md.
```

## 5. Ideas without a start

No feature folder was newly created or had its START.md materially
rewritten beyond today's first-run baseline — this is the first audit,
so every folder is "new" tonight. Two folders
(`update-opal-docs-register`, `password-master-document`) deliberately
have no actionable starter prompt because their tasks are not coding
work; see each one's START.md for why.

## 6. What changed since last audit

First run — window is the last 14 days (2026-12-02 → 2026-12-16), 190
commits touching `backend/` or `frontend/current/`. By subsystem tag in
the commit message:

| Subsystem | Commits | Has a tracker feature? |
|---|---|---|
| invoicing | 92 | **No** |
| addons (invoicing/calendar follow-ups) | 15 | **No** |
| calendar (main scheduling calendar) | 15 | **No** |
| accounts | 9 | **No** |
| ownercal (Master Scheduler) | 9 | **No** |
| timesheets | 9 | **No** |
| splose-sync / splose / splose-watch / sync | 6 | Yes — Portal-Splose-Outlook Integration |
| travel | 2 | **No** |
| booking | 2 | **No** |
| people | 2 | **No** |
| merge / tests / audit (process commits) | 10 | n/a |
| onboarding | 1 | Yes — Portal Onboarding Workflow |
| xero | 1 | Yes — Xero Integration Works |
| snapshot | 1 | Yes — Automated Reminders (Therapist Snapshot task) |
| nf2f, demo | 2 | **No** |

**The headline finding:** invoicing, the main calendar, timesheets, and
accounts/owner-calendar — together the large majority of all development
activity in this window — have **no corresponding card in the
Development Manager at all**. This audit cannot create tracker cards
(report-only), so it is surfaced here for a person to decide whether
those systems need tracker visibility.

## 7. Technical detail

**Environment:** `backend/node_modules` present, PostgreSQL running
(`16/main`, password `audit`). Tracker fetch succeeded: 13 features, 19
tasks, fetched 2026-12-16T18:10:54Z.

**Commands run** (all from `backend/`, targeted files only — no complete
suite, today is Wednesday so no weekly deep run):
- `npx jest tests/onboarding-*.test.js` → 27 passed, 1 failed (702/703
  tests) — `onboarding-document-reader.test.js` fails because
  `@tesseract.js-data/eng` is not installed in this sandbox's
  `node_modules`; this is a missing dependency, not a code defect.
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config
  jest.integration.config.js <10 onboarding itest files> --runInBand` →
  225/225 passed.
- `npx jest tests/security.test.js tests/credential-surface-guards.test.js
  tests/snapshot-hours.test.js tests/case-note-routes.test.js
  tests/mobile-{calendar,routes,move,event-edit}.test.js` → 217/217
  passed.
- `npx jest <20 FCA/letter/templates/assessment/whodas unit files>` →
  1025/1025 passed.
- `npx jest <30 Splose/sync/outlook/finance/xero unit files>` →
  406/406 passed.
- `npx jest <20 induction/learning/resource unit files>` → 727 total,
  715 passed, 12 skipped, 0 failed.
- Integration, run in 7 sequential batches against the shared
  `therapy_scheduler_audit_test` database (serial, to avoid corrupting
  concurrent truncation):
  - mobile/case-note/snapshot (9 files) → 43/43 passed.
  - splose/outlook/finance (10 files) → 107/107 passed.
  - FCA/templates/assessments/whodas (5 files) → 204/204 passed.
  - induction/learning (3 files) → 66/66 passed.
  - resource-file-upload + resource-hub-r2 (2 files) → 41/41 passed.
  - resource-hub-v1 + resource-ingestion (2 files) → 36/36 passed.
  - resource-library-sharepoint + resource-library + resources (3 files)
    → 91/91 passed.
  - readonly-and-hardening + stage2-pilot-readiness + documents +
    credential-scans (4 files) → 41/42 passed, 1 failed:
    `readonly-and-hardening.itest.js` "D-6/D-7: storage failure
    behaviour" expects a document upload to fail with ≥500 when the
    storage directory is `chmod 0o000`'d to simulate an unwritable disk,
    but got 201. Verified via `whoami` that this test process runs as
    `root` in this sandbox, which ignores Unix permission bits — the
    simulated failure cannot actually occur here. Not evidence of a real
    application defect; the test would need a non-root runner to mean
    anything in this environment.

**Could not locate:** `backend/onboarding-policies/` and
`backend/service-agreement-routes.js` / `frontend/service-agreement-sign.html`
(both named in `CLAUDE.md`'s repo map) do not exist in this checkout —
the repo map appears stale on these two points. `backend/routes-outlook-integration.js`
exists but is never `require`d anywhere — dead code, superseded by
`outlook-embed.js`/`outlook-oauth.js`.

**Open questions for the team:**
- Should invoicing/calendar/timesheets/accounts get tracker cards? (§6)
- Is "Professional Development" meant to be merged into "Employee
  Personal Page (My Profile Tab)", as both the tracker and this audit
  independently suspect?
- Does the Resource Hub actually have a UI path for the privacy-refusal
  "acknowledge and reupload" flow, or is it currently admin/API-only?
- `ENABLE_WHODAS_ASSESSMENT` defaults to `false` — is that intentional
  for the environment the owner will test in?

**Write-back:** see the line below for `post-tracker.mjs`'s result.
