# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Created: yes — leave, CPD, documents and credentials sections all exist
- Addressed this window (since 2026-11-27): no

## Located files

- `backend/profile-routes.js` — leave requests, CPD activities, PD documents,
  credentials (29 routes)
- `frontend/current/profile.js` + the `view-profile` section in `mockup_v3.html`
- Tests: `backend/tests/security.test.js` (document-upload validation),
  `backend/tests/credential-surface-guards.test.js`,
  `backend/tests/frontend-stage3-guards.test.js` (static markup guards),
  `backend/tests/integration/documents.itest.js`

## Guard check

Every route requires `requireAuth`. The header comment documents the model:
therapist sees only their own records; admin can view all; owner can
approve/reject leave and CPD and verify credentials. The approve/reject
routes (`PATCH /api/profile/leave/:id/approve|reject`,
`PATCH /api/profile/cpd/:id/approve|reject`) correctly gate on an inline
`canApprove(req.user)` check rather than relying on `requireAuth` alone — no
guard gap found.

## Tests run

- `npx jest tests/security.test.js -t "document upload validation"` — **1/1 passed** (10 unrelated tests in the file skipped by the `-t` filter)
- `npx jest tests/credential-surface-guards.test.js` — **28/28 passed**
- `DB_NAME=therapy_scheduler_audit3_test npx jest --config jest.integration.config.js tests/integration/documents.itest.js --runInBand` — **3/3 passed**
- **No test anywhere exercises `/api/profile/leave/:id/approve`, `/reject`,
  or `/api/profile/cpd/:id/approve`, `/reject`** — searched every
  `*.test.js` and `*.itest.js` file for the route strings and for
  `canApprove`; none found.

## Open tasks from the tracker

- "Review Portal Structure" (todo) — explicitly asks someone to test the
  parts that connect to the owner portal, "like leave and professional
  development approval, to confirm both sides talk to each other." That is
  exactly the gap this audit found.

## Commits in the window

None touched `backend/profile-routes.js` or `frontend/current/profile.js`
since 2026-11-27.

## Disagreement

Tracker stage is `idea`, but documents and credentials are solidly built,
guarded and tested, and `docs/qa/BROWSER_QA_RESULTS.md` ("I —
Leave/CPD/documents") already confirms the panels render in a browser. The
real gap — and it matches the tracker's own task almost exactly — is that
the leave-approval and CPD-approval role-gated actions (the cross-role
"owner approves a therapist's request" flow) have zero automated test
coverage, despite being the highest-risk part of this feature (RBAC +
cross-user data mutation).
