# Weekly Actual Sales Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Type a week's actual sales for a SKU and region in a saved or submitted plan; that row's stock follows the
actual and its later orders are worked out again, with submitted orders kept on record.

**Architecture:** Actuals live in their own table, like order edits, and are laid on the stored result when a plan
is read (`updated_plan`). A row with actuals has its order plan rebuilt by `holding.weekly_order_plan` with a demand
override and the orders up to the last actual week held fixed. The browser's stock walk (`stockByWeek.ts`) and a
Python mirror of it count each actual on its week's last day, so Sold shows exactly what was typed and the stock cap
matches the stock on screen.

**Tech Stack:** FastAPI, pydantic, psycopg/PostgreSQL; React 19 + TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-weekly-actuals-design.md`

## Global Constraints

- Weeks of the month: W1 = 1–7, W2 = 8–14, W3 = 15–21, W4 = 22–28, W5 = 29 to month end (`app.weeks.month_weeks`).
  A week is named "Dec W1" (month abbreviation + W + its number).
- An actual: cartons ≥ 0 with at most 2 decimals, per plan row (SAP code + region YGN/MDY) and week (keyed by the
  week's first day). Only for weeks inside `plan_months` that end on or after the plan date and start on or before
  today (`now_myanmar().date()`). Rows with `city is None` (older plans) take none.
- Saved plans (`saved_at` set) and submitted plans only; a working copy gets 409 "Save plan {id} first, then enter
  actual sales in it."
- **Cap (planner's decision):** an actual can't be more than the stock on screen for that week (opening + everything
  landing in it, earlier actuals applied). Message: "{SAP} {Yangon|Mandalay}: only {n} ctn were in stock in Dec W1."
- Submitted orders are never overwritten; POs use the submitted quantity or the planner's order edit, never a
  recalculated one.
- Average sales, buffer, the 3 actual months and SKU settings never change because of an actual.
- Ruling made in this plan: each actual counts on its **week's last day** (spec said "spread over the week's demand
  days"); closing stock and later orders are the same either way, and Sold then always equals the typed number.
- Never touch the real DB in tests (throwaway schemas); don't run Prettier; push only when asked.

## Review Focus

1. A plan date in the middle of a week (e.g. plan date 3 Dec, Dec W1 = 1–7): the week can take an actual, its
   forecast counts only 3–7 Dec, and the cap starts from sellable on the plan date. → Task 1 test.
2. Combined-region row: typing Yangon and Mandalay saves both in one request, all or nothing. → Task 4 test.
3. Clearing the last actual of a row brings back exactly the stored orders (no drift from rebuilding). → Task 1 test.
4. Raising an earlier week so a later week's actual no longer fits is refused, naming the later week. → Task 1 test.
5. A submitted plan with actuals: POs still use the submitted quantity until "Use new quantity". → Task 2 test.

---

### Task 1: Actuals applied to a plan (backend core)

**Files:**
- Create: `backend/app/actuals.py`
- Modify: `backend/app/models.py` (new models, two new fields), `backend/app/holding.py:146-192`
- Modify: `backend/app/edits.py` (move the row/count refresh at lines 109-122 into helpers both modules use)
- Test: `backend/tests/test_actuals.py`

**Interfaces:**
- Produces (models.py):
  - `class WeekActual(BaseModel): sap_code: str; city: str | None; week: date; cartons: float` — `week` is the week's
    first day once checked.
  - `class ActualWeek(BaseModel): start: date; end: date; cartons: float; forecast: float` — shown on a row.
  - `SkuResult.actual_weeks: list[ActualWeek] | None = None`; `OrderLine.recalculated: bool = False` (qty came from
    actuals; `original_qty` then holds the submitted qty).
- Produces (holding.py): `weekly_order_plan(sku, months, plan_date, cycle_weeks, daily=None, fixed=None)` —
  `daily: Callable[[date], float] | None` replaces `daily_demand(sku, months)`; `fixed: dict[date, OrderLine] | None`:
  on such a date the given line is used as is (copy) instead of working one out. Default arguments keep today's
  behaviour exactly.
- Produces (actuals.py):
  - `week_label(week_start: date) -> str` → "Dec W1".
  - `week_of(day: date) -> tuple[date, date]` → the month-week holding the day.
  - models.py also: `class ActualChange(BaseModel): sap_code: str; city: str | None; week: date; cartons: float | None`
    (`None` clears).
  - `check_actuals(plan: HoldingPlan, edits: list[OrderEdit], current: list[WeekActual], changes: list[ActualChange], today: date, submitted: bool) -> tuple[list[WeekActual], list[str]]`
    — the merged actuals and one audit detail per real change (text in Step 3), or `ValueError` with the first
    problem. A change to the value already there gives no detail.
  - `updated_plan(plan: HoldingPlan, edits: list[OrderEdit], actuals: list[WeekActual], submitted: bool) -> HoldingPlan`
    — copy of the plan with edits (submitted only) and actuals laid on. Rows without actuals: exactly
    `edits.apply_edits`. Rows with actuals: rebuilt (below), `actual_weeks` set; when `submitted`, each order whose
    qty differs from the submitted one gets `original_qty` = submitted and `recalculated = not edited`.
  - `stale_actuals(plan: HoldingPlan, actuals: list[WeekActual]) -> list[tuple[WeekActual, str]]` — actuals that no
    longer fit a (recalculated) plan with the reason: "no such row", "not in this plan", "more than the stock".
  - `week_stock(sku: SkuResult, plan_date: date, week: tuple[date, date], earlier: dict[date, float]) -> float` —
    the stock on screen for that week: Python mirror of `stockByWeek.ts` `walkDays` (sellable floored at 0; SIT and
    commits from `holding.arrival_days` on their day; orders above 0 on order date + `lead_time_days`; each day sells
    `min(stock, daily)` except in actual weeks, which sell `min(stock, actual)` on the week's last day) walked to the
    week's last day **without** that week's own sale.

Rebuilding one row (in `updated_plan`):
- `cut` = last day of the row's latest actual week. `fixed` = every order of the stored row dated ≤ `cut` (with the
  edit's qty when edited and submitted) plus, when submitted, every edited order after `cut` (edit qty).
- `daily(day)` = `daily_demand(sku, months)(day)` outside actual weeks; inside one: 0, except the week's last day =
  the actual. Days before the plan date are never used (weekly_order_plan skips them).
- `ActualWeek.forecast` = the base `daily_demand` summed over the week's days on or after the plan date.
- Then refresh the row (first order → `plan_order_qty`, `plan_moq_applied`, status) and the plan counts with the
  helpers moved out of `apply_edits`.

- [ ] **Step 1: Write the failing tests** in `backend/tests/test_actuals.py`, using a plan from `plan_all` on a small
  synthetic input (follow `tests/test_holding.py` helpers): one SKU, Yangon, flat avg sales 31 ctn a month, sellable 0,
  holding 30 days, MOQ 0, lead 0, cycle 2 weeks, plan date 2026-12-01, plan months from Dec 2026. Orders then fall on
  1 Dec (45) and 15 Dec (14).

```python
def test_an_actual_below_the_forecast_lowers_the_next_order_by_the_difference():
    out = updated_plan(PLAN, [], [WeekActual(sap_code="1", city="YGN", week=date(2026, 12, 1), cartons=0)], False)
    orders = {o.date: o.qty for m in row(out).order_plan for o in m.orders}
    assert orders[date(2026, 12, 1)] == 45          # on or before the last actual week: kept
    assert orders[date(2026, 12, 15)] == 14 - 7     # W1 forecast 7, actual 0: 7 more in stock
    assert row(out).actual_weeks == [ActualWeek(start=date(2026, 12, 1), end=date(2026, 12, 7), cartons=0, forecast=7)]
    assert row(PLAN).actual_weeks is None            # the plan given is left as it was

