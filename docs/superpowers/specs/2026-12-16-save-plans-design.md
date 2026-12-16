# Saving a plan — design (short)

**Why:** the planner asked (16 Dec 2026): "add save options for the plans. Only saved plans will be shown in History
Plans. They can submit after saving." The reason wasn't given; trial calculations piling up on Plans is the likely
one. The planner said "ok" to going ahead, so the calls below are mine and open to change.

**What:**
- A calculated plan starts as a working copy (`runs.saved_at` NULL). The plan header shows a "Not saved" chip and a
  **Save plan** button; `POST /api/runs/{id}/save` sets `saved_at` (Myanmar time) and writes "Plan saved" to the
  audit trail. Saving again changes nothing.
- `GET /api/runs` (Plans, and the plan picker on Command Center, Inventory health, Scenario lab and Forecast
  intelligence) lists saved plans only. A working copy still opens by its link.
- Submit and Create POs refuse a working copy (409 "Save plan … first"); the header hides Submit and greys out
  Create POs until it's saved.

**Calls made**
- Plans already stored count as saved (`saved_at = created_at`, set once when the column is added), so nothing
  disappears from Plans.
- Working copies older than a day are deleted when the next plan is calculated. They can't have POs, edits or a
  submission, so nothing else refers to them; their audit lines stay.
- Forecast accuracy scores saved plans only. A working copy's sales file still goes into the sales history: the
  sales are real whether or not the plan is kept.
- Recalculate, commits, Excel export and delete work as before on both.
- Not done: a warning when leaving an unsaved plan; naming plans on save.
