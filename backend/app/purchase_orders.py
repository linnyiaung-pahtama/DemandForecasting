"""Purchase orders: a plan's next orders, one PO per principal.

A PO line is a plan row (SKU x region) whose order-plan next order is above 0: its cartons (plan_order_qty), whether
MOQ raised them, and the date of that order (the row's first order-plan order; the plan date if it has none). Rows
with holding not set (plan_order_qty None) and plans saved before the order plan have no lines.
"""
from datetime import date

from app.models import HoldingPlan, POLine, SkuResult

_CITY_ORDER = {"YGN": 0, "MDY": 1}


def _first_order_date(sku: SkuResult, plan_date: date) -> date:
    for month in sku.order_plan or []:
        if month.orders:
            return month.orders[0].date
    return plan_date


def lines_by_supplier(plan: HoldingPlan) -> dict[str, list[POLine]]:
    """Each principal's PO lines, principals by name, lines by SAP code then region (Yangon first)."""
    groups: dict[str, list[POLine]] = {}
    for sku in plan.skus:
        if not sku.plan_order_qty or sku.plan_order_qty <= 0:
            continue
        groups.setdefault(sku.supplier, []).append(POLine(
            sap_code=sku.sap_code, description=sku.description, city=sku.city, cartons=sku.plan_order_qty,
            packing_size=sku.packing_size, moq_applied=sku.plan_moq_applied,
            order_date=_first_order_date(sku, plan.plan_date)))
    return {supplier: sorted(lines, key=lambda l: (l.sap_code, _CITY_ORDER.get(l.city or "", 2)))
            for supplier, lines in sorted(groups.items())}


def po_order_date(lines: list[POLine]) -> date:
    """A PO's order date: the earliest of its lines'."""
    return min(line.order_date for line in lines)
