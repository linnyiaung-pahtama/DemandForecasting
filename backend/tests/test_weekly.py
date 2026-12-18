from datetime import date as d

from app.weekly import demand_days, forecast_weeks
from tests.helpers import spread


def test_weeks_run_sunday_to_saturday():
    assert forecast_weeks("2026-11") == [(d(2026, 11, 1), d(2026, 11, 7)), (d(2026, 11, 8), d(2026, 11, 14)),
                                         (d(2026, 11, 15), d(2026, 11, 21)), (d(2026, 11, 22), d(2026, 11, 28)),
                                         (d(2026, 11, 29), d(2026, 11, 30))]
    assert forecast_weeks("2026-10") == [(d(2026, 10, 1), d(2026, 10, 3)), (d(2026, 10, 4), d(2026, 10, 10)),
                                         (d(2026, 10, 11), d(2026, 10, 17)), (d(2026, 10, 18), d(2026, 10, 24)),
                                         (d(2026, 10, 25), d(2026, 10, 31))]


def test_one_day_start_joins_the_next_week():      # 1 May 2027 is a Saturday
    assert forecast_weeks("2027-05")[0] == (d(2027, 5, 1), d(2027, 5, 8)) and len(forecast_weeks("2027-05")) == 5


def test_one_day_end_joins_the_previous_week():    # 31 Jan 2027 and 28 Feb 2027 are Sundays
    assert forecast_weeks("2027-01")[-1] == (d(2027, 1, 24), d(2027, 1, 31)) and len(forecast_weeks("2027-01")) == 5
    assert forecast_weeks("2027-02") == [(d(2027, 2, 1), d(2027, 2, 6)), (d(2027, 2, 7), d(2027, 2, 13)),
                                         (d(2027, 2, 14), d(2027, 2, 20)), (d(2027, 2, 21), d(2027, 2, 28))]


def test_demand_days_skip_sundays():
    assert [len(demand_days(*w)) for w in forecast_weeks("2026-11")] == [6, 6, 6, 6, 1]
    assert demand_days(d(2026, 11, 29), d(2026, 11, 30)) == [d(2026, 11, 30)]
    assert demand_days(d(2026, 11, 1), d(2026, 11, 1)) == [d(2026, 11, 1)]   # a lone Sunday keeps its day


# ---- shaping the demand -----------------------------------------------------------------------------------------

import pytest

from app.holding import monthly_demand, plan_all, sit_run_out, weekly_order_plan
from app.models import ActualSales, SitArrival, SkuInput
from app.months import next_months
from app.parsing import parse_input
from app.holding import plan_sku
from app.weekly import daily_demand, shaped_weeks
from tests.helpers import spread, holding_settings, make_workbook, with_city_forecast, with_city_weekly

ACT = ["2026-07", "2026-08", "2026-09"]
FC = ["2026-10", "2026-11", "2026-12"]


def _result(avg: float, holding: int = 30, sellable: float = 0.0, sit: float = 0.0, sit_arrivals=None,
            demand_weeks=None):
    """A planned row whose six demand values are all `avg` (so avg sales is exactly `avg`), holding in days."""
    s = SkuInput(sap_code="T1", supplier="S", description="d", packing_size=1, moq=0, lead_time_days=None,
                 sellable=sellable, non_sellable=0, sit=sit, mtd_sales=0, forecast={m: avg for m in FC},
                 sit_arrivals=sit_arrivals)
    r = plan_sku(s, {m: avg for m in ACT}, ACT, FC, holding, d(2026, 10, 1))
    r.demand_weeks = demand_weeks
    return r


def test_each_week_sells_the_files_forecast():
    w = shaped_weeks({"2026-10": [3, 6, 6, 6, 4]}, 100.0, ["2026-10"])
    assert [x.cartons for x in w] == [3, 6, 6, 6, 4]   # as in the file, not scaled to avg sales
    assert (w[0].start, w[0].end) == (d(2026, 10, 1), d(2026, 10, 3))


def test_the_year_sells_the_files_total():
    months = next_months("2026-10", 12)
    weekly = {m: [1.0] * len(forecast_weeks(m)) for m in months}
    weekly["2027-07"] = [5.0] * len(forecast_weeks("2027-07"))
    expected = sum(sum(v) for v in weekly.values())
    assert sum(x.cartons for x in shaped_weeks(weekly, 1000.0, months)) == pytest.approx(expected)


def test_months_without_a_weekly_forecast_get_no_weeks():
    w = shaped_weeks({"2026-10": [10, 0, 0, 0, 10]}, 100.0, ["2026-10", "2026-11"])
    assert sum(x.cartons for x in w) == pytest.approx(20) and all(x.start.month == 10 for x in w)


