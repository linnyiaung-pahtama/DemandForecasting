# Weekly Forecast Shape Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read an optional weekly forecast per region from the Sales Forecast file and use it to place each row's yearly demand (avg sales × 12) week by week in the order plan, the run-out flag, the 12-month tables and the drawer chart.

**Architecture:** A new `backend/app/weekly.py` holds the week rule (which days a forecast week covers), the shaping (`shaped_weeks`) and the per-day demand (`daily_demand`). The parser stores each region's weekly forecast on `CityInput.weekly`; `plan_all` turns it into `SkuResult.demand_weeks`, and every place that uses demand (`weekly_order_plan`, `sit_run_out`, `roll_forward` via `monthly_demand`) reads it through `daily_demand`. The frontend mirrors the per-day rule for the drawer chart and shows the new copy.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, openpyxl, pytest; React 19 + TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-weekly-forecast-shape-design.md`

## Global Constraints

- Avg sales, buffer, order-up-to, MOQ, order dates and the order cycle are unchanged.
- A row with no weekly forecast, all-zero weekly forecast, or no avg sales keeps today's flat demand (`demand_weeks` is None).
- Week rule: Sunday–Saturday blocks, week 1 holds the 1st; a one-day block at the start of a month joins the next block, a one-day block at the end joins the previous one (≤ 5 weeks). A week's demand goes on its Monday–Saturday days; a week with no Monday–Saturday day spreads over all its days.
- Shaping: shaped months = plan months whose weekly forecast is complete; F = total weekly forecast over the shaped months; each week gets `avg_sales × (number of shaped months) × week ÷ F`. Plan months without a complete weekly forecast stay flat (avg sales ÷ days in month per day).
- The share covers all days of month 1, including those before the plan date; days before the plan date are then skipped as today.
- Weekly headers: `<year> <Mon> IMS week <n>` (n 1–5) under a `YGN IMS` / `MDY IMS` label (same label finding as the regional monthly columns). Combined weekly headers (no region label) are ignored with no warning.
- Tolerance for "weeks don't add up to the month": 0.5 cartons; one warning per SKU and region, first month off, with the SAP code.
- Older runs (no `weekly` in their saved input, no `demand_weeks` in their result) load and recalculate exactly as before; every new field defaults to None / [].
- Backend tests: `.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider` from `backend` (PowerShell; the Bash tool hangs). Database tests need PostgreSQL running; when it is stopped, run the files that don't use the `client`/`db_conn` fixtures and say so.
- Frontend: `npm --prefix frontend run test`, `run build`, `run lint`.
- Don't commit or push unless the planner asks: pushing `main` deploys to AWS.

## Review Focus

1. **Plan date mid-month 1** (e.g. 12 Oct): the past days' share is dropped, not moved onto later weeks. Test: Task 3 `test_past_days_share_is_dropped`.
2. **A row with weekly forecast but no demand data** (avg sales None): no crash, flat (no orders), `demand_weeks` None. Test: Task 3 `test_no_avg_sales_is_flat`.
3. **Old saved run recalculated** (parsed input without `weekly`): same order plan as before. Test: Task 3 `test_run_without_weekly_is_unchanged`.
4. **Blank / text / negative week cells**: read as 0 with the usual warnings, shaping still works. Test: Task 2 `test_weekly_blank_and_negative_cells`.
5. **Weekly forecast for a SKU whose region row is not active** (nothing in that region): no row is created just because of a weekly forecast (rows are decided as today). Test: Task 3 `test_weekly_alone_does_not_create_a_region_row`.

---

### Task 1: The week rule

**Files:**
- Create: `backend/app/weekly.py`
- Test: `backend/tests/test_weekly.py`

**Interfaces:**
- Produces: `forecast_weeks(month: str) -> list[tuple[date, date]]` (inclusive start/end inside the month, in order; `month` is "YYYY-MM"); `demand_days(start: date, end: date) -> list[date]` (the Monday–Saturday days of the block, or all its days when it has none).

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_weekly.py`:

```python
from datetime import date as d
from app.weekly import demand_days, forecast_weeks

