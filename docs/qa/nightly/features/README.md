# Nightly audit — feature folder index

One folder per tracker idea, rewritten nightly. `STATUS.md` is the evidence;
`START.md` is the starter prompt (replaced with a two-line confirmation once
a feature reaches `proven`).

| Folder | Tracker stage | Evidence label | Addressed since 2026-12-29 | START.md |
|---|---|---|---|---|
| [opa-mobile-companion](opa-mobile-companion/STATUS.md) | idea | **proven** | no | [start](opa-mobile-companion/START.md) |
| [clinical-resources](clinical-resources/STATUS.md) | idea | tab-unproven | no | [start](clinical-resources/START.md) |
| [inductions](inductions/STATUS.md) | idea | tab-unproven | no | [start](inductions/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/STATUS.md) | idea | **broken** | no | [start](employee-personal-page-my-profile-tab/START.md) |
| [interactive-assessments](interactive-assessments/STATUS.md) | idea | tab-unproven | no | [start](interactive-assessments/START.md) |
| [password-master-document](password-master-document/STATUS.md) | idea | untouched (not a coding task) | no | [start](password-master-document/START.md) |
| [update-opal-docs-register](update-opal-docs-register/STATUS.md) | idea | untouched (not a coding task) | no | [start](update-opal-docs-register/START.md) |
| [xero-integration-works](xero-integration-works/STATUS.md) | idea | built-untested | no | [start](xero-integration-works/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/STATUS.md) | idea | tab-unproven | no | [start](portal-splose-outlook-integration-works/START.md) |
| [report-templates](report-templates/STATUS.md) | idea | tab-unproven | no | [start](report-templates/START.md) |
| [professional-development](professional-development/STATUS.md) | idea | tab-unproven | no | [start](professional-development/START.md) |
| [automated-reminders](automated-reminders/STATUS.md) | idea | needs-refinement (bundled card, split by task) | no | [start](automated-reminders/START.md) |
| [portal-onboarding-workflow](portal-onboarding-workflow/STATUS.md) | idea | **broken** | no | [start](portal-onboarding-workflow/START.md) |

No label moved tonight. Every classification matches the 2026-12-29 audit exactly — this is a
re-confirmation night: `origin/develop` is unchanged since 2026-12-17 (the thirteenth consecutive
audit to find this), and every test command cited in each `STATUS.md` above was re-run fresh
tonight (not copied forward) with identical results, including the two integration files
(`documents.itest.js`, `audit.itest.js`) run alongside Employee Personal Page's usual set for the
first time tonight as extra reconfirmation.

The whole `backend`/`frontend/current` tree has been unchanged since 2026-12-17. Tonight is a
Wednesday, so no weekly full-suite run (last ran 2026-12-27, next due 2027-01-03). See
`../2026-12-30.md` for the brief.

Last rewritten: 2026-12-30.
