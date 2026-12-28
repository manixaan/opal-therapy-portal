# Local AI on clinicians' MacBook Airs: feasibility

26 December 2026, updated 27 December for offline use. Test bench:
[`local-ai-bench/`](../local-ai-bench/README.md). Offline Opa:
[`offline-assist/`](../offline-assist/README.md).

**What changed on 27 December:** local AI is now meant as a backup for when the portal can't be
reached, and must not slow the laptop. That moves the first choice from Gemma 4 12B to the lighter
**Gemma 4 E4B**. The wider search found no better option than Ollama for a pilot.

## Verdict

**Worth a test on one MacBook Air with invented text. Not ready for client information.**

| Job | Expectation on a 16 GB Air | Confidence |
|---|---|---|
| Rephrasing a paragraph | Good fit | Moderate |
| Case note from dictation | Possible as a draft that is checked line by line | Low until measured |
| Word report from notes | Possible if the model writes only the words and our code does the layout | Low until measured |
| PDF | Same as Word. The model is not involved in making the file | High |
| Long reports (such as an FCA) in one go | Poor fit | Moderate |

- **Main gain:** the prompt is not sent to AWS.
- **Main risk:** a small model leaving something out of a note.
- **Main cost:** each laptop becomes something the practice has to secure, update and check.

An earlier review in this repository
([`CLINICAL_AI_PROVIDER_DECISION.md`, section 6](mobile/CLINICAL_AI_PROVIDER_DECISION.md)) decided
against self-hosting. It judged models under about 14B more likely to omit things, and 27B to be the
smallest worth trusting. Every model here is smaller than that. **This work does not overturn that
decision.** It provides the measurement needed to revisit it.

## What was tested and what was not

| Tested in a Linux container | Not tested |
|---|---|
| The bench end to end on a **mock** that replays hand-written answers | Any real model, or Ollama itself |
| 33 automated tests, including 7 failure types with no retry or fallback | Speed, memory, heat or battery on any Mac |
| A full run with every network interface removed except loopback | Whether Ollama itself stays off the network |
| A system-call trace of a run: connections to 127.0.0.1 only | The Mac commands in the runbook |
| Word and PDF files created and checked by eye (Word via LibreOffice) | The files in Microsoft Word or Pages |
| Checks catch deliberately planted errors | How often the checks miss a real model's errors |
| | Side-by-side quality against Bedrock |

Ollama's site is blocked from this container, so its documentation was read through search excerpts,
not in full. The mock's response format comes from the same source.

## How Opa works today

```
Browser → portal server (Azure) → AI gateway → Amazon Bedrock (Sydney/Melbourne)
              └→ Postgres: Opa chats and case-note drafts are stored
```

- `backend/ai/ai-gateway.js` is the only route to a model. It checks policy, Australian region,
  approved model and the off switch, and writes an audit record. Bedrock's guardrail also applies.
- **Opa chat answers questions about the portal.** Rephrasing is not a dedicated feature.
- **Case notes** use a separate provider (`clinical-note-provider.js`) with a strict style prompt.
- **Word and PDF files** are built by ordinary code. FCA and WHODAS documents use no AI.

Two consequences:

1. **The portal cannot simply use a laptop model.** The Azure server cannot reach a laptop, and its
   page cannot load without internet. Safari also blocks a secure website from calling a program on
   the same Mac. Offline Opa therefore has its own page.
2. **Local AI does not make the whole job local.** Opa saves chat text to Postgres, and a finished
   note is saved to the portal. Only the AI step moves.

## Where the text goes with the bench

