# Backup restore practice: test site only

**The question this answers:** if the portal's database were lost or damaged, could we get it back, and how long would it take?

**How it works:** Azure makes a second, separate copy of the test database as it was at a chosen time. We check that copy, briefly run the test site on it, switch back, and delete the copy.

**Who:** Antony, signed in to Azure with an account that can create and delete databases. Claude can check the results you paste back, but is blocked from running Azure commands in this project.

**Status:** not yet run.

## Safety rules

- Every name you touch must contain **`staging`**. If you see **`prod`**, stop.
- Restoring never overwrites the original. It creates a new server.
- The only thing deleted is the copy, whose name ends in **`-drill`**.
- Tell anyone using the test site that it will restart twice.
- Don't release anything to the test site during the practice.
- The copy costs money until it is deleted, so finish Step 7 the same day.

| | Name |
|---|---|
| Resource group | `opal-portal-staging-rg` |
| Original test database server | `opal-portal-staging-pg` |
| Temporary copy | `opal-portal-staging-pg-drill` |
| Test site | `opal-portal-staging` |
| Key vault | `opal-portal-stg-kv` |

## Step 1. Leave two markers

These prove that Azure went back to the exact time you asked for.

1. Sign in to the **test site** and add a calendar block with no client, titled `RESTORE TEST A`.
2. Wait 10 minutes. Write down the time: this is your **restore time**.
3. Wait another 10 minutes, then add a second block titled `RESTORE TEST B`.
4. Wait 10 more minutes so the backup catches up.

The copy should contain **A but not B**.

## Step 2. Restore the copy

1. In the [Azure portal](https://portal.azure.com), search for `opal-portal-staging-pg` and open it.
2. On **Overview**, check that the earliest restore point is about 14 days ago. Write it down.
3. Choose **Restore**, then pick a custom restore time and enter the time from Step 1. Check whether Azure is showing Perth time or UTC. Perth is 8 hours ahead of UTC.
4. Name the new server `opal-portal-staging-pg-drill`. Leave the other settings as they are.
5. Create it and write down the start time. When Azure says the deployment is complete, write down the finish time.

## Step 3. Allow connections to the copy

On **both** servers, open **Networking**:

1. Add your current IP address and save. Note the rule's name so you can remove it later.
2. On the copy, make sure the option to allow access from Azure services is ticked. The test site needs it in Step 5.

## Step 4. Compare the copy with the original

Open Terminal and paste this whole block. It only reads. The password comes from the key vault and is not shown.

```bash
(
export PGPASSWORD="$(az keyvault secret show --vault-name opal-portal-stg-kv --name db-password --query value -o tsv)"
export PGSSLMODE=require PGOPTIONS='-c default_transaction_read_only=on'
for S in opal-portal-staging-pg opal-portal-staging-pg-drill; do
  echo "===== $S ====="
  psql -X -h "$S.postgres.database.azure.com" -U opaladmin -d opal_portal -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'users' AS what, count(*) FROM users
UNION ALL SELECT 'events', count(*) FROM events
UNION ALL SELECT 'invoices', count(*) FROM invoices
UNION ALL SELECT 'case_note_drafts', count(*) FROM case_note_drafts
UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations
ORDER BY 1;
SELECT title, created_at FROM events WHERE title LIKE 'RESTORE TEST%' ORDER BY created_at;
SQL
done
)
```

**Pass if:**

- The original lists markers A and B. The copy lists **only A**.
- `schema_migrations` is the same on both.
- The other counts are the same or very close. Small differences are normal, because the original kept working after the restore time.

If the copy has neither marker, or has both, the restore time was probably entered in the wrong time zone. Delete the copy and repeat Step 2.

## Step 5. Run the test site on the copy

This proves the portal itself can work from a restored database.

1. In Azure, open the **`opal-portal-staging`** web app, then **Environment variables**.
2. Find `DB_HOST`. Copy its current value somewhere safe. It should be `opal-portal-staging-pg.postgres.database.azure.com`.
3. Change it to `opal-portal-staging-pg-drill.postgres.database.azure.com`. Apply and confirm the restart.
4. Open <https://opal-portal-staging.azurewebsites.net/ready> until it shows `"ready":true`. Write down the time.
5. Sign in and check that:
   - marker A is on the calendar and B is not
   - a client session, an invoice and a staff profile open normally
   - an onboarding record with saved bank or tax details opens without an error, if the test site has one

The last check matters because those details are scrambled with a key held in the key vault. **A restored database is not enough without that key.**

## Step 6. Switch back

1. Set `DB_HOST` back to `opal-portal-staging-pg.postgres.database.azure.com`. Apply and confirm.
2. Wait for `/ready` to show `"ready":true`.
3. Sign in and check that **both** A and B are there. That confirms you are back on the original.

Do this even if Step 5 failed. If `/ready` is still not true after 10 minutes, restart the test site once and ask Claude to help before changing anything else.

## Step 7. Clean up

1. Finish Step 6 first.
2. Open the server ending in **`-drill`**. Read the full name aloud: `opal-portal-staging-pg-drill`.
3. Choose **Delete** and type that name to confirm. This cannot be undone.
4. On the original server, remove the IP address rule you added in Step 3.
5. Delete the two marker blocks from the test calendar.

## Record the result

| | Result |
|---|---|
| Date and who ran it | |
| Earliest restore point shown | |
| Restore time chosen | |
| Restore started / finished | |
| Marker A present, B absent | |
| Counts matched | |
| Test site ready on the copy at | |
| **Total time, from starting the restore to a working site** | |
| Encrypted details opened | |
| Copy deleted | |
| Problems found | |

**The practice passes when** the copy holds A but not B, the test site works on it, and the site is back on the original afterwards. The total time is a rough guide to how long a real recovery would take. Production holds different data, so it could take longer.

## After it passes

1. Tick item 15 in `deploy/EXTERNAL_ACTIONS_CHECKLIST.md`.
2. Check in Azure that the **live** database also shows a restore point about 14 days back. Look only.
3. Repeat every three months.

## What this does not test

- **Uploaded files.** Employee documents are stored separately. The live set-up script keeps deleted ones for 30 days, but the test site's script doesn't turn that on, so it needs its own small practice.
- **Losing the key vault.** Without its keys, saved tax and bank details cannot be read.
- **Losing the whole Azure region or account.** These backups live inside the same Azure account.

For a real emergency on the live portal, use `PRODUCTION_ROLLBACK_AND_RECOVERY.md`.
