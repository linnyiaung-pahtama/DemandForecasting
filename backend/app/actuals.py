"""Weekly actual sales typed into a saved or submitted plan.

An actual is what one plan row (SAP code + region) really sold in one week of the month (weeks.py). Actuals are kept
apart from the plan, like order edits, and laid on it when it is read (`updated_plan`): the row's stock follows the
actuals instead of the forecast, the orders up to the end of its last actual week keep their quantities, and the
orders after it are worked out again (holding.weekly_order_plan). Average sales, the buffer and the settings never
change.

Each week's actual is sold on the week's last day. The plan page's stock walk (frontend lib/stockByWeek.ts walkDays)
does the same, so its Sold figure is the number typed; `week_stock` mirrors that walk so an actual is never more than
the stock the page shows for its week."""
from datetime import date, timedelta

from app.cities import CITIES
from app.edits import CITY_NAME, MONTHS, apply_edits, refresh_counts, refresh_row, row_key
from app.holding import arrival_days, weekly_order_plan
from app.models import ActualChange, ActualWeek, HoldingPlan, OrderEdit, OrderLine, SkuResult, WeekActual
from app.weekly import daily_demand
from app.weeks import week_end, week_start

EPS = 1e-6
RowKey = tuple[str, str]


def week_label(start: date) -> str:
    """"Dec W1": the month's short name and the week's number in it."""
    return f"{MONTHS[start.month - 1]} W{(start.day - 1) // 7 + 1}"


def week_of(day: date) -> tuple[date, date]:
    """The week of the month holding the day: (first day, last day)."""
    return week_start(day), week_end(day)


def _where(sap_code: str, city: str | None) -> str:
    return f"{sap_code} {CITY_NAME.get(city or '', '')}".strip()


def ctn(value: float) -> str:
    """Cartons with up to 2 decimals, trailing zeros dropped."""
    text = f"{value:,.2f}".rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def _days(start: date, end: date):
    day = start
    while day <= end:
        yield day
        day += timedelta(days=1)


def _in_plan(plan: HoldingPlan, start: date, end: date) -> bool:
    return f"{start.year:04d}-{start.month:02d}" in plan.plan_months and end >= plan.plan_date


def _forecast(sku: SkuResult, plan: HoldingPlan, start: date, end: date) -> float:
    """The forecast demand an actual week replaces: the row's days of it from the plan date."""
    base = daily_demand(sku, plan.plan_months)
    return sum(base(d) for d in _days(max(start, plan.plan_date), end))


def _actual_daily(sku: SkuResult, months: list[str], weeks: dict[date, float]):
    """The row's daily demand with each actual week sold on its last day (0 on its other days)."""
    base = daily_demand(sku, months)
    on_last_day = {week_end(start): cartons for start, cartons in weeks.items()}

    def daily(day: date) -> float:
        if day in on_last_day:
            return on_last_day[day]
        if week_start(day) in weeks:
            return 0.0
        return base(day)
    return daily


def _rebuild(sku: SkuResult, plan: HoldingPlan, actuals: list[WeekActual], edits: dict[date, int],
             submitted: bool) -> SkuResult:
    """A copy of the row with its actuals laid on: orders up to the end of the last actual week (and, in a
    submitted plan, every edited order) fixed, the others worked out again from the stock the actuals leave."""
    weeks = {a.week: a.cartons for a in actuals}
    out = sku.model_copy(deep=True)
    out.actual_weeks = [ActualWeek(start=a.week, end=week_end(a.week), cartons=a.cartons,
                                   forecast=_forecast(sku, plan, a.week, week_end(a.week)))
                        for a in sorted(actuals, key=lambda a: a.week)]
    if sku.order_plan is None or not sku.order_cycle_weeks or not plan.plan_months:
        return out
    stored: dict[date, OrderLine] = {o.date: o for m in sku.order_plan for o in m.orders}
    # Week by week, in date order: the orders up to each actual week's end are the ones the actuals before it gave
    # (the plan as stored before the first), so a later week never puts back an order an earlier actual changed.
    shown = stored
    order: list[date] = sorted(weeks)
    for i, start in enumerate(order):
        cut = week_end(start)
        fixed: dict[date, OrderLine] = {}
        for day, line in stored.items():
            if submitted and day in edits and edits[day] != line.qty:
                fixed[day] = line.model_copy(update={"qty": edits[day], "original_qty": line.qty, "moq_applied": False})
            elif day <= cut:
                fixed[day] = shown.get(day, line).model_copy(update={"original_qty": None, "recalculated": False})
        out.order_plan = weekly_order_plan(sku, plan.plan_months, plan.plan_date, sku.order_cycle_weeks,
                                           daily=_actual_daily(sku, plan.plan_months, {w: weeks[w] for w in order[:i + 1]}),
                                           fixed=fixed)
        shown = {o.date: o for m in out.order_plan for o in m.orders}
    for month in out.order_plan:
        for line in month.orders:
            before = stored.get(line.date)
            if line.original_qty is not None:   # an edited order (fixed above)
                month.edited = True
            elif submitted and before is not None and line.qty != before.qty:
                line.original_qty, line.recalculated = before.qty, True
    out.edited = any(m.edited for m in out.order_plan)
    refresh_row(out)
    return out


