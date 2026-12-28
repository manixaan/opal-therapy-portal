# Nightly audit — feature folder index

One folder per tracker idea, rewritten nightly. `STATUS.md` is the evidence;
`START.md` is the starter prompt (replaced with a two-line confirmation once
a feature reaches `proven`).

| Folder | Tracker stage | Evidence label | Addressed since 2026-12-27 | START.md |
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

One label moved tonight (2026-12-28) from the last audit (2026-12-27): **Inductions**
`proven` → `tab-unproven` — see its STATUS.md "Classification note". No code regressed; this is a
stricter, more careful read of the same unchanged evidence (a skipped E2E spec was being counted
as "passing" on prior nights). **Opa Mobile Companion**'s `START.md` was rewritten from a starter
prompt back to a two-line `proven` confirmation (it had drifted to a starter prompt on a prior
night's copy despite being `proven`).

The whole `backend`/`frontend/current` tree has been unchanged since 2026-12-17 — the eleventh
consecutive audit to confirm this. Tonight is a Monday, so no weekly full-suite run; see
`../2026-12-28.md` for the brief.

Last rewritten: 2026-12-28.