| Step | Location | Could it leave? | Control |
|---|---|---|---|
| Invented source text | Bench folder | No client data | No option to enter other text |
| Bench process | Memory | Blocked | Refuses every address except loopback, and all DNS lookups |
| Bench to Ollama | 127.0.0.1 | No | Fixed address, redirects refused |
| **Ollama** | Separate program with full network access | **Yes, if misconfigured** | See below |
| Model memory and swap | RAM and disk | No, but it may persist | FileVault; model unloaded after a run |
| Ollama logs | `~/.ollama/logs` | No, but may persist | Leave debug logging off; inspect after a test |
| Output files | `local-ai-bench/out` | Yes, through file sync or backup | Refuses folders with names used by iCloud, OneDrive, Dropbox and Google Drive. A synced Desktop or Documents folder is **not** detected |
| Opening in Word | Microsoft Word | Yes: AutoSave to OneDrive, online editing features | Turn these off. Not controlled by the bench |

**A local address is not proof of local AI.** Ollama can pass a "cloud" model's prompts to its own
servers while the app still talks to `127.0.0.1`, and such a model can be given an ordinary name.
Ollama says it does not see prompts run locally, and that cloud prompts are processed on its servers.
The bench therefore refuses to run unless:

- cloud features are switched off in Ollama's settings file, and the log does not contradict it;
- no installed model reports a remote host;
- the model is approved and its fingerprint matches exactly.

It also discards an answer if any part of it is marked as remote. These checks rely on what Ollama
reports about itself. The independent proof is the offline run and network capture in step 5 of the
runbook.

## Hardware

- **16 GB is right for current base models.** Apple lists it for the base M4 and M5 Air.
- **It may be wrong for older ones.** Base M1, M2 and M3 Airs were commonly sold with 8 GB. Check
  each laptop: Apple menu → About This Mac. 8 GB is not enough for these models.
- macOS 14 or later, and about 20 GB of free disk to compare the three lighter models. One model in
  everyday use takes 3 to 6 GB.
- macOS, Word and a browser share the 16 GB. Once the Mac starts swapping to disk it slows sharply,
  so model size matters more than anything else here.
- Airs have no fan. One published test on an M5 Air, with larger models, found sustained speed 23–31%
  lower than in the first 30 seconds.

## Which model

"Light on the laptop" and "good enough to be useful" pull against each other. The middle of the range
is the place to start.

| Try | Model (exact Ollama name) | Download | Why | Concern |
|---|---|---|---|---|
| **1st** | **Gemma 4 E4B** `gemma4:e4b-it-qat` | 6.1 GB | Best balance. About 31 tokens/s reported on an M4 Air. Its larger relatives invent less than Qwen's | Published memory figures vary widely (3 to 11 GB) |
| **If that slows the Mac** | **Qwen3.5 4B** `qwen3.5:4b-q4_K_M` | 3.3 GB | About half the size. Scores 89.8 for following instructions, by its maker's own test | Smallest here, so most likely to drop detail |
| **Challenger** | **Granite 4.1 8B** `granite4.1:8b` | 5.3 GB | Built by IBM for business text. Scores 87.1, its maker's own test | No independent result found for this version |
| Comparison only | Gemma 4 12B, Qwen3.5 9B | 8.0, 6.6 GB | Show how much quality the lighter ones give up | Too heavy beside Word and a browser |

All are published under Apache 2.0, which allows commercial use. No published test was found that
compares these models on clinical notes or on rewording, so the choice rests on size, speed and
indirect evidence:

- On one summarising benchmark, larger models from the same families invented content in 5.2–7.4% of
  summaries (Gemma 4), 10.5–12.1% (Qwen3.5) and 5.2% (Granite 4.0).
- In one large clinical-note study of other models, omissions (3.45%) outnumbered inventions (1.47%).
  The bench plants facts and checks they survive.
- Speeds are single tests by individual reviewers.

**Estimated wait.** The bench's detailed note is roughly 500 tokens, so E4B would take about 15 seconds
to write it. Loading the model and reading the prompt add to that and must be measured.

**Looked at and not recommended**

- **MedGemma 1.5 4B**, a medical model: made as a starting point for developers, under its own health
  terms, and not tested by its maker for conversation.
