/opal-critical

**Idea**
Opa Mobile Companion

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
(not yet written in the tracker)

**Task: Case Noting (todo)**
"The case noting tool already exists as a pilot in the mobile app. It lets
staff dictate notes, then uses AI to follow a strict clinical pathway for
sensitive information. This task is about testing and verifying that pilot
works — no manual listing or note-taking, just testing. Reuse the current
pilot and mobile icons already on the test device."

**Task: Calendar View (todo)**
(no notes recorded — described only as a mobile calendar with quick-look
travel/navigation to the next destination)

## Where it lives today

`backend/mobile-routes.js` (calendar/travel/appointments/voice notes),
`backend/case-note-routes.js` + `backend/clinical-note-provider.js` (dictate
→ AI → draft, through `backend/ai/ai-gateway.js` only, policy
`clinical_note_generation` in `backend/ai/ai-policy.js`). See STATUS.md in
this folder for the full file list and test results — both tasks already
have real, tested backend support.

## Start here

This is a *verify*, not a *build* task for Case Noting — do not write new
case-noting code without first confirming the gap. On the pilot test device:
dictate a short synthetic note, confirm the draft reaches
`GET /api/mobile/case-note-drafts`, matches the "WHAT IS TRANSMITTED" list at
the top of `clinical-note-provider.js` (no client name/address/DOB/event id
sent to the model), and that `CLINICAL_NOTE_AI_ENABLED` is actually on
wherever the device points. For Calendar View, open
`backend/mobile-routes.js`'s `/api/mobile/calendar` and `/api/mobile/travel`
handlers (the `nextTrip` field already computes "next destination") and
confirm the device's UI consumes it — if there is no calendar screen on the
device yet, that is the real remaining work, not the API.

## Done means

For Case Noting: a completed on-device test pass, recorded in
`docs/qa/BROWSER_QA_RESULTS.md` or an equivalent manual QA log, plus
`npx jest tests/case-note-routes.test.js` and the case-note `.itest.js` files
(see STATUS.md) still passing. For Calendar View: a device screen that calls
`/api/mobile/calendar` + `/api/mobile/travel` and shows `nextTrip`, with
`npx jest tests/mobile-calendar.test.js` passing. Either moves this task from
`needs-refinement` to `proven`.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
