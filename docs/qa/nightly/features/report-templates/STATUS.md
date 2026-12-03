# Report Templates

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **broken**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): yes
- Created at all (any located code): yes

## Task: FCA
- Classification: **broken** — Same admin-guard gap as Interactive Assessments' Assessment Review task — fca-routes.js is one of the five files involved.
- Located files:
  - backend/fca-routes.js
  - backend/fca/
- Guard check: Same gap as above (fca-routes.js header: 'admin: NO ACCESS', not enforced).
- Tests:
  - Covered by the same 1179-unit/204-integration evidence above.
- Recency: feea32e (3 Dec).
- **Disagreement with the tracker:** Same new finding as Interactive Assessments — the admin RBAC gap.

## Task: Progress Letter
- Classification: **broken** — Same admin-guard gap — letter-routes.js is one of the five files involved.
- Located files:
  - backend/letter-routes.js
- Guard check: Same gap as above.
- Tests:
  - Covered by the same evidence above.
- Recency: feea32e (3 Dec).
- **Disagreement with the tracker:** Same new finding as Interactive Assessments — the admin RBAC gap.

## Task: Client Agreement Form
- Classification: **broken** — Same admin-guard gap — templates-routes.js and backend/service-agreements/ are part of the same five-file guard set.
- Located files:
  - backend/templates-routes.js
  - backend/service-agreements/
- Guard check: Same gap as above.
- Tests:
  - Covered by the same evidence above.
- Recency: feea32e (3 Dec).
- **Disagreement with the tracker:** Same new finding as Interactive Assessments — the admin RBAC gap.

## Tracker tasks and status
- FCA — status: `todo`
- Progress Letter — status: `todo`
- Client Agreement Form — status: `todo`

## Decisions recorded in the tracker
- (none recorded)

