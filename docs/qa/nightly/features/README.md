# Nightly audit — feature folder index

One folder per tracker idea, rewritten nightly. `STATUS.md` is the evidence;
`START.md` is the starter prompt (replaced with a two-line confirmation once
a feature reaches `proven`).

| Folder | Tracker stage | Evidence label | Addressed since 2026-12-30 | START.md |
|---|---|---|---|---|
| [opa-mobile-companion](opa-mobile-companion/STATUS.md) | idea | **proven** | no | [start](opa-mobile-companion/START.md) |
| [clinical-resources](clinical-resources/STATUS.md) | idea | tab-unproven | no | [start](clinical-resources/START.md) |
| [inductions](inductions/STATUS.md) | idea | tab-unproven | no | [start](inductions/START.md) |
| [employee-personal-page-my-profile-tab](employee-personal-page-my-profile-tab/STATUS.md) | idea | **broken** | no | [start](employee-personal-page-my-profile-tab/START.md) |
| [interactive-assessments](interactive-assessments/STATUS.md) | idea | tab-unproven | no | [start](interactive-assessments/START.md) |
| [password-master-document](password-master-document/STATUS.md) | idea | untouched (not a coding task) | no | [start](password-master-document/START.md) |
| [update-opal-docs-register](update-opal-docs-register/STATUS.md) | idea | untouched (not a coding task) | no | [start](update-opal-docs-register/START.md) |
| [xero-integration-works](xero-integration-works/STATUS.md) | idea | built-untested | no | [start](xero-integration-works/START.md) |
| [portal-splose-outlook-integration-works](portal-splose-outlook-integration-works/STATUS.md) | idea | **broken** (↓ from tab-unproven tonight) | no | [start](portal-splose-outlook-integration-works/START.md) |
| [report-templates](report-templates/STATUS.md) | idea | tab-unproven | no | [start](report-templates/START.md) |
| [professional-development](professional-development/STATUS.md) | idea | tab-unproven | no | [start](professional-development/START.md) |
| [automated-reminders](automated-reminders/STATUS.md) | idea | needs-refinement (bundled card, split by task) | no | [start](automated-reminders/START.md) |
| [portal-onboarding-workflow](portal-onboarding-workflow/STATUS.md) | idea | **broken** | no | [start](portal-onboarding-workflow/START.md) |

**One label moved tonight:** Portal - Splose - Outlook | Integration Works goes from `tab-unproven`
to `broken`. The code didn't regress — `origin/develop` is still byte-identical to the commit every
audit has read since 2026-12-17. Direct re-verification tonight found that `backend/flight-routes.js`
and `backend/maps-routes.js` sit behind `requireAuth` only, with no role/permission check, so any
authenticated user (including `read_only`) can call them. This exact gap was in the tracker's own
cached `claude_update` text from an earlier night, but at least the last three audits (2026-12-28
through 2026-12-30) filed those two files under Opa Mobile Companion's "Supporting" list and never
individually re-checked their guards there, so the gap silently stopped being reported. See
`portal-splose-outlook-integration-works/STATUS.md` and `opa-mobile-companion/STATUS.md` for the
correction. Every other classification matches 2026-12-30 exactly, and every test command cited in
each `STATUS.md` above was re-run fresh tonight (not copied forward).

The whole `backend`/`frontend/current` tree has been unchanged since 2026-12-17 — no audit ran on
2026-12-31 (a gap in the schedule), so tonight is the next audit after 2026-12-30's, still reading
the same commit. Tonight is a Friday, so no weekly full-suite run (last ran 2026-12-27; next due
2027-01-03 per the Sunday-UTC rule). See `../2027-01-01.md` for the brief.

Last rewritten: 2027-01-01.
