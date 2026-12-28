# Seven improvements: where each one stands

28 December 2026. **None of the seven is complete.** Nothing here has been released, and no live setting has been checked. "Tested" below means on one Mac, with made-up data and a pretend Splose.

| # | Item | Done so far | Evidence | Still needed before it can be called complete | Who |
|---|---|---|---|---|---|
| 1 | **Restore practice** | Plan rewritten, reviewed and corrected | Branches `restore-plan-gates`, `restore-plan-fixes`. The comparison queries ran, read-only, on a made-up local database. | All nine gates in the plan are GO. The restore is run, the evidence table is filled in and the copy is deleted. Recovery **time** needs a second, separate exercise. | Antony |
| 2 | **Two-factor sign-in** | Every way in is listed. Nothing is built. | `docs/ARCHITECTURE_CURRENT.md`, section 3 | Decisions: the web address, and passkeys or Microsoft only. Then build it. Every way in, plus refusal, a lost device and password reset, must be tested. | Antony decides, then build |
| 3 | **Health alerts** | Nothing is built. Gaps are known: failed sign-ins and failed overnight drafts are not sent to Azure monitoring. | Audit, 27 December | A named person to receive alerts. The missing signals added. A deliberate failure on the test site reaches that person in an agreed time. | Antony, then build |
| 4 | **Database access** | Nothing changed. The scripts let in any Azure service, and the app signs in as the database administrator. | `deploy/prod-provision.sh` | The live rules are checked. The portal works, another Azure service is refused, and the app's login cannot administer the server. Do this after item 1. | Antony |
| 5 | **Load testing** | Draft pass and fail limits only | Audit, 27 December | Limits agreed. A local run finds slow queries. A run on a separate, production-like site with made-up data passes. | Antony approves the site and its cost |
| 6 | **Restart-safe jobs** | Overnight drafts, Splose sending and invoice runs are fixed on local branches | See below | See the gates below | Antony approves a release |
| 7 | **Architecture documents** | Current draft written, checked against the code and corrected | Branch `architecture-doc-checked` | Someone reads and approves it. Section 11, the live settings, is answered. The three old documents are marked as history. | Antony |

## Item 6 in detail

| Problem | Before | On the branch now | Branch |
|---|---|---|---|
| Overnight drafts lost to a restart | That night was skipped | Tried again until midnight. A lost Sunday is covered by the next night that works | `overnight-missed-sunday` |
| A Splose change stuck part-way | Never sent, not shown | Returned to the review list | `splose-late-send` |
| A send that freezes, then wakes after another took over | Client booked twice | The late one does not send | `splose-late-send` |
| Splose saves a booking but the answer is lost | Booked twice, or brought back and billed twice | Waits 3 minutes, looks in Splose, then links it or asks a person | `splose-late-send` |
| An edit made while an invoice run is working | Older amounts could win, silently | The run is done again, or says it could not finish | `invoice-final-save` |

**Gates before item 6 is complete**

1. Someone other than its author approves the three branches.
2. They are joined into a release and the full release checks pass. Only related tests have been run so far.
3. A staging check with writing to Splose off, and no real people.
4. Every running copy is on the new version. An older copy does not respect the new Splose lock.
5. The app is stopped on purpose, on a safe site, during an overnight run and during a send. Nothing is lost or doubled.
6. Item 3, so that a failure reaches somebody.

**Known limits, not solved**

- **A double booking in Splose is still possible in two rare cases.** First: a sender loses its database connection *and* freezes in the last moments before the request leaves. Second: Splose takes more than 3 minutes to save a booking it never answered. Splose offers no key that would rule this out. A duplicate is not imported by itself.
- An automatic cancel that has to wait those 3 minutes is not retried by itself. It stays in the review list as failed until someone presses Sync Splose.
- A sender that hangs for ever holds its change until the portal restarts.
- If the portal stops between saving invoices and its last look, a rate or settings edit made in that instant waits for the next run.
- An outage longer than a week leaves the earlier weeks to be run by hand.
- Repricing still gives up after five failures, with no alert.
