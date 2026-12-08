"""The weekly forecast's weeks: which days each forecast week covers.

The planners' weekly file numbers weeks inside each month: Sunday-to-Saturday blocks, week 1 holding the 1st, cut at
the month's ends. A block of a single day at the start of a month joins the next block, and one at the end joins the
previous block, so a month has at most 5 weeks (the file's 5 columns per month). The weeks only add up to each
month's forecast; demand itself is avg sales, spread evenly (see holding.daily_demand).
"""
import calendar
from datetime import date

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
