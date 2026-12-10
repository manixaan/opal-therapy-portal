# Nightly audit — feature folder index

One row per tracker idea. "Addressed" = the real window `5bcac10..5bcac10`
(since the 2026-12-09 audit) touched its located files — see each
STATUS.md. **That window is empty: zero commits have landed on `develop`
since last night.** Every label below was independently re-verified
tonight (fresh guard reads + fresh test runs against commit `5bcac10`),
not carried forward from the tracker's own text or from the 2026-12-09
brief.

Several feature investigations were first run under an incorrect 14-day
lookback instead of the real since-last-audit window — this is the same
long-standing bug the 2026-12-09 brief flagged (still unfixed; see tonight's
brief §2 item 1). It was caught and every affected STATUS.md corrected
before this index was finalised.

| Folder | Tracker stage | Evidence label | Addressed this window | START.md |
|---|---|---|---|---|
| [opa-mobile-companion](opa-mobile-companion/STATUS.md) | idea | tab-unproven | no | [START](opa-mobile-companion/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/STATUS.md) | idea | tab-unproven | no | [START](portal-splose-outlook-integration-works/START.md) |
| [automated-reminders](automated-reminders/STATUS.md) | idea | tab-unproven (Snapshot) / untouched (Appt Reminders) | no | [START](automated-reminders/START.md) |
| [portal-onboarding-workflow](portal-onboarding-workflow/STATUS.md) | idea | tab-unproven (Stage 1 + Stage 2) | no | [START](portal-onboarding-workflow/START.md) |
| [clinical-resources](clinical-resources/STATUS.md) | idea | **proven** (stale browser check) | no | [START](clinical-resources/START.md) |
| [inductions](inductions/STATUS.md) | idea | **proven** | no | [START](inductions/START.md) |
| [professional-development](professional-development/STATUS.md) | idea | built-untested (two unrelated subsystems — see STATUS.md) | no | [START](professional-development/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/STATUS.md) | idea | built-untested | no | [START](employee-personal-page-my-profile-tab/START.md) |
| [interactive-assessments](interactive-assessments/STATUS.md) | idea | tab-unproven | no | [START](interactive-assessments/START.md) |
| [password-master-document](password-master-document/STATUS.md) | idea | untouched | no | [START](password-master-document/START.md) |
| [report-templates](report-templates/STATUS.md) | idea | tab-unproven | no | [START](report-templates/START.md) |
| [update-opal-docs-register](update-opal-docs-register/STATUS.md) | idea | untouched | no | [START](update-opal-docs-register/START.md) |
| [xero-integration-works](xero-integration-works/STATUS.md) | idea | tab-unproven | no | [START](xero-integration-works/START.md) |

Counts: **proven 2** · **tab-unproven 7** · **needs-refinement 0** ·
**built-untested 2** · **untouched 2** · **broken 0**.

One classification moved tonight: **Automated Reminders** (Snapshot half)
went from `needs-refinement` to `tab-unproven` — not a regression, but a
more precise read of unchanged code: the "minimise animation" checklist
item the tracker still marks undone already exists in
`frontend/current/reports.js` (`reportPanelGenie`), so the real remaining
gap is the missing browser/E2E check, not missing code.

**Never delete a folder.** Each STATUS.md is rewritten nightly; START.md
is replaced with a two-line "proven" note once a feature reaches that
label.
