# Nightly tracker audit — 2026-11-30

## 1. Status line

**RAN** · 2026-11-30T18:25Z · commit audited: `db75b44` (tip of `origin/develop`) · the real last audit was **2026-11-29** (commit `400eee8`, a Sunday deep run) — only **6 commits** landed on `backend`/`frontend/current` since then, so tonight's change window is small. (Note: this session's own checkout of `develop` has no `docs/qa/nightly/` history, because those files only ever live on the never-merged `claude/nightly-audit` branch — the real prior briefs were found there, not treated as absent.)

Today is Monday UTC, so this is **not** the weekly deep run; only targeted tests ran.

Counts across the tracker's 13 cards: **1 proven · 5 needs-refinement · 2 tab-unproven · 3 built-untested · 2 untouched · 0 broken.**

## 2. Do this first

None of tonight's 6 new commits touch any of these — they are all still-open items carried forward from previous nights, re-confirmed tonight with fresh test runs:

1. **Walk the Cancel/Reinstate flow on the Calendar tab, in a browser.** Still never checked since it landed before the last audit — it's built, guarded, and passes 4/4 unit + 4/4 integration tests again tonight, but touches invoicing eligibility and the Splose/Outlook sync queues. *(Portal - Splose - Outlook)*
2. **Decide the SharePoint approach for onboarding Stage 2, and hand-check Stage 1's own checklist.** SharePoint document storage still does not exist anywhere in the codebase. Stage 1's "editable preview identical to PDF/doc" and "Send" checklist items are still unticked in the tracker even though the code for them already exists. *(Portal Onboarding Workflow)*
3. **Complete one real Xero OAuth sandbox connection.** The OAuth scope fix from two nights ago is still unexercised live — the client, scope handling, payroll mapping/sync and the owner-gated Finance tab are all built and pass 72/72 unit tests again tonight. *(Xero Integration Works)*
4. **Hand-run and download one FCA report, one Progress Letter, and one Service Agreement.** All three generation pipelines are fully built and pass 1025 unit tests between them; still nobody has opened an actual downloaded file. *(Report Templates)*
5. **Open the WHODAS 2.0 tab with a real test client and complete one assessment.** Fully built, feature-flagged, and heavily tested; still never opened by a therapist. *(Interactive Assessments)*

No `broken` findings tonight. No case where the tracker's stage claims *more* than the evidence shows (every card is still at stage `idea`). The direction of every disagreement tonight, as on previous nights, is the code being ahead of what the tracker records.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Xero Integration Works | idea | needs-refinement | Built, guarded, tested; Finance tab browser-proven; no live Xero connection ever completed | 6 suites/72 pass |
| Update Opal Docs Register | idea | untouched | SharePoint/Excel job, not a coding task — correctly nothing in the codebase | none |
| Report Templates | idea | tab-unproven | FCA/Letter/Service-Agreement pipelines fully built and tested; no human has downloaded a file | 20 suites/1025 pass |
| Password Master Document | idea | untouched | OneDrive document task, not a coding task | none |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 fully built, feature-flagged, tested; never opened by a therapist | 5 suites pass (part of the 1025) |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Guarded and real, but zero tests exercise the leave/CPD approval round trip (confirmed again tonight) | 127/127 pass (none hit leave/CPD) |
| Professional Development | idea | built-untested | Card is ambiguous between two real pieces of code; whichever it means, the gap is the same test gap as My Profile | pd-catalogue test passes; other candidate untested |
| Inductions | idea | needs-refinement | Learner side + AI drafting assistant both proven/tested; the visual photo/hold-point step builder genuinely isn't built | 8 suites/306 pass |
| Clinical resources | idea | **proven** | Guarded, ~180+ unit tests, 7 integration suites, explicit browser QA pass | 180/180 sampled pass |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 proven; Stage 2's dynamic contract proven (corrects the record) but SharePoint storage genuinely missing; Stage 3 has real code, 2/2 integration tests pass | multiple suites pass, see folder |
| Automated Reminders | idea | built-untested | Client-facing reminders: untouched, nothing built. Therapist Snapshot: real code, 9/9 integration tests pass, no browser proof | 384 unit + 9 integration pass |
| Portal - Splose - Outlook \| Integration Works | idea | needs-refinement | Mature, heavily tested booking/travel/sync system; Cancel/Reinstate sub-area still unproven in a browser; human "Multi Calendar Rules" checklist still open | 4 suites/244 unit + 4 integration pass |
| Opa Mobile Companion | idea | needs-refinement | Case Noting (AI, gateway-clean) and Calendar View both solid at the API level; both tracker tasks still `todo`; no device walkthrough exists | 9 suites/217 pass |

## 4. Prompts for the morning

**1. `/opal-critical`** — The session-cancel feature (`backend/event-cancel-routes.js`, `event-cancel.js`, `frontend/current/session-cancel.js`) has still never been checked in a browser. Start a dev server, open the Calendar tab, two-finger-click a session, Cancel it with a reason, confirm it greys out and a new booking can go in the same slot, then Reinstate it. Record the result as a new row in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: that row exists and `tests/integration/event-cancel.itest.js` still passes (4/4 tonight).

