"""Scenario lab: a plan worked out again from its saved inputs with changes applied, never saved."""
from datetime import date

import pytest
from pydantic import ValidationError

from app.holding import plan_all
from app.models import ActualSales, CityInput, ParsedInput, SkuInput, SupplierSettings
from app.scenario import ScenarioRequest, figures, run_scenario, scenario_inputs

ACT, FC = ["2026-07", "2026-08", "2026-09"], ["2026-10", "2026-11", "2026-12"]
PD = date(2026, 10, 12)


def _sku(code: str, supplier: str, ygn: CityInput, mdy: CityInput) -> SkuInput:
    total = lambda f: getattr(ygn, f) + getattr(mdy, f)
    return SkuInput(sap_code=code, supplier=supplier, description=code, packing_size=1, moq=0, lead_time_days=None,
                    sellable=total("sellable"), non_sellable=0, sit=0, mtd_sales=0,
                    forecast={m: ygn.forecast.get(m, 0) + mdy.forecast.get(m, 0) for m in FC},
                    cities={"YGN": ygn, "MDY": mdy})


def _inputs():
    skus = [
        _sku("A", "S", CityInput(sellable=50, forecast={m: 100 for m in FC}, weekly={"2026-11": [25, 25, 25, 25]}),
             CityInput(sellable=10, forecast={m: 20 for m in FC})),
        _sku("B", "T", CityInput(sellable=0, forecast={m: 40 for m in FC}), CityInput()),
    ]
    parsed = ParsedInput(skus=skus, forecast_months=FC, mtd_month="2026-10", mtd_label="x",
                         mtd_end=date(2026, 10, 11), default_plan_date=PD, warnings=[])
    city = {"YGN": {"A": {m: 100 for m in ACT}, "B": {m: 40 for m in ACT}}, "MDY": {"A": {m: 20 for m in ACT}}}
    actual = ActualSales(months=ACT, cartons={"A": {m: 120 for m in ACT}, "B": {m: 40 for m in ACT}},
                         skus_with_sales=2, warnings=[], city_cartons=city)
    settings = [SupplierSettings(supplier="S", holding_days=60, moq=30, lead_time_days=None, order_cycle_weeks=4),
                SupplierSettings(supplier="T", holding_days=None, moq=0, lead_time_days=None, order_cycle_weeks=4)]
    return parsed, actual, settings


def test_demand_change_scales_forecast_weekly_and_actuals_without_touching_the_saved_inputs():
    parsed, actual, settings = _inputs()
    p, a, _ = scenario_inputs(parsed, actual, settings, ScenarioRequest(demand_pct=50))
    a_sku = p.skus[0]
    assert a_sku.forecast["2026-10"] == 180 and a_sku.cities["YGN"].forecast["2026-10"] == 150
    assert a_sku.cities["MDY"].forecast["2026-10"] == 30 and a_sku.cities["YGN"].weekly["2026-11"] == [37.5] * 4
    assert a.cartons["A"]["2026-07"] == 180 and a.city_cartons["YGN"]["B"]["2026-08"] == 60
    assert parsed.skus[0].forecast["2026-10"] == 120 and actual.cartons["A"]["2026-07"] == 120  # saved inputs as they were


def test_settings_changes():
    parsed, actual, settings = _inputs()
    _, _, s = scenario_inputs(parsed, actual, settings, ScenarioRequest(holding_pct=25, cycle_weeks=2, apply_moq=False,
                                                                       default_holding_days=45))
    assert s["S"].holding_days == 75 and s["S"].moq == 0 and s["S"].order_cycle_weeks == 2
    assert s["T"].holding_days == 45  # not set: the default given
    _, _, s = scenario_inputs(parsed, actual, settings, ScenarioRequest(holding_pct=-10))
    assert s["S"].holding_days == 54 and s["S"].moq == 30 and s["T"].holding_days is None


def test_figures_count_the_order_plan():
    parsed, actual, settings = _inputs()
    plan = plan_all(parsed, actual, {s.supplier: s for s in settings}, PD)
    f = figures(plan)
    assert f.blocked == 1
    assert f.to_order == sum(s.plan_order_qty or 0 for s in plan.skus) > 0
    assert f.lines == sum(1 for s in plan.skus if (s.plan_order_qty or 0) > 0)
    assert len(f.monthly) == len(plan.plan_months) and f.twelve_month == sum(f.monthly)
    assert [p.supplier for p in f.principals] == ["S", "T"] and f.principals[1].order_qty == 0


def test_run_scenario_compares_the_plan_as_it_is_with_the_scenario():
    parsed, actual, settings = _inputs()
    same = run_scenario(parsed, actual, settings, PD, ScenarioRequest())
    assert same.base == same.scenario
    up = run_scenario(parsed, actual, settings, PD, ScenarioRequest(demand_pct=50, default_holding_days=60))
    assert up.scenario.to_order > up.base.to_order and up.scenario.blocked == 0 and up.base.blocked == 1


def test_out_of_range_changes_are_refused():
    for bad in ({"demand_pct": -100}, {"holding_pct": 400}, {"cycle_weeks": 0}, {"default_holding_days": 0}):
        with pytest.raises(ValidationError):
            ScenarioRequest(**bad)
