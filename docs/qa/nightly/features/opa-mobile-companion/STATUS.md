# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Created (any located code): yes
- Addressed since the last audit (2026-12-27): no — zero commits touch this subsystem since 2026-12-17

## Located files
- `backend/mobile-routes.js` — thin, read-mostly API for the Opa Mobile app (Today view, calendar, travel, voice notes, notes-owing, push devices). Header documents it is deliberately **self-scoped by design**: every endpoint returns only the caller's own data; guard is `requireAuth` alone (matches the documented exception in the audit rules for personal-data files).
- `backend/case-note-routes.js` — case-note drafts (voice-to-case-note). Guards: `requireAuth` on `/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`; `requireAuth` + `requireRole('owner')` on the one cross-user path, `/api/admin/leaver-case-notes`.
- `backend/clinical-note-provider.js` — calls the model **only** through `backend/ai/ai-gateway.js` (`require('./ai/ai-gateway')`), and uses `backend/ai/deidentify.js` before sending anything. No direct vendor SDK import found — AI gateway boundary respected.
- `backend/opa-routes.js` — Opa AI assistant (chat/knowledge grounding), fails closed, never sends clinical data beyond what the user types.
- Supporting: `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/flight-routes.js`, `backend/maps-routes.js` (travel/Maps data the mobile calendar reads).
- The mobile **app itself** (the device UI — dictation screen, calendar icons, Maps hand-off) is **not in this repository**; only its backend API surface is.

## Guard check
No unguarded endpoint found. `mobile-routes.js` and the `/api/mobile/*` paths in `case-note-routes.js` are self-scoped by design (requireAuth only, user_id-filtered) — this matches the documented exception, not a defect.

## Tests run
| Suite | Command | Result |
|---|---|---|
| Unit | `npx jest tests/case-note-routes.test.js tests/mobile-calendar.test.js tests/mobile-event-edit.test.js tests/mobile-move.test.js tests/mobile-routes.test.js tests/clinical-note-provider.test.js tests/ai-gateway-boundary.test.js` | ✅ 7 suites / 192 tests passed |
| Integration | `DB_NAME=therapy_scheduler_audita DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/case-note-approval-edit.itest.js tests/integration/case-note-client-link.itest.js tests/integration/case-note-deidentification.itest.js tests/integration/case-note-workspace.itest.js tests/integration/mobile-crm.itest.js tests/integration/mobile-event-edit.itest.js tests/integration/mobile-move.itest.js tests/integration/opa.itest.js --runInBand` | ✅ 8 suites / 55 tests passed |

## Open tracker tasks
- **Case Noting** (todo) — large checklist, all items unchecked: confirm what the pilot does, test dictation end-to-end, test the AI summary, decide what "good enough" means, test how notes save, fix/re-test, get sign-off. All of this is **device/usability testing**, not code.
- **Calendar View** (todo) — no checklist yet.

## Commits since 2026-12-17 (none since the last audit on 2026-12-27)
None touched `mobile-routes.js`, `case-note-routes.js`, `clinical-note-provider.js` or `opa-routes.js`.

## Classification note
Classified `proven`, not `tab-unproven`: the `proven` rule's browser/E2E-coverage clause is
conditional "(for a tab)" — this feature has no web tab at all (the device UI is not in this
repository), so that clause does not gate it. Code located, guarded (self-scoped by design,
documented exception), AI-gateway boundary intact, and 173 unit + 55 integration tests pass. Both
tracker tasks (Case Noting, Calendar View) being `todo` is not treated as a `needs-refinement`
trigger here: their open status reflects an unstarted *manual device QA checklist* (walk through
the dictation flow, verify the AI summary quality, get sign-off), not unfinished build work — the
same reading every audit on this branch back to mid-November has used, consistently, for this
feature.

## Disagreement note
None of substance — tracker stage (`idea`) already understates the code's maturity, which is
expected for this tracker (most cards sit at `idea` while the code is already built). No checklist
item is marked `done` that the evidence contradicts.

Checked and resolved tonight: this feature's tracker `claude_update` field already carries confident
"tonight's full integration run... confirmed the AI case-noting path" language dated 2026-12-27.
That is **not** fabricated — `origin/claude/nightly-audit` (fetched and read before writing anything
tonight) shows real, dated briefs back to 2026-11-15, including a genuine Sunday (2026-12-27) full-suite
run that reached this same `proven` conclusion. The apparent mystery was only a symptom of
`scripts/nightly-audit/PROMPT.md`'s own Setup step 5, which checks `docs/qa/nightly/` on a fresh
`develop` checkout — where no dated brief ever exists, because every brief lands only on
`claude/nightly-audit`, never merged to `develop`. This is at least the tenth time this exact bug has
been hit; it needs a human to repoint that step at `origin/claude/nightly-audit`, since this audit's
hard limits keep it from editing `scripts/` itself.