def test_no_actuals_gives_the_stored_orders_back_exactly(): ...   # updated_plan(PLAN, [], [], False) == PLAN
def test_clearing_the_last_actual_restores_the_stored_orders(): ...  # merge then clear -> same orders as PLAN
def test_submitted_rows_mark_recalculated_orders_and_keep_edits():
    # edit 15 Dec to 20 on a submitted plan, actual 0 in W1: 15 Dec stays 20 (edited, recalculated False),
    # the 29 Dec order is recalculated from it with original_qty = submitted qty and recalculated True
def test_an_actual_more_than_the_stock_on_screen_is_refused():
    with pytest.raises(ValueError, match=r"^1 Yangon: only 45 ctn were in stock in Dec W1\.$"):
        check_actuals(PLAN, [], [], [change(date(2026, 12, 3), 46)], date(2026, 12, 21), False)
def test_with_a_lead_time_the_order_lands_later_so_nothing_was_in_stock():   # lead 7 -> "only 0 ctn ... Dec W1"
def test_raising_an_earlier_week_so_a_later_one_no_longer_fits_names_the_later_week():
    # W2 actual = its full stock; raising W1 -> ValueError mentioning "Dec W2" and "Lower Dec W2 first."
def test_weeks_that_have_not_started_or_are_outside_the_plan_are_refused():
    # today 2026-12-07: Dec W2 -> "1 Yangon: Dec W2 hasn't started yet."; 2026-11-24 -> "1 Yangon: Nov W4 is not in this plan."
