"""Weeks of the month, the one week rule of the app: fixed 7-day blocks counted from the 1st, whatever the weekday.

W1 is days 1–7, W2 8–14, W3 15–21, W4 22–28 and W5 the 29th to the month's last day (none in a 28-day February). A
week never crosses into the next month. The weekly forecast file's weeks, the Stock in Transit file's "W<n>" weeks,
commits' arrival weeks and the plan page's Weeks view all use it.
"""
import calendar
from datetime import date

WEEK_DAYS = 7


def month_weeks(year: int, month: int) -> list[tuple[date, date]]:
    """The month's weeks as (first day, last day), W1 first."""
    last = calendar.monthrange(year, month)[1]
    return [(date(year, month, first), date(year, month, min(first + WEEK_DAYS - 1, last)))
            for first in range(1, last + 1, WEEK_DAYS)]


def week_start(day: date) -> date:
    """The first day of the week holding `day`: the 1st, 8th, 15th, 22nd or 29th of its month."""
    return day.replace(day=day.day - (day.day - 1) % WEEK_DAYS)


def week_end(day: date) -> date:
    """The last day of the week holding `day` (the month's last day for W5)."""
    last = calendar.monthrange(day.year, day.month)[1]
    return day.replace(day=min(week_start(day).day + WEEK_DAYS - 1, last))
