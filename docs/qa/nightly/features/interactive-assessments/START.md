/opal-feature

## Idea
Interactive Assessments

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

## Task: Assessment Review
Explanation (verbatim): "This task is about reviewing, not building. Ann
will go through every assessment already listed in the Assessment tab. Only
Hudas 2.0 is fully set up today; the rest are pending or unconfirmed. Ann
sorts them into keep or remove, tracks down the original source material
for the keepers, and hands those originals to Anthony or Pauly to turn into
interactive workflows later."

## Where it lives today
`backend/assessments/definitions.js` is the register: WHODAS 2.0 fully
implemented (`backend/whodas/`), everything else explicitly
`source-required` with the exact missing documents named. This matches
Ann's task description already — the code and the human review line up.

## Start here
This task is a human review job, not a coding job — there is nothing to
"start" in code until Ann hands over source material for a kept
instrument. The one code gap worth a session: confirm the Assessment tab
itself renders correctly in a browser (no E2E spec or
`docs/qa/BROWSER_QA_RESULTS.md` entry covers it today) and record that in
`docs/qa/BROWSER_QA_RESULTS.md`, following the "I — Leave/CPD/documents"
entry's format as a model.

## Done means
A dated `docs/qa/BROWSER_QA_RESULTS.md` entry (or new `e2e/tests/` spec)
confirms the Assessment tab renders and lists WHODAS 2.0 as administrable
and the others as source-required — moving the label from `tab-unproven`
to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371
