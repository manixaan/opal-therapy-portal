# Professional Development

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **needs-refinement** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **yes**

## Located

- Candidate A — CPD workflow on My Profile: backend/profile-routes.js /api/profile/cpd* (requireAuth + inline canApprove() owner check on approve/reject). Frontend: PROFILE TAB (mockup_v3.html:4703), 'Professional Development Documents' card, PD upload modal.
- Candidate B — PD catalogue inside the Resource Hub / Learning: 'PD / CPD' category in resource and calendar-category mappings (mockup_v3.html), backend/learning-routes.js, resource-library-routes.js.
- No dedicated tracker task distinguishes which one this card is tracking — this feature has no tasks recorded at all.

## Tests

- Unit: See Employee Personal Page (CPD slice, untested) and Inductions/Clinical resources (catalogue slice, tested) STATUS files — this card spans both.
- Integration: See above.

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

This title could mean either the CPD-approval workflow on My Profile or the professional-development catalogue in the Resource Hub. Both exist as real, separate, already-built pieces of work with very different test coverage (CPD approval is untested; the catalogue is well tested). The card itself cannot be classified until it is clear which subsystem it tracks.
