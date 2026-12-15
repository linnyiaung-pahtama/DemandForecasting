# Scenario lab — design (short)

**Why:** brought over from the coworker's app (`public/intel.js` `ROUTES.scenario`, `lib/engine.js` `scenario`),
fourth of the features the planner asked to add ("add all", 15 Dec 2026). Built while the planner was away; the
calls below are mine, following the coworker's app, and open to change.

**What:** `GET /api/runs/{id}/scenario?demand_pct&holding_pct&cycle_weeks&apply_moq&default_holding_days` runs
`plan_all` twice on the saved plan's inputs and its own `settings_used`: once as they are, once changed
(`backend/app/scenario.py`). Nothing is saved. A sidebar page shows both.

**Calls made**
- Same levers, ranges and presets as the coworker's app. Demand scales the monthly and weekly forecast (each city's
  and the SKU's) and the actual sales the average is taken from (his `scale_actuals=1`, always on here).
  Holding scales each principal's holding days, rounded to whole days.
- The plan's own settings (`settings_used`), not today's Principal settings: the scenario is about that plan.
- The "plan" column is worked out again too, rather than read from the saved result, so a plan saved by an older
  version of the app still compares like with like (the saved figures can differ slightly; seen on plan
  261208150609: 1 run-out saved, 2 worked out now).
- Figures from the order plan (next orders = this month's PO, as on the Command Center), in cartons; his MMK values
  are left out (no prices in this app). Edits on a submitted plan aren't part of either column.
- The page asks again 300 ms after the last change and keeps the last answer on screen meanwhile; an answer takes
  about 5 s on a 212-SKU plan (two full calculations).

**Approaches considered:** recalculate on the server (as his app) vs in the browser. The server was chosen: the
calculation lives in Python and the inputs aren't sent to the browser.
