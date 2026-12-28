# Professional Development

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-27): no — zero commits touch `backend/resource-hub-r2-routes.js` or the PD section of `resourcehub.js` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/resource-hub-r2-routes.js` — `pd_events` catalogue: `GET/POST/PATCH/DELETE /api/rh2/pd`, `GET /api/rh2/pd/catalogue`, `GET /api/rh2/pd/:id`, plus `GET/POST/PATCH/DELETE /api/rh2/cpd` and `GET /api/rh2/cpd/summary`.
- `frontend/current/resourcehub.js` — `loadPd()`, `renderPd()`, `openPd()` (lines ~2415-2650); the My Profile "Professional development"/"CPD" cards reuse the same `pd_events`/`cpd` data, no second store.
- Reached through the Resource Hub's own in-app "Professional development" destination (`S.view === 'pd'`), not a separate top-level tab.

## Guard check
Pass. `router.use('/api/rh2', requireAuth, ...)` gates the whole surface; writes additionally check inline `canAuthor(req.user)` (admin/owner) → 403 for therapist, verified both in code and by the passing RBAC test.

## Tests and results (re-run fresh tonight)
- Integration, run directly tonight (no full suite ran — today is not Sunday): `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/resource-hub-r2.itest.js --runInBand` → **1 suite / 33 tests passed**, including the `describe('PD events', ...)` block's guard/CRUD/visibility-window assertions.
- `node scripts/check-asset-pins.js` → clean (re-confirmed tonight).
- No unit or integration test file is literally *named* for "professional development" — the real coverage is folded into the general `resource-hub-r2.itest.js`, which is easy to miss by filename alone.

## Open tracker tasks
None listed.

## Commits since 2026-12-17 (none since the last audit on 2026-12-27)
None.

## Disagreement with tracker
None formally. The live tracker's own next_action self-flags that "the current next_action names the wrong test file" — confirmed correct to be suspicious: no PD-specific test file exists by that name, but real, passing coverage lives inside `resource-hub-r2.itest.js`'s `describe('PD events')` block, which should be cited going forward. No e2e spec or `BROWSER_QA_RESULTS.md` entry covers the PD destination at all (the QA doc predates this feature by months). Note: this branch's own committed feature-folder history (through 2026-12-24) had mapped the "Professional Development" card to an unrelated infrastructure-hardening test (`readonly-and-hardening.itest.js`'s D-6/D-7 case) for at least five consecutive nights, while repeatedly self-flagging that the title and the content didn't match. That mapping was wrong — the D-6/D-7 case mounts and tests `profile-routes.js` directly (confirmed by reading the test file tonight) and belongs to "Employee Personal Page", not here. The live tracker has already been corrected to point this card at the Resource Hub PD catalogue instead; this is the first time that correction is reflected in this branch's git history.
