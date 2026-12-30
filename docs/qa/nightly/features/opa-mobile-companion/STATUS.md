# Opa Mobile Companion

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **proven**
- Created (any located code): yes
- Addressed since the last audit (2026-12-29): no — zero commits touch this subsystem since 2026-12-17

## Located files
- `backend/mobile-routes.js` — thin, read-mostly API for the Opa Mobile app. Header documents it is deliberately self-scoped by design; guard is `requireAuth` alone (matches the documented exception for personal-data files).
- `backend/case-note-routes.js` — case-note drafts (voice-to-case-note). Guards: `requireAuth` on `/api/mobile/case-note-drafts` and `/api/mobile/ai/case-note`; `requireAuth` + `requireRole('owner')` on `/api/admin/leaver-case-notes`.
- `backend/clinical-note-provider.js` — calls the model only through `backend/ai/ai-gateway.js`, uses `backend/ai/deidentify.js` before sending anything. No direct vendor SDK import.
- `backend/opa-routes.js` — Opa AI assistant, fails closed.
- Supporting: `backend/travel-routes.js`, `backend/travel-sync-routes.js`, `backend/flight-routes.js`, `backend/maps-routes.js`.
- The mobile app itself (device UI) is not in this repository; only its backend API surface is.

## Guard check
No unguarded endpoint found. `mobile-routes.js` and the `/api/mobile/*` paths in `case-note-routes.js` are self-scoped by design — matches the documented exception, not a defect.

## Tests run tonight (re-run fresh, 2026-12-30)
| Suite | Result |
|---|---|
| Unit (`tests/case-note-routes.test.js tests/mobile-calendar.test.js tests/mobile-event-edit.test.js tests/mobile-move.test.js tests/mobile-routes.test.js tests/clinical-note-provider.test.js` + `tests/ai-gateway-boundary.test.js`) | ✅ 7 suites / 192 tests passed (183 + 9, isolated and re-summed tonight) |
| Integration (`tests/integration/case-note-approval-edit.itest.js tests/integration/case-note-client-link.itest.js tests/integration/case-note-deidentification.itest.js tests/integration/case-note-workspace.itest.js tests/integration/mobile-crm.itest.js tests/integration/mobile-event-edit.itest.js tests/integration/mobile-move.itest.js tests/integration/opa.itest.js`) | ✅ 8 suites / 55 tests passed |

Also re-confirmed tonight: `tests/casenotes-compose.test.js`, `tests/casenotes-workspace.test.js` and `tests/ai-single-gateway-guards.test.js` (additional AI-boundary guard, companion to `ai-gateway-boundary.test.js`) all pass — extra coverage, not folded into the 192/55 figures above to avoid double-counting against prior nights' baseline.

## Open tracker tasks
- **Case Noting** (todo) — large checklist, all items unchecked: device/usability testing, not code.
- **Calendar View** (todo) — no checklist yet.

## Commits since 2026-12-17 (none since the last audit on 2026-12-29)
None touched `mobile-routes.js`, `case-note-routes.js`, `clinical-note-provider.js` or `opa-routes.js`.

## Classification note
Classified `proven`, not `tab-unproven`: the `proven` rule's browser/E2E-coverage clause is conditional "(for a tab)" — this feature has no web tab at all (the device UI is not in this repository), so that clause does not gate it. Code located, guarded (self-scoped by design, documented exception), AI-gateway boundary intact, and 192 unit + 55 integration tests pass. Both tracker tasks being `todo` reflects an unstarted manual device QA checklist, not unfinished build work.

## Disagreement note
None of substance — tracker stage (`idea`) already understates the code's maturity, which is expected for this tracker. No checklist item is marked `done` that the evidence contradicts.
