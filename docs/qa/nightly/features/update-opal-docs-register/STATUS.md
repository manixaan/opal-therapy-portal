# Update Opal Docs Register

- Tracker stage: **idea** · Tracker environment: **none**
- Evidence label: **untouched** (re-confirmed 2026-12-05 by re-reading the guards and re-running the tests fresh against commit `2d81cc7` — unchanged from the 2026-12-04 audit)
- Addressed this window (real window: `172c30d..2d81cc7`, the one commit since the 2026-12-04 audit — see the 2026-12-05 brief's §1 for why this is not a 14-day lookback): **no**
- Created (any located code): **no**

## Located

- No portal code located — this is an Excel register + SharePoint task, not a codebase task. (Note: SharePoint integration DOES exist in the codebase for an unrelated purpose — backend/resource-library-routes.js, for the Resource Hub — but nothing wires it to the document register.)

## Tests

- Unit: N/A — no code exists
- Integration: N/A — no code exists

## Open tasks from the tracker

(see the tracker card for this feature's task list — all recorded tasks are `todo`)

## Commits in this window touching it

None. The only commit since the 2026-12-04 audit is `2d81cc7` (feat(invoicing): travel lines show the drive itself, timed), which touches backend/billing/invoice-lifecycle.js, backend/billing/travel-line-source.js, frontend/current/invoicing.js and a mockup_v3.html asset-pin bump — none of this feature's located files. (Invoicing/billing is an already-shipped subsystem, not one of the 13 tracker ideas.)

## Reason

This is a spreadsheet and SharePoint task with nothing to build in the portal's code, so there is nothing here to verify in code or tests.
