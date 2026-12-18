/opal-critical

**Idea**: Interactive Assessments

**Why**: (not yet written in the tracker)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

No decisions recorded.

**Tracker's own tasks, verbatim (titles only, no further detail recorded):**
- "Assessment Review"

## Where it lives today
`backend/whodas-routes.js` + `backend/whodas/` (fully guarded, flag-gated,
unit- and integration-tested), `backend/assessments-routes.js` (catalogue
framework), `frontend/current/whodas.js` (the interactive form).
CRITICAL-level because this is clinical assessment content under a
WHO-copyright fail-closed flag — use `/opal-critical`.

## Start here
This is marked `/opal-critical` for review breadth; the code itself is in
good shape (guarded, 777 passing unit tests, integration tests exist).
Start by confirming `ENABLE_WHODAS_ASSESSMENT=true` in whichever
environment you're testing in — it is OFF by default everywhere, including
local dev, as a deliberate licensing safeguard. Then run a WHODAS
assessment for a test client in a browser end to end and log the result
in `docs/qa/BROWSER_QA_RESULTS.md` with a date — that's the tracker's own
next_action.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or a new E2E spec) showing a
WHODAS assessment completed for a real test client. That moves this
feature from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371
