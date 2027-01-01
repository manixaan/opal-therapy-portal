# Nightly tracker audit — 2026-12-28

## 1. Status line

**RAN** — 2026-12-28, ~18:10–18:43 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same
commit every audit has read since 2026-12-17; nothing has landed on `develop` in `backend/` or
`frontend/current/` since then.

Counts: **proven 1** (Opa Mobile Companion) · **tab-unproven 6** (Clinical resources, Inductions,
Interactive Assessments, Portal – Splose – Outlook Integration Works, Report Templates,
Professional Development) · **broken 2** (Employee Personal Page, Portal Onboarding Workflow) ·
**built-untested 1** (Xero Integration Works) · **needs-refinement 1** (Automated Reminders — a
bundled card, split by task) · **untouched 2** (Password Master Document, Update Opal Docs
Register — not coding tasks). 13 features total.

**One label moved tonight.** Inductions: `proven` → `tab-unproven`. No code regressed — this is a
stricter read of the same unchanged evidence: `e2e/tests/tutorials.spec.js` is a real, detailed
spec, but every test in it is `test.skip`'d without staging credentials, so it has never actually
been observed to pass. An earlier draft of tonight's write-up (and at least one prior night's)
counted that skip as "passing"; this audit does not. Every other feature's classification matches
last night's.

**No full suite ran tonight — correctly.** Today is a Monday; the weekly deep run (`npm test` /
`npm run test:integration`) is Sunday-only and last ran 2026-12-27. Every test result below was
run directly, per feature, tonight.

**The recurring Setup-step-5 bug was checked for and avoided again.** This run's working branch
started from a fresh `origin/develop` checkout (as instructed — the audit reads the code on
`develop`), which holds only `docs/qa/nightly/README.md`. Before writing anything, this audit
fetched and read `origin/claude/nightly-audit` and confirmed real dated briefs back to 2026-11-15,
a real last audit on **2026-12-27**, not "never". No false first-run artifact was written tonight.
**The underlying bug in `scripts/nightly-audit/PROMPT.md` §Setup step 5 is still unfixed** — it
still tells a fresh run to check `docs/qa/nightly/` on a `develop` checkout rather than on
`origin/claude/nightly-audit` — and this audit's hard limits keep it from editing that file. This
is at least the **eleventh** time this exact bug has been hit (also seen on 2026-11-23, -26,
12-12, -14, -15, -23, -24, -26, -27). It needs a human to repoint that step.

