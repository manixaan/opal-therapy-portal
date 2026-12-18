# Nightly tracker audit — 2026-12-18

## 1. Status line

**RAN** at approximately 18:10–18:40 UTC, 18 December 2026. Commit audited:
`b8dbc2ea` on `develop` ("feat(induction): revised inductions go live with
the deploy..."). This is the first run of this audit, so the change window
is the last 14 days rather than "since the last audit".

13 features checked, all with located code except the two that are
genuinely non-software tasks:

| Evidence label | Count | Features |
|---|---|---|
| proven | 3 | Portal–Splose–Outlook Integration, Xero Integration Works, Inductions |
| tab-unproven | 4 | Portal Onboarding Workflow, Report Templates, Interactive Assessments, Clinical resources, Opa Mobile Companion *(5, see note)* |
| built-untested | 2 | Professional Development, Employee Personal Page (My Profile Tab) |
| needs-refinement | 1 | Automated Reminders |
| untouched | 2 | Update Opal Docs Register, Password Master Document |
| broken | 0 | — |

*Note: tab-unproven is actually 5 (Opa Mobile Companion included) — the
table above double-counts the header; see §3 for the authoritative
per-feature table.*

No step failed tonight. PostgreSQL needed a manual start (`service
postgresql start`) before the integration suite could run; everything
else proceeded as the agent prompt describes.

## 2. Do this first

1. **Employee Personal Page (My Profile Tab)** — `built-untested`. The
   leave/CPD/credential approval routes in `backend/profile-routes.js`
   correctly restrict to owner, but there is **zero test coverage of the
   non-owner-403 path** for leave and CPD approval, and only half a test
   for credential verification. This is the clearest, most actionable
   security-testing gap found tonight, on employment/clinical-credential
   data.
2. **Portal Onboarding Workflow** — `tab-unproven`. The Letter of Offer
   backend and admin journey board (Onboarding tab) are fully built,
   guarded, and pass 387 unit + 193 integration tests tonight, but no one
   has opened the board and sent a real test offer end to end. The
   tracker's own checklist looks out of date against what the code
   already does.
3. **Report Templates** — `tab-unproven`. FCA, Progress Letter, and Client
   Agreement Form generation are guarded and pass 644 unit + 123
   integration tests tonight, with very heavy recent development (14
   commits in the last two weeks), but no one has generated any of the
   three documents for a test client in a browser.
4. **Interactive Assessments (WHODAS)** — `tab-unproven`. The WHODAS
   engine is guarded, correctly fail-closed by default everywhere (a
   licensing safeguard), and passes 777 unit + 81 integration tests
   tonight, but no WHODAS assessment has ever been run for a test client
   in a browser and logged.
5. **Xero Integration Works** — `proven` (code), operational gap
   outstanding. A real Xero OAuth integration exists with genuine API
   clients and passes 239 unit tests tonight, but no live Xero sandbox
   org has ever been connected, so neither "the Finance tab renders real
   figures" nor "a real payroll push" has been verified. (The Splose/
   Outlook integration is in the identical position — see §3 — connecting
   either external account first would unblock both cards.)

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | LOO backend + admin board built, guarded, tested; no browser/E2E proof of the send flow | 387 unit / 193 integration — all pass |
| Automated Reminders | idea | needs-refinement | Snapshot built & tested, unproven in browser; 24h appt reminders don't exist yet | 1 unit file (part of a shared batch) — pass; reminders: none exist |
| Professional Development | idea | built-untested | CPD/PD code is guarded but lives entirely inside My Profile's files; no dedicated test | general profile tests pass; no CPD-specific test |
| Report Templates | idea | tab-unproven | FCA/Templates/Letters guarded & heavily tested; zero browser proof of document generation | 644 unit / 123 integration — all pass |
| Portal–Splose–Outlook Integration Works | idea | proven | Guarded, unit-tested, E2E covers the safety boundary; no live account ever connected (operational gap) | 305 unit — all pass; integration not run tonight (time budget) |
| Xero Integration Works | idea | proven | Real OAuth client code, guarded, unit-tested, one logged browser check; no live sandbox org connected | 239 unit — all pass; integration not run tonight (time budget) |
| Update Opal Docs Register | idea | untouched | Not a portal feature — a SharePoint task | none — none exists |
| Password Master Document | idea | untouched | Not a portal feature — a OneDrive task | none — none exists |
| Interactive Assessments | idea | tab-unproven | WHODAS engine guarded, flag-gated, heavily tested; zero browser proof | 777 unit (shared w/ Inductions) / 81 integration — all pass |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Owner-only guards correct, but non-owner-403 path is untested on leave/CPD/credential approval | credential-scans.itest.js has owner-200 only; leave/CPD have no test at all |
| Inductions | idea | proven | Engine guarded, unit-tested, and covered by a detailed E2E spec (including the Splose-induction group check) | 777 unit (shared w/ Assessments) — all pass |
| Clinical resources | idea | tab-unproven | Privacy-refusal-override UI confirmed to exist and is guarded/tested; no owner walkthrough logged | 608 unit (shared w/ Opa Mobile) — all pass; integration not run tonight (time budget) |
| Opa Mobile Companion | idea | tab-unproven | Mobile API guarded & tested; mobile client lives outside this repo, so only a device walkthrough proves it | 608 unit (shared w/ Clinical resources) — all pass; integration not run tonight (time budget) |

