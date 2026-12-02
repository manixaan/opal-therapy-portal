/opal-critical

**Idea:** Professional Development

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

**Decisions:** (not yet written in the tracker)

## Where it lives today

Two separate candidates — see STATUS.md for full detail:
- CPD approval in My Profile: `backend/profile-routes.js` (`/api/profile/cpd*`).
- PD events + personal CPD tracker in Resource Hub:
  `backend/resource-hub-r2-routes.js` (`/api/rh2/pd*`, `/api/rh2/cpd*`),
  `frontend/current/resourcehub.js` (`pd` view).

## Start here

First, get the tracker card disambiguated — ask the practice which
"professional development" this is about; the two candidates are unrelated
code with no link between them. Then:
- If it's the My Profile CPD approval: add an integration test file
  (`backend/tests/integration/`) covering submit → owner approve/reject,
  copying the RBAC/own-scoping pattern already used in
  `resource-hub-r2.itest.js`'s "CPD tracker" block.
- If it's the Resource Hub PD catalogue/tracker: it is already well tested at
  the API level; the gap is a browser or e2e check that the `pd` view in
  `resourcehub.js` actually renders and that `RH2.nav('pd')` works — add a row
  to `docs/qa/BROWSER_QA_RESULTS.md` or an e2e spec under `e2e/tests/`.

## Done means

For Candidate A: a passing integration test exercising CPD submit/approve/
reject moves it to `proven`. For Candidate B: a recorded browser or e2e pass
of the PD/CPD screens moves it to `proven` (API evidence already exists).

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb
