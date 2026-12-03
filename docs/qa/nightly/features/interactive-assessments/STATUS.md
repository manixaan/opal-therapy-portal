# Interactive Assessments

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **broken**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): yes
- Created at all (any located code): yes

## Task: Assessment Review
- Classification: **broken** — A real RBAC gap: every one of the five route files documents in its own header comment that the admin role should be excluded from clinical data, but none of the five actually enforces it — admin can currently read and generate FCA, WHODAS, progress-letter, template, and assessment data.
- Located files:
  - backend/fca-routes.js
  - backend/whodas-routes.js
  - backend/letter-routes.js
  - backend/templates-routes.js
  - backend/assessments-routes.js
  - backend/fca/, backend/whodas/, backend/service-agreements/
  - frontend fca.js/css, whodas.js/css, letter.js/css, templates.js/css, assessment.js/css (overlays inside the Case Notes tab, no dedicated tab banner)
- Guard check: BROKEN — all five route files use only requireAuth + the new caseload-scoping check (added 3 Dec); none apply requirePermission/requireRole. splose-caseload.js's exempt() treats admin as practice-wide, same as owner/read_only — but fca-routes.js's own header says 'admin: NO ACCESS' and the whodas/assessments headers say 'clinical, admin excluded.' The documented security boundary is not enforced. permissions.js (lines ~78-82) documents admin as a non-clinical scheduling role.
- Tests:
  - unit — 23 files together: 1179 tests pass
  - integration — assessments.itest.js, fca-reports.itest.js, progress-note-letters.itest.js, templates.itest.js, whodas.itest.js: 204/204 pass (re-run on an isolated database; two earlier concurrent attempts hit `deadlock detected` from cross-fork DB contention and were not real failures)
  - node --check: all five route files OK
- Recency: Only one commit in the window touched these files: feea32e (3 Dec, caseload scoping) — the same commit that introduced the admin-exemption gap.
- **Disagreement with the tracker:** NEW finding — not previously reported in any prior tracker note. The tracker stage is 'idea' so there is no stage-vs-evidence disagreement, but this guard gap needs reporting and fixing regardless of stage.

## Tracker tasks and status
- Assessment Review — status: `todo`

## Decisions recorded in the tracker
- (none recorded)

