"""The weekly forecast: which days each forecast week covers, and the demand it shapes.

The planners' weekly file numbers weeks inside each month: Sunday-to-Saturday blocks, week 1 holding the 1st, cut at
the month's ends. A block of a single day at the start of a month joins the next block, and one at the end joins the
previous block, so a month has at most 5 weeks (the file's 5 columns per month). A week's demand is used on its
Monday-to-Saturday days: the file gives Sundays no working days.
"""
import calendar
from collections.abc import Callable
from datetime import date, timedelta

from app.models import DemandWeek, SkuResult

_SUNDAY = 6  # date.weekday()


def forecast_weeks(month: str) -> list[tuple[date, date]]:
    """The weeks of "YYYY-MM" as (first day, last day) inside the month, in order."""
    year, mon = map(int, month.split("-"))
    last = calendar.monthrange(year, mon)[1]
    blocks: list[list[date]] = [[]]
    for d in range(1, last + 1):
        day = date(year, mon, d)
        if blocks[-1] and day.weekday() == _SUNDAY:
            blocks.append([])
        blocks[-1].append(day)
    if len(blocks) > 1 and len(blocks[0]) == 1:      # a lone first day joins week 2
        blocks[1] = blocks[0] + blocks[1]
        del blocks[0]
    if len(blocks) > 1 and len(blocks[-1]) == 1:     # a lone last day joins the week before
        blocks[-2] = blocks[-2] + blocks[-1]
        del blocks[-1]
    return [(b[0], b[-1]) for b in blocks]


def demand_days(start: date, end: date) -> list[date]:
    """The days a week's demand is spread over: its Monday-to-Saturday days, or all its days when it has none."""
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    working = [day for day in days if day.weekday() != _SUNDAY]
    return working or days


# ---- the demand the weekly forecast shapes ----------------------------------------------------------------------

def shaped_weeks(weekly: dict[str, list[float]] | None, avg_sales: float | None,
                 plan_months: list[str]) -> list[DemandWeek] | None:
    """A row's demand per forecast week: avg sales x (number of plan months with a weekly forecast), shared out in
    proportion to each week's forecast, so the year still totals avg sales x 12 with the months that stay flat. None
    (flat demand) without a weekly forecast, with an all-zero one, or without avg sales."""
    if not weekly or avg_sales is None:
        return None
    shaped = [m for m in plan_months if m in weekly]
    total_forecast = sum(sum(weekly[m]) for m in shaped)
    if total_forecast <= 0:
        return None
    total = avg_sales * len(shaped)
    return [DemandWeek(start=start, end=end, cartons=total * value / total_forecast)
            for m in shaped for (start, end), value in zip(forecast_weeks(m), weekly[m])]


def _days_in(month: str) -> int:
    year, mon = map(int, month.split("-"))
    return calendar.monthrange(year, mon)[1]


def _month_of(day: date) -> str:
    return f"{day.year:04d}-{day.month:02d}"


def daily_demand(sku: SkuResult, months: list[str]) -> Callable[[date], float]:
    """day -> that day's demand. A day of a month the weekly forecast shapes: its week's demand / the week's demand
    days (see demand_days), 0 on its other days. Any other plan month: avg sales / the month's days. Outside the plan
    months: 0."""
    per_day: dict[date, float] = {}
    shaped: set[str] = set()
    for week in sku.demand_weeks or []:
        shaped.add(_month_of(week.start))
        days = demand_days(week.start, week.end)
        for day in days:
            per_day[day] = week.cartons / len(days)
    plan = set(months)
    flat = sku.avg_sales or 0.0

    def daily(day: date) -> float:
        month = _month_of(day)
        if month in shaped:
            return per_day.get(day, 0.0)
        return flat / _days_in(month) if month in plan else 0.0
    return daily