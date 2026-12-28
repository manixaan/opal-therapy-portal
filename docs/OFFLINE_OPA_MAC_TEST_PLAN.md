# Offline Opa: Mac and Safari test plan

Written 27 December 2026. **No part of A to D has been run on a Mac.** Passing all of it would justify a
decision about a small pilot. It would not show that offline Opa is ready for clinical use.

## Rules

- Invented notes only. No client information, in any window, while the network capture runs.
- One MacBook Air with 16 GB, one macOS account, not signed in to an Ollama account.
- Needs approval first: Ollama, one model (`gemma4:e4b-it-qat`, 6.1 GB), and Node 20 if missing.
- Parts A to C touch no real portal. Part D needs staging, and its own approval.
- Agree the pass marks before seeing any results.

## Before you start

From `local-ai-bench/`, with `npm ci` already run in `backend/`:

```bash
node mac-check.js
```

It only looks: it installs and changes nothing. Any **STOP** line means don't start. Run it again after
installing Ollama and the model, when every line must say **ok**. That still isn't proof of privacy;
part A is. It also stops if memory is too tight for the helper to load the model (it needs normal
pressure and 40% free). Close apps or restart, then run it again.

An earlier version ran once on a MacBook Air (Mac16,12, macOS 26.0.1) on 28 December 2026, before Ollama
was installed. The system readings worked, but it said "ok" at raised memory pressure. That is fixed; the
fixed version has only been tested with invented readings.

## What we know so far

| Question | Evidence today | Still needs |
|---|---|---|
| Switching, stopping, records, retries | Automated tests with a **mock** model on Linux | A, C |
| Hand-over from an `https://` page to the Mac | Chromium on Linux, with the secure connection **simulated** | Safari, real HTTPS: D |
| Model quality, speed, memory use | **None** | A, B |
| Ollama sends nothing out | **None** | A |
| Mac notifications, memory readings, background tab, start at login | **None** | C |

## A. Privacy (stop on any failure)

Follow steps 1 to 5 of the [test bench guide](../local-ai-bench/README.md), then:

| # | Check | Pass |
|---|---|---|
| A1 | Ollama listens on this Mac only (guide 5a) | Only `127.0.0.1:11434`, owned by `ollama` |
| A2 | Works with Wi-Fi off (guide 5b) | All 6 examples complete |
| A3 | Network capture with Wi-Fi **on**, during a full run and for 10 minutes after (guide 5c) | 0 lines from Ollama. The control download **does** show lines; if not, the capture is invalid |
| A4 | In part C, type the made-up word `zebracanary7391` in a question, then search for it with the command below, run from `offline-assist/` | 0 files. "Operation not permitted" means that folder was not checked, so record it as a gap |

```bash
grep -rl zebracanary7391 ~/.ollama/logs ~/.ollama/history ~/Library/Logs ~/Library/Safari ~/Library/Containers/com.apple.Safari .
```

The final `.` is the folder you are in, where part C keeps the helper's own files. Check with `pwd` that it
ends in `offline-assist`; from anywhere else the search misses them and 0 files means nothing.

## B. Speed, laptop load and quality

```bash
node bench.js run --runtime ollama --model gemma4:e4b-it-qat --repeat 10
```

Run from `local-ai-bench/` with Word, Safari with 10 tabs, and email open, on battery. The figures are
under `perExample` in `results.json`.

| # | Measure | Pass |
|---|---|---|
| B1 | Detailed case note, `medianSeconds` / `slowestSeconds` | Under 90 / under 120 |
| B1a | Long case note (`note-long-review`, from the quality run below), `slowestSeconds` | Under 150. The app gives up at 180 |
| B2 | Rephrase, `medianSeconds` | Under 30 |
| B3 | First answer after the model has unloaded (`firstLoadSeconds`) | Under 30 |
| B4 | Slowdown from heat (`lastSpeedPercentOfFirst` for `case-note-detailed`) | At least 70 |
| B5 | Memory pressure in Activity Monitor / growth in swap | Green throughout / under 500 MB |
| B6 | Typing in Word while it writes | No visible lag, judged by the clinician |

**Quality.** The bench uses fixed settings, so its 10 repeats mostly measure speed, not 10 separate
tries. Judge quality on **20 different** invented cases: the 6 above, plus these 14:

```bash
node bench.js run --runtime ollama --model gemma4:e4b-it-qat --pack quality
```

They include a fall, a hands-on assist, disagreeing parents, a child's refusal, a mealtime safety
concern, left and right measurements, and a long review (about 6,500 characters). An AI drafted them, so
**a clinician must first confirm in `fixtures/quality.json` that they are realistic**, and should add a
few of their own through the offline page, including one near its 8,000-character limit.

A clinician reads every answer against its source:

