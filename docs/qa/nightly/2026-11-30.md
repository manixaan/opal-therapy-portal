# Nightly tracker audit — 2026-11-30

## 1. Status line

**RAN** · 2026-11-30T18:25Z · commit audited: `db75b44` (origin/develop) · first run (no prior dated brief existed — used a 14‑day change window)

Counts across the tracker's 13 cards: **1 proven · 4 needs-refinement · 3 tab-unproven · 2 built-untested · 2 untouched · 1 split (part untouched, part tab-unproven) · 0 broken.**

## 2. Do this first

1. **Walk the new Cancel/Reinstate flow on the Calendar tab, in a browser.** It's built, guarded and passes 4/4 unit + 4/4 integration tests tonight, but its own commit says it was never checked in a browser — and it touches invoicing eligibility and the Splose/Outlook sync queues. *(Portal - Splose - Outlook)*
2. **Decide the SharePoint approach for onboarding Stage 2, and hand-check Stage 1's own checklist.** SharePoint document storage genuinely does not exist anywhere in the codebase. Separately, Stage 1's "editable preview identical to PDF/doc" and "Send" checklist items are still unticked in the tracker even though the code for them already exists — a quick browser pass would likely let you tick them. *(Portal Onboarding Workflow)*
3. **Complete one real Xero OAuth sandbox connection.** Tonight's fix (3d63d14) corrected the scope rejection new Xero apps were hitting. The client, scope handling, payroll mapping/sync and the owner-gated Finance tab are all built and pass 72/72 unit tests — the only thing missing is someone actually connecting a live Xero account. *(Xero Integration Works)*
4. **Hand-run and download one FCA report, one Progress Letter, and one Service Agreement.** All three generation pipelines are fully built and pass 1025 unit tests between them, but nobody has opened an actual downloaded file. *(Report Templates)*
5. **Open the WHODAS 2.0 tab with a real test client and complete one assessment.** Fully built, feature-flagged, and heavily tested — never opened by a therapist. *(Interactive Assessments)*

No `broken` findings tonight, and no case where the tracker's stage claims *more* than the evidence shows (every card is still at stage `idea`, so there was nothing to be "ahead" of). The gap tonight runs the other way almost everywhere: the code is routinely ahead of what the tracker records.

## 3. Every feature

| Feature | Tracker stage | Evidence label | Reason | Tests run |
|---|---|---|---|---|
| Xero Integration Works | idea | needs-refinement | Built, guarded, tested; Finance tab browser-proven; no live Xero connection ever completed | 6 suites/72 pass |
| Update Opal Docs Register | idea | untouched | SharePoint/Excel job, not a coding task — correctly nothing in the codebase | none |
| Report Templates | idea | tab-unproven | FCA/Letter/Service-Agreement pipelines fully built and tested; no human has downloaded a file | 20 suites/1025 pass |
| Password Master Document | idea | untouched | OneDrive document task, not a coding task | none |
| Interactive Assessments | idea | tab-unproven | WHODAS 2.0 fully built, feature-flagged, tested; never opened by a therapist | 5 suites pass (part of the 1025) |
| Employee Personal Page (My Profile Tab) | idea | built-untested | Guarded and real, but zero tests exercise the leave/CPD approval round trip | 127/127 pass (none hit leave/CPD) |
| Professional Development | idea | built-untested | Card is ambiguous between two real pieces of code; whichever it means, the gap is the same test gap as My Profile | pd-catalogue test passes; other candidate untested |
| Inductions | idea | needs-refinement | Learner side + AI drafting assistant both proven/tested; the visual photo/hold-point step builder genuinely isn't built | 8 suites/306 pass |
| Clinical resources | idea | **proven** | Guarded, ~180+ unit tests, 7 integration suites, explicit browser QA pass | 180/180 sampled pass |
| Portal Onboarding Workflow | idea | needs-refinement | Stage 1 proven; Stage 2's dynamic contract proven (corrects last night's record) but SharePoint storage genuinely missing; Stage 3 has real code, 2/2 integration tests pass tonight | multiple suites pass, see folder |
| Automated Reminders | idea | split | Client-facing reminders: untouched, nothing built. Therapist Snapshot: tab-unproven, real code, 9/9 integration tests pass tonight, no browser proof | 384 unit + 9 integration pass |
| Portal - Splose - Outlook \| Integration Works | idea | needs-refinement | Mature, heavily tested booking/travel/sync system; new Cancel/Reinstate sub-area tab-unproven; human "Multi Calendar Rules" checklist still open | 4 suites/244 unit + 4 integration pass |
| Opa Mobile Companion | idea | tab-unproven | Case Noting (AI, gateway-clean) and Calendar View both solid at the API level; no device walkthrough exists | 9 suites/217 pass |

