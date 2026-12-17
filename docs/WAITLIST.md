# Waitlist

An owner/admin operational list of people waiting for first contact, kept as an
editable grid inside the portal (**Menu → Waitlist**, `#waitlist`). It is **not
a clinical record** and must never hold therapy data.

Status: built and tested against **fabricated data on local staging only**. Not
deployed. Do not use it with real people or real correspondence until the
decisions at the end of this page are made.

## What it does

| Capability | How |
|---|---|
| Spreadsheet-style editing | Add a row, edit any cell inline (saves on change), remove with a two-step confirm. Removal is a soft delete. |
| Area | Free text (e.g. *Kununurra*), with a datalist of areas already used. Filter by area, or group rows by area. |
| MMM zone | Optional **MM1–MM7**, recorded by the user and **never inferred** from the area. Blank means "not recorded". |
| Zone switching | One-click switcher **All · MM1 … MM7 · No zone**, each with a live count; ←/→ move between zones. Each zone has a linkable address: `#waitlist/mm7`. |
| Email evidence: file | Attach an `.eml` (5 MB, max 10 items per row). It can be **viewed as text only** (headers + plain text; HTML is reduced to text; links, images and attachments are never loaded) or **downloaded**. Off unless `WAITLIST_EMAIL_EVIDENCE_ENABLED=true`. |
| Email evidence: reference | Record a pointer to an email kept outside the portal (e.g. a downloaded `.eml`): file name, the email's date and a short note. **No content is stored.** Works whether or not file storage is enabled. |
| Downloads | **CSV** and **PDF** of the current view (zone + area). These carry an evidence *count* only, never emails. |
| Shareable copy (.zip) | `waitlist.html` (an offline, interactive, read-only snapshot: zone switcher, area filter, search, sort), plus CSV, PDF and README. **Emails are internal by default**: a file or reference goes into the ZIP only if it is ticked "Include in shareable copy". The selection is held in the browser for the current session and is never saved. Each included email comes as the original `.eml` under `emails/<ref>/` **and** as a text-only preview a recipient can read inside `waitlist.html` with **View**. The preview uses the same parser as the portal and is rendered with `textContent`, so it never loads HTML, scripts, images or remote content. |
| Copy link | Copies `…/#waitlist/<zone>`. The person receiving it must sign in to the portal **and** hold owner or admin access. |

### What a recipient of a shared copy can do

* **In the portal (link):** everything above, including adding, editing and removing rows and viewing or downloading emails. The server checks this on every request, and only owner/admin in the same organisation get access.
* **From the ZIP (offline, no sign-in, no network):** switch MMM zones, filter by area, search, sort columns, **view** each explicitly included email as plain text on the page, and **download** its original `.eml`. Attachments inside an email are counted in the preview and stay in the `.eml`. "Reference only" items are listed by name, date and note. The snapshot is **read-only**: edits there are not saved anywhere. Rows are limited to the zone and area that were exported.

## Rules that are enforced server-side

* `requireAuth` + `requireRole('owner', 'admin')` on every `/api/waitlist/*` route; therapist and read_only get 403, and other organisations get 404.
* A fixed field set. Unknown keys (e.g. `diagnosis`, `ndisNumber`) are dropped.
* Name, area, admin note, reference file name and reference note are screened for therapy/clinical terms and NDIS-number-shaped strings, and rejected with 400 if they match. This is a **heuristic backstop**, not a guarantee.
* `mmm_zone` is constrained 1–7 in the database.
* `.eml` only. Downloads are `Content-Disposition: attachment` + `nosniff` + `no-store`. The preview returns JSON text, never HTML.
* The ZIP includes only evidence ids passed in `?emails=` that also belong to rows in that export (same organisation, same zone/area filter).
* Audit events, with **field names, ids and counts only, never values**: `waitlist.entry_created|updated|removed`, `waitlist.evidence_added|referenced|viewed|downloaded|removed`, `waitlist.exported` (format, zone, rows, emails, references).
* CSV cells starting with `= + - @` are prefixed with `'`, to block formula injection. One side effect: a phone number written `+61…` shows as `'+61…` in the CSV.

## Files

`backend/migrations/054_waitlist.sql` · `backend/waitlist-routes.js` (mounted in
`server.js`, 8 MB JSON limit on `/api/waitlist`) · `frontend/current/waitlist.{js,css}`
· tab, view, ROLE_NAV and loader in `mockup_v3.html` · `#waitlist/<zone>` in
`navigation.js` · tests: `tests/waitlist-helpers.test.js`, the fabricated
fixture `tests/fixtures/waitlist/fabricated-enquiry.eml`,
`tests/waitlist-frontend-helpers.test.js`, `tests/integration/waitlist.itest.js`,
plus updated pins and guards.

## Running it locally with fabricated data

1. A local Postgres and a throwaway database (e.g. `therapy_scheduler_waitlist`), `npm run migrate`.
2. Start: `PORT=5031 DB_NAME=therapy_scheduler_waitlist WAITLIST_EMAIL_EVIDENCE_ENABLED=true NODE_ENV=development node backend/server.js`.
3. Seed fabricated owner/admin accounts and rows. Names like *Sample Person A*, `@example.test` addresses, and `.eml` files you write yourself.

Never seed it from real downloads or a real mailbox.

## Decisions needed before real data

**Storage**
1. Where `.eml` files live in staging/production. Today: inline in Postgres (`DOCUMENT_STORAGE_BACKEND=db`) or the shared Blob abstraction. Decide on the container, encryption and backup scope.
2. Retention: how long rows, removed rows (soft-deleted) and emails are kept, and who purges them. Nothing purges them today.
3. Whether `WAITLIST_EMAIL_EVIDENCE_ENABLED` is turned on at all in production, or whether only references are allowed.

**Permitted fields**
4. Confirm the field set: name, phone, email, area, MMM zone, status, dates, admin note. Is a free-text note acceptable at all, given the screen is heuristic?
5. Whether a source of truth for MMM zones is wanted (e.g. a lookup the user picks from). Zones are never inferred today, by design.
6. Whether admins should hold this by role, or whether it should become a delegated permission (`waitlist.*`) like `interviews.*`.

**Email content**
7. Real correspondence will often contain therapy or disability detail that the field screen cannot see inside an `.eml`. Decide whether storing such emails in an operational list is acceptable (privacy notice, consent, NDIS Practice Standards), or whether only references are allowed.
8. Whether the text preview is acceptable, or whether downloads only should be allowed.
9. Malware scanning of uploaded `.eml` files before others download them.

**Sharing and third-party access**
10. Who outside owner/admin may receive a shareable ZIP, and through what channel. Today there is no in-app send and no public link. A ZIP is personal information once downloaded, and the portal cannot revoke it.
11. Whether ZIP exports need a reason prompt, a watermark or a per-export approval, beyond the audit event.
12. Any Outlook/Graph integration (e.g. "save this email to the waitlist") is out of scope. It needs its own review, and no Outlook connection was made for this work.
