# Referral program

One list of people and organisations who may refer clients to Opal, seen three
overlapping ways: **reached out via the waitlist**, **existing relationship**,
and **new avenue**. A contact can be in more than one. No participant is ever
stored here, and nothing in it contacts anyone.

Code: `backend/referral-*.js`, `frontend/current/referrals.js`, migrations
`130_referral_program.sql` and `134_referral_payer_source.sql`.

## Who can do what

| Permission | Allows |
|---|---|
| `referrals.view` | See and filter the list |
| `referrals.manage` | Add, edit, archive, import, review |
| `referrals.discover` | Run discovery |
| Practice owner | All of these, plus **Splose checks** and **Who can use this page** |

Only the owner has these by default. The owner grants them per person in
**Who can use this page**, to administrators only. A grant stops working the moment
somebody is no longer an administrator, and a role change removes it. Making
them an administrator again does not bring it back.

## One page

What is waiting to be checked, links for finding new contacts, search and the
list are on one page. **More** holds the occasional jobs: finding contacts Opal
already has, importing a list, reading websites, and the two owner-only screens.

The links open Google, Google Maps and NDIS pages in a new tab. Their words come
from fixed lists of types and areas, so nothing about a client can be sent. The
NDIS register searches business names only and across Australia. NDIS's own
Provider Finder was out of service on 29 December 2026, so it is not linked.

## Quick marks and the trash

On each contact, for anybody who can edit the list. Everybody who opens the
page sees the same marks.

- **Star:** keeps a contact at the top.
- **Tags:** Called, Emailed, Left a message, Met up, Waiting to hear, Keen. The
  first contact tag moves New or Ready to contact to Contacted; removing the last
  one moves Contacted back to New. Other statuses are left alone.
- **Not relevant:** struck through, and last in the list from the next load. Undo with **Relevant after all**.
- **Trash:** the archive, renamed. **Undo** shows for ten seconds, and **Trash**
  keeps everybody until they are put back. Only the owner can delete for good.

## The Chrome button

`backend/referral-extension/` is a Chrome extension. **Chrome button** on the page
downloads it, already pointed at the portal it came from (`APP_BASE_URL`) and no
other. On a company's website it reads the page once, when pressed, and offers the
company, phone, email, website, role, areas and OT wording to check and save.

It holds no password or key. It saves through the person's own signed-in portal
page, so permission and duplicate checks are the portal's. Areas and OT are never
ticked for them. It refuses Splose, email and similar pages. It is installed by
hand; a Chrome Web Store listing needs the owner's developer account.

## Starting from nothing

The list starts empty. Until it holds a contact, the page shows **Find contacts**
instead of filters. It reads, in order, Splose, the plan managers in Invoicing and
the Waitlist, skips any the person may not open, and lists what it
finds to be checked. Nothing is added by looking. The same button is under **More**.

To try it with made-up data: `backend/scripts/seed-referrals-demo.js`.

## How a contact gets in

Staff add it, or it arrives as a **candidate** (waitlist referrers, an imported
list, Splose, plan managers in Invoicing, discovery)
and someone accepts it. Likely duplicates are shown at that point. The reviewer
decides; nothing is merged automatically. Each accepted source is kept with its
date, link and evidence. Nothing is written back to a source.

Listing two pages of one website reads them as two branches.
A website is known by the address it leads to, so an old address that redirects
is the same website. Listing a new page of a rejected website raises that page.

Rows from a list are "already seen" only when identical, so two people at one
mailbox both wait to be checked. A website or Splose contact that has changed replaces
its own unread entry, and a decision made on the older version is refused.
Attaching a source to a profile does not mark its other details as verified.

## Removing someone

Rejecting a candidate erases its details. An owner can permanently delete an
archived contact, which also clears its sources and the candidates it came from.
Both also remove that website, and any typed address that led to it, from the
discovery run history.
What remains is the decision, an internal id and one-way fingerprints (for a
website or Splose contact, its address or Splose id) so it is not raised again.
Accepted sources are kept until then. Database backups follow their own schedule.

Contacts from Splose, Invoicing or an imported list can be ticked and added
together. A possible duplicate stays behind. These are not marked as verified,
because looking down a list is not checking each detail. Waitlist referrers and
websites are always opened one at a time.

"Reported no in-house OT" needs evidence or it stays "Unknown". It raises
priority, and contacts with an OT, or unknown, stay in the list.

## From the waitlist

**Import a list → Read the waitlist** sends the *referrers* on the portal's
From the Waitlist: referrer name, company and email only. It needs
`referrals.manage` and the Waitlist's own owner/admin role. Client details are
used once, in memory, to leave out a referrer who is the client or shares their
surname, or whose name says they are family ("Pat (mother)"). A referrer is also
left out when the company does not look like an organisation. It must contain a
word such as Services, Pty Ltd or Hospital, or match the referrer's work email.
The same applies when the client's full name was not recorded. The screen counts
who was left out and why, and a coordinator left out this way can be added by hand. Family with another surname and a real employer cannot
be recognised, so the reviewer still checks. No waitlist row, area or date is kept, and the Waitlist is not changed.
The Waitlist does not record the referrer's role, so the reviewer sets it.
Referrer columns arrived in migration 129; older rows are blank until filled in.

## From Invoicing