def _edits_by_row(edits: list[OrderEdit]) -> dict[RowKey, dict[date, int]]:
    by_row: dict[RowKey, dict[date, int]] = {}
    for e in edits:
        by_row.setdefault(row_key(e.sap_code, e.city), {})[e.date] = e.qty
    return by_row


def _actuals_by_row(actuals: list[WeekActual]) -> dict[RowKey, list[WeekActual]]:
    by_row: dict[RowKey, list[WeekActual]] = {}
    for a in actuals:
        by_row.setdefault(row_key(a.sap_code, a.city), []).append(a)
    return by_row


def updated_plan(plan: HoldingPlan, edits: list[OrderEdit], actuals: list[WeekActual],
                 submitted: bool) -> HoldingPlan:
    """A copy of the plan with its edits (submitted plans only) and actuals laid on; the plan given is left as it was.
    Rows without actuals get the edits as edits.apply_edits lays them; rows with actuals are rebuilt."""
    edits = edits if submitted else []
    # A record submitted with actuals carries their actual_weeks: rows without actuals now show none.
    if any(s.actual_weeks for s in plan.skus):
        plan = plan.model_copy(update={"skus": [s.model_copy(update={"actual_weeks": None}) if s.actual_weeks else s
                                                for s in plan.skus]})
    if not actuals:
        return apply_edits(plan, edits) if edits else plan
    by_row = _actuals_by_row(actuals)
    base = apply_edits(plan, [e for e in edits if row_key(e.sap_code, e.city) not in by_row])
    row_edits = _edits_by_row(edits)
    skus = [_rebuild(s, plan, by_row[row_key(s.sap_code, s.city)], row_edits.get(row_key(s.sap_code, s.city), {}),
                     submitted) if row_key(s.sap_code, s.city) in by_row else s
            for s in base.skus]
    out = base.model_copy(update={"skus": skus})
    refresh_counts(out)
    return out


def week_stock(sku: SkuResult, months: list[str], plan_date: date, week: tuple[date, date],
               earlier: dict[date, float]) -> float:
    """The stock the plan page shows for a week before its own sales: its opening plus everything landing in it.
    Mirrors stockByWeek.ts walkDays: sellable (never below 0) on the plan date; SIT and commits on their day; orders
    above 0 on their date + the lead time; each day sells min(stock, demand), and an `earlier` actual week sells
    min(stock, actual) on its last day."""
    base = daily_demand(sku, months)
    landing: dict[date, float] = {}
    for day, cartons in arrival_days(sku, plan_date):
        landing[day] = landing.get(day, 0.0) + cartons
    lead = timedelta(days=sku.lead_time_days or 0)
    for month in sku.order_plan or []:
        for o in month.orders:
            if o.qty > 0:
                landing[o.date + lead] = landing.get(o.date + lead, 0.0) + o.qty
    stock = max(0.0, sku.sellable)
    for day in _days(plan_date, week[1]):
        stock += landing.get(day, 0.0)
        if day >= week[0]:
            continue
        ws = week_start(day)
        if ws in earlier:
            sold = min(stock, earlier[ws]) if day == week_end(day) else 0.0
        else:
            sold = min(stock, base(day))
        stock -= sold
    return stock


def _over_stock(sku: SkuResult, plan: HoldingPlan, actuals: list[WeekActual], edits: dict[date, int],
                submitted: bool) -> tuple[WeekActual, float] | None:
    """The row's first actual (in date order) that is more than its week's stock, with that stock; None if all fit."""
    rebuilt = _rebuild(sku, plan, actuals, edits, submitted)
    earlier: dict[date, float] = {}
    for a in sorted(actuals, key=lambda a: a.week):
        stock = week_stock(rebuilt, plan.plan_months, plan.plan_date, week_of(a.week), earlier)
        if a.cartons > stock + EPS:
            return a, stock
        earlier[a.week] = a.cartons
    return None


def older_formula(plan: HoldingPlan) -> bool:
    """The plan predates the order plan, or its orders were worked out before they kept the whole buffer (no `cover`
    breakdown): today's code would order differently even without actuals."""
    return any(s.order_plan is None or any(o.cover is None for m in s.order_plan for o in m.orders) for s in plan.skus)


