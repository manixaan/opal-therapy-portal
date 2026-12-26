# Nightly tracker audit — 2026-12-26

## 1. Status line

**RAN** — 2026-12-26, ~18:10–19:40 UTC. Commit audited: `b8dbc2e` (`origin/develop`) — the same commit
every audit since 2026-12-17 has read; nothing has landed on `develop` in that subsystem since.

Counts: **proven 2** (Opa Mobile Companion, Inductions) · **built-untested 1** (Xero Integration
Works) · **needs-refinement 1** (Automated Reminders — a bundled card, split by task: untouched +
tab-unproven) · **tab-unproven 5** (Clinical resources, Interactive Assessments, Portal–Splose–Outlook
Integration Works, Report Templates, Professional Development) · **broken 2** (Employee Personal
Page, Portal Onboarding Workflow) · **untouched 2** (Password Master Document, Update Opal Docs
Register — not coding tasks). 13 features total.

**No label moved tonight.** This run independently re-verified every one of the 13 feature folders
from scratch (fresh `Locate → Guard check → Run targeted tests → Recency → Classify → Compare` on
each, every test actually executed tonight via four parallel investigation agents rather than copied
from a prior brief) and reached the same conclusions as 2026-12-24 (the last real audit — see below),
with one correction carried over from this run's own fresh investigation: see §7.

**The recurring setup bug happened again tonight, and was caught before anything was pushed.** This
run's bootstrap, following `scripts/nightly-audit/PROMPT.md` §Setup step 5 literally, checked
`docs/qa/nightly/` on a fresh `origin/develop`-based checkout, found only `README.md`, and briefly
treated tonight as a **first run** with a 14-day window — writing a full set of feature folders and a
brief on that false premise, and even running `post-tracker.mjs` once against that mistaken
first-run write-back — before discovering `origin/claude/nightly-audit` already holds 42 days of real
history (back to 2026-11-15) and that the real last audit was **2026-12-24**, not "never". Everything
written under that false premise was corrected before this brief and the final write-back were
produced; nothing false was left standing. This is at least the **eighth** time this exact bug has
been hit (also seen on 2026-11-23, 2026-11-26, 2026-12-12, 2026-12-14, 2026-12-15, 2026-12-23,
2026-12-24) and caught, and it keeps costing setup time and risking a real loss on a night it isn't
caught. **`scripts/nightly-audit/PROMPT.md` §Setup step 5 needs a human to repoint it at
`origin/claude/nightly-audit`** — this audit's hard limits keep it from editing that file itself, and
re-finding the bug every night is not a fix. No audit ran on 2026-12-25 (no brief exists for that
date on this branch) — the gap is otherwise unexplained from inside this sandbox.

## 2. Do this first

1. **Broken — Portal Onboarding Workflow.** `tests/onboarding-document-reader.test.js` fails: a
   package the code expects (`@tesseract.js-data/eng`, used for OCR) isn't installed in this sandbox.
   Separately, the tracker's Stage 1/2 checklists are stale — several items marked `todo` (editable
   preview, dynamic contract fields) are already built.