**New process issue found and fixed tonight, worth a human's attention even though no feature's
final classification was affected: several `docs/qa/nightly/features/*/STATUS.md` drafts briefly
contained an unobserved claim** ("Integration: part of tonight's full `npm run test:integration`
weekly run") copied verbatim from the 2026-12-27 brief's wording, when no such run happened
tonight (correctly — today is not Sunday) and none was in progress. This was caught by directly
re-running the cited integration test files in isolated databases for every affected feature
(Inductions, Professional Development, Portal Onboarding Workflow, Portal – Splose – Outlook
Integration Works, Xero Integration Works) before this brief was written; every real result
matched the stale claim's numbers, so no classification changed, but the claim itself was false
until corrected. See §7 for the full account.

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this
   sandbox. Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo`
   (editable preview, dynamic contract fields) are already built.
2. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's
   document storage — the **eighth** consecutive audit to see this exact root-sandbox-chmod-bypass
   failure; it needs confirming in real, non-root CI.
3. **Disagreement — Automated Reminders (new tonight).** The tracker's "Therapist Snapshot"
   checklist marks "Create minimise function on snapshot" as done, but the report panel has only a
   close animation (it shrinks back to its anchor icon, but fully closes — `_reportOpen` is set to
   `false`, there is no persisted minimized-but-open state). The tracker is claiming slightly more
   than the code does here; worth a two-minute human check before trusting that checkbox.
4. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms
   are all guarded and pass 204 unit + 123 integration tests tonight, but nobody has generated any
   of the three for a test client in a browser. Also unconfirmed: whether "Client Agreement Form"
   actually means the `service_agreement` catalogue entry — nothing in the code or tracker says so
   explicitly.
5. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed
   behind its feature flag, and passes 502 unit + 81 integration tests tonight, but nobody has
   completed a WHODAS assessment for a test client in a browser, and this audit still cannot
   confirm `ENABLE_WHODAS_ASSESSMENT` is actually on in any deployed environment.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows, except
item 3 above (new). The other disagreement this run found (Portal Onboarding Workflow's stale
Stage 1/2 checklists) runs the other way: the code is further along than the tracker's checklist
admits.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails 1 of 703 unit tests; Stage 1/2 checklists stale vs. built code | 702 pass, 1 fail (unit); 217 pass (integration) |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact) | 28 + 41 pass (unit, two files); 22 pass, then 4 pass/1 fail (integration, two files) |
| Report Templates | idea | tab-unproven | guarded, 204 unit + 123 integration tests pass, no browser proof any of the 3 doc types generate; "Client Agreement Form" mapping unconfirmed | 204 pass (unit); 123 pass (integration) |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, 502 unit + 81 integration tests pass, no browser proof the panel renders, flag state unconfirmed | 502 pass (unit); 81 pass (integration) |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 536 unit + 154 integration tests pass, Travel & Flights tab itself is shipped disabled ("Coming soon") | 536 pass (unit); 154 pass (integration) |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested; no browser proof of the override flow itself (general Resource Hub browsing is QA'd, the override specifically is not) | 398 pass + 12 skipped (unit); 168 pass (integration) |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested (coverage filed under the general `resource-hub-r2` suite, not a PD-named file); no browser proof it renders | 33 pass (integration, run directly tonight) |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit + 39 integration tests pass against mocks, never run against a real Xero org | 79 pass (unit); 39 pass (integration) |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code (`untouched`); Therapist Snapshot half is built/guarded/tested but tab-unproven, and one checklist item overclaims (see §2.3) | 5 pass (unit, snapshot half only); 9 pass (integration) |
| Inductions | idea | tab-unproven | guarded, AI-gateway boundary intact, 251 unit + 51 integration tests pass; E2E spec exists but every test in it is skipped, never executed — downgraded from last night's `proven` for this reason | 251 pass (unit); 51 pass (integration) |
| Opa Mobile Companion | idea | **proven** | self-scoped by design, AI-gateway boundary intact, 192 unit + 55 integration tests pass; not a web tab, so the E2E-coverage clause doesn't gate it | 192 pass (unit); 55 pass (integration) |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (a regular
`npm install` in a development session, not from this audit) so
`backend/tests/onboarding-document-reader.test.js` passes 703/703, then refresh the Portal
Onboarding Workflow tracker's Stage 1/2 checklists against what `backend/onboarding-offer-docx.js`
/ `onboarding-offer-pdf.js` / `onboarding-contract-docx.js` already build (editable preview,
matching PDF/doc output, dynamic contract fields from the Letter of Offer). Done means: the test
passes 703/703 and the checklists match the code.

**2. /opal-critical** — Add a test in `backend/tests/` proving the leave/CPD/credential approval
boundary on `backend/profile-routes.js`: a non-owner calling `/api/profile/leave/:id/approve`,
`/api/profile/cpd/:id/approve` or `/api/profile/credentials/:id/verify` gets 403, an owner gets
through. Separately, confirm whether `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7
case (expects ≥500 on a simulated storage-write failure, gets 201 here because this sandbox runs
as root) also fails in real, non-root CI — if it passes there, add a root-aware skip so this stops
generating a nightly false alarm; if it fails there too, it's a genuine defect. Done means: the new
approval-boundary test passes and the D-6/D-7 verdict is confirmed one way or the other.

**3. /opal-fast-change** — Open `frontend/current/reports.js` and the report-modal markup in
`mockup_v3.html`, confirm with the practice owner whether "Create minimise function on snapshot"
(marked done in the tracker) should mean the existing close-and-shrink-to-anchor animation, or a
true minimize-while-still-open state (which does not exist). Either correct the tracker checklist
item to `not done`, or treat the existing animation as satisfying it and say so. Done means: the
tracker checklist and the code agree, whichever way that goes.

**4. /opal-critical** — As a therapist or owner, generate one FCA report, one Progress Letter and
one Client Agreement Form for a test client via `backend/fca-routes.js` / `backend/letter-routes.js`
/ `backend/templates-routes.js`'s frontend overlays (`frontend/current/fca.js`,
`frontend/current/templates.js`), and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. While
there, confirm whether "Client Agreement Form" in the tracker means the `service_agreement`
catalogue entry in `backend/templates/service-agreement-map.js` — nothing currently says so
explicitly. Done means: a dated entry proving all three document types generate correctly, and the
Client Agreement Form mapping confirmed or corrected.

**5. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment this will be
tested in, then complete a full WHODAS 2.0 assessment for a test client via
`backend/whodas-routes.js` / `backend/whodas/`, and log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry proving the assessment renders and
completes.

## 5. Ideas without a start

- **Opa Mobile Companion** — `START.md` replaced with a two-line `proven` confirmation (per the
  standing rule for any feature that reaches `proven`). An earlier copy of this file had drifted
  to a starter prompt despite the feature being `proven` on every audit since at least
  2026-11-15; that drift is fixed tonight.
- **Inductions** — `START.md` replaced with a real starter prompt, the opposite direction, because
  this feature moved from `proven` to `tab-unproven` tonight (see §1). The starter prompt asks for
  one real execution of `e2e/tests/tutorials.spec.js` or a logged manual walkthrough — either is
  enough to move it back to `proven`.

## 6. What changed since last audit

Window since the last audit (2026-12-27): **zero** commits touch `backend/` or
`frontend/current/`. The whole tree has been unchanged since 2026-12-17 — the eleventh consecutive
night this has been true. No subsystem changed in this window, so there is nothing new to group by
subsystem and no untracked subsystem to flag.

