# Nightly tracker audit — 2026-12-03

## 1. Status line

**RAN**, with one process error the team should know about (see §7).
2026-12-03T18:43:15Z UTC. Code audited: `origin/develop` at commit `5a27679`.
**Last audit: 2026-12-02** (commit `47a0dc2`) — found on the never-merged
`claude/nightly-audit` branch, not on this checkout of `develop` (which
only ever carries `docs/qa/nightly/README.md`; the dated briefs only ever
live on `claude/nightly-audit`, since that branch's PRs are never merged).
The real change window is `47a0dc2..5a27679`: **9 commits** (one a merge)
touched `backend/`/`frontend/current/` — see §6.

**This session made the same mistake 2026-12-01 and 2026-12-02 both made,
and that 2026-12-02's brief explicitly recommended fixing.** It checked
its fresh `develop`-based checkout for the newest dated brief, found only
`README.md`, concluded this was the first-ever run, and dispatched six
parallel sub-agents under a mistaken 14-day lookback (176 commits) before
the error was caught. It was caught and corrected **before any git push
or second tracker write-back** — see §7 for exactly what happened, what
was already posted to the tracker under the wrong framing, and how it was
corrected.

Counts across the 13 tracker features and 22 individual tasks/ideas,
**after** correction:

| Label | Count |
|---|---|
| proven | 1 |
| built-untested | 1 |
| needs-refinement | 10 |
| broken | 4 |
| untouched | 4 |
| tab-unproven | 2 |

Every classification, test count and guard finding below was verified
against the **current** code and is accurate regardless of the window
mistake — only the "what's new since last night" framing was initially
wrong, and is corrected throughout.

## 2. Do this first

1. **[BROKEN — clinical-data security gap, genuinely new this week]**
   Admin accounts can currently read and generate FCA, WHODAS,
   progress-letter, template and client-agreement data. Every one of the
   five route files involved documents in its own header comment that
   admin should have **no access** — but none of them enforce it; only a
   login check and the new client-caseload check apply, and that check
   treats admin the same as the practice owner. This was introduced by
   `feea32e` (3 Dec, the contractor-timesheets/caseload-scoping merge) —
   the one commit since the last audit that touches tracker-feature code
   outside invoicing/billing. Affects **Interactive Assessments** and
   **Report Templates**, both of which were `tab-unproven` last night and
   are `broken` tonight for this reason — not a rubric flip. *(CRITICAL)*

2. **[Never proven in a browser — daily tab, continuing gap]** The
   Calendar booking workflow (**Portal - Splose - Outlook Integration**)
   — travel time auto-calculating, the "saved but not synced" indicator,
   the two-way Portal/Splose match — is fully built and passes 629
   targeted tests, but nobody has walked through it in a browser since a
   major rewrite weeks ago; this has been raised on prior nights too. The
   same `feea32e` commit also touched this subsystem's booking guard
   (`backend/splose-caseload.js`), so a walkthrough now would double as
   confirmation that change didn't break therapist booking.

3. **[Tracker note needs correcting]** The **Inductions** card's note for
   "Splose Inductions" says the Splose integration "hasn't been started."
   It has: nine Splose induction lessons already exist in the learner
   catalogue and are covered by an automated browser test. The real gap is
   just that the tracker's three induction tasks are still marked `to do`.

4. **[Never proven in a browser]** The Finance tab (**Xero Integration
   Works** → Financial Dashboard) has solid code and passing tests, but
   has never been through a browser check — only the older, separate
   Accounting tab was checked, back in August, before the Finance tab
   existed.

5. **[Tracker ahead of/behind the code]** **Portal Onboarding Workflow**,
   Stage 2: SharePoint document storage genuinely doesn't exist yet, but
   the "dynamic employee contract" the tracker describes as a future
   design conversation is **already built and working** from the same
   Letter of Offer data. Worth re-scoping before anyone re-designs
   something that already exists.

*(Carried over, not re-litigated here, since they're unchanged from
previous nights: "Professional Development" is still ambiguous between
two built systems, and "Clinical resources" is still fully `proven` while
sitting at the tracker's lowest stage — see §5.)*

## 3. Every feature

| Feature | Task | Tracker stage | Evidence | Reason | Tests run |
|---|---|---|---|---|---|
| Opa Mobile Companion | Case Noting | idea | needs-refinement | API + AI pathway built & tested; task still todo (on-device pilot verification) | unit 50/50, integration 21/21 |
| Opa Mobile Companion | Calendar View | idea | needs-refinement | API built & tested; task still todo; no screen/e2e to prove it | unit 27/27 |
| Automated Reminders | Automated Client Appt Reminders | idea | untouched | nothing client-facing exists | none |
| Automated Reminders | Therapist Snapshot | idea | needs-refinement | built, guarded, tested; task todo; one checklist item open (minimise animation) | unit 4/4, integration 9/9 |
| Portal - Splose - Outlook Integration | Multi Calendar Rules | idea | tab-unproven | fully built & tested, never browser-proven post-rewrite; this week's caseload commit also touched it | unit 458/458, integration 171/171 |
| Portal Onboarding Workflow | Stage 1 (Letter of Offer) | idea | needs-refinement | built & tested; task still todo | unit 653/654*, integration 161/161 |
| Portal Onboarding Workflow | Stage 2 (SharePoint + contract) | idea | needs-refinement | contract piece built; SharePoint missing; task todo | shares Stage 1 tests |
| Portal Onboarding Workflow | Stage 3 | idea | untouched | no notes to locate against | none |
| Employee Personal Page | Review Portal Structure | idea | needs-refinement | leave/CPD built, guarded, no workflow test; task todo | unit 404/404 (none feature-specific) |
| Password Master Document | — | idea | untouched | pure document task, not a portal feature | none |
| Clinical resources | — | idea | proven | built, guarded, tested, e2e + browser QA on file | unit 669/681, integration 234/234** |
| Inductions | Induction Playground | idea | needs-refinement | built & tested; task todo | unit pass, integration pass, e2e pass |
| Inductions | Portal Inductions | idea | needs-refinement | same subsystem; task todo | same as above |
| Inductions | Splose Inductions | idea | needs-refinement | 9 Splose lessons exist + e2e-tested; task todo | same as above |
| Professional Development | — | idea | built-untested | ambiguous between two subsystems; reporting the weaker (unchanged, raised on prior nights) | mixed — see folder |
| Interactive Assessments | Assessment Review | idea | **broken** | admin guard gap, new this week (§2 #1) | unit 1179 pass, integration 204/204** |
| Report Templates | FCA | idea | **broken** | same admin guard gap | shares above |
| Report Templates | Progress Letter | idea | **broken** | same admin guard gap | shares above |
| Report Templates | Client Agreement Form | idea | **broken** | same admin guard gap | shares above |
| Update Opal Docs Register | Update Excel Sheet | idea | untouched | pure spreadsheet task, no code | none |
| Xero Integration Works | Financial Dashboard | idea | tab-unproven | built & tested; Finance tab never browser-checked | unit 59/59, integration 36/36 |
| Xero Integration Works | Payroll Automation | idea | needs-refinement | built & tested; task todo | shares above |

\* The one unit failure (`onboarding-document-reader.test.js`) is a missing
bundled OCR language file in this environment's `node_modules`, not a code
defect — see §7.
\*\* These integration numbers are a clean re-run on an isolated database;
see §7 for why the first attempts (run concurrently across six parallel
sub-agents sharing one test database) produced spurious deadlocks.

**Rubric note.** Several rows above satisfy both `needs-refinement` (task
still `todo`) and another condition (`tab-unproven`, or `built-untested`)
at once; the classification rubric doesn't rank these, a known issue prior
nights have already flagged. This run kept the choices the 2026-12-02
brief had already settled on for continuity (e.g. Multi Calendar Rules and
Employee Personal Page stay as that night left them) and only split Xero's
one combined `needs-refinement` line into two more precise per-task labels
(Financial Dashboard specifically lacks a browser check; Payroll Automation
doesn't) — a refinement, not a reversal, since the underlying facts for
both are unchanged from last night.

## 4. Prompts for the morning

**1 — admin clinical-data guard gap** (`/opal-critical`)
> `/opal-critical`
> Admin accounts can currently reach FCA, WHODAS, progress-letter, template
> and client-agreement data even though `backend/fca-routes.js`,
> `whodas-routes.js`, `letter-routes.js`, `templates-routes.js` and
> `assessments-routes.js` each say in their own header comment that admin
> should have no access. Only `requireAuth` plus the new client-caseload
> check (`backend/splose-caseload.js`, added 3 Dec in `feea32e`) runs on
> these routes, and that check's `exempt()` treats admin as practice-wide,
> the same as owner. Add the missing role check (the `ownerOnly` pattern in
> `backend/accounting-routes.js` is a reasonable model) and add a
> regression test asserting admin gets 403 on all five route files. Full
> detail: `docs/qa/nightly/features/interactive-assessments/START.md` and
> `docs/qa/nightly/features/report-templates/START.md`.

**2 — browser-prove the Calendar/Splose/Outlook workflow** (`/opal-feature`)
> `/opal-feature`
> Book a client on the Calendar tab, confirm travel time auto-calculates,
> make an edit and confirm the "saved but not synced" indicator appears,
> then sync and confirm the Portal and Splose match in both directions.
> This is a browser-proof task, not a code task — the automated suite
> already passes (458 unit + 171 integration tests), and this week's
> caseload-scoping change touched the same booking guard, so this
> walkthrough also confirms that change didn't break therapist booking.
> Log the walkthrough as a new dated section in
> `docs/qa/BROWSER_QA_RESULTS.md`. Detail:
> `docs/qa/nightly/features/portal-splose-outlook-integration-works/START.md`.

**3 — correct the Inductions tracker note** (`/opal-fast-change`)
> `/opal-fast-change`
> The "Splose Inductions" task's tracker note says the Splose integration
> hasn't started. It has — `frontend/current/induction-modules.js` already
> has a 9-lesson `group:'splose'` catalogue, and `e2e/tests/tutorials.spec.js`
> already renders and checks it. Please correct the tracker note and decide
> what, if anything, is actually still missing for the three Inductions
> tasks before leaving them on `to do`. Detail:
> `docs/qa/nightly/features/inductions/START.md`.

**4 — browser-prove the Finance tab** (`/opal-feature`)
> `/opal-feature`
> The Finance tab (`mockup_v3.html:5911`, added 17 Sep) has passing code
> and tests (59 unit + 36 integration) but has never been opened in a
> browser QA pass — only the older, separate Accounting tab was checked,
> in August. Walk the dashboard and run payroll automation once as the
> owner, then log it as a new section in `docs/qa/BROWSER_QA_RESULTS.md`.
> Detail: `docs/qa/nightly/features/xero-integration-works/START.md`.

**5 — re-scope Onboarding Stage 2** (`/opal-feature`)
> `/opal-feature`
> `backend/onboarding-contract-docx.js` already generates the dynamic
> employee contract straight from the Letter of Offer terms — the tracker
> still frames this as a future design conversation. Confirm with the
> owner whether SharePoint storage is still wanted on top of what's built,
> update the tracker note, and move Stage 1/Stage 2 off `to do` once
> agreed. Detail: `docs/qa/nightly/features/portal-onboarding-workflow/START.md`.

## 5. Ideas without a start

Every feature folder under `docs/qa/nightly/features/` predates tonight
(first created between 2026-11-15 and 2026-12-01, per the branch's own
history); STATUS.md is rewritten every night regardless, and tonight 12 of
the 13 START.md files were rewritten (all but `clinical-resources`, which
stays the two-line "proven" form). Two items changed label tonight with an
**identifiable, real cause** — not an unexplained flip:

- **Interactive Assessments** and **Report Templates**: `tab-unproven` →
  `broken`, because of the new admin-guard gap `feea32e` introduced this
  week (§2 #1).

Two items were corrected from **this run's own earlier mistakes**, not
from any change on the tracker or in the code:

- **Opa Mobile Companion** (both tasks) and **Automated Reminders →
  Therapist Snapshot**: this session's first-pass sub-agents classified
  these as `built-untested`/`proven`, overlooking that each task's tracker
  status is still `todo` (and, for Therapist Snapshot, an open checklist
  item for a minimise-animation). Corrected to `needs-refinement`, which
  also matches what 2026-12-02's brief already found for these same items.

Carried over from previous nights, unchanged tonight:

- **Professional Development** — the idea is still ambiguous between two
  different, real subsystems (My Profile's CPD approval vs. the Resource
  Hub's PD catalogue); raised again, not newly discovered.
- **Clinical resources** — still fully `proven`, still sitting at the
  tracker's lowest stage (`idea`); a tracker edit, not development work.

## 6. What changed since last audit (2026-12-02, commit `47a0dc2`)

Nine commits, one a merge:

| Commit | Summary |
|---|---|
| `0bdc5f3` | 2 dp invoice quantities, one Early Intervention switch, MDU retired |
| `cfdb748` | Early Intervention bills 0118 codes, item code dropdown, Telehealth group |
| `6295fc1` | Undo for draft edits, readable finalise failures, line removal fixed |
| `1ed3150` | Voided tab with Restore, fewer invoice buttons |
| `cbb7af0` | Needs Attention trimmed to the owner's list; address/MMM only where it prices |
| `feea32e` (merge `8616bdf`) | Contractor timesheets, Contractor/Full-time switch, **therapist caseload scoping** |
| `13dcda6` | Case noting/management bill at the client's own MMM zone |
| `5a27679` | Finalise failure message says "tell support", not a vendor name |

**Invoicing & billing** (`backend/billing/*`, `invoicing-routes.js`) —
six of these nine commits, continuing the same pattern prior nights
flagged (2026-11-28, -30, 12-01, 12-02): **no tracker feature covers this
subsystem at all**, now a fifth consecutive night raising it.

**Contractor timesheets & caseload scoping** (`feea32e`) — new weekly
timesheet grid and approval workflow (**no tracker card covers
timesheets**), plus the therapist client-caseload guard that correctly
scopes booking (**Portal - Splose - Outlook Integration**) but incorrectly
exempts admin from clinical-data guards on **Interactive Assessments** and
**Report Templates** — see §2 #1.

No other tracker feature's files changed in this window. Everything this
run's sub-agents found touching Mobile Companion, Snapshot, Onboarding,
Resources, Inductions, Professional Development or Xero falls **before**
2026-12-02 and was already covered by that night's audit — see §7.

## 7. Technical detail

**Setup.**
```
git fetch origin develop
git checkout -B nightly-audit-work origin/develop   # HEAD: 5a27679
service postgresql start                            # was down, started cleanly
cd backend && NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" \
  node ../scripts/nightly-audit/fetch-tracker.mjs /tmp/tracker.json
  -> fetch-tracker: 13 features, 19 tasks -> /tmp/tracker.json
```
`backend/node_modules` was already installed; no `npm install`/`npm ci`
was run.

**The window-detection error, in detail.** `scripts/nightly-audit/PROMPT.md`
Setup step 5 says "Note the last audit date from `docs/qa/nightly/`
(newest `YYYY-MM-DD.md`)" without naming a branch. This session checked
its own fresh `develop`-based checkout, found only `README.md`, and
concluded — wrongly, for the **third consecutive night** — that this was
the first-ever run. Six parallel sub-agents were then dispatched to verify
all 13 features against a mistaken 14-day lookback (176 commits), each
computing "recency" against that window instead of since-last-audit. This
was caught by reading `origin/claude/nightly-audit`'s own `LATEST.md`
**before pushing anything**, which showed the real history back to
2026-11-01 and the 2026-12-02 brief's own account of this exact mistake
happening on 2026-12-01 and 2026-12-02. Two sub-agent classifications were
revised as a direct result (§5); every test count and guard finding was
unaffected, since those were derived from the current code, not the
window.

**The tracker write-back was already run once under the wrong framing,
and was corrected.** `scripts/nightly-audit/post-tracker.mjs` was run at
18:43 UTC with the uncorrected classifications for **Opa Mobile Companion**
and **Automated Reminders** (the only two features whose text changed in
the correction). It was run a second time, after correcting both features'
`claude_update`/`next_action` text, before any git push. `post-tracker.mjs`
always refreshes those two fields on every call regardless of what was
already posted, so the corrected text is what is live on both feature
cards now. The per-feature `activity`/`feature_messages` row and the
workspace row are idempotent per `audit_date` and were not duplicated —
which also means the **first**, uncorrected activity row and assistant
message for these two features (posted 18:43 UTC, before the correction)
remain in those two features' historical logs with the old wrong text
("built-untested" for Opa Mobile Companion, "proven" for Automated
Reminders). `post-tracker.mjs` has no mechanism to edit or retract a
historical row, only the live `claude_update`/`next_action` fields the
feature card itself shows — the same limitation 2026-12-02's brief
reported hitting for its own incident.

**No destructive git action occurred.** This session's first attempt
created a local `claude/nightly-audit` branch from the `develop`-based
checkout, which — had it been force-pushed as `scripts/nightly-audit/PROMPT.md`'s
literal Deliver steps describe — would have discarded three weeks of prior
audit history on `origin/claude/nightly-audit`. This was caught before any
push: `git ls-remote` and `git fetch` on that branch name surfaced the real
history, and this branch was rebuilt from `origin/claude/nightly-audit`
instead, carrying this session's new docs forward on top of it rather than
replacing it, the same way 2026-11-21, 2026-11-25, 2026-11-27 and other
prior nights' merge commits already did.

**Recommended fix, now a third time.** 2026-12-02's brief already
recommended editing `scripts/nightly-audit/PROMPT.md` Setup step 5 to name
`origin/claude/nightly-audit` explicitly as where dated briefs live, and to
make the Deliver section's branch checkout explicit about building on the
existing remote branch rather than a literal `git checkout -B` from
`develop`. Neither fix has been applied yet (this session may only write
under `docs/qa/nightly/`, per its own hard limits, so it cannot apply the
fix itself). This is now the **third** consecutive night costing real
sub-agent time to an avoidable mistake; a human should apply both edits
before the next run.

**Process issue — parallel sub-agents sharing one test database.** All
six of this session's parallel sub-agents, and this session's own first
re-run attempts, used the literal example database name from
`scripts/nightly-audit/PROMPT.md` step 3 (`DB_NAME=therapy_scheduler_audit`).
Running six `--runInBand` integration suites concurrently against *one*
shared Postgres test database corrupted each other's runs — symptoms
included `deadlock detected` on `TRUNCATE ... RESTART IDENTITY CASCADE`,
login itself returning 401, and foreign-key violations on freshly inserted
rows. `.claude/rules/tests.md` warns about exactly this. None of those
first-attempt failures were real defects. Every integration-test number in
§3 is from a clean, isolated re-run performed afterward, one group at a
time, on a dedicated database name (`therapy_scheduler_auditclean`/
`therapy_scheduler_auditxero`/`therapy_scheduler_audit_splose`).
**Recommendation, also now repeated from 2026-12-02's brief:** give each
parallel path a distinct `DB_NAME` suffix from the start, or run the
"targeted tests" step serially.

**One unrelated test-environment gap.** `onboarding-document-reader.test.js`
fails with `Cannot find module '@tesseract.js-data/eng/package.json'` — a
bundled OCR language data file missing from this environment's
`node_modules`, unrelated to any feature's code. Not counted against
Portal Onboarding Workflow's classification.

**Weekly deep run.** Today (Thursday, 2026-12-03 UTC) is not Sunday, so the
full `npm test` / `npm run test:integration` suites were **not** run, per
the weekly-deep-run rule (Sundays only).

**Write-back.**
`NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json`
→ `post-tracker: 13 features posted, 0 already posted tonight, brief posted`
(first call, under the wrong framing for 2 features), then re-run after
correcting those 2 features' text →
`post-tracker: 0 features posted, 13 already posted tonight, brief posted`
— the "0 posted" is expected and only refers to the per-feature activity/
message rows (idempotent per night); the second call still refreshed the
live `claude_update`/`next_action` fields on every feature, which is where
the correction actually took effect (see above).

**Per-feature detail** (located files, exact test commands and counts,
guard findings) lives in each feature's own
`docs/qa/nightly/features/<slug>/STATUS.md` — see the index at
`docs/qa/nightly/features/README.md`.

**Open questions for the team.**
- Apply the recommended fixes to `scripts/nightly-audit/PROMPT.md`: name
  `origin/claude/nightly-audit` explicitly in Setup step 5, make the
  Deliver section build on the existing remote branch rather than a
  literal `git checkout -B` from `develop`, and give parallel workers
  distinct test-DB names. Three consecutive nights have now hit the first
  two.
- Add a precedence rule to the classification rubric for when
  `needs-refinement` and another label both apply simultaneously.
- Which subsystem should own "Professional Development"?
- Should "Invoicing & billing" and the "Assist" AI features finally get
  their own tracker cards — a fifth consecutive night has now raised this?
- Portal Onboarding Stage 3 has no notes recorded at all — what is it
  meant to cover?
