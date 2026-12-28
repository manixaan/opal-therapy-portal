# Opal Therapy Portal: how it is built today

| | |
|---|---|
| **Status** | DRAFT. Checked once against the code (about 170 statements) and corrected on 28 December 2026. **Not approved, and no live setting has been checked.** |
| **Describes** | The code at commit `6078a63` |
| **Date** | 27 December 2026 |
| **Written from** | The code and set-up scripts only. Nobody looked in Azure, GitHub, Splose, Xero or Microsoft 365. |

**How sure is each statement?**

| Mark | Meaning |
|---|---|
| **[Code]** | **Observed in code.** The program does this, provided its settings allow it. |
| **[Script]** | **Set by a set-up script; live value not checked.** Someone may have changed it by hand since. |
| **[Unknown]** | **Unknown until someone looks** in Azure or the other service. |

A statement with a file reference and no mark is **[Code]**. References look like `backend/server.js:777`: the file, then the line.

**Words used here.** A *switch* is a setting in Azure that turns a feature on or off. *Staging* is the practice copy; *production* is the real one. A *copy of the app* means one running instance of the program.

## 1. The picture

```mermaid
flowchart LR
  subgraph People
    WEB["Web browser"]
    PHONE["iPhone app"]
    OFFICE["Outlook tab and Office add-ins"]
  end
  subgraph Azure["Azure (Australia East, per script)"]
    APP["Portal web app<br/>pages, rules and background jobs"]
    DB[("PostgreSQL database")]
    FILES[("File storage")]
    KV["Key Vault<br/>passwords and keys"]
    MON["Application Insights<br/>monitoring"]
  end
  WEB --> APP
  PHONE --> APP
  OFFICE --> APP
  APP <--> DB
  APP <--> FILES
  KV --> APP
  APP --> MON
  APP <--> MS["Microsoft 365<br/>calendar, email, accounts"]
  APP <--> SPL["Splose<br/>clients and appointments"]
  APP <--> XERO["Xero<br/>invoices, payments, payroll"]
  APP --> BED["AWS Bedrock, Australia<br/>AI"]
  APP --> ANT["Anthropic<br/>induction assistant only"]
  APP --> GOOG["Google<br/>maps and product search"]
  APP --> FLY["AeroDataBox<br/>flight times"]
  APP --> APNS["Apple<br/>phone notifications"]
```

There is one program. It serves the pages, answers every request **and** runs the background jobs. If it stops, all three stop.

## 2. What runs where

| Part | What it is | How sure | Where to look |
|---|---|---|---|
| Web app | Node.js and Express. Pages are plain files with no build step. | [Code] | `backend/server.js:283`, `backend/server.js:777` |
| Hosting | Azure App Service, Linux, B1 plan, Australia East, HTTPS only, always on. | [Script] | `deploy/prod-provision.sh:22`, `deploy/prod-provision.sh:64-70` |
| Start-up | Database updates run first. If one fails, the app does not start. | [Code] | `backend/startup.sh:15`, `backend/startup.sh:39-42` |
| Database | PostgreSQL 16, smallest burstable size, 32 GB. | [Script] | `deploy/prod-provision.sh:55-59` |
| Database link | Encrypted, with the certificate checked, when `DB_SSL=true`. | [Code] | `backend/database.js:52` |
| File storage | A private Azure Blob container. | [Script] | `deploy/prod-provision.sh:104-107` |
| Passwords and keys | Azure Key Vault. The app reads them through its own Azure identity. | [Script] | `deploy/prod-provision.sh:71-79`, `deploy/prod-provision.sh:121-142` |
| Monitoring | Application Insights. Off when its connection setting is missing. Web address details after `?` are removed. | [Code] | `backend/telemetry.js:25-46` |
| Health checks | `/health` says the app is alive. `/ready` checks the database, database updates and settings. | [Code] | `backend/health-routes.js:26-83` |
| AI | AWS Bedrock, limited to Sydney and Melbourne. One gateway file is the only door. | [Code] | `backend/ai/aws/bedrock-config.js:32`, `backend/ai/ai-gateway.js` |
| AI exception | The induction assistant may use Anthropic's own service. Its policy bars client data. | [Code] | `backend/ai/ai-policy.js:193-216` |
| iPhone app | A separate project. It uses this portal's `/api/mobile` addresses. | [Code] | `backend/mobile-routes.js:50` |

