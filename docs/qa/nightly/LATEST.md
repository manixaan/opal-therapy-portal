# Nightly tracker audit — 14 December 2026

## 1. Status line

**RAN** — 2026-12-14, 18:10–18:45 UTC. Commit audited: `5bcac10` (branch
`develop`). 13 features in the tracker, all checked.

**Last audit: 2026-12-13, at the same commit (`5bcac10`).** Nothing has
landed on `develop` since then — the real change window is, again, **zero
commits**. This is the **fifth consecutive night** this has happened
(2026-12-10 through 2026-12-14), and this session hit the same recurring
bootstrap problem the four nights before it did — see §7 for what happened
tonight and the still-unapplied fix.

Today is Monday UTC, so **no** weekly deep run tonight (that runs Sunday
UTC only) — all testing below is targeted, per feature.

| proven | tab-unproven | built-untested | needs-refinement | broken | untouched |
|---|---|---|---|---|---|
| 1 | 7 | 2 | 0 | 0 | 3 |

Twelve of the thirteen evidence labels are unchanged from 2026-12-13. One
changed: **Clinical resources moved from `proven` to `tab-unproven`** —
tonight's independent re-check found the subsystem's only browser-QA record
predates, and never exercised, an October rework of its privacy-upload
flow. No guard was found missing and no targeted test for any of the 13
features failed.

## 2. Do this first

Nothing is `broken`, and no card overclaims relative to the evidence — as
on every night this week, all 13 cards still sit at the tracker's earliest
stage, "idea," even where the code is already built and tested, which
understates rather than overstates reality. So there is nothing in the
"tracker claims more than the evidence" category either. The five items
below lead with tonight's one real change, then carry forward the
standing gaps from prior nights: solid, tested backend code nobody has
actually looked at on a screen recently.

1. **Clinical resources (Resource Hub) — new tonight.** Fully built and
   passing all 566 of its own tests, but the only browser-QA record is from
   August and was never re-run after October's privacy-refusal/"Upload
   anyway" rework — so the current admin/governance screens have never
   actually been seen working. This is why the label moved off `proven`.
2. **Calendar / booking (Portal–Splose–Outlook sync).** Scheduling, travel
   time, and the two-way Splose match are built and pass 773 unit + 223
   integration tests, but the only browser check on record is dated
   2026-08-01 — now 4.5 months stale, predating this subsystem's heaviest
   recent rework.
3. **Onboarding — admin journey board.** The Letter of Offer and the
   dynamic employee contract are both built and fully tested, but the
   admin-facing journey board itself has never been checked in a browser,
   and nobody has decided what "store in SharePoint" should mean yet.
4. **Mobile Case Noting pilot.** The dictation → AI summary → save-to-portal
   backend is built, properly secured (its AI path goes through the single
   AI gateway, correctly), and fully tested, but the on-device screens live
   in a separate app this audit cannot see — someone needs to actually use
   the pilot on the test device.
5. **Clinical report overlays (FCA, Progress Letter, Client Agreement Form).**
   All three are built, guarded, and covered by 749 passing tests, but none
   has been confirmed to actually open and render for a test client.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | tab-unproven | Letter of Offer + dynamic contract + journey board built & tested; no SharePoint write-path, journey board never browser-checked | 118 unit + 59 integration, all pass |
| Automated Reminders | idea | untouched (reminders) / tab-unproven (Snapshot) | Client-reminder send never started; bundled Snapshot sub-task already built & tested | 5 unit + 9 integration, all pass |
| Professional Development | idea | built-untested | Two CPD systems; Resource Hub's tested, My Profile's owner-only approve/reject has zero test coverage | Resource Hub: 33 integration pass; My Profile CPD: none |
| Report Templates | idea | tab-unproven | FCA/Letter/Agreement Form built & tested; never opened in a browser | 626 unit + 123 integration, all pass |
| Portal–Splose–Outlook Integration | idea | tab-unproven | Scheduling/sync built & tested; only browser proof is 4.5 months stale | 773 unit + 223 integration, all pass |
| Xero Integration Works | idea | tab-unproven | Finance/payroll backend built & owner-gated & tested; dashboard & payroll screen unproven | 79 unit + 39 integration, all pass |
| Update Opal Docs Register | idea | untouched | Confirmed non-coding SharePoint/Excel task — re-checked, still nothing to locate | none applicable |
| Password Master Document | idea | untouched | Confirmed OneDrive-document task — re-checked, still nothing to locate | none applicable |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 built & tested; catalogue never opened in a browser | 399 unit + 81 integration, all pass |
| Employee Personal Page (My Profile) | idea | built-untested | Documents/credentials tested; owner-only leave/CPD approval has zero tests | 70 unit + 25 integration pass (none cover approval) |
| Inductions | idea | **proven** | Builder, AI helper, learner/Splose dashboards built, tested, E2E-proven | 271 unit + 68 integration pass; `tutorials.spec.js` |
| Clinical resources | idea | **tab-unproven** (was proven) | Resource Hub built & fully tested; Aug browser-QA record predates Oct's privacy-upload rework | 398 unit + 168 integration pass (566 total) |
| Opa Mobile Companion | idea | tab-unproven | Case-noting/calendar backend built, AI-gateway-gated & tested; on-device pilot unproven | 190 unit + 34 integration, all pass |

