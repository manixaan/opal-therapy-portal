# Tighter database access

**Status: prepared, not applied.** Do it after the restore practice has worked, on staging first, outside working hours.

Two changes, done and checked separately:

| | Today (set by the scripts; live values not checked) | After |
|---|---|---|
| **Login** | The portal signs in as the server's administrator, `opaladmin` | It signs in as `opal_app`, which can use the portal's own data and nothing else |
| **Network** | Any Azure service, including other companies', may try to connect | Only the addresses the portal sends from |

## What was tested, and what was not

Rehearsed on 28 December 2026 on a made-up local database, with [db-app-login.sql](../../deploy/db-app-login.sql):

- 60 database tests (alerts, overnight drafts, interrupted Splose sends) pass when signed in as `opal_app`.
- It can add a table or column, which the portal's updates need when it starts.
- It is refused when it tries to make a login or a database, change a server setting, or read passwords.
- Running the script twice is safe.

**Not tested:** Azure itself. There the administrator has fewer powers than on a Mac, so the script could be refused. It is all-or-nothing: if it stops, nothing has changed.

## Part 1: the login

Antony runs these. Claude is blocked from Azure in this project. Replace nothing by hand except where it says so.

1. Write down the current `DB_USER` value from the web app's *Environment variables*. That is the way back.
2. Allow your own computer under the database's *Networking*, temporarily.
3. Make a new password and save it in the key vault as a **new** secret, `db-app-password`. Leave `db-password` alone.
4. **Stop** the web app, then run `db-app-login.sql` as the administrator. The last two rows must both say `t`.
5. In *Environment variables*, set `DB_USER` to `opal_app` and point `DB_PASSWORD` at the new secret. Then **start** the web app.
6. Open `/ready`. It must say `"database":"ok"` and `"migrations":"ok"`. Sign in, open the calendar, move an event and put it back.
7. Remove your computer's temporary network rule.

**Go back:** set `DB_USER` and `DB_PASSWORD` to their old values. The administrator can still use every table, so nothing needs undoing in the database.

**After a restore:** check that `opal_app` exists on the restored server, or run the script again.

## Part 2: the network

1. In the web app's *Networking* page, note every **outbound address**, including the "additional" ones.
2. In the database's *Networking* page, add a rule for each. Leave the existing "allow Azure services" setting on for now.
3. Turn "allow Azure services" off and save.
4. Check `/ready` straight away, then again after 10 minutes.

**Go back:** turn "allow Azure services" on again.

**Limits.** Those addresses are shared with other customers on the same part of Azure, and they can change if the app's plan changes: the portal would then lose its database until the new ones are added. The alert "not ready" would say so. A private network avoids both, but the current server was made with public access and needs a separate plan.
