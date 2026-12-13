# Nightly audit — feature folder index

One row per tracker idea. "Addressed" means a commit landed on `develop`
since the *previous* audit and touched the feature's located files; it is
not the same as the evidence label. Rewritten nightly; never delete a row.

Tonight's real change window was **zero commits** — `develop` has not moved
since the 2026-12-11 audit (same commit, `5bcac10`), so every row below is a
re-verification of unchanged code, not a review of new work. (This
session's bootstrap initially miscalculated the window as 14 days because
it could not see this branch's prior history — corrected before commit;
see `docs/qa/nightly/2026-12-12.md` §7.) All 13 evidence labels below are
unchanged from 2026-12-11.

| Folder | Tracker stage | Evidence label | Addressed this window | Start |
|---|---|---|---|---|
| [portal-onboarding-workflow](portal-onboarding-workflow/START.md) | idea | tab-unproven | no | [START](portal-onboarding-workflow/START.md) |
| [automated-reminders](automated-reminders/START.md) | idea | tab-unproven (Snapshot) / untouched (reminders) | no | [START](automated-reminders/START.md) |
| [professional-development](professional-development/START.md) | idea | built-untested | no | [START](professional-development/START.md) |
| [report-templates](report-templates/START.md) | idea | tab-unproven | no | [START](report-templates/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/START.md) | idea | tab-unproven | no | [START](portal-splose-outlook-integration-works/START.md) |
| [xero-integration-works](xero-integration-works/START.md) | idea | tab-unproven | no | [START](xero-integration-works/START.md) |
| [update-opal-docs-register](update-opal-docs-register/START.md) | idea | untouched | no | [START](update-opal-docs-register/START.md) |
| [password-master-document](password-master-document/START.md) | idea | untouched | no | [START](password-master-document/START.md) |
| [interactive-assessments](interactive-assessments/START.md) | idea | tab-unproven | no | [START](interactive-assessments/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/START.md) | idea | built-untested | no | [START](employee-personal-page-my-profile-tab/START.md) |
| [inductions](inductions/START.md) | idea | **proven** | no | [START](inductions/START.md) |
| [clinical-resources](clinical-resources/START.md) | idea | **proven** | no | [START](clinical-resources/START.md) |
| [opa-mobile-companion](opa-mobile-companion/START.md) | idea | tab-unproven | no | [START](opa-mobile-companion/START.md) |

13 folders, 0 archived. History runs back to 2026-11-15 on this never-merged
branch. Last updated: 2026-12-12 — see `docs/qa/nightly/2026-12-12.md`.
