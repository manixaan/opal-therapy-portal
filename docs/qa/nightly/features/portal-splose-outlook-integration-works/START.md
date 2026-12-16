/opal-critical

**Idea**

Portal - Splose - Outlook | Integration Works

**Why**

(not yet written in the tracker)

**Who uses it**

(not yet written in the tracker)

**What they see**

(not yet written in the tracker)

**What should happen**

(not yet written in the tracker)

**Outcome**

(not yet written in the tracker)

**Decisions**

(none recorded in the tracker)

**Where it lives today**

`backend/splose-sync-routes.js`, `sync-settings-routes.js`, the
`splose-*` sync engine files, and `outlook-oauth.js`/`outlook-embed.js`/
`outlook-push-sweep.js`. All guarded with `requireAuth` + `denyReadOnly`.
513 unit + integration tests pass across the Splose/Outlook sync surface.
Flagged as CRITICAL level because this is shared infrastructure that
moves real client/session data between three systems.

**Start here**

Connect a real Splose account and a real Outlook account on staging (not
production) and run one real two-way booking sync: create a session on
one side, confirm it appears correctly on the other, then make a change
on each side and confirm the conflict/direction rules in
`sync-preferences.js` behave as documented. The unit/integration suites
already prove the sync logic in isolation; this is the one connected,
live-account proof that is missing.

**Done means**

A logged result of a real connected two-way sync (not a mocked one), with
the existing `splose-sync-routes.test.js` family and
`splose-connection.itest.js` staying green. Evidence label should then
move from `tab-unproven` to `proven`.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138
