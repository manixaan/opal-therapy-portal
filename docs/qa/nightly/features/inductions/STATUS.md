# Inductions

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Addressed in this change window (since 2026-12-16): **yes** — a real
  behavioural change, tested
- Created at all (any located code): yes

## Located files

**Induction Playground** (owner-side builder) — `backend/learning-routes.js`
(workflow library CRUD/publish/assign) and
`backend/induction-assistant-routes.js` (the AI-assisted builder chat,
mounted `/api/learning/assistant/*`). No dedicated `TAB` banner — reached
via `OpalNav.go({tab:'resources', view:'learning'})` inside the
`RESOURCES TAB (Resource Hub R1)` (`mockup_v3.html`).

**Portal Inductions** (learner-facing) — same backend, plus
`frontend/current/induction.js`, `induction-modules.js`,
`induction-assistant.js`, and `backend/onboarding-induction.js`.

**Splose Inductions** — not a separate build; `learning-routes.js` filters
the module registry for `group === 'splose'`, served through the same
`/api/learning/*` routes and guard as Portal Inductions.

## What changed tonight

`backend/scripts/import-induction-packs.js` gained a hosted "revised
inductions go live with the deploy" refresh: the server now runs
`refreshHosted(false)` at start-up (`backend/server.js`'s induction
auto-place `setTimeout`, new `INDUCTION_PACKS_AUTOPLACE=false` kill
switch), which brings an updated pack's content up to date while leaving
alone anything an Owner edited in the portal or already assigned — each
organisation refreshed in one all-or-nothing transaction. This is a real
feature change, not a cosmetic one, and it is new test coverage, not
untested: `tests/integration/learning-admin.itest.js` grew from 66 to 67
tests this window to cover the refresh behaviour, and it passed.

## Guard check

`learning-routes.js` — `router.use('/api/learning', requireAuth)`; every
admin/owner route additionally wrapped in `requireRole('owner')`. The
`/api/learning/my*` routes have no extra role middleware but are
genuinely self-scoped: header comment documents `WHERE user_id =
req.user.id`, verified against the actual SQL.
`induction-assistant-routes.js` — `router.use('/api/learning/assistant',
requireAuth, requireRole('owner'))` — fully guarded. The new
`refreshHosted` path is a start-up script, not an HTTP route — no guard
applies.

## Tests (re-run tonight)

- Unit (7 files): **passed** — `assign-learning-guards.test.js`,
  `induction-{assistant,packs,registry}.test.js`,
  `learning-{admin-routes,content,routes}.test.js` (ran together with 13
  Resource Hub + `pd-catalogue-guards.test.js` files: 20 suites, 719
  passed, 12 skipped).
- Integration (3 files): **passed** — `induction-assistant.itest.js`,
  `learning-admin.itest.js` (now 67 tests, up from 66), `learning.itest.js`
  — 3 suites, 67 tests, all passed.
- E2E: `e2e/tests/tutorials.spec.js` directly exercises the learner
  dashboard and the Splose induction group card (not re-run tonight per
  policy; its existence/scope still satisfies the `proven` bar).

## Open tasks from the tracker

- todo — Induction Playground: adding engaging step types to the
  existing builder.
- todo — Portal Inductions (no explanation recorded).
- todo — Splose Inductions: already resolved — covered by Portal
  Inductions, not a separate build.

## Commits in the window touching this

- `1ac4693 feat(induction): hosted refresh — preview first, keep portal
  edits, all or nothing`
- `b8dbc2e feat(induction): revised inductions go live with the deploy,
  keeping portal edits and assigned ones`

## Disagreement note

Reverse disagreement, unchanged from before: the tracker stage is
`idea`, but this is a built, guarded, unit/integration/E2E-tested
feature that was *actively improved and re-tested* tonight. The real
remaining work is "adding engaging step types" (richer content
authoring), a genuine enhancement, not proof-of-existence.
