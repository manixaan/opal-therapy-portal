# Nightly tracker audit — 13 December 2026

## 1. Status line

**RAN** — 2026-12-13, 18:10–18:46 UTC. Commit audited: `5bcac10` (branch
`develop`). 13 features in the tracker, all checked.

**Last audit: 2026-12-12, at the same commit (`5bcac10`).** Nothing has
landed on `develop` since then — the real change window is, again, **zero
commits**. This is the **fourth consecutive night** this has happened
(2026-12-10, 11, 12, 13), and the **fourth consecutive night** this
session's bootstrap checked out a fresh `origin/develop` and so could not
see `docs/qa/nightly/` on the never-merged `claude/nightly-audit` branch on
its own — it was caught and corrected before committing, the same way the
three nights before it were (see §7 for why, and the still-unapplied fix).

Today is Sunday UTC, so the **weekly deep run** also executed: the complete
unit suite (6,547 tests) and the complete integration suite (2,237 tests).
Both suites found exactly one failing file each, and both failures are
assessed as artefacts of this sandbox, not app regressions — see §7 for the
full reasoning. No other suite, targeted or complete, found anything new.

| proven | tab-unproven | built-untested | needs-refinement | broken | untouched |
|---|---|---|---|---|---|
| 2 | 6 | 2 | 0 | 0 | 3 |

Unchanged from 2026-12-12. Every one of tonight's 13 evidence labels was
independently re-derived (fresh locate, guard-check and targeted test run,
by four parallel verification workers each given their own isolated test
database) and matches last night's label exactly. No guard was found
missing, and no targeted test for any of the 13 features failed.

## 2. Do this first

Nothing is broken, and nothing in the tracker overclaims relative to the
evidence — all 13 cards still sit at the tracker's earliest stage, "idea,"
even where the code is already built and tested, which understates rather
than overstates reality. So there are no overclaiming cards to flag, for
the fourth night running. The five items below are unchanged from the last
two nights: solid, tested backend code with nobody having actually looked
at the screen in a browser recently.

1. **Calendar / booking (Portal–Splose–Outlook sync).** Scheduling, travel
   time, and the two-way Splose match are built and pass 827 unit + 172
   integration tests, but the only browser check on record is dated
   2026-08-01 — now 4.5 months stale, predating this subsystem's heaviest
   recent rework.
2. **Onboarding — admin journey board.** The Letter of Offer and the
   dynamic employee contract are built and fully tested, but the
   admin-facing journey board itself has never been checked in a browser,
   and the planned SharePoint write-path doesn't exist yet.
3. **Mobile Case Noting pilot.** The dictation → AI summary → save-to-portal
   backend is built, properly secured, and fully tested, but the on-device
   screens live in a separate app this audit cannot see — someone needs to
   actually use the pilot on the test device.
4. **Clinical report overlays (FCA, Progress Letter, Client Agreement Form).**
   All three are built, guarded, and covered by 749 passing tests, but none
   has been confirmed to actually open and render for a test client.
5. **Assessment tab (WHODAS 2.0).** The only assessment that is actually
   built is correctly built and tested — the rest are honestly marked as not
   yet implemented — but nobody has opened the Assessment screen in a
   browser to confirm it.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | Letter of Offer + contract built & tested; journey board + SharePoint path unproven | 118 unit + 59 integration, all pass |
| Automated Reminders | idea | untouched (reminders) / tab-unproven (Snapshot) | Client-reminder send never started; bundled Snapshot sub-task already built | 5 unit + 9 integration, all pass |
| Professional Development | idea | built-untested | Two CPD systems; Resource Hub's tested, My Profile's has zero test coverage | Resource Hub: 123 unit + 33 integration pass; My Profile CPD: none |
| Report Templates | idea | tab-unproven | FCA/Letter/Agreement Form built & tested; never opened in a browser | 626 unit + 123 integration, all pass |
| Portal–Splose–Outlook Integration | idea | tab-unproven | Scheduling/sync built & tested; only browser proof is 4.5 months stale | 827 unit + 172 integration, all pass |
| Xero Integration Works | idea | tab-unproven | Finance/payroll backend built & tested; dashboard & payroll screen unproven | 79 unit + 39 integration, all pass |
| Update Opal Docs Register | idea | untouched | Confirmed non-coding SharePoint/Excel task — re-checked, still nothing to locate | none applicable |
| Password Master Document | idea | untouched | Confirmed OneDrive-document task — re-checked, still nothing to locate | none applicable |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 built & tested; catalogue never opened in a browser | 399 unit + 81 integration, all pass |
| Employee Personal Page (My Profile) | idea | built-untested | Documents/credentials tested; leave/CPD approval has zero tests | 70 unit + 25 integration pass (none cover approval) |
| Inductions | idea | **proven** | Builder, AI helper, learner/Splose dashboards built, tested, E2E-proven | 271 unit + 68 integration pass; `tutorials.spec.js` |
| Clinical resources | idea | **proven** | Resource Hub & clinical pipeline built, tested, browser-proven | 398 unit + 168 integration pass; E2E + QA log |
| Opa Mobile Companion | idea | tab-unproven | Case-noting/calendar backend built & tested; on-device pilot unproven | 190 unit + 34 integration, all pass |

