# Professional Development

Tracker stage: idea
Tracker environment: none
Evidence label: **needs-refinement** (the tracker's own `next_action` is
an open question — which subsystem this card even means — so this label
applies regardless of either candidate subsystem's own technical state;
see the two candidates below)
Addressed this window (real window: commit `5a27679`, the last real
audit on 2026-12-03, through today's `172c30d`): no
Created at all: yes (twice, independently)

This tracker card has no idea/why/who/what text, so "Professional
Development" was checked against the code directly. Two genuinely separate
subsystems match the title:

## Candidate A — CPD-approval workflow (My Profile)

- Located: `backend/profile-routes.js:204-303`
  (`/api/profile/cpd` GET/POST/approve/reject/delete), frontend
  `frontend/current/profile.js`, PROFILE TAB at
  `frontend/current/mockup_v3.html:4703`.
- Guard: router-level `requireAuth`; approve/reject gated by inline
  `canApprove(req.user)` (profile-routes.js:262, 283); delete scoped by
  `req.user.id`.
- Tests: **zero**. No hit for `profile/cpd` anywhere under
  `backend/tests/`.
- Evidence label: **built-untested**.

## Candidate B — PD events/catalogue + CPD summary (Resource Hub R2)

- Located: `backend/resource-hub-r2-routes.js:2077-2390`
  (`/api/rh2/pd*`, `/api/rh2/cpd*`), frontend `frontend/current/resourcehub.js`.
- Guard: `router.use('/api/rh2', requireAuth, ...)` (line 254) plus inline
  `canAuthor(req.user)` on every write.
- Tests: `tests/pd-catalogue-guards.test.js` → 46/46 passed.
  `tests/integration/resource-hub-r2.itest.js` → 33/33 passed.
- Evidence label: **tab-unproven** — API fully tested, but the one
  general Resource Hub browser-QA entry does not specifically exercise the
  PD catalogue.

## Commits in the window touching either candidate

None.

## Disagreement / action needed

This is not a code defect — it's a tracker-hygiene gap. The card needs to
either be split into two cards, or the person who wrote it needs to say
which of the two subsystems (or both) it is meant to track, so future
nightly runs know what to check.
