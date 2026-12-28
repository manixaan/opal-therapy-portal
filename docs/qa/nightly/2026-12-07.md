# Nightly tracker audit — 2026-12-07

## 1. Status line

**RAN.** 2026-12-07T18:11:14Z UTC (tracker fetch). Code audited: `origin/develop` at commit `df80f88`. **Last audit: 2026-12-06** (commit `9e4a09b`) — found on the never-merged `origin/claude/nightly-audit` branch, not on a fresh `develop`-based checkout (which only ever carries `docs/qa/nightly/README.md`). The real change window is `9e4a09b..df80f88`: **133 commits**, almost all invoicing/billing/timesheets/calendar/owner-cal work. Thirteen of the 133 touch two tracker features' located files — see §6.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 5** · **needs-refinement 3** · **built-untested 1** · **untouched 2** · **broken 0** — unchanged from 2026-12-06.

Every evidence label, guard and test count below was independently re-verified against the **current** code (commit `df80f88`) tonight — not carried forward from the prior brief. Two features (Portal - Splose - Outlook | Integration Works, Opa Mobile Companion) had real commits land in their located files this window; both were re-checked in full (guards re-read, tests re-run) and both keep the same evidence label, with no regression found.

Today is Monday UTC, not the weekly deep-run night — only targeted tests ran, consistent with the testing policy.

## 2. Do this first

1. **The window-detection bug in `scripts/nightly-audit/PROMPT.md` is still unfixed — now seven nights running.** Setup step 5 says "Note the last audit date from `docs/qa/nightly/`" without naming a branch, so a fresh `develop`-based checkout always concludes it's the first-ever run. This audit cannot edit anything outside `docs/qa/nightly/` to fix it — see the exact prompt in §4, recommended on 2026-12-02 through -06 and again tonight.
2. **Portal - Splose - Outlook | Integration Works (Calendar/Booking tab)** — fully built and tested, now also hardened this window against cross-practice/cross-therapist access (nine commits: Master Scheduler access, owner/therapist profile isolation, a Splose `?userId=` practice check, DB-error-text leakage fix, Splose support-activity records, frozen travel). The only browser check on record is still over 4 months old and now predates all of this subsystem's recent rework, guard-hardening included. This is the tab every therapist uses daily.
3. **Opa Mobile Companion** — a new owner-only admin surface landed tonight's window (`/api/admin/leaver-case-notes*`, correctly guarded with `requireAuth` + `requireRole('owner')`) letting an owner approve, reassign or archive a departed therapist's unreviewed case-note drafts. It has no dedicated test file yet and no portal UI located for it. Not urgent (correctly guarded, no defect), but worth tracking before it's forgotten.
4. **Portal Onboarding Workflow** — two open design questions, unchanged for multiple nights: does Stage 2 still need separate SharePoint storage now the dynamic employee-contract piece already works (re-confirmed tonight: still no real SharePoint wiring anywhere in `backend/`), and what is Stage 3 actually meant to cover (code for it already exists, undocumented in the tracker)?
5. **Employee Personal Page (My Profile Tab)** — the leave and CPD request-and-approval workflow still has zero automated test coverage (documents and credentials on the same page *are* tested). This is an owner-permission and employee-data path.

