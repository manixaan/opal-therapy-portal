# Employee Personal Page (My Profile Tab)

Tracker stage: idea · Tracker environment: none
Evidence label: **built-untested**
Addressed this window (since last audit 2026-12-09): No — no commits touched these files
Created (any located code): Yes

## Located files
- `backend/profile-routes.js` — leave requests, CPD activities, PD documents,
  credentials, work-schedule, notification preferences (all `/api/profile/*`)
- `frontend/current/profile.js` — wires every section above to real endpoints
- Frontend tab banner: `<!-- ============ PROFILE TAB ============ -->` in
  `frontend/current/mockup_v3.html` (line 4701)

## Guard check
Every route sits behind `requireAuth`. Cross-user actions (approve/reject
leave and CPD, view-all, cross-user document download) are gated by an inline
`canApprove()`/`canViewAll()` helper that checks `req.user.role === 'owner'`,
rather than a `requirePermission`/`requireRole` middleware from
`permissions.js`. Functionally this still blocks non-owners (verified by
reading the approve/reject handlers), so it is not an unguarded endpoint —
but it does not follow the house pattern backend-api.md asks for ("adding a
permission means adding it there, not checking a role inline"). Noted as a
style/consistency finding, not a security defect.

## Tests
| Test | Type | Result |
|---|---|---|
| `onboarding-security.test.js` | unit | pass, re-verified tonight (confirms `/api/profile/leave` is correctly excluded from the pre-employee path allowlist — a boundary test, not a workflow test) |
| `security.test.js` | unit | pass, re-verified tonight |
| `credential-surface-guards.test.js` | unit | pass, re-verified tonight |
| `credential-extraction.test.js` | unit | pass, re-verified tonight |
| `integration/documents.itest.js` | integration | pass, re-verified tonight |
| `integration/credential-scans.itest.js` | integration | pass, re-verified tonight |
| leave submit→approve/reject workflow | — | **none** — no unit or integration test calls `/api/profile/leave/:id/approve`, `/reject`, or exercises a full submit cycle |
| CPD submit→approve/reject workflow | — | **none** — same gap for `/api/profile/cpd/:id/approve`/`/reject` |
| `/api/profile/notification-prefs` | — | **none** |

Documents and credentials are solidly tested; the leave/CPD approval
workflow — the part with an audit trail and HR consequences — has zero test
coverage despite being fully built and guarded.

## Tab evidence
`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01, 4+ months old, predates this
backend) recorded leave/CPD/documents as still showing "Coming soon"/"Preview
only — not saved" placeholders at the time. Re-checked tonight:
`frontend/current/profile.js` now calls the real `/api/profile/leave` and
`/api/profile/cpd` endpoints directly — the old QA entry is stale and no
longer describes the current build. No E2E spec and no current browser check
exists either way.

## Open tracker tasks
- "Review Portal Structure" (todo) — a manual, hands-on walkthrough of every
  My Profile section, explicitly not a documentation task.

## Disagreement
None under the strict rule (tracker stage is "idea", the lowest stage, so it
cannot overstate the evidence). Worth a human decision anyway: the code is
built, guarded and partially tested, well beyond "idea".
