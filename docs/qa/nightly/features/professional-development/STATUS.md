# Professional Development

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **broken**
- Addressed since the last audit (2026-12-22): no
- Created (any code exists): yes (this card actually tracks an infrastructure-hardening test, not a
  "Professional Development" feature — the title and the content don't match; noted for whoever
  triages the tracker, not resolved here)

## Located files

- `backend/tests/integration/readonly-and-hardening.itest.js`, describe block "D-6/D-7: storage
  failure behaviour (local backend)" (lines 99–129).

## Guard

n/a — this is a test file, not a route.

## Tests and results

`DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js
tests/integration/readonly-and-hardening.itest.js --runInBand` → 4 passed, **1 failed**.

- D-6 (missing storage object → 404): passes.
- D-7 (unwritable storage → expect ≥500, no orphaned row): **fails**. The test does
  `fs.chmodSync(dir, 0o000)` to simulate an unwritable directory, then expects the write to fail with a
  5xx. It gets 201 instead, because the test process runs as **root** in this sandbox, and root ignores
  `chmod 0o000` — the simulated "storage failure" never actually blocks the write. This is the fourth
  night this exact case has failed for the same reason.

## Open tasks from the tracker

None recorded.

## Commits in the window

*Checked back to 2026-12-09 for broader context. The real last audit was 2026-12-22 (found on `origin/claude/nightly-audit`, not on `develop` — see the main brief's Technical detail for the recurring setup bug this hits).*

None. No commit since 2026-12-09 touches this file or any storage-write code.

## Disagreement

No — the tracker's own prior note already named this exact cause ("leading theory is sandbox-root
noise... needs confirming in real, non-root CI"). This run confirms that theory precisely.
