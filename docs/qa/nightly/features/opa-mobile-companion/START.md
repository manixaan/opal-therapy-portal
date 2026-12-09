/opal-critical

**Idea:** Opa Mobile Companion

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

**Decisions:** (none recorded)

## Where it lives today

Backend only: `backend/mobile-routes.js`, `backend/mobile-calendar.js`,
`backend/mobile-event-edit.js`, `backend/mobile-notes-owing.js`,
`backend/case-note-routes.js`, `backend/clinical-note-provider.js` (AI case-note
generation, registered in `backend/ai/ai-policy.js`, routed through
`backend/ai/ai-gateway.js`). All of it is guarded, unit- and integration-tested and
passing tonight. The mobile app's own screens are not in this repository.

## Start here

Confirm where the Opa Mobile Companion app's actual source lives (a separate repo or
project) before anything else — this backend cannot prove the on-device experience
works. Once found, walk through case noting end to end on the test device: open the
dictation icon, record a note, confirm the generated draft lands correctly against the
right client/appointment in the portal (check it via `backend/case-note-routes.js`'s
`/api/mobile/case-note-drafts`). Do the same for the calendar/travel icon. Log the
walkthrough as a real browser/device QA entry in `docs/qa/BROWSER_QA_RESULTS.md` so a
future audit can see it.

## Done means

A recorded device walkthrough (or, if the app gains an automated UI test harness, a
passing E2E spec) covering case-note dictation and the calendar view — moving this
feature from `tab-unproven` to `proven`.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