## 3. Requests, sign-in and roles

**What happens to a request.** The app applies browser safety rules, checks where the request came from, then loads the person's session. Each protected address checks who they are and what they may do. Changes from another website are refused (`backend/server.js:161-196`). Requests that carry no origin, such as from the phone app, pass that check and rely on sign-in (`backend/server.js:173`).

**Every way to get access**

| Route | How it works | Creates a session? | Where |
|---|---|---|---|
| Email and password (web and iPhone) | 10 tries per 15 minutes per internet address, and a limit on failures per email. Inactive, unapproved and suspended accounts are refused. | Yes | `backend/auth.js:65-73`, `backend/auth.js:79`, `backend/auth.js:123-188` |
| Outlook tab | Swaps a Microsoft sign-in for a portal session. Needs `OPAL_OUTLOOK_TAB_ENABLED=true`. | Yes, with its own cookie | `backend/outlook-embed.js:62-64`, `backend/outlook-embed.js:165-210` |
| Office add-in (Assist) | Sends a Microsoft pass with each request. Works only on `/api/assist`. | No | `backend/assist/entra-auth.js:140-154`, `backend/assist-routes.js:83-87` |
| Accepting an onboarding invitation | The new starter sets a password and is signed straight in, with onboarding access only. | Yes | `backend/onboarding-employee-routes.js:179-286` |
| Microsoft sign-in that creates an account | Development and test only. Elsewhere it only links Outlook to someone already signed in. | Development and test only | `backend/routes.js:295-302`, `backend/routes.js:378-392` |
| Password reset | Emailed link, valid one hour. It sets a new password and ends all sessions. The person then signs in. | No | `backend/auth.js:524-554`, `backend/auth.js:588-653` |
| Registration | By invitation, or an approved address plus owner approval. The first owner must match a setting. | No | `backend/register-routes.js:198-213`, `backend/register-routes.js:321` |

The two Microsoft routes match by email to an existing, active, fully set-up account. They never create one (`backend/assist/entra-auth.js:120-132`).

**Session rules**
- A session lasts 8 hours and restarts with each request (`backend/server.js:241-258`).
- Sessions are kept in the database, so a restart does not sign people out (`backend/session-store.js:30-54`).
- The account is checked again on every protected request. A suspended person is stopped at once (`backend/permissions.js:444`).
- A temporary password allows only the change-password screen (`backend/permissions.js:465`).

**Roles** (`backend/permissions.js:34-111`)

| Role | In plain words |
|---|---|
| Owner | Everything, including money and settings. |
| Admin | Scheduling and travel only: every calendar, client, therapist, hour and kilometre. No billing, accounting, settings or team controls (`backend/permissions.js:78-91`). |
| Therapist | Their own work, plus anything the owner grants. |
| Read-only | Looks, but cannot change business records (`backend/permissions.js:507-519`). |
| Pre-employee | Onboarding screens only (`backend/permissions.js:380-387`). |

The owner can also hand out onboarding and interview permissions one at a time (`backend/permissions.js:130-148`, interviews `backend/permissions.js:196-199`).

**One door with no sign-in:** a client's invoice link. Anyone holding the link sees that one final PDF until it expires or is withdrawn (`backend/invoicing-routes.js:54-60`).

## 4. Outside services and their switches

"Default" means what the code does when the setting is **missing** in staging or production. The live settings were not checked. Most writing switches need the exact word `true`.

