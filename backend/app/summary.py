"""Per-supplier roll-up of a holding plan. Settings are per SKU, so the roll-up carries no settings of its own."""
from app.models import HoldingPlan, SkuResult, SkuStatus, SupplierSummary


def summarize_suppliers(result: HoldingPlan) -> list[SupplierSummary]:
    summaries: list[SupplierSummary] = []
    for supplier in dict.fromkeys(s.supplier for s in result.skus):
        skus = [s for s in result.skus if s.supplier == supplier]
        planned = [s for s in skus if s.holding_days is not None]   # rows whose SKU has holding set
        summaries.append(SupplierSummary(
            # The SKU columns count SKUs, not plan rows (a SKU has a row per city): a SKU is to order, blocked or
            # zero-forecast when any of its rows is, and has no demand data only when none of its rows has any.
            # Quantities add up every row.
            supplier=supplier, sku_count=len({s.sap_code for s in skus}),
            skus_to_order=_any_row(skus, lambda s: s.status == SkuStatus.TO_ORDER),
            total_order_qty=sum(s.order_qty or 0 for s in skus),
            blocked_skus=_any_row(skus, lambda s: s.status == SkuStatus.HOLDING_NOT_SET),
            no_demand_skus=_every_row(skus, lambda s: s.status == SkuStatus.NO_DEMAND_DATA),
            zero_forecast_skus=_any_row(skus, lambda s: s.zero_forecast),
            **_monthly_totals(planned, len(result.plan_months), any(s.monthly is None for s in skus)),
            **_order_plan_totals(skus, planned, len(result.plan_months))))
    summaries.sort(key=lambda x: (-x.total_order_qty, x.supplier))
    return summaries


def _any_row(skus: list[SkuResult], test) -> int:
    """SKUs with at least one plan row passing `test`."""
    return len({s.sap_code for s in skus if test(s)})


def _every_row(skus: list[SkuResult], test) -> int:
    """SKUs whose plan rows all pass `test`."""
    codes = {s.sap_code for s in skus}
    return len(codes - {s.sap_code for s in skus if not test(s)})


def _monthly_totals(planned: list[SkuResult], months: int, older: bool) -> dict:
    """Orders per plan month summed over the principal's SKUs that have holding set. Blank (None) when nothing was
    calculated: none of its SKUs has holding set, or the run was saved before the 12-month plan."""
    if not planned or not months or older:
        return {"monthly_order_qty": None, "twelve_month_total": None}
    totals = [sum(s.monthly[i].order or 0 for s in planned) for i in range(months)]
    return {"monthly_order_qty": totals, "twelve_month_total": sum(totals)}


def _order_plan_totals(skus: list[SkuResult], planned: list[SkuResult], months: int) -> dict:
    """This month's order-plan purchase order and its totals per plan month: a month is an order month when any SKU
    with holding set orders in it (SKUs can have different cycles), None otherwise. All blank for a run saved before
    the order cycle setting; the monthly totals blank when no SKU has holding set."""
    if any(s.order_plan is None for s in skus):
        return {}
    out = {"plan_skus_to_order": _any_row(skus, lambda s: s.plan_status == SkuStatus.TO_ORDER),
           "plan_total_order_qty": sum(s.plan_order_qty or 0 for s in skus)}
    if not planned or not months:
        return out
    totals = [sum(s.order_plan[i].order or 0 for s in planned) if any(s.order_plan[i].order_month for s in planned)
              else None for i in range(months)]
    return {**out, "plan_monthly_order_qty": totals, "plan_twelve_month_total": sum(t or 0 for t in totals)}