## 4. Prompts for the morning

**1. `/opal-critical`** — The new session-cancel feature (`backend/event-cancel-routes.js`, `event-cancel.js`, `frontend/current/session-cancel.js`) was never checked in a browser. Start a dev server, open the Calendar tab, two-finger-click a session, Cancel it with a reason, confirm it greys out and a new booking can go in the same slot, then Reinstate it. Record the result as a new row in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: that row exists and `tests/integration/event-cancel.itest.js` still passes (4/4 tonight).

**2. `/opal-critical`** — Onboarding Stage 2 is missing SharePoint document storage (confirmed: no onboarding file references SharePoint anywhere). Open `backend/onboarding-pack-routes.js`, decide the SharePoint approach (Graph API upload vs. shared-drive sync) with the team before writing code, then build it with a new integration test. Separately, hand-check Stage 1's editable-preview/PDF/doc-identical/Send checklist items in a browser — the code for all three already exists in `onboarding-offer-docx.js`/`onboarding-offer-pdf.js`/`onboarding-offer-email.js`. Done when: a SharePoint upload test passes and Stage 1's checklist is ticked in the tracker.

**3. `/opal-critical`** — Xero's OAuth scope bug was fixed tonight (`3d63d14`) but a live connection has never been attempted. Open the owner-only Accounting/Finance tab, connect one real or sandbox Xero org, and confirm `GET /api/accounting/xero/status` returns `connected:true`. Record it in `docs/qa/BROWSER_QA_RESULTS.md` following the existing row-H pattern. Done when: that row exists and shows a real connection.

**4. `/opal-critical`** — FCA (`backend/fca-routes.js`), Progress Letter (`backend/letter-routes.js`) and the Service Agreement (`backend/templates-routes.js`) all generate successfully under test but have never been hand-checked. Run each generation endpoint for one test client, download the result, and open it. Record pass/fail for each in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: all three rows exist.

**5. `/opal-critical`** — WHODAS 2.0 (`backend/whodas-routes.js`, feature-flagged behind `ENABLE_WHODAS_ASSESSMENT`) is fully built and tested but never opened by a therapist. With the flag on, open a real test client's profile panel, find `#cp-assessments`, and complete an assessment end to end. Record it in `docs/qa/BROWSER_QA_RESULTS.md`. Done when: that row exists.

## 5. Ideas without a start

Three folders were created tonight with no normal starter prompt, for different reasons:

- **Update Opal Docs Register** and **Password Master Document** — both are explicitly document/SharePoint/OneDrive jobs for a person, not a Claude Code session. No `START.md` was written; the folder's `STATUS.md` says so directly.
- **Clinical resources** — the opposite reason: it is already proven (guarded, ~180+ passing tests, a documented browser pass), so its `START.md` is the two-line "already proven" form rather than a starter prompt.

Every other folder (10 of 13) got a full `START.md` tonight, since this is the first run and no `docs/qa/nightly/features/` folder existed before.

## 6. What changed since last audit (14-day window, 151 commits)

Grouped by subsystem (`git log --since="14 days ago" --stat -- backend frontend/current`):

