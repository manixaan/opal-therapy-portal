# Nightly audit — feature folder index

One row per tracker idea. "Addressed" = the real window `dbcedb8..5bcac10`
(2026-12-08 → 2026-12-09, 8 commits since the last audit) touched its
located files — see each STATUS.md. Every label below was independently
re-verified tonight (fresh guard reads + fresh test runs against commit
`5bcac10`), not carried forward from the tracker's own text or from the
2026-12-08 brief.

Three folders (Opa Mobile Companion, Automated Reminders, Xero Integration
Works) were first investigated using an incorrect 14-day lookback instead
of the real since-last-audit window; this was caught and corrected before
this brief was finalised — see each STATUS.md's note and §7 of tonight's
brief.

| Folder | Tracker stage | Evidence label | Addressed this window | START.md |
|---|---|---|---|---|
| [opa-mobile-companion](opa-mobile-companion/STATUS.md) | idea | tab-unproven | no | [START](opa-mobile-companion/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/STATUS.md) | idea | tab-unproven | **yes** (Splose draft-sync + frontend touched tonight; no label change) | [START](portal-splose-outlook-integration-works/START.md) |
| [automated-reminders](automated-reminders/STATUS.md) | idea | needs-refinement (Snapshot) / untouched (Appt Reminders) | no | [START](automated-reminders/START.md) |
| [portal-onboarding-workflow](portal-onboarding-workflow/STATUS.md) | idea | tab-unproven (Stage 1 + Stage 2) | **yes** (onboarding email/journey files touched tonight; no label change) | [START](portal-onboarding-workflow/START.md) |
| [clinical-resources](clinical-resources/STATUS.md) | idea | **proven** (stale browser check) | no | [START](clinical-resources/START.md) |
| [inductions](inductions/STATUS.md) | idea | **proven** | no | [START](inductions/START.md) |
| [professional-development](professional-development/STATUS.md) | idea | built-untested (two unrelated subsystems — see STATUS.md) | no | [START](professional-development/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/STATUS.md) | idea | built-untested | no | [START](employee-personal-page-my-profile-tab/START.md) |
| [interactive-assessments](interactive-assessments/STATUS.md) | idea | tab-unproven | no | [START](interactive-assessments/START.md) |
| [password-master-document](password-master-document/STATUS.md) | idea | untouched | no | [START](password-master-document/START.md) |
| [report-templates](report-templates/STATUS.md) | idea | tab-unproven | no | [START](report-templates/START.md) |
| [update-opal-docs-register](update-opal-docs-register/STATUS.md) | idea | untouched | no | [START](update-opal-docs-register/START.md) |
| [xero-integration-works](xero-integration-works/STATUS.md) | idea | tab-unproven | no | [START](xero-integration-works/START.md) |

Counts: **proven 2** · **tab-unproven 6** · **needs-refinement 1** ·
**built-untested 2** · **untouched 2** · **broken 0**.

**Never delete a folder.** Each STATUS.md is rewritten nightly; START.md
is replaced with a two-line "proven" note once a feature reaches that
label.
