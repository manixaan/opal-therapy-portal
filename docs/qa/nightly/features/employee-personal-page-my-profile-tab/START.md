/opal-feature

**Idea**: Employee Personal Page (My Profile Tab)

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

**Review Portal Structure task notes** (verbatim from the tracker): "I want
you to review the portal structure for my profile TAB in the portal what
the features are if they all the buttons and all the things are
operational... this will include the following personal details work
locations leave professional development credentials professional
development documents notifications... and then basically your name and
email address... they need to be tested with the owner portal if there are
workflows that have a relationship for example approving leave approving
PD etc... rather than listing or doing any manual documentation this
checklist is to operate and verify the operation of buttons... so no note
taking is required it's just a matter of testing and ver[ifying]"

## Where it lives today

`backend/profile-routes.js`, `frontend/current/profile.js`, PROFILE TAB in
`mockup_v3.html:4703`. Guards are correct. No automated test touches any of
it.

## Start here

1. Open `backend/profile-routes.js` and find the leave submit route and the
   leave approve/reject route (search for `canApprove`).
2. Copy the `supertest`-against-mounted-router pattern from a neighbouring
   routes test (e.g. `backend/tests/onboarding-routes.test.js` or similar)
   into a new `backend/tests/profile-routes.test.js`.
3. Write the full round trip first: a therapist submits a leave request,
   an owner approves it, the therapist sees the updated status — then do
   the same for CPD.
4. Add a 403 case proving a non-owner cannot approve.

## Done means

`npx jest tests/profile-routes.test.js` passes and includes at least one
submit→approve→status-visible round trip for leave and for CPD. Evidence
label should reach `proven` once a tab-level browser/E2E check also exists.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