**Find contacts** also reads the payer directory. It needs `manage_billing`, and
takes the name and email of plan managers only. Clients, nominees and payers of
unknown type are never read. The email is where invoices go, so it may not be the
right person for referrals. One plan manager held by both Splose and Invoicing
waits once, as the Splose contact.

## Regions

Fifteen regions plus Unknown / unmapped. Three things are kept apart: where the
office is, what the contact says they cover, and (owner only) where Opal's
current clients live. Regions are the broad areas in “More filters”; they have no
boundaries, because no source for them was supplied, and do not use MMM zones.
The owner assigns each client locality
to a region; until then it counts as unmapped.

## Suburb map

The map shows WA in council areas. Zoom in, or press a council, and it opens into
its suburbs. Press a suburb to choose it; the next press replaces it. Turn on
“Select multiple” to add and remove suburbs one by one. “Choose all” takes the
whole council.
The list and counts follow at once, together with search, role, OT and workflow
filters. Pressing a contact in the list chooses it: the map flies to its **service
area** and never to its office. The line above the map says how sure it is.

| What is recorded | What the map shows |
|---|---|
| Suburbs | Their real shapes, solid if confirmed and dashed if to check |
| A broad area | A soft dashed circle labelled “broad area, not exact” |
| Only their own words | The words. Nothing is drawn, and the map stays put |
| Nothing | “Service area not recorded”. The map stays put |

Pressing it again
lets it go and returns the map to where it was, unless the map was moved by hand.
**Show details** opens everything about the contact.

A contact has two separate suburb lists: what it **covers** and where its
**office** is. One never fills in the other. Each suburb is *confirmed* (with how
we know, who said so and when) or *to check*.

| What is recorded | When its suburb is chosen |
|---|---|
| Confirmed or to check there | Listed, and marked if to check |
| Only a broad area, or only their own words | Left out, counted under “might also cover it”, shown on request |
| Nothing | The same, as “not recorded” |
| Confirmed suburbs elsewhere, no broad area | Left out |

A broad area's circle is a rough place, not a boundary, and is never turned into
suburbs. For all of Perth, tick its three parts: they are drawn as one. Existing
contacts keep everything; none was given a suburb by the change.

**Checking coverage:** Referrals → More → “Check suburb coverage”, or “Check
suburbs” on a contact. Suburb names found in their saved details are offered with
the words around them, and are only added when somebody chooses them. Confirming
needs a reason. New ones start as to check.

**Where the shapes come from:** ABS Suburbs and Localities and Local Government
Areas, 2021, CC BY 4.0, simplified. 1,699 suburbs. Compared with OpenStreetMap, 16
newer or renamed names are missing, such as Lakewood and Yilkari. A suburb across
two councils sits in the one holding most of it. Google’s own boundaries are not
used: its terms do not allow copying them, and showing them needs a key and billing.
To refresh, run `backend/scripts/build-wa-suburb-map.js`, then raise the version
in `referral-map.js` and its guard test. Suburb codes are ABS codes, so a newer
edition needs the saved ones checked first.

## Restricted side (owner only)

Worked out from Splose on request and not saved. Counts under 5 are hidden.
Discovery code cannot import it, and a test enforces that.

- **Contacts read:** Plan manager, Referrer, GP, Specialist. Others are left in
  Splose because they may be family.
- **Relationship:** the contact is on an open case (`case.contactId`). Splose
  does not record what role the contact plays on that case.
- **Dormant prompt:** a client on an open case has had no appointment start in
  42 days and has none booked. It is a prompt to look, not evidence of a cause,
  of capacity, or of a changed relationship. This is stricter than the Dormant
  Cases screen, which ignores future bookings. As there, reports and
  non-face-to-face work do not count as an appointment.

## Discovery

Brief (region and type, chosen from fixed lists) → public websites → candidates
→ human review. It reads websites staff paste in, or finds them with Google
Places. Only the website address is taken from Places, because its terms
restrict storing the rest; facts come from the organisation's own site. It
respects `robots.txt` and refuses private network addresses.

Simple rules read each page. If the AI gateway is configured it also reads the
page, and any claim without a word-for-word quote on that page that supports it
is dropped. "Reported no in-house OT" needs a sentence about OT itself: one about
vacancies, capacity, one kind of report or one place is left as Unknown.

A website found through Places that could not be read is reported without its
address.

## What it needs

| Missing | Effect | Needed |
|---|---|---|
| NDIS workbook | Not imported; source unidentified | The file or address, publisher, reuse permission, column meanings, update frequency |
| `ENABLE_REFERRAL_DISCOVERY=true` | Discovery off in staging and production | Set the flag; allow outbound web access |
| `GOOGLE_MAPS_API_KEY` | Staff must paste websites | Key with Places API (New); `websiteUri` is a higher-priced field |
| AI gateway | Rules only | The existing approved Bedrock configuration |
| Splose connection | Splose checks unavailable | The owner connects it in Settings, then an owner check of contact types and case contacts against live data |

No live run of Splose, Google Places, the AI model or a public website has been
done. Tests use fictional data.

## Rollout

1. Staging: deploy code, run migration 130, restart, check `/ready`.
2. Owner: open **Splose checks**, compare a few contacts with Splose, assign localities.
3. Owner: grant access to the chosen staff.
4. Turn discovery on in staging, run one brief with a few pasted websites, and
   compare every candidate with its page before adding the Places key.
5. Repeat for production.

To back out, turn the flag off or redeploy the previous code. The new tables are
separate and can stay.
