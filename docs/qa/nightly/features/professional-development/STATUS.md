# Professional Development

Tracker stage: idea · Tracker environment: none
Evidence label: **tab-unproven**
Addressed since the last audit (2026-12-30): no — zero commits touch `backend/resource-hub-r2-routes.js` or the PD section of `resourcehub.js` since 2026-12-17
Created (any located code at all): yes

## Located files
- `backend/resource-hub-r2-routes.js` — `pd_events` catalogue: `GET/POST/PATCH/DELETE /api/rh2/pd`, `GET /api/rh2/pd/catalogue`, `GET /api/rh2/pd/:id`, plus `GET/POST/PATCH/DELETE /api/rh2/cpd` and `GET /api/rh2/cpd/summary`.
- `frontend/current/resourcehub.js` — `loadPd()`, `renderPd()`, `openPd()`; the My Profile "Professional development"/"CPD" cards reuse the same `pd_events`/`cpd` data.
- Reached through the Resource Hub's own in-app "Professional development" destination, not a separate top-level tab.

## Guard check
Pass. `router.use('/api/rh2', requireAuth, ...)` gates the whole surface; writes additionally check inline `canAuthor(req.user)` (admin/owner) → 403 for therapist.

## Tests and results (re-run fresh tonight, 2027-01-01)
- `DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js tests/integration/resource-hub-r2.itest.js --runInBand` → **1 suite / 33 tests passed**, including the `describe('PD events', ...)` block (run as part of tonight's combined 382-test batch).
- `node scripts/check-asset-pins.js` → clean (re-confirmed tonight).
- No unit or integration test file is literally named for "professional development" — coverage lives inside `resource-hub-r2.itest.js`.

## Open tracker tasks
None listed.

## Commits since 2026-12-17 (none since the last audit on 2026-12-30)
None.

## Disagreement with tracker
None. No e2e spec or `BROWSER_QA_RESULTS.md` entry covers the PD destination. The tracker already correctly points at the Resource Hub PD catalogue (fixed in a prior night).