## 4. Prompts for the morning

**1. Calendar / booking browser check**
```
/opal-feature
Walk through booking a session, confirming travel time, triggering the
"changes saved but not synced" indicator, and checking the Splose two-way
match, as a therapist on staging. Located files: backend/splose-sync-routes.js,
sync-settings-routes.js, splose-link-routes.js, travel-sync-routes.js,
travel-routes.js, calendar-routes.js, block-review-routes.js,
outlook-oauth.js, frontend/current/splose-sync.js, sync-settings.js,
travel.js. Log a fresh, dated entry in docs/qa/BROWSER_QA_RESULTS.md.
Done means: that log entry exists and is dated this week.
```

**2. Onboarding admin journey board**
```
/opal-feature
Confirm what "store documents in SharePoint" should mean for Stage 2 of
Portal Onboarding Workflow (no SharePoint write-path exists in code today),
then open the admin journey board in a browser as an admin and log a QA
entry. Located files: backend/onboarding-journey-routes.js,
onboarding-pack-routes.js, frontend/current/onboarding-journey.js. Done
means: a dated docs/qa/BROWSER_QA_RESULTS.md entry for the journey board.
```

**3. Mobile Case Noting pilot**
```
/opal-critical
On the test device, dictate a case note end to end, confirm the AI summary
follows the clinical pathway, and confirm it saves into the portal. Located
backend files: backend/mobile-routes.js, case-note-routes.js,
clinical-note-provider.js (already routed through backend/ai/ai-gateway.js
only). Log the result in the browser QA file; this is CRITICAL level because
it touches clinical data and the AI gateway.
```

**4. Clinical report overlays browser check**
```
/opal-feature
Open the FCA, Progress Letter, and Client Agreement Form overlays for a test
client in a browser. Located files: backend/fca-routes.js, letter-routes.js,
templates-routes.js, frontend/current/fca.js, letter.js, templates.js. Log
the result in docs/qa/BROWSER_QA_RESULTS.md. Done means: all three overlays
have a dated entry.
```

**5. Assessment tab browser check**
```
/opal-feature
Open the Assessment catalogue and complete a WHODAS 2.0 assessment in a
browser. Located files: backend/whodas-routes.js, assessments-routes.js,
frontend/current/whodas.js, assessment.js. Log the result in
docs/qa/BROWSER_QA_RESULTS.md.
```

## 5. Ideas without a start

No feature folder is new tonight — all 13 already existed from prior nights.
Every `STATUS.md` was rewritten tonight from an independent re-check (fresh
locate, guard-check, and test run by one of four parallel workers); none of
the 13 evidence labels changed from 2026-12-12. One `START.md`
(`portal-splose-outlook-integration-works`) was updated in substance
tonight — not because the label changed, but because tonight's independent
re-locate found three route files (`travel-routes.js`, `calendar-routes.js`,
`block-review-routes.js`) that previous nights' "Where it lives today" list
had missed, and the test counts it cites (58 unit suites / 827 tests, 16
integration suites / 172 tests) are larger than previously recorded as a
result. No other `START.md` changed in substance.

Two folders have a `START.md` that is not a coding starting point at all,
because the idea itself isn't portal code (unchanged from previous nights):
- **Update Opal Docs Register** — an Excel/SharePoint register to build out;
  nothing to start in this repository until someone decides it should move
  into the portal.
- **Password Master Document** — a OneDrive credential document; nothing to
  start here until someone decides it should become an in-portal vault
  (which would then be CRITICAL-level work).

## 6. What changed since last audit

**Nothing.** Last audit was 2026-12-12 at commit `5bcac10`; tonight's audit
is also at `5bcac10`. Zero commits have landed on `develop` since then —
confirmed directly tonight (`git log 5bcac10..origin/develop -- backend
frontend/current` returns nothing), not inferred after the fact.

For background on what landed in the preceding weeks, see
`docs/qa/nightly/2026-12-12.md` §6 (a 14-day/237-commit summary by
subsystem) — nothing in it is "since last audit," and nothing about it has
changed since last night. The standing flag from that summary still
applies: **the Invoicing & Billing subsystem has had the large majority of
recent development activity and has no tracker feature at all** — it is
invisible to this nightly process unless someone adds a card for it.

## 7. Technical detail