def test_bad_numbers_and_rows_are_refused():
    # -1, 1.234 -> "1 Yangon Dec W1: actual sales must be a number of cartons, 0 or more, with up to 2 decimals."
    # unknown row -> "9 Yangon: this plan has no such row."; city None -> "1: this plan has one row per SKU with no region, so it can't take actual sales."
def test_a_plan_date_mid_week_counts_only_the_days_from_it():   # plan date 3 Dec: W1 forecast 5, cap from sellable on 3 Dec
def test_stale_actuals_name_their_reason(): ...
def test_weekly_order_plan_without_overrides_is_unchanged(): ...   # same output as before for the fixture plan
```

- [ ] **Step 2: Run them to see them fail**
  Run (from `backend`): `..\..\..\backend\.venv\Scripts\python.exe -m pytest tests/test_actuals.py -q -p no:cacheprovider`
  Expected: errors importing `app.actuals`.

- [ ] **Step 3: Implement** the models, the two `weekly_order_plan` parameters, the refresh helpers, and
  `actuals.py` as in Interfaces. Change audit text (for Task 2) is produced by `check_actuals`:
  `"{SAP} {Region} · Dec W1: 38 ctn (forecast 55)"`, changed `"… Dec W1: 38 → 40 ctn"`, cleared
  `"… Dec W1: cleared (forecast 55)"`; cartons formatted with up to 2 decimals, trailing zeros dropped.

- [ ] **Step 4: Run** `tests/test_actuals.py tests/test_holding.py tests/test_edits*.py` (whatever edit tests exist).
  Expected: all pass.

- [ ] **Step 5: Commit** `feat: actual sales laid on a plan, later orders worked out again`

### Task 2: Storing actuals, the API, and the plan's other paths

**Files:**
- Modify: `backend/app/db.py` (table), `backend/app/repository.py`, `backend/app/main.py`, `backend/app/models.py`
  (`RunRecord.actuals: list[WeekActual] = []`)
- Test: `backend/tests/test_actuals_api.py`

**Interfaces:**
- Consumes: Task 1's `check_actuals`, `updated_plan`, `stale_actuals`, `week_label`.
- Produces:
  - Table `week_actuals(run_id, sap_code, city, week date, cartons double precision, updated_at, PRIMARY KEY (run_id,
    sap_code, city, week))`, deleted with its run (follow how order edits go with `delete_run`).
  - `Repository.get_actuals(run_id) -> list[WeekActual]`, `Repository.save_actuals(run_id, actuals) -> None` (replaces
    the plan's set).
  - `PUT /api/runs/{run_id}/actuals` body `[{sap_code, city, week: "YYYY-MM-DD" (any day of the week), cartons: number | null}]`
    → `RunRecord`. All or nothing. 409 for a working copy (message in Global Constraints); 422 "Actual sales could
    not be read: each needs a SAP code, a region, a week (YYYY-MM-DD) and cartons (or null to clear)." for a bad body;
    422 with `check_actuals`' message. One audit line per change: action "Actual sales entered", detail
    `"Plan {id} · " + check_actuals' text`.
