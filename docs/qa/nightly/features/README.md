# Nightly audit — feature folder index

One row per tracker idea. "Addressed" means a commit landed on `develop`
since the *previous* audit and touched the feature's located files; it is
not the same as the evidence label. Rewritten nightly; never delete a row.

Tonight's (2026-12-14) real change window was again **zero commits** —
`develop` is still at the same commit (`5bcac10`) audited on every night
back to 2026-12-10, so every row below is an independent re-verification of
largely unchanged code, not a review of new work. This session's own
scheduled-task bootstrap hit the same recurring bug documented in prior
nights' briefs (a fresh `origin/develop` checkout cannot see this
never-merged branch's history) — caught and corrected before the final
commit, same as every night since 2026-12-10; see
`docs/qa/nightly/2026-12-14.md` §7 for what happened and the still-unapplied
fix. One evidence label changed from last night: **Clinical resources moved
from `proven` to `tab-unproven`** — its only browser-QA record predates and
never exercised October's privacy-upload rework. The other 12 are unchanged
from 2026-12-13.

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
| [clinical-resources](clinical-resources/START.md) | idea | tab-unproven (was proven) | no | [START](clinical-resources/START.md) |
| [opa-mobile-companion](opa-mobile-companion/START.md) | idea | tab-unproven | no | [START](opa-mobile-companion/START.md) |

13 folders, 0 archived. History runs back to 2026-11-15 on this never-merged
branch. Last updated: 2026-12-14 — see `docs/qa/nightly/2026-12-14.md`.