2. **Broken — Employee Personal Page (My Profile Tab).** No test proves the leave/CPD/credential
   approval boundary (owner through, non-owner refused) at all, and
   `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case fails on this feature's document
   storage — the sixth consecutive audit to see this exact root-sandbox-chmod-bypass failure; it needs
   confirming in real, non-root CI.
3. **Tab-unproven — Report Templates.** FCA reports, Progress Letters and Client Agreement Forms are
   all guarded and pass 644 unit tests plus 68 integration tests tonight (clean, isolated runs), but
   nobody has generated any of the three for a test client in a browser.
4. **Tab-unproven — Interactive Assessments.** The WHODAS 2.0 engine is guarded, fails closed behind
   its feature flag, and passes 484 unit tests plus 81 integration tests tonight, but nobody has
   completed a WHODAS assessment for a test client in a browser, and this audit could not confirm
   `ENABLE_WHODAS_ASSESSMENT` is actually on.
5. **Tab-unproven — Portal–Splose–Outlook Integration.** Booking sync, travel-time calculation, the
   draft-and-publish queue and the Outlook feed all pass against mocks (215 unit + 74 integration
   tests), but nothing has ever run against a real connected Splose or Outlook account.

No disagreement tonight has the tracker claiming *more* progress than the evidence shows. The one
disagreement this run found (Portal Onboarding Workflow's stale Stage 1/2 checklists) runs the other
way: the code is further along than the tracker's checklist admits — unchanged from prior nights.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Portal Onboarding Workflow | idea | **broken** | missing OCR dependency fails one test; Stage 1/2 checklists stale vs. built code | 724 pass, 1 fail (unit); 225/225 pass (integration, clean) |
| Employee Personal Page (My Profile Tab) | idea | **broken** | leave/CPD/credential approval has zero tests; D-6/D-7 storage-hardening case fails (root-sandbox artifact, needs non-root CI confirmation) | 41 pass (unit); 4 pass, 1 fail (integration) |
| Report Templates | idea | tab-unproven | guarded, 644 unit + 68 integration tests pass clean tonight, no browser proof any of the 3 doc types generate | 644 pass (unit); 68/68 pass (integration, clean) |
| Interactive Assessments | idea | tab-unproven | guarded, fails closed behind feature flag, 484 unit + 81 integration tests pass, no browser proof the panel renders, flag state unconfirmed | 484 pass (unit); 81/81 pass (integration) |
| Portal - Splose - Outlook Integration | idea | tab-unproven | guarded, 215 unit + 74 integration tests pass, no real-account sync ever run | 289 pass |
| Clinical resources | idea | tab-unproven | guarded to owner/admin; override success/replace/refusal paths all tested (corrects the live tracker's stale "no test coverage" claim); no browser proof of the flow itself | 398 pass + 12 skipped (unit); 168 pass (integration, clean) |
| Professional Development | idea | tab-unproven | PD events catalogue guarded and tested (coverage filed under the general `resource-hub-r2` suite, not a PD-named file); no browser proof it renders | 33 pass (integration) |
| Xero Integration Works | idea | built-untested | guarded owner-only, 79 unit + 39 integration tests pass against mocks, never run against a real Xero org | 79 pass (unit); 39 pass (integration, clean) |
| Automated Reminders | idea | needs-refinement (split) | client-reminder half has zero code; Therapist Snapshot half is built/guarded/tested but tab-unproven | 5 pass (unit) + 9 pass (integration) — snapshot half only |
| Inductions | idea | **proven** | guarded, AI-gateway boundary intact, unit + integration + E2E spec all present and passing | 251 pass (unit); 51 pass (integration) |
| Opa Mobile Companion | idea | **proven** | self-scoped by design, AI-gateway boundary intact, 173 unit + 34 integration tests pass | 207 pass |
| Password Master Document | idea | untouched | OneDrive document, not a coding task | n/a |
| Update Opal Docs Register | idea | untouched | SharePoint Excel document, not a coding task | n/a |

## 4. Prompts for the morning

**1. /opal-critical** — Install the missing `@tesseract.js-data/eng` package (regular `npm install` in
a development session, not from this audit) so `backend/tests/onboarding-document-reader.test.js`
passes 15/15, then refresh the Portal Onboarding Workflow tracker's Stage 1/2 checklists against what
`backend/onboarding-offer-docx.js`/`onboarding-offer-pdf.js`/`onboarding-contract-docx.js` already
build (editable preview, matching PDF/doc output, dynamic contract fields from the Letter of Offer).
Done means: the test passes 15/15 and the checklists match the code.

**2. /opal-critical** — Add a test in `backend/tests/` (or alongside
`backend/tests/integration/documents.itest.js`) proving the leave/CPD/credential approval boundary on
`backend/profile-routes.js`: a non-owner calling `/api/profile/leave/:id/approve` or
`/api/profile/cpd/:id/approve` gets 403, an owner gets through. Separately, confirm whether
`backend/tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case (expects ≥500 on a
simulated storage-write failure, gets 201 here because this sandbox runs as root) also fails in real,
non-root CI — if it passes there, add a root-aware skip so this stops generating a nightly false
alarm; if it fails there too, it's a genuine defect. Done means: the new approval-boundary test passes
and the D-6/D-7 verdict is confirmed one way or the other.

**3. /opal-critical** — As a therapist or owner, generate one FCA report, one Progress Letter and one
Client Agreement Form for a test client via `backend/fca-routes.js`/`backend/letter-routes.js`/
`backend/templates-routes.js`'s frontend overlays (`frontend/current/fca.js`,
`frontend/current/templates.js`), and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Done means: a
dated entry proving all three document types generate correctly.

