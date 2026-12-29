# Two-step sign-in

A 6-digit code from an authenticator app, asked for after the password. Off for each person until they turn it on.

## For everyone

- **Turn it on:** open `/two-factor` (there is a link under the sign-in form). It takes about two minutes. Save the ten recovery codes it shows; they are shown once.
- **Every sign-in** then asks for a code, unless you tick "Don't ask again on this device for 30 days".
- **Lost phone:** type a recovery code instead, or ask an owner to press **Reset** beside your name at `/two-factor`.
- **New phone:** choose "Move to a new phone or app" at `/two-factor`. The old one works until the new one is confirmed.
- Changes are emailed to you, in case it was not you.
- Resetting your password does not turn it off.

## For the owner

- **Make it compulsory** with the app setting `TWO_FACTOR_REQUIRED_ROLES`, for example `owner,admin`. Those people then see only the set-up page until they finish. Everyone affected needs the iPhone build with the code box first.
- **Before resetting someone,** check it is really them, by voice or in person.
- **If no owner can get in,** someone with access to the server runs `node scripts/two-factor-reset.js <email> --confirm` from `backend/`.

- Set `TWO_FACTOR_REQUIRED_ROLES` only after the release has finished, including its database step.

## What it covers

| Way in | Asks for a code |
|---|---|
| Portal, email and password | Yes |
| iPhone app | Yes. Needs the build with the code box; older builds show a message and cannot sign in to an account that has it on |
| Opal tab in Outlook or Teams | Yes, after the Microsoft sign-in |
| Assist inside Word, Excel and Outlook | **No.** It relies on the Microsoft sign-in, so turn on Microsoft's own two-step sign-in as well |

Five wrong codes lock the step for 15 minutes. Someone who already knows the password can cause that lock on purpose.

Code: `backend/two-factor.js`, `backend/two-factor-routes.js`, migration 135. Tests: `tests/integration/two-factor.itest.js`.
