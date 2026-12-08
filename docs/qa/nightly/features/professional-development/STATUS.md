# Professional Development

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-08 — unchanged since 2026-12-05; ambiguity now unresolved for 5 nights)
- Addressed this window (real window: `df80f88..dbcedb8`, 2 commits since the 2026-12-07 audit): **no**
- Created (any located code): **yes** (two separate candidate subsystems — see Located)

## Located

- Candidate A — CPD workflow on My Profile: `backend/profile-routes.js` (`requireAuth` + inline `canApprove()` owner check on approve/reject). Frontend: PROFILE TAB (`mockup_v3.html:4705`), "Professional Development Documents" card, PD upload modal. Untested for the approval path (see Employee Personal Page STATUS.md).
- Candidate B — PD catalogue/tracker inside the Resource Hub: `backend/resource-hub-r2-routes.js` lines ~2304-2403 (`/api/rh2/cpd*`, "own entries only, every role" — `router.use('/api/rh2', requireAuth, ...)` + `user_id`-scoped queries), frontend `frontend/current/resourcehub.js` ("Upcoming professional development" panel, lines ~336, 387, 490, 679-724). Fully tested.
- No tracker task distinguishes which one this card tracks — this feature has no tasks recorded at all, and the ambiguity flagged since 2026-12-04 is still unresolved (now 4 nights running).

## Tests

- Candidate A: see Employee Personal Page (My Profile Tab) STATUS.md — approval path untested.
- Candidate B: `tests/integration/resource-hub-r2.itest.js`, re-run tonight as part of the Clinical resources integration batch (`DB_NAME=therapy_scheduler_audit`, 168/168 pass across all 7 resource-hub files) — the CPD-specific assertions (create/list/patch/delete, cross-user 404 isolation, `/cpd/summary`) are unchanged and passing.
- `node --check` on both route files: clean. No TODO/FIXME in either.

## Open tasks from the tracker

No tasks recorded on this feature. The open `next_action` from the prior write-back — "say which subsystem this card is meant to track, or split it into two cards" — is still unanswered.

## Commits in this window touching it

None. The 133 commits since the 2026-12-06 audit (`9e4a09b..df80f88`) are overwhelmingly invoicing/billing/timesheets/calendar/owner-cal work unrelated to either candidate subsystem.

## Reason

This title could mean either the CPD-approval workflow on My Profile or the professional-development catalogue in the Resource Hub. Both exist as real, separate, already-built pieces of work with very different test coverage (CPD approval untested; the Resource Hub catalogue fully tested). The card itself cannot be classified with one honest label until a human says which subsystem it tracks.
