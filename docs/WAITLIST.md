# Waitlist

An owner/admin operational list of people waiting for first contact, kept as an
editable grid inside the portal (**Clients → Waitlist**, `#waitlist`). It is **not
a clinical record** and must never hold therapy data.

Status (2026-12-23): **live in production** since `fc382bb` (migrations 126 and
127 applied), with attachments, quick view and email import **switched off**
(`WAITLIST_ATTACHMENTS_ENABLED` unset). Only the grid, MMM zones, references and
the exports are usable there. No real referral has been imported into any
deployed environment. Do not switch attachments on, or import real
correspondence, until the decisions at the end of this page are made.

## Where files are stored

Through the shared storage abstraction (`backend/storage`), selected by
`DOCUMENT_STORAGE_BACKEND` — production and staging use `blob`, in the same
private container as employee documents (`AZURE_STORAGE_CONTAINER`, default
`employee-documents`). Waitlist objects are keyed
`waitlist/<organisationId>/<fileId>__<name>`, never under a person's user id,
so they never sit beside anyone's HR documents and a lifecycle rule can target
the `waitlist/` prefix. There are no public URLs: every read goes through the
owner/admin-guarded download, preview or view route. Removing a file or a row
is a soft delete — the object stays until a retention decision (below) says
otherwise.

## What it does

| Capability | How |
|---|---|
| Spreadsheet-style editing | Add a row, edit any cell inline (saves on change), remove with a two-step confirm. Removal is a soft delete. |
| Area | Free text (e.g. *Kununurra*), with a datalist of areas already used. Filter by area, or group rows by area. |
| MMM zone | Optional **MM1–MM7**, recorded by the user and **never inferred** from the area. Blank means "not recorded". |
| Zone switching | One-click switcher **All · MM1 … MM7 · No zone**, each with a live count; ←/→ move between zones. Each zone has a linkable address: `#waitlist/mm7`. |
| Attachments | Attach emails (`.eml`, `.msg`), PDFs, Word (`.docx`, `.doc`), Excel (`.xlsx`, `.xls`), images (`.png`, `.jpg`) and text (`.txt`) to a row, several at once, each with an optional label (e.g. *Referral form*). Files can also be chosen **while adding a new row** and are uploaded once it is saved. 10 MB per file, 25 items per row. The server checks the extension **and** the file's leading bytes, so a renamed file is refused. Off unless `WAITLIST_ATTACHMENTS_ENABLED=true` (the earlier name `WAITLIST_EMAIL_EVIDENCE_ENABLED` still works). |
| Attachments inside an email | When an `.eml` is attached, the supported files inside it (e.g. a referral PDF) are stored as their own items labelled *From email* and listed under the email, so they can be previewed directly. Unsupported types (e.g. `.exe`) are skipped. |
| Quick view | Click a file name or **Preview**. PDF and Word open in the portal's shared `DocPreview` viewer, the same one the Resource Hub uses. Images and text open in a waitlist viewer with the same look. Emails show **text only** (headers + plain text; HTML is reduced to text; links, images and remote content are never loaded). Excel, `.doc` and `.msg` have no preview and offer **Download**. Esc closes the viewer. |
| Import emails as rows | **Import emails** takes `.eml` files or a `.zip` of them (expanded in the browser). Each email becomes a new row prefilled from its **headers only**: sender name and address and the email's date. The subject and body are not read into fields, because that is where therapy detail lives. Area defaults to *To be confirmed*, the MMM zone stays blank unless one is chosen for the batch, and the admin note says to confirm the details. **What to keep** is chosen per batch: **Reference only** (the default, and the only choice while attachments are off) stores no email content — just a reference row with a neutral name, the date and the Message-ID, and the original stays in the mailbox. **Store the email** (attachments on) keeps the email and the supported files inside it. An email file name that trips the therapy screen (often the subject) is replaced by *Referral email YYYY-MM-DD.eml*. Importing the same Message-ID again is refused, whichever way it was first imported, and names the existing row. |
| Email evidence: reference | Record a pointer to an email kept outside the portal (e.g. a downloaded `.eml`): file name, the email's date and a short note. **No content is stored.** Works whether or not file storage is enabled. |
| Downloads | **CSV** and **PDF** of the current view (zone + area). These carry an evidence *count* only, never emails. |
| Shareable copy (.zip) | `waitlist.html` (an offline, interactive, read-only snapshot: zone switcher, area filter, search, sort), plus CSV, PDF and README. **Emails are internal by default**: a file or reference goes into the ZIP only if it is ticked "Include in shareable copy". The selection is held in the browser for the current session and is never saved. Each included email comes as the original `.eml` under `emails/<ref>/` **and** as a text-only preview a recipient can read inside `waitlist.html` with **View**. The preview uses the same parser as the portal and is rendered with `textContent`, so it never loads HTML, scripts, images or remote content. |
| Copy link | Copies `…/#waitlist/<zone>`. The person receiving it must sign in to the portal **and** hold owner or admin access. |

### What a recipient of a shared copy can do