No `broken` items tonight, and no disagreement where the tracker claims *more* than the evidence supports. All disagreements found run the other way — the tracker's `idea` stage understates reality for Inductions, Clinical resources, Employee Personal Page, Portal Onboarding Workflow, and Portal-Splose-Outlook (see §3).

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting + calendar API built, guarded, tested; a new owner-only leaver-case-notes admin surface landed this window, correctly guarded but untested; mobile app's own screens live in a different project so nothing here proves the on-device pilot works | 190/190 pass · 34/34 pass |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, large passing test suite, now also guard-hardened this window (cross-practice/cross-therapist access); only browser check is 4+ months old, predates all recent rework | 254/254 pass · 134/134 pass |
| Automated Reminders | idea | needs-refinement | Therapist Snapshot built & tested but still missing its minimise-animation control; Automated Client Appt Reminders still has no code at all | 5/5 pass · 9/9 pass |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 built & tested but never browser-checked; Stage 2's SharePoint piece is genuinely missing (re-confirmed); Stage 3 undefined in the tracker though code exists | 199/199 pass · 116/116 pass |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, live E2E spec covers the tab | 398/398 pass (+12 skipped) · 168/168 pass |
| Inductions | idea | **proven** | Learning/induction system built, guarded, 271+68 tests pass, live E2E spec (`tutorials.spec.js`) covers owner + learner views incl. the Splose group | 271/271 pass · 68/68 pass |
| Professional Development | idea | needs-refinement | Still ambiguous between two real, separately-built, differently-tested subsystems — needs a tracker decision (4th night unresolved) | My Profile CPD: untested · Resource Hub CPD: part of 168/168 |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD/documents built & guarded; documents+credentials tested (25/25); leave+CPD approval has no test; the storage-failure hardening test still can't be exercised under this sandbox's root user (not re-tested tonight — only runs in the weekly full suite) | 434/434 pass · 25/25 pass |
| Interactive Assessments | idea | tab-unproven | Assessment tab built, guarded (admin correctly excluded from clinical data), fully tested; never browser-checked | 484/484 pass · 81/81 pass |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA/Progress Letter/Client Agreement Form all built, guarded, fully tested; none ever browser-checked | 626/626 pass · 123/123 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Finance tab + payroll automation built, guarded, fully tested; neither ever browser-checked (only the older Accounting tab was, months ago) | 79/79 pass · 39/39 pass |

## 4. Prompts for the morning

**1 — fix the window-detection bug (no Opal skill — this is the audit tooling, not the portal):**
```
Edit scripts/nightly-audit/PROMPT.md Setup step 5. It currently says
"Note the last audit date from docs/qa/nightly/ (newest YYYY-MM-DD.md)"
without naming a branch. A fresh develop-based checkout never has any
dated briefs there (they only ever live on origin/claude/nightly-audit,
since that branch's PRs are never merged), so every night concludes it's
the first-ever run under a wrong 14-day lookback unless the mistake is
caught by hand. Change step 5 to explicitly fetch origin/claude/nightly-audit
and check ITS docs/qa/nightly/ for the newest dated brief, and change the
Deliver section's `git checkout -B claude/nightly-audit` so it builds from
origin/claude/nightly-audit (fetch + checkout + commit on top), never from
develop, which silently discards prior audit history unless caught before
pushing. Recommended by SEVEN consecutive nightly briefs (2026-12-01
through 2026-12-07) without being applied.
```

**2 — Portal - Splose - Outlook | Integration Works**
```
/opal-feature
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Walk through booking a client on the Calendar tab: confirm travel time
auto-calculates, the "saved but not synced" indicator appears and clears on
sync, the Portal/Splose booking ends up matching both ways, the header
sync pill's "pull Splose and Outlook now" button works, and — new this
window — a read_only user can view the Master Scheduler/availability
view-only, and an owner/admin cannot act on another practice's therapist
or calendar. Log the result in docs/qa/BROWSER_QA_RESULTS.md — the current
entry predates all of this subsystem's recent rework.
```

**3 — Opa Mobile Companion: leaver case-notes admin surface**
```
/opal-feature
Read docs/qa/nightly/features/opa-mobile-companion/START.md. A new
owner-only admin surface landed in backend/case-note-routes.js this window:
GET /api/admin/leaver-case-notes, and POST .../:id/approve|archive|reassign
(guarded by requireAuth + requireRole('owner'), confirmed). Add an
integration test covering list/approve/archive/reassign and the 403 a
non-owner gets, following the pattern in case-note-approval-edit.itest.js.
No portal UI was located for this surface either — confirm with the team
whether one is planned.
```