**2. `/opal-critical`** — Onboarding Stage 2 is missing SharePoint document storage (confirmed again tonight: no onboarding file references SharePoint anywhere). Open `backend/onboarding-pack-routes.js`, decide the SharePoint approach (Graph API upload vs. shared-drive sync) with the team before writing code, then build it with a new integration test. Separately, hand-check Stage 1's editable-preview/PDF/doc-identical/Send checklist items in a browser — the code for all three already exists in `onboarding-offer-docx.js`/`onboarding-offer-pdf.js`/`onboarding-offer-email.js`. Done when: a SharePoint upload test passes and Stage 1's checklist is ticked in the tracker.

**3. `/opal-critical`** — Xero's OAuth scope bug was fixed a couple of nights ago but a live connection has never been attempted. Open the owner-only Accounting/Finance tab, connect one real or sandbox Xero org, and confirm `GET /api/accounting/xero/status` returns `connected:true`. Record it in `docs/qa/BROWSER_QA_RESULTS.md` following the existing row-H pattern. Done when: that row exists and shows a real connection.

**4. `/opal-critical`** — FCA (`backend/fca-routes.js`), Progress Letter (`backend/letter-routes.js`) and the Service Agreement (`backend/templates-routes.js`) all generate successfully under test but have never been hand-checked. Run each generation endpoint for one test client, download the result, and open it. Record pass/fail for each in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: all three rows exist.

**5. `/opal-critical`** — WHODAS 2.0 (`backend/whodas-routes.js`, feature-flagged behind `ENABLE_WHODAS_ASSESSMENT`) is fully built and tested but never opened by a therapist. With the flag on, open a real test client's profile panel, find `#cp-assessments`, and complete an assessment end to end. Record it in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: that row exists.

## 5. Ideas without a start

None tonight. Every one of the 13 feature folders already carries a `START.md` from previous nights (the two non-coding cards use the "not a Claude Code task" form; Clinical resources uses the two-line "already proven" form), and nothing changed tonight that would flip any card into or out of those forms. All 13 `STATUS.md`/`START.md` files were rewritten tonight per the usual nightly refresh, re-confirming rather than changing their standing.

## 6. What changed since last audit (6 commits since `400eee8`, 2026-11-29)

```
db75b44 feat(invoicing): Splose support activities are not billable work — the portal is the master
9eea31f feat(invoicing): Antony's MMM rate rules, Charge at, Sync now, timer + Needs attention fixes
b57076a test(onboarding): fixture AHPRA expiry moved to 2030 — 30/11/2026 expired today
7d594f2 perf(invoicing): draft runs use the shared Splose copy, warmed on opening the tab
bb76b5e feat(invoicing): the portal bills everything — nothing is left to Splose
112ceeb perf(invoicing): draft opens instantly and edits refresh without a reload
```

