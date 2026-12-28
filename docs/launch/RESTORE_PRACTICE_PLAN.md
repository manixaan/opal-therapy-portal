# Backup restore practice

**Status: not run. Nothing here is authorised yet.** Every gate starts at STOP.

| Phase | What happens | Status |
|---|---|---|
| **1. Restore and compare** | Azure makes a separate copy of the test database. We compare it with the original, then delete it. The portal never connects to it. | Blocked until Gates 1–9 are GO |
| **2. Portal on a copy** | A portal runs against a restored copy. | **Not approved.** Needs its own plan, see below |

Phase 1 answers: *can Azure give us back the right data, with the right settings around it?*
It does **not** tell us how long a full recovery takes. That needs Phase 2.

**This plan replaces two older restore drills. Do not follow either:**
- `deploy/AZURE_DEPLOYMENT.md` §6.2 uses the live server's names and connects the portal to the copy.
- `PRODUCTION_ENVIRONMENT_CUTOVER_PLAN.md` §10 only spot-checks row counts, and has no gates.

**Who:** Antony runs every Azure step. Claude is blocked from Azure in this project and can only check results pasted back.

## Do not assume the test site is harmless

- **It may hold real information.** `docs/audit/SECURITY_PRIVACY_READINESS_AUDIT.md` (July 2026) found live Splose data and a real mailbox there. Treat the copy as confidential.
- **It may be connected to real services.** The set-up scripts switch Outlook and Splose writing off, but live settings can be changed later and have not been checked.
- **Email has no safe-recipient list.** If email is set up, the portal can send to real people.

## What Azure does and does not copy

From Microsoft's [backup and restore guide](https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/concepts-backup-restore), read December 2026.

| Item | On the copy | What we do |
|---|---|---|
| The original server | Not overwritten. A restore always makes a new server | Confirm it is unchanged afterwards |
| Server settings ("parameters") | **Not copied** | Compare, Step 4 |
| Firewall rules, private endpoints, virtual network rules | **Not copied** | Compare, Step 4 |
| Public or private access | **Cannot be switched by a restore.** A public server restores as public | Note it. A restore cannot be used to go private |
| Logins and permissions | Microsoft says to check them | Compare, Step 5 |
| Alerts | Microsoft says to set them up | Compare, Step 4 |
| High availability, read replicas | Not carried over | Note whether the original has either |
| Size, storage, backup retention | Same as the original | Confirm, Step 4 |

Microsoft's guide does not say whether the admin password carries over, or what the copy costs. Those are gates, not assumptions.

## Phase 1 gates

Fill in every row **before Step 1**. One STOP or "don't know" stops the practice.

| # | Gate | GO only if | STOP if | GO/STOP, evidence, date |
|---|---|---|---|---|
| 1 | **Authorization** | Antony has approved this run in writing: date, server names, spending limit, and deletion of the copy | Approval is assumed or is for something else | STOP |
| 2 | **Data sensitivity** | Someone has stated what the test database holds. If any of it is real, Antony accepts a short-lived confidential copy in the same Azure account and region | Nobody knows what it holds | STOP |
| 3 | **Access** | The original shows **public access**, which Steps 3 and 5 rely on. Only named people can manage the resource group. The operator can create, compare and delete the copy. The admin password is read from the key vault, never pasted or saved. The Step 5 tools, certificate file and key vault sign-in are ready | The original is private: this plan does not cover that. Or a shared login, unknown people with access, or the password must be typed into a file or chat | STOP |
| 4 | **Integrations and scheduled jobs** | No app's `DB_HOST` will be changed. The copy will not allow "any Azure service" | Anyone plans to point any portal, script or tool at the copy, other than the read-only check in Step 5 | STOP |
| 5 | **File storage** | Everyone understands that uploaded files are not part of this restore, and nothing will open, copy or change them | The practice is expected to prove files can be recovered | STOP |
| 6 | **Xero, Microsoft and Splose connections** | The saved connection keys on the copy will not be read, used or refreshed | Anyone plans to connect, sync or refresh from the copy. See "Why Phase 2 is blocked" | STOP |
| 7 | **Rollback** | The current firewall rules on the original are written down, so the one temporary rule can be removed. No release to the test site is planned that day | The starting state is not recorded, or a release is due | STOP |
| 8 | **Cleanup** | A named person will delete the copy the same day, with a set time and a backup person. Antony has agreed in writing that the backup person may delete the copy, and only that exact name, if Antony cannot be reached by the set time | Nobody is free to finish it | STOP |
| 9 | **Cost** | An estimate for a server of the original's size and storage, from Azure's pricing calculator, is written down and is under the approved limit. The operator has budget access to check it later | The price is unknown or over the limit | STOP |

