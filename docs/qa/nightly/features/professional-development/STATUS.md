# Professional Development

Tracker stage: idea · Tracker environment: none
Evidence label: **built-untested**
Addressed this window (since last audit 2026-12-09): No — no commits touched these files
Created (any located code): Yes

## Ambiguity — read this first
This title does not name one subsystem; the code holds **two separate,
independently built "CPD" implementations** that could both be what this
card means:

1. **My Profile CPD** — `POST/GET /api/profile/cpd` + `/approve`/`/reject`
   in `backend/profile-routes.js`. A therapist logs a CPD activity; the
   owner approves or rejects it. Covered in the
   `employee-personal-page-my-profile-tab` folder (same code, that card
   already tracks it).
2. **Resource Hub R2 "Professional Development"** — `GET/POST/PATCH/DELETE
   /api/rh2/cpd`, `/api/rh2/cpd/summary`, and a separate PD **catalogue**
   of external courses/events (`GET /api/rh2/pd`, `/api/rh2/pd/catalogue`,
   backed by a `pd_events` table) in `backend/resource-hub-r2-routes.js`.
   This is a *different* CPD log with its own summary/hours total, plus a
   searchable catalogue of external PD events (booking happens on the
   provider's own site — the API is explicit that Opal never processes
   registrations or payments for these).

These are not the same feature wearing two names: they are two independent
CPD logs with no visible link between them. That is worth surfacing on its
own, regardless of which one this tracker card is meant to track.

## Located files
- My Profile CPD: `backend/profile-routes.js` (lines ~204-320)
- Resource Hub CPD + PD catalogue: `backend/resource-hub-r2-routes.js`
  (`/api/rh2/cpd*`, `/api/rh2/pd*`), `frontend/current/resourcehub.js`
  (calls both sets of endpoints)
- Frontend tab: `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`
  in `mockup_v3.html` (line 5529) — the R2 PD/CPD panel renders inside this
  same tab via `resourcehub.js`.

## Guard check
`/api/rh2/*` sits behind a router-level `requireAuth` + role middleware
(`router.use('/api/rh2', requireAuth, ...)`, admin hard-denied on the sibling
R1 router, R2 allows admin to author). Properly guarded. `/api/profile/cpd`
— see the `employee-personal-page-my-profile-tab` folder for that guard
note (functionally guarded via inline role check, not a `permissions.js`
middleware).

## Tests
| Test | Type | Result |
|---|---|---|
| `tests/integration/resource-hub-r2.itest.js` | integration | pass, re-verified tonight (run alongside documents.itest.js + credential-scans.itest.js, 58 tests total, all green) |
| My Profile CPD approve/reject | — | none (see other folder) |

The R2 CPD/PD-catalogue code is tested; the My Profile CPD code is not.
Whichever this card means, at least one is already proven at the test
level — but see "Tab evidence" below for the gap neither clears.

## Tab evidence
No E2E spec for either CPD surface. `docs/qa/BROWSER_QA_RESULTS.md` (stale,
2026-08-01) covers only the Resource Hub R1 folder/approved-resource view,
not R2 (R2 is a later module). Neither CPD system has ever been seen
working in a real browser.

## Disagreement
None under the strict rule (stage is "idea", the lowest stage).
