# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Created (any located code): yes
- Addressed this window (commits touched its files): no

## Located files
- backend/profile-routes.js (leave, CPD, PD documents, credentials)
- frontend/current/profile.js; mockup_v3.html:4673 <!-- ============ PROFILE TAB ============ -->

## Guard check
Every route behind requireAuth. Leave/CPD approve+reject additionally gated by an inline canApprove(user) (role === 'owner') with forbidden() on failure — a legitimate role guard, documented in the file's own RBAC note. Self-scoped routes (own documents/leave/CPD) correctly scoped to req.user.id. No defect.

## Tests and results
- Unit: credential-surface-guards.test.js, security.test.js, onboarding-security.test.js, pd-catalogue-guards.test.js -> 127/127 PASS.
- But: grepping every unit test file for "/api/profile/leave" and "/api/profile/cpd" finds exactly one hit — a negative check that /api/profile/leave is not a pre-employee path. No unit or integration test calls the leave or CPD GET/POST/approve/reject endpoints at all.

## Browser / E2E evidence
docs/qa/BROWSER_QA_RESULTS.md row I is dated 2026-08-01 and describes leave/CPD as "Preview only — not saved" — that predates the real feature (profile.js now wires real calls) and is stale, not current evidence. No e2e spec touches Profile/Leave/CPD.

## TODO/FIXME found
None found.

## Open tasks (from tracker)
- Review Portal Structure — todo

## Commits in the change window touching this feature
(none)

## Disagreement with tracker
No real disagreement — the open tracker task ("Review Portal Structure") already correctly asks for exactly this kind of hands-on verification. Confirms the gap is real, doesn't contradict the tracker.

_Last updated by nightly audit: 2026-11-30_
