"""The weekly forecast: which days each forecast week covers, and the demand it shapes.

The planners' weekly file numbers weeks inside each month: 7-day blocks from the 1st (1–7, 8–14, 15–21, 22–28,
29–end), so a month has 5 weeks, a 28-day February 4 (the file's columns per month). A week's demand is used on its
days other than Sundays: the file gives Sundays no working days.
"""
import calendar
from collections.abc import Callable
from datetime import date, timedelta

from app.models import DemandWeek, SkuResult
from app.weeks import month_weeks

_SUNDAY = 6  # date.weekday()


def forecast_weeks(month: str) -> list[tuple[date, date]]:
    """The weeks of "YYYY-MM" as (first day, last day) inside the month, in order (see app.weeks)."""
    year, mon = map(int, month.split("-"))
    return month_weeks(year, mon)


def demand_days(start: date, end: date) -> list[date]:
    """The days a week's demand is spread over: its days other than Sundays, or all its days when it has none."""
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    working = [day for day in days if day.weekday() != _SUNDAY]
    return working or days


# ---- the demand the weekly forecast shapes ----------------------------------------------------------------------

def shaped_weeks(weekly: dict[str, list[float]] | None, avg_sales: float | None,
                 plan_months: list[str]) -> list[DemandWeek] | None:
    """A row's demand per forecast week: the weekly forecast as the file gives it, for every plan month with a weekly
    forecast (months without one sell avg sales). None (flat demand at avg sales) without a weekly forecast, with an
    all-zero one, or without avg sales."""
    if not weekly or avg_sales is None:
        return None
    shaped = [m for m in plan_months if m in weekly]
    if sum(sum(weekly[m]) for m in shaped) <= 0:
        return None
    return [DemandWeek(start=start, end=end, cartons=value)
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