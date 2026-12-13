# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window: **no** — zero commits have landed on `develop`
  since the 2026-12-12 audit; tonight's audit is at the same commit (`5bcac10`)
  as last night's. This is a re-verification of unchanged code.
- Created (any code at all): yes — this is one of the most mature subsystems
  in the repo
- Matches 2026-12-12's label: **yes, unchanged**

## What this looked like in the tracker

Idea/why/who/what fields are empty; the only text is the task "Multi Calendar
Rules" asking to confirm the booking workflow, the Splose link, the Outlook
feed, travel-time calculation, the save-vs-sync indicator and the two-way
match are all actually working, then stress-test them.

## Located files

- Routes: `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`,
  `backend/splose-link-routes.js`, `backend/travel-sync-routes.js`,
  `backend/travel-routes.js`, `backend/block-review-routes.js`,
  `backend/calendar-routes.js`, outlook-embed routes in
  `backend/outlook-embed.js`.
- Core logic: `backend/splose-draft-sync.js`, `backend/splose-api.js`,
  `backend/splose-poller.js`, `backend/outlook-oauth.js`,
  `backend/outlook-push-sweep.js`, `backend/splose-credentials.js`,
  `backend/sync-preferences.js`, `backend/sync-safety.js`, `backend/sync-utils.js`.
- Frontend: Calendar tab (`frontend/current/mockup_v3.html`, banner at
  line 5280), `frontend/current/splose-sync.js`, `frontend/current/sync-settings.js`,
  `frontend/current/travel.js`.
- Tests: 58 matching unit suites (`splose-*`, `outlook-*`, `travel-*`,
  `sync-*`, `calendar-*`, `block-review-*`, excluding `xero-payroll-sync` and
  `mobile-calendar` which belong to other tracker cards) and 16 matching
  integration suites under `backend/tests/integration/`.

## Guard check (re-run tonight)

`node --check` clean on `calendar-routes.js`, `travel-sync-routes.js`,
`splose-link-routes.js`, `travel-routes.js`, `splose-sync-routes.js`,
`sync-settings-routes.js`, `block-review-routes.js`. Every located route
sits behind `requireAuth` plus a further gate: `denyReadOnly` (splose-sync,
sync-settings, block-review, travel logbook), `requireAnyPermission
('manage_own_schedule', 'manage_all_schedules')` (travel-sync), or
`requireRole(...)` (therapist list write, per-user Splose link admin, Splose
connection admin). No unguarded route found.

## Tests run tonight

All run from `backend/`, isolated integration DB `therapy_scheduler_auditD_test`
(this feature's own suffix for tonight's 4-way parallel run — no collision
with the other three workers' `auditA/B/C` databases).

- Unit: one batch run, `--testPathPatterns='(splose|outlook|travel|sync|calendar|block-review)'`
  minus `xero-payroll-sync` and `mobile-calendar` → **58 suites / 827 tests,
  all passed**.
- Integration: one batch run covering `block-review(-intake)`,
  `calendar-category-colours`, `calendar-local-first`, `event-travel-plan`,
  `events-sync`, `outlook-claim`, `outlook-delta-preserve`,
  `outlook-push-sweep`, `splose-activity-sync`, `splose-connection`,
  `splose-draft-sync`, `splose-link-ignore`, `sync-settings`,
  `travel-outlook-sync`, `travel-overrides` → **16 suites / 172 tests, all
  passed**.

(This is a targeted subset of this subsystem's test files, not the complete
suite — per the nightly rule. The complete suite runs separately tonight as
the Sunday weekly deep run.)

## Recency

Zero commits in the window — `develop` has not moved since the last audit.
Background: the most recent commits touching this subsystem before the
window closed were heavy Splose/Outlook/calendar work (sync pill, Outlook
push sweep with backoff, cancel-vs-delete, offer confirmed sessions to
Splose) — see `docs/qa/nightly/2026-12-12.md` §6 for the full list; none of
it is new since that audit.

## Disagreement

Yes — significant. Tracker stage is `idea`, but the evidence shows a mature,
heavily-guarded, heavily-tested subsystem. The gap is specifically
browser/E2E proof: `docs/qa/BROWSER_QA_RESULTS.md` is still dated
**2026-08-01** (build `188334d`) — now over **4.5 months** stale — and
predates the heaviest recent rework (cancel-vs-delete, Outlook push sweep,
the sync pill, support-activity sync). No `e2e/` spec covers
calendar/Splose/Outlook. The backend is proven; the UI as it exists today is
not.

## Open tracker tasks

- Multi Calendar Rules (todo) — all 6 checklist items unticked, though the
  evidence above shows most of what they ask to "confirm" already works at
  the API/test level; only the browser walkthrough itself is outstanding.