def test_weeks_run_sunday_to_saturday():
    assert forecast_weeks("2026-11") == [(d(2026,11,1), d(2026,11,7)), (d(2026,11,8), d(2026,11,14)),
        (d(2026,11,15), d(2026,11,21)), (d(2026,11,22), d(2026,11,28)), (d(2026,11,29), d(2026,11,30))]
    assert forecast_weeks("2026-10") == [(d(2026,10,1), d(2026,10,3)), (d(2026,10,4), d(2026,10,10)),
        (d(2026,10,11), d(2026,10,17)), (d(2026,10,18), d(2026,10,24)), (d(2026,10,25), d(2026,10,31))]

def test_one_day_start_joins_the_next_week():      # 1 May 2027 is a Saturday
    assert forecast_weeks("2027-05")[0] == (d(2027,5,1), d(2027,5,8)) and len(forecast_weeks("2027-05")) == 5

def test_one_day_end_joins_the_previous_week():    # 31 Jan 2027 and 28 Feb 2027 are Sundays
    assert forecast_weeks("2027-01")[-1] == (d(2027,1,24), d(2027,1,31)) and len(forecast_weeks("2027-01")) == 5
    assert forecast_weeks("2027-02") == [(d(2027,2,1), d(2027,2,6)), (d(2027,2,7), d(2027,2,13)),
        (d(2027,2,14), d(2027,2,20)), (d(2027,2,21), d(2027,2,28))]

def test_demand_days_skip_sundays():
    assert [len(demand_days(*w)) for w in forecast_weeks("2026-11")] == [6, 6, 6, 6, 1]
    assert demand_days(d(2026,11,29), d(2026,11,30)) == [d(2026,11,30)]
    assert demand_days(d(2026,11,1), d(2026,11,1)) == [d(2026,11,1)]   # a lone Sunday keeps its day
```

- [ ] **Step 2: Run them to see them fail**
Run: `.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider tests\test_weekly.py`
Expected: FAIL (`ModuleNotFoundError: app.weekly`).

- [ ] **Step 3: Implement `forecast_weeks` and `demand_days` in `backend/app/weekly.py`** following the week rule in Global Constraints.

- [ ] **Step 4: Run them to see them pass** (same command). Expected: 4 passed.

---

### Task 2: Read the weekly forecast

**Files:**
- Modify: `backend/app/models.py` (`CityInput`, `ParsedInput`)
- Modify: `backend/app/parsing.py` (weekly columns, warnings, ignore combined weekly headers)
- Modify: `backend/tests/helpers.py` (new helper)
- Test: `backend/tests/test_weekly_parsing.py`

**Interfaces:**
- Consumes: `forecast_weeks` (Task 1); `group_labels`, `label_city`, `CITY_NAME` (`app/cities.py`); `next_months` (`app/months.py`).
- Produces: `CityInput.weekly: dict[str, list[float]] | None = None` — "YYYY-MM" → one value per week that exists in that month (`len == len(forecast_weeks(month))`), only for plan months whose weekly forecast is complete; `ParsedInput.weekly_months: list[str] = []` — plan months with a complete weekly forecast in both regions, sorted; test helper `with_city_weekly(data: bytes, weeks: dict[str, dict[str, list[float | str | None]]]) -> bytes` — appends, per region key ("YGN"/"MDY"), a column group labelled "YGN IMS"/"MDY IMS" on the label row with headers `f"{year} {Mon} IMS week {n}"` (n = 1..len(values)) and gives every SKU row those values. Use it on a workbook already passed through `with_city_forecast`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_weekly_parsing.py`. Base workbook: `with_city_forecast(make_workbook([["1001","Honesty","X",12,0,6,14,10,0,0,5] + [10]*12]))` (so Yangon Oct = 10, Mandalay 0; plan months Oct 2026 – Sep 2027).

