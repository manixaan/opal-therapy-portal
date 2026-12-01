/opal-feature

**Idea:** Employee Personal Page (My Profile Tab)
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Review Portal Structure" task's own notes (verbatim):**
> I want you to review the portal structure for my profile TAB in the portal what the
> features are if they all the buttons and all the things are operational and use a
> friendly and I laid out in a very [...]

## Where it lives today
`backend/profile-routes.js` (leave, CPD, documents, credential reminders),
`backend/credential-reminder.js`, `frontend/current/profile.js`.

## Start here
Open `backend/profile-routes.js` and walk every route it exposes against the My Profile
tab in `mockup_v3.html` to produce the "what the features are" review the task asks for —
this is a review task, not a rebuild. While there, add
`backend/tests/profile-routes.test.js` covering the leave and CPD submit → approve →
reject round trip, following the `safe()`/supertest pattern in
`backend/tests/case-note-routes.test.js` — this is the one real automated-test gap found
tonight.

## Done means
A short review of the My Profile tab's buttons/features exists (wherever the team keeps
such reviews), and `backend/tests/profile-routes.test.js` passes, exercising at least one
full leave and one full CPD approve/reject cycle.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
