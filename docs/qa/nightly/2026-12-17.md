# Nightly tracker audit — 2026-12-17

## 1. Status line

**RAN** — 2026-12-17, ~18:10–18:30 UTC. Commit audited:
`b8dbc2e` (`origin/develop`, "feat(induction): revised inductions go
live with the deploy, keeping portal edits and assigned ones").

Counts across the 13 tracker features: **2 proven**, **2 built-untested**,
**1 needs-refinement** (a split card — see Automated Reminders),
**6 tab-unproven**, **2 untouched** (not coding tasks), **0 broken**.

## 2. Do this first

No `broken` findings tonight, and no disagreement where the tracker
claims *more* progress than the evidence shows — every disagreement this
audit found runs the other way (code is further along than the tracker's
`idea` stage suggests). So this list is the `tab-unproven` items that sit
on tabs people use daily, in priority order:

1. **Portal Onboarding Workflow** — the Onboarding tab's admin journey
   board (Letter of Offer: edit, preview, PDF/doc download, send) is
   fully built and tested, but nobody has built one end to end in a
   browser and logged it.
2. **Portal - Splose - Outlook Integration** — the Calendar tab's
   booking-sync engine is fully built and tested (513 tests), but no
   real connected Splose + Outlook account has ever completed a live
   two-way sync.
3. **Xero Integration Works** — the Finance/Accounting tabs are built,
   guarded and audited, but no one has connected a real Xero sandbox and
   watched real figures render or a real payroll push happen.
4. **Report Templates** — FCA, Progress Letter and Client Agreement Form
   all generate correctly in tests (1043 unit + 204 integration tests),
   but no one has generated a real document for a real test client in a
   browser.
5. **Interactive Assessments** — WHODAS 2.0 is built, guarded and
   tested, but `ENABLE_WHODAS_ASSESSMENT` defaults to **off** in this
   environment's example config, and no browser walkthrough is logged.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | proven | Case Noting + Calendar View guarded, AI-gateway-compliant, fully tested; only a device walkthrough remains | pass (7 unit / 9 int. files) |
| Clinical resources | idea | tab-unproven | Backend privacy-override logic real & tested; no confirmed UI path or browser record for the acknowledge-and-reupload flow | pass (12 unit / 7 int.) |
| Inductions | idea | proven | Playground + Portal + Splose variants guarded & tested; tonight's hosted-refresh change shipped with new passing coverage | pass (7 unit / 3 int., +1 test added) |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Guarded (inline owner check, not a named permission) but no dedicated test for leave/CPD/credential approval | pass, 1 known sandbox-only fail (security + profile-adjacent files) |
| Interactive Assessments | idea | tab-unproven | Only WHODAS implemented (matches tracker); guarded & tested; feature flag defaults off; no browser record | pass (5 unit / 2 int., shared batch) |
| Password Master Document | idea | untouched | Not a coding task — OneDrive document | none apply |
| Update Opal Docs Register | idea | untouched | Not a coding task — SharePoint register | none apply |
| Xero Integration Works | idea | tab-unproven | Dashboard + Payroll guarded, audited, tested; no live Xero sandbox session proven | pass (7 unit / 2 int., shared batch) |
| Portal - Splose - Outlook Integration | idea | tab-unproven | Sync engine guarded & tested (513 tests); no real connected account has completed a live two-way sync | pass (30 unit / 10 int.) |
| Report Templates | idea | tab-unproven | FCA/Letter/Templates guarded & tested; no browser proof of a generated document | pass (21 unit shared / 5 int. shared) |
| Professional Development | idea | built-untested | No code distinct from "Employee Personal Page" — likely a duplicate card | pass (shared pd-catalogue test only) |
| Automated Reminders | idea | needs-refinement (split) | Snapshot proven; appointment reminders not started at all | Snapshot: pass (shared). Reminders: none exist |
| Portal Onboarding Workflow | idea | tab-unproven | Large guarded, heavily tested subsystem (702/703 unit, 225/225 integration); no browser proof of the admin journey board | 1 known env-only fail, else pass |

## 4. Prompts for the morning

**1. Portal Onboarding Workflow**
```
/opal-feature
Open the admin journey board (frontend/current/onboarding-journey.js,
backed by backend/onboarding-journey-routes.js and the onboarding-offer-*
generators) as owner/admin. Build a Letter of Offer for a test applicant
end to end — edit, preview, download as PDF and as a document, confirm
they look identical, click Send — and log a dated result in
docs/qa/BROWSER_QA_RESULTS.md. Test proving this stays green:
npx jest --config jest.integration.config.js tests/integration/onboarding-journey.itest.js --runInBand
```

**2. Portal - Splose - Outlook Integration**
```
/opal-critical
On staging only, connect one real Splose account and one real Outlook
account (backend/splose-sync-routes.js, outlook-oauth.js). Create a
session on the portal, confirm it posts to Splose and appears in
Outlook; make a change in Splose and confirm the portal's "saved but not
synced" indicator and the eventual two-way match. Log a dated result in
docs/qa/BROWSER_QA_RESULTS.md. Do not deploy as part of this task. Test
proving the engine stays green:
npx jest --config jest.integration.config.js tests/integration/splose-activity-sync.itest.js tests/integration/splose-draft-sync.itest.js --runInBand
```

**3. Xero Integration Works**
```
/opal-critical
Log in as owner, connect a real Xero sandbox org through the Accounting
tab's OAuth flow (backend/accounting-routes.js), confirm the Finance tab
(backend/finance-routes.js, frontend/current/finance.js) renders real
figures, then run one real payroll push via the Onboarding payroll-setup
step (backend/onboarding-payroll-routes.js, backend/xero-payroll-*.js).
Log a dated result in docs/qa/BROWSER_QA_RESULTS.md. Test proving the
guarded code stays green:
npx jest --config jest.integration.config.js tests/integration/finance-routes.itest.js tests/integration/onboarding-payroll-xero.itest.js --runInBand
```

**4. Report Templates**
```
/opal-critical
Log in as a clinical role. Generate one real FCA report
(backend/fca-routes.js), one Progress Letter (backend/letter-routes.js)
and one Client Agreement Form (backend/templates-routes.js's
service_agreement catalogue entry) for a test client, end to end. Log a
dated result in docs/qa/BROWSER_QA_RESULTS.md. Tests proving the guarded
code stays green:
npx jest --config jest.integration.config.js tests/integration/fca-reports.itest.js tests/integration/progress-note-letters.itest.js tests/integration/templates.itest.js --runInBand
```

**5. Interactive Assessments**
```
/opal-critical
Confirm ENABLE_WHODAS_ASSESSMENT=true in the environment you test
against (backend/.env.example defaults it to false). Log in as a
clinical role, open the Assessment tab, run a WHODAS assessment for a
test client end to end, and log a dated result in
docs/qa/BROWSER_QA_RESULTS.md. Test proving the guarded code stays
green:
npx jest --config jest.integration.config.js tests/integration/whodas.itest.js --runInBand
```

## 5. Ideas without a start

No feature newly reached or newly lost `proven` status tonight, and no
folder was created for the first time (all 13 already existed from
prior nights). Only **Inductions** had materially new content: its
STATUS.md and START.md were updated to describe tonight's hosted-refresh
feature (commits `1ac4693` and `b8dbc2e`) and the new passing test
coverage for it — it was already `proven` before tonight and remains so.

## 6. What changed since last audit

Since the last audit (2026-12-16), three commits touched `backend` or
`frontend/current`:

- **Inductions** subsystem: `1ac4693` and `b8dbc2e` — a hosted "refresh"
  mechanism so a revised induction pack goes live with a deploy while
  preserving anything an Owner edited in the portal or already assigned.
  New test coverage added and passing.
- **Invoicing** (no tracker feature maps to this directly — it surfaces
  inside the Calendar/Finance area touched by "Portal - Splose - Outlook
  Integration" and "Xero Integration Works", but neither card names
  "Invoicing"): `da8db23` extended `wfa-invoicing.itest.js` ("the resend
  guard covers the Email again dialog"). Worth flagging to the team: a
  real, actively-developed Invoicing subsystem has no tracker card of
  its own.

## 7. Technical detail

**Environment:** PostgreSQL was down at the start of this run
(`service postgresql status` → `down`) and was started per the
PROMPT.md instructions (`service postgresql start`) before any
integration test ran. `backend/node_modules/.bin/jest` was present —
`npm ci`/`npm install` were not run.

**Tracker fetch:** `NODE_USE_ENV_PROXY=1 SUPABASE_URL=... node
scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → "13
features, 19 tasks" — succeeded.

**Last-audit window:** the newest brief on `origin/claude/nightly-audit`
was `2026-12-16.md`, so tonight's change window is `git log --since=
"2026-12-16" --stat -- backend frontend/current` (1 day — 3 commits,
listed in section 6 above), not the 14-day default (this is not the
first run; `origin/claude/nightly-audit` holds briefs back to
2026-11-15).

**Unit tests run tonight** (grouped, as targeted `npx jest <files>`
invocations, never the complete suite): 105 suites across 5 batches —
189 + 731 (12 skipped) + 1043 + 406 + 696 (1 failed) = **3065 tests,
3052 passed, 1 failed, 12 skipped.** The one failure
(`onboarding-document-reader.test.js`, missing
`@tesseract.js-data/eng` package in this sandbox's `node_modules`) is an
environment gap, not a code defect — same failure as the prior audit.

**Integration tests run tonight** (`DB_NAME=therapy_scheduler_audit
DB_PASSWORD=audit npx jest --config jest.integration.config.js <files>
--runInBand`, never the complete suite): 48 suites across 7 batches =
43 + 67 + 204 + 107 + 225 + 168 + 42 = **856 tests, 855 passed, 1
failed.** The one failure
(`readonly-and-hardening.itest.js` "D-6/D-7: storage failure
behaviour") expects a `chmod 0o000`-protected directory to block a
write; this test process runs as `root` in this sandbox, which ignores
Unix permission bits, so the simulated failure can't actually occur
here — not a code defect, same as the prior audit.

**Per the weekly rule:** today (2026-12-17 UTC, a Thursday) is not a
Sunday, so `npm test` / `npm run test:integration` were **not** run in
full — only the targeted batches above.

**Not located / open questions for the team:**
- `backend/onboarding-policies/` is listed in `CLAUDE.md`'s repo map but
  does not exist in this checkout.
- `backend/routes-outlook-integration.js` exists but is never
  `require`d anywhere — dead code, superseded by `outlook-embed.js` /
  `outlook-oauth.js`.
- The tracker's "Client Agreement Form" task name doesn't map to any
  file named anything like that — it's `templates-routes.js`'s
  `service_agreement` catalogue entry.
- "Professional Development" and "Employee Personal Page (My Profile
  Tab)" share the same code (`profile-routes.js`'s CPD routes) — likely
  a duplicate tracker card, as the tracker's own `next_action` already
  suspects.

**Write-back to the tracker:** ran before the git push, as required.
`NODE_USE_ENV_PROXY=1 SUPABASE_URL=... node scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json`
→ `post-tracker: 13 features posted, 0 already posted tonight, brief
posted`.
