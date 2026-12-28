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

It can't see the calendar, client records or anything else in the portal. Nothing on the page is
saved, and nothing is sent to the portal or Bedrock afterwards. The clinician copies what they need.

It opens a separate page because the portal's page can't load without internet, and Safari blocks a
secure website from calling a program on the same Mac.

## How it fails safely

| If this happens | Then |
|---|---|
| Wi-Fi drops for a few seconds | Nothing. It takes three failed checks in a row to switch, and three good ones to switch back |
| Mac has no network at all | Switches at the next check |
| Hotel or hospital Wi-Fi with a sign-in page | Counts as offline until sign-in is complete |
| Portal gives an error, or Opa refuses or is switched off | Stays closed. **It is never a way around a refusal** |
| Portal is down but the internet works | Opens, because the clinician can't reach Opa either way |
| It can't tell whether the Mac is online | Stays closed |
| Practice switches AI off | Each Mac closes it at its next online check |
| Mac hasn't been online for 7 days | Pauses until it connects, so the off switch can't be avoided forever |
| Mac is low on memory | Doesn't start. If memory runs short partway, it stops and frees the memory |
| Setup breaks (Ollama closed, model missing or changed) | A daily reminder **while still online**, so it's fixed before the next outage |
| Helper crashes | macOS restarts it |
| An answer is cut off or garbled | It is discarded and the clinician's text is put back in the box |

The part that handles clinical text can't open any connection outside the Mac. A separate small
process checks the portal and is never given any text. Logs hold times and reason codes only.
Ollama is a third program with its own network access; use the network test in step 5 of the
[test bench guide](../local-ai-bench/README.md).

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
- **Use records reaching the practice.** Offline use is logged only on that Mac.
- **Bedrock's safety filter has no offline equivalent.**
- **Word and PDF files.** The test bench makes them; this page does not.

## Tests

```bash
node --test
```