**Recurring bootstrap bug — now a fourth consecutive occurrence, still not
fixed.** The scheduled task that runs this audit (not `PROMPT.md` itself)
hard-codes `git fetch origin develop` then `git checkout -B
nightly-audit-work origin/develop` before `PROMPT.md`'s Setup step 5 ("note
the last audit date") ever runs. Because this audit's own output lives only
on the never-merged `claude/nightly-audit` branch (the pull request is never
merged, per the hard limits), a fresh `develop` checkout makes
`docs/qa/nightly/` look empty every single night, and step 5 wrongly
concludes it's a first run. This happened on 2026-12-10, 11, 12, and again
tonight. Each night it has been caught and corrected before committing by
fetching `origin/claude/nightly-audit` directly and diffing commit hashes
rather than trusting the fresh checkout — including tonight, where this
session fetched and restored the real `docs/qa/nightly/` tree from that
branch before doing anything else. **This session cannot fix its own
scheduled-task bootstrap** — that prompt lives in the trigger configuration
(`trig_01S41Nn6sk6e6PBg2GhijRaa`), not in this repository, so a human needs
to either (a) change the trigger's stored bootstrap step to check out or at
least fetch `origin/claude/nightly-audit` before Setup step 5, or (b) merge
`claude/nightly-audit`'s `docs/qa/nightly/` history into `develop` so a
fresh checkout actually has it. Recommending this for a fourth time.

**Setup.** `backend/node_modules` and PostgreSQL were already in place
(verified, not started/installed by this session). Tracker snapshot pulled
via `NODE_USE_ENV_PROXY=1 SUPABASE_URL=$SUPABASE_URL node
../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — 13 features,
19 tasks.

**Verification work was split across four parallel sub-agents**, each
taking 3–4 features through the full locate → guard-check → targeted-test →
classify → compare sequence and rewriting their own `STATUS.md` files. Each
worker used its own isolated integration-test database
(`therapy_scheduler_auditA_test` through `..._auditD_test`, per
2026-12-12's recommendation) and no cross-run collisions occurred this time.

**Weekly deep run (today is Sunday UTC).** Ran `npm test` (complete unit
suite) and `DB_PASSWORD=audit npm run test:integration` (complete
integration suite) once each, as required on Sundays only:

- Unit: **260 suites passed, 1 failed, 261 total; 6,534 tests passed, 1
  failed, 12 skipped, 6,547 total.** The one failure is in
  `tests/onboarding-document-reader.test.js`, which cannot resolve the
  `@tesseract.js-data/eng` package even though it is declared in
  `package.json`/`package-lock.json`. This looks like a missing optional
  OCR-language-data package in this sandbox's `node_modules` rather than a
  code defect — it is not escalated to `broken` for the Portal Onboarding
  Workflow feature it belongs to, but a human should confirm this passes on
  a real install (it is not something this audit can install itself; `npm
  ci`/`npm install` are off-limits here).
- Integration: **108 suites passed, 1 failed, 109 total; 2,236 tests
  passed, 1 failed, 2,237 total.** The one failure is
  `tests/integration/readonly-and-hardening.itest.js`, test "D-6/D-7:
  storage failure behaviour... write failure → 5xx with NO orphaned row" —
  it `chmod`s a directory to `0o755` to simulate a storage write failure and
  expects a 5xx, but gets `201`. This sandbox's Node process runs as `root`
  (confirmed with `id`), and Unix permission bits don't restrict root, so
  the test's failure-injection technique can't actually block the write
  here. This reads as a sandbox-environment limitation, not a real app
  defect — but this audit did not have a non-root user available to confirm
  that by re-running the test as one, so it is reported plainly rather than
  waved away; a human should re-check it on CI or staging, where the
  process does not run as root.

No other complete-suite failure, and no targeted test for any of the 13
tracker features failed tonight.

**Other things noted, not escalated (carried forward from 2026-12-12,
re-checked tonight and still true):**
- Automated Reminders' tracker checklist ticks "Create minimise function on
  snapshot" as done, but no minimise control exists in
  `frontend/current/reports.js` or its modal markup — only a close button.
  Worth a person re-checking that tick.
- `backend/resource-ingestion-routes.js` and the OAuth-callback route in the
  Xero area use an inline role check rather than the usual
  `requirePermission`/`requireRole` middleware. Both are documented and
  functionally equivalent to the house pattern — noted, not flagged as
  `broken`.

**Write-back.** `scripts/nightly-audit/post-tracker.mjs` run against
`/tmp/writeback.json` covering all 13 features. Result: `post-tracker: 13
features posted, 0 already posted tonight, brief posted`.

**Open questions for the team:**
1. Should the scheduled task's bootstrap be fixed per the note above, so a
   fifth consecutive night of this doesn't happen?
2. Should Invoicing & Billing get a tracker card, given it's the busiest
   area of the codebase and currently has none?
3. Password Master Document and Update Opal Docs Register: both ready for a
   human decision on whether either becomes in-portal work (the former would
   then be CRITICAL-level, as a credential vault).