```python
def test_weekly_forecast_is_read_per_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3,6,6,6,4]}, "MDY": {"2026-10": [0,0,0,0,0]}}))
    c = p.skus[0].cities
    assert c["YGN"].weekly == {"2026-10": [3,6,6,6,4]} and c["MDY"].weekly == {"2026-10": [0,0,0,0,0]}
    assert p.weekly_months == ["2026-10"]

def test_no_weekly_columns_leaves_weekly_empty():
    p = parse_input(BASE)
    assert p.skus[0].cities["YGN"].weekly is None and p.weekly_months == []

def test_one_region_only_is_rejected():
    with pytest.raises(InputFileError, match="Yangon weekly forecast columns but no Mandalay weekly forecast"):
        parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3,6,6,6,4]}}))

def test_partial_month_is_left_out_with_a_warning():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3,6,6]}, "MDY": {"2026-10": [1,1,1]}}))
    assert p.skus[0].cities["YGN"].weekly is None
    assert "Yangon weekly forecast for Oct 2026 is missing week 4, week 5; demand in that month is spread evenly" \
        in [w.message for w in p.warnings]

def test_week_that_does_not_exist_is_ignored_with_a_warning():   # Feb 2027 has 4 weeks
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2027-02": [1,1,1,1,7]}, "MDY": {"2027-02": [0,0,0,0,0]}}))
    assert p.skus[0].cities["YGN"].weekly == {"2027-02": [1,1,1,1]}
    assert any(w.sap_code == "1001" and w.message == "week 5 does not exist in Feb 2027; ignored" for w in p.warnings)

def test_weeks_not_adding_up_to_the_month_warn_once_per_sku_and_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3,6,6,6,4], "2026-11": [1,1,1,1,1]},
                                            "MDY": {"2026-10": [0,0,0,0,0], "2026-11": [0,0,0,0,0]}}))
    msgs = [w.message for w in p.warnings if w.sap_code == "1001" and "adds up to" in w.message]
    assert msgs == ["Yangon weekly forecast for Oct 2026 adds up to 25; the monthly forecast is 10"]

def test_plan_months_without_weekly_get_one_warning_per_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3,6,6,6,4]}, "MDY": {"2026-10": [0,0,0,0,0]}}))
    m = [w.message for w in p.warnings if w.message.startswith("No Yangon weekly forecast for")]
    assert m == ["No Yangon weekly forecast for Nov 2026, Dec 2026, Jan 2027, Feb 2027, Mar 2027, Apr 2027, May 2027, "
                 "Jun 2027, Jul 2027, Aug 2027, Sep 2027; demand in those months is spread evenly"]

def test_combined_weekly_headers_are_ignored_without_a_warning():
    headers = DEFAULT_HEADERS + ["2026 Oct IMS week 1"]
    p = parse_input(with_city_forecast(make_workbook([["1001","Honesty","X",12,0,6,14,10,0,0,5] + [10]*12 + [4]],
                                                     headers=headers)))
    assert not [w for w in p.warnings if w.column == "2026 Oct IMS week 1"]

def test_weekly_blank_and_negative_cells():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, None, "n/a", -2, 4]}, "MDY": {"2026-10": [0]*5}}))
    assert p.skus[0].cities["YGN"].weekly == {"2026-10": [3, 0, 0, 0, 4]}
    assert {w.message for w in p.warnings if w.sap_code == "1001"} >= {"empty or non-numeric value treated as 0",
                                                                       "negative forecast treated as 0"}
```

- [ ] **Step 2: Run them to see them fail**
Run: `.\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider tests\test_weekly_parsing.py`
Expected: FAIL (`ImportError: with_city_weekly` / no `weekly` field).

- [ ] **Step 3: Add the model fields** (`CityInput.weekly`, `ParsedInput.weekly_months`) with the defaults in Interfaces.

- [ ] **Step 4: Implement in `backend/app/parsing.py`:**
  - `WEEK_RE = re.compile(r"^(\d{4}) ([a-z]+) ims week ([1-9])$")` on `_norm`'d headers; `_city_weekly_columns(rows_above, header) -> dict[str, list[tuple[str, int, int, str]]]` (city → (month, week no, column, "<label> <header>")), found with `group_labels` / `label_city` like `_city_forecast_columns`.
  - The combined-forecast loop skips headers matching `WEEK_RE` (no "header looks like a forecast column" warning).
  - Only plan months (`next_months(mtd_month, 12)`) are kept. One region with weekly columns and the other without → `InputFileError("The 'Data' sheet has {A} weekly forecast columns but no {B} weekly forecast columns (headers like '2026 Oct IMS week 1' under a '{B_LABEL} IMS' label).")`.
  - Per region and plan month: complete = every week `1..len(forecast_weeks(month))` has a column; a partial month → file-level warning (copy in the test), month left out. Plan months with no weekly columns at all (when the region has some) → the one file-level warning per region (copy in the test).
  - Per SKU: values read with the existing `num()` / negative handling; a column for a week beyond `len(forecast_weeks(month))` with a value other than 0 → per-SKU warning (copy in the test); the first complete month whose weeks differ from that region's monthly forecast by more than `CITY_TOTAL_TOLERANCE` → per-SKU warning `f"{CITY_NAME[city]} weekly forecast for {month_label(m)} adds up to {fmt}; the monthly forecast is {fmt}"` where `fmt` is `f"{x:,.0f}"`. A region's `weekly` is None when it has no complete month.
  - `ParsedInput.weekly_months` = plan months complete in both regions.

