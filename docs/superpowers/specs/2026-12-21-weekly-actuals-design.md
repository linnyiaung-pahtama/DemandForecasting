# Weekly actual sales in saved plans — design

## Intent

A plan is made once, but the weeks it covers keep happening. The planner wants to keep a plan current through
its months by typing what each SKU **really sold** in a week that has passed, and to see what that does to the
orders still ahead — without making a new plan and without losing what was submitted.

Example: a plan made 1 December forecasts 55 ctn for SKU 3102111001 in Yangon in December W1 (1–7 Dec). On 8 December
the planner types 38. W1's stock now runs down by 38, so 17 ctn more are carried into W2, and the orders on later
order dates come out smaller.

## Goals

- Type a week's actual sales for one SKU in one region (Yangon / Mandalay) in a saved or submitted plan.
- The SKU's stock from that week on follows the actual instead of the forecast, and its **later orders are worked
  out again**.
- **Submitted plans keep their submitted orders**; the recalculated quantity is shown beside each one
  ("Submitted 110 → now 96"). Purchase orders keep using the submitted quantity (or the planner's own order edit)
  until the planner takes the new quantity.
- Plans saved but not submitted have no submitted record: their later orders simply change.
- Clearing an actual brings back the forecast for that week.
- Every actual typed, changed or cleared is in the audit trail.

## Non-goals

- No upload of weekly sales (typing only, as chosen). A file can come later.
- Average sales, the buffer, the 3 actual months and the SKU settings do not change. Actuals replace a week's
  *forecast demand* only.
- No actuals in the order demand forecast mode (it has no stock figures), nor in the Months view.
- No actuals for weeks that have not started yet.

## Anti-goals

- Typing one number must not move anything it doesn't affect: other SKUs, other regions, earlier orders and
  everything else in the plan stay exactly as they were (no recalculation with today's settings or warehouse list).
- A submitted plan's record must never be overwritten.

## Approaches considered

1. **Actuals kept beside the plan, the SKU's order plan worked out again from them** — chosen. Actuals are stored
   apart (plan, SKU, region, week), like order edits. The order plan is rebuilt from the row's saved figures
   (`holding.weekly_order_plan` works from a `SkuResult`), with each actual week's days using the actual. Only that
   row changes; the submitted plan stays whole.
2. Write the actuals into the plan's inputs and recalculate the whole plan (like replacing a file). Reuses code, but
   reruns everything with today's settings and warehouse list, and would overwrite submitted orders.
3. A new plan per update. Keeps the old plan as it was, but fills Plans with near-copies and leaves POs and order
   edits behind on the old one.

## How it works

### What an actual is

- One number of cartons (0 or more, up to 2 decimals) for one plan row (SAP code + region) and one week of the
  month (W1 = 1–7, W2 = 8–14, W3 = 15–21, W4 = 22–28, W5 = 29 to month end; `weeks.month_weeks`), keyed by the
  week's first day.
- Allowed for weeks inside the plan's months whose first day is on or before today (Myanmar time), and not before
  the plan date's week. A week that has started but not ended may take an actual (sales so far).
- **An actual can't be more than the stock the plan has for that week** (decided by the planner): the week's
  opening stock plus everything that lands in it (SIT, commits, orders), in the updated plan with the earlier weeks'
  actuals applied. A larger number is refused, in the cell and by the server: "Only 20 ctn were in stock in Dec W1."
  So stock never goes below 0 because of an actual. If an earlier week's actual is later raised so that a later
  week's actual no longer fits, the change to the earlier week is refused with a message naming the later week.
- A plan's week that starts before the plan date (the plan date falls mid-week): the actual covers only the days
  from the plan date, as the plan does.

### Recalculation of one row

- The row's day-by-day demand (`weekly.daily_demand`) is replaced on each actual week's days: the actual spread
  over the week's demand days (`weekly.demand_days`: no Sundays, unless the week is all Sunday), counting only days
  on or after the plan date.
- **Fixed orders**: every order dated on or before the end of the **last week that has an actual** keeps its
  quantity (as submitted, or the planner's order edit). Orders after it are worked out again with the same rule as
  today (buffer + cover − counted, raised to MOQ), from the stock the actuals leave.
- An order after that point that the planner edited by hand keeps the planner's quantity; the orders after it are
  worked out from it.
- Cover for later orders stays forecast (it looks ahead), so it is unchanged unless its window includes an actual
  week — then that week's days count the actual.
- SIT arrivals and commits land as they do now.
- Rows without orders (holding not set, blocked) can still take actuals; their stock figures follow them.

### Submitted vs saved plans

- **Submitted**: the plan as submitted is never changed. The "updated order plan" (today: submitted + order edits)
  becomes submitted + order edits + actuals. Each order whose recalculated quantity differs from the submitted one
  shows both. POs are made from the submitted quantity, or the planner's order edit where there is one — not from a
  recalculated quantity. A **"Use new quantity"** action on such an order turns it into an order edit at that
  quantity (so a PO uses it), and is logged as an order edit.
- **Saved, not submitted**: actuals are kept the same way, and the plan shows the recalculated orders directly (no
  "submitted" figure). Recalculating the plan, replacing a file or changing commits keeps the actuals and applies
  them to the result. Submitting a plan with actuals submits the orders as shown.
- Drafts (not saved) don't take actuals: save the plan first (the same rule as order commits today).
- *(Builder's call)* **Submitting a saved plan that has actuals** stores the plan as shown, with the actuals applied,
  as the submitted record — submitting is when that record is made, so this is the one time the stored result is
  written with actuals in it. The actuals stay on the plan and stay editable; later changes compare against that
  submitted record.
- *(Builder's call)* **Recalculating a saved plan** (new settings, a replaced file, changed commits): the orders up
  to the last actual week are the newly calculated ones (a saved plan has no record to keep), then the actuals are
  applied as above. An actual whose row or week no longer exists in the recalculated plan is deleted, with an audit
  line naming it.
- *(Builder's call)* **Order edits on rows without actuals** behave as today (only that order changes). On a row with
  actuals, the orders after the last actual week are worked out again, and an edited order among them keeps the
  planner's quantity, with the orders after it worked out from it.
- *(Builder's call)* Older plans with one row per SKU and no region don't take actuals.

### Where the planner types

- Plan page, order plan mode, **Weeks** view, **Detail** on: the ledger's **Sold** row. Each cell of a week that can
  take an actual is editable; typing a number and pressing Enter (or leaving the cell) saves it; clearing it
  removes the actual. An actual week's Sold cell is marked as actual (e.g. a small "actual" tag and different
  shade); forecast weeks look as now.
- When both regions are combined in one row, the Sold cell opens a small form with a Yangon and a Mandalay field,
  since actuals are kept per region.
- The SKU detail shows the row's actuals by week with the forecast they replaced, and each started week can be typed
  there too. *(Builder's call)* This is the place for rows whose ledger isn't drawn (holding not set, blocked).
- Errors (not a number, negative, a week not allowed) show in the cell and nothing is saved.

```
            Dec W1      Dec W2      Dec W3
Opening     120         65          ...
Order       0           96 (110)    ...
SIT         ...
Sold        [38] actual [ 55 ]      55        <- W1, W2 editable (started); W3 not yet
Closing     82          ...
```

### Audit trail

- "Actual sales entered": `Plan 261201…· 3102111001 Yangon · Dec W1: 38 ctn (forecast 55)`; changed: `… 38 → 40`;
  cleared: `… cleared (forecast 55)`.

### Export

- The export of a plan with actuals uses the updated order plan, as it does for order edits, and the SKU plan
  sheets' Sold figures for actual weeks are the actuals.

## Constraints

- Saved plans' stored results are not rewritten; actuals are stored in their own table and applied when the plan is
  read, like order edits.
- Same stack and patterns as the rest of the app (FastAPI + PostgreSQL, React + TypeScript); tests first.
- Push only when asked.

## Left to the builder

- Table and endpoint names and shapes; the exact look of the actual tag and the combined-region form, following the
  existing ledger styles.
- How order edits and actuals combine in code, as long as the rules above hold.
- Whether the SKU detail's actuals list is a tab or a section.