| Service | What for | Reads / writes | Switch | Default | Where |
|---|---|---|---|---|---|
| Outlook calendar | Bring events in | Reads | Each person's connection and sync choice; no Azure switch found | On for connected people | `backend/sync-preferences.js:36-42`, `backend/server.js:1075-1079` |
| Outlook calendar | Send events out | Writes | `ENABLE_OUTLOOK_WRITE` | **Off** | `backend/feature-flags.js:38-45` |
| Outlook calendar | Copy travel legs | Writes | `ENABLE_TRAVEL_OUTLOOK_SYNC` | **Off** | `backend/travel-outlook-sync.js:41-46` |
| Outlook calendar | Delete there when the old Splose feed finds a cancellation | Writes | `ENABLE_AUTOMATIC_REMOTE_DELETE` | **Off** | `backend/feature-flags.js:47`, `backend/splose-poller.js:107` |
| Microsoft email | Send portal email | Writes | `EMAIL_TRANSPORT=graph`, or ordinary mail settings | Not sent until set up | `backend/email.js:28-73` |
| Microsoft email | Put drafts in a mailbox | Writes | `GRAPH_MAIL_ENABLED` | **Off** | `backend/graph-mail.js:69-71` |
| Microsoft 365 | Create staff accounts | Writes | `M365_PROVISIONING_ENABLED` | **Off** | `backend/graph-identity.js:76-78` |
| Splose | Clients, appointments, invoice check | Reads | A working key | A key is required to start | `backend/env-validation.js:22`, `backend/splose-credentials.js:43-62` |
| Splose | Queue and review changes | Reads Splose; queues here | `ENABLE_SPLOSE_DRAFT_SYNC` | **Off** | `backend/feature-flags.js:65` |
| Splose | Send changes. **Also allows** new clients and busy times to be written at once, outside the review queue (`backend/routes.js:2093-2098`, `backend/routes.js:2036-2038`) | Writes | `ENABLE_SPLOSE_WRITE` | **Off** | `backend/feature-flags.js:46`, `backend/splose-api.js:353` |
| Splose | Send without pressing the button | Writes | `ENABLE_SPLOSE_AUTO_SYNC`, plus the two above | **Off** | `backend/feature-flags.js:74` |
| Splose | Copies of reports and similar work | Writes | `ENABLE_SPLOSE_SUPPORT_ACTIVITIES` and `ENABLE_SPLOSE_APPOINTMENT_COPIES` | **Off** everywhere | `backend/feature-flags.js:87-101` |
| Splose | Old calendar feed | Reads | `ENABLE_SPLOSE_CALENDAR_SYNC` | **Off** everywhere | `backend/feature-flags.js:54-56` |
| Xero | Finance figures | Reads | `ENABLE_XERO_READ` | On, once connected | `backend/finance-flags.js:32-37` |
| Xero | Copy invoices and read payments | Both | `ENABLE_XERO_WRITE` and `ENABLE_XERO_INVOICE_PUSH` | **Off** | `backend/billing/xero-invoice-push.js:45-47` |
| Xero Payroll | Create employees | Writes | `ENABLE_XERO_WRITE` and `ENABLE_XERO_PAYROLL_SYNC` | **Off** | `backend/finance-flags.js:59-60` |
| Xero | Accept instant updates | Receives | `ENABLE_XERO_WEBHOOKS` | **Off** | `backend/finance-flags.js:54` |
| AWS Bedrock | Opa assistant | Sends text, gets text | `OPA_AI_ENABLED` | **Off** | `backend/opa-provider.js:61-62` |
| AWS Bedrock | Case-note drafting | Same | `CLINICAL_NOTE_AI_ENABLED` | **Off** | `backend/clinical-note-provider.js:106-107` |
| AWS Bedrock | Opal Assist | Same | `OPAL_ASSIST_ENABLED` | **Off** | `backend/assist/assist-provider.js:22-23` |
| AWS Bedrock | Read returned staff onboarding forms | Sends the form's text | **No switch of its own**; only the emergency stop | n/a | `backend/ai/ai-policy.js:242-254` |
| AWS Bedrock | Read a staff credential scan | Can send a **picture** of an identity document | **No switch of its own**; only the emergency stop | n/a | `backend/ai/ai-policy.js:256-292` |
| Anthropic | Induction assistant (staff names, never client data) | Same | `INDUCTION_AI_ENABLED` | **Off** | `backend/induction-assistant-routes.js:76-79` |
| All AI | Emergency stop | n/a | `AI_GLOBAL_DISABLE`, or a database setting | Not stopped | `backend/ai/ai-kill-switch.js:59-84` |
| Google Maps | Addresses and drive times | Reads | `GOOGLE_MAPS_API_KEY` | No key, no lookup | `backend/maps-routes.js:39-41`, `backend/geo.js:88` |
| Google search | Product search | Reads | `GOOGLE_CSE_KEY` and `GOOGLE_CSE_CX` | **Off** | `backend/store-search-routes.js:35-37` |
| AeroDataBox, through RapidAPI | Flight times | Reads | `AERODATABOX_API_KEY` | No key, no lookup | `backend/flight-routes.js:38` |
| Apple | Phone notifications | Writes | `PUSH_NOTIFICATIONS_ENABLED` and four Apple settings | **Off** | `backend/push/push-jobs.js:32-34`, `backend/push/apns.js:33-44` |