- [ ] **Step 5: Run them to see them pass**, then the whole parsing file:
Run: `... tests\test_weekly_parsing.py tests\test_parsing.py tests\test_cities.py` (test_cities needs the database; without it, the first two). Expected: all pass.

---

### Task 3: Shape the demand

**Files:**
- Modify: `backend/app/weekly.py` (add shaping and per-day demand)
- Modify: `backend/app/models.py` (`DemandWeek`, `SkuResult.demand_weeks`)
- Modify: `backend/app/holding.py` (`monthly_demand`, `weekly_order_plan`, `sit_run_out`, `plan_all`, `_city_sku`; remove `_daily_demand`)
- Test: `backend/tests/test_weekly.py` (add), `backend/tests/test_holding.py` (existing tests must still pass)

**Interfaces:**
- Consumes: `forecast_weeks`, `demand_days` (Task 1); `CityInput.weekly` (Task 2).
- Produces: `class DemandWeek(BaseModel): start: date; end: date; cartons: float`; `SkuResult.demand_weeks: list[DemandWeek] | None = None` (every week of every shaped month, zero weeks included, in date order); `shaped_weeks(weekly: dict[str, list[float]] | None, avg_sales: float | None, plan_months: list[str]) -> list[DemandWeek] | None`; `daily_demand(sku: SkuResult, months: list[str]) -> Callable[[date], float]` (a day in a shaped week → week cartons ÷ `len(demand_days)` if the day is one of them, else 0; any other day of a plan month → `avg_sales ÷ days in month`; outside the plan months → 0). `holding.monthly_demand(sku, months)` returns, per month, the sum of `daily_demand` over all its days.

