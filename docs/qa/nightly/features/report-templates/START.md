/opal-feature

## Idea
Report Templates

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
FCA: `backend/fca-routes.js` + `backend/fca/`. Progress Letter:
`backend/letter-routes.js` + `backend/templates/progress-report-map.js`.
Client Agreement Form: no confirmed location — closest candidate is the
`service_agreement` entry in `backend/templates/catalogue.js` /
`backend/templates/service-agreement-map.js`, unconfirmed. Shared surface:
`backend/templates-routes.js`, `frontend/current/templates.js`, reached from
the Resource Hub's Templates destination.

## Start here
FCA and Progress Letter are well tested and guarded — no action needed there
beyond normal feature work. (A stale claim about recent commit activity here
was corrected 2026-12-30: zero commits have touched any FCA/letter/templates
file since 2026-12-17, the thirteenth consecutive night of that being true —
re-confirmed by `git log --since="14 days ago"` against these paths.) The
concrete gap: confirm whether "Client Agreement Form"
means the `service_agreement` template in `backend/templates/catalogue.js`
(open it and read `backend/templates/service-agreement-map.js` next to the
FCA/progress-report maps to compare shape) — if it does, say so in the
tracker; if it's something else entirely, locate that code instead. Once
confirmed, generate one real agreement document in a browser and check it
matches `backend/service-agreements/templates/service-agreement-v2.2.docx`.

## Done means
A person confirms the Client Agreement Form mapping in the tracker, and one
browser-based document generation per task (FCA, Progress Letter, Client
Agreement) is logged in `docs/qa/BROWSER_QA_RESULTS.md` or covered by an E2E
spec. Evidence label should then move from `tab-unproven` to `proven`.

Tracker: 91ae30e7-9cda-4198-956f-8b9cdf043003
