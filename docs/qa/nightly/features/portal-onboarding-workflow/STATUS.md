# Portal Onboarding Workflow

- Tracker stage: `idea`
- Tracker environment: `none`
- Evidence label: **needs-refinement**
- Addressed since the last audit (2026-12-02, commit 47a0dc2 — commits touching its located files): no
- Created at all (any located code): yes

## Task: Stage 1
- Classification: **needs-refinement** — Code and tests exist and pass, but the tracker task is still todo.
- Located files:
  - backend/onboarding-offer-{docx,pdf,letter,template,email}.js
  - backend/register-routes.js
  - backend/invite-routes.js (mounted backend/server.js:316-598)
- Guard check: requireAuth plus permission middleware per server.js, spot-checked clean.
- Tests:
  - unit — 27 onboarding-*.test.js files: 653/654 pass; the one failure (onboarding-document-reader.test.js) is `Cannot find module '@tesseract.js-data/eng/package.json'` — a missing bundled OCR language pack in node_modules, not a code defect
  - integration — 8 onboarding-*.itest.js files: 161/161 pass (re-run on an isolated database; the first attempt corrupted under cross-fork DB contention, including login itself failing)
- Recency: No commits since the last audit (2026-12-02) touched any onboarding file — the code is stable, not actively being worked this cycle.

## Task: Stage 2
- Classification: **needs-refinement** — SharePoint document storage genuinely does not exist. But the dynamic employee-contract generation the tracker's own notes frame as a future design discussion is already built and working.
- Located files:
  - backend/onboarding-contract-docx.js (fills OPAL_COE_REMUNERATION and other contract fields directly from the Stage-1 offer terms)
- Guard check: Same onboarding guard set as Stage 1.
- Tests:
  - covered by the same onboarding unit/integration runs above
- Recency: No commits in window.
- **Disagreement with the tracker:** The tracker frames the dynamic employee contract as a future project still to be designed. It is already built and functioning from the same source of truth as the Letter of Offer — the code is ahead of the tracker's own description here.

## Task: stage 3
- Classification: **untouched** — This task has no explanation or notes to locate code against, and nothing in the codebase maps to it.
- Located files:
  - nothing located
- Guard check: n/a
- Tests:
  - no test exists
- Recency: n/a

## Tracker tasks and status
- Stage 1 — status: `todo`
- Stage 2 — status: `todo`
- stage 3 — status: `todo`

## Decisions recorded in the tracker
- (none recorded)

