# Weekly forecast shapes the demand: design

Date: 2026-12-01. Builds on the region split (`2026-11-11-city-split-design.md`), the weekly order cycle
(`2026-11-05-weekly-order-cycle-design.md`) and stock in transit (`2026-11-10-stock-in-transit-design.md`).
Everything not mentioned here stays as built.

## Why

The planners now produce a weekly sales forecast per region (Yangon, Mandalay) for the 12 plan months. Today the
app ignores the shape of the forecast: every one of the 12 plan months uses the same demand (avg sales), spread
evenly over every calendar day. So a quiet April (Thingyan), a busy July, short weeks and holiday weeks don't change
any order. The planner wants the weekly forecast to decide **when** the demand happens, while the level of demand
still comes from actual sales and the forecast together, as today.

## Goals

- Read an optional weekly forecast per region from the Sales Forecast file.
- Use it to place the year's demand week by week ("option C", chosen by the planner):
  - **How much** is sold over the 12 plan months stays as today: **avg sales × 12** per row (SKU + region).
    Avg sales, buffer and order-up-to are worked out exactly as today.
  - **When** it is sold follows the weekly forecast: each week gets
    `avg sales × 12 × (that week's forecast ÷ the row's total weekly forecast over the 12 plan months)`.
- The order plan, the "runs out before SIT" flag, the 12-month tables (both plan modes) and the SKU drawer's stock
  by week chart all use the shaped demand.
- A row whose weekly forecast is all zero or missing keeps today's flat demand, so it still gets orders.

## Non-goals

- No change to avg sales, buffer, order-up-to, MOQ, order dates or the order cycle.
- No weekly columns in the plan table or the Excel export beyond what the shaped demand already changes (the
  monthly demand figures). Showing the weekly demand itself is a later option.
- No reading of the weekly forecast from the Stock in Transit file or any sheet other than `Data`.
- No use of the combined (no region label) weekly columns: they are ignored, like the combined monthly forecast is
  only checked.

## Anti-goals

- A SKU getting no orders because its weekly forecast is missing or zero.
- Total demand over the year moving away from avg sales × 12 (that would change the order level, which the planner
  did not ask for).
- Runs saved before this change giving different numbers when opened (they only change when recalculated).

## The input

Planners put the weekly forecast in the Sales Forecast file's `Data` sheet, next to the regional monthly forecast,
the same way they moved the regional monthly forecast there (header text as in their weekly file):

- Headers `2026 Oct IMS week 1` … `2027 Sep IMS week 5` (year, month, `IMS week`, 1–5), under a `YGN IMS` label
  for Yangon and an `MDY IMS` label for Mandalay in the rows above the header row, exactly as the regional
  monthly columns are found today (`group_labels` / `label_city` in `backend/app/cities.py`).
- Values in cartons. Blank or non-numeric = 0 with a warning, negative = 0 with a warning (as for the monthly
  forecast).
- **Optional.** Without weekly columns everything works as today. One region with weekly columns and the other
  without is rejected, like the monthly region columns.
- The regional **monthly** columns are optional when the file has the weekly ones (changed 7 Dec 2026, the planner
  wants to upload the weekly forecast alone). Without them, each region's month forecast is the sum of its weeks,
  for a plan month whose every week has a column; any other month has no forecast (a partial month and the months
  without weeks each get a file-level warning saying so). Avg sales still uses the 3 forecast months: a missing one
  is "counted as missing" with a warning, as for a missing month column, and a region with none of the 3 is
  rejected. With the monthly columns present, everything is as before.
- If a month's weeks don't add up to that region's monthly forecast (more than 0.5 cartons apart), a per-SKU
  warning, like the combined-forecast check: **my call (builder check):** one warning per SKU and region, naming the
  first month that is off ("Yangon weekly forecast for Nov 2026 adds up to 1,180; the monthly forecast is 1,200"),
  with the SKU's SAP code, so a file can't produce more than SKUs × 2 such warnings. Same 0.5-carton tolerance.
- Weekly columns for months outside the 12 plan months are ignored. A plan month with no weekly columns at all
  is flat (see below), with one file-level warning naming the months.
- Combined weekly columns (no region label) are ignored **without** a warning; today they produce one "header looks
  like a forecast column" warning each, which this change removes.

## Which days a forecast week covers

The planner's file numbers weeks inside each month. From the working-day counts in the 1 Dec file, the weeks are
**Sunday to Saturday**, week 1 holding the 1st, cut at the month's ends, with one exception seen: May 2027 starts
on a Saturday and that single day is part of week 1. Builder's rule (**my call, to be confirmed by the planner**):