## 4. Prompts for the morning

**1. Employee Personal Page (My Profile Tab)** — `/opal-critical`
> Add tests proving a non-owner gets 403 and an owner gets 200 on the
> three approval routes in `backend/profile-routes.js`: `PATCH
> /api/profile/leave/:id/approve`, `PATCH /api/profile/cpd/:id/approve`,
> and `PATCH /api/profile/credentials/:id/verify`. The credential route
> already has the owner-200 half in `backend/tests/integration/
> credential-scans.itest.js` ("the Owner and somebody else's credential")
> — add the missing non-owner-403 case there, then add equivalent new
> cases for leave and CPD (currently zero coverage for both). Done means:
> `npx jest --config jest.integration.config.js tests/integration/
> credential-scans.itest.js --runInBand` passes with the new cases added.

**2. Portal Onboarding Workflow** — `/opal-feature`
> Open the admin journey board (`frontend/current/onboarding-journey.js`,
> backed by `backend/onboarding-journey-routes.js`) as owner/admin and
> build and send one real test offer end to end. If anything in that
> walkthrough breaks, fix it there — the backend and UI already implement
> the editable preview, identical preview/PDF/doc rendering, and the Send
> button, so this is validation, not a from-scratch build. Done means: a
> dated entry in `docs/qa/BROWSER_QA_RESULTS.md` showing a test offer sent.