- **Ministral 3 3B**: 24.2% invented content on the same benchmark.
- **Qwen4**: the only open version is about 37 GB.

## Which software to run it

| Option | Good | Bad | Verdict |
|---|---|---|---|
| **Ollama** | Loads and releases the model by itself; simple to update | Includes cloud features that must be switched off | **Use for the pilot** |
| **llama.cpp** | No cloud service attached; small; can be bundled | We would have to build, sign and update it | **Best for a wider rollout** |
| **Apple's built-in AI** | Already part of macOS | About 3B in size. Reported to refuse ordinary health and grief text. Short memory: 4,096 tokens, or 8,192 on newer Macs with macOS 27. The case-note prompt alone uses about 1,400. Apple also offers a cloud version | Worth a later test for rewording only |
| **LM Studio** | Friendly app | Made for a person to operate, not to run unseen | No |
| **Apple MLX** | Can be faster on Macs | More to build. Ollama already uses it for some models | No |
| **Chrome's built-in AI** | Nothing to install | Chrome only, needs about 22 GB free, and Chrome can delete the model | No |
| **AI inside the web page** | Nothing to install | Safari support and storage weren't confirmed | No |

Only one file (`local-ai-bench/lib/runtime.js`) talks to Ollama, so changing later is contained.

## Compared with Bedrock

| | Local on a MacBook Air | Current Bedrock route |
|---|---|---|
| Prompt leaves the laptop | No, once verified | Yes, to the portal and AWS in Australia |
| Works offline | Yes | No |
| Running cost | None per use; staff time per laptop | Per use |
| Model quality | Smaller model, unproven here | Larger model, in use |
| Speed | Likely tens of seconds per note, and slower when hot | Runs on servers; not measured here |
| Safety filter | **None** | Yes |
| Audit record, central off switch | Offline Opa: yes, reaching the portal or the Mac the next time it is online. Test bench: none | Both, immediately |
| Updates and security | Every laptop, by us | One place, mostly AWS and us |
| Lost or stolen laptop | Drafts and logs may be on it | Not affected in the same way |
| Consistency | Depends on each laptop | Same for everyone |

Keeping text on the laptop does not remove privacy duties. The practice would still have to secure
it, and carries more of that work itself.

### Security

Ollama has had serious flaws this year. CVE-2026-7482 could leak prompts from memory on exposed
servers (fixed in 0.17.1). CVE-2026-108836 is listed as fixed in 0.34.2, though that listing needs
checking against an official source. The bench requires **0.34.2 or later**. The newest release found
was 0.40.26, dated 24 December 2026. The Mac app downloads its own updates, so note the version with
each result.

## What needs approval

| Item | Source | Size |
|---|---|---|
| Ollama for Mac, 0.34.2 or later | <https://ollama.com/download> | Check at download |
| Gemma 4 E4B | <https://ollama.com/library/gemma4:e4b-it-qat> | 6.1 GB |
| Qwen3.5 4B (optional, lighter) | <https://ollama.com/library/qwen3.5> (`4b-q4_K_M`) | 3.3 GB |
| Granite 4.1 8B (optional, challenger) | <https://ollama.com/library/granite4.1> (`8b`) | 5.3 GB |
| Outgoing firewall (only if use continues) | LuLu or Little Snitch, or device management | Check at download |
| Node 20 or later, if the Mac lacks it | <https://nodejs.org> | Check at download |

Confirm sizes, licences and versions on those pages, because they were read from search excerpts.

## Suggested pass marks

These are proposals for the practice to change **before** seeing results.

1. **Privacy:** the offline run completes, and the capture shows no Ollama traffic during prompts.
2. **Accuracy:** across 5 repeats, no invented clinical fact, changed certainty or wrong speaker, and
   no missed safety item (a fall, a hazard, a hands-on assist).
