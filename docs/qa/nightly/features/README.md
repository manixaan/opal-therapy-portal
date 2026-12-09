# Nightly audit — feature folder index

One row per tracker idea. "Addressed" = the real window `df80f88..dbcedb8`
(2026-12-07 → 2026-12-08, 2 commits since the last audit) touched its
located files — see each STATUS.md, and the 2026-12-08 daily brief's §1/§7
for why the window is computed from `origin/claude/nightly-audit`'s own
history rather than from a fresh `develop`-based checkout's
`docs/qa/nightly/` (which never has a dated brief, since this branch's PRs
are never merged). Every label below was independently re-verified
2026-12-08 (fresh guard reads + fresh test runs against commit `dbcedb8`);
all 13 are unchanged from 2026-12-07 — one feature (Portal-Splose-Outlook)
had one new, unrelated-but-guarded commit land in a shared file this
window, re-verified with no regression and no label change.

| Folder | Tracker stage | Evidence label | Addressed this window | START.md |
|---|---|---|---|---|
| [xero-integration-works](xero-integration-works/STATUS.md) | idea | tab-unproven | no | [START](xero-integration-works/START.md) |
| [update-opal-docs-register](update-opal-docs-register/STATUS.md) | idea | untouched | no | [START](update-opal-docs-register/START.md) |
| [report-templates](report-templates/STATUS.md) | idea | tab-unproven | no | [START](report-templates/START.md) |
| [password-master-document](password-master-document/STATUS.md) | idea | untouched | no | [START](password-master-document/START.md) |
| [interactive-assessments](interactive-assessments/STATUS.md) | idea | tab-unproven | no | [START](interactive-assessments/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/STATUS.md) | idea | built-untested | no | [START](employee-personal-page-my-profile-tab/START.md) |
| [professional-development](professional-development/STATUS.md) | idea | needs-refinement (two distinct subsystems — see STATUS.md) | no | [START](professional-development/START.md) |
| [inductions](inductions/STATUS.md) | idea | proven | no | [START](inductions/START.md) |
| [clinical-resources](clinical-resources/STATUS.md) | idea | proven (stale browser check) | no | [START](clinical-resources/START.md) |
| [portal-onboarding-workflow](portal-onboarding-workflow/STATUS.md) | idea | tab-unproven (Stage 1) / needs-refinement (Stage 2) / built-untested (Stage 3) | no | [START](portal-onboarding-workflow/START.md) |
| [automated-reminders](automated-reminders/STATUS.md) | idea | needs-refinement (Snapshot) / untouched (Appt Reminders) | no | [START](automated-reminders/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/STATUS.md) | idea | tab-unproven | **partially** (one new, unrelated, correctly-guarded calendar-categorise endpoint added to a shared file — not Splose/Outlook sync logic) | [START](portal-splose-outlook-integration-works/START.md) |
| [opa-mobile-companion](opa-mobile-companion/STATUS.md) | idea | tab-unproven | no | [START](opa-mobile-companion/START.md) |

**Never delete a folder.** Each STATUS.md is rewritten nightly; START.md
is replaced with a two-line "proven" note once a feature reaches that
label.