## 4. Prompts for the morning

**1. Clinical resources — admin/governance browser check**
```
/opal-feature
Walk through the Resource Hub's admin and ingestion screens as an owner —
upload a resource, trigger the privacy-refusal checklist and its "Upload
anyway" override, and check the recycle bin / cleanroom views. Located
files: backend/resources-routes.js, resource-hub-r2-routes.js,
resource-library-routes.js, resource-ingestion-routes.js,
resource-governance.js, resource-privacy-scan.js,
resource-privacy-reasons.js, frontend/current/resourcehub.js,
resourcelibrary.js. Log a fresh, dated entry in
docs/qa/BROWSER_QA_RESULTS.md. Done means: that entry exists, is dated this
week, and actually exercises the privacy-refusal flow.
```

**2. Calendar / booking browser check**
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

**3. Onboarding admin journey board**
```
/opal-feature
Decide what "store documents in SharePoint" should mean for Stage 2 of
Portal Onboarding Workflow (no SharePoint write-path exists in code today —
a Graph API write vs. a manual step is an open decision, not a missing line
of code), then open the admin journey board in a browser as an admin and
log a QA entry. Located files: backend/onboarding-journey-routes.js,
onboarding-pack-routes.js, frontend/current/onboarding-journey.js. Done
means: a dated docs/qa/BROWSER_QA_RESULTS.md entry for the journey board.
```

**4. Mobile Case Noting pilot**
```
/opal-critical
On the test device, dictate a case note end to end, confirm the AI summary
follows the clinical pathway, and confirm it saves into the portal. Located
backend files: backend/mobile-routes.js, case-note-routes.js,
clinical-note-provider.js (already routed through backend/ai/ai-gateway.js
only — confirmed tonight). Log the result in the browser QA file; this is
CRITICAL level because it touches clinical data and the AI gateway.
```

**5. Clinical report overlays browser check**
```
/opal-feature
Open the FCA, Progress Letter, and Client Agreement Form overlays for a test
client in a browser. Located files: backend/fca-routes.js, letter-routes.js,
templates-routes.js, frontend/current/fca.js, letter.js, templates.js. Log
the result in docs/qa/BROWSER_QA_RESULTS.md. Done means: all three overlays
have a dated entry.
```

## 5. Ideas without a start

No feature folder is new tonight — all 13 already existed from prior
nights. One `START.md` changed in substance: **clinical-resources** — not
because its underlying code changed, but because tonight's independent
re-check found a genuine problem with the previous "proven" verdict (the
browser-QA record predates and doesn't cover the Resource Hub's most recent
rework), so its starter prompt now asks for a fresh browser pass rather than
saying "nothing to do." Every other `START.md` was rewritten from an
independent re-check tonight but keeps the same substance as 2026-12-13.

Two folders have a `START.md` that is not a coding starting point at all,
unchanged from every previous night:
- **Update Opal Docs Register** — an Excel/SharePoint register to build out;
  nothing to start in this repository until someone decides it should move
  into the portal.
- **Password Master Document** — a OneDrive credential document; nothing to
  start here until someone decides it should become an in-portal vault
  (which would then be CRITICAL-level work).

## 6. What changed since last audit

**Nothing on `develop`.** Last audit was 2026-12-13 at commit `5bcac10`;
tonight's audit is also at `5bcac10`. Zero commits have landed since then —
confirmed directly tonight (`git log 5bcac10..origin/develop -- backend
frontend/current` returns nothing), not inferred after the fact. This is
the fifth consecutive zero-commit night.

The standing flag from prior nights still applies and was re-confirmed,
not re-discovered, tonight: **the Invoicing & Billing subsystem (plus
timesheets, owner-calendar/accounts, and calendar-categorise) has had the
large majority of recent development activity and has no tracker feature
at all** — it stays invisible to this nightly process unless someone adds a
card for it.

## 7. Technical detail

