# Nightly tracker audit — 2026-12-11

## 1. Status line

**RAN** — 2026-12-11T18:22:03Z (UTC), commit audited `5bcac10fa2ca44f9c8e9650597ac0f039d3356a4` (`origin/develop`).

This is the first run of this audit — there was no earlier `docs/qa/nightly/` brief
to pick up from, so the change window is the last 14 days (since 2026-11-27).

Counts across all 13 tracker features:

| proven | tab-unproven | needs-refinement | built-untested | untouched | broken |
|---|---|---|---|---|---|
| 3 | 5 | 2 | 1 | 2 | 0 |

**Headline:** every one of the 13 tracker cards is still at stage `idea`. For 9
of them that is now wrong — the code is already built, guarded, and (for 8 of
those 9) tested; it just hasn't been told to the tracker. Nothing was found
`broken`. The most urgent real gap tonight is a zero-coverage RBAC action in
My Profile (item 1 below), and the biggest blind spot is a large, untracked
billing/invoicing subsystem built in the last two weeks — see §6.

## 2. Do this first

1. **Employee Personal Page (My Profile Tab)** — the leave-approval and
   CPD-approval actions (an owner approving a therapist's request) have **zero
   automated test coverage** anywhere in the repo, despite being the
   highest-risk part of the feature (RBAC + another person's data). Guards
   themselves look correct; nothing proves they stay correct.
2. **Report Templates** — FCA and Progress Letter are fully built, guarded and
   pass all 512 of their tests, but nothing proves the Case Notes overlay
   screens themselves render; Client Agreement Form hasn't been started at all.
3. **Interactive Assessments** — WHODAS 2.0 is correctly the only fully built
   assessment and the code's `source-required` list for the others matches
   what Ann would find by hand, but nothing confirms the Assessment tab itself
   renders in a browser.
4. **Xero Integration Works** — the accounting backend and Finance dashboard
   are solid, tested, and already browser-checked; the newer payroll-setup
   screen inside onboarding has never been checked in a browser.
5. **Portal Onboarding Workflow** — the Letter of Offer and the dynamic
   employee contract are built, guarded and tested; storing documents in
   SharePoint was never built, and the admin onboarding board itself hasn't
   been checked in a browser.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting/calendar backend built, guarded, tested; the on-device mobile app lives in a separate codebase this audit can't reach | 207 pass |
| Portal - Splose - Outlook \| Integration Works | idea | **proven** | Booking, travel time, Splose sync and Outlook sync are built, guarded, and proven by tests plus E2E/browser QA | 679 pass |
| Automated Reminders | idea | needs-refinement | The 24hr client reminder itself is unbuilt; the bundled "Therapist Snapshot" sub-task already exists and is tested | 14 pass (Snapshot only); reminders: none exist |
| Portal Onboarding Workflow | idea | needs-refinement | Letter of Offer + dynamic contract built/guarded/tested; SharePoint storage missing, admin board unproven | 169 pass |
| Clinical resources | idea | **proven** | Resource Hub and its clinical-content pipeline are built, guarded, tested, and browser-QA'd | 110 pass |
| Inductions | idea | **proven** | Induction builder, AI helper, learner dashboard and Splose module are built, guarded, tested and E2E-covered | 99 pass |
| Professional Development | idea | tab-unproven | PD catalogue and CPD tracker built, guarded and tested; no browser/E2E proof the screen renders | 79 pass |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Documents/credentials tested and browser-confirmed; leave/CPD approve-reject has no test at all | 32 pass; approve/reject: none exist |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 fully built and tested; the rest correctly marked source-required; no browser proof of the tab | 72 pass |
| Password Master Document | idea | untouched | Tracker idea describes a OneDrive document, not a portal feature | none — none expected |
| Report Templates | idea | tab-unproven | FCA/Progress Letter built, guarded, tested; Client Agreement Form not started; no browser proof of either overlay | 512 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint housekeeping task, not a coding task | none — none expected |
| Xero Integration Works | idea | tab-unproven | Accounting/Xero backend and Finance dashboard built, tested, browser-QA'd; payroll-setup screen unproven | 95 pass |

## 4. Prompts for the morning

**1 — Employee Personal Page (My Profile Tab)**
```
/opal-critical

Add integration test coverage for the leave-approval and CPD-approval flows
in backend/profile-routes.js (routes PATCH /api/profile/leave/:id/approve,
/reject and PATCH /api/profile/cpd/:id/approve, /reject — gated by an inline
canApprove(req.user) check). Copy the agent-per-role supertest pattern from
backend/tests/integration/documents.itest.js and backend/tests/integration/
resource-hub-r2.itest.js. Cover: a therapist cannot approve their own or
anyone else's leave/CPD (403), an admin behaves per the header-comment
contract, an owner can approve and reject both, and an already-decided
record can't be re-approved into a bad state. Add the matching unit test for
canApprove's role list.
Done when: a new backend/tests/integration/profile-leave-cpd.itest.js passes
and exercises every canApprove branch.
```

**2 — Report Templates**
```
/opal-feature

Two gaps in docs/qa/nightly/features/report-templates/: (1) FCA
(backend/fca-routes.js, backend/fca/) and Progress Letter
(backend/letter-routes.js) are fully built and pass 416 unit + 96 integration
tests, but nothing proves the Case Notes overlay screens render — add an
e2e/tests/ spec (follow tutorials.spec.js's pattern) or a dated entry in
docs/qa/BROWSER_QA_RESULTS.md walking through opening the FCA and letter
wizard overlays. (2) Client Agreement Form has no route and no page, only
static templates under backend/service-agreements/templates/ — build it
following the FCA pattern (a guarded *-routes.js, a docx-generation module,
a frontend overlay) and add a first test.
Done when: FCA/Progress Letter have a browser or E2E proof (reaching
`proven`), and Client Agreement Form has a mounted route plus at least one
test (reaching `built-untested`).
```

**3 — Interactive Assessments**
```
/opal-feature

This is mostly a human-review task (Ann sorting assessments into keep/
remove), not a coding task — the code's source-required register already
matches reality. The one code-shaped gap: confirm the Assessment tab itself
renders correctly in a browser and record it, following the "I —
Leave/CPD/documents" entry's format in docs/qa/BROWSER_QA_RESULTS.md.
Done when: a dated docs/qa/BROWSER_QA_RESULTS.md entry (or a new e2e/tests/
spec) confirms the Assessment tab renders WHODAS 2.0 as administrable and
the rest as source-required.
```

**4 — Xero Integration Works**
```
/opal-critical

This touches accounting/Xero, so run it CRITICAL-level. The payroll-setup
screen (reached from backend/onboarding-payroll-routes.js, route
/api/onboarding/journey/records/:id/payroll-setup) has no browser proof,
unlike the Financial Dashboard (already covered in
docs/qa/BROWSER_QA_RESULTS.md section H). Walk through it as an owner
account — health/reference/sync/retry actions — confirm it behaves as
backend/tests/integration/onboarding-payroll-xero.itest.js already expects,
and add a dated entry to docs/qa/BROWSER_QA_RESULTS.md in section H's style.
Do not make a real Xero connection.
Done when: the new browser-QA entry exists alongside the already-passing
tests/integration/onboarding-payroll-xero.itest.js.
```

**5 — Portal Onboarding Workflow**
```
/opal-feature

backend/onboarding-journey-routes.js already does more than the tracker's
checklist implies — re-read it first. Two real gaps, pick one: (1) SharePoint
— nothing calls a SharePoint API today; confirm with the team whether "store
in SharePoint" means a real Microsoft Graph write (wire it the way
backend/outlook-oauth.js wires Graph) or just existing portal storage.
(2) Browser QA — walk the admin journey board (where a Stage 1/2 offer and
contract are created and sent) the way docs/qa/BROWSER_QA_RESULTS.md row C
did for the employee-facing chain, and add a row for the admin side.
Done when: npx jest tests/onboarding-journey.test.js
tests/onboarding-workflow-guards.test.js plus the onboarding-journey.itest.js
integration test still pass, the chosen gap is closed, and a browser QA row
exists for the admin journey board.
```

## 5. Ideas without a start

Every feature folder was created tonight (first run), so all 13 are new. Of
those, 10 have a START.md because they are not yet `proven`:
`opa-mobile-companion`, `automated-reminders`, `portal-onboarding-workflow`,
`professional-development`, `employee-personal-page-my-profile-tab`,
`interactive-assessments`, `password-master-document`, `report-templates`,
`update-opal-docs-register`, `xero-integration-works`. Three
(`portal-splose-outlook-integration-works`, `clinical-resources`,
`inductions`) reached `proven` tonight and have a two-line START.md instead.

`password-master-document` and `update-opal-docs-register` have a START.md
that is deliberately not a coding task — see §6 for why.

## 6. What changed since last audit

Commits since 2026-11-27 touching `backend/` or `frontend/current/`: **246**.
By far the largest share of that work does not map to any of the 13 tracker
features:

- **Billing / invoicing (untracked — no tracker card at all).** `backend/billing/*`
  (246 file-touches), `backend/invoicing-routes.js` (42), `frontend/current/invoicing.js`
  (82) and `frontend/current/invoicing.css` (27), plus 31 migrations. 113 commits in the
  window, e.g. "online sessions never bill travel; invoice tidy-ups", "the practice ABN
  is on every invoice by default", "edit invoices in place, quick fixes, every billable
  block, drafts in the background". This is a mature NDIS invoicing subsystem
  (rate cards, MMM geometry/locality classification, invoice lifecycle, Xero-driven
  status) under active, heavy development, and it touches billing/accounting data —
  CRITICAL-risk by this repo's own classification — with **no tracker feature to audit
  it against**. This audit did not create a feature folder for it (the folder rule is
  one per tracker idea, and there is no tracker idea for it); flagging it here so a
  person adds a card.
- **Timesheets.** `backend/timesheets/`, `backend/timesheet-routes.js`,
  `frontend/current/timesheets.js` — also untracked, smaller (≈21 touches).
- Features that *are* tracked and did change in the window: Opa Mobile Companion
  (case-note/mobile-calendar work), Portal - Splose - Outlook Integration Works
  (scheduler/splose-sync/outlook-oauth/travel-outlook-sync), Portal Onboarding
  Workflow (onboarding-journey/offer-docx), Inductions (induction-assistant),
  Interactive Assessments (minor caseload-scoping test touch-up, commit `feea32e`),
  Report Templates (`feea32e` also touched `fca-routes.js`/`letter-routes.js`), Xero
  Integration Works (commits `d33d845`, `3d63d14`).
- Features that did **not** change in the window: Automated Reminders, Clinical
  resources, Professional Development, Employee Personal Page, Password Master
  Document, Update Opal Docs Register.

## 7. Technical detail

**Setup.** `backend/node_modules` and PostgreSQL were pre-installed by the
environment; PostgreSQL was found stopped and was started with
`service postgresql start` (password `audit`, as documented). No `npm ci`/
`npm install` was run. Tracker snapshot pulled with
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json`
→ 13 features, 19 tasks.

**How the work was split.** Four parallel sub-agents each audited 3-4
features against real Postgres databases `therapy_scheduler_audit{1,2,3,4}_test`
(kept distinct to avoid corrupting each other's runs, per
`.claude/rules/tests.md`'s concurrency rule). Only targeted unit/integration
test files were run per feature — no complete suite, no E2E (today is
Friday UTC, not the Sunday weekly deep run).

**Could not locate / out of scope for code.**
- Password Master Document — this is explicitly a OneDrive document in the
  tracker's own idea text, not a portal feature; nothing in the codebase
  matches a credential vault.
- Update Opal Docs Register — explicitly Excel/SharePoint housekeeping per
  the tracker's own task explanation; nothing to locate in code.
- Opa Mobile Companion — the on-device mobile app's own source is not in
  this repository; only the backend it calls could be verified.

**Guard findings.** No unguarded route was found anywhere in the 13
features. Two files use `requireAuth` alone by design (self-scoped to
`req.user.id`, documented in their header comments, matching the PROMPT's
exception): `backend/mobile-routes.js`-family and `backend/profile-routes.js`
(whose approve/reject routes additionally gate on `canApprove`). AI calls in
Inductions' AI helper go only through `backend/ai/ai-gateway.js` and are
registered in `ai-policy.js` as `induction_assistant` — compliant with
`.claude/rules/ai-gateway.md`. `node --check` was clean on every located
file; nothing was classified `broken`.

**Open questions for the team.**
1. Should a tracker card be added for the billing/invoicing subsystem (§6),
   given its size and risk?
2. Portal Onboarding Workflow, Stage 2: does "store in SharePoint" mean a
   real Microsoft Graph write, or is the portal's own storage the intended
   final home? No SharePoint API call exists today either way.
3. Password Master Document: stays a OneDrive document, or becomes an
   in-portal credential vault? Nothing was built against either answer.
4. Report Templates, Client Agreement Form: not started at all — confirm
   it's still wanted before scheduling the work in §4.

**Write-back.** `post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief posted`.
All 13 tracker features received their `claude_update`/`next_action` and a
starter-prompt thread message; the workspace activity row was posted too.

**Full command list:** available in each feature's `STATUS.md` under
`docs/qa/nightly/features/<slug>/`.
