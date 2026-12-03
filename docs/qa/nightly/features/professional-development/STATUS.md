# Professional Development

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **built-untested**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: (no tracker task)
- Classification: **built-untested** — This tracker idea is ambiguous between two real, separate subsystems with different evidence; reporting the weaker of the two until the tracker clarifies which is meant.
- Located files:
  - Candidate A — My Profile CPD approval: backend/profile-routes.js (GET/POST /api/profile/cpd, PATCH .../approve, .../reject), guarded by requireAuth + inline canApprove (owner/admin); no dedicated test file exists for it -> built-untested.
  - Candidate B — Resource Hub R2 PD events/catalogue: backend/resource-hub-r2-routes.js, guarded by inline canAuthor; unit tests/pd-catalogue-guards.test.js: 46/46 pass; integration resource-hub-r2.itest.js: pass, part of the 234/234 combined re-run -> proven at unit+integration level.
- Guard check: See both candidates above — both correctly guarded.
- Tests:
  - See both candidates above.
- Recency: No commits in window noted for either candidate's files.
- **Disagreement with the tracker:** Recommend the tracker split this card into its two real subsystems (CPD approval vs. PD events/catalogue) so each can be classified precisely instead of as one ambiguous idea.

## Tracker tasks and status
- (no tasks recorded in the tracker)

## Decisions recorded in the tracker
- (none recorded)