**4 — Portal Onboarding Workflow**
```
/opal-critical
Read docs/qa/nightly/features/portal-onboarding-workflow/START.md.
Decide with the team whether Stage 2 still needs separate SharePoint storage
now that the dynamic employee-contract piece (backend/onboarding-contract-docx.js)
already reads the Letter of Offer and fills in remuneration etc., and write
down what Stage 3 is meant to cover (backend/onboarding-journey.js already
has a working but undocumented concept for it). This is a decision task, not
a bug fix — no code change needed first.
```

**5 — Employee Personal Page (My Profile Tab)**
```
/opal-critical
Read docs/qa/nightly/features/employee-personal-page-my-profile-tab/START.md.
Add an integration test in backend/tests/integration/ (follow the pattern in
documents.itest.js) covering: a therapist submits a leave request, a
non-owner gets 403 on approve, the owner approves it, and the status
updates. Repeat for CPD — both share backend/profile-routes.js's
canApprove() gate.
```

## 5. Ideas without a start

No feature's evidence label changed tonight — all 13 are unchanged from 2026-12-06 (independently re-verified, not merely carried forward), including the two features with real commits in their located files this window (Portal-Splose-Outlook, Opa Mobile Companion), both of which stayed `tab-unproven` after re-verification. Per the agent prompt's rule, `START.md` is rewritten only when a label changes or a feature newly reaches/leaves `proven`; neither happened, so every `START.md` in `docs/qa/nightly/features/` is untouched tonight. Only each `STATUS.md` was refreshed, to record tonight's independent re-confirmation, the correct change window, and the commits that actually touched the two affected features.

## 6. What changed since last audit

**133 commits** touched `backend/` or `frontend/current/` in the real window (`9e4a09b..df80f88`, 2026-12-06 to 2026-12-07) — overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work (invoicing is a mature, already-shipped subsystem, not one of the 13 tracker "idea" cards):

- The great majority (120+ commits) are invoicing/billing add-on fixes and features: early-intervention-by-age pricing and UI, "Invoicing starts from" cutoff dates, travel freezing once a day has passed, online-session no-travel rule, Splose support-activity records, event-panel/swap-type consistency, MMM day-zone rules, split-screen/draft-undo/dismiss-guard polish, contractor timesheets, and the G1–G4 test-and-fix rounds merging two development lines (`main` and `invoicing-addons`) together, plus several `chore(migrations)` renumbering commits resolving the resulting migration-number conflicts (119 migrations now apply cleanly, re-confirmed tonight).
- `3f7adc2`, `b45f6c1` — **OWNERCAL**: Master Scheduler can open another therapist's event; read_only can view the master calendar/availability, view-only. Touches `calendar-routes.js` (Portal-Splose-Outlook feature).
- `7591783`, `6b05ad3`, `7dff44f`, `a2e8e22` — **ACCOUNTS/OWNERCAL hardening**: an owner cannot read/edit another practice's therapist profile; a therapist cannot re-point her own Splose practitioner through the profile route; calendar/therapist routes never leak raw DB error text; an owner/admin `?userId=` must be in their own practice. Touches `calendar-routes.js`, `splose-sync-routes.js` (Portal-Splose-Outlook feature).
- `37c1211`, `59e2afa` — **ACCOUNTS**: owner approves, reassigns or archives a leaver's unreviewed case notes; an approved note is final unless edited, a second review is refused 409. Touches `case-note-routes.js` (Opa Mobile Companion feature) — new admin surface, see §2.
- `c1eaa12`, `ff735c7` — online sessions are never travel stops, on the calendar, the phone, or the invoice. Touches `mobile-calendar.js`, `mobile-routes.js` (Opa Mobile Companion feature).

No subsystem changed that has no tracker feature at all (invoicing/billing already has none, as in every prior night).

## 7. Technical detail

