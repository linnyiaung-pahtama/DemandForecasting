"""Weeks of the month: fixed 7-day blocks from the 1st (1–7, 8–14, 15–21, 22–28, 29–end), whatever the weekday."""
from datetime import date as d

from app.weeks import month_weeks, week_end, week_start


def test_a_month_is_cut_into_seven_day_blocks_from_the_1st():
    assert month_weeks(2026, 12) == [(d(2026, 12, 1), d(2026, 12, 7)), (d(2026, 12, 8), d(2026, 12, 14)),
                                     (d(2026, 12, 15), d(2026, 12, 21)), (d(2026, 12, 22), d(2026, 12, 28)),
                                     (d(2026, 12, 29), d(2026, 12, 31))]


def test_february_has_four_weeks_or_five_in_a_leap_year():
    assert month_weeks(2027, 2)[-1] == (d(2027, 2, 22), d(2027, 2, 28)) and len(month_weeks(2027, 2)) == 4
    assert month_weeks(2028, 2)[-1] == (d(2028, 2, 29), d(2028, 2, 29)) and len(month_weeks(2028, 2)) == 5


def test_a_day_belongs_to_the_block_holding_it():
    assert week_start(d(2026, 12, 12)) == d(2026, 12, 8) and week_end(d(2026, 12, 12)) == d(2026, 12, 14)
    assert week_start(d(2026, 12, 29)) == d(2026, 12, 29) and week_end(d(2026, 12, 29)) == d(2026, 12, 31)
    assert week_start(d(2026, 11, 30)) == d(2026, 11, 29) and week_end(d(2026, 11, 30)) == d(2026, 11, 30)
    assert week_start(d(2026, 12, 1)) == d(2026, 12, 1)