**What the set-up scripts set [Script]**
- The first production script turned Outlook, Splose and Xero writing **off** (`deploy/prod-provision.sh:145-146`).
- The launch script kept writing off but turned the Splose review queue **on** (`deploy/prod-golive-2026-10.sh:64-69`).
- Later scripts turn on Opa and case-note AI in production (`deploy/prod-ai-enable-2026-10.sh:82-84`), and Assist in both places (`deploy/assist-enable-2026-11.sh:66`).

**Also worth knowing**
- Addresses, including clients' homes, are sent to Google Maps to find places and drive times.
- Voice typing in the Support pop-up and the induction assistant uses the browser's own speech service, which may process sound outside the portal (`frontend/current/supportpop.js:112`).
- The separate Accounting area has its own Xero switches for drafts, approval, sending and payments (`backend/finance-flags.js:12-20`).
- Invoice texts have a switch, `INVOICE_SMS_ENABLED`, but no provider, so none can go (`backend/billing/invoice-delivery.js:177`).

Each AI switch also needs the AI connection settings to be in place, or the feature stays off.

Azure switches sit **above** personal sync choices. If Azure says no, a person's "yes" does nothing (`backend/sync-preferences.js:73-94`).

## 5. Background jobs

All of these run inside the web app. No separate job service or scheduling library was found. "Lock" means a database lock that stops two copies of the app doing the same job together.

