/opal-feature

**Idea**

Interactive Assessments

**Why**

(not yet written in the tracker)

**Who uses it**

(not yet written in the tracker)

**What they see**

(not yet written in the tracker)

**What should happen**

(not yet written in the tracker)

**Outcome**

(not yet written in the tracker)

**Decisions**

(none recorded in the tracker)

**Where it lives today**

`backend/whodas-routes.js` + `whodas/`, `backend/assessments-routes.js`
(generic catalogue/history/share framework, only WHODAS wired in),
`frontend/current/whodas.js` / `assessment.js`. Guarded, tested — see
STATUS.md. **Check `ENABLE_WHODAS_ASSESSMENT` is actually turned on**
before testing — it defaults to `false`.

**Start here**

Run a WHODAS assessment through a real browser session for a test
client, first confirming `ENABLE_WHODAS_ASSESSMENT=true` in whatever
environment you test against — otherwise the feature will appear
missing even though the code is there. Log the result per the tracker's
own next_action. The catalogue/history framework (`assessments-routes.js`)
is generic and ready for a second instrument whenever one is built.

**Done means**

A logged browser walkthrough of a completed WHODAS assessment, with
`whodas.itest.js` / `assessments.itest.js` staying green. Evidence label
should then move from `tab-unproven` to `proven`.

Tracker: f0210ee7-ed35-4228-a28c-d5d4c83da371