- [ ] **Step 1: Write the failing tests** (add to `backend/tests/test_weekly.py`; build `SkuResult`s with `plan_sku` from `tests/test_holding.py`'s style, then set `demand_weeks`):

```python
def test_shares_follow_the_forecast():
    w = shaped_weeks({"2026-10": [3,6,6,6,4]}, 100.0, ["2026-10"])
    assert [round(x.cartons, 6) for x in w] == [12, 24, 24, 24, 16]
    assert (w[0].start, w[0].end) == (d(2026,10,1), d(2026,10,3))

def test_year_total_stays_avg_times_twelve():
    months = next_months("2026-10", 12)
    weekly = {m: [1.0] * len(forecast_weeks(m)) for m in months}
    weekly["2027-07"] = [5.0] * len(forecast_weeks("2027-07"))
    assert sum(x.cartons for x in shaped_weeks(weekly, 1000.0, months)) == pytest.approx(12000)

def test_unshaped_months_stay_flat_and_shaped_ones_share_the_rest():
    w = shaped_weeks({"2026-10": [10,0,0,0,10]}, 100.0, ["2026-10", "2026-11"])
    assert sum(x.cartons for x in w) == pytest.approx(100) and all(x.start.month == 10 for x in w)

def test_no_weekly_zero_weekly_or_no_avg_is_flat():
    assert shaped_weeks(None, 100.0, ["2026-10"]) is None
    assert shaped_weeks({"2026-10": [0]*5}, 100.0, ["2026-10"]) is None
    assert shaped_weeks({"2026-10": [1]*5}, None, ["2026-10"]) is None

def test_daily_demand_skips_sundays_and_is_flat_elsewhere():
    sku = _result(avg=100.0, demand_weeks=shaped_weeks({"2026-10": [3,6,6,6,4]}, 100.0, ["2026-10"]))
    daily = daily_demand(sku, ["2026-10", "2026-11"])
    assert daily(d(2026,10,1)) == pytest.approx(4) and daily(d(2026,10,4)) == 0      # Thu in week 1; a Sunday
    assert daily(d(2026,11,5)) == pytest.approx(100 / 30)
    assert monthly_demand(sku, ["2026-10"])["2026-10"] == pytest.approx(100)

def test_order_plan_month_demand_follows_weeks():
    weeks = shaped_weeks({"2026-10": [10,0,0,0,0], "2026-11": [10,0,0,0,10]}, 300.0, ["2026-10", "2026-11"])
    sku = _result(avg=300.0, holding=30, sellable=0, demand_weeks=weeks)
    plan = weekly_order_plan(sku, ["2026-10", "2026-11"], d(2026,10,1), 4)
    assert [round(m.demand, 6) for m in plan] == [200, 400]

def test_past_days_share_is_dropped():
    weeks = shaped_weeks({"2026-10": [10,0,0,0,10]}, 100.0, ["2026-10"])
    plan = weekly_order_plan(_result(avg=100.0, holding=30, demand_weeks=weeks), ["2026-10"], d(2026,10,12), 4)
    assert plan[0].demand == pytest.approx(50)

def test_sit_run_out_uses_shaped_demand():
    arrivals = [SitArrival(date=d(2026,10,26), cartons=50)]
    flat = _result(avg=300.0, holding=30, sellable=100, sit=50, sit_arrivals=arrivals)
    assert sit_run_out(flat, ["2026-10"], d(2026,10,1)) == (d(2026,10,11), d(2026,10,26))
    shaped = flat.model_copy(update={"demand_weeks": shaped_weeks({"2026-10": [0,0,0,0,10]}, 300.0, ["2026-10"])})
    assert sit_run_out(shaped, ["2026-10"], d(2026,10,1)) is None

def test_no_avg_sales_is_flat():
    assert shaped_weeks({"2026-10": [1]*5}, None, ["2026-10"]) is None   # and plan_all sets demand_weeks None
```

Plus, in the `plan_all` tests (parsed input built with `with_city_forecast` + `with_city_weekly`, actual sales from `make_sales_workbook`):
  - `test_plan_all_attaches_demand_weeks_per_region`: Yangon row has `demand_weeks` (Oct weeks), Mandalay row with all-zero weekly has `demand_weeks is None`.
  - `test_run_without_weekly_is_unchanged`: the same parsed input without `with_city_weekly` gives `demand_weeks is None` on every row and the order plan equal to a `plan_all` result computed before this change (compare to the existing expectations in `test_holding.py` / `test_cities.py`; no existing assertion changes).
  - `test_weekly_alone_does_not_create_a_region_row`: a SKU with only a Mandalay weekly forecast (no Mandalay sales, stock, SIT or monthly forecast) gets no Mandalay row.

`_result(...)` is a small helper in the test file building a `SkuResult` via `plan_sku` (settings as named) and setting `demand_weeks`.

- [ ] **Step 2: Run them to see them fail**
Run: `... tests\test_weekly.py`
Expected: FAIL (`ImportError: shaped_weeks`).

- [ ] **Step 3: Implement** `DemandWeek`, `SkuResult.demand_weeks`, `shaped_weeks`, `daily_demand` (Interfaces). In `holding.py`: `monthly_demand` sums `daily_demand` per month; `weekly_order_plan` uses `daily(day)` for each day's demand and for `used` (replacing `demand[month] / days`) and for `cover`; `sit_run_out` uses `daily_demand`; `_city_sku` copies `"weekly": c.weekly`; `plan_all` computes `plan_months` before the row loop and sets `result.demand_weeks = shaped_weeks(sku.weekly, result.avg_sales, plan_months)` for each row (`sku` = the row's input; a combined row of an older run has `weekly` None). Add `weekly: dict[str, list[float]] | None = None` to `SkuInput` so `_city_sku` can carry it.

- [ ] **Step 4: Run the tests to see them pass**, then every backend file that runs without the database:
Run: `... tests\test_weekly.py tests\test_weekly_parsing.py tests\test_holding.py tests\test_parsing.py tests\test_sit.py tests\test_stock.py tests\test_summary.py tests\test_months.py tests\test_sales.py tests\test_export.py`
Expected: all pass (the export test that needs the database excepted while PostgreSQL is stopped).

---

### Task 4: New plan reports the weekly forecast

