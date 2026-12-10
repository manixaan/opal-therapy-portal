# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed in this change window (`5bcac10..5bcac10`, since the 2026-12-09
audit — **zero commits**, nothing has landed on `develop` overnight): no.
(A 14-day lookback over the located files turns up 149 historical commits —
by far the most-changed subsystem in the repository's recent past — but
every one of them predates last night's audit and was already accounted
for there; see "Recency" below.)
Created (any located code): yes, extensively

## Located files

Routes (all mounted in `backend/server.js`): `calendar-routes.js`,
`splose-link-routes.js`, `splose-sync-routes.js`, `sync-settings-routes.js`,
`travel-sync-routes.js`, `travel-routes.js`, `event-cancel-routes.js`
(29 Nov 2026), `event-type-routes.js` (7 Dec 2026), plus `booking-rules.js`
and `outlook-oauth.js`. Frontend: `CALENDAR TAB` (mockup_v3.html:5280),
`BOOK TAB` (:4977), `TRAVEL & FLIGHTS TAB` (:6274), `TRAVEL LOGBOOK TAB`
(:6311).

This is a large subsystem (~20 calendar-\*, ~14 travel-\*, ~9 splose-\*
test files) — this pass ran a representative sample, not every file.
Listed below as run vs. not run.

## Guard check

`splose-link-routes.js`, `splose-sync-routes.js`, `sync-settings-routes.js`
and `travel-sync-routes.js` each gate their whole path prefix with
`router.use(path, requireAuth, ...)` plus a role/permission/read-only check
(`requireRole('owner')`, `denyReadOnly`, `requireAnyPermission(...)`).
`event-cancel-routes.js` and `event-type-routes.js` use `requireAuth`
per-route plus an explicit, documented ownership-or-role check in the
handler (own calendar, or an owner/admin of the same organisation;
read-only/pre-employee refused) — the file header states this guard
explicitly. No unguarded endpoint found.

## Tests run (representative sample — not exhaustive)

Unit (`cd backend && npx jest <file>`) — **all passed**: `booking-rules`,
`travel-cascade`, `travel-parity`, `calendar-categorise`, `splose-match`,
`splose-draft-sync`, `sync-safety`, `sync-status-route`, `outlook-mirror`,
`outlook-delta-preserve`, `event-cancel`, `event-move`
→ 12 suites, 236 tests, all passed.
**Not run**: the remaining ~35+ calendar-\*/travel-\*/splose-\*/outlook-\*
unit test files exist but were not exercised this pass.

Integration (`DB_NAME=therapy_scheduler_audit_d`) — **all passed**:
`events-sync`, `event-travel-plan`, `splose-connection`, `splose-draft-sync`,
`sync-settings`, `outlook-delta-preserve`, `event-cancel`,
`event-type-in-place` → 8 suites, 84 tests, all passed.
**Not run**: `splose-link-ignore.itest.js`, `splose-activity-sync.itest.js`,
`travel-outlook-sync.itest.js`, `travel-overrides.itest.js`,
`outlook-claim.itest.js`, `outlook-push-sweep.itest.js` and others exist but
were not exercised this pass.

## Recency

The real window since the 2026-12-09 audit is zero commits (`origin/develop`
HEAD is unchanged at `5bcac10`). Widening the lookback to 14 days for
historical context turns up 149 commits touching the located files, by
theme: the **Categorise action** and instant calendar→invoice updates
(`dbcedb8` — already the newest commit the 2026-12-09 audit examined),
**Cancel vs Delete** as a separate action (`f4ca62b`, 29 Nov),
**event-type swap + early intervention in place** (`76ce07e`, 7 Dec), the
Outlook **push sweep with backoff** (`7da9717`), **travel frozen once the
day has passed** (`35fc53b`), **Master Scheduler / owner-calendar**
viewing another therapist's calendar (`3f7adc2`, `b45f6c1`), and several
`OWNERCAL-*`/`ACCOUNTS-*` fixes to cross-practice and cross-user data leaks
in the calendar/Splose routes. Every one of these predates last night's
audit (none are new tonight); they confirm the tracker's own description
of this as the most actively developed part of the portal recently, not a
claim about tonight specifically.

## Disagreement

None beyond what the tracker's own `claude_update` already says: the API
is extensively built, guarded and tested, but unverified in a browser
since the recent work landed.

## Not verified by this audit

Nothing in `docs/qa/BROWSER_QA_RESULTS.md` (dated 2026-08-01, before all
of the commits above) exercises the Categorise action, the save-vs-sync
indicator, travel-time calculation, or the two-way Splose match — flow E/F
there only cover the calendar shell and basic Splose 403 boundaries. No E2E
spec references booking, travel or Splose sync either.
