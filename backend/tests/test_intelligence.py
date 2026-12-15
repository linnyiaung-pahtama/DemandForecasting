"""Forecast intelligence: past forecasts scored against the sales that came later, and the statistical baseline
beside a plan's forecast."""
from datetime import date

import pytest

from app.intelligence import (PlanSnapshot, baseline, forecast_accuracy, forecast_snapshot, history_from_actual,
                              plans_to_score)
from app.models import ActualSales, CityInput, ParsedInput, SkuInput


def _sku(code, supplier, ygn: dict, mdy: dict | None = None) -> SkuInput:
    cities = None if mdy is None else {"YGN": CityInput(forecast=ygn), "MDY": CityInput(forecast=mdy)}
    total = ygn if mdy is None else {m: ygn.get(m, 0) + mdy.get(m, 0) for m in ygn}
    return SkuInput(sap_code=code, supplier=supplier, description=f"Item {code}", packing_size=1, moq=0,
                    lead_time_days=None, sellable=0, non_sellable=0, sit=0, mtd_sales=0, forecast=total, cities=cities)


def _parsed(mtd: str, skus) -> ParsedInput:
    return ParsedInput(skus=skus, forecast_months=sorted({m for s in skus for m in s.forecast}), mtd_month=mtd,
                       mtd_label="x", mtd_end=date(2026, 1, 1), default_plan_date=date(2026, 1, 1), warnings=[])


def test_history_from_a_plans_sales_by_city_or_combined():
    city = ActualSales(months=["2026-07", "2026-08"], cartons={"A": {"2026-07": 9}}, skus_with_sales=1, warnings=[],
                       city_cartons={"YGN": {"A": {"2026-07": 6, "2026-08": 2}}, "MDY": {"A": {"2026-07": 3}}})
    assert history_from_actual(city) == {("A", "YGN"): {"2026-07": 6, "2026-08": 2}, ("A", "MDY"): {"2026-07": 3}}
    old = ActualSales(months=["2026-07"], cartons={"A": {"2026-07": 9, "2026-06": 1}}, skus_with_sales=1, warnings=[])
    assert history_from_actual(old) == {("A", ""): {"2026-07": 9}}  # only the plan's actual months


def test_forecast_snapshot_from_the_mtd_month_on():
    p = _parsed("2026-09", [_sku("A", "S", {"2026-08": 1, "2026-09": 10, "2026-10": 20}, {"2026-09": 4, "2026-10": 5}),
                            _sku("B", "T", {"2026-09": 7})])
    snap = forecast_snapshot(p)
    assert snap[("A", "YGN")] == {"2026-09": 10, "2026-10": 20} and snap[("A", "MDY")] == {"2026-09": 4, "2026-10": 5}
    assert snap[("B", "")] == {"2026-09": 7}


def test_one_plan_scored_per_month_the_submitted_one_else_the_latest():
    runs = [(1, "2026-09", "2026-09-02T10:00:00", None), (2, "2026-09", "2026-09-05T10:00:00", "2026-09-05T11:00:00"),
            (3, "2026-09", "2026-09-07T10:00:00", None), (4, "2026-10", "2026-10-01T10:00:00", None),
            (5, "2026-10", "2026-10-03T10:00:00", None)]
    assert plans_to_score(runs) == [2, 5]


def test_accuracy_by_lag_month_and_principal_with_the_worst_misses():
    plan = PlanSnapshot(mtd_month="2026-09", parsed=_parsed("2026-09", [
        _sku("A", "S", {"2026-09": 100, "2026-10": 100}), _sku("B", "T", {"2026-09": 10})]))
    history = {("A", ""): {"2026-09": 80, "2026-10": 100}, ("B", ""): {"2026-09": 20}}
    acc = forecast_accuracy([plan], history)
    assert acc.points == 3 and acc.plans == 1
    # |100-80| + |100-100| + |10-20| = 30 over 200 sold
    assert acc.accuracy == pytest.approx(1 - 30 / 200) and acc.bias == pytest.approx(210 / 200 - 1)
    lag = {b.key: b for b in acc.by_lag}
    assert lag["0"].points == 2 and lag["0"].accuracy == pytest.approx(1 - 30 / 100) and lag["1"].accuracy == 1
    assert [b.key for b in acc.by_month] == ["2026-09", "2026-10"]
    principal = {b.key: b for b in acc.by_principal}
    assert principal["T"].bias == pytest.approx(10 / 20 - 1)
    assert [(w.sap_code, w.city, w.description) for w in acc.worst] == [("A", None, "Item A"), ("B", None, "Item B")]