**Stop straight away, at any step, if:** a name contains `prod`; a name does not match the table below; the copy asks to replace the original; real client details appear on screen; or the original test site stops working.

| | Exact name |
|---|---|
| Resource group | `opal-portal-staging-rg` |
| Original test database server | `opal-portal-staging-pg` |
| Temporary copy | `opal-portal-staging-pg-drill` |
| Key vault | `opal-portal-stg-kv` |

These names come from `deploy/staging-provision.sh`. Confirm them in Azure.

## Phase 1 steps

### Step 1. Leave two time markers

We use sign-ins, because the portal already records their time. Do not add calendar blocks: they could be sent to a real Outlook or Splose calendar.

1. Sign out of the test site, then sign in. Write down the time. This is **marker A**.
2. Wait 10 minutes. Write down the time in UTC (Perth time minus 8 hours). This is the **restore time**.
3. Wait another 10 minutes. Sign out and in again. This is **marker B**.
4. Wait 10 minutes, so the backup includes marker B's period too.

The copy should contain **A but not B**.

### Step 2. Restore

1. In the [Azure portal](https://portal.azure.com), open `opal-portal-staging-pg`.
2. On **Overview**, choose **Restore**. Write down the **earliest restore point**.
3. Choose **Custom restore point (UTC)** and enter the restore time. Azure asks for **UTC**, not Perth time.
4. Name the new server `opal-portal-staging-pg-drill`. Leave everything else as it is.
5. On the review page, check the name and region against Gate 1. If Azure shows a price, check it against the estimate in Gate 9. **If the name or region differs, or the price is higher, stop.**
6. Create it. Write down the start time, and the finish time when Azure says it is complete.

If the restore fails, write down the error, check that no part-made copy is left, and stop.

### Step 3. Let one computer in

On **each** server, open **Networking** and add one rule named `restore-drill-temp` for your own IP address only. Then **wait five minutes**: Microsoft says a rule can take that long to work.

On the copy, leave **"Allow public access from any Azure service"** **off**. Microsoft says that option also lets in other customers' Azure services.

### Step 4. Compare the settings around the database

Look at both servers side by side in Azure. Change nothing.

| Compare | Where | Original | Copy | Difference explained? |
|---|---|---|---|---|
| Version, size, storage, region | Overview, Compute + storage | | | |
| Backup retention and redundancy | Compute + storage | | | |
| High availability and replicas | High availability, Replication | | | |
| **Server settings changed from default** | Server parameters | | | |
| **Network:** public or private | Networking | | | |
| **Network:** every firewall rule | Networking | | | |
| **Admin login** and sign-in method | Overview, Authentication | | | |
| **Alerts:** rule, limit, who is told | Monitoring, Alerts | | | |
| Diagnostic logs | Monitoring, Diagnostic settings | | | |

For each difference, write down what would have to be put back in a real recovery. **That list is one of the main results of this practice.** Do not fix differences on the copy.

### Step 5. Compare the data, logins and permissions

This reads only. It prints counts, sign-in times, settings, database login names and permissions. It does not print client details, emails or passwords.

First, prepare Microsoft's security certificates once, following [their guide](https://learn.microsoft.com/en-us/azure/postgresql/security/security-tls-how-to-connect), and save them as `~/azure-postgres-roots.pem`. This proves you are talking to the real server.

Then put your restore time in the first line and paste the whole block into Terminal.

```bash
(
set -eu
RESTORE_UTC='YYYY-MM-DD HH:MM:SS'
case "$RESTORE_UTC" in 20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]\ [0-9][0-9]:[0-9][0-9]:[0-9][0-9]) ;; *) echo 'Set RESTORE_UTC first.'; exit 1;; esac
export PGSSLMODE=verify-full PGSSLROOTCERT="$HOME/azure-postgres-roots.pem"
test -s "$PGSSLROOTCERT" || { echo 'Certificate file is missing.'; exit 1; }
PGPASSWORD="$(az keyvault secret show --vault-name opal-portal-stg-kv --name db-password --query value -o tsv)"
export PGPASSWORD PGOPTIONS='-c default_transaction_read_only=on -c TimeZone=UTC'
OUT="$(mktemp -d)"
echo "Results folder: $OUT"
for S in opal-portal-staging-pg opal-portal-staging-pg-drill; do
psql -X -At -F ' | ' -h "$S.postgres.database.azure.com" -U opaladmin -d opal_portal \
  -v ON_ERROR_STOP=1 -v restore="$RESTORE_UTC" > "$OUT/$S.txt" <<'SQL'
\echo == rows now, and those created up to the restore time
SELECT 'users', count(*), count(*) FILTER (WHERE created_at <= :'restore') FROM users;
SELECT 'events', count(*), count(*) FILTER (WHERE created_at <= :'restore') FROM events;
SELECT 'invoices', count(*), count(*) FILTER (WHERE created_at <= :'restore') FROM invoices;
SELECT 'case_note_drafts', count(*), count(*) FILTER (WHERE created_at <= :'restore') FROM case_note_drafts;
\echo == history up to the restore time (must match exactly)
SELECT 'audit_logs', count(*), max(created_at) FROM audit_logs WHERE created_at <= :'restore';
\echo == sign-ins within an hour of the restore time (markers)
SELECT 'sign-in', created_at FROM audit_logs WHERE action = 'login_success'
  AND created_at BETWEEN :'restore'::timestamp - interval '1 hour' AND :'restore'::timestamp + interval '1 hour' ORDER BY 2;
\echo == migrations (must match exactly)
SELECT count(*), md5(string_agg(m::text, '' ORDER BY m::text)) FROM schema_migrations m;
\echo == tables and columns (must match exactly)
SELECT count(*), md5(string_agg(concat_ws(':', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)), ',' ORDER BY c.relname, a.attname))
  FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped;
SELECT 'functions', count(*), md5(string_agg(pg_get_functiondef(p.oid), ',' ORDER BY p.oid::regprocedure::text)) FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p') AND NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.objid = p.oid AND x.deptype = 'e');
SELECT 'indexes', count(*), md5(string_agg(indexdef, ',' ORDER BY indexdef)) FROM pg_indexes WHERE schemaname = 'public';
SELECT 'constraints', count(*), count(*) FILTER (WHERE NOT convalidated), md5(string_agg(conrelid::regclass || conname || pg_get_constraintdef(oid), ',' ORDER BY conrelid::regclass::text, conname)) FROM pg_constraint WHERE connamespace = 'public'::regnamespace;
SELECT 'triggers', count(*), md5(string_agg(pg_get_triggerdef(oid), ',' ORDER BY pg_get_triggerdef(oid))) FROM pg_trigger WHERE NOT tgisinternal;
\echo == extensions
SELECT extname, extversion FROM pg_extension ORDER BY 1;
\echo == logins
SELECT rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolvaliduntil FROM pg_roles ORDER BY 1;
\echo == login groups
SELECT r.rolname, m.rolname, a.admin_option FROM pg_auth_members a
  JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member ORDER BY 1, 2;
\echo == owners and permissions
SELECT datname, pg_get_userbyid(datdba), datacl FROM pg_database WHERE datname = current_database();
SELECT nspname, pg_get_userbyid(nspowner), nspacl FROM pg_namespace WHERE nspname = 'public';
SELECT pg_get_userbyid(relowner), relkind, relacl, count(*) FROM pg_class
  WHERE relnamespace = 'public'::regnamespace GROUP BY 1, 2, 3 ORDER BY 1, 2, relacl::text;
\echo == settings stored per login or database
SELECT coalesce(d.datname, 'all'), coalesce(r.rolname, 'all'), s.setconfig FROM pg_db_role_setting s
  LEFT JOIN pg_database d ON d.oid = s.setdatabase LEFT JOIN pg_roles r ON r.oid = s.setrole ORDER BY 1, 2;
\echo == server settings
SELECT name, setting, unit FROM pg_settings WHERE source NOT IN ('client', 'session') ORDER BY name;
SQL
done
echo "Sign-ins seen on each server:"; grep '^sign-in' "$OUT"/*.txt | sed "s|$OUT/||" || true
echo "Differences (< original, > copy):"
diff "$OUT/opal-portal-staging-pg.txt" "$OUT/opal-portal-staging-pg-drill.txt" && echo "None" || true
echo "Full results: $OUT"
)
```

- **If the connection times out**, wait five minutes and check the temporary rule. That is the network, not the login.
- **If the copy rejects the password, stop.** Do not reset any password without a new decision. Record it: a real recovery would hit the same problem.
- First check that **both** markers appear on the original. If one is missing there, the sign-in was not recorded, and the markers cannot be used.
- If the original has both, but the copy has neither or both, the restore time was probably wrong. Go to Step 6, then start again with a new approval.
- In "rows", the first number may differ, because the original kept working. The second counts only what existed at the restore time, so it should match. It can be lower on the original if something was deleted since. **Explain every difference in the second number.**
- The settings list leaves out `TimeZone`, `default_transaction_read_only` and any setting this login is not allowed to see. Compare those by eye in **Server parameters**, Step 4.
- Some server settings, such as file locations, always differ. Explain each one.

### Step 6. Clean up

Do this even if an earlier step failed.

1. Save the evidence below. Delete the results folder named at the start of Step 5's output, even if the script stopped early.
2. Open the server ending in **`-drill`** and check the full name: `opal-portal-staging-pg-drill`.
3. **Ask Antony for a final yes**, or use the written agreement in Gate 8 if Antony cannot be reached by the set time. Then choose **Delete** and type that name. Treat this as permanent.
4. On the original, remove only the `restore-drill-temp` rule. Compare the rules with the list from Gate 7.
5. Check that the test site's `/ready` page still shows `"ready":true`.
6. The next day, check that the copy is gone and is no longer adding cost.

Microsoft says a deleted server's backup may be kept for [five days](https://learn.microsoft.com/en-us/azure/postgresql/backup-restore/how-to-restore-deleted-server). Assume the confidential copy's backup lasts that long, or longer if backups on the original are set to be immutable. Check that before Gate 2.

## Phase 1 evidence

| Evidence | Result |
|---|---|
| All nine gates GO, with who and when | |
| Earliest restore point, and restore time in UTC | |
| Azure restore started and finished | |
| Marker A present, marker B absent | |
| History count and latest time match exactly | |
| Users, events, invoices and case notes created up to the restore time: match, or each difference explained | |
| Migrations, columns, functions, indexes, constraints and triggers match exactly | |
| Logins, groups, owners and permissions: each difference explained | |
| Server settings: each difference explained | |
| Network rules: each difference listed | |
| Alerts: each difference listed | |
| List of things to rebuild by hand in a real recovery | |
| Original still ready, temporary rule removed | |
| Copy deleted, cost stopped | |
| Problems found | |

**Phase 1 passes only when every row is filled in, the exact matches match, and no difference is unexplained.** A restore that finishes is not enough.

## What Phase 1 does not prove

- **Full recovery time.** It times only how long Azure took to make the copy.
- **That the portal works** on a restored database.
- **That every record is right.** It compares counts and structure, not each row.
- **Saved tax and bank details.** They need a separate key from the key vault, which is not tested.
- **Uploaded files.** They are stored separately. The live set-up script keeps deleted files for 30 days; the test one does not set this.
- **Losing the key vault, the region or the Azure account.**
- **The live database.** Its data, size and settings differ.

## Phase 2: portal on a copy (blocked)

**Do not change the test site's `DB_HOST` to a restored copy.** An earlier version of this plan said to. That was unsafe.

### Why Phase 2 is blocked

Starting the portal is not a read-only act. As soon as it starts, it:

- updates the database structure if its code is newer than the copy (`backend/startup.sh`)
- starts its scheduled jobs: Outlook and Splose checks, invoice drafts, Xero payment checks, and clean-up jobs that can delete stored files (`backend/server.js`, `backend/billing/run-jobs.js`)
- can use the connections saved **inside** the restored database, even if its settings look empty
- can repeat old work. Something sent after the restore time still looks unsent on the copy

**Xero is a particular risk.** Xero replaces the renewal key each time it is used (`backend/xero-api.js`). If the copy uses it, the original may be left with a dead key and lose its connection. Microsoft sign-ins may have the same problem.

### Phase 2 gates

A separate plan must be written, reviewed and approved. All of these must have evidence:

| Gate | GO only if |
|---|---|
| **Phase 1** | Passed, with evidence |
| **Authorization** | Antony separately approves Phase 2, its cost and its cleanup |
| **Data sensitivity** | Made-up data only, or a written decision on who may see real data and for how long |
| **Access** | A separate portal is used, not the test site. Only named testers can open it |
| **Integrations** | Outside connections are blocked by the network and shown to fail. Switches alone are not enough: Xero reading is on by default, and email has no off switch of its own |
| **Scheduled jobs** | Every job is listed and shown to be off or harmless. There is no single off switch today |
| **File storage** | It uses its own empty storage. It cannot reach the test or live files |
| **Xero and Microsoft keys** | Saved connections are removed from the copy **before** the portal first starts. The original is checked afterwards and still connects |
| **Queued work** | Unsent changes on the copy are cleared or shown unable to send |
| **Rollback** | The test and live sites are never changed, so there is nothing to switch back |
| **Cleanup and cost** | The portal, storage and database have an owner, a deletion time and a spending limit |

Only Phase 2 can measure recovery time: from "we need to recover" to a person signing in and working, including rebuilding the settings found in Phase 1. Until then, **recovery time is unknown.**

## After Phase 1

1. Record the result here. In `deploy/EXTERNAL_ACTIONS_CHECKLIST.md`, note "restore and compare passed" on item 15. **Do not tick it** as a full recovery test.
2. Look, without changing anything, at whether the live database has the backups, settings and alerts it should.
3. Decide whether Phase 2 is worth its cost and risk.

For a real emergency on the live portal, use `PRODUCTION_ROLLBACK_AND_RECOVERY.md`. **That guide does not yet cover** firewall rules, server settings, saved Xero and Microsoft connections, or work that could be repeated. Read "Why Phase 2 is blocked" first.
