# Audit trail — design (short)

**Why:** brought over from the coworker's app (`lib/engine.js` `audit`, `public/intel.js` `ROUTES.audit`), fifth of
the features the planner asked to add ("add all", 15 Dec 2026). Built while the planner was away; the calls below
are mine, following the coworker's app, and open to change.

**What:** an `audit_log` table (at, action, detail, run id) written after each successful change, `GET /api/audit`
(newest first, the last 1,000), and a sidebar page listing it by day.

**Calls made**
- Logged: Plan calculated (plan date, rows, commits), Plan recalculated, Commits saved, Plan submitted, Submitted
  plan edited (orders changed), Plan deleted, Principal settings saved (values changed; nothing when nothing
  changed), POs created, PO quantities changed, PO <new status>, PO deleted. Same actions as his app, in this app's
  words ("plan", not "run").
- Not logged: things that change nothing (inspecting files, scenarios, exports).
- Written after the change, in its own transaction: if writing the line failed, the change would stand without
  its line. Accepted for a single-user tool.
- Myanmar time, like the rest of the app (his app shows UTC). Kept when a plan is deleted; never trimmed (his keeps
  1,000); the page reads the last 1,000.
- Settings lines count values changed; the existing settings change log keeps the details.
- No backfill: earlier changes (before this table) aren't listed.
