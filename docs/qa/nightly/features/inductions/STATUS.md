# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed in this change window (since 2026-12-02): tangentially (an
  adjacent applicant-email change, not the induction content itself)
- Created at all (any located code): yes

## Located files

**Induction Playground** (owner-side builder) — `backend/learning-routes.js`
(1666 lines: workflow library CRUD/publish/assign) and
`backend/induction-assistant-routes.js` (the AI-assisted builder chat,
mounted `/api/learning/assistant/*`). No dedicated `TAB` banner — reached
via `OpalNav.go({tab:'resources', view:'learning'})` inside the
`RESOURCES TAB (Resource Hub R1)` (`mockup_v3.html:5529`).

**Portal Inductions** (learner-facing) — same backend, plus
`frontend/current/induction.js`, `induction-modules.js`,
`induction-assistant.js`, and `backend/onboarding-induction.js`
(induction-pack email/document assembly).

**Splose Inductions** — not a separate build. `learning-routes.js:686-745`
has a dedicated section filtering the module registry for
`group === 'splose'`, with its own "Splose knowledge check" (10
questions, 80% pass mark), served through the exact same `/api/learning/*`
routes and guard as Portal Inductions. `e2e/tests/tutorials.spec.js:78`
confirms in comment: "The Splose induction renders as its own group card
below the portal's." This directly answers the tracker's own open
question — Splose Inductions is already covered by Portal Inductions, not
a separate build.

## Guard check

`learning-routes.js:56` — `router.use('/api/learning', requireAuth)`;
every admin/owner route additionally wrapped in `requireRole('owner')`
(lines 274-1315). The `/api/learning/my*` routes (1375-1464) have no
extra role middleware but are genuinely self-scoped: header comment
(line 23) documents `WHERE user_id = req.user.id`, verified against the
actual SQL. `induction-assistant-routes.js:69` —
`router.use('/api/learning/assistant', requireAuth, requireRole('owner'))`
— fully guarded.

## Tests

- Unit (7 files): **passed** (part of a 20-file/727-test batch, 12
  skipped overall across the whole batch, none in this group) —
  `assign-learning-guards.test.js`, `induction-{assistant,packs,
  registry}.test.js`, `learning-{admin-routes,content,routes}.test.js`.
- Integration (4 files): **passed** — `induction-assistant.itest.js`,
  `learning-admin.itest.js`, `learning.itest.js` (3-file/66-test batch),
  `onboarding-induction.itest.js` (part of the onboarding 225-test
  batch).
- E2E: `e2e/tests/tutorials.spec.js` directly exercises the learner
  dashboard (progress, modules, thumbnails, role-filtered) and the Splose
  induction group card. This audit does not run E2E per feature (policy),
  but the spec's existence and scope satisfy the "a browser or E2E test
  covers the tab" bar for `proven`.

## Open tasks from the tracker

- todo — Induction Playground: adding engaging step types to the
  existing builder.
- todo — Portal Inductions (no explanation recorded).
- todo — Splose Inductions: resolved by this audit — see above.

## Commits in the window touching this

None of `learning-routes.js`, `induction-assistant-routes.js`,
`induction.js`, `induction-modules.js`, `induction-assistant.js` appear
in the 14-day change list. `backend/onboarding-induction.js` was touched
by `9781691 feat(onboarding): professional applicant emails` — that
change is about applicant-offer emails, not the induction content path
— tangential, not a feature change.

## Disagreement note

Reverse disagreement: the tracker stage is `idea`, but this is a built,
guarded, unit/integration/E2E-tested feature. The real remaining work is
"adding engaging step types" (richer content authoring), which is a
genuine enhancement, not proof-of-existence.