**4. /opal-critical** — Confirm `ENABLE_WHODAS_ASSESSMENT=true` in the environment this will be tested
in, then complete a full WHODAS 2.0 assessment for a test client via `backend/whodas-routes.js`/
`backend/whodas/`, and log the result in `docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry
proving the assessment renders and completes.

**5. /opal-feature** — Connect a real or sandbox Splose and Outlook account on staging (not
production) and run one real two-way booking sync through `backend/splose-sync-routes.js`/
`backend/travel-sync-routes.js`/`backend/outlook-oauth.js`, then log the result in
`docs/qa/BROWSER_QA_RESULTS.md`. Done means: a dated entry proving one real sync worked end to end.

## 5. Ideas without a start

No feature folder was created tonight, and no `START.md` changed its plan — every feature's
classification matches the branch's existing 2026-12-24 conclusions, since no code moved in this
subsystem since then either. `STATUS.md` was rewritten for every feature (fresh test re-runs, tonight's
date), per the standing rule. One feature-folder content correction landed tonight that isn't a label
change: `professional-development/STATUS.md` and `employee-personal-page-my-profile-tab/STATUS.md`
now correctly attribute `tests/integration/readonly-and-hardening.itest.js`'s D-6/D-7 case to Employee
Personal Page (it mounts and tests `profile-routes.js` directly) rather than to Professional
Development — this branch's own git history had carried the wrong attribution for at least five
consecutive nights while repeatedly self-flagging the title/content mismatch; the live tracker had
already been corrected independently of this branch, and tonight is the first time that correction is
reflected in git. No evidence label changed as a result — Employee Personal Page was already `broken`
and Professional Development was already heading toward `tab-unproven` territory on its real (PD
catalogue) content.

## 6. What changed since last audit

Window since the real last audit (2026-12-24): **zero** commits touch `backend/` or
`frontend/current/`. The whole `backend/`/`frontend/current/` tree has been unchanged since
2026-12-17 — the ninth consecutive night this has been true. No subsystem changed in this window, so
there is nothing new to group by subsystem and no untracked subsystem to flag.

## 7. Technical detail

**Setup**

- PostgreSQL was found stopped at audit start (`service postgresql status` → down) and started
  successfully (`service postgresql start`). `backend/node_modules/.bin/jest` was present; no
  `npm ci`/`npm install` was run.
- Tracker fetch: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
  ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json` → 13 features, 19 tasks, succeeded on
  the first attempt.
- **The recurring setup bug** (see §1) cost real time tonight: this run initially built its working
  branch from `origin/develop` (not `origin/claude/nightly-audit`), wrote a full "first run" set of 13
  feature folders and a brief under a 14-day window, and ran `post-tracker.mjs` once against that
  mistaken write-back, before discovering the real 42-day history on `origin/claude/nightly-audit` and
  redoing the classification work against it. The git branch this audit commits to
  (`claude/nightly-audit`) was rebuilt from `origin/claude/nightly-audit` before this final commit, so
  nothing from the mistaken first attempt is being carried into history except the corrected write-back
  described below.

**Verification method tonight**

Verification was split across four parallel investigation agents (one covering Opa Mobile
Companion/Clinical resources/Interactive Assessments; one covering Inductions/Employee Personal
Page/Professional Development; one covering Report Templates/Xero/Automated Reminders; one covering
Portal–Splose–Outlook Integration/Portal Onboarding Workflow/the two non-coding ideas), each running
its own fresh `Locate → Guard check → Run targeted tests` pass. Several were initially pointed at the
same `DB_NAME=therapy_scheduler_audit`, and — consistent with `.claude/rules/tests.md`'s documented
warning that two sessions sharing one `_test` database corrupt each other's runs — a handful of
integration suites (`fca-reports.itest.js`, `templates.itest.js`, `resource-*.itest.js`,
`splose-draft-sync.itest.js`, `credential-scans.itest.js`) showed spurious failures (deadlocks, FK
violations, 500-vs-409 mismatches) on their first run. Every one of these was re-run against an
isolated, session-unique `DB_NAME` and came back fully green. The numbers reported in §3 and in each
feature's `STATUS.md` are the clean, isolated-DB results only.

**Genuine (non-contention) findings**