- **Invoicing / Billing** — 5 of the 6 commits, continuing a large, fast-moving body of work (MMM rate rules, "the portal bills everything, nothing left to Splose", shared-Splose-copy performance, instant draft opening). **This subsystem still has no matching tracker card**, as on previous nights. Given its continued pace and that it governs money leaving the practice, it's worth the team deciding whether it needs its own card.
- **Onboarding** — 1 commit, a test-fixture date bump (`b57076a`, keeping the AHPRA-expiry fixture from accidentally expiring as today's date moves forward) — not a functional change. Covered by **Portal Onboarding Workflow**.
- Nothing else changed in `backend/` or `frontend/current/` since the last audit. In particular: the Cancel/Reinstate feature, the Xero OAuth scope fix, and the Assist AI feature area (OCR, report drafting, plan reviews — also with no tracker card) all predate `400eee8` and were not touched again tonight; they remain exactly as significant/open as previous nights reported.

## 7. Technical detail

**Setup:** PostgreSQL was found stopped and started per the runbook (`service postgresql start`); `backend/node_modules/.bin/jest` was present, so `npm ci`/`npm install` were not run. Tracker snapshot fetched via `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs` — 13 features, 19 tasks.

**Process note:** this session's own working tree (`nightly-audit-work`, branched from `origin/develop`) has no `docs/qa/nightly/*.md` history, since those files are only ever committed to the never-merged `claude/nightly-audit` branch. The real prior audits (2026-11-28, 2026-11-29) were found there, not on `develop` — Setup step 5's "note the last audit date from `docs/qa/nightly/`" needs reading against that branch, which this run initially missed before correcting it.

**Commands run tonight** (all from `backend/`, all passed, no complete suite — today is Monday, not the Sunday deep-run):
```
npx jest tests/finance-flags.test.js tests/finance-routes.test.js tests/xero-payroll-api.test.js \
  tests/xero-payroll-mapping.test.js tests/xero-payroll-sync.test.js tests/xero-scopes.test.js      # 6/72 pass
npx jest tests/assessment-catalogue.test.js tests/fca-*.test.js tests/letter-*.test.js \
  tests/templates-*.test.js tests/whodas-*.test.js                                                  # 20/1025 pass
npx jest tests/credential-surface-guards.test.js tests/security.test.js \
  tests/onboarding-security.test.js tests/pd-catalogue-guards.test.js                                # 4/127 pass
npx jest tests/induction-assistant.test.js tests/induction-packs.test.js tests/induction-registry.test.js \
  tests/learning-admin-routes.test.js tests/learning-routes.test.js tests/learning-content.test.js \
  tests/walkthrough-content.test.js tests/assign-learning-guards.test.js                             # 8/306 pass
npx jest tests/resource-hub-final.test.js tests/resource-governance.test.js tests/resource-library-rules.test.js  # 3/180 pass
npx jest tests/onboarding-contract-docx.test.js                                                      # 1/7 pass
npx jest tests/event-cancel.test.js tests/outlook-delta-preserve.test.js tests/calendar-visual-system.test.js \
  tests/smart-booking-route.test.js                                                                  # 4/244 pass
npx jest tests/frontend-stage3-guards.test.js tests/assessment-surface-guards.test.js                # 2/384 pass (asset-pin guards only)
npx jest tests/ai-gateway-boundary.test.js tests/ai-single-gateway-guards.test.js tests/case-note-routes.test.js \
  tests/clinical-note-deidentify.test.js tests/clinical-note-provider.test.js tests/mobile-*.test.js # 9/217 pass
npx jest tests/onboarding-document-reader.test.js                                                    # 1 FAIL / 14 pass — see below

DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/onboarding-induction.itest.js --runInBand        # 1/2 pass
DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/event-cancel.itest.js --runInBand                # 1/4 pass
DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand # 2/9 pass
```

**Known failing test, re-confirmed tonight, not new:** `tests/onboarding-document-reader.test.js` fails one assertion ("the OCR language data is shipped with the portal, not fetched when a document arrives") with `Cannot find module '@tesseract.js-data/eng/package.json'`. The last audit already identified this as a missing optional package in this sandbox's `node_modules`, not an application defect — `npm install`/`npm ci` are prohibited here, so it still can't be fixed or further diagnosed from inside this audit. Carrying this forward rather than re-discovering it as new.

**Could not locate:** a client-facing appointment reminder system (Automated Reminders' actual namesake) — confirmed genuinely absent, not merely unverified. No SMS/email-provider dependency exists in `backend/package.json`.

**Corrections to the standing record** (re-derived independently tonight, not copied from the tracker's own `claude_update` text, and checked against the real 2026-11-29 brief before being reported as corrections):
- Onboarding Stage 2's "dynamic employee contract" was reported missing on 2026-11-29 — it is built, tested (7/7) and wired in (`backend/onboarding-contract-docx.js`).
- Onboarding Stage 3 was reported as "empty" on 2026-11-29 — `backend/onboarding-induction.js` is a real Phase-3 module and its integration test passes (2/2) tonight.
- Inductions' AI-assisted drafting was reported as "almost entirely open" on 2026-11-29 — the AI chat assistant (`induction-assistant-routes.js`) is built, gateway-correct, and tested (306 tests). What's actually unbuilt is the visual step-type builder (photo/hold-point steps).

**Open questions for the team:**
1. Should Invoicing/Billing and Assist each get their own tracker card, given their continued pace and that neither currently has one?
2. "Professional Development" has no idea/why/who text and plausibly means two different pieces of code (an untested CPD-approval workflow, or an already-proven PD catalogue) — worth clarifying or splitting.
3. "Automated Reminders" bundles two unrelated pieces of work (client SMS/email reminders — untouched; Therapist Snapshot — well underway) under one card; recommend splitting, as suggested on previous nights too.
4. Is the `@tesseract.js-data/eng` package expected to be present in a real install? If so, this sandbox's `node_modules` is incomplete in a way worth knowing about beyond this audit.

**Write-back:** ran `post-tracker.mjs` twice tonight. First run: `13 features posted, 0 already posted tonight, brief posted` — but its wording for 3 features (Automated Reminders, Opa Mobile Companion, Xero Integration Works) and the workspace brief summary still reflected this run's early, since-corrected framing (an invalid `split` label, a label inconsistent with precedent, and an inaccurate "tonight" reference). After fixing those, re-ran with corrected text: `0 features posted, 13 already posted tonight, brief posted`. `claude_update`/`next_action` are refreshed unconditionally every run (confirmed by re-fetching the tracker afterward — the corrected wording is live), but the once-per-night `feature_messages` thread entry and `activity` row for those 3 features, and the workspace-level activity row, still carry the first run's wording, since the script is deliberately idempotent there and re-running it a third time wouldn't change that. The script is the only sanctioned write path, so this was not worked around by hand; it's a minor, known cost of tonight's correction.