**This session repeated, then caught, the same recurring bootstrap bug
documented in every brief since 2026-12-10.** The scheduled task's own
bootstrap step (not `PROMPT.md`) does `git fetch origin develop` then
`git checkout -B nightly-audit-work origin/develop` before `PROMPT.md`'s
Setup step 5 ever runs. Because this audit's output lives only on the
never-merged `claude/nightly-audit` branch, a fresh `develop` checkout makes
`docs/qa/nightly/` look empty and step 5 wrongly concludes it's a first run
with a 14-day window. This session made exactly that mistake — it pulled
the tracker snapshot, dispatched six parallel verification sub-agents under
a wrong "first run, 14-day window" framing, and nearly force-pushed a new
`claude/nightly-audit` branch built only on top of `develop`, which would
have **destroyed 29 nights of audit history** (2026-11-15 through
2026-12-13). The force-push was rejected by git itself ("stale info")
before anything was lost. Recovery: fetched `origin/claude/nightly-audit`,
confirmed the real last-audit date and commit, sent a correction to all six
in-flight sub-agents (each independently re-verified the correction against
primary sources before acting on it — a good sign, not blind compliance),
then rebuilt the branch correctly: staged tonight's fresh files, merged in
the real `origin/claude/nightly-audit` history, and resolved the resulting
add/add conflicts (every one of tonight's 11 touched feature files) by
keeping tonight's independently re-derived content over last night's. No
history was lost. **Recommending, for a fifth time: a human should either
(a) change the scheduled task's stored bootstrap to fetch
`origin/claude/nightly-audit` before Setup step 5, or (b) merge that
branch's `docs/qa/nightly/` history into `develop`** so a fresh checkout
has it and this stops recurring.

**One verification sub-agent stalled on an unrelated tool-permission
prompt.** The sub-agent covering Portal Onboarding Workflow and Employee
Personal Page attempted to call the Artifact tool near the end of its run
(not asked to, and not useful for this task — its only deliverables are
plain files and a text report). That tool requires interactive approval,
which nobody can give in an unattended run, so it hung. It was redirected by
message to stop and report in plain text instead; it had already written
correct `STATUS.md`/`START.md` content for both features (including a
self-caught correction to its own first-pass misreading of
`onboarding-contract-docx.js`), so nothing was lost — one stale sentence
about the audit window in `employee-personal-page-my-profile-tab/STATUS.md`
was fixed by hand once the sub-agent didn't get there itself.

**Setup.** `backend/node_modules` was already present; PostgreSQL was
**down** and had to be started (`service postgresql start`) — unlike recent
nights, this was not already running. Tracker snapshot pulled via
`NODE_USE_ENV_PROXY=1 SUPABASE_URL=$SUPABASE_URL node
../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — 13 features,
19 tasks.

**Verification work was split across six parallel sub-agents** (plus the
two no-code features handled directly), each taking one or two features
through the full locate → guard-check → targeted-test → classify → compare
sequence and writing their own `STATUS.md`/`START.md`. Each used its own
isolated integration-test database (`therapy_scheduler_audit_a_test`
through `..._audit_f_test`); no cross-run collisions occurred.

No complete-suite run tonight (Monday UTC — the weekly deep run is Sunday
only). No targeted test for any of the 13 tracker features failed.

**Other things noted, not escalated (carried forward from prior nights,
not independently re-checked tonight since the underlying code didn't
change):**
- Automated Reminders' tracker checklist ticks "Create minimise function on
  snapshot" as done, but no minimise control exists in
  `frontend/current/reports.js` or its modal markup.
- `backend/profile-routes.js`'s leave/CPD/credential approval routes use an
  inline `canApprove(user)` owner-only check rather than
  `requirePermission`/`requireRole` middleware — real enforcement (a
  non-owner gets 403), just not the house pattern in
  `.claude/rules/backend-api.md`. Worth a human decision on whether to
  migrate it to a named permission.
- `backend/resource-ingestion-routes.js` and the OAuth-callback route in the
  Xero area use the same inline-role-check pattern.

**Write-back.** `scripts/nightly-audit/post-tracker.mjs` run against
`/tmp/writeback.json` covering all 13 features. Result: `post-tracker: 13
features posted, 0 already posted tonight, brief posted`.

**Open questions for the team:**
1. Should the scheduled task's bootstrap be fixed per the note above, so a
   sixth consecutive night of this (and the much bigger near-miss tonight)
   doesn't happen again?
2. Should Invoicing & Billing get a tracker card, given it's the busiest
   area of the codebase and currently has none?
3. Clinical resources: worth prioritising a browser pass on the
   admin/governance screens soon, given the subsystem quietly lost its
   "proven" status and nobody has actually seen October's rework working.
4. Password Master Document and Update Opal Docs Register: both still ready
   for a human decision on whether either becomes in-portal work (the
   former would then be CRITICAL-level, as a credential vault).
