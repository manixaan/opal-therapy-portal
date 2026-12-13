/opal-feature

## Idea
Portal Onboarding Workflow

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
- `backend/onboarding-journey-routes.js`, `backend/onboarding-pack-routes.js` — the
  admin journey board API (offer letter preview/edit/download, mark-sent).
- `backend/onboarding-offer-docx.js` / `-offer-pdf.js` / `-offer-template.js` /
  `-offer-letter.js` / `-offer-email.js` — the Letter of Offer build.
- `backend/onboarding-contract-docx.js` — the dynamic employee contract (already
  reads the offer terms).
- `frontend/current/onboarding-journey.js` — the admin journey board UI.
- Nothing for SharePoint storage of the finalised documents.

## Start here
1. Decide what "store in SharePoint" should mean in practice (a live Graph API
   write, or a manual export step) — this is an open decision, not a missing
   line of code.
2. If a real write-path is wanted, follow the pattern in `backend/graph-mail.js`
   (the other Microsoft Graph integration already in the repo) for auth/token
   handling, and add it alongside `onboarding-pack-routes.js`'s mark-sent flow.
3. Separately — and the smaller, more valuable step first — open the admin
   journey board in a browser (owner login → Onboarding tab → an in-progress
   applicant), walk the preview/edit/download/send flow, and log a dated row in
   `docs/qa/BROWSER_QA_RESULTS.md`. This alone would move the feature to `proven`.

## Done means
A `docs/qa/BROWSER_QA_RESULTS.md` row covering the admin journey board (Letter of
Offer preview/edit/send), and — if SharePoint storage is confirmed as the real
requirement — a new integration test in `backend/tests/integration/` exercising
the write-path. Evidence label should then reach `proven`.

Tracker: 32b768b1-8bf3-40a6-9669-a8908922aa21
