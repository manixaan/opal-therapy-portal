# Employee Personal Page (My Profile Tab)

- Tracker stage: idea
- Tracker environment: none
- Evidence label: **built-untested**
- Addressed since the last audit (**2026-11-30**, commit `db75b44`): **no** — not touched.
- Created: yes.

## Located files
- `backend/profile-routes.js` — leave requests, CPD activities, documents, credential
  reminders, notification preferences.
- `backend/credential-reminder.js` — the "finish your credentials" nudge shown on this tab.
- Frontend: `frontend/current/profile.js`, the `PROFILE`/My Profile block in `mockup_v3.html`.

## Guard check
- `profile-routes.js:61` — `GET /api/profile/leave` behind `requireAuth`.
- `profile-routes.js:261,282` — approve/reject behind `requireAuth` + inline `canApprove(req.user)` (owner/admin only per the file's own RBAC comment at line 13).
- `profile-routes.js:303` — `DELETE /api/profile/cpd/:id` restricted to the draft's own author in the handler body.
No unguarded route found.

## Tests and results
- **No `backend/tests/profile-routes.test.js` and no `backend/tests/integration/*profile*.itest.js` exist.** Grepped the whole unit and integration suite for "cpd" and "leave" — every hit is an incidental mention in an unrelated test file, not a profile-routes test.
- Browser QA row I: "Setup card + profile sections render; no fake-success strings in the served build; disabled features read 'Coming soon'/'Preview only — not saved' — 3/3." Per the last audit's own note, this row is dated 2026-08-01 and describes leave/CPD as "Preview only — not saved" — that predates the real feature (`profile.js` now wires real calls), so it is **stale evidence**, not current proof the tab renders correctly today.

## Open tasks from the tracker
- **Review Portal Structure** (todo) — "review the portal structure for my profile TAB
  ... what the features are if they all the buttons and all the things are operational
  and [laid] out in a very [user-friendly way]."

## Disagreement
Tracker stage `idea` is close to right here — the code is real and correctly guarded,
but there is genuinely zero automated test coverage of the leave/CPD approval round
trip, which is a real gap worth flagging on its own regardless of the tracker stage.