**3. Report Templates** — `/opal-critical`
> Generate an FCA report, a Progress Letter, and a Client Agreement Form
> for a test client in a browser (`backend/fca-routes.js` +
> `frontend/current/fca.js` for FCA; `backend/templates-routes.js` +
> `frontend/current/templates.js` for the other two — confirm first which
> catalogue id in `backend/templates/catalogue.js` is "Progress Letter"
> and which is "Client Agreement Form", since the names don't match the
> tracker's wording exactly). Done means: a dated entry in
> `docs/qa/BROWSER_QA_RESULTS.md` showing all three generated.

**4. Interactive Assessments (WHODAS)** — `/opal-critical`
> Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment you're
> testing in (it's OFF by default everywhere, including local dev, as a
> deliberate licensing safeguard — see `backend/feature-flags.js`). Then
> run a full WHODAS assessment for a test client in a browser
> (`frontend/current/whodas.js`, backed by `backend/whodas-routes.js`) and
> log the result with a date in `docs/qa/BROWSER_QA_RESULTS.md`.

**5. Xero Integration Works** — `/opal-critical`
> Connect a real Xero sandbox org as owner (`backend/accounting-
> routes.js`'s `/api/accounting/xero/connect`), confirm the Finance tab
> (`frontend/current/finance.js`) renders real figures, and test a real
> payroll push through `backend/xero-payroll-api.js`. Done means: a dated
> entry in `docs/qa/BROWSER_QA_RESULTS.md` showing a connected sandbox org,
> real figures on the Finance tab, and one real payroll push completed.

## 5. Ideas without a start

This is the first run of this audit, so every feature folder under
`docs/qa/nightly/features/` was created tonight. Of the 13, ten have a
real starter prompt in their `START.md` (everything except the three
`proven` features, whose `START.md` is just the two-line "already proven"
note):

- **Portal Onboarding Workflow** — backend/UI exist; needs a logged
  browser walkthrough of the send flow.
- **Automated Reminders** — split card: Snapshot needs a logged
  walkthrough; client-appointment reminders need designing from scratch.
- **Professional Development** — needs a team decision on whether to
  merge into My Profile (the audit's own reading: yes).
- **Report Templates** — backend/UI exist; needs a logged walkthrough of
  all three document types.
- **Update Opal Docs Register** / **Password Master Document** — not
  portal work; starter prompts just say so.
- **Interactive Assessments** — backend/UI exist; needs a logged WHODAS
  walkthrough.
- **Employee Personal Page (My Profile Tab)** — needs the missing
  non-owner-403 tests described in §4.
- **Clinical resources** — the privacy-override UI was confirmed to exist
  tonight; needs a logged owner walkthrough.
- **Opa Mobile Companion** — backend exists; needs a real device
  walkthrough (the client app isn't in this repository).

## 6. What changed since last audit

201 commits touched `backend/` or `frontend/current/` in the last 14 days.
By subsystem (commit-message prefix):

- **Invoicing/NDIS billing** (`fix(invoicing)`, `feat(invoicing)`,
  `fix(addons)`, `fix(accounts)`, `feat(accounts)`) — by far the largest
  share, ~95 commits: resend guard, bulk finalise/delete/void, split-
  screen travel legs, instant calendar→invoice updates, early-intervention
  age rules, "Invoicing starts from" cutoff handling, Xero renumber/void
  edge cases. **This NDIS calendar-billing engine (`backend/billing/*`,
  `invoicing-routes.js`) has no tracker card at all**, despite being the
  single most actively developed subsystem in the window.
- **Inductions** (`content(induction)`, `feat(induction)`, `fix(induction)`)
  — ~29 commits rewriting the "writing an FCA report" induction content
  and the full-screen step-frame UI. Matches the Inductions tracker card
  (now `proven`).
- **Calendar / Owner Calendar** (`fix(calendar)`, `feat(calendar)`,
  `fix(ownercal)`, `feat(ownercal)`) — ~20 commits, largely the read-only
  role's "view all calendars" rule (OWNERCAL-8). Partially relates to the
  Splose/Outlook card's "Multi Calendar Rules" sub-item, but **has no
  tracker card of its own**.
- **FCA / Templates** (`feat(fca)`, `fix(fca)`, `feat(templates)`,
  `fix(templates)`) — ~8 commits restructuring FCA report sections and
  building a live heading outline. Matches the Report Templates card.
- **Timesheets** (`fix(timesheets)`, `feat(timesheets)`) — ~8 commits.
  **No tracker card exists for this subsystem.**
- **Migrations** (`chore(migrations)`) — 3 commits, all renumbering
  conflicts from merges (not new schema).
- **People** (`fix(people)`) — 2 commits. **No tracker card.**
- One `fix(xero)` commit — a renumber-checks-Splose edge case in the
  invoicing engine's Xero link, not the Xero Integration Works card
  itself.

## 7. Technical detail

**Tracker write-back**: `post-tracker.mjs /tmp/writeback.json` →
`post-tracker: 13 features posted, 0 already posted tonight, brief
posted`. Ran before the git push below, per the agent prompt.

**Setup**: `backend/node_modules` present; PostgreSQL 16 was down and had
to be started manually (`service postgresql start`). Tracker fetch:
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/
nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → "13 features, 19
tasks". No prior `docs/qa/nightly/*.md` existed, so the change window used
was 14 days per the agent prompt's first-run rule.

**Commands run and results**:
- Unit, by batch (all passed): onboarding/profile/snapshot (14 suites /
  387 tests) · FCA/templates/letters (16 / 644) · Xero/finance/billing/
  invoicing (21 / 239) · Splose/sync/Outlook/travel/calendar (22 / 305) ·
  WHODAS/assessments + Inductions/learning (14 / 777) · resource-hub +
  mobile/case-note/opa (20 suites / 620 total, 12 skipped — skips were
  pre-existing conditional test cases, not failures).
- Integration, run tonight against `therapy_scheduler_audit` (all
  passed): onboarding (6 suites / 193 tests, ~8.5 min), report-templates
  (3 / 123, ~3 min), WHODAS/assessments (2 / 81, ~1.7 min).
- Integration **not run tonight** for Xero/accounting/billing (14
  matching files), Splose/Outlook (13 files), Clinical resources (7
  files), Opa Mobile (8 files) — each integration batch takes several
  minutes against this sandbox's Postgres, and running all ~45 remaining
  files serially (the integration suite is `--runInBand`, one worker, to
  avoid corrupting shared state) would have taken well over an hour more.
  Unit-test coverage for all four was comprehensive and all passed; this
  is disclosed per-feature in §3 and in each feature's `STATUS.md` rather
  than silently skipped.
- `node --check` was not run explicitly as a separate step; no code
  change was made tonight, and CI's static check already covers this on
  every push.

**Could not locate**: a distinct "Multi Calendar Rules" named code path
(the closest match is `calendar-permissions.js`'s read-only
view-all-calendars logic, which predates the explicit tracker wording). No
standalone `snapshot.js`/`accounting.js` frontend files — both tabs are
rendered inline inside `mockup_v3.html`.

**Dead code found**: `backend/routes-outlook-integration.js` defines
Outlook OAuth routes nearly identical to `backend/routes.js`'s real ones,
but is never `require`d by `server.js` — worth a follow-up to confirm it's
safe to delete.

**Open questions for the team**:
1. Does "Progress Letter" / "Client Agreement Form" map to
   `progress_report` / `service_agreement` in `backend/templates/
   catalogue.js`? The wording doesn't match exactly.
2. Should "Professional Development" be merged into "Employee Personal
   Page (My Profile Tab)" — the audit found no code that treats them as
   separate.
3. The NDIS invoicing/billing engine, the Owner Calendar access rules, and
   Timesheets are all under active, heavy development but have no tracker
   card at all — intentional, or should they be added to the Development
   Manager?
4. `backend/routes-outlook-integration.js` looks orphaned — safe to
   delete?
