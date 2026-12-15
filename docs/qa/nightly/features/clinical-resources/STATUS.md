# Clinical resources

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **tab-unproven** (correction — see below; an earlier draft
  of this file tonight said `proven` before the fuller check caught the
  problem)
- Addressed this window (since last audit, 2026-12-14): no — `develop` has
  not moved since `5bcac10` (2026-12-09); see the main brief's Status line
- Created (any code located): yes

## Located files (Resource Hub subsystem)

- `backend/resources-routes.js` — `requireAuth` + inline admin-deny
  middleware; `requireRole('owner')` on writes
- `backend/resource-hub-r2-routes.js`, `backend/resource-library-routes.js`
  — `requireAuth` + `requireRole('owner','admin')` / owner-only on sensitive
  operations
- `backend/instrument-register-routes.js` — `requireAuth`
- `backend/resource-ingestion-routes.js` — `requireAuth` + an inline
  `requireAdmin()` helper called in every handler (works correctly, but is a
  style deviation from the `backend-api.md` convention of a `requireRole`
  middleware rather than a per-handler check — not a vulnerability)
- `frontend/current/resourcehub.js`, `resourcelibrary.js`; RESOURCES TAB
  banner (`mockup_v3.html:5529`)

## Tests

- Unit (12 suites, 410 tests, 398 passed / 12 skipped / 0 failed)
- Integration (7 files, all pass on verification; one transient deadlock on
  `TRUNCATE` attributed to shared-DB contention in this sandbox, not a
  product defect — see git history for detail)

## Open tasks from the tracker

None recorded.

## Why this is tab-unproven, not proven

The only browser-QA record for this subsystem is
`docs/qa/BROWSER_QA_RESULTS.md` row **G — Resource Hub** (4/4 pass), dated
**2026-08-01**. Confirmed independently tonight: that record **predates** a
real October rework of the privacy-upload flow — commits `31d5008`
("a privacy-refused upload says why — a checklist of what, where, and the
fix") and `896ace1` ("'Upload anyway' for a refusal that is only emails,
dates or phone numbers") both landed after August. The admin/governance
screens as they exist today have never actually been seen working in a
browser. All the code is built and all the tests pass — the gap is purely
that the one piece of human-eyes evidence on record is stale relative to a
real later change.

This correction matches the same finding independently reached and
recorded the night before (2026-12-14) — consistent, not newly discovered
by this session from scratch, but re-verified rather than taken on faith.

## Disagreement

Tracker stage is `idea` with no description and no tasks; the code is
mature and tested, so the tracker still understates the build. But don't
read the heavy test coverage as proof the current UI has been looked at —
it hasn't, since the October rework.