- Changes to existing paths:
  - `get_run_or_404`: result = `updated_plan(stored, edits, actuals, submitted)` unless `version == "original"`;
    `version` is "updated" when there are edits or actuals; `actuals` filled.
  - `create_pos`: lines from `apply_edits(stored result, edits)` (never the actuals' recalculated quantities).
  - `submit`: if the plan has actuals, store `updated_plan(stored, [], actuals, False)` with
    `repo.update_run_result` first, then submit.
  - `recalculate`, `replace_commits`, `replace_file`: after storing the new result, delete each `stale_actuals` entry
    and add audit "Actual sales removed": `"Plan {id} · {SAP} {Region} · Dec W1 ({n} ctn): {reason}"`.

- [ ] **Step 1: Write the failing tests** (`client` fixture as in `test_api.py`; plan date of the fixture 2026-10-19):

```python
def test_an_actual_is_saved_logged_and_changes_later_orders(client): ...
    # save the plan; PUT one actual for 3102111001 YGN in Oct W3 below its forecast -> later order lower,
    # orders up to 21 Oct unchanged, run["actuals"] has it, audit first line "Actual sales entered"
def test_a_working_copy_cannot_take_actuals(client): ...   # 409 message
def test_too_much_is_refused_with_the_stock_on_screen(client): ...   # 422 "... only N ctn were in stock in Oct W3."
def test_null_clears_and_the_orders_come_back(client): ...
def test_submitted_plan_keeps_submitted_orders_and_pos_use_them(client):
    # submit, PUT actual -> a later order has recalculated True and original_qty = submitted;
    # ?version=original shows the submitted qty; POs made now use the submitted qty;
    # PUT /edits with the new qty ("Use new quantity") -> that order edited, recalculated False
def test_submitting_a_plan_with_actuals_records_the_orders_as_shown(client): ...
def test_recalculating_removes_actuals_that_no_longer_fit(client): ...   # audit "Actual sales removed"
def test_deleting_a_plan_deletes_its_actuals(client): ...
```

- [ ] **Step 2: Run** `tests/test_actuals_api.py`. Expected: 404/405 on the new route.
- [ ] **Step 3: Implement** as in Interfaces.
- [ ] **Step 4: Run** `tests/test_actuals_api.py tests/test_actuals.py tests/test_api.py tests/test_audit_api.py tests/test_pos*.py`.
  Expected: all pass.
- [ ] **Step 5: Commit** `feat: actual sales API for saved and submitted plans`

### Task 3: Frontend data — types, API, stock walk

**Files:**
- Modify: `frontend/src/types.ts`, `frontend/src/api.ts`, `frontend/src/lib/stockByWeek.ts:190-202`,
  `frontend/src/lib/combine.ts`
- Create: `frontend/src/lib/actuals.ts`
- Test: `frontend/src/lib/actuals.test.ts`, `frontend/src/lib/stockByWeek.test.ts` (add), `frontend/src/lib/combine.test.ts` (add)

**Interfaces:**
- Produces:
  - types: `WeekActual { sap_code: string; city: City | null; week: string; cartons: number }`,
    `ActualWeek { start: string; end: string; cartons: number; forecast: number }`,
    `SkuResult.actual_weeks?: ActualWeek[] | null`, `OrderLine.recalculated?: boolean`, `RunRecord.actuals?: WeekActual[]`.
  - api: `saveActuals(runId: number, items: { sap_code: string; city: City; week: string; cartons: number | null }[]): Promise<RunRecord>`.
  - lib/actuals.ts: `weekLabel(start: string): string` ("Dec W1"); `actualWeeks(planDate: string, planMonths: string[], today: string): string[]`
    (week starts that can take an actual, per Global Constraints); `parseActual(text: string): number | null | 'invalid'`
    ('' → null, up to 2 decimals, ≥ 0); `poQty(o: OrderLine): number` (= `o.original_qty` when `o.recalculated`, else `o.qty`).
  - walkDays: inside an `actual_weeks` week, days sell 0 except the week's last day, which sells `min(stock, cartons)`.
  - combine.ts: the combined row's `actual_weeks` = both rows' merged by `start` (cartons and forecast summed).

- [ ] **Step 1: Write the failing tests**: walk with Dec W1 actual 0 (from the Task 1 row: sellable 0, 45 landing
  1 Dec) → Dec W1 sold 0 and closing 45; actual 30 → sold 30, closing 15; `actualWeeks('2026-12-03', ['2026-12', …], '2026-12-08')`
  → `['2026-12-01', '2026-12-08']`; `parseActual('1.234') === 'invalid'`, `parseActual('') === null`;
  `poQty({qty: 96, original_qty: 110, recalculated: true}) === 110`; combine merges two regions' actual weeks.
- [ ] **Step 2: Run** `npx vitest run --pool=vmThreads --maxWorkers=2 src/lib/actuals.test.ts src/lib/stockByWeek.test.ts src/lib/combine.test.ts`.
  Expected: failures (missing module / walk ignores actuals).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same tests plus `npx tsc -b`. Expected: pass, exit 0.
- [ ] **Step 5: Commit** `feat: plan page data understands actual sales`

### Task 4: Typing actuals on the plan page and in the SKU detail

**Files:**
- Create: `frontend/src/components/ActualCell.tsx`, `frontend/src/components/ActualCell.test.tsx`
- Modify: `frontend/src/pages/PlanPage.tsx` (ledger Sold row; order cells for recalculated orders),
  `frontend/src/components/OrderEditor.tsx` (+ test), `frontend/src/components/SkuDetail.tsx` (+ test), styles in
  `frontend/src/styles/edits.css`

**Interfaces:**
- Consumes: Task 3's `saveActuals`, `actualWeeks`, `parseActual`, `weekLabel`, `poQty`.
- Produces: `ActualCell({ week: string; label: string; regions: { city: City; label: string; value: number | null; forecast: number }[]; onSave: (changes: { city: City; cartons: number | null }[]) => Promise<void> })`
  — one region: an inline input (Enter or blur saves a changed value, Escape restores, the server's message shows
  under it); two regions: a button showing the sum that opens a small form with a Yangon and a Mandalay field and
  "Save" (one request). A week with an actual shows the number with an "actual" tag; otherwise the forecast sold.
- PlanPage: in order plan mode, Weeks view, Detail on, saved/submitted plan: Sold cells of weeks in `actualWeeks(...)`
  render `ActualCell`; others unchanged. A recalculated order shows "110 → 96" with a title
  "Submitted 110; worked out again from actual sales: 96. POs use 110 until you take the new quantity."
- OrderEditor: each field starts at `poQty(o)`; a recalculated order shows "now 96" and a **"Use new quantity"**
  button that sets the field to `o.qty`; changes are compared with `poQty(o)`.
- SkuDetail: an "Actual sales" section listing the row's weeks that can take an actual (week label, forecast, actual
  via `ActualCell`), also for rows without a ledger (holding not set, blocked).

