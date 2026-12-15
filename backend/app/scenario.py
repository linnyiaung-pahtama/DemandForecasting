"""Scenario lab: a saved plan worked out again from its own inputs and settings with changes applied (demand,
holding days, order cycle, MOQ, a holding for principals without one). Nothing is saved.

Follows the coworker's app (DemandForecastPro lib/engine.js `scenario`): the demand change scales the forecast and
the actual sales the average is taken from; the holding change scales each principal's holding days."""
from datetime import date

from pydantic import BaseModel, Field

from app.holding import plan_all
from app.models import ActualSales, HoldingPlan, ParsedInput, SupplierSettings


class ScenarioRequest(BaseModel):
    demand_pct: float = Field(0, gt=-100, le=300)  # forecast and actual sales, percent
    holding_pct: float = Field(0, gt=-100, le=300)  # every principal's holding days, percent
    cycle_weeks: int | None = Field(None, ge=1, le=52)  # one order cycle for every principal; None keeps their own
    apply_moq: bool = True
    default_holding_days: float | None = Field(None, gt=0, le=720)  # for principals whose holding isn't set


class ScenarioPrincipal(BaseModel):
    supplier: str
    order_qty: float  # the order plan's next orders, cartons
    twelve_month: float  # the order plan's 12 months, cartons


class ScenarioFigures(BaseModel):
    to_order: float  # the order plan's next orders, cartons
    lines: int  # plan rows ordering
    run_out_skus: int  # SKUs running out before their stock in transit lands
    blocked: int  # principals whose holding isn't set
    twelve_month: float
    monthly: list[float]  # cartons ordered in each plan month
    principals: list[ScenarioPrincipal]


class ScenarioResult(BaseModel):
    plan_months: list[str]
    base: ScenarioFigures  # the plan as it is, worked out again from its inputs
    scenario: ScenarioFigures


def _scale_months(values: dict, factor: float) -> dict:
    return {m: (None if v is None else (v * factor if isinstance(v, (int, float)) else [w * factor for w in v]))
            for m, v in values.items()}


def scenario_inputs(parsed: ParsedInput, actual: ActualSales, settings_used: list[SupplierSettings],
                    req: ScenarioRequest) -> tuple[ParsedInput, ActualSales, dict[str, SupplierSettings]]:
    """Changed copies of a plan's inputs and settings; the originals are left as they are."""
    factor = 1 + req.demand_pct / 100
    skus = []
    for sku in parsed.skus:
        cities = None if sku.cities is None else {
            c: ci.model_copy(update={"forecast": _scale_months(ci.forecast, factor),
                                     "weekly": None if ci.weekly is None else _scale_months(ci.weekly, factor)})
            for c, ci in sku.cities.items()}
        skus.append(sku.model_copy(update={
            "forecast": _scale_months(sku.forecast, factor), "cities": cities,
            "weekly": None if sku.weekly is None else _scale_months(sku.weekly, factor)}))
    new_parsed = parsed.model_copy(update={"skus": skus})
    new_actual = actual.model_copy(update={
        "cartons": {code: _scale_months(months, factor) for code, months in actual.cartons.items()},
        "city_cartons": None if actual.city_cartons is None else {
            city: {code: _scale_months(months, factor) for code, months in codes.items()}
            for city, codes in actual.city_cartons.items()}})

    hold = 1 + req.holding_pct / 100
    settings = {}
    for s in settings_used:
        holding = round(s.holding_days * hold) if s.holding_days is not None else req.default_holding_days
        settings[s.supplier] = s.model_copy(update={
            "holding_days": holding, "moq": s.moq if req.apply_moq else 0.0,
            "order_cycle_weeks": req.cycle_weeks or s.order_cycle_weeks})
    return new_parsed, new_actual, settings


def figures(plan: HoldingPlan) -> ScenarioFigures:
    months = len(plan.plan_months)

    def month_orders(skus) -> list[float]:
        return [sum((s.order_plan[i].order or 0) for s in skus if s.order_plan) for i in range(months)]

    monthly = month_orders(plan.skus)
    principals = []
    for setting in plan.settings_used:
        skus = [s for s in plan.skus if s.supplier == setting.supplier]
        principals.append(ScenarioPrincipal(supplier=setting.supplier,
                                            order_qty=sum(s.plan_order_qty or 0 for s in skus),
                                            twelve_month=sum(month_orders(skus))))
    principals.sort(key=lambda p: (-p.order_qty, -p.twelve_month, p.supplier))
    return ScenarioFigures(
        to_order=sum(s.plan_order_qty or 0 for s in plan.skus),
        lines=sum(1 for s in plan.skus if (s.plan_order_qty or 0) > 0),
        run_out_skus=len({s.sap_code for s in plan.skus if s.runs_out_on}),
        blocked=len(plan.blocked_suppliers), twelve_month=sum(monthly), monthly=monthly, principals=principals)


def run_scenario(parsed: ParsedInput, actual: ActualSales, settings_used: list[SupplierSettings], plan_date: date,
                 req: ScenarioRequest) -> ScenarioResult:
    """The plan as it is and the scenario, both worked out now from the plan's inputs and its own settings, so that
    the difference is the scenario's alone."""
    base = plan_all(parsed, actual, {s.supplier: s for s in settings_used}, plan_date)
    alt = plan_all(*scenario_inputs(parsed, actual, settings_used, req), plan_date)
    return ScenarioResult(plan_months=base.plan_months, base=figures(base), scenario=figures(alt))
