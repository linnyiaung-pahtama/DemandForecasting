# Forecast intelligence — design (short)

**Why:** brought over from the coworker's app (`public/intel.js` `ROUTES.intel`, `lib/forecast.js`,
`lib/analytics.js` `accuracy`), sixth of the features the planner asked to add ("add all", 15 Dec 2026). Built while
the planner was away; the calls below are mine, following the coworker's app, and open to change.

**What:**
- `sales_history` table (SAP code, region, month, cartons), filled from each new plan's sales file and, once, from
  the saved plans when the server starts with an empty history (`app/intelligence.py`, `Repository.gather_history`).
- `app/forecast.py`: his six models, parameter grids, holdout (1–3 months) and scoring, ported to Python.
- `GET /api/accuracy`, `GET /api/runs/{id}/baseline`, `GET /api/history`; a sidebar page with a plan picker.

**Calls made**
- One plan per MTD month is scored (the submitted one, else the latest); his app scores every run, which counts a
  month's forecast again for each plan made again.
- A forecast is scored from the plan's MTD month on (lag 0 = that month), against complete months only.
- The baseline uses the plan as submitted (`version=original` inputs; edits change orders, not forecasts) and the
  history before the plan's MTD month, at most 24 months, at least 6. It compares the plan's first 3 forecast
  months.
- A month counts as covered when any SKU has sales in it (kept apart for region-split and combined plans). In a
  covered month, a SKU with no figure sold nothing: its forecast is scored against 0. Months no plan or import
  covered are unknown: they aren't scored, and the baseline uses only the latest unbroken run of covered months.
  (Fixed after review: first version skipped zero-sale months, which flattered accuracy, and filled gaps with 0.)
- Volume-weighted statistical accuracy weights each row by its last 12 months of sales.
- Left out from his page: MMK values and ABC-XYZ segments (no prices yet), forecast-model override, anomalies and
  prediction intervals (not shown on his page either).
- Importing a longer sales export (24 months) belongs to the Data hub, next.
