/opal-feature

## Idea
A master doc that exists on onedrive with all accounts login details for all portals in use.

## Why
Forgetting passwords, confusion surrounding login details.

## Who uses it
Owner/Admin

## What they see
(not yet written in the tracker)

## What should happen
(not yet written in the tracker)

## Outcome
All login details will be contained in one area accessed by relevant parties.

## Decisions
(none recorded)

## Where it lives today
Nothing yet. This is described as a document on OneDrive, not a portal
feature — there is no password/credential-vault code anywhere in this repo.

## Start here
Before writing any code, get a decision from the team on whether this stays
a OneDrive document (in which case there is nothing for a Claude Code
session to build) or becomes an in-portal credential vault. If it's the
latter, the nearest existing pattern to copy is the professional-credential
expiry tracking in `backend/app-routes.js` (table `credentials`) — but that
stores expiry metadata, not secrets, and would need its own encryption-at-
rest design (see `backend/onboarding-crypto.js` for the repo's existing
pattern for encrypting sensitive onboarding fields) before anyone builds a
real secrets store here.

## Done means
There is no test to pass yet — this needs a product decision before any
code or test is written. If it becomes a coded feature, "done" is a new
`backend/tests/<feature>.test.js` covering create/read/guard for the vault
reaching evidence label `proven`.

Tracker: f1e01029-71d9-46fa-acc1-1c955cd86da2
