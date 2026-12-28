# Local AI test bench

Runs three jobs (rephrasing, case notes, a short progress report) against a model on this
computer, using invented text only. Reports and case notes are also saved as Word and PDF.

It is separate from the portal, is not in the deployment package, and cannot switch to a cloud model.
[Opa offline](../offline-assist/README.md) uses the same model connection and safety checks. Why, and which models:
[`docs/LOCAL_AI_FEASIBILITY.md`](../docs/LOCAL_AI_FEASIBILITY.md).

**Do not use real client information.** The bench has no option for entering your own text.

## Try it now (nothing to install beyond the portal's own packages)

Needs Node 20 or later, and `npm ci` already run in `backend/`. From this folder:

```bash
node bench.js run
```

```bash
node --test
```

The first uses a stand-in that replays hand-written answers. It shows the bench works. It says
nothing about how good or fast a real model is.

## On a real MacBook Air

Steps 2 and 3 download software. **Get approval first.** Apart from step 1, the commands below have not been
run on a Mac.

### 1. Check and record the hardware

```bash
node mac-check.js
```

It changes nothing. Sort out every **STOP** line before going on. For the record, also run:

```bash
sysctl -n hw.model machdep.cpu.brand_string hw.memsize; sw_vers -productVersion; df -h /; fdesetup status; sysctl vm.swapusage
```

`hw.memsize` should be 17179869184 (16 GB). If it is 8589934592 (8 GB), stop: none of the listed
models suits it. FileVault should be on.

### 2. Turn Ollama's cloud features off, then install it

Do this **before Ollama is installed**, so it never runs with cloud features on. The command creates the
settings file only if there isn't one, then shows it:

```bash
mkdir -p ~/.ollama && { [ -e ~/.ollama/server.json ] || echo '{ "disable_ollama_cloud": true }' > ~/.ollama/server.json; }; cat ~/.ollama/server.json
```

It must show `"disable_ollama_cloud": true`. If the file was already there without it, add the setting
instead of replacing the file, and quit Ollama if it is running.

Then install from <https://ollama.com/download> (macOS 14 or later) and open it.

Do not sign in to an Ollama account. Do not set `OLLAMA_HOST`, `OLLAMA_ORIGINS` or `OLLAMA_DEBUG`.

### 3. Download one approved model

```bash
ollama pull gemma4:e4b-it-qat
```

```bash
curl -s http://127.0.0.1:11434/api/tags
```

Copy the model's full 64-character `digest` into `models.json` and set `approved` to `true`. If the
weights ever change, the bench refuses to run.

### 4. Check the setup, then run

```bash
node bench.js check --runtime ollama --model gemma4:e4b-it-qat
```

```bash
node bench.js run --runtime ollama --model gemma4:e4b-it-qat --repeat 5
```

Add `--pack quality` for 14 longer and harder invented cases.

Run it twice: once with everything else closed, and once with Word, a browser and the portal open.
The second is the one that matters. Stay on battery for one run, and do not use a cooling stand.

### 5. Prove the text stays on the laptop

The bench controls its own connections. It cannot see what Ollama does, so check from outside.
Do all three.

**a. Ollama is listening to this laptop only.** Expect `127.0.0.1:11434` and the process name
`ollama`. An `ssh` process here would mean the port leads to another machine.

```bash
lsof -nP -iTCP:11434 -sTCP:LISTEN
```

**b. It works with no network.** Quit Ollama. Turn Wi-Fi off and unplug any cable or phone tether.
Reopen Ollama and run step 4. If it completes, the answers came from the laptop.

**c. It sends nothing when the network is on.** Working offline does not prove silence online.
Turn Wi-Fi on, start this in a second Terminal window, run step 4 again, then press Ctrl-C:

```bash
sudo tcpdump -i pktap,all -k NP -n 'tcp or udp' | grep -i -E 'ollama|llama|mlx' | grep -v -E '127\.0\.0\.1|::1'
```

Expect no lines. An update check would appear here. Find out what any line is before going further.
As a control, run `ollama pull` for the model you already have: lines **should** appear. If none do,
the capture is not working and an empty result means nothing.

For ongoing use, block Ollama's outgoing connections. The built-in macOS firewall filters incoming
connections only, so this needs a tool such as LuLu or Little Snitch, or a device-management filter.
Those need approval too.

### 6. Measure

| Question | Where |
|---|---|
| Seconds per job | `medianSeconds`, `slowestSeconds` for each example, under `perExample` in `results.json` |
| Wait before the first word | `ttftMs` per result |
| Writing speed | `medianOutputTokensPerSec` |
| Slows down as it heats up (Airs have no fan) | `lastSpeedPercentOfFirst` under `perExample`, with `--repeat 10` |
| First use after a break | `firstLoadSeconds` |
| Fits in memory | `loaded`: `gpuBytes` should equal `sizeBytes`. `swapAfter` should be close to `swapBefore`. Memory pressure in Activity Monitor should stay green |
| Accuracy | Automatic flags in `results.json`, then `review.md` filled in by a clinician |

The automatic checks look for planted facts, new numbers, invented quotes and known traps. A wrong
sentence can still pass, and a correct one phrased unusually can be flagged. A person has to read
every output.

### 7. Clean up

The bench asks Ollama to unload the model when it finishes. To remove test output, delete the `out`
folder here. To remove a model, use `ollama rm <name>`.

## When it stops

| Message | Meaning |
|---|---|
| `model_not_approved` | `approved` and `digest` are not set in `models.json` |
| `cloud_not_disabled` | `~/.ollama/server.json` is missing the setting, or the server log says cloud is on |
| `cloud_model_present` | Ollama lists a cloud model. Remove it |
| `remote_inference_detected` | Ollama said another machine answered. Stop and investigate |
| `model_digest_mismatch` | The installed weights are not the approved ones |
| `context_overflow` | The text is too long to fit without being cut |
| `output_truncated` | The answer hit its length limit. It is discarded, not shown in part |
| `pdf_unsupported_character` | The PDF font lacks a character. The Word file is still correct |
