/opal-critical

**Idea:** Report Templates

**Why:** (not yet written in the tracker)

**Who uses it:** (not yet written in the tracker)

**What they see:** (not yet written in the tracker)

**What should happen:** (not yet written in the tracker)

**Outcome:** (not yet written in the tracker)

(No decisions recorded; task notes for FCA, Progress Letter and Client Agreement Form are all empty.)

## Where it lives today

FCA: `backend/fca-routes.js`. Progress Letter: `backend/letter-routes.js`. Client Agreement Form:
`backend/templates-routes.js` + `backend/templates/service-agreement-map.js`. All three pass every
targeted unit and integration test re-run tonight, with zero failures; the gap is entirely human
proof, not code.

## Start here

No new code is needed. As an owner/admin in a browser (staging or local), run each flow through to
a real downloaded file: generate an FCA report and download it, generate a progress letter and
download it, generate a Client/Service Agreement via `/api/templates/documents/:id/export.docx` and
`.../export.pdf` and open both. Record pass/fail for each as a new row in
`docs/qa/BROWSER_QA_RESULTS.md`.

## Done means

Three new `docs/qa/BROWSER_QA_RESULTS.md` rows (FCA, Progress Letter, Client Agreement Form), all
pass. Evidence label moves from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
