/opal-fast-change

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

## Where it lives today
Nothing yet — there is no code for this in the opal-therapy-portal repository.
It is a document to create on OneDrive, not a portal feature.

## Start here
This is not a coding task. The tracker's own next_action is "Create the
OneDrive master password document directly" — do that in OneDrive, not in
this repository. No file, route, or test applies. If this later becomes an
in-app credential vault instead of a OneDrive document, that would start as
a new owner-only route in its own `*-routes.js` file, guarded
`requireRole('owner')`, following the pattern in
`backend/resource-library-routes.js`.

## Done means
Nothing in this repository changes. If it becomes a portal feature, done
means a passing integration test for the new route, reaching `proven`.

Tracker: f1e01029-71d9-46fa-acc1-1c955cd86da2
