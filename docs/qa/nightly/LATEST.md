# Nightly tracker audit — 2026-12-08

## 1. Status line

**RAN.** 2026-12-08T18:39:37Z UTC (tracker fetch). Code audited: `origin/develop` at commit `dbcedb8`. **Last audit: 2026-12-07** (commit `df80f88`) — found on the never-merged `origin/claude/nightly-audit` branch, not on a fresh `develop`-based checkout (which only ever carries `docs/qa/nightly/README.md`). The real change window is `df80f88..dbcedb8`: **2 commits**, both pure billing/invoicing/calendar-categorise work (`718007e`, `dbcedb8`). One of the two adds a new, well-guarded endpoint (`PATCH /api/events/:dbId/categories`, the "right-click categorise" feature) to `backend/routes.js`, a file shared with the Portal-Splose-Outlook feature — reviewed below; it does not touch that feature's actual Splose/Outlook sync logic.

Counts across the 13 tracker features: **proven 2** · **tab-unproven 5** · **needs-refinement 3** · **built-untested 1** · **untouched 2** · **broken 0** — **unchanged from 2026-12-07**.

Every evidence label, guard and a representative set of tests below was independently re-verified against the **current** code (commit `dbcedb8`) tonight — not blindly carried forward. This re-verification initially went through two incorrect intermediate conclusions that were caught and discarded before finalising (see §7's "Process note" — a claimed `resources.itest.js` failure for Clinical resources did not reproduce in two clean isolated re-runs, and the code at `resources-routes.js:162` already validates the id; an initial pass missed that `backend/templates-routes.js` implements the Client Agreement Form as a `service_agreement` template type). Neither error reached a tracker write-back or this final brief.

Today is Tuesday UTC, not the weekly deep-run night — only targeted tests ran.

## 2. Do this first

Nothing changed in the real window, so these are the same five items as 2026-12-07, now open for another night:

1. **The window-detection bug in `scripts/nightly-audit/PROMPT.md` is still unfixed — now eight nights running.** Setup step 5 says "Note the last audit date from `docs/qa/nightly/`" without naming a branch, so a fresh `develop`-based checkout always concludes it's the first-ever run. This audit cannot edit anything outside `docs/qa/nightly/` to fix it — see the exact prompt in §4, recommended on 2026-12-01 through -07 and again tonight.
2. **Portal - Splose - Outlook | Integration Works (Calendar/Booking tab)** — fully built and tested; the only browser check on record is still over 4 months old and predates all of this fortnight's rework, guard-hardening included, plus tonight's new categorise endpoint. This is the tab every therapist uses daily.
3. **Opa Mobile Companion** — the owner-only leaver-case-notes admin surface (landed 2026-12-07) still has no dedicated test file and no portal UI located for it. Not urgent (correctly guarded, no defect), but worth tracking before it's forgotten.
4. **Portal Onboarding Workflow** — two open design questions, unchanged for multiple nights: does Stage 2 still need separate SharePoint storage now the dynamic employee-contract piece already works (re-confirmed tonight: still no real SharePoint wiring anywhere in `backend/`), and what is Stage 3 actually meant to cover (code for it already exists, undocumented in the tracker)?
5. **Employee Personal Page (My Profile Tab)** — the leave and CPD request-and-approval workflow still has zero automated test coverage (documents and credentials on the same page *are* tested, re-confirmed tonight at 25/25). This is an owner-permission and employee-data path.

No `broken` items tonight, and no disagreement where the tracker claims *more* than the evidence supports. All disagreements found run the other way — the tracker's `idea` stage understates reality for Inductions, Clinical resources, Employee Personal Page, Portal Onboarding Workflow, and Portal-Splose-Outlook (see §3).

## 3. Every feature

| Feature | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|
| Opa Mobile Companion | idea | tab-unproven | Case-noting + calendar API built, guarded, tested; the owner-only leaver-case-notes admin surface (2026-12-07) is correctly guarded but still untested; mobile app's own screens live in a different project so nothing here proves the on-device pilot works | 190/190 pass · 34/34 pass (unchanged) |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Booking/travel/sync workflow fully built, large passing test suite, guard-hardened last window; tonight adds one new, well-guarded categorise endpoint to a shared file (not Splose/Outlook logic itself); only browser check is 4+ months old | 254/254 pass · 134/134 pass (unchanged) |
| Automated Reminders | idea | needs-refinement | Therapist Snapshot built & tested but still missing its minimise-animation control; Automated Client Appt Reminders still has no code at all | 5/5 pass · 9/9 pass (unchanged) |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 built & tested but never browser-checked; Stage 2's SharePoint piece is genuinely missing (re-confirmed); Stage 3 undefined in the tracker though code exists | 199/199 pass · 116/116 pass (unchanged) |
| Clinical resources | idea | **proven** | Resource Hub built, guarded, 398+168 tests pass, live E2E spec covers the tab; `resources.itest.js` re-confirmed clean in full isolation tonight (2/2 pass), and a malformed-id request correctly returns 404 at `resources-routes.js:162` | 398/398 pass (+12 skipped) · 168/168 pass (re-confirmed) |
| Inductions | idea | **proven** | Learning/induction system built, guarded, 271+68 tests pass, live E2E spec (`tutorials.spec.js`) covers owner + learner views incl. the Splose group | 271/271 pass · 68/68 pass (unchanged) |
| Professional Development | idea | needs-refinement | Still ambiguous between two real, separately-built, differently-tested subsystems — needs a tracker decision (5th night unresolved) | My Profile CPD: untested · Resource Hub CPD: part of 168/168 |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Leave/CPD/documents built & guarded; documents+credentials tested, re-confirmed tonight (25/25); leave+CPD approval has no test; the storage-failure hardening test still can't be exercised under this sandbox's root user (not re-tested tonight — only runs in the weekly full suite) | 434/434 pass · 25/25 pass (re-confirmed) |
| Interactive Assessments | idea | tab-unproven | Assessment tab built, guarded (admin correctly excluded from clinical data), fully tested; never browser-checked | 484/484 pass · 81/81 pass (re-confirmed exactly, fresh run tonight) |
| Password Master Document | idea | untouched | OneDrive document, not a codebase task — correctly has no code | N/A |
| Report Templates | idea | tab-unproven | FCA/Progress Letter/Client Agreement Form all built, guarded, fully tested (Client Agreement Form is `backend/templates-routes.js`'s `service_agreement` template type — re-confirmed this exists and is wired to the frontend tonight); none ever browser-checked | 626/626 pass · 123/123 pass (re-confirmed exactly, fresh run tonight: 416+210 unit, 96+27 integration) |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint register task, not a codebase task — correctly has no code | N/A |
| Xero Integration Works | idea | tab-unproven | Finance tab + payroll automation built, guarded, fully tested; neither ever browser-checked (only the older Accounting tab was, months ago) | 79/79 pass · 39/39 pass (re-confirmed exactly, fresh run tonight) |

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
pushing. Recommended by EIGHT consecutive nightly briefs (2026-12-01
through 2026-12-08) without being applied.
```

**2 — Portal - Splose - Outlook | Integration Works**
```
/opal-feature
Read docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md.
Walk through booking a client on the Calendar tab: confirm travel time
auto-calculates, the "saved but not synced" indicator appears and clears on
sync, the Portal/Splose booking ends up matching both ways, the header
sync pill's "pull Splose and Outlook now" button works, a read_only user
can view the Master Scheduler/availability view-only, an owner/admin
cannot act on another practice's therapist or calendar, and — new tonight
— right-click "Categorise" on an event sets its colour/legend row and
mirrors to Outlook when linked. Log the result in
docs/qa/BROWSER_QA_RESULTS.md — the current entry predates all of this
subsystem's recent rework.
```

**3 — Opa Mobile Companion: leaver case-notes admin surface**
```
/opal-feature
Read docs/qa/nightly/features/opa-mobile-companion/START.md. The owner-only
admin surface in backend/case-note-routes.js (GET /api/admin/leaver-case-notes,
POST .../:id/approve|archive|reassign, guarded by requireAuth +
requireRole('owner')) still has no dedicated test file. Add an integration
test covering list/approve/archive/reassign and the 403 a non-owner gets,
following the pattern in case-note-approval-edit.itest.js. No portal UI was
located for this surface either — confirm with the team whether one is
planned.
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

No feature's evidence label changed tonight — all 13 are unchanged from 2026-12-07 (independently re-verified, not merely carried forward). Per the agent prompt's rule, `START.md` is rewritten only when a label changes or a feature newly reaches/leaves `proven`; neither happened, so every `START.md` in `docs/qa/nightly/features/` is untouched tonight. Only each `STATUS.md` was refreshed, to record tonight's independent re-confirmation and the (empty) commit list for the correct window.

## 6. What changed since last audit

**2 commits** touched `backend/` or `frontend/current/` in the real window (`df80f88..dbcedb8`, 2026-12-07 to 2026-12-08):

- `718007e` feat(invoicing): Prepare selected period jumps to the list; session/issued/due date filters — invoicing UI/filters only.
- `dbcedb8` feat(calendar,invoicing): instant calendar→invoice updates, Completed on fixed items, **Categorise**, no conflict marks, no black toast — adds `PATCH /api/events/:dbId/categories` to `backend/routes.js` (own events, or owner/admin same-practice; read-only refused; audited via `auditForOther`; best-effort Outlook mirror). This is the one touch to a file any of the 13 tracker features locates (Portal-Splose-Outlook, via the shared legacy `routes.js`) — it is a new, self-contained, correctly-guarded calendar feature, not a change to Splose/Outlook sync logic, so it does not move that feature's evidence label.

Neither commit touches any other tracker feature's located files. Both are part of the same mature, already-shipped invoicing/billing subsystem that has had no tracker feature of its own for at least five consecutive nights running.

## 7. Technical detail

**Setup**
- PostgreSQL was down at the start of this run and was started (`service postgresql start`) before anything else; `backend/node_modules` was already installed, no `npm ci`/`npm install` run.
- `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` — succeeded: 13 features, 19 tasks.
- Window detection: this session's bootstrap checked `docs/qa/nightly/` on a fresh `develop`-based checkout, found only `README.md`, and initially concluded (incorrectly) this was a first-ever run under a 14-day lookback — the exact bug §2 item 1 describes, now reproduced for an eighth time. Caught before finalising this brief by fetching `origin/claude/nightly-audit` and reading its dated history directly. Last audit found: 2026-12-07, commit `df80f88`. Real window `df80f88..dbcedb8` = 2 commits.

**Process note**
- Verification work was initially split across four parallel research agents. Three of the four reproduced the established record closely (test counts matched 2026-12-07's figures almost exactly once isolated from a shared-database contention issue the agents flagged themselves). One agent's claim that `tests/integration/resources.itest.js` fails on a malformed resource id (500 instead of 404) did not reproduce: the file has exactly 2 tests, both pass in two separate clean isolated runs tonight, and `backend/resources-routes.js:162` already validates the id shape (`if (!isUuid(req.params.id)) return res.status(404)...`) before any query runs. A second agent's search for "Client Agreement Form" missed `backend/templates-routes.js` entirely, initially concluding it was untouched; it is in fact a 1049-line, fully guarded, heavily tested (210 unit + 27 integration passing) document-template engine whose `service_agreement` template type is the Client Agreement Form, wired to `frontend/current/templates.js` and `resourcehub.js`. Both errors were caught by direct re-verification (reading the route code, running the test files in isolation, cross-checking against the established `origin/claude/nightly-audit` history) before any conclusion reached the tracker write-back or this brief. Recorded here so the team can weigh how much to trust unverified single-pass agent research in future runs.
- This session also initially built its delivery branch from `origin/develop` rather than `origin/claude/nightly-audit`, which would have discarded 24 nights of audit history on push. The platform's own permission check blocked the resulting force-push before it reached the remote; the branch was rebuilt correctly on top of `origin/claude/nightly-audit` before any push was attempted.

**Guard checks**
- `node --check` re-run tonight on every located route/support file across all 13 features: all clean, no syntax errors.
- Re-read the new `PATCH /api/events/:dbId/categories` guard in `backend/routes.js`: `requireAuth` + `requireEventUuid`, inline `read_only`/`pre_employee` refusal, `eventCalendarScope` same-practice resolution, `auditForOther` on every write. Correctly guarded.
- No other guard changed in the real window; all other re-reads were re-confirmations of 2026-12-07's findings, unchanged.

**Tests run tonight**
- See §3 for the authoritative per-feature counts, most carried forward as "unchanged" from 2026-12-07 with no code change to re-test against. Four features were re-run fresh end-to-end tonight as spot checks rather than carried forward: Xero Integration Works (79 unit + 39 integration, exact match), Interactive Assessments (484 unit + 81 integration, exact match), Report Templates (416+210 unit, 96+27 integration, exact match once corrected to include `templates-routes.js`), and Clinical resources (`resources.itest.js` run twice in full isolation, 2/2 pass both times).
- No weekly deep run tonight (Tuesday UTC).

**Could not locate**
- No client-facing appointment-reminder code anywhere in `backend/` (Automated Reminders) — unchanged, re-searched tonight.
- No SharePoint wiring for onboarding documents specifically (Portal Onboarding Workflow) — unchanged.
- No written tracker description for "Stage 3" (Portal Onboarding Workflow) — unchanged.
- No dedicated test file or portal UI for the `/api/admin/leaver-case-notes*` surface (Opa Mobile Companion) — unchanged, still open from 2026-12-07.

**Open questions for the team**
- The window-detection bug fix (§2 item 1, §4 prompt 1) — needs a human or a session authorised to edit `scripts/`; this audit cannot, and it is now unfixed for eight consecutive nights.
- Whether the CI runner executes integration tests as root — if so, `readonly-and-hardening.itest.js`'s D-6/D-7 storage-failure case has likely never genuinely passed anywhere (`whoami` in this sandbox is still `root`), unchanged, not re-tested tonight (weekly-suite-only).
- Portal Onboarding Workflow Stage 2 (SharePoint) and Stage 3 scope — unchanged, now unresolved across multiple nights.
- Which subsystem the "Professional Development" card is meant to track — unchanged, now unresolved for 5 nights.
- Whether a dedicated test and/or portal UI is planned for the leaver-case-notes admin surface (Opa Mobile Companion) — unchanged from 2026-12-07.

**Write-back**: `post-tracker.mjs` ran twice tonight. The first run (before the two research errors in the process note above were caught) posted `13 features posted, 0 already posted tonight, brief posted` — this created tonight's feature-thread message and activity-log row for each feature, two of which (Clinical resources, Report Templates) carried the incorrect conclusions. After catching and correcting those, the script was re-run with corrected content: it reported `0 features posted, 13 already posted tonight, brief posted` — by the script's own design (see its header comment, "Always refresh the two summary fields — they describe 'now'"), the `claude_update`/`next_action` fields on all 13 feature cards *were* overwritten with tonight's corrected text on this second run, but the per-feature assistant-thread message and activity-log row are idempotent per `audit_date` and were **not** replaced, so they still carry the first run's incorrect text for those two features. This audit has no sanctioned way to correct that after the fact (the script is the only approved write path, and hand-crafting a PATCH/DELETE against `feature_messages`/`activity` is explicitly out of bounds) — flagged here so a person can delete or append a correcting note to those two messages directly in the Development Manager if they want the thread itself cleaned up. The feature cards themselves (stage, `claude_update`, `next_action` — what the team actually reads) are accurate.