- **Calendar / Booking / Travel / Outlook sync** — by far the largest group (~100 commits): the new Cancel/Reinstate feature, dozens of travel-leg/visual-system fixes, Smart Booking rules, Outlook delta-preserve fixes, sync UI rework. Covered by the **Portal - Splose - Outlook** tracker card.
- **Invoicing / Billing** — ~25 commits (MMM rate rules, "the portal bills everything, nothing left to Splose", live drafts following the calendar, Xero-driven invoice status, needs-attention verification pass). **This subsystem has no matching tracker card at all.** Given its size relative to everything else this fortnight, and that it governs money leaving the practice, it's worth asking the team whether it needs its own card.
- **Assist** (`backend/assist-routes.js`, `backend/assist/`) — ~8 commits: a new AI-powered feature area (scanned-PDF OCR, Outlook draft replies, Plan reviews, a cited report builder from clinical notes, a notes-owing writer, a client-file chat). **This also has no matching tracker card.** It is AI-governed work and, because no tracker card named it, none of tonight's per-feature forks were assigned to audit it. A quick check tonight found it registered correctly in `backend/ai/ai-policy.js` (`opal_assist`) and routed only through `backend/ai/ai-gateway.js` (no direct vendor SDK import) — but that is not the proportionate CRITICAL-level AI-governance review this subsystem deserves. Recommend a dedicated `/opal-critical` pass on Assist specifically.
- **Mobile** — ~4 commits (appointment edit, client card, notes-owing, push to APNs). Covered by **Opa Mobile Companion**.
- **Reports / Snapshot** — ~4 commits. Covered by **Automated Reminders** (Therapist Snapshot half).
- **UI / Settings / Nav / Tabs** — a handful of cosmetic fixes (page-title/gutter consistency across Resources, Support, Settings and Case Notes; Settings gear icon). Mostly cosmetic; **Settings**, **Support** and **Case Notes** are tabs with no tracker card of their own, though nothing here suggested a defect.
- **Xero / payroll** — 1 commit (OAuth scope fix). Covered by **Xero Integration Works**.
- **Onboarding** — 1 commit, an unrelated test-fixture date bump. Covered by **Portal Onboarding Workflow**.

## 7. Technical detail

**Setup:** PostgreSQL was found stopped and started per the runbook (`service postgresql start`); `backend/node_modules/.bin/jest` was present, so `npm ci`/`npm install` were not run. Tracker snapshot fetched via `NODE_USE_ENV_PROXY=1 SUPABASE_URL="$SUPABASE_URL" node ../scripts/nightly-audit/fetch-tracker.mjs` — 13 features, 19 tasks.

**Commands run tonight** (all from `backend/`, all passed, no complete suite run — today is Monday, not the Sunday deep-run):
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

DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/onboarding-induction.itest.js --runInBand        # 1/2 pass
DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/event-cancel.itest.js --runInBand                # 1/4 pass
DB_NAME=therapy_scheduler_audit DB_PASSWORD=audit npx jest --config jest.integration.config.js \
  tests/integration/snapshot.itest.js tests/integration/snapshot-billable-hours.itest.js --runInBand # 2/9 pass
```

**Could not locate:** a client-facing appointment reminder system (Automated Reminders' actual namesake) — confirmed genuinely absent, not merely unverified. No SMS/email-provider dependency exists in `backend/package.json`.

**Corrections to last night's record** (flagged prominently in section 2 and in each folder's `STATUS.md`):
- Onboarding Stage 2's "dynamic employee contract" was reported missing — it is built, tested (7/7) and wired in (`backend/onboarding-contract-docx.js`).
- Onboarding Stage 3 was reported as having "no content at all" — `backend/onboarding-induction.js` is a real Phase-3 module and its integration test passes (2/2) tonight.
- Inductions' AI-assisted drafting was reported as "mostly unbuilt" — the AI chat assistant (`induction-assistant-routes.js`) is built, gateway-correct, and tested (306 tests). What's actually unbuilt is the visual step-type builder (photo/hold-point steps).

**Open questions for the team:**
1. Should Invoicing/Billing and Assist each get their own tracker card, given their size this fortnight and that neither currently has one?
2. "Professional Development" has no idea/why/who text and plausibly means two different pieces of code (an untested CPD-approval workflow, or an already-proven PD catalogue) — worth clarifying or splitting.
3. "Automated Reminders" bundles two unrelated pieces of work (client SMS/email reminders — untouched; Therapist Snapshot — well underway) under one card; recommend splitting, as suggested last night too.

**Write-back:** `node ../scripts/nightly-audit/post-tracker.mjs /tmp/writeback.json` → `post-tracker: 13 features posted, 0 already posted tonight, brief posted`. All 13 tracker features updated (claude_update + next_action), each with its starter prompt posted to the feature's Claude thread (where a START.md exists), one activity row per feature plus one workspace-level activity row.
