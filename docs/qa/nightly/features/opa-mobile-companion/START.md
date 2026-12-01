/opal-critical

**Idea:** Opa Mobile Companion
**Why:** (not yet written in the tracker)
**Who uses it:** (not yet written in the tracker)
**What they see:** (not yet written in the tracker)
**What should happen:** (not yet written in the tracker)
**Outcome:** (not yet written in the tracker)
**Decisions:** (none recorded yet)

**From the "Case Noting" task's own notes (verbatim):**
> at the moment we have created a series of little icons in the mobile application
> which is now on the testing device noting the other one is the calendar [...]
> now the case noting uses artificial Intelligence where it follows a strict
> clinical pathway as its dealing with sensitive data. Currently the pilot
> project is built. But rigerous testing is required to understand the case
> noting summarisation capability and its organisation and linking to the
> portal once the user is finished with their case note. [...] there will be
> no listing of what any sorts it'll just be testing so verifying the
> operation so no one will be doing any manual listing or writing down what's
> functional [...] no note taking it's just testing

## Where it lives today
`backend/case-note-routes.js` (AI case-note drafts, user-scoped), `backend/mobile-routes.js`,
`backend/mobile-calendar.js`, `backend/mobile-event-edit.js`, `backend/mobile-move.js`,
`backend/push/push-jobs.js`. The phone app's own UI is outside this repository.

## Start here
This is AI + clinical data, so treat it as CRITICAL. Open `backend/case-note-routes.js`
and trace one full generation: transcript in → `clinical-note-provider.js` → structured
narrative → `case-note-pdf.js`. Then, on the test device, walk the Case Noting checklist
in the tracker task (dictate → AI summary → save) and record pass/fail against each
checklist item there — this card explicitly asks for verification, not new code, unless
the walkthrough turns up a defect.

## Done means
The tracker's own checklist items for "Case Noting" are ticked (dictation, AI summary
accuracy, save-to-portal), and the two open decisions ("what makes a note good enough",
"what happens when the AI is unsure") are answered and recorded as tracker Decisions.
Automated evidence: `backend/tests/case-note-routes.test.js` and
`backend/tests/integration/case-note-workspace.itest.js` keep passing.

Tracker: e786d774-43bf-4a8b-826d-94bcb97a9613