def test_no_scored_forecasts_yet():
    acc = forecast_accuracy([], {})
    assert acc.points == 0 and acc.accuracy is None and acc.by_lag == [] and acc.worst == []


def test_baseline_beside_the_planners_forecast():
    months = [f"2025-{m:02d}" for m in range(10, 13)] + [f"2026-{m:02d}" for m in range(1, 9)]  # 11 months
    history = {("A", "YGN"): {m: 100 for m in months}, ("B", "YGN"): {m: 10 for m in months[-4:]}}
    p = _parsed("2026-09", [_sku("A", "S", {m: 150 for m in ("2026-09", "2026-10", "2026-11")}, {"2026-09": 0}),
                            _sku("B", "S", {"2026-09": 10}, {"2026-09": 0})])
    b = baseline(p, history, ["2026-09", "2026-10", "2026-11"])
    assert b.history_months == 11
    [row] = b.rows  # B has only 4 months: no baseline
    assert (row.sap_code, row.city, row.planner_3m) == ("A", "YGN", 450)
    assert row.stat_3m == pytest.approx(300) and row.gap == pytest.approx(0.5)
    assert row.history_months == 11 and b.models == {row.label: 1} and b.stat_accuracy == pytest.approx(1)


def test_a_covered_month_without_sales_counts_as_zero_sold():
    plan = PlanSnapshot(mtd_month="2026-09", parsed=_parsed("2026-09", [
        _sku("A", "S", {"2026-09": 100, "2026-11": 40}), _sku("B", "T", {"2026-09": 30})]))
    history = {("A", ""): {"2026-09": 100}}  # September is covered (A sold); B sold nothing; November isn't covered
    acc = forecast_accuracy([plan], history)
    assert acc.points == 2 and acc.accuracy == pytest.approx(1 - 30 / 100) and acc.bias == pytest.approx(0.3)
    assert [(w.sap_code, w.actual, w.wmape, w.bias) for w in acc.worst] == [("B", 0, None, None)]  # A missed nothing


def test_coverage_is_kept_apart_for_plans_split_by_region_and_combined():
    plan = PlanSnapshot(mtd_month="2026-09", parsed=_parsed("2026-09", [_sku("B", "T", {"2026-09": 30})]))
    assert forecast_accuracy([plan], {("A", "YGN"): {"2026-09": 5}}).points == 0  # a split month says nothing of ""


def test_baseline_uses_the_latest_unbroken_run_of_covered_months():
    old = [f"2025-{m:02d}" for m in range(1, 7)]  # Jan-Jun 2025, then nothing until March 2026
    recent = [f"2026-{m:02d}" for m in range(3, 9)]  # Mar-Aug 2026
    history = {("A", "YGN"): {m: 100 for m in old + recent},
               ("C", "YGN"): {recent[0]: 60, recent[-1]: 60}}  # C sold nothing in the covered months between
    p = _parsed("2026-09", [_sku("A", "S", {"2026-09": 100}, {"2026-09": 0}),
                            _sku("C", "S", {"2026-09": 20}, {"2026-09": 0})])
    b = baseline(p, history, ["2026-09", "2026-10", "2026-11"])
    assert b.history_months == 6
    rows = {r.sap_code: r for r in b.rows}
    assert rows["A"].history_months == 6 and rows["A"].stat_3m == pytest.approx(300)
    assert rows["C"].history_months == 6 and rows["C"].stat_3m < 180  # 3 x 60 if the zeros between its sales were ignored
