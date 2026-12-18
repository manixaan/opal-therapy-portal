/opal-feature

**Idea**: Opa Mobile Companion

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "Case Noting"
- "Calendar View"

## Where it lives today
`backend/mobile-routes.js` (calendar/today/move/details, self-scoped by
design) and `backend/case-note-routes.js` (voice-to-case-note drafts).
Both guarded and unit-tested. The mobile client itself is a separate app
outside this repository.

## Start here
There is nothing to build here from the evidence tonight — the API side
is guarded and tested. The only way to move this card forward is the
tracker's own next_action: walk through Case Noting and Calendar View on
the actual Opa Mobile test device and log what happened, including any
API error the device surfaces (which would point back to a specific
route in `mobile-routes.js` or `case-note-routes.js` to fix).

## Done means
A dated device-walkthrough entry in `docs/qa/BROWSER_QA_RESULTS.md` (or
wherever the team logs mobile QA) showing both flows completed on the real
device. That moves this feature from `tab-unproven` to `proven`.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