3. **Useful:** a clinician corrects a note faster than they would write it.
4. **Speed:** a detailed note in under 90 seconds with Word and a browser open.
5. **Fits:** memory pressure stays green, with little growth in swap.

Fail 1: stop. Fail 2: try Granite, and consider offline AI for rephrasing only. Fail 4 or 5: try Qwen3.5 4B.

The six built-in examples are enough to rule a model out, not to approve one. Before any real use,
clinicians should write more invented cases, including one near the 8,000-character dictation limit,
which the bench does not cover yet. Running the same cases through the approved Bedrock route would
give a fair comparison. Client information would also need a privacy assessment and a decision on
audit, support and lost laptops.

## Sources

Read as search excerpts on 26 and 27 December 2026.

- Ollama: [FAQ](https://docs.ollama.com/faq) · [cloud](https://docs.ollama.com/cloud) ·
  [macOS](https://docs.ollama.com/macos) · [context length](https://docs.ollama.com/context-length) ·
  [API description, including the remote-model fields](https://docs.ollama.com/openapi.yaml) ·
  [releases](https://github.com/ollama/ollama/releases)
- Cloud models behind a local address (third-party reports):
  [lingua #822](https://github.com/johnny4young/lingua/issues/822) ·
  [omnideck #538](https://github.com/omnideck-dev/omnideck/issues/538)
- Hardware: [Apple MacBook Air specifications](https://www.apple.com/uk/macbook-air/specs/) ·
  [sustained speed on an M5 Air](https://zachrattner.com/projects/ai-mac-cluster/fanless-benchmarking)
- Models: [Gemma 4 overview](https://ai.google.dev/gemma/docs/core) ·
  [Gemma tags](https://ollama.com/library/gemma4/tags) ·
  [Qwen3.5 9B card](https://huggingface.co/Qwen/Qwen3.5-9B) ·
  [Qwen tags](https://ollama.com/library/qwen3.5/tags)
- Speed: the E4B figure came from a search summary that did not say which page it was on, so treat
  it as unattributed
- Accuracy: [summarising benchmark](https://springprompt.com/benchmarks/vectara-hallucination) ·
  [clinical-note error study](https://pmc.ncbi.nlm.nih.gov/articles/PMC12075489/)
- Security: [CVE-2026-7482](https://access.redhat.com/security/cve/CVE-2026-7482) ·
  [CVE-2026-108836](https://www.sentinelone.com/vulnerability-database/cve-2026-108836/)
- Alternatives: [Apple's on-device limits](https://github.com/Arthur-Ficial/apfel/blob/main/docs/coreai-impact.md) ·
  [Apple's safety checks](https://developer.apple.com/documentation/foundationmodels/improving-the-safety-of-generative-model-output) ·
  [Granite 4.1 8B card](https://huggingface.co/ibm-granite/granite-4.1-8b) ·
  [MedGemma 1.5 card](https://huggingface.co/google/medgemma-1.5-4b-it) ·
  [hallucination figures, including Ministral](https://codingfleet.com/blog/ai-model-hallucination-rates-2026/) ·
  [Chrome's built-in AI](https://classicdba.com/generative-ai/chromes-built-in-gemini-nano-and-the-prompt-api-what-the-4-gb-download-means-for-web-teams-and-admins-october-2026) ·
  [runner comparison](https://dev.to/bspann/running-llms-locally-on-macos-the-complete-2026-comparison-48fc) ·
  [Safari and local addresses](https://bugs.webkit.org/show_bug.cgi?id=171934)
- Privacy: [OAIC guidance on commercial AI products](https://www.oaic.gov.au/privacy/privacy-guidance-for-organisations-and-government-agencies/guidance-on-privacy-and-the-use-of-commercially-available-ai-products) ·
  [APP 11, security](https://www.oaic.gov.au/privacy/australian-privacy-principles/australian-privacy-principles-guidelines/chapter-11-app-11-security-of-personal-information)
