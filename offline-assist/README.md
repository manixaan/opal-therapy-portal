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
cloud AI, even after a reload. It links to the offline page and passes no text to it. Choosing it while
connected doesn't open the helper, which still waits for a real outage. It isn't offered on iPhones,
iPads or in Office.

**Assist also switches by itself** in a browser that has been connected to the helper (the last step of
the set-up). While the tab is in view it checks the portal every 20 seconds, and three checks in a row
with no answer count as an outage:

| In Assist when the portal goes | What happens |
|---|---|
| Nothing in progress | The tab moves to Opa offline. When the portal is back it returns by itself, unless there is text on the page; then it shows a link |
| A draft, an open panel or document, an attachment, dictation, or an answer on its way | The tab stays, so nothing is lost, and offers Opa offline in a new tab. If there is a draft, the button copies it first |

An error message from the portal is an answer, so it never causes a switch.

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
| Mac is low on memory | Doesn't start. If memory becomes critical partway, or a warning lasts about 10 seconds, it stops and frees the memory. A brief warning while the model loads is allowed |
| Setup breaks (Ollama closed, model missing or changed) | A daily reminder **while still online**, so it's fixed before the next outage |
| Helper crashes | macOS restarts it. The log keeps the kind of error, never the text |
| Setup check fails during an outage | Tried again every minute |
| Mac wakes from sleep | Stays closed until the portal has been checked again |
| An answer is cut off or garbled | It is discarded and the clinician's text is put back in the box |

The part that handles clinical text can't open any connection outside the Mac. A separate small
process checks the portal and is never given any text. Logs hold times, task types and reason codes only.
Ollama is a third program with its own network access; use the network test in step 5 of the
[test bench guide](../local-ai-bench/README.md).

## Saved chats, with a PIN

Optional, one person at a time, and off unless the portal has `OPA_OFFLINE_CHATS_ENABLED=true` as well as
`OPA_OFFLINE_ENABLED=true`. The person chooses **Save chats for offline use** in Opal Assist, then a PIN.

- **Copied:** their own last 50 Assist chats (up to 100 messages each), every 5 minutes while online. Client chats are copied only for
  clients they may see that day. No client files, calendar or case notes.
- **Offline:** they open the copy with the PIN, read, and carry on with the offline AI. Each question and answer is saved,
  encrypted, before it is shown.
- **Back online:** while the copy is open, what was written joins the same chats, placed by time and marked "Written offline".
  Names are hidden first, and the person sees each message as it will be stored and presses Send, as they do online.
  Nothing is overwritten or filed.
- **Locked** after 5 quiet minutes. **Deleted** after 10 wrong PINs, 7 days without the portal (once the Mac is confirmed offline; if it can connect, it asks the portal instead), an unlink, a changed password,
  "sign out everywhere", or the account being suspended or made read-only. Unsent writing goes with it.

How it is protected (`lib/vault.js`): the key needs both the PIN and a random secret in the Mac user's Keychain, so a copied
disk is not enough. The portal secret that fetches chats is under the same lock, and the portal stores only its hash. After a restart
nothing is fetched until the PIN is entered once.

What this does **not** stop: a program already running as that Mac user while the copy is open. FileVault, a screen lock and
one Mac login per person still matter.

Codes for people named offline start at 101 (`[STAFF_101]`). Phone numbers and similar details show as codes in the portal
afterwards; they stay readable in the Mac's copy.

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

## Set up with the installer

Needs Node 20 and Ollama on the Mac, and the practice's approval of one exact model (its 64-character
digest). It copies the helper to `~/Library/Application Support/OpaOffline`, starts it at every login
and downloads the model if it is missing.

```bash
node install.js install --portal https://portal.example --approve <digest>
```

**The usual Opal Assist icon works too.** Once Opal Assist has been opened online with offline use switched on, the browser
keeps a small start page (`frontend/current/assist-sw.js`, `assist-away.html`). Opened with no connection, Assist shows that
page and goes on to the offline AI here, and an open, idle Assist moves by itself. The start page holds no chats or names.

- **Icon made with Chrome:** it stays in the same window, with a small address bar.
- **Icon made with Safari:** Safari keeps such an app's storage apart, so the first time the person presses **Open the offline AI**;
  after that it is automatic. Safari is expected to open the offline page in the default browser, not inside the app, and it blocks
  a secure page from reaching the helper any other way.

It also puts **Opal Assist Anywhere** in the person's Applications folder. Online, it opens Opal Assist
and the usual sign-in. Offline, it opens Opa offline, which has no sign-in: the portal's can't load
without a connection, and there is nothing behind the page to protect, as it holds no client records and
saves nothing. The Mac's own login and FileVault are the lock. So a use record still can't show who was
at the keyboard; see [Use records](#use-records).

While online, open it, sign in, then open it once more. That connects the browser, so an open Assist tab
can switch by itself. A different browser can be connected at `http://127.0.0.1:4317/connect`.

For another Mac, make a folder to copy across, with a file to double-click:

```bash
node install.js package --portal https://portal.example --approve <digest> --out <new folder>
```

It is not signed by Apple, so macOS will warn before opening it. To remove it: `node install.js uninstall`.

To try the switch on one Mac with made-up data, run `npm run local:staging -- --offline-ai --ref HEAD`
from the repository root and install with `--portal http://opal-staging.localhost:5040`. That portal
stops answering when Wi-Fi is turned off. Its cloud AI is not connected, so only the offline half answers.

## Set up by hand

Needs approval first, then steps 1 to 5 of the [test bench guide](../local-ai-bench/README.md).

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

- **A signed installer.** The one here needs Node and Ollama first, and macOS warns about it. That is
  fine for a few Macs set up by one person, not for every clinician. Updates are a reinstall.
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
