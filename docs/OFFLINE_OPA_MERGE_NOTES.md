# Joining offline Opa with `main`

Rehearsed on 28 December 2026 in a throwaway copy, against `main` at `6078a63` (24 December). **Not merged.**
`main` may have moved since, so repeat the checks below.

**Update, later on 28 December:** joined on `claude/opal-offline-integration-9c7ada`, which starts from `main` at
`6078a63` and adds an Offline choice to Opal Assist. The table below was followed, with two differences:
`backend/opa-routes.js` and `offline-assist/README.md` also conflicted, and the port setting now lives in
`backend/opa-offline-config.js`, shared by Opa, Opal Assist and the use-record hand-over. The changes were
applied as a patch, so the original commits (tip `80e071a`) are not in that branch's history.

## Conflicts and what worked

| File | Resolution used |
|---|---|
| `backend/server.js` | Keep both sides: `opa-offline-routes` and `main`'s new routes |
| `backend/tests/integration/helpers.js` | Take `main`'s list and add `'opa_offline_usage'` |
| `frontend/current/login.html` | Take `main`'s side of every conflict. It has its own `?next=` check and loop breaker. The `method="post"` and disabled-button changes merge by themselves; check they are still there |
| `frontend/current/mockup_v3.html` | Take `main`'s side, then raise `opa.js` to `?v=5` and `opa.css` to `?v=6` |
| `backend/tests/assessment-surface-guards.test.js` | Take `main`'s side, then pin `['opa.js', 5], ['opa.css', 6]` |

## Database update number

Ours is `131`. It was `054`, which `main` also uses: in the rehearsal that stopped every database update.
It was then `130`, until the referral programme (`130_referral_program.sql`) took that number.
If `main` has reached 131, renumber again. `tests/migration-numbers.test.js` fails if two files share one.

## Checks that passed on the rehearsed merge

Synthetic data and a **mock** model, on Linux: the AI, Opa, assist, sign-in, permission, asset-pin and
frontend unit groups; the offline-usage, Opa and migration integration tests; the hand-over in Chromium.

Every unit test was also run on the rehearsed merge and on `main` alone: 6,883 and 6,810 passed. The same
two failed on both, because `compression` and `@tesseract.js-data/eng` are not installed here. Applying
this update (then numbered 130) before or after `main`'s 054 to 129 gave the same table and column structure.

## Not shown by the rehearsal

- `compression` was replaced by a stand-in, and other packages were this branch's versions, not the
  newer ones `main` asks for. Repeat after a normal `npm ci`.
- The complete integration and end-to-end suites were not run. That belongs to the release.
- `main` now replaces names with codes before online AI sees them. Offline Opa does not: it relies on
  the text staying on the Mac, which part A of the [Mac test plan](OFFLINE_OPA_MAC_TEST_PLAN.md) has yet to show.