* **In the portal (link):** everything above, including adding, editing and removing rows and viewing or downloading emails. The server checks this on every request, and only owner/admin in the same organisation get access.
* **From the ZIP (offline, no sign-in, no network):** switch MMM zones, filter by area, search, sort columns, **view** each explicitly included email as plain text on the page, and **download** its original `.eml`. Attachments inside an email are counted in the preview and stay in the `.eml`. "Reference only" items are listed by name, date and note. The snapshot is **read-only**: edits there are not saved anywhere. Rows are limited to the zone and area that were exported.

## Smart read, referrer columns and the Excel download

- **Referrer columns** (migration `129_waitlist_referrer.sql`): Referrer, Referrer
  company, Referrer email — beside the client's Name / Phone / Email. Nullable;
  existing rows are untouched. Screened by the same no-therapy-data rule.
- **Smart read** (`backend/waitlist-extract.js`, fixed rules, no AI): runs only on
  *Smart read and store* imports, which need `WAITLIST_ATTACHMENTS_ENABLED` — so it
  is **inactive in production until that is switched on**. It reads the body and
  attached PDF / Word / text forms in memory and keeps contact fields only:
  - client name: labelled form fields ("Participant name", "Client name",
    First name + Surname…), then the subject ("Referral for …"), then a phrase
    ("I would like to refer …"). Not found → the sender is used, as before;
  - client phone / email: labelled participant/client fields only;
  - referrer: labelled field, else the sender's display name, else the
    signature after "Kind regards" etc.; role mailboxes (referrals@, intake@…)
    take the signature's email;
  - company: labelled field, else the signature line, else the sender's domain
    (never for Gmail/Outlook/Bigpond…).
  Every value passes the therapy screen; nothing else from the email is kept.
- **Header-only import** also fills the referrer from the sender (name, address,
  company from domain) — no new data leaves the browser.
- **Multiple emails**: choose many `.eml` files, or a `.zip`, in one import; each
  becomes a row, repeats are reported as already on the list.
- **Download Excel** (`/api/waitlist/export.xlsx`, `backend/waitlist-xlsx.js`):
  Opal teal header, banded rows, MM1–MM7 and status colours, frozen header,
  filters, landscape print. Cells are text/numbers only (no formulas). The CSV
  stays plain, because CSV cannot hold colours.

## Rules that are enforced server-side

* `requireAuth` + `requireRole('owner', 'admin')` on every `/api/waitlist/*` route; therapist and read_only get 403, and other organisations get 404.
* A fixed field set. Unknown keys (e.g. `diagnosis`, `ndisNumber`) are dropped.
* Name, area, admin note, reference file name and reference note are screened for therapy/clinical terms and NDIS-number-shaped strings, and rejected with 400 if they match. This is a **heuristic backstop**, not a guarantee.
* `mmm_zone` is constrained 1–7 in the database.
* An allow-list of types, detected from the extension **and** the content (PDF, ZIP/OOXML, OLE, PNG, JPEG and text signatures). Downloads are `Content-Disposition: attachment` + `nosniff` + `no-store`. Quick-view bytes (`/evidence/:id/preview`, PDF/Word/image/text only) are `inline` + `nosniff` + `no-store` + `Content-Security-Policy: sandbox; default-src 'none'`. The email preview returns JSON text, never HTML.
* Labels are screened like other free text. An import never fills a field from an email's subject or body, and a sender name that trips the screen is replaced by the address's local part.
* The ZIP includes only evidence ids passed in `?emails=` that also belong to rows in that export (same organisation, same zone/area filter).
* Audit events, with **field names, ids and counts only, never values**: `waitlist.entry_created|updated|removed`, `waitlist.entry_imported`, `waitlist.evidence_added|referenced|viewed|previewed|downloaded|removed`, `waitlist.exported` (format, zone, rows, emails, references).
* CSV cells starting with `= + - @` are prefixed with `'`, to block formula injection. One side effect: a phone number written `+61…` shows as `'+61…` in the CSV.

## Files

`backend/migrations/126_waitlist.sql`, `127_waitlist_attachments.sql` (format,
label, source email, Message-ID; wider `file_mime`) · `backend/waitlist-routes.js`
(mounted in `server.js`, 16 MB JSON limit on `/api/waitlist` for a base64 10 MB file) · `frontend/current/waitlist.{js,css}`
· tab, view, ROLE_NAV and loader in `mockup_v3.html` · `#waitlist/<zone>` in
`navigation.js` · tests: `tests/waitlist-helpers.test.js`, the fabricated
fixtures in `tests/fixtures/waitlist/` (emails, PDF, Word, image),
`tests/waitlist-frontend-helpers.test.js`, `tests/integration/waitlist.itest.js`,
plus updated pins and guards.

## Running it locally with fabricated data

1. A local Postgres and a throwaway database (e.g. `therapy_scheduler_waitlist`), `npm run migrate`.
2. Start: `PORT=5031 DB_NAME=therapy_scheduler_waitlist WAITLIST_ATTACHMENTS_ENABLED=true NODE_ENV=development node backend/server.js`.
3. Seed fabricated owner/admin accounts and rows. Names like *Sample Person A*, `@example.test` addresses, and `.eml` files you write yourself.

