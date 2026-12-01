# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — not touched.
- Created: yes, but the card's own identity is ambiguous between two different things in the codebase.

## Located files
This card has no `idea`/`why`/`who_uses_it` text and no tasks, so there is nothing in the
tracker itself to anchor the search. Two candidate subsystems exist:
1. **CPD approval workflow** (owner/admin approves a therapist's logged CPD activity):
   `backend/profile-routes.js` (`/api/profile/cpd`, `/api/profile/cpd/:id/approve|reject`).
2. **Resource Hub's Professional Development catalogue** (a different thing — a content
   library, not an approval workflow): `backend/resource-hub-r2-routes.js`,
   `frontend/current/resourcehub.js`, guarded by `backend/tests/pd-catalogue-guards.test.js`.
These are not the same feature; #2 is really part of "Clinical resources" above.

## Guard check
- `profile-routes.js:261,282` — `PATCH /api/profile/cpd/:id/approve` and `/reject` are
  behind `requireAuth` plus an inline `canApprove(req.user)` role check (equivalent to a
  permission middleware; not a finding).

## Tests and results
- `tests/pd-catalogue-guards.test.js` passes (that's the Resource Hub catalogue, #2 above).
- **No test file exercises `/api/profile/cpd` at all** — no `profile-routes.test.js`
  exists, and no integration test file mentions CPD approve/reject. Grepped every
  `tests/*.test.js` and `tests/integration/*.itest.js` for "cpd"; the hits that exist are
  incidental mentions in unrelated files, not CPD-specific tests.
- Browser QA row I ("Leave/CPD/documents") confirms the setup card renders, but not the approve/reject round trip.

## Open tasks from the tracker
None recorded — the card has no tasks.

## Disagreement
Tracker stage `idea` is roughly right for the CPD approval half (code exists but
genuinely untested); it understates the catalogue half, which belongs under "Clinical
resources" and is already proven there. Recommend the team decide which of the two this
card is actually tracking, or split it.
