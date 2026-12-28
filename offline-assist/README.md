# Opa offline

A small AI on the clinician's own Mac that opens only when Opal Portal can't be reached. When the
portal is back, it closes and normal Opa (Amazon Bedrock) takes over again.

**Status: built and tested with a stand-in model. Not run on a Mac or with a real model, and switched
off by default.** Model choice and alternatives: [`docs/LOCAL_AI_FEASIBILITY.md`](../docs/LOCAL_AI_FEASIBILITY.md).

## What the clinician sees

1. The connection drops. Within about 30 seconds a macOS notification says the portal can't be
   reached and Opa offline is ready.
2. Opa in an open portal tab shows a warning badge and an **Open Opa offline** button. If the tab was
   closed, the page still opens at `http://127.0.0.1:4317`. Bookmark it.
3. The page can answer a question, reword text, or draft a case note.
4. When the portal returns, a second notification says so and the offline page stops taking requests.
   What is on the page stays until it is closed.

**In Opal Assist** (`/assist`, on a Mac) there is also a **Use offline** button. Choosing it locks that
page: until the person presses **Use online**, nothing they typed can be sent to the portal or the
cloud AI, even after a reload. It links to the offline page and passes no text to it. Assist never
switches by itself in either direction. Choosing it while connected doesn't open the helper, which
still waits for a real outage. It isn't offered on iPhones, iPads or in Office.

It can't see the calendar, client records or anything else in the portal. Nothing typed or answered is
saved, or sent to the portal or Bedrock afterwards. The clinician copies what they need. The fact that
AI was used is recorded; see [Use records](#use-records).

It opens a separate page because the portal's page can't load without internet, and Safari blocks a
secure website from calling a program on the same Mac.

## How it fails safely

| If this happens | Then |
|---|---|
| Wi-Fi drops for a few seconds | Nothing. It takes three failed checks in a row to switch, and three good ones to announce the portal is back. New questions are refused from the first good one |
| Mac has no network at all | Switches at the next check, or after three if it has just started or woken, as Wi-Fi needs a moment |
| Hotel or hospital Wi-Fi with a sign-in page | Counts as offline until sign-in is complete |
| Portal gives an error, or Opa refuses or is switched off | Stays closed. **It is never a way around a refusal** |
| Portal is down but the internet works | Opens, because the clinician can't reach Opa either way |
| It can't tell whether the Mac is online | Stays closed |
| Practice switches AI off | Each Mac closes it at its next online check, and stops any answer in progress. **A Mac that stays offline can keep going for up to 7 days** |
| Portal can't confirm the off switch | It gives no answer, so the Mac's earlier permission is neither renewed nor removed |
| Page is closed mid-answer | The AI stops |
| Mac hasn't been online for 7 days | Pauses until it connects, so the off switch can't be avoided forever |
| Mac is low on memory | Doesn't start. If memory runs short partway, it stops and frees the memory |
| Setup breaks (Ollama closed, model missing or changed) | A daily reminder **while still online**, so it's fixed before the next outage |
| Helper crashes | macOS restarts it. The log keeps the kind of error, never the text |
| Setup check fails during an outage | Tried again every minute |
| Mac wakes from sleep | Stays closed until the portal has been checked again |
| An answer is cut off or garbled | It is discarded and the clinician's text is put back in the box |

The part that handles clinical text can't open any connection outside the Mac. A separate small
process checks the portal and is never given any text. Logs hold times, task types and reason codes only.
Ollama is a third program with its own network access; use the network test in step 5 of the
[test bench guide](../local-ai-bench/README.md).

## Use records

Each time the model is asked, the Mac saves one record: a random id, the time to the minute, the task
type, and whether it was answered, stopped or failed. There is no place in it for words, names or the
session date. If the record can't be saved, the model isn't asked.

When the portal is confirmed back, the Mac opens a small page in the clinician's browser, behind their
other windows. The records go to the portal through **their existing sign-in**, and the Mac deletes
its copies once the portal confirms. The helper itself has no portal password, key or token.

| If this happens | Then |
|---|---|
| Clinician is signed out | The page asks them to sign in, then carries on. Records wait on the Mac |
| Sending fails, or the portal drops again | Records stay. Another try in 4 hours, at the next return, or with **Send now** on the offline page |
| Saved, but the confirmation is lost | Sent again. The portal recognises the id and keeps one copy |
| Mac or helper crashes mid-answer | The record survives, marked "started" |
| A record file is damaged or missing | The rest are sent, and both pages say so. A damaged file is kept on the Mac, renamed `.damaged`, until someone removes it |
| Offline Opa is switched off | Records already made are still sent |
| Account is read-only | The portal refuses, as it does for every change by that role. Records stay on the Mac |
| Another website tries to send made-up records | Refused: it can't know the one-time code |

Each person can read the records they sent (`GET /api/opa/offline-usage`). Only people who can view
audit logs, currently the Owner role, can read the practice's (`GET /api/opa/offline-usage/practice`).
Both return the latest 200. There is no screen for this yet.

**What a record does not prove.** Nobody signs in to use Opa offline, so it shows who *sent* the
record, not who was at the keyboard. If two clinicians share a Mac, one person's use can be sent under
the other's name. Until that is solved, use this only on a Mac with one clinician and one macOS account. Times come from the Mac's clock. Someone with full control of the
Mac could delete a record before it is sent.

## Keeping the Mac fast

- While online, no model is loaded. The helper makes one small check every 15 seconds.
- The model loads on the first question and is released 2 minutes after the last one.
- One request at a time.
- It starts only if macOS reports normal memory pressure and at least 40% of memory available. That
  40% is a starting guess to adjust on a real MacBook Air.

## Set up one test Mac

Needs approval first, then steps 1 to 5 of the [test bench guide](../local-ai-bench/README.md). These
Mac commands have not been run.

1. Copy `config.example.json` to `~/Library/Application Support/OpaOffline/config.json` and set
   `portalUrl` to the portal's address.
2. Check the model setup:

   ```bash
   node opa-offline.js check ~/"Library/Application Support/OpaOffline/config.json"
   ```

3. Start it at every login:

   ```bash
   node opa-offline.js plist ~/"Library/Application Support/OpaOffline/config.json" > ~/Library/LaunchAgents/au.opaltherapy.opa-offline.plist
   ```

   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/au.opaltherapy.opa-offline.plist
   ```

4. Allow notifications if macOS asks. They may appear under "Script Editor".
5. On the portal, set `OPA_OFFLINE_ENABLED=true`. Leave it off in production until the pilot passes.
6. Turn Wi-Fi off and check each step in "What the clinician sees".

To stop it:

```bash
launchctl bootout gui/$(id -u)/au.opaltherapy.opa-offline
```

## Not done yet

- **An installer.** This needs Node and a copy of the repository on the Mac. That is fine for one test
  Mac, not for every clinician.
- **A screen for the practice to read use records.** They are stored, but only the API shows them.
- **Automatic checks.** GitHub does not run this folder's tests yet. Run them by hand.
- **Networks that need a proxy.** The connection check ignores the Mac's proxy settings, so on such a
  network it could think the portal is unreachable while the browser still works.
- **Bedrock's safety filter has no offline equivalent.**
- **Word and PDF files.** The test bench makes them; this page does not.

## Before anyone relies on it

Follow the [Mac test plan](../docs/OFFLINE_OPA_MAC_TEST_PLAN.md).

## Tests

```bash
node --test
```
