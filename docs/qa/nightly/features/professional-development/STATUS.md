# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed in this change window (since 2026-12-16): no
- Created at all (any located code): yes, but not as its own subsystem

## Located files

No dedicated feature. "Professional development" / CPD activity-logging
lives entirely inside `backend/profile-routes.js` (the `/api/profile/cpd*`
routes — same file as the "Employee Personal Page" feature) and
`frontend/current/profile.js`. A separate, distinct thing with similar
naming also exists: `backend/onboarding-catalogue.js`,
`backend/resource-hub-r2-routes.js`, `frontend/current/induction*.js` /
`resourcehub.js` carry a PD *content catalogue* (learning modules), not
the CPD *activity-logging-and-approval* workflow. These are two
different systems that happen to share the initials "PD".

## Guard check

Same as "Employee Personal Page" for the CPD routes (inline `canApprove`
check, not a named permission — see that feature's STATUS.md). The PD
content catalogue is out of this feature's scope.

## Tests (re-run tonight)

`tests/pd-catalogue-guards.test.js` exists and passed (ran in the
20-file induction+resource batch) — but it tests the Resource Hub's PD
*content catalogue*, not the CPD *approval* workflow the tracker card is
actually about. No test exists for a feature distinctly named
"Professional Development".

## Open tasks from the tracker

None recorded (0 tasks).

## Commits in the window touching this

None — `profile-routes.js`, `onboarding-catalogue.js`,
`pd-catalogue-guards.test.js`, `resource-hub-r2-routes.js` all show 0
hits in the 1-day change list since 2026-12-16.

## Disagreement note

The tracker's own `next_action` already asks the team to check whether
this card should be merged with "Employee Personal Page (My Profile
Tab)" — this audit agrees: there is no code distinctly built for a
"Professional Development" feature separate from that one. Recommend
merging the cards; this audit cannot do that itself (tracker fields are
report-only here).
