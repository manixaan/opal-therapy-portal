/opal-critical

**Idea**

Employee Personal Page (My Profile Tab)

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

`backend/profile-routes.js` (leave, CPD, documents, credentials,
work-schedule), `frontend/current/profile.js`, `PROFILE TAB` banner at
`mockup_v3.html:4701`. Guarded by `requireAuth` everywhere; the four
owner-only approve/reject/verify routes use an inline `canApprove(req.user)`
check rather than `permissions.js` middleware — functionally correct but
worth tidying. Flagged CRITICAL because it touches employee-sensitive
approval decisions.

**Start here**

Add a test file (e.g. `tests/profile-approvals.test.js`, following the
pattern in `tests/security.test.js`) asserting a non-owner gets 403 and
an owner gets through on `PATCH /api/profile/leave/:id/approve`,
`/reject`, `/api/profile/cpd/:id/approve`, `/reject`, and
`/api/profile/credentials/:id/verify`. While there, consider moving the
inline `canApprove` check into `permissions.js` as a named permission,
matching the house pattern. Then walk the My Profile tab as a therapist
and as an owner in a browser and click every button, per the tracker's
own next_action.

**Done means**

The new approval-guard test passes and the browser walkthrough is logged.
Evidence label should then move from `built-untested` to `proven`.

Tracker: 83bb9988-52ba-4f8c-85ba-7b65aca189b2
