/opal-critical

## Idea

Professional Development

## Why

(not yet written in the tracker)

## Who uses it

(not yet written in the tracker)

## What they see

(not yet written in the tracker)

## What should happen

(not yet written in the tracker)

## Outcome

(not yet written in the tracker)

## Decisions

(none recorded)

## Where it lives today

`backend/tests/integration/readonly-and-hardening.itest.js`, the "D-6/D-7: storage failure behaviour
(local backend)" describe block.

## Start here

1. This is a sandbox artifact, not a product bug: the D-7 case simulates an unwritable storage
   directory with `fs.chmodSync(dir, 0o000)`, which root silently ignores — five nights running it has
   failed here for that one reason.
2. Run `tests/integration/readonly-and-hardening.itest.js` in **real, non-root CI** (the GitHub Actions
   runner, not this sandbox) and confirm D-7 passes there.
3. If it still fails in non-root CI, it's a genuine defect in the write-failure handling path — follow
   the failing assertion back to the storage-write code it exercises and fix it there.
4. If it passes in non-root CI, consider marking the test `skip`-with-reason when `process.getuid &&
   process.getuid() === 0`, so this stops generating a nightly false alarm.

## Done means

`readonly-and-hardening.itest.js` passes in real CI, or carries a documented root-aware skip. Evidence
label moves to `proven` either way once confirmed.

Tracker: 37f4e057-ae96-4a9e-a576-5f808b7dc8fb
