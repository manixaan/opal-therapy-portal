# Clinical resources

Tracker stage: idea · Tracker environment: none
Evidence label: **proven**
Addressed this window (since 2026-11-25): No
Created (any located code): Yes

## Located files
- `backend/resources-routes.js` (Resource Hub R1: folders, approved
  resources, download, favourites, submit/approve)
- `backend/resource-hub-r2-routes.js` (R2: learning, PD catalogue, CPD —
  see the `professional-development` folder for the CPD/PD part)
- `backend/resource-library-routes.js`, `backend/resource-ingestion-routes.js`
- `frontend/current/resourcehub.js`
- Tab banner: `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`
  in `mockup_v3.html` (line 5529)

## Guard check
`/api/resources/*` sits behind a router-level `router.use('/api/resources',
requireAuth, ...)` that also hard-denies `admin` by design (RBAC decision
2026-08-06), plus per-route `requireRole('owner')` on folder-create,
link-status and approve. Properly guarded — no finding.

## Tests
Ran tonight, all green:
- 12 unit suites (`resource-hub-final`, `resource-seed-guards`,
  `resource-file-quality`, `resource-source-scan`, `resource-file-delivery`,
  `resource-library-rules`, `resource-privacy-reasons`,
  `resource-library-frontend-guards`, `resource-governance`,
  `resource-privacy-scan`, `resource-ingestion`, `resource-hub-badge-guards`)
  — 398 passed, 12 skipped, 0 failed.
- 7 integration suites (`resource-file-upload`, `resource-ingestion`,
  `resource-hub-v1`, `resource-library`, `resource-library-sharepoint`,
  `resource-hub-r2`, `resources`) — 168 passed, 0 failed. One non-fatal WARN
  logged mid-run ("deferred preview generation failed" — a foreign-key
  constraint hit on a derivative-preview job for one test fixture); the test
  that logged it still passed, so this reads as expected/handled behaviour
  in that test's scenario, not a live defect — flagged here only so a human
  can glance at it, not as a finding.

## Tab evidence
`docs/qa/BROWSER_QA_RESULTS.md`, flow G (2026-08-01): "Therapist sees 16
approved starter resources across 14 folders; no non-official external
URLs; folder-create 403 — ✅ 4/4". This is a real, passing browser check,
though 4+ months old and of R1 only (not R2's learning/PD/CPD panel, which
did not exist then — see the `professional-development` folder, labelled
`built-untested` for that reason). The R1 surface this card most directly
describes ("clinical resources") is proven by this check plus the test
suites above.

## Re-verified tracker claim
The tracker's own `claude_update` claimed "a reported bug in tonight's
research did not hold up on direct re-verification — the resource-download
endpoint already handles a malformed id correctly." Checked directly
against `backend/resources-routes.js` line ~161: `if (!isUuid(req.params.id))
return res.status(404).json({ error: 'Not found' })` — confirmed true by
reading the code, not by trusting the tracker's text.

## Disagreement
None under the strict rule (stage is "idea"). Worth a human decision: this
is proven, well past "idea".
