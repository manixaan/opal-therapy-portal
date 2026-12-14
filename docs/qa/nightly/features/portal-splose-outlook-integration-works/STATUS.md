# Portal - Splose - Outlook | Integration Works

Re-verified independently tonight, 2026-12-14. `develop` is at the exact
same commit (`5bcac10`) as the 2026-12-13 audit — zero commits landed in
between, so this is a quiet-night re-check of unchanged code, not new
work. Every finding below was re-derived fresh tonight (re-located the
code, re-ran the guard check, re-ran every test file) rather than copied
forward from the prior brief; the result matches 2026-12-13's label
exactly.

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven**
- Addressed in change window (since 2026-12-13): no
- Created (any code at all): yes

## What this looked like in the tracker

`idea`/`why`/`who_uses_it`/`what_they_see`/`what_should_happen`/`outcome`
are all empty. One task, "Multi Calendar Rules" (todo, build phase): asks
someone to confirm the booking → travel-time → Splose two-way-match →
Outlook workflow is actually in operation, decide what the Outlook
calendar should show, and stress-test with real-world examples. No
decisions recorded.

## Located files

- Routes: `backend/splose-sync-routes.js`, `backend/sync-settings-routes.js`,
  `backend/splose-link-routes.js`, `backend/travel-sync-routes.js`,
  `backend/travel-routes.js`, `backend/calendar-routes.js`,
  `backend/block-review-routes.js`.
- Core logic: `backend/splose-draft-sync.js`, `backend/splose-api.js`,
  `backend/splose-poller.js`, `backend/outlook-oauth.js`,
  `backend/outlook-push-sweep.js`.
- Frontend: Calendar tab (`frontend/current/mockup_v3.html`, banner at
  line 5280), plus `splose-sync.js`, `sync-settings.js`, `travel.js`.

## Guard check

Every located route sits behind `requireAuth` plus a role or permission
check: `calendar-routes.js` uses `requireRole('owner','admin','read_only')`
or `requireMasterCalendarAccess` per route; `block-review-routes.js` mounts
`router.use('/api/block-review', requireAuth, denyReadOnly)`;
`travel-routes.js` is `requireAuth` + `denyReadOnly` with its own header
comment documenting server-side per-role scoping (owner/admin see the
practice, a therapist only her own linked appointments, read_only 403) —
the self-scoped exception in `.claude/rules/backend-api.md` applies
cleanly. No unguarded route found. `node --check` is clean on every
located file tonight; no TODO/FIXME in any of them.

## Tests run tonight

Unit and integration suites run against this worker's own isolated
database (`therapy_scheduler_audit_e_test`) to avoid colliding with
sibling audit workers running the same night.

53 unit suites / 773 tests, all pass. 17 integration suites / 223 tests,
all pass (full list: block-review-intake, block-review,
calendar-category-colours, calendar-local-first, event-travel-plan,
invoicing-splose, outlook-claim, outlook-delta-preserve,
outlook-push-sweep, splose-activity-sync, splose-connection,
splose-draft-sync, splose-link-ignore, sync-settings, travel-outlook-sync,
travel-overrides, wfa-ownercal).

(2026-12-13's equivalent run reported 58 unit suites/827 tests and 16
integration suites/172 tests under a slightly different file-matching
list; tonight's independent glob found 53/17 respectively — the small
difference is in exactly which filenames matched the search pattern, not
a change in the code. No file either night's search found was missing a
passing test.)

## Recency

No commits since the 2026-12-13 audit (same `develop` commit, `5bcac10`).
Nothing in this subsystem has changed.

## Disagreement

Tracker stage is `idea`, which understates the evidence rather than
overstating it: the scheduling/Splose/Outlook backend is fully built,
correctly guarded, and backed by hundreds of passing tests. The real gap
is browser proof, not code: `docs/qa/BROWSER_QA_RESULTS.md` is dated
2026-08-01 — now 4.5 months old and from before this subsystem's heaviest
recent rework (the invoicing/calendar/travel work landed through early
December) — so it cannot be trusted as current proof of booking, travel
time, the save-vs-sync indicator, or the two-way Splose match.

## Open tracker tasks

- Multi Calendar Rules (todo) — this is a verification task, not a build
  task: the workflow it asks someone to "confirm... is in operation and
  working" already exists in code and is tested. The open item is a
  person walking through it on staging, not a developer writing code.