**Files:**
- Modify: `backend/app/models.py` (`InspectResponse.weekly_months: list[str] = []`), `backend/app/main.py` (set it from `parsed.weekly_months`)
- Modify: `frontend/src/types.ts` (`InspectResponse.weekly_months: string[]`, `DemandWeek`, `SkuResult.demand_weeks?: DemandWeek[] | null`)
- Modify: `frontend/src/lib/newPlan.ts` (`slotFact('data', …)`)
- Test: `backend/tests/test_api.py` (database), `frontend/src/lib/newPlan.test.ts`

**Interfaces:**
- Consumes: `ParsedInput.weekly_months` (Task 2).
- Produces: `InspectResponse.weekly_months`; TS `interface DemandWeek { start: string; end: string; cartons: number }`.

- [ ] **Step 1: Write the failing tests.**
  - `newPlan.test.ts`: with `weekly_months` = the 12 months Oct 2026 – Sep 2027, `slotFact('data', info)` is `'Data sheet: 212 SKUs, 17 principals, forecast Oct 2026 – Dec 2026 · weekly forecast for Yangon and Mandalay, Oct 2026 – Sep 2027'`; with `weekly_months: []` it ends `' · no weekly forecast: demand is spread evenly'`.
  - `test_api.py`: `test_inspect_reports_weekly_months` — inspecting the standard files gives `weekly_months == []`; with a Data file passed through `with_city_weekly` for Oct 2026 it gives `["2026-10"]`.
- [ ] **Step 2: Run them to see them fail.** `npm --prefix frontend run test` → the slotFact test fails; the API test fails (or can't run while PostgreSQL is stopped: say so).
- [ ] **Step 3: Implement** the fields and the `slotFact` text (month range with the existing `monthRange`).
- [ ] **Step 4: Run them to see them pass.**

---

### Task 5: The drawer follows the shaped demand

**Files:**
- Modify: `frontend/src/lib/stockByWeek.ts` (`dailyDemand`)
- Modify: `frontend/src/lib/format.ts` (`orderExplanation`)
- Modify: `frontend/src/components/SkuDetail.tsx` (12-month note)
- Test: `frontend/src/lib/stockByWeek.test.ts`, `frontend/src/lib/format.test.ts`

**Interfaces:**
- Consumes: `SkuResult.demand_weeks` (Tasks 3–4).
- Produces: nothing new for other tasks.

- [ ] **Step 1: Write the failing tests.**
  - `stockByWeek.test.ts` `uses the weekly demand when the SKU has it`: a SKU (avg 300, holding 30, sellable 1000) with `demand_weeks` = the five Oct 2026 weeks, cartons `[0,0,0,0,300]` (week 5 = 25–31 Oct); `stockByWeek(sku, '2026-10-18', 'forecast', 2)` gives `weeks[0].weekDemand` 0 and `weeks[1].weekDemand` 300 (18–24 Oct, then 25–31 Oct), and `weeks[1].stock` 1000 (nothing used before 26 Oct: 25 Oct is a Sunday).
  - `format.test.ts`: `orderExplanation` for a SKU with `demand_weeks` includes `'Demand follows the weekly forecast: avg sales × 12 shared out by each week's forecast'`; one with `demand_weeks: null` and a 12-month plan includes `'Demand is spread evenly: avg sales each month'`.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.** `dailyDemand` mirrors the backend `daily_demand` (a day inside a `demand_weeks` entry → cartons ÷ its Monday–Saturday days, Sunday 0 unless the entry has no Monday–Saturday day; a day in a month that has any `demand_weeks` entry but falls in none cannot happen; a day in any other month → today's rule). The explanation line goes right after the buffer line. In `SkuDetail.tsx`, the note "Demand each month = avg sales (the average of the values above zero)." becomes "Demand follows the weekly forecast (avg sales × 12, shared out by each week's forecast)." when `sku.demand_weeks` is set, else stays.
- [ ] **Step 4: Run them to see them pass**, then `npm --prefix frontend run test`, `run build`, `run lint`.

---

### Task 6: README

**Files:**
- Modify: `README.md` (Sales Forecast file section: the weekly columns, optional, labels, warnings; order plan section: how demand is placed, the week rule, flat fallback)

- [ ] **Step 1: Update both sections** with the rules from Global Constraints, in the README's existing style.
- [ ] **Step 2: Final checks:** the full backend run (or the non-database files plus a note when PostgreSQL is stopped), `npm --prefix frontend run test`, `run build`, `run lint`. Expected: all pass.