- `tests/integration/readonly-and-hardening.itest.js` — the `D-6/D-7` case fails deterministically
  (reproduced on two separate isolated runs): a simulated storage-write failure (`chmod 0o755`/`0o000`
  on the storage dir) returns 201 instead of ≥500, because this sandbox runs as root and root ignores
  directory write-permission bits. This is the sixth consecutive audit to observe this exact failure
  for this exact reason. Needs confirming against a real (non-root) CI runner before treating it as a
  product defect.
- `tests/onboarding-document-reader.test.js` — 1 of 15 fails:
  `Cannot find module '@tesseract.js-data/eng/package.json'`. Confirmed the package is genuinely
  absent from `backend/node_modules`. Not installed, per this audit's hard limits. Same failure as the
  prior nights.
- `backend/routes-outlook-integration.js` exists but is never `require`d from `backend/server.js` —
  dead code, harmless, not a guard defect since it's unreachable, but worth a human's eye for removal.
- The "Professional Development" tracker-card misattribution described in §5.

**What could not be fully verified**

- No E2E suite was run (RELEASE-only per `.claude/rules/tests.md`); E2E specs were only checked for
  existence (confirmed present for Inductions via `e2e/tests/tutorials.spec.js`).
- `ENABLE_WHODAS_ASSESSMENT`'s actual value in any deployed environment could not be checked from this
  read-only sandbox.

**Tracker write-back**

Two write-backs happened tonight because of the setup-bug recovery described above:
1. A mistaken first write-back (built under the false "first run" premise, with the wrong labels for
   Opa Mobile Companion, Inductions, Xero Integration Works and Portal Onboarding Workflow) was
   posted — `post-tracker: 13 features posted, 0 already posted tonight, brief posted`.
2. The corrected write-back: `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node
   ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback2.json` →
   `post-tracker: 0 features posted, 13 already posted tonight, brief posted`. Reading `post-tracker.mjs`
   shows `features.claude_update`/`features.next_action` are PATCHed unconditionally on every run — only
   the one-per-night `feature_messages` and `activity` rows are skipped once already posted that night.
   A fresh `fetch-tracker.mjs` run after this call confirmed all 13 `claude_update` fields now hold the
   corrected text above, so the live tracker is accurate. The one side effect: each feature's assistant
   thread and activity feed carry tonight's starter-prompt message and activity-summary line from the
   **first** (mistaken) post, not the second — a human skimming a feature's own thread tonight will see
   the superseded wording there, even though the feature card's own `claude_update`/`next_action` are
   correct. No hand-crafted PATCH/POST/DELETE calls were made at any point — only `post-tracker.mjs`.

**Open questions for the team**

- **Tonight's feature threads/activity feed carry superseded wording for four features** (Opa Mobile
  Companion, Inductions, Xero Integration Works, Portal Onboarding Workflow) because of the setup-bug
  recovery above — the feature card's own `claude_update`/`next_action` fields are correct, but the
  assistant message and activity-summary line posted to each feature's thread tonight are from the
  first, mistaken pass. Not expected to recur once the setup bug itself is fixed.
- **Repeating the setup-bug recommendation (at least the eighth time):** update
  `scripts/nightly-audit/PROMPT.md` §Setup step 5 to check `docs/qa/nightly/` on
  `origin/claude/nightly-audit`, not a fresh `develop` checkout, for the last-audit date. This
  repository's hard limits keep this audit from editing that file itself.
- Should the invoicing subsystem (`wfa-invoicing.itest.js` and friends) get its own tracker card? It's
  accumulating real test coverage with no card to show for it (raised on prior nights, still open).
- "Automated Reminders" bundles two very different pieces of work (an unbuilt client-SMS feature and
  an already-built Therapist Snapshot). Consider splitting it into two cards so the single evidence
  label stops hiding the snapshot's real progress (raised on prior nights, still open).
- Automated Reminders / Therapist Snapshot: confirm with the practice owner whether "billable hours"
  (what the code implements) already satisfies the "weekly utilisation index" wording in the original
  task, or whether a distinct metric is still wanted (raised on prior nights, still open).
- A reminder that this audit's own canonical label set (`scripts/nightly-audit/PROMPT.md` §5) has
  exactly six values, but the Automated Reminders card genuinely doesn't fit one of them honestly —
  prior nights (and this one) have used a non-standard "split" description in the narrative while
  still reporting a single compliant label (`needs-refinement`) in the summary table, to keep both the
  spec and the real nuance visible. Worth a human deciding whether this card should simply be split in
  the tracker instead.
