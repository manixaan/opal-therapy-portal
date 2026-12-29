# Seven improvements: where each one stands

Updated 29 December 2026. "Live" means released to staging and production on the evening of 28 December at `e008707`. "Tested" means on one Mac, with made-up data and pretend outside services.

| # | Item | Done | Still needed before it is complete | Who |
|---|---|---|---|---|
| 1 | **Restore practice** | [Plan](RESTORE_PRACTICE_PLAN.md) written, reviewed and corrected | All nine gates are GO, the restore is run, the evidence table is filled in and the copy is deleted. Recovery **time** needs a second exercise. | Antony |
| 2 | **Two-factor sign-in** | [Built](../TWO_STEP_SIGN_IN.md) on branch `two-factor`, not released: authenticator app codes, recovery codes, owner reset. Off until each person turns it on. | Release. A new iPhone build with the code box. Antony decides who must use it. | Antony approves, then release |
| 3 | **Health alerts** | The portal checks itself every 5 minutes (`backend/health-alerts.js`). `deploy/health-alerts-azure.sh` covers the portal being down. | An address to receive them. The script run on staging, then production. A deliberate failure on staging reaches that person. | Antony |
| 4 | **Database access** | [Plan](DATABASE_ACCESS_PLAN.md) and script written; the restricted login passed 60 database tests locally | Applied on staging, then production, after item 1 | Antony |
| 5 | **Load testing** | `backend/scripts/load-test.js` checks the draft limits on local staging | 20 people for 1 minute met every limit on this Mac. Limits still to be agreed. A run on a separate, production-like site, which this Mac cannot stand in for. | Antony approves the site and its cost |
| 6 | **Restart-safe jobs** | Splose, invoice and overnight fixes are **live** | Gates 3 to 6 below | Staging check and stop test; item 3 |
| 7 | **Architecture document** | [Current document](../ARCHITECTURE_CURRENT.md) checked against the code; the old ones are marked as history | Antony reads and approves it. Section 11, the live settings, is answered. | Antony |

## Item 6 in detail

| Problem | Before | Now (live) | From branch |
|---|---|---|---|
| Overnight drafts lost to a restart | That night was skipped | Tried again until midnight. A lost Sunday is covered by the next night that works | `overnight-missed-sunday` |
| A Splose change stuck part-way | Never sent, not shown | Returned to the review list | `splose-cancel-safety` |
| A send that freezes, then wakes after another took over | Client booked twice | The late one does not send | `splose-cancel-safety` |
| Splose saves a booking but the answer is lost | Booked twice, or brought back and billed twice | Waits 3 minutes, looks in Splose, then links it or asks a person | `splose-cancel-safety` |
| An edit made while an invoice run is working | Older amounts could win, silently | The run is done again, or says it could not finish | `invoice-review-fixes` |

**Gates before item 6 is complete**

1. ~~Someone other than its author approves the branches.~~ Done: two independent reviews, 28 December.
2. ~~The joined release passes the full automatic checks.~~ Done, 28 December.
3. A staging check with writing to Splose off, and no real people.
4. Every running copy is on the new version. An older copy does not respect the new Splose lock.
5. The app is stopped on purpose, on a safe site, during an overnight run and during a send. Nothing is lost or doubled. *Rehearsed on one Mac, 29 December: the job code was killed at six points and recovered each time (`tests/integration/restart-kill.itest.js`). The full portal on Azure is still to do.*
6. Item 3, so that a failure reaches somebody.

**Known limits, not solved**

- **A double booking in Splose is still possible in two rare cases.** First: a sender loses its database connection *and* freezes in the last moments before the request leaves. Second: Splose takes more than 3 minutes to save a booking it never answered. Splose offers no key that would rule this out. A duplicate is not imported by itself.
- An automatic cancel that has to wait those 3 minutes is not retried by itself. It stays in the review list as failed until someone presses Sync Splose.
- A sender that hangs for ever holds its change until the portal restarts.
- If the portal stops between saving invoices and its last look, a rate or settings edit made in that instant waits for the next run.
- An outage longer than a week leaves the earlier weeks to be run by hand.
- Repricing still gives up after five failures. That now raises a health alert.