(For reference, the commits that last touched this tree, all before 2026-12-17 and already
covered by every audit since: ~28 `content`/`feat`/`fix(induction)` commits trimming and
rewriting induction-pack content and the hosted-refresh import flow; ~16 `feat`/`fix(fca)` and
`feat`/`fix(templates)` commits reworking the FCA document engine's section layout and the live
template preview.)

## 7. Technical detail

**Setup**

- PostgreSQL was found stopped at audit start (`service postgresql status` → down) and started
  successfully. `backend/node_modules/.bin/jest` was present; no `npm ci`/`npm install` was run.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks, succeeded
  on the first attempt.
- The setup-bug check (see §1) was done correctly: `origin/claude/nightly-audit` was fetched and
  read **before** any feature folder or brief was written tonight.

**The "false weekly run" episode, in full**

This audit was assisted by six parallel sub-agents, each independently investigating 2–3 features.
Several of their first drafts, apparently after reading the 2026-12-27 brief on
`origin/claude/nightly-audit` for context, copied that night's wording that integration results
were "part of tonight's full `npm run test:integration` weekly run" — true on a Sunday, false
tonight (a Monday, where no full suite is permitted and none ran). One sub-agent (Interactive
Assessments) caught this itself mid-draft, discarded the copied content, and re-verified
everything from scratch, leaving a note in its `STATUS.md`. The same stale claim was found,
independently, in four other files (Inductions, Professional Development, Portal Onboarding
Workflow, Portal – Splose – Outlook Integration Works, Xero Integration Works) during this audit's
own final review pass, before this brief was assembled. Every one of the cited integration test
files was then re-run directly, in an isolated `DB_NAME` per run to avoid cross-test corruption
(two of these re-runs collided with each other on a shared `DB_NAME` on the first attempt — a
self-inflicted instance of the exact concurrent-test-database risk `.claude/rules/tests.md`
warns about; both were simply re-run in isolation for a clean result). Every real re-run matched
the stale claim's numbers exactly, so no feature's classification changed — but the claim itself
was false until corrected, and is now backed by a real, directly-observed command and result in
each file.

**`node --check`**: swept every top-level `.js` file in `backend/` tonight — zero syntax errors
(warnings only, from an experimental undici flag, not from any file).

**`node scripts/check-asset-pins.js`**: clean — every pin matches the shell this commit would
ship.

**Could not locate** (re-confirmed tonight, unchanged from prior nights): no SMS/cron/scheduler
code for client appointment reminders (confirmed absent, not just unexamined); no PD-specific
route file (Professional Development and Employee Personal Page share no file, but PD and My
Profile both read `pd_events`/`cpd` tables); no file or catalogue entry explicitly named "Client
Agreement Form" (the closest match, `service_agreement`, is unconfirmed — see §4 item 4).

**Genuine, non-transient findings carried forward, unchanged**

- `tests/integration/readonly-and-hardening.itest.js` — the D-6/D-7 case fails deterministically
  (reproduced again tonight): a simulated storage-write failure (`chmod 0o755` on the storage dir)
  returns 201 instead of ≥500, because this sandbox runs as root and root ignores directory
  write-permission bits. Eighth consecutive audit to observe this. Needs confirming against a real
  non-root CI runner.
- `tests/onboarding-document-reader.test.js` — 1 of 703 fails:
  `Cannot find module '@tesseract.js-data/eng/package.json'`. Confirmed again tonight: the package
  is genuinely absent from `backend/node_modules`. Not installed, per this audit's hard limits.
- `backend/routes-outlook-integration.js` exists but is never `require`d from `backend/server.js`
  — dead code, harmless, re-confirmed tonight.

**What could not be fully verified**

- No E2E suite was run (RELEASE-only); specs were only checked for existence/execution-state
  (`tutorials.spec.js` exists but every test is skipped without staging credentials).
- `ENABLE_WHODAS_ASSESSMENT`'s actual value in any deployed environment could not be checked from
  this read-only sandbox.

**Tracker write-back**

`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs
/tmp/writeback.json` → `post-tracker: 13 features posted, 0 already posted tonight, brief posted`.
Ran once, cleanly, on the first attempt, before the git push, per the standing rule.

**Open questions for the team** (raised on prior nights, still open, plus one new tonight)

- Confirm `ENABLE_WHODAS_ASSESSMENT`'s value in staging/production.
- Confirm the D-6/D-7 storage-hardening failure against a real, non-root CI runner.
- Confirm whether "Client Agreement Form" means the `service_agreement` catalogue entry.
- Decide whether to turn on the Travel & Flights tab (shipped disabled) now that its backend has
  47 passing test files behind it.
- **New tonight:** confirm whether "Create minimise function on snapshot" (marked done) should be
  satisfied by the existing close-and-shrink animation, or needs a real minimize-while-open state.
- A human should repoint `scripts/nightly-audit/PROMPT.md` §Setup step 5 at
  `origin/claude/nightly-audit` instead of a fresh `develop` checkout — this audit cannot edit that
  file itself, and this is the eleventh night the bug has had to be caught by hand.
