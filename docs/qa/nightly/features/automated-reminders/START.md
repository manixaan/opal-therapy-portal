/opal-feature

## Idea
24Hr Automatic Client Appt Reminders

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
(not yet written in the tracker)

## Where it lives today
- Client Appt Reminders: NONE. Broad grep for "reminder" across backend/*.js, backend/billing/*.js, frontend/current/*.js/*.html (excluding archive) finds only employee-credential reminders, onboarding reminders, and the therapist's own personal task/reminder list (snapshot-routes.js) — none client-facing. No SMS/notification-provider dependency (Twilio/SendGrid/Nexmo) in backend/package.json.
- Therapist Snapshot: backend/snapshot-routes.js (personal reminders/tasks + /api/snapshot/billable-hours); frontend/current/reports.js ("Daily & Weekly Snapshot" panel — _rptMetrics/_rptApplyHours compute utilisation; reportPanelGenie() is the minimise animation, called from the panel's own open/close paths).

## Start here
- These are two unrelated pieces of work under one card — consider asking the team to split it.
- Client Appt Reminders is a from-scratch build: decide the channel (SMS vs email), check whether a provider is already connected (none found tonight), and start with the smallest slice — one outbound reminder for one upcoming session, with the lead time read from a setting rather than hardcoded.
- Therapist Snapshot already works — the gap is proof, not code. Add a unit test for frontend/current/reports.js's _rptMetrics calculation (follow the pattern of an existing frontend-logic test), and record a browser walkthrough of the panel (open it, confirm the utilisation figure and minimise animation) in docs/qa/BROWSER_QA_RESULTS.md.

## Done means
For Snapshot: a unit test exercising _rptMetrics/_rptApplyHours and a browser QA entry for the panel, reaching evidence label proven. For Client Reminders: a working SMS/email reminder sent 24h (editable) before a session, with its own test.

Tracker: 398a0b36-a12f-4190-83e4-b3a8932b3b46
