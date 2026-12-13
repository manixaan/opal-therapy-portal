/opal-critical

## Idea

A master doc that exists on onedrive with all accounts login details for
all portals in use.

## Why

Forgetting passwords, confusion surrounding login details.

## Who uses it

Owner/Admin

## What they see

(not yet written in the tracker)

## What should happen

(not yet written in the tracker)

## Outcome

All login details will be contained in one area accessed by relevant
parties.

(No decisions recorded on this card.)

## Where it lives today

Nothing yet — described as a OneDrive document, not portal code.

## Start here

Do not start building this without an explicit decision first: the
tracker's own existing note already flags the real fork in the road —
stay a OneDrive document, or become an in-portal credential vault. If
the decision is "build it in the portal", treat it as CRITICAL from the
first line of code (it would store other people's login credentials) —
read `.claude/rules/backend-api.md` and `.claude/rules/database-migrations.md`
before writing anything, and look at how `backend/outlook-oauth.js` and
`backend/auth.js` already handle secrets at rest for a pattern to follow
rather than inventing a new one.

## Done means

No test applies while this stays a OneDrive document. If it becomes a
portal feature, "done" is encrypted-at-rest storage, an RBAC-guarded
route, and an integration test proving only owner/admin can read or write
entries — reaching `proven` only after that test passes.

Tracker: f1e01029-71d9-46fa-acc1-1c955cd86da2
