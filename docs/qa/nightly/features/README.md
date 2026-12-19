# Feature folders — index

One line per tracker idea. Rewritten nightly. See each `START.md` for the
starter prompt and each `STATUS.md` for the full evidence.

| Folder | Stage | Evidence label | Addressed this window | Start here |
|---|---|---|---|---|
| `portal-onboarding-workflow/` | idea | tab-unproven | no | [START.md](portal-onboarding-workflow/START.md) |
| `automated-reminders/` | idea | needs-refinement | no | [START.md](automated-reminders/START.md) |
| `professional-development/` | idea | **broken** | no | [START.md](professional-development/START.md) |
| `report-templates/` | idea | tab-unproven | no | [START.md](report-templates/START.md) |
| `portal-splose-outlook-integration-works/` | idea | tab-unproven | no | [START.md](portal-splose-outlook-integration-works/START.md) |
| `xero-integration-works/` | idea | tab-unproven | no | [START.md](xero-integration-works/START.md) |
| `update-opal-docs-register/` | idea | untouched | no | [START.md](update-opal-docs-register/START.md) |
| `password-master-document/` | idea | untouched | no | [START.md](password-master-document/START.md) |
| `interactive-assessments/` | idea | tab-unproven | no | [START.md](interactive-assessments/START.md) |
| `employee-personal-page-my-profile-tab/` | idea | built-untested | no | [START.md](employee-personal-page-my-profile-tab/START.md) |
| `inductions/` | idea | proven | no | [START.md](inductions/START.md) |
| `clinical-resources/` | idea | tab-unproven | no | [START.md](clinical-resources/START.md) |
| `opa-mobile-companion/` | idea | tab-unproven | no | [START.md](opa-mobile-companion/START.md) |

No feature was addressed in this window: 0 commits touched `backend/` or
`frontend/current/` since the last audit (2026-12-18) — `develop` is
unchanged, and has now read the same commit (`b8dbc2e`) for three audits
running (12-17, 12-18, 12-19).

One label changed tonight, and it is **not** a code change: **Professional
Development** moved from `built-untested` to `broken`. Re-running
`backend/tests/integration/readonly-and-hardening.itest.js` tonight — a
file last night's brief listed as passing — found one failing case (D-6/D-7
storage-failure handling on the PD-document upload path). This audit's own
best read is that the failure is specific to this sandbox running test
processes as `root` (which defeats the test's `chmod`-based write-failure
simulation), not a real product regression — but the rule here is to report
what was actually observed, not to suppress it on a theory. See
`professional-development/STATUS.md` for the full reasoning and the action
needed to confirm or clear it.

Two further corrections tonight, both reporting accuracy issues rather than
code or label changes: last night's brief claimed a `profile-routes.test.js`
unit test file existed and passed — no such file exists anywhere in this
checkout, on either night's commit. And last night's Xero integration count
(213 tests) appears to have folded in the separate billing/invoicing
engine's tests, contradicting that same brief's own statement that the
billing engine is "separate from this card." Tonight's `xero-integration-
works/STATUS.md` reports the correct, scoped count (53 tests) instead. See
`portal-onboarding-workflow/STATUS.md` and `xero-integration-works/
STATUS.md` for detail. No feature's evidence label changed because of
either correction.