**Setup**
- `git fetch origin develop` + `git checkout -B nightly-audit-work origin/develop` — clean working tree, no conflicts.
- `ls backend/node_modules/.bin/jest` — present. `service postgresql status` — already `online`. No `npm ci`/`npm install` run.
- `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — succeeded: 13 features, 19 tasks.
- Window detection: `git fetch origin claude/nightly-audit` and inspected its `docs/qa/nightly/` directly rather than trusting a fresh checkout's own (empty) history — per the §4 prompt 1 fix, applied manually again tonight. Last audit found: 2026-12-06, commit `9e4a09b`. Real window `9e4a09b..df80f88` = 133 commits touching `backend/`/`frontend/current/`.

**Guard checks**
- `node --check` run tonight on all 34 located route/support files across all 13 features: all clean, no syntax errors.
- `grep -l 'TODO\|FIXME'` run tonight on the same 34 files: no matches.
- Re-read every guard middleware (`router.use(...)` + per-route `requireAuth`/`requireRole`/`requirePermission`/`requireClinicalRead`/`requireClinicalWrite`/inline checks) for all 13 features: unchanged from 2026-12-06, no unguarded endpoint found. The new `/api/admin/leaver-case-notes*` surface in `case-note-routes.js` is correctly guarded (`requireAuth` + `requireRole('owner')` at line 64).

**Tests run tonight, per-feature (targeted, never a complete-suite command — today is Monday UTC, not the Sunday deep-run night)**
- See §3's table for the authoritative per-feature counts. Run in five sequential unit batches and four sequential integration batches (all against `DB_NAME=therapy_scheduler_audit`, one Postgres instance, run one at a time to avoid corrupting a shared integration database — per `.claude/rules/tests.md`'s concurrency warning). Summed across those batches (with `splose-credentials.test.js` counted once, shared between two batches): **~2,946 unit tests passed, 12 skipped, 0 failed**; **797 integration tests passed, 0 failed**, across all 13 features' located test files.
- No flakes encountered tonight (2026-12-06's `fca-wizard-behaviour.test.js` debounce-timing flake and `splose-draft-sync.itest.js` timing flake did not reproduce; both passed cleanly on the first run).

**Could not locate**
- No client-facing appointment-reminder code anywhere in `backend/` (Automated Reminders) — unchanged, re-searched tonight.
- No SharePoint wiring for onboarding documents specifically (Portal Onboarding Workflow) — unchanged, re-searched tonight (`grep -rli sharepoint backend/*.js` now also matches `outlook-embed.js`, but only as a CSP allow-list entry for Outlook's own embedded SharePoint content — not a real integration).
- No written tracker description for "Stage 3" (Portal Onboarding Workflow), though `onboarding-journey.js` already has a working, undocumented concept for it — unchanged.
- No dedicated test file or portal UI for the new `/api/admin/leaver-case-notes*` surface (Opa Mobile Companion) — new tonight, see §2.

**Open questions for the team**
- The window-detection bug fix (§2 item 1, §4 prompt 1) — needs a human or a session authorised to edit `scripts/`; this audit cannot, and it is now unfixed for seven consecutive nights.
- Whether the CI runner executes integration tests as root — if so, `readonly-and-hardening.itest.js`'s D-6/D-7 storage-failure case has likely never genuinely passed anywhere, only appeared to (raised 2026-12-06; not re-tested tonight since it only runs under the weekly full suite, which did not run tonight — `whoami` in this sandbox is still `root`).
- Portal Onboarding Workflow Stage 2 (SharePoint) and Stage 3 scope — unchanged, now unresolved across multiple nights.
- Which subsystem the "Professional Development" card is meant to track — unchanged, now unresolved for 4 nights.
- Whether `@tesseract.js-data/eng` should be added to this environment's setup script so the OCR document-reader test can run on future nights — unchanged, not re-tested tonight (weekly-suite-only).
- Whether a dedicated test and/or portal UI is planned for the new leaver-case-notes admin surface (Opa Mobile Companion) — new tonight.
- The `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->` banner at `mockup_v3.html:5520` is still misplaced (unchanged since 2026-12-04), and the `<!-- ============ CALENDAR TAB ============ -->` banner at `mockup_v3.html:5278` is now printed twice in a row (new tonight, cosmetic, not a code defect) — both break the repo's own "grep the TAB banners to navigate" convention (`.claude/rules/frontend.md`).

**Write-back**: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` ran from `backend/` after this brief was finalised — result: `post-tracker: 13 features posted, 0 already posted tonight, brief posted`.