def test_no_weekly_zero_weekly_or_no_avg_is_flat():
    assert shaped_weeks(None, 100.0, ["2026-10"]) is None
    assert shaped_weeks({"2026-10": [0] * 5}, 100.0, ["2026-10"]) is None
    assert shaped_weeks({"2026-10": [1] * 5}, None, ["2026-10"]) is None


def test_daily_demand_skips_sundays_and_is_flat_elsewhere():
    sku = _result(avg=100.0, demand_weeks=shaped_weeks({"2026-10": [3, 6, 6, 6, 4]}, 100.0, ["2026-10"]))
    daily = daily_demand(sku, ["2026-10", "2026-11"])
    assert daily(d(2026, 10, 1)) == pytest.approx(1) and daily(d(2026, 10, 4)) == 0      # Thu in week 1; a Sunday
    assert daily(d(2026, 11, 5)) == pytest.approx(100 / 30)                                # no weekly: avg sales
    assert monthly_demand(sku, ["2026-10"])["2026-10"] == pytest.approx(25)                # the file's October


def test_order_plan_month_demand_follows_weeks():
    weeks = shaped_weeks({"2026-10": [10, 0, 0, 0, 0], "2026-11": [10, 0, 0, 0, 10]}, 300.0, ["2026-10", "2026-11"])
    sku = _result(avg=300.0, holding=30, sellable=0, demand_weeks=weeks)
    plan = weekly_order_plan(sku, ["2026-10", "2026-11"], d(2026, 10, 1), 4)
    assert [round(m.demand, 6) for m in plan] == [10, 20]


def test_past_days_share_is_dropped():
    weeks = shaped_weeks({"2026-10": [10, 0, 0, 0, 10]}, 100.0, ["2026-10"])
    plan = weekly_order_plan(_result(avg=100.0, holding=30, demand_weeks=weeks), ["2026-10"], d(2026, 10, 12), 4)
    assert plan[0].demand == pytest.approx(10)   # week 5 only


def test_sit_run_out_uses_shaped_demand():
    arrivals = [SitArrival(date=d(2026, 10, 26), cartons=50)]
    flat = _result(avg=300.0, holding=30, sellable=100, sit=50, sit_arrivals=arrivals)
    assert sit_run_out(flat, ["2026-10"], d(2026, 10, 1)) == (d(2026, 10, 11), d(2026, 10, 26))
    shaped = flat.model_copy(update={"demand_weeks": shaped_weeks({"2026-10": [0, 0, 0, 0, 10]}, 300.0, ["2026-10"])})
    assert sit_run_out(shaped, ["2026-10"], d(2026, 10, 1)) is None


def test_no_avg_sales_is_flat():
    assert shaped_weeks({"2026-10": [1] * 5}, None, ["2026-10"]) is None


# ---- plan_all -----------------------------------------------------------------------------------------------------

ROW = ["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5] + [10] * 12
OCT_WEEKS = {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [0, 0, 0, 0, 0]}}


def _actual(ygn: float = 10.0, mdy: float = 0.0) -> ActualSales:
    city = {"YGN": {"1001": {m: ygn for m in ACT}}, "MDY": {"1001": {m: mdy for m in ACT}} if mdy else {}}
    return ActualSales(months=ACT, cartons={"1001": {m: ygn + mdy for m in ACT}}, city_cartons=city,
                       skus_with_sales=1, warnings=[])


def _plan(data: bytes, actual: ActualSales):
    return plan_all(parse_input(data), actual, spread(parse_input(data), holding_settings({"Honesty": 1})), d(2026, 10, 12))


def test_plan_all_attaches_demand_weeks_per_region():
    data = with_city_weekly(with_city_forecast(make_workbook([ROW])), OCT_WEEKS)
    rows = {r.city: r for r in _plan(data, _actual(ygn=10.0, mdy=4.0)).skus}
    assert [w.cartons for w in rows["YGN"].demand_weeks] == [3, 6, 6, 6, 4]   # the file's weeks
    assert rows["MDY"].demand_weeks is None                                                         # all-zero weekly


def test_run_without_weekly_is_unchanged():
    result = _plan(with_city_forecast(make_workbook([ROW])), _actual())
    assert all(r.demand_weeks is None for r in result.skus)


def test_weekly_alone_does_not_create_a_region_row():
    data = with_city_weekly(with_city_forecast(make_workbook([ROW])),
                            {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [5, 5, 5, 5, 5]}})
    assert [r.city for r in _plan(data, _actual()).skus] == ["YGN"]