| Job | How often | Touches | On / off | Stops two copies? | After a restart |
|---|---|---|---|---|---|
| **Outlook to portal** `backend/server.js:820`, `backend/server.js:850-868`, `backend/server.js:1075-1079` | 90 seconds; first run after 5 seconds. A full check about every 60 rounds (`backend/server.js:1012-1039`). | Reads Outlook, updates the calendar | Each person's sync choice | **Within one copy only** | Carries on from its saved place |
| **Portal to Outlook retries** `backend/outlook-push-sweep.js:57`, `backend/outlook-push-sweep.js:489-518`, `backend/server.js:1084-1088` | 3 minutes | Writes to Outlook | `ENABLE_OUTLOOK_WRITE` | Lock | Work owed is in the database |
| **Splose change watcher** `backend/server.js:1132-1164`, `backend/splose-draft-sync.js:654-680` | 2 minutes; first after 12 seconds | Reads Splose, raises alerts; may import if a person chose automatic | `ENABLE_SPLOSE_DRAFT_SYNC` and a key **at start-up**. If Splose is connected later, it does not start until the next restart | Within one copy only | Starts again |
| **Splose automatic sending** `backend/splose-draft-sync.js:792-879`, `backend/splose-sync-routes.js:142-155` | 45 seconds after the last change, 3 minutes at most | Writes to Splose | `ENABLE_SPLOSE_AUTO_SYNC` and personal choice | Each change is claimed in the database (`backend/splose-draft-sync.js:547-551`) | **Timer lost.** Changes stay queued until the next change or a manual sync. A change that failed once is not retried by itself |
| **Old Splose feed** `backend/server.js:1104-1121` | 15 minutes | Reads Splose, cancels events here | `ENABLE_SPLOSE_CALENDAR_SYNC` | Within one copy only (`backend/splose-poller.js:33-37`) | Starts again |
| **Outlook instant alerts: register** `backend/server.js:1259-1276` | Once, after 10 seconds | Asks Microsoft to notify the portal | `WEBHOOK_BASE_URL` | Not found | Registers again; list is in memory only |
| **Outlook instant alerts: renew** `backend/server.js:1210-1242`, `backend/server.js:1279` | 2 days | Same | Same | Not found | Two-day clock restarts |
| **Calendar to invoices** `backend/billing/run-jobs.js:504-557` | About a second after a change; checks every 20 seconds too | Updates unsent invoices | `INVOICING_AUTO_DRAFTS` not `off` (`backend/billing/run-jobs.js:582`), plus billing setting | Lock | Waiting changes are in the database. One that fails five times is left alone; a health alert says so (`backend/billing/run-jobs.js:366`, `backend/billing/run-jobs.js:402`). Waiting changes are deleted if automatic drafts are switched off. |
| **Health alerts** `backend/health-alerts.js` | 5 minutes; first after 1 minute | Looks for failed overnight drafts, Splose sends, invoice updates and bursts of failed sign-ins; tells monitoring and `HEALTH_ALERT_EMAIL`, once a day each | On, unless `HEALTH_ALERTS=off`. No email until an address is set | Lock | What was sent is in the database |
| **Catch-up drafts** `backend/billing/run-jobs.js:174`, `backend/billing/run-jobs.js:246-262`, `backend/billing/run-jobs.js:594-606` | 3 minutes. Picks up sessions that have **ended** since its last look, and a few out-of-date drafts. It does not look for recent edits. | Same | Same | Lock | Looks back 6 minutes |
| **Overnight drafts** `backend/billing/run-jobs.js:88-89`, `backend/billing/run-jobs.js:130-165` | From 9 pm local, once a day; looks every 15 minutes | Drafts Monday to today | Same (billing setting default on, `backend/migrations/096_invoicing_background_and_decisions.sql:9`) | The day is claimed in the database | **Not retried that night** if cut off (section 10) |
| **Splose invoice check** `backend/billing/run-jobs.js:559-581` | 5 minutes | Reads Splose invoices, updates unsent invoices | Billing setting, default on (`backend/migrations/104_splose_invoice_check.sql:8`) | Lock | Its place is in the database |
| **Payments from Xero** `backend/billing/run-jobs.js:299-315`, `backend/billing/run-jobs.js:565` | 15 minutes, and on opening Invoicing | Reads Xero, updates invoice status | The two Xero invoice switches | Not found | Starts again |
| **Phone notifications** `backend/push/push-jobs.js:26-34`, `backend/push/push-jobs.js:165-175` | 2 minutes; evening reminder 5:30 to 9 pm Perth | Sends to Apple | See section 4 | Each send is claimed (`backend/push/push-jobs.js:47-52`) | No repeats of claimed sends |
| **Credential expiry** `backend/onboarding-expiry.js:297-313` | 5 minutes after start, then daily | Marks expired, warns people | Always | Warnings: one per window, by database rule (`backend/onboarding-expiry.js:14-17`). Sweep: one copy only | Daily clock restarts |
| **Resource recycle bin** `backend/resource-recycle-bin.js:469-494` | 10 minutes after start, then daily | **Permanently deletes** items over 90 days old (`backend/resource-library-rules.js:16`) | Always | Within one copy only | Daily clock restarts |
| **Assist chat clean-up** `backend/server.js:1286-1292` | 20 seconds after start, then daily | **Permanently deletes** expired chats (30 days, `backend/assist-routes.js:70`) | Always | Not found; repeat is harmless | Runs again |
| **Waitlist clean-up** `backend/server.js:1296-1305` | 25 seconds after start, then daily | **Permanently deletes** removed entries and files | Only if `WAITLIST_PURGE_REMOVED_AFTER_DAYS` is set (`backend/waitlist-routes.js:562-567`) | Not found | Runs again |
| **Work-location reminder** `backend/server.js:1319-1389` | Hourly, acts on Fridays (UTC) | Adds a notification | Personal choice, default on | Skips one sent in the last 24 hours (`backend/app-routes.js:71-81`) | Runs again |
| **AI warm-up** `backend/assist/warmup.js:26-64` | Client list 10 minutes; AI test message 15 minutes | Reads the client list, sends a fixed test phrase | Test message needs an AI switch | Within one copy only | Starts again |
| **Expired session clean-up** `backend/session-store.js:28`, `backend/session-store.js:52` | 15 minutes | Deletes old sessions | Always | Not found; repeat is harmless | Starts again |

