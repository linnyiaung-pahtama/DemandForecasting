"""Edits on a submitted plan. A submitted plan is frozen, but its order quantities can still be changed: each edit
sets one planned order (a row's order on one date) to a new quantity. The edits are kept apart and laid on top of the
plan as submitted to give the "updated order plan"; the submitted plan itself never changes. Later orders are not
worked out again: an edit changes that order only, and the stock after it (each month's closing and the next month's
opening) follows the edited quantities."""
from collections.abc import Iterable
from datetime import date, datetime

from app.cities import CITIES
from app.models import EditLogEntry, HoldingPlan, OrderEdit, OrderLine, SkuResult, SkuStatus

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
CITY_NAME = {"YGN": "Yangon", "MDY": "Mandalay"}


def _day(d: date) -> str:
    return f"{d.day} {MONTHS[d.month - 1]} {d.year}"


def row_key(sap_code: str, city: str | None) -> tuple[str, str]:
    return sap_code, city or ""


def _where(sap_code: str, city: str | None) -> str:
    return f"{sap_code} {CITY_NAME.get(city or '', '')}".strip()


def planned_order(sku: SkuResult, day: date) -> OrderLine | None:
    """The row's planned order on that date, if it has one."""
    for month in sku.order_plan or []:
        for order in month.orders:
            if order.date == day:
                return order
    return None


def check_edits(plan: HoldingPlan, changes: Iterable[OrderEdit]) -> None:
    """Raises ValueError naming the first change that can't be made to this plan (as submitted)."""
    rows = {row_key(s.sap_code, s.city): s for s in plan.skus}
    for change in changes:
        where = _where(change.sap_code, change.city)
        if change.city is not None and change.city not in CITIES:
            raise ValueError(f"{where}: the region must be Yangon or Mandalay.")
        sku = rows.get(row_key(change.sap_code, change.city))
        if sku is None:
            raise ValueError(f"{where}: this plan has no such row.")
        if sku.holding_days is None or not sku.order_plan:
            raise ValueError(f"{where}: its holding isn't set, so it has no orders to change.")
        if planned_order(sku, change.date) is None:
            raise ValueError(f"{where}: there is no planned order on {_day(change.date)}.")
        if change.qty < 0:
            raise ValueError(f"{where} {_day(change.date)}: the quantity must be a whole number of cartons, 0 or more.")


def merge_edits(plan: HoldingPlan, current: Iterable[OrderEdit], changes: Iterable[OrderEdit],
                at: datetime) -> tuple[list[OrderEdit], list[EditLogEntry]]:
    """The plan's edits after the changes (checked already), and a log line per order whose quantity changed. A change
    back to the submitted quantity removes that order's edit; a change to the quantity it has already logs nothing.
    `plan` is the plan as submitted."""
    rows = {row_key(s.sap_code, s.city): s for s in plan.skus}
    edits = {(row_key(e.sap_code, e.city), e.date): e for e in current}
    log: list[EditLogEntry] = []
    for change in changes:
        key = (row_key(change.sap_code, change.city), change.date)
        sku = rows[key[0]]
        submitted = planned_order(sku, change.date)
        assert submitted is not None   # check_edits ran first
        before = edits[key].qty if key in edits else submitted.qty
        if change.qty == before:
            continue
        if change.qty == submitted.qty:
            edits.pop(key, None)
        else:
            edits[key] = OrderEdit(sap_code=sku.sap_code, city=sku.city, date=change.date, qty=change.qty)
        log.append(EditLogEntry(at=at, sap_code=sku.sap_code, city=sku.city, description=sku.description,
                                supplier=sku.supplier, date=change.date, original=submitted.qty, old=before,
                                new=change.qty, below_moq=0 < change.qty < sku.moq))
    return list(edits.values()), log


def apply_edits(plan: HoldingPlan, edits: Iterable[OrderEdit]) -> HoldingPlan:
    """A copy of the plan with the edits laid on top (the updated order plan); the plan given is left as it was."""
    by_row: dict[tuple[str, str], dict[date, int]] = {}
    for e in edits:
        by_row.setdefault(row_key(e.sap_code, e.city), {})[e.date] = e.qty
    if not by_row:
        return plan
    out = plan.model_copy(deep=True)
    for sku in out.skus:
        changes = by_row.get(row_key(sku.sap_code, sku.city))
        if not changes or not sku.order_plan or sku.holding_days is None:
            continue
        stock = None
        for month in sku.order_plan:
            if stock is not None:
                month.opening = stock
            for order in month.orders:
                if order.date in changes and changes[order.date] != order.qty:
                    order.original_qty = order.qty
                    order.qty = changes[order.date]
                    order.moq_applied = False
                    month.edited = True
            if month.edited:
                month.order = sum(o.qty for o in month.orders)
                month.moq_applied = any(o.moq_applied for o in month.orders)
            month.closing = month.opening + (month.arrivals or 0) + (month.order or 0) - month.demand
            stock = month.closing
        sku.edited = any(m.edited for m in sku.order_plan)
        refresh_row(sku)
    refresh_counts(out)
    return out


def refresh_row(sku: SkuResult) -> None:
    """After a row's orders changed: its this-month order (the first) and its order-plan status follow them."""
    first = next((o for m in sku.order_plan or [] for o in m.orders), None)
    if first is not None:
        sku.plan_order_qty = first.qty
        sku.plan_moq_applied = first.moq_applied
    if sku.plan_status in (SkuStatus.TO_ORDER, SkuStatus.NO_ORDER_NEEDED):
        sku.plan_status = SkuStatus.TO_ORDER if (sku.plan_order_qty or 0) > 0 else SkuStatus.NO_ORDER_NEEDED


def refresh_counts(plan: HoldingPlan) -> None:
    """The order-plan counts worked out again from the rows (a new dict, so a copied plan's counts aren't shared)."""
    if plan.plan_counts is None:
        return
    counts = {k: 0 for k in plan.plan_counts}
    for sku in plan.skus:
        if sku.plan_status is not None:
            key = sku.plan_status.value if hasattr(sku.plan_status, "value") else str(sku.plan_status)
            counts[key] = counts.get(key, 0) + 1
    counts["ZERO_FORECAST"] = plan.plan_counts.get("ZERO_FORECAST", 0)
    plan.plan_counts = counts
