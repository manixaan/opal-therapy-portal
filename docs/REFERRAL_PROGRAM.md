# Referral program

One list of people and organisations who may refer clients to Opal, seen three
overlapping ways: **reached out via the waitlist**, **existing relationship**,
and **new avenue**. A contact can be in more than one. No participant is ever
stored here, and nothing in it contacts anyone.

Code: `backend/referral-*.js`, `frontend/current/referrals.js`, migration
`130_referral_program.sql`.

## Who can do what

| Permission | Allows |
|---|---|
| `referrals.view` | See and filter the list |
| `referrals.manage` | Add, edit, archive, import, review |
| `referrals.discover` | Run discovery |
| Practice owner | All of these, plus the Restricted and Access screens |

Only the owner has these by default. The owner grants them per person on the
Access screen.

## How a contact gets in

Staff add it, or it arrives as a **candidate** (waitlist referrers, an imported
list, Splose, discovery)
and someone accepts it. Likely duplicates are shown at that point. The reviewer
decides; nothing is merged automatically. Each accepted source is kept with its
date, link and evidence. Nothing is written back to a source.

"Reported no in-house OT" needs evidence or it stays "Unknown". It raises
priority, and contacts with an OT, or unknown, stay in the list.

## From the waitlist

**Import a list → Read the waitlist** sends the *referrers* on the portal's
Waitlist to Review: referrer name, company and email only. It needs
`referrals.manage` and the Waitlist's own owner/admin role. Client details are
used once, in memory, to leave out a referrer who is the client or shares their
surname; a referrer with no company is also left out, because they may be
family. No waitlist row, area or date is kept, and the Waitlist is not changed.
The Waitlist does not record the referrer's role, so the reviewer sets it.
Referrer columns arrived in migration 129; older rows are blank until filled in.

## Regions

Ten regions plus Unknown / unmapped. Three things are kept apart: where the
office is, what the contact says they cover, and (owner only) where Opal's
current clients live. The map is a picker. It shows no boundaries, because no source
for them was supplied, and does not use MMM zones. The owner assigns each client locality
to a region; until then it counts as unmapped.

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
page, and any claim without a word-for-word quote on that page is dropped.

## What it needs

| Missing | Effect | Needed |
|---|---|---|
| NDIS workbook | Not imported; source unidentified | The file or address, publisher, reuse permission, column meanings, update frequency |
| `ENABLE_REFERRAL_DISCOVERY=true` | Discovery off in staging and production | Set the flag; allow outbound web access |
| `GOOGLE_MAPS_API_KEY` | Staff must paste websites | Key with Places API (New); `websiteUri` is a higher-priced field |
| AI gateway | Rules only | The existing approved Bedrock configuration |
| Splose connection | Restricted screen unavailable | The owner connects it in Settings, then an owner check of contact types and case contacts against live data |

No live run of Splose, Google Places, the AI model or a public website has been
done. Tests use fictional data.

## Rollout

1. Staging: deploy code, run migration 130, restart, check `/ready`.
2. Owner: open Restricted, compare a few contacts with Splose, assign localities.
3. Owner: grant access to the chosen staff.
4. Turn discovery on in staging, run one brief with a few pasted websites, and
   compare every candidate with its page before adding the Places key.
5. Repeat for production.

To back out, turn the flag off or redeploy the previous code. The new tables are
separate and can stay.