**Once at each start:** basic database tables (`backend/server.js:476`), onboarding catalogue (`backend/server.js:794`) and induction packs (`backend/server.js:1248-1256`, off with `INDUCTION_PACKS_AUTOPLACE=false`). Each is written to be safe to repeat.

**Memory tidying only:** small timers clear the "too many tries" counters, for example `backend/app-routes.js:1007`, `backend/request-safety.js:65` and `backend/opa-routes.js:70`. Restarting resets those counters.

**Started by a person, not a timer:** an invoicing run is tracked in memory (`backend/billing/run-jobs.js:24-72`). A restart loses its progress display.

## 6. Where data lives, and what backups cover

| Data | Where | How sure |
|---|---|---|
| Calendar, clients, notes, invoices, staff, sessions, history | PostgreSQL database | [Code] |
| Staff and client documents, invoice PDFs | Blob storage when `DOCUMENT_STORAGE_BACKEND=blob`; otherwise **inside the database** (`backend/storage/index.js:29-31`) | Set to blob [Script] `deploy/prod-provision.sh:138` |
| Resource Hub files | Blob when set; otherwise the app's own disk (`backend/resource-file-storage.js:41-54`) | Set to blob [Script] `deploy/prod-golive-2026-10.sh:64` |
| Microsoft and Xero access tokens | Database, scrambled with a key (`backend/database.js:798`, `backend/accounting-db.js:49`) | [Code] |
| Tax, bank and identity numbers | Database, scrambled with a **separate** key. If that key is missing, the token key is used instead (`backend/onboarding-crypto.js:79-95`) | Key made by script [Script] `deploy/prod-provision.sh:87-95` |
| The keys themselves | Key Vault | [Script] |

| Protection | Covers | Does **not** cover | How sure |
|---|---|---|---|
| Database backup, 14 days | Everything in the database, at a chosen moment | Files in blob storage, keys, Splose, Outlook, Xero | [Script] `deploy/prod-provision.sh:57` |
| Blob recovery, 30 days | Files deleted from storage | The database. It is not a second copy elsewhere. | [Script], production only: `deploy/prod-provision.sh:111-112` |
| App disk (`/home`) backup | n/a | n/a | Not found in scripts. [Unknown] |
| Key Vault recovery | n/a | n/a | Not set in scripts. [Unknown] |
| A tested restore | n/a | n/a | No evidence found. [Unknown] |

**Important:** a database backup without its keys cannot reveal scrambled values. The database and files are also restored separately, so they may not match.

## 7. A booking, step by step

1. The person saves a booking. The portal checks its rules and their permission (`backend/routes.js:2392-2400`).
2. It is saved **in the portal first** (`backend/routes.js:2441`).
3. If it is for a Splose client and the queue is on, a Splose change is queued. Nothing is sent yet (`backend/routes.js:2480-2501`).
4. If allowed, an Outlook copy is noted as owed, then sent in the background (`backend/routes.js:2524-2526`). The 3-minute job retries failures.
5. The Splose change goes when someone presses **Sync Splose**, or by itself if that is on (`backend/splose-draft-sync.js:547-560`).
6. The database marks the change, and invoicing picks it up (`backend/migrations/105_invoicing_dirty_events.sql:27-46`). A session that has not started yet is dropped from that list and drafted once it has ended (`backend/billing/run-jobs.js:369-373`).

