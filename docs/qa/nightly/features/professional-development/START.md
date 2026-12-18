/opal-feature

**Idea**: Professional Development

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

No tasks recorded on this card beyond the next_action itself.

## Where it lives today
`backend/profile-routes.js` (CPD + PD-document CRUD, guarded by inline
owner/ownership checks) and `frontend/current/profile.js` (CPD section of
the My Profile tab). Same files, same tab, same tests as "Employee Personal
Page (My Profile Tab)" — see that feature's folder too.

## Start here
Before writing any code: this card's own next_action is a decision, not a
build — confirm with the team whether to merge it into "Employee Personal
Page (My Profile Tab)". The audit's own read: yes, merge it — there is no
code, test, or QA entry anywhere that treats CPD/PD as separate from My
Profile. If the team keeps it separate anyway, the first real gap to close
is test coverage: add a test file for `/api/profile/cpd` and `/api/profile/
documents` that checks both the happy path and a non-owner 403 on
approve/reject, following the pattern in `credential-surface-guards.test.js`.

## Done means
Either the tracker card is merged into "Employee Personal Page (My Profile
Tab)" (no test needed, since no separate build is implied), or a new test
file exercising `/api/profile/cpd` passes — see that feature's evidence
label move from `built-untested` to `proven`.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb
