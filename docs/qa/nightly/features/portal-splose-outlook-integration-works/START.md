/opal-feature

**Idea**: Portal - Splose - Outlook | Integration Works

**Why**: (not yet written in the tracker — see task notes below)

**Who uses it**: (not yet written in the tracker)

**What they see**: (not yet written in the tracker)

**What should happen**: (not yet written in the tracker)

**Outcome**: (not yet written in the tracker)

(No decisions recorded.)

**Multi Calendar Rules task notes** (verbatim, condensed from the
tracker's three revisions): "...whenever you pick a new client and create
a session it automatically calculates the travel from the home base... if
you don't assign the next session it just assumes you're going back
home... every single time you change something in the portal there should
be an indication saying that these changes are saved in the portal yet are
not synced into Splose... the system should work itself out... to make
sure that both Outlook... and the portal are the exact same[;] Outlook is
essentially the third calendar in all of this... we haven't yet decided
what the Outlook calendar may look like... I want you to kind of document
them as checkpoints to confirm the workflow that is built and stress test
with different types of examples to see... where the calendar might have a
bug... I do not want the state workflow rule[s] as single plane English
reference that's not a to-do list it's more just we need to confirm that
whatever we are designing is in operation and working"

## Where it lives today

Calendar/booking/travel/Splose-sync/Outlook-sync are all built, guarded,
and pass 929 unit + 138 integration tests (see STATUS.md for file list).
This is the single most actively developed subsystem in the repository
right now (149 commits in the last 2 weeks).

## Start here

This card is a verification task, not a build task — the tracker's own
notes say so explicitly. Open the Calendar tab locally, book a client, and
walk through: (1) travel time auto-calculates from home base, (2) the
"changes saved but not synced" indicator appears after an edit, (3) a
Splose-side change reconciles back into the portal via the Sync button,
(4) an Outlook event created outside the portal lands in "To check". Log
the result in `docs/qa/BROWSER_QA_RESULTS.md` with today's commit hash,
since the existing entry is 4 months stale.

## Done means

A new, dated row in `docs/qa/BROWSER_QA_RESULTS.md` covering the four
checks above, against the current commit. No new automated test is
needed — the gap is specifically the browser walkthrough, not test
coverage.

Tracker: eba1c6a7-3ba4-420f-acf4-1c5838991138
