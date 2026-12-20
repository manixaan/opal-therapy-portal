# Clinical resources

**Tracker stage:** idea · **Tracker environment:** none
**Evidence label:** tab-unproven
**Addressed this window:** no (no commits to the located files in the last 14 days)
**Created (any code exists):** yes

## Located

- Routes: `backend/resource-library-routes.js` (mounted `/api/rh2/library`), `backend/resource-hub-r2-routes.js`
- Data access: `backend/resource-file-intake.js` (the privacy-override gate — `canOverride`/`acknowledgesAll`), `backend/resource-file-quality.js`, `backend/resource-privacy-scan.js`, `backend/resource-privacy-reasons.js`
- Frontend: `frontend/current/mockup_v3.html:5529` `<!-- ============ RESOURCES TAB (Resource Hub R1) ============ -->`

## Guard check

Pass. Router-level `requireAuth`; every write route (folder create/patch,
delete, move, upload, replace, versions/restore, resource patch) sits behind
`requireManager = requireRole('owner','admin')`; recycle-bin purge/empty
behind `requireOwnerOnly = requireRole('owner')`. The privacy-override path
is only ever reached through these manager/owner-gated upload routes.

## Tests and results

- `node --check`: clean on `resource-file-intake.js`, `resource-library-routes.js`.
- Unit — `backend/tests/resource-library-frontend-guards.test.js`,
  `resource-library-rules.test.js`, `resource-hub-badge-guards.test.js`,
  `resource-hub-final.test.js`: **all pass** (weekly full unit run).
- Integration — `backend/tests/integration/resource-library-sharepoint.itest.js`
  (directly exercises `privacyAcknowledged` overrides), `resource-library.itest.js`,
  `resource-hub-r2.itest.js`, `resource-hub-v1.itest.js`: **all pass**
  (weekly full integration run: 108/109 suites passed overall; the one
  failure is unrelated — see Professional Development's STATUS.md).

## TODO/FIXME

None found in the located files.

## Why `tab-unproven`

The backend code and integration tests for the override mechanics look
solid and match the tracker's description (pattern-only privacy reasons,
all-items-acknowledged, re-scan on the acknowledging upload). But
`docs/qa/BROWSER_QA_RESULTS.md` (2026-08-01, flow G) only checked a
therapist's read-only Resource Hub view — it never walked the owner's
privacy-override upload. No E2E spec touches it either. This matches the
tracker's own next_action verbatim: "Walk the privacy-refusal override as
owner in a browser."

## Open tracker tasks

None recorded on this card.

## Commits in the change window touching this feature

None of the located files changed in the last 14 days.

## Disagreement

None. Tracker stage is `idea`; the evidence exceeds it but the tracker
itself does not overclaim.
