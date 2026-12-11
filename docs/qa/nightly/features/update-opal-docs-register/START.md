/opal-feature

## Idea
Update Opal Docs Register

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
Nothing yet. The one recorded task ("Update Excel Sheet to include all
documentation required") is explicitly an organising job on the existing
Excel register in SharePoint — not a coding task.

## Start here
There is no portal code to open yet because this isn't a coding task today.
If the team later wants the register itself inside the portal (e.g. as a
document-type checklist feeding the Resource Hub or onboarding), the nearest
existing pattern to copy is the document-type metadata already used by
`backend/resource-*.js` (Resource Hub) or the per-document-type tracking in
the onboarding policies under `backend/onboarding-policies/`.

## Done means
No test to pass yet — this is SharePoint/Excel work, not a repo change.
If it becomes an in-portal feature, "done" is a new test under
`backend/tests/` reaching evidence label `proven`.

Tracker: 45c66127-e21b-47c5-be70-6c9c61952126