## 8. An invoice, step by step

1. Calendar changes and the overnight job create or update draft invoices (`backend/billing/invoice-generation.js:1930`).
2. An invoice follows the calendar **until it is sent**. After that it is held, and differences are flagged (`backend/billing/invoice-generation.js:58-69`).
3. The owner reviews and finalises it. This makes the final PDF (`backend/invoicing-routes.js:338`, `backend/billing/invoice-lifecycle.js:938-959`).
4. The owner emails it, singly or in a batch. If Xero copying is on, the Xero copy is made **first** (`backend/billing/invoice-lifecycle.js:1162-1165`).
5. The Xero copy is created as approved, with the same number (`backend/billing/xero-invoice-push.js:149-152`).
6. Payments are matched in Xero. The portal reads them and marks the invoice part paid or paid (`backend/billing/run-jobs.js:292-310`).

## 9. How a release happens

1. **Checks.** Unit tests, database updates, a security audit, and integration tests in four groups (`.github/workflows/ci.yml:41-144`). Then one package is built (`.github/workflows/ci.yml:155-198`).
2. **Staging.** Pushing to `main` starts it, unless only documents and similar files changed (`.github/workflows/deploy-staging.yml:23-36`).
3. **Production.** Someone starts it by hand and types `deploy-production`. The same checks run first (`.github/workflows/deploy-production.yml:22-51`).
4. **Start-up.** The app restarts and applies database updates first. A lock stops two copies updating together (`backend/migrate.js:139`).
5. **After.** The release fails if `/health` or `/ready` does not pass (`.github/workflows/deploy-production.yml:88-109`). No automatic roll-back was found.

**Not checked:** whether production needs a second person's approval. The set-up script asks for a reviewer (`deploy/github-setup.sh:40-46`), but the real rule is a live GitHub setting. **[Unknown]**

## 10. Known gaps in this version

| Gap | Why it matters | Where |
|---|---|---|
| **Overnight drafts are not retried the same night.** The day is marked done *before* the work starts. | A restart or failure skips that night. The next night starts from Monday again, so only a missed Sunday falls outside it. The 3-minute job covers only sessions that have just ended. | `backend/billing/run-jobs.js:138-161` |
| **A Splose change can stick at "publishing".** If the app stops mid-send, later sends pick up only "pending" and "failed". | It stays listed, is never resent, and can block undoing a cancellation. Splose may or may not have received it. | `backend/splose-draft-sync.js:524`, `backend/splose-draft-sync.js:548`, `backend/event-cancel.js:195-197` |
| **A new booking can reach Splose twice.** If Splose saves it but the answer is lost, sending it again creates a second appointment. Shown with a pretend Splose, not seen on the live system. | Double booking. Cancelling such a booking in the portal also leaves the first one in Splose. | `backend/splose-draft-sync.js:29` |
| **An edit made while a change is being sent is refused by the database.** | The booking changes in the portal, but Splose is not told. | `backend/migrations/120_splose_activity_queue_rows.sql:12-17` |
| **An invoicing run can save an out-of-date draft.** If a session is edited while a run is reading the calendar, the older amounts can overwrite the newer ones, with no warning. Shown in a local test. | A draft can hold the wrong amount until that week is run again. Fixed on a local branch only. | `backend/billing/invoice-generation.js:1948-1952` |
| **Automatic Splose timers are lost on restart.** | Queued changes wait for the next change or a manual sync. | `backend/splose-draft-sync.js:819` |
| **The app assumes one running copy.** | A second copy would repeat the Outlook poll and split the sign-in limits. Live screen updates, invoice progress and the guard on bulk emailing would also work only within each copy. | `backend/server.js:850`, `backend/onboarding-expiry.js:32-36`, `backend/splose-credentials.js:12-15` |
| **Single points of failure, per the scripts.** | One small web server, one small database, files in one place, and at most 20 database connections shared by pages and jobs. | `deploy/prod-provision.sh:55-64`, `backend/database.js:53` |
| **The shared error handler comes before most routes.** | Errors those routes pass on would miss its logging and tidy message. Many routes handle their own. | `backend/server.js:449`, `backend/server.js:490` |
| **Outlook alert registrations are only in memory.** | Each restart registers again. No removal of old ones was found. | `backend/webhook-state.js`, `backend/server.js:1259-1276` |
| **The reminder says 4 pm Friday but has no time check.** | It can arrive from 8 am Perth time. | `backend/server.js:1312`, `backend/server.js:1322` |
| **Staging and production differ in the scripts.** | Staging lacks file recovery. Production's script lacks the "run from package" setting its release relies on. | `deploy/prod-provision.sh:110-112`, `deploy/staging-provision.sh:152`, `.github/workflows/deploy-production.yml:72-76` |
| **Node versions differ.** Tests use 26; the production script asks for 22. | Tests may not match the live app. | `.nvmrc:1`, `deploy/prod-provision.sh:65` |
| **Staging shares production's Splose key, if the script was run.** | Turning on Splose writing in staging would change real records. | `deploy/prod-secrets-sync.sh:27-37` |

