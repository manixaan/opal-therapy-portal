# Local staging

The portal on this machine, started the way Azure starts it, with synthetic data only.

```bash
npm run local:staging
```

Open **http://opal-staging.localhost:5040** in Chrome or Edge. Stop it with Ctrl+C. Data is
kept between runs.

| Option (after `--`) | Effect |
|---|---|
| `--ref main` | Run local commits. The default is `origin/main` as last fetched. Uncommitted edits are never included. |
| `--env production` | Run with `NODE_ENV=production` instead of `staging`. |
| `--reset` | Delete this copy's data and seed it again. |
| `--offline-ai` | Allow Opa offline, stop answering while Wi-Fi is off, and let Safari sign in. Also adds two made-up Opal Assist chats to take offline. Uses its own database, `opal_local_offline_demo`. See [`offline-assist/README.md`](../offline-assist/README.md). |

## Sign-ins

| Account | Role | Data |
|---|---|---|
| `ann.demo@opal-demo.test` | owner | three weeks of calendar, clients, draft invoices |
| `ben.demo@opal-demo.test` | therapist | his own calendar in the same practice |
| `owner@`, `admin@`, `therapist@opaltherapy.dev` | as named | Resource Hub, learning, onboarding |

The test passwords are at the top of `backend/scripts/seed-invoicing-demo.js` (first two) and
`backend/setup/seed-users.js` (the others). They exist only in this database.

## What matches the hosted apps

- The code is exported from a git commit with the same contents as the CI bundle (no tests, no `.env`).
- `backend/startup.sh` runs migrations and then the server. Startup stops if either fails.
- `NODE_ENV` is strict: required settings are checked at boot, cookies are Secure, foreign origins are refused.
- A small proxy stands in for Azure's TLS terminator.
- Remote-write flags are off, as in `deploy/staging-provision.sh` and `deploy/prod-provision.sh`.

## What does not

- **Splose, Outlook, Microsoft sign-in, Xero, Google Maps, email and AI are disconnected.** Their
  screens show errors or "not connected". Invites fall back to copy-link mode.
- Live feature flags can differ from the provisioning scripts. This copy does not read Azure.
- Uploaded files go to a local folder instead of Azure Blob Storage.
- It uses the Postgres and Node versions installed here.
- The app builds links as `https://opal-staging.localhost:5040/…`. Change `https` to `http` to open one.

## Isolation

- `backend/.env` is never read, and no setting is inherited from your shell. Encryption keys are
  generated on first run and kept in `.local-staging/` (gitignored).
- `scripts/local-staging/network-guard.js` blocks every server connection that leaves this machine,
  and keeps the portal off the local network. Your browser can still load Google Fonts.
- It only uses the database `opal_local_staging_demo` (`opal_local_offline_demo` with `--offline-ai`).

To remove it completely, stop it, then run `dropdb opal_local_staging_demo` and delete `.local-staging/`.
