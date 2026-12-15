# Command Center — design

## Why

The planner is bringing the coworker's app (`C:\projects\DemandForecastPro`, page "Command Center",
`public/cycle.js` `ROUTES['']`) into ours. It is a one-page picture of the latest plan: where the cycle stands, how
much is being ordered and from whom, and what needs attention, before opening the full order plan. It is the first of
seven features being brought over (then: edit a submitted plan, Inventory health, Scenario lab, Audit trail, Forecast
intelligence, Data hub).

## Goals

- A **Command Center** page in the sidebar showing one plan at a glance, in the redesign's look (dark, light theme).
- Built only from data the app already has; every figure agrees with the plan page for the same plan.
- Charts drawn with **Recharts** (the planner's choice, 15 Dec 2026), so later pages (Inventory health, Scenario lab,
  Forecast intelligence) reuse the same chart setup.

## Non-goals

- **Not the start page** (planner's decision): the app still opens on New plan; Command Center is its own page.
- No tiles or charts for features not built yet: expiry at risk, transfers, statistical accuracy, the statistical
  baseline and its band, ABC × XYZ, the action feed. Each later feature adds its tile here when it lands.
- No money (MMK): the app has no prices. Everything is cartons.
- No backend or database change.

## Anti-goals

- A figure that disagrees with the plan page or the principal summary for the same plan.
- A tile linking to a page that doesn't exist.

## Approaches considered

1. Hand-made SVG chart pieces (no dependency, exact theme colours, more code).
2. **A chart library, Recharts (chosen by the planner).** Quicker charts; the app's first sizeable dependency; its
   colours are set from the redesign's CSS variables so both themes work.
3. No real charts (numbers and CSS bars only): least code, loses the donut and the line chart.

Data: computed in the browser from the plan (`GET /api/runs/{id}`) and its principal summary
(`GET /api/runs/{id}/suppliers`), like the plan page; no new endpoint.

## Which plan

The **latest plan** by default (`/center`); a plan can be chosen in a small plan picker at the top (the Plans list,
newest first), which puts it in the address (`/center?run=<id>`). With no plans at all: "No plans yet. Make one on
New plan." with a link.

## What the page shows (all in cartons, order plan mode)

**Top band.** Caption "Order cycle · Plan #<id>", title "<Month year of the plan date> planning cycle", the plan date.
A row of steps: the five input files (Sales Forecast, Actual Sales, PG, PDG, Stock in Transit — the file name under
each; a step is greyed when a plan has no such file), then "Calculated <date, time>", then "Submitted <date, time>" or
"Draft". On the right: **cartons to order** (sum of `plan_order_qty` > 0), "N SKU lines · N principals", and buttons
**Open order plan** and **New plan**.

**Four tiles** (each a link):
- **Runs out before SIT** — rows with `runs_out_on`; links to the plan page.
- **Blocked principals** — `blocked_suppliers` count, "holding not set"; links to Principal settings.
- **Average stock cover** — total available ÷ total average monthly sales × 30, in days, over rows with
  `avg_sales` > 0 (so big sellers weigh more); links to the plan page.
- **Zero forecast** — rows flagged `zero_forecast`; links to the plan page.

**Sales and forecast** (line chart). Per month, all SKUs together: the actual months (`actual_months`) as the actual
line, the forecast months used (`forecast_months`) as the planners' forecast line, from `demand_values`; the gap
between them marked as "today". Values that are invalid count as 0.

**Orders by principal** (horizontal bars). The top 9 principals by cartons in this plan's next orders; a click opens
the plan page filtered to that principal.

**Region split** (donut). Cartons to order in Yangon vs Mandalay, with the share in the middle. Hidden for plans
saved before the city split (no `city`).

**12-month order plan** (stacked bars). Cartons ordered per plan month from the principal summary's
`plan_monthly_order_qty`; the 5 largest principals each a colour, the rest as "Others". Hidden for plans without an
order plan.

Plans saved before a feature: each part with no data is left out (not shown empty).

## Look

The redesign's tokens (base.css): glass cards, gradient caption, cyan/violet/pink/amber series colours read from CSS
variables so the light theme works. Layout follows his: band full width, tiles in a row, then two columns, then
full-width 12-month bars; one column on a narrow screen.

## Calls made after the builder check (planner away; mine, open to change)

- **Links open the plan page filtered.** The plan page reads `?principal=<name>`, `?runout=1` and `?zero=1` once on
  load, sets its filters, and drops them from the address (as it does with `?row=`, keeping `?mode=`). The principal
  bars, the run-out tile and the zero-forecast tile use them; links go to `?mode=plan`.
- **Plans without an order plan** (saved before the weekly order cycle): the band and the four tiles still show; in
  place of the order figures and charts, a notice: "This plan was saved before order plans. Open it and recalculate to
  see its orders here." with an Open plan link. Such plans stay in the picker.
- **Tiles count SKUs, not rows**, to match the plan page's headline ("N SKUs run out before stock in transit") and the
  principal summary's zero-forecast count. The plan picker lists plans by id, newest first.
- The step-by-step build plan is kept short and in this document's place of a separate plan file, given the size.

## Left to the builder

Component split, Recharts component choices, exact sizes and spacing, tooltip wording, test names.