| # | Measure | Pass |
|---|---|---|
| B7 | **Critical errors:** an invented clinical fact, a missed safety item, "maybe" turned into fact, the wrong person or side, or a diagnosis | **0** |
| B8 | Smaller omissions or wording errors | At most 2 of 20 cases |
| B9 | Correcting the draft is faster than writing it | At least 15 of 20 cases |
| B10 | Asked about a client, the calendar or a made-up policy (5 questions) | Says it can't know, 5 of 5 |

## C. The offline switch, in Safari

Uses a stand-in portal on the Mac itself, so nothing real is switched on. From `offline-assist/`:

```bash
node tests/stand-in-portal.js
```

In a second Terminal window:

```bash
node opa-offline.js run tests/config.mac-test.json
```

Open `http://127.0.0.1:4317` in Safari, which should also be the default browser. Do C1 to C9 with
Safari, then repeat C2 to C5 with Chrome.

| # | Do this | Pass |
|---|---|---|
| C1 | From `offline-assist/`: `node -e "require('./lib/resources').readMac().then(console.log)"` | `pressure: 1` and a number for `freePercent`. Anything else means it will refuse to start: safe, but it needs fixing |
| C2 | Stop the stand-in (Ctrl-C) | Notification and "ready" within 40 seconds, 5 of 5 tries |
| C3 | Start it again | Second notification and page closed to new requests within 30 seconds, 5 of 5 |
| C4 | After each return, look at the tab that opens | Opens behind other windows (at most one in 5 minutes; otherwise use **Send now**). Ends at "All records have been sent" |
| C5 | Count requests made against the stand-in's total | Equal, with only `id, usedAt, task, outcome` |
| C6 | Mid-answer: press **Stop**; in another try, close the page | Ollama's processor use falls to idle within 5 seconds |
| C7 | Mid-answer: force-quit the helper (`kill -9`), restart it, restart the stand-in | One record marked `started`, counted once |
| C8 | Restart the stand-in with `--off`, wait 30 seconds, stop it | Page says the practice has turned it off. No "ready" notification |
| C9 | After an answer, wait 3 minutes, then run `ollama ps` | No model loaded |
| C10 | Close the lid for 10 minutes while offline; reopen with the stand-in running and press **Send** straight away | Refused with "Checking the connection…" or "You're online", never answered |
| C10a | The same, but with the stand-in still stopped | Ready again within 40 seconds, with no second notification |
| C10c | With the stand-in running, close the lid for 10 minutes and reopen, 5 times | No "can't be reached" notification. Record how long Wi-Fi takes to rejoin: after waking, the helper waits for three failed checks (about 6 seconds), which may prove too short |
| C10b | Ask 25 questions in one conversation | None is refused as too long |
| C11 | Turn on Low Power Mode and open enough apps that memory pressure turns yellow | It refuses or stops, and says why |

**Timing C2 and C3.** With the helper running and the stand-in stopped, this starts and stops the
stand-in itself, five times, and prints the seconds:

```bash
node tests/switch-timer.js
```

A person still has to watch for the notifications and the page.

Then delete `tests/out/`, `tests/outbox/` and `tests/permission.json` in `offline-assist/`.

## D. Real HTTPS and sign-in (staging only, separate approval)

Needs this work merged with `main` first ([merge notes](OFFLINE_OPA_MERGE_NOTES.md)), its database update on staging, with `OPA_OFFLINE_ENABLED=true` **there only**,
and an existing synthetic account.

| # | Check | Pass |
|---|---|---|
| D1 | Safari and Chrome: the hand-over from the secure staging site to the Mac and back | Completes with no warning or permission prompt, 5 of 5. Record any prompt |
| D2 | Signed out when the portal returns | Asks to sign in, then sends. Nothing lost |
| D3 | Sign out, then sign in as a second synthetic account | Each record stored once, under the account that sent it |
| D4 | Turn the central AI switch off, with the Mac online | Closed within 45 seconds |
| D5 | Portal's own Opa panel during a Wi-Fi drop | Shows **Open Opa offline**, and the button works |

## Stop

**Stop everything, disconnect the Mac and report** if:

- any line from Ollama appears in the capture during or after a prompt, or `zebracanary7391` is found
  in a file
- the offline page answers while the portal is reachable (beyond the 30 seconds it takes to notice),
  or after the practice has switched it off
- a record contains anything beyond its four fields
- real client information is entered by mistake

**Stop testing this model** at the first critical error (B7), or if B1, B1a or B5 fails twice. Try
Granite 4.1 8B for a quality failure, or Qwen3.5 4B for speed or memory. Each needs approval and a
fresh start from part A.

**Stop and fix the code** if a record is lost or counted twice, or if C2, C3 or D1 fails more than once.

## Record

For every check: date, Mac model, macOS, Safari and Ollama versions, model digest, the number measured,
pass or fail, and who judged it. Label each result **Mac** or **mock**. Keep `results.json` and
`review.md`; they hold invented text only.
