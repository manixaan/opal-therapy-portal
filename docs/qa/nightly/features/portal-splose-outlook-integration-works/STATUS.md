# Portal - Splose - Outlook | Integration Works

Tracker stage: idea · Tracker environment: none
Evidence label: **needs-refinement**
Addressed since last audit (2026-11-28, commit `d8c861c`): **yes** — 8 new commits tonight
Created (any located code): yes

## Located files

`backend/calendar-routes.js`, `backend/travel-routes.js`, `backend/travel-sync-routes.js`
(Outlook mirroring of travel legs, migration 073), `backend/travel-outlook-sync.js`,
`backend/travel-feasibility.js`, `backend/travel-cascade.js`, `backend/splose-sync-routes.js`,
`backend/splose-link-routes.js`, `backend/splose-poller.js`, `backend/splose-api.js`,
`backend/splose-match.js`, `backend/splose-credentials.js`, `backend/outlook-oauth.js`,
`backend/outlook-embed.js`. New tonight: `backend/event-cancel-routes.js` +
`backend/event-cancel.js` (Cancel vs Delete), `frontend/current/session-cancel.js`. Frontend:
`============ CALENDAR TAB ============` (`mockup_v3.html:5231`); Outlook/Sync UI is an
icon-bar + sync popup inside the same shell, not a separate tab.

## Guard check

All guarded. `travel-sync-routes.js`, `splose-sync-routes.js`, `splose-link-routes.js` and
`calendar-routes.js` each apply `requireAuth` plus `requirePermission`/`requireRole` or an
explicit self-scoped-by-design header comment. **New tonight:** `event-cancel-routes.js`
applies `requireAuth` on both `POST /api/events/:dbId/cancel` and `/reinstate`, then
`loadEvent()` scopes to the event's own owner or an owner/admin in the same organisation
(matching the existing series-routes pattern), and `denyReadOnly()` explicitly 403s
`read_only`/`pre_employee` roles before any mutation. Verified directly by reading
`event-cancel-routes.js` end to end tonight — no unguarded endpoint found anywhere in this
card.

## Tonight's change — Cancel vs Delete (commits `f4ca62b`, `7666729`, `da4362f`, `66c5065`,
`282dcee`, `f660c40`, `5c4bb0d`)
A cancelled session now stays on the calendar (greyed, two-finger click for its menu) instead
of being deleted. It carries `events.status = 'cancelled'` plus a `custom_metadata
.cancellation` record (who/when/notice/reason/charge/travel/note), queues a cancel to Splose
on the same queue Delete uses, and renames the Outlook event "Cancelled: …" without the delta
importer ever overwriting that title back. The commit message itself flags the risk
plainly: "touches invoicing eligibility, the Splose queue and the Outlook import... Not
checked in a browser: no dev server for this worktree." That gap is real and is reflected
below — this audit did not start a dev server either, for the same hard-limit reasons as
every prior night.

Also tonight, unrelated style/bug fixes on the same subsystem: travel-leg stripe styling
(`f660c40`), the event panel footer wrapping once Cancel was added (`400eee8`), and "Make
online" now also firing for sessions carrying `clientId` not just `patientId` (`5c4bb0d`).

## Tests

- Unit (53 files now: the 52 from before plus `event-cancel.test.js`, new tonight): **53/53
  suites passed.** Specifically re-ran tonight: `event-cancel.test.js`,
  `outlook-delta-preserve.test.js` (updated to pin the cancelled-session title exception),
  `calendar-visual-system.test.js` and `smart-booking-route.test.js` (both updated for the new
  solid-stripe travel-leg styling) — **all pass, 0 failures.**
- Integration (11 files now: the 10 from before plus `event-cancel.itest.js`, new tonight):
  `event-cancel.itest.js` pins — a cancel keeps the session (status `cancelled`, not deleted),
  `GET /api/events` still returns it, an Outlook echo of "Cancelled: …" never overwrites the
  title, a second cancel is 409, reinstate restores it, another person's event 404s, and
  read-only gets 403. **All pass.**
- *Reconfirmed via tonight's weekly full-suite run (Sunday UTC):* `npm test` and
  `npm run test:integration` both ran every file in this card clean — no regression.
- Browser/E2E: unchanged from prior nights — `e2e/tests/portal.spec.js` covers Splose
  data-scoping and the Outlook not-connected state; `docs/qa/BROWSER_QA_RESULTS.md` rows D and
  E are from 2026-08-01 and predate all of tonight's and recent nights' calendar/travel/sync
  work, so they prove the shell renders, not that Cancel/Reinstate or "Multi Calendar Rules"
  have been walked by a human.
- The known open defect from that same browser QA (`GET /api/outlook/categories` 500s with no
  Outlook connection, Medium severity) is still unresolved as far as this audit can see.
- `node --check`: OK on every located file including `event-cancel-routes.js` and
  `event-cancel.js`.

## Open tasks (from tracker)

- Multi Calendar Rules — todo. A human checklist: confirm each workflow rule, the
  saved-but-not-synced indicator, travel-time accuracy, the two-way Portal/Splose match, decide
  what Outlook should show, and stress-test with real examples. This is explicitly designed as
  a confirm-it's-working exercise, not a build task — but it has never been walked end to end.
  Tonight's new Cancel/Reinstate capability is now part of what that human walkthrough should
  cover and currently doesn't.

## Commits since last audit (2026-11-28, commit d8c861c)

8 commits touch this card tonight: `f4ca62b`/`7666729` (Cancel a session feature + merge),
`da4362f` (Outlook title-guard test update), `66c5065`/`282dcee` (travel-leg stripe test
updates), `f660c40` (travel-leg stripe styling), `5c4bb0d` (online-session fix for clientId),
`400eee8` (event panel footer wrap). (The remaining 7 commits in tonight's 15-commit window are
invoicing/Xero work — see Xero Integration Works.)

## Disagreement

None on the tracker stage. Worth flagging directly to the team, same as every prior night: the
"Multi Calendar Rules" checklist asks for things automated tests already exercise individually
— and now also for a genuinely new, well-tested but browser-unverified capability (Cancel vs
Delete) that didn't exist when that checklist was written. The gap remains a *human*
confirmation pass, not missing code.
