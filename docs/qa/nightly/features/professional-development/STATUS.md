# Professional Development

Tracker stage: idea · Tracker environment: none · Evidence label: **built-untested**
Addressed in change window (2026-11-18 to 2026-12-02): no — no commits touched
either candidate's located files in that period.
Created at all: yes, twice over — see the ambiguity note below.

## Ambiguity

The tracker card has no tasks and no description, and the title matches two
unrelated, already-built subsystems. Reporting both rather than guessing:

### Candidate A — CPD approval inside My Profile

Same code as Feature 1's `pf-cpd` card: `backend/profile-routes.js`
`/api/profile/cpd` (+ `/:id/approve`, `/:id/reject`), org-scoped
submitted/approved/rejected workflow, approval gated by the inline
`canApprove(user)` (owner-only) helper. Guarded (`requireAuth` + the owner
check on every mutating route). **Zero tests** anywhere — unit, integration,
or e2e — exercise submission, approval, or rejection of a CPD activity
(confirmed by `grep -rn "profile/cpd" backend/tests/`, no hits besides an
unrelated pre-employee-path-allowlist test). This is the candidate driving the
overall label.

### Candidate B — PD events & personal CPD tracker inside Resource Hub

Two separate things live in `backend/resource-hub-r2-routes.js`:
- `pd_events` (lines ~2077–2302): an admin/owner-authored catalogue of PD
  courses/events (`/api/rh2/pd`, `/api/rh2/pd/catalogue`, `/api/rh2/pd/:id`),
  surfaced in `frontend/current/resourcehub.js` via the `pd` view
  (`RH2.nav('pd')`, home-page "Upcoming professional development" preview).
  Guarded by `canAuthor()` (admin/owner) for writes; reads open to any
  authenticated role.
- `cpd_entries` (lines ~2306–2390): a **separate** personal CPD log, strictly
  self-scoped by `user_id` — a different data model from Candidate A's
  org-approval workflow, with no visible link between the two.

Tests: `backend/tests/integration/resource-hub-r2.itest.js` has dedicated
`describe('PD events', ...)` and `describe('CPD tracker', ...)` blocks (RBAC
403 for non-admin writers, own-only scoping, lazy past-event flip). Ran
tonight: **32/33 passed**; both PD/CPD blocks passed cleanly. The one failure
(`home payload has a sane shape on an empty database`, a 401 on login) matches
a DB-contention symptom seen across this session (see Feature 1 STATUS.md) —
`pg_stat_activity` showed a second process truncating the same test database
concurrently — not attributed to this code.

Browser QA: `docs/qa/BROWSER_QA_RESULTS.md` row "G — Resource Hub" (✅ 4/4)
covers the resource library/folders, not the PD events page or CPD tracker
specifically. No Playwright e2e spec names `rh2`, `pd`, or `cpd`.

## Tests run tonight

- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config
  jest.integration.config.js tests/integration/resource-hub-r2.itest.js
  --runInBand` → 32 passed, 1 failed (unrelated, see above).
- No unit test file is specific to `/api/profile/cpd` or `/api/rh2/pd`/`cpd`.

## Commits in window

None touched `profile-routes.js`, `resource-hub-r2-routes.js`, or
`resourcehub.js` since 2026-11-18.

## Disagreement with tracker

Yes. Tracker stage is `idea` with no tasks recorded, implying nothing exists
yet. In fact two distinct, already-built subsystems exist under this title —
one solidly tested (Candidate B), one with real guarded code but no tests at
all (Candidate A). The tracker needs a decision on which one this card is
actually for before more work goes into either.

## Correction — audit window
This file's Recency section above was computed against an incorrect 14-day
lookback (the orchestrating session mistakenly treated 2026-12-02 as this
audit's first-ever run, because it checked `docs/qa/nightly/` only on a
`develop`-based checkout, not on `origin/claude/nightly-audit` where the
real dated-brief history actually lives). The real since-last-audit window
is `2df7d32..47a0dc2` (2026-12-01 -> 2026-12-02): one commit, an unrelated
`ws`/`engine.io` dependency security fix that touches no feature's files.
None of the commits listed in Recency above are new since last night's
audit — they were already covered then. Full incident writeup:
docs/qa/nightly/2026-12-02.md section 7.