**Fixes for the first five gaps are on local branches. None is released.** Each branch includes the older one in brackets.
- `overnight-missed-sunday` (`overnight-drafts-retry`): overnight drafts are tried again after a failure or restart, and a lost Sunday is covered the next night.
- `splose-late-send` (`splose-send-races`, `splose-stuck-publish`): stuck changes return to the review list, a frozen or unanswered send is not repeated blindly, and edits made during a send are kept.
- `invoice-final-save` (`invoice-stale-run`): a run that overlaps an edit is done again.

`docs/launch/SEVEN_ITEM_STATUS.md` lists what is still needed and the limits that remain.

## 11. Live settings nobody has checked

Use **view only**. Do not press Save, Restart, Sync or Apply. Do not copy secret values anywhere.

| Question | How to look without changing anything |
|---|---|
| Which switches are on? | Azure Portal, the web app, *Environment variables*. Compare names with section 4. |
| How many copies are running? | Azure Portal, the web app, *Scale out*. |
| Which Node version is live? | Azure Portal, the web app, *Configuration*, *General settings*. |
| Is "run from package" on? | Same *Environment variables* page: `WEBSITE_RUN_FROM_PACKAGE`. |
| How long are database backups kept? | Azure Portal, the database, *Backup and restore*. Do not press Restore. |
| Who can reach the database? | Azure Portal, the database, *Networking*. |
| Is file recovery on, in both places? | Azure Portal, the storage account, *Data protection*. |
| Can deleted keys be recovered? | Azure Portal, the Key Vault, *Properties*. |
| Is monitoring receiving data, and does anyone get alerts? | Azure Portal, Application Insights, *Overview* and *Alerts*. |
| Is the live app healthy? | Open `/health` and `/ready` on the portal's address. |
| Does production need approval? | GitHub, *Settings*, *Environments*, *production*. |
| Is `main` protected? | GitHub, *Settings*, *Branches* and *Rules*. |
| What are each person's sync choices? | The portal's Calendar Sync settings. Look only. |
| Are nightly drafts and the Splose invoice check on? | The portal's Billing settings. Look only. |
| Is AI stopped by the database setting? | Ask a developer to read `ai_global_enabled` in `system_settings`, read-only. |

A developer can instead run `bash deploy/prod-golive-2026-10.sh check`. That step lists setting **names**, backup days and `/ready`, and changes nothing (`deploy/prod-golive-2026-10.sh:27-41`). Its other steps **do** make changes.

## 12. Old documents this replaces

Marked as history:

- `docs/ARCHITECTURE_SUMMARY.md`
- `docs/PRODUCTION_ARCHITECTURE.md`
- `backend/docs/ARCHITECTURE.md`