def check_actuals(plan: HoldingPlan, edits: list[OrderEdit], current: list[WeekActual], changes: list[ActualChange],
                  today: date, submitted: bool) -> tuple[list[WeekActual], list[str]]:
    """The plan's actuals after the changes, and one audit text per real change. Raises ValueError naming the first
    change that can't be made. `plan` is the plan as stored (as submitted, for a submitted plan)."""
    if older_formula(plan) and any(ch.cartons is not None for ch in changes):   # clearing one is still allowed
        raise ValueError(
            "This plan was worked out with an older order formula, so laying actual sales on it would change its "
            "later orders for that reason too. "
            + ("Make a new plan to enter actual sales." if submitted else "Recalculate it first, then enter actual sales."))
    rows = {row_key(s.sap_code, s.city): s for s in plan.skus}
    merged: dict[tuple[RowKey, date], WeekActual] = {(row_key(a.sap_code, a.city), a.week): a for a in current}
    log: list[str] = []
    changed: dict[RowKey, set[date]] = {}
    for ch in changes:
        if ch.city is None:
            raise ValueError(f"{ch.sap_code}: this plan has one row per SKU with no region, so it can't take actual "
                             "sales.")
        where = _where(ch.sap_code, ch.city)
        if ch.city not in CITIES:
            raise ValueError(f"{where}: the region must be Yangon or Mandalay.")
        key = row_key(ch.sap_code, ch.city)
        sku = rows.get(key)
        if sku is None:
            raise ValueError(f"{where}: this plan has no such row.")
        start, end = week_of(ch.week)
        label = week_label(start)
        if not _in_plan(plan, start, end):
            raise ValueError(f"{where}: {label} is not in this plan.")
        if max(start, plan.plan_date) > today:   # the plan's days of the week haven't started
            raise ValueError(f"{where}: {label} hasn't started yet.")
        c = ch.cartons
        if c is not None and (c != c or c < 0 or c == float("inf") or abs(c * 100 - round(c * 100)) > EPS):
            raise ValueError(f"{where} {label}: actual sales must be a number of cartons, 0 or more, with up to 2 "
                             "decimals.")
        before = merged.get((key, start))
        forecast = _forecast(sku, plan, start, end)
        if c is None:
            if before is None:
                continue
            del merged[(key, start)]
            log.append(f"{where} · {label}: cleared (forecast {ctn(forecast)})")
        else:
            c = round(c, 2)
            if before is not None and abs(before.cartons - c) < EPS:
                continue
            merged[(key, start)] = WeekActual(sap_code=sku.sap_code, city=sku.city, week=start, cartons=c)
            log.append(f"{where} · {label}: {ctn(before.cartons)} → {ctn(c)} ctn" if before is not None
                       else f"{where} · {label}: {ctn(c)} ctn (forecast {ctn(forecast)})")
        changed.setdefault(key, set()).add(start)
    row_edits = _edits_by_row(edits if submitted else [])
    for key, weeks in changed.items():
        mine = [a for (k, _), a in merged.items() if k == key]
        if not mine:
            continue
        over = _over_stock(rows[key], plan, mine, row_edits.get(key, {}), submitted)
        if over is None:
            continue
        a, stock = over
        where, label = _where(a.sap_code, a.city), week_label(a.week)
        if a.week in weeks:
            raise ValueError(f"{where}: only {ctn(stock)} ctn were in stock in {label}.")
        cause = max(w for w in weeks if w < a.week)
        now = merged.get((key, cause))
        raise ValueError(f"{where}: with {week_label(cause)} at {ctn(now.cartons if now else 0)} ctn, only "
                         f"{ctn(stock)} ctn were in stock in {label} (actual {ctn(a.cartons)} ctn). "
                         f"Lower {label} first.")
    return sorted(merged.values(), key=lambda a: (a.sap_code, a.city or "", a.week)), log


def stale_actuals(plan: HoldingPlan, actuals: list[WeekActual]) -> list[tuple[WeekActual, str]]:
    """The actuals that no longer fit a (recalculated) saved plan, each with why: "no such row", "not in this plan" or
    "more than the stock" (checked week by week, leaving out the ones already dropped)."""
    rows = {row_key(s.sap_code, s.city): s for s in plan.skus}
    stale: dict[int, str] = {}
    kept: dict[RowKey, list[WeekActual]] = {}
    for i, a in sorted(enumerate(actuals), key=lambda p: p[1].week):
        key = row_key(a.sap_code, a.city)
        sku = rows.get(key)
        start, end = week_of(a.week)
        if sku is None or a.city is None:
            stale[i] = "no such row"
        elif not _in_plan(plan, start, end):
            stale[i] = "not in this plan"
        elif _over_stock(sku, plan, kept.get(key, []) + [a], {}, False) is not None:
            stale[i] = "more than the stock"
        else:
            kept.setdefault(key, []).append(a)
    return [(actuals[i], reason) for i, reason in sorted(stale.items())]