- Split the month into Sunday-to-Saturday blocks.
- A block of just one day at the start of the month joins the next block; a block of one day at the end joins the
  previous one. This gives at most 5 weeks, matching the file's 5 columns per month, and fits every month of the
  1 Dec file.
- A week's demand is spread evenly over its **Monday to Saturday** days (Sundays get 0, as the file gives Sundays no
  working days). A week with no Monday–Saturday day in the month spreads over its days.
- A `week n` column whose week does not exist in that month (e.g. Feb 2027 week 5) must be 0; a non-zero value is
  ignored with a warning.

## How demand is worked out (per row = SKU + region)

1. Avg sales as today (3 actual + 3 forecast months, values above zero).
2. If the row has weekly forecasts with a total above 0 over the 12 plan months:
   - year demand = avg sales × 12;
   - each forecast week's demand = year demand × week forecast ÷ total weekly forecast over the plan months;
   - each day's demand = its week's demand ÷ the week's Monday–Saturday days in that month (rule above);
   - a plan month with no weekly forecast columns uses avg sales spread over its days, and the shaped weeks share
     avg sales × (12 − number of such months) instead of × 12.
3. Otherwise (no weekly forecast, or all zero): today's flat demand, avg sales spread evenly over each month's days.
4. A month's demand (12-month tables, `MonthPlan.demand`) = the sum of its days' demand. Month 1 still counts only
   the days from the plan date.
   - **My call (builder check):** the year demand is shared over **all** weeks of the 12 plan months, including
     the days of month 1 before the plan date, and those days are then skipped, as today. So each future week
     gets exactly its forecast share of avg sales × 12; a busy or quiet stretch already past does not push its
     demand onto the weeks still to come. (Today, flat demand also drops month 1's days before the plan date.)
   - **My call:** a plan month that has some but not all of its week columns is treated like a month with none
     (flat, avg sales over its days) with one file-level warning naming the region and month; missing weeks are
     never read as 0.
5. The order plan (`weekly_order_plan`), its "cover until the next order" check, `sit_run_out` and the demand
   forecast mode (`roll_forward` via `monthly_demand`) all take demand from this one per-day function, replacing
   today's `_daily_demand` / `monthly_demand` (`backend/app/holding.py`).

Example (one row): avg sales 1,000 a month, so 12,000 for the year. The weekly forecast adds up to 12,600 over the
year; a July week forecast at 400 gets 12,000 × 400 ÷ 12,600 = 381 cartons; the Thingyan week forecast at 0 gets 0.

Older runs (no weekly forecast in their saved input) keep flat demand, also when recalculated.

## What the planner sees

- **New plan:** the Sales Forecast row says whether weekly forecasts were found ("weekly forecast for Yangon and
  Mandalay, Oct 2026 – Sep 2027" or "no weekly forecast: demand is spread evenly"), plus the warnings above.
- **SKU drawer:** the 12-month table's Demand column varies by month; the Arithmetic tab says how demand is
  placed ("Demand follows the weekly forecast: avg sales × 12 shared out by each week's forecast" or "spread
  evenly"); the stock-by-week chart uses the shaped demand (the backend sends the per-week demand it used, so the
  frontend does not re-derive it).
- **Order plan table and Excel export:** order quantities and monthly demand reflect the shape; no new columns.
- README: the Sales Forecast file section and the order plan section describe the weekly columns and the rule.

## Constraints

- Backend Python / FastAPI / Pydantic, PostgreSQL storage of runs as JSON (no schema change expected: the weekly
  forecast lives in the saved parsed input; new fields default to None so older runs load).
- Frontend React + TypeScript; keep the redesign's styles.
- TDD for every rule above; existing tests keep passing.

## Approaches considered

- **A. Use the weekly forecast numbers as the demand.** Follows the forecast exactly, but drops actual sales from
  the demand and gives no orders to zero-forecast rows. Not chosen.
- **B. Keep each month at avg sales, use the weeks only inside the month.** Smallest change, but busy and quiet
  months still look the same. Not chosen.
- **C. Year total from avg sales, shape from the weekly forecast.** Chosen by the planner (1 Dec 2026): actual sales
  keep the level, the forecast decides the timing.

## Left to the builder

- Data shapes (how the weekly forecast is stored on `SkuInput` / `CityInput`, how the per-week demand is sent to
  the frontend), names, and file layout, following the project's patterns.
- Exact warning wording, within the meanings above.
