# Portal - Splose - Outlook | Integration Works

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (correction — see below; an earlier
  draft of this file tonight said `proven` with a caveat; on reflection the
  caveat is big enough that it isn't `proven`)
- Addressed this window (since last audit, 2026-12-14): no — see the main
  brief; the 16 commits cited below are all older than 2026-12-09 and were
  already counted in prior nights' audits
- Created (any code located): yes

## Located files

- `backend/splose-sync-routes.js`, `sync-settings-routes.js`,
  `splose-api.js`, `splose-draft-sync.js`, `splose-activity-sync.js`,
  `splose-link-routes.js` — `requireAuth` + `denyReadOnly` /
  `requireDraftSync` / `resolveSyncTarget`
- `backend/calendar-routes.js` — `requireAuth` + per-route `requireRole`
- `backend/travel-sync-routes.js`, `travel-routes.js` — `requireAuth` +
  `requireAnyPermission('manage_own_schedule','manage_all_schedules')` /
  `denyReadOnly`
- `backend/graph-mail.js`, `outlook-oauth.js`
- `frontend/current/splose-sync.js/.css`, `calendar-categorise.js/.css`,
  `travel.js`, `travel-adjust.js/.css`; CALENDAR TAB, TRAVEL & FLIGHTS TAB
  banners

## Tests

- Unit (17 suites, 233 tests, all pass)
- Integration (13 suites, 122 tests, all pass)

## Why this is tab-unproven, not proven

Every guard and render-path test passes, but the **only** browser evidence
on record (`docs/qa/BROWSER_QA_RESULTS.md` rows C, D, E, F, J, dated
2026-08-01) explicitly confirms the **not-connected, guarded** state —
"no Xero connection attempted, no write action exercised" (same caveat
pattern as the Xero feature), "no mailbox connected (per instruction)".
That evidence is now over 4 months old and predates this subsystem's
heaviest recent rework (see the 16-commit history, dominated by travel/
online-block and invoicing-adjacent fixes). **Nobody has ever run the one
thing the tracker's own "Multi Calendar Rules" task asks for: a live,
two-way, real-world sync stress test.** This matches the finding
independently reached the night before (2026-12-14) — re-verified tonight.

## Open tasks from the tracker

- Multi Calendar Rules — todo: "confirms the booking workflow... bookings,
  travel time, save-vs-sync marker, two-way match, stress test with
  real-world examples."

## Disagreement

Tracker says idea/todo; evidence shows a mature, heavily tested subsystem
— but the specific verification the task asks for (real-world two-way
sync stress test) is the one thing genuinely missing, and the existing
browser QA is stale relative to the subsystem's own recent history.
