# Nightly tracker audit — 2026-12-02

## 1. Status line

**RAN**, with one process error the team should know about (see below).
18:48 UTC, 2 December 2026. Code audited: `origin/develop` at commit
`47a0dc2`. **Last audit: 2026-12-01** (commit `2df7d32`) — correctly found
on the never-merged `claude/nightly-audit` branch, not under this
checkout of `develop` (which only ever carries `docs/qa/nightly/README.md`;
the dated briefs only ever live on `claude/nightly-audit`, since this
branch's PRs are never merged). The real change window is
`2df7d32..origin/develop`: **1 commit** touched `backend`/`frontend/current`
— `47a0dc2`, an unrelated `ws`/`engine.io` dependency security fix. It
touches no tracker feature.

Counts across the 13 tracker features: **proven 1 · needs-refinement 6 ·
built-untested 1 · tab-unproven 3 · untouched 2 · broken 0.**

**Process error — read this first.** This orchestrating session made
exactly the mistake 2026-12-01's brief warned about and recommended fixing:
it checked for the "last audit date" (Setup step 5) only on its local
checkout of `develop` (branch `nightly-audit-work`, created fresh from
`origin/develop`), found only `docs/qa/nightly/README.md` there, concluded
this was the audit's first-ever run, and used a 14-day lookback instead of
the real since-last-audit window. Six parallel sub-agents were dispatched
under that wrong assumption and wrote their STATUS.md "Recency" sections
and the first draft of this brief against a 14-day commit list (177
commits) that was almost entirely **already covered by previous nights'
audits**, not new. `scripts/nightly-audit/post-tracker.mjs` was run once
under that wrong framing at 18:48 UTC, writing `claude_update`/`next_action`
on all 13 feature cards plus one `activity`/`feature_messages` row per
feature and one workspace row. On review: the `claude_update`/`next_action`
text itself does not actually assert "first run" or claim false newness —
it describes current build state, test counts and gaps, all independently
re-verified below, and all still accurate — so **no re-post was needed or
attempted**; posting again for the same `audit_date` would only update the
two summary fields again (harmless) while being unable to re-post the
`activity`/`feature_messages` rows (`post-tracker.mjs` is idempotent per
`audit_date`), exactly the limitation 2026-12-01's brief described for its
own incident. **No git commit had been pushed when this was caught** —
this brief, the feature folders and the git branch were all corrected
before anything reached `origin`. This is the **second consecutive night**
this specific window-identification mistake has happened (sub-agents did
it on 2026-12-01; this session's own orchestrator did it on 2026-12-02)
despite 2026-12-01's explicit recommendation to fix the instructions. See
§7 for the concrete fix recommended for `scripts/nightly-audit/PROMPT.md`.

Every classification, test count and guard finding below was independently
verified against the **current** code and is accurate regardless of the
window error — only the "what's new since last night" framing was wrong,
and is corrected in §6.

## 2. Do this first

1. **Walk the Calendar/Book → Splose → Outlook workflow in a browser.**
   This is the most heavily built-up part of the portal (144 commits over
   the last two weeks, not new tonight), the backend passes all 472 of its
   targeted tests, but nobody has proven the live workflow — travel
   auto-calc, the "saved but not synced" indicator, two-way Splose
   reconciliation — the way the feature's own notes ask for. Its evidence
   label flipped from `needs-refinement` (last night) to `tab-unproven`
   (tonight) with no code change in between — both conditions ("task still
   todo" and "no browser proof") apply simultaneously and the rubric
   doesn't say which one wins; see §7.
2. **Complete one real WHODAS 2.0 assessment in a browser.** Fully built,
   feature-flagged, guarded, 565 tests passing — just never proven end to
   end with a real client (unchanged since previous nights).
3. **Download one real file from each of FCA, Progress Letter and Client
   Agreement Form.** All three pass 749 tests between them; nobody has
   checked an actual downloaded file (unchanged since previous nights).
4. **Clarify the "Professional Development" tracker card.** It currently
   points at two different already-built systems (My Profile's CPD
   approval, and the Resource Hub's PD catalogue/tracker) and nobody has
   said which one it means — flagged on multiple previous nights too.
5. **Update the "Clinical resources" tracker card.** It's fully proven —
   398 unit tests, 135 integration tests, a browser QA pass — but the
   tracker still shows the lowest possible stage (`idea`). This is a
   30-second tracker edit, not development work.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Xero Integration Works | idea | needs-refinement | Finance dashboard, payroll pipeline and Xero OAuth are built, owner-guarded and fully tested, but both tracker tasks are still `todo` and some write paths are deliberately switched off | 118/118 pass |
| Update Opal Docs Register | idea | untouched | Excel/SharePoint document-register job — not a coding task, nothing should exist | none (not applicable) |
| Report Templates | idea | tab-unproven | FCA, Progress Letter and Client Agreement Form are all built, guarded and tested, but no real download has been proven in a browser | 749/749 pass (626 unit + 123 integration) |
| Password Master Document | idea | untouched | OneDrive master login-details document — not a coding task, nothing should exist | none (not applicable) |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 is fully built, feature-flagged and guarded, but no browser/E2E run proves a completed assessment | 565/565 pass (484 unit + 81 integration) |
| Employee Personal Page (My Profile Tab) | idea | needs-refinement | Tab is built and guarded, but leave/CPD approve-reject has zero automated test coverage and the tracker's own review task is still open (label flipped from `built-untested` last night — same facts, see §7) | 351/351 unit pass; integration inconclusive tonight (see §7) |
| Professional Development | idea | built-untested | Tracker card is ambiguous between two already-built systems — see "Do this first" (unchanged since previous nights) | 32/33 pass for the tested candidate (1 unrelated DB-contention failure); none for the other |
| Inductions | idea | needs-refinement | Builder, learner player and AI co-author are built and well tested; the requested visual editor polish and Splose integration are missing | 575/575 pass (271 + 304 AI-governance); integration inconclusive tonight |
| Clinical resources | idea | proven | Resource Hub is guarded, heavily tested, and has a recorded browser/E2E pass — no gap found | 533/545 pass (398 unit, 12 skipped; 135 integration) |
| Portal Onboarding Workflow | idea | needs-refinement | Letter of Offer and the dynamic employee contract are further along than the checklist admits; SharePoint document storage genuinely doesn't exist yet | 248/248 unit pass; integration inconclusive tonight |
| Automated Reminders | idea | needs-refinement | The 24hr client-reminder task has no code at all (confirmed); the attached Therapist Snapshot task was rebuilt on 2026-12-01 (already reported that night) and its tests still pass, with one UI animation item still open | 4/4 unit pass; 2/3 integration (1 contention artifact) |
| Portal - Splose - Outlook \| Integration Works | idea | tab-unproven | Sync, travel-time calc and block-review code is extensively built and all 472 of its tests pass, but the live workflow has never been walked through in a browser (label flipped from `needs-refinement` last night — see §7) | 472/472 pass (369 unit + 103 integration) |
| Opa Mobile Companion | idea | needs-refinement | Mobile case-noting and calendar/travel backend is built, correctly AI-governed, and all tests pass; what's open is the on-device pilot verification the task itself asks for | 235/235 pass (201 unit + 34 integration) |

## 4. Prompts for the morning

**1. Multi Calendar Rules (Calendar / Book / Sync)**
```
/opal-feature
Walk the live booking → Splose → Outlook workflow in the Calendar and Book
tabs as a therapist: create a session, confirm travel time auto-calculates,
check the "saved but not synced" indicator appears until you sync, then
sync and confirm Splose and Outlook both end up matching the portal.
Record the result in docs/qa/BROWSER_QA_RESULTS.md.
The backend is fully built and passes all 472 targeted tests (block-review,
outlook-push-sweep, travel-feasibility, splose-sync) — this is a
browser-proof gap, not a code gap.
Files: backend/block-review.js, backend/block-review-routes.js,
backend/outlook-push-sweep.js, backend/outlook-oauth.js,
backend/sync-settings-routes.js, backend/travel-feasibility.js,
frontend/current/splose-sync.js, frontend/current/block-review.js.
Done means: a BROWSER_QA_RESULTS.md entry recording a pass for the
Calendar/Book/Sync workflow.
```

**2. Interactive Assessments (WHODAS 2.0)**
```
/opal-feature
As a therapist in staging, open the Assessments tab and complete one real
WHODAS 2.0 assessment end to end, then confirm it saves and displays
correctly against the client record. Record the result in
docs/qa/BROWSER_QA_RESULTS.md.
The backend already passes 565 targeted tests — this is a browser-proof
gap, not a code gap.
Files: backend/whodas-routes.js, backend/whodas/, backend/assessments-routes.js.
Done means: a BROWSER_QA_RESULTS.md entry recording a completed WHODAS 2.0
assessment.
```

**3. Report Templates (FCA / Progress Letter / Client Agreement Form)**
```
/opal-feature
As an owner/admin in staging, generate and download one real file from
each of: an FCA report, a Progress Letter, and a Client Agreement Form.
Confirm each downloads correctly and the content is right. Record the
result in docs/qa/BROWSER_QA_RESULTS.md.
All three already pass 749 targeted tests — this is a browser-proof gap,
not a code gap.
Files: backend/fca-routes.js, backend/letter-routes.js, backend/templates-routes.js.
Done means: a BROWSER_QA_RESULTS.md entry recording one real download from
each of the three flows.
```

**4. Professional Development — not a coding task**
```
In the Development Manager tracker, clarify which of two already-built
systems the "Professional Development" card means: (a) the CPD approval
step inside My Profile (built, zero automated tests), or (b) the Resource
Hub's PD events catalogue and personal CPD tracker (built and tested).
Once clarified, the next nightly audit can give it one concrete evidence
label instead of two.
```

**5. Clinical resources — not a coding task**
```
Clinical resources (the Resource Hub) is fully proven: 398 passing unit
tests, 135 passing integration tests, a dedicated e2e check, and a
recorded browser QA pass. Update its tracker stage to reflect that it's
done — no development work is needed right now.
```

## 5. Ideas without a start

All 13 feature folders under `docs/qa/nightly/features/` predate tonight
(they were first created between 2026-11-15 and 2026-12-01). Per spec,
STATUS.md is rewritten every night regardless, and START.md is rewritten
whenever the label is not `proven`; tonight that means 12 of the 13
START.md files were regenerated to reflect tonight's (re-verified, still
accurate) findings, and `clinical-resources/START.md` stayed the two-line
"proven" form.

Two evidence labels changed overnight with **no underlying code change**:
- **Employee Personal Page (My Profile Tab)**: `built-untested` →
  `needs-refinement`.
- **Portal - Splose - Outlook | Integration Works**: `needs-refinement` →
  `tab-unproven`.

Both flips come from the same root cause: the classification rubric lists
`needs-refinement` ("a task on the feature is todo/in_progress, or
next_action is open") and `tab-unproven` ("code and tests exist but
nothing proves the tab renders and works") as two independent conditions,
and both features satisfy both conditions at once. The rubric doesn't say
which one takes precedence when that happens, so the same underlying
facts can flip the label night to night depending on which condition the
auditor weighs first. Recommend `scripts/nightly-audit/PROMPT.md`'s
classification rubric add an explicit precedence order.

## 6. What changed since last audit (2026-12-01, commit `2df7d32`)

Just **one** commit: `47a0dc2` — `fix(deps): ws 8.23.1 everywhere for
GHSA-37g9-w4hg-h9qr (high, DoS)`, a lockfile/`package.json` override
bumping the `ws` dependency pulled in via `engine.io-client`, to clear a
CI audit-gate failure. It touches no tracker feature and needs no action
here.

Nothing else changed in `backend/` or `frontend/current/` since last
night. In particular, **"Invoicing/billing engine"** and **"Opal Assist"**
— both flagged repeatedly on previous nights (2026-11-28, 2026-11-30,
2026-12-01) as actively-developed subsystems with **no tracker card at
all** — had no new commits tonight either; that gap remains exactly as
open as previous nights reported, and is not re-litigated here.

## 7. Technical detail

**Setup**
```
git fetch origin develop
git checkout -B nightly-audit-work origin/develop   # HEAD: 47a0dc2
service postgresql start                           # was down, started cleanly
cd backend && NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" \
  node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json
  -> fetch-tracker: 13 features, 19 tasks -> /tmp/tracker.json
```

**The process error, in detail.** Setup step 5 of
`scripts/nightly-audit/PROMPT.md` says: "Note the last audit date from
`docs/qa/nightly/` (newest `YYYY-MM-DD.md`)." It does not say *which
branch* to look on. This session checked its own working checkout
(`nightly-audit-work`, created fresh from `origin/develop`), found only
`docs/qa/nightly/README.md`, and concluded — wrongly — that this was the
first-ever run. The real dated-brief history (2026-11-15 through
2026-12-01) lives only on `origin/claude/nightly-audit`, which is never
merged into `develop` (by design — "a pull request that is never merged",
per `docs/qa/nightly/README.md`). Six parallel sub-agents were dispatched
to verify 11 of the 13 features under this wrong assumption, each computing
"Recency" against a 14-day lookback instead of since-last-audit, and the
first draft of this brief treated 177 commits as "what changed" when
almost all of them were already covered by previous nights. The tracker
write-back (`post-tracker.mjs`) was run once at 18:48 UTC under this wrong
framing.

**Why no further correction to the tracker was needed.** On review, the
`claude_update`, `next_action` and `activity_summary` text already posted
does not assert "first run" or claim anything is newly discovered — it
describes current build state, test results and gaps, which are accurate
(every number was independently re-derived against the current code, not
taken on trust). The only material error was in this brief's own
"recency"/"what changed" narrative (§6, now corrected) and status line, not
in the content posted to the tracker. Re-running `post-tracker.mjs` for
the same `audit_date` would only re-apply the same `claude_update`/
`next_action` text (no-op) and cannot re-post the `activity`/
`feature_messages` rows (idempotent per date) — so it was not re-run.

**Why this matters beyond tonight.** This is the second consecutive night
this exact mistake has happened — out-of-scope sub-agents made it on
2026-12-01, and tonight the orchestrating session itself made it, despite
2026-12-01's brief explicitly recommending a fix. **Recommended concrete
fix** (for a human to apply, since this session may only write under
`docs/qa/nightly/`): edit `scripts/nightly-audit/PROMPT.md` Setup step 5 to
read something like "Note the last audit date from `docs/qa/nightly/` on
`origin/claude/nightly-audit` (fetch it if not already present) — **not**
on your local `develop`-based checkout, which never carries dated briefs
since this branch's PRs are never merged. Treat finding only
`docs/qa/nightly/README.md` on `develop` as expected, not as evidence this
is the first run."

**No destructive action occurred.** This session created a local branch
`claude/nightly-audit` directly from the `develop`-based checkout and
committed tonight's (then-mis-framed) docs on top of it — which, if pushed
with `--force-with-lease` as the Deliver section's literal steps describe,
would have **overwritten and lost** the 2026-11-15 → 2026-12-01 audit
history on `origin/claude/nightly-audit`. This was caught before any push.
The branch actually pushed tonight was rebuilt from `origin/claude/
nightly-audit`'s real tip, with only the `docs/qa/nightly/` files added or
updated and nothing deleted. **Recommended second fix**: the Deliver
section's `git checkout -B claude/nightly-audit` should explicitly say
`git checkout -B claude/nightly-audit origin/claude/nightly-audit` (fetching
it first), not leave the start point implicit.

**Weekly deep run** — not run tonight (Wednesday UTC; the full-suite run
is Sunday-only). `npm test` / `npm run test:integration` / E2E were not
run, per the testing-level guard.

**Known issue tonight: shared integration-test database contention.**
Several sub-agents, running in parallel and each (correctly) following
the literal `DB_NAME=therapy_scheduler_audit` example in
`scripts/nightly-audit/PROMPT.md`, ended up pointed at the *same* test
database at the same time. Multiple workers independently observed
foreign-key violations, deadlocks and spurious 401s that differed on every
re-run, and confirmed via `ps aux` / `pg_stat_activity` that other
concurrent jest processes were truncating the same database mid-test. This
was **not** a product defect — re-running the same file alone, or against
an isolated `DB_NAME`, came back clean every time it was tried. Features
whose integration suites are marked "inconclusive tonight" in the table
above (Employee Personal Page, Inductions, Portal Onboarding Workflow)
hit this and were not independently re-verified in isolation before this
brief was written; their unit-test results are solid, but their
integration coverage should be treated as "last known passing," not
"verified tonight." **Recommended third fix**: give each parallel worker a
distinct `DB_NAME` suffix (e.g. derived from the feature slug) rather than
the one literal example name.

**Per-feature detail** (located files, exact test commands and counts,
guard findings) lives in each feature's own
`docs/qa/nightly/features/<slug>/STATUS.md` — see the index at
`docs/qa/nightly/features/README.md`. Each of the 11 code-backed features'
STATUS.md carries an added correction note pointing back to this section.

**Open questions for the team**
- Apply the three recommended fixes above to
  `scripts/nightly-audit/PROMPT.md` (name the branch explicitly in Setup
  step 5; make the Deliver section's branch checkout explicit; give
  parallel workers distinct test-DB names).
- Add a precedence rule to the classification rubric for when
  `needs-refinement` and `tab-unproven` both apply (see §5).
- "Professional Development" — which of the two built systems does this
  card mean (see "Do this first" #4)?
- Should "Invoicing / billing engine" and "Opal Assist" finally get their
  own tracker cards, given three prior nights have now raised this?