Never seed it from real downloads or a real mailbox.

## Gaps before real data: recommendations

Built and tested (synthetic data only, not deployed), needing no policy choice:

- **Reference-only import** — rows from headers, no email content stored. Lets the waitlist be used without storing therapy detail, with attachments still off.
- **Neutral file names** — an email name carrying therapy words is not stored.
- **Active-content refusal** — Office files with macros (`.docx/.xlsx/.doc/.xls/.msg`) and PDFs with a launch action are refused, on upload and when pulled out of an email. A baseline only: it cannot see compressed or disguised content, so it is not malware scanning.
- **Retention purge, off until a period is chosen** — `WAITLIST_PURGE_REMOVED_AFTER_DAYS` (1–3650; unset = never). Daily, it deletes each removed file's stored object first and then its row, then removed rows with no files left. A storage failure keeps the row for the next run. Live rows are never touched. One audit event per run, with counts. Owners can see what is waiting at `GET /api/waitlist/retention`.

| Gap | Recommendation | Changes / cost / dependency | Owner decides |
|---|---|---|---|
| No-therapy-data rule vs whole emails | Make **reference only** the normal way in; store email files only by exception, if at all. Keep attachments off until the decision below. | Built. Deploying it makes reference import available in production even with attachments off (it stores no content). | Whether storing referral emails is acceptable at all (privacy notice, consent, NDIS Practice Standards), and if so who may choose "Store the email". |
| Retention | Set `WAITLIST_PURGE_REMOVED_AFTER_DAYS=30` once agreed. Separately, decide how long a *closed/withdrawn* row and its files live (not built: e.g. files removed N days after first contact, row kept as a reference). | App setting only. Production Blob storage keeps deleted objects for a further **30 days** (blob soft delete in `deploy/prod-provision.sh`), so a purge is final ~30 days later. | The period(s). Who may purge by hand (not built). |
| Malware scanning | If files will be stored: **Microsoft Defender for Storage, on-upload malware scanning**, on the storage account. Until then, quick view stays sandboxed and the baseline refusal above applies. | Azure change on the storage account (it then also scans employee documents). Billed per storage account per month plus per GB scanned — check current Azure pricing; waitlist volume is small. App work after it: hold new files as *pending* until a clean result (needs a migration, ~1 day). | Whether to enable it and accept the cost; whether files stay unviewable until scanned. |
| Shared vs separate container | **Keep the shared container** with the `waitlist/<organisation>/` prefix now. A separate *container* in the same account adds little: the app reaches every container with the same account key, and lifecycle rules and Defender already work by prefix/account. If you want real isolation (separate keys, access, backup), use a separate **storage account**. | Separate container or account: Azure resource + a new app setting + a migration to record where each file lives (~1 day), no data move needed while no files exist. | Whether referral files need isolation from HR documents beyond the prefix. |

## Decisions needed before real data

**Storage**
1. Whether referral files may share the `employee-documents` container (separated by the `waitlist/` prefix) or need their own container, with its own access, encryption and backup scope. A separate container is an infrastructure change: a new container and a setting the waitlist reads.
2. Retention: how long rows, removed rows (soft-deleted) and files are kept, and who purges them. Nothing purges them today; removed files stay in Blob storage.
3. Whether `WAITLIST_ATTACHMENTS_ENABLED` is turned on at all in production, or whether only references are allowed.

**Permitted fields**
4. Confirm the field set: name, phone, email, area, MMM zone, status, dates, admin note. Is a free-text note acceptable at all, given the screen is heuristic?
5. Whether a source of truth for MMM zones is wanted (e.g. a lookup the user picks from). Zones are never inferred today, by design.
6. Whether admins should hold this by role, or whether it should become a delegated permission (`waitlist.*`) like `interviews.*`.

**Email content**
7. Real referrals will almost always contain therapy, disability or NDIS detail. The field screen cannot see inside an `.eml`, a PDF or a Word file, and import deliberately ignores subject and body for this reason. Decide whether storing such emails in an operational list is acceptable (privacy notice, consent, NDIS Practice Standards), or whether only references are allowed.
8. Whether quick view is acceptable for real files, or whether downloads only should be allowed.
9. Malware scanning of uploaded files (and files pulled out of emails) before others open them. Content checks confirm the type, not that a file is safe.
10. Importing a real batch of referrals (e.g. an exported ZIP of emails) waits on 1, 2, 3, 7 and 9, and is done by an owner/admin through **Import emails** with their own sign-in. Nothing in the repository imports real data. A trial import of 19 real referral emails was made once into a throwaway local database (never a deployed environment), which showed that the prefilled name and address are usually the referrer's, not the client's.

**Sharing and third-party access**
11. Who outside owner/admin may receive a shareable ZIP, and through what channel. Today there is no in-app send and no public link. A ZIP is personal information once downloaded, and the portal cannot revoke it.
12. Whether ZIP exports need a reason prompt, a watermark or a per-export approval, beyond the audit event.
13. Any Outlook/Graph integration (e.g. "save this email to the waitlist") is out of scope. It needs its own review, and no Outlook connection was made for this work.
