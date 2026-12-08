from datetime import date as d

from app.weekly import forecast_weeks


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


# ---- demand is avg sales, spread evenly over each month's days ----------------------------------------------------

import pytest

from app.holding import daily_demand, monthly_demand, plan_all, plan_sku, sit_run_out, weekly_order_plan
from app.models import ActualSales, SitArrival, SkuInput
from app.parsing import parse_input
from tests.helpers import holding_settings, make_workbook, with_city_forecast, with_city_weekly

ACT = ["2026-07", "2026-08", "2026-09"]
FC = ["2026-10", "2026-11", "2026-12"]


def _result(avg: float, holding: int = 30, sellable: float = 0.0, sit: float = 0.0, sit_arrivals=None):
    """A planned row whose six demand values are all `avg` (so avg sales is exactly `avg`), holding in days."""
    s = SkuInput(sap_code="T1", supplier="S", description="d", packing_size=1, moq=0, lead_time_days=None,
                 sellable=sellable, non_sellable=0, sit=sit, mtd_sales=0, forecast={m: avg for m in FC},
                 sit_arrivals=sit_arrivals)
    return plan_sku(s, {m: avg for m in ACT}, ACT, FC, holding, d(2026, 10, 1))


def test_daily_demand_is_avg_sales_over_the_month_days():
    daily = daily_demand(_result(avg=310.0), ["2026-10", "2026-11"])
    assert daily(d(2026, 10, 4)) == pytest.approx(10)          # a Sunday sells like any other day
    assert daily(d(2026, 11, 5)) == pytest.approx(310 / 30)
    assert daily(d(2026, 12, 1)) == 0                          # outside the plan months


def test_every_month_sells_avg_sales():
    assert monthly_demand(_result(avg=100.0), ["2026-10", "2026-11"]) == {"2026-10": 100.0, "2026-11": 100.0}


def test_days_before_the_plan_date_are_dropped():
    plan = weekly_order_plan(_result(avg=310.0, holding=30), ["2026-10"], d(2026, 10, 12), 4)
    assert plan[0].demand == pytest.approx(200)               # 12-31 Oct: 20 days x 10


def test_sit_run_out_uses_flat_demand():
    arrivals = [SitArrival(date=d(2026, 10, 26), cartons=50)]
    sku = _result(avg=300.0, holding=30, sellable=100, sit=50, sit_arrivals=arrivals)
    assert sit_run_out(sku, ["2026-10"], d(2026, 10, 1)) == (d(2026, 10, 11), d(2026, 10, 26))


# ---- plan_all -----------------------------------------------------------------------------------------------------

ROW = ["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5] + [10] * 12
OCT_WEEKS = {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [0, 0, 0, 0, 0]}}


def _actual(ygn: float = 10.0, mdy: float = 0.0) -> ActualSales:
    city = {"YGN": {"1001": {m: ygn for m in ACT}}, "MDY": {"1001": {m: mdy for m in ACT}} if mdy else {}}
    return ActualSales(months=ACT, cartons={"1001": {m: ygn + mdy for m in ACT}}, city_cartons=city,
                       skus_with_sales=1, warnings=[])


def _plan(data: bytes, actual: ActualSales):
    return plan_all(parse_input(data), actual, holding_settings({"Honesty": 1}), d(2026, 10, 12))


def test_weekly_forecast_does_not_shape_demand():
    weekly = _plan(with_city_weekly(with_city_forecast(make_workbook([ROW])), OCT_WEEKS), _actual())
    plain = _plan(with_city_forecast(make_workbook([ROW])), _actual())
    ygn, flat = weekly.skus[0], plain.skus[0]
    assert ygn.demand_weeks is None
    assert [m.demand for m in ygn.order_plan] == pytest.approx([m.demand for m in flat.order_plan])
    assert [m.demand for m in ygn.monthly] == pytest.approx([ygn.avg_sales] * 12)


def test_weekly_alone_does_not_create_a_region_row():
    data = with_city_weekly(with_city_forecast(make_workbook([ROW])),
                            {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [5, 5, 5, 5, 5]}})
    assert [r.city for r in _plan(data, _actual()).skus] == ["YGN"]