- [ ] **Step 1: Write the failing tests**: ActualCell saves on Enter with `[{city: 'YGN', cartons: 38}]`, clears with
  null, shows a rejected save's message and keeps the typed text; two-region form saves both in one call;
  OrderEditor "Use new quantity" then Save sends `[{date, qty: 96}]`; PlanPage shows an input in Dec W1's Sold cell
  for a saved plan with Detail on (and none for a working copy); SkuDetail lists Dec W1 with its forecast.
- [ ] **Step 2: Run** those test files. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full frontend suite, `npx tsc -b`, `npx eslint src`. Expected: all pass, exit 0.
- [ ] **Step 5: Commit** `feat: type actual sales on the plan page`

### Task 5: README, full checks, browser check

**Files:** Modify: `README.md` (plan page section: actual sales by week, the cap, submitted vs saved, POs).

- [ ] **Step 1:** Add a short "Actual sales by week" subsection matching the spec.
- [ ] **Step 2:** Run the full backend suite (background, ~45 min) and the full frontend suite. Expected: all pass;
  fix expectations that change only because of new audit lines.
- [ ] **Step 3:** Browser check on scratch servers (ui_scratch): type, refuse over-stock, clear, submit, Use new quantity.
- [ ] **Step 4: Commit** `docs: actual sales by week`
