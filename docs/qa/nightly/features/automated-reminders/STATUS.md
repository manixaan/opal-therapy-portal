# Automated Reminders

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **split — see breakdown**
- Created (any located code): yes
- Addressed this window (commits touched its files): yes

## Located files
- Client Appt Reminders: NONE. Broad grep for "reminder" across backend/*.js, backend/billing/*.js, frontend/current/*.js/*.html (excluding archive) finds only employee-credential reminders, onboarding reminders, and the therapist's own personal task/reminder list (snapshot-routes.js) — none client-facing. No SMS/notification-provider dependency (Twilio/SendGrid/Nexmo) in backend/package.json.
- Therapist Snapshot: backend/snapshot-routes.js (personal reminders/tasks + /api/snapshot/billable-hours); frontend/current/reports.js ("Daily & Weekly Snapshot" panel — _rptMetrics/_rptApplyHours compute utilisation; reportPanelGenie() is the minimise animation, called from the panel's own open/close paths).

## Guard check
Client reminders: n/a, nothing exists. Snapshot: router.use('/api/snapshot', requireAuth) only, but the file's own header comment documents it as strictly user-scoped (WHERE user_id = req.user.id, no cross-user access for any role) — matches the CLAUDE.md "self-scoped by design" exception by name. Not broken.

## Tests and results
- Client reminders: none exist, none possible.
- Snapshot unit: frontend-stage3-guards.test.js (299 PASS) and assessment-surface-guards.test.js (85 PASS) are asset-pin guards only, not behavioural tests — zero unit test exercises _rptMetrics/reportPanelGenie directly.
- Snapshot integration: tests/integration/snapshot.itest.js and snapshot-billable-hours.itest.js -> 9/9 PASS, run tonight against therapy_scheduler_audit.

## Browser / E2E evidence
Client reminders: none. Snapshot: docs/qa/BROWSER_QA_RESULTS.md has no entry mentioning "snapshot", "report panel" or "utilisation"; no e2e spec names it either.

## TODO/FIXME found
None found in either file.

## Open tasks (from tracker)
- Automated Client Appt Reminders — todo
- Therapist Snapshot — todo

## Commits in the change window touching this feature
- reports.js and snapshot-routes.js both changed multiple times in the window (v9 through v14 asset bumps) — actively maintained, alongside the invoicing/billing work that reads the same billable-hours data.

## Disagreement with tracker
The client-reminder half matches tracker stage "idea" (nothing built). The Snapshot half does not — it is substantially built and under active development, which "idea" badly understates. The tracker tracks these as one card; recommend splitting it, as last night's audit already suggested.

_Last updated by nightly audit: 2026-11-30_
