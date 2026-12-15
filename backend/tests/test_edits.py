"""Edits on a submitted plan: applied on top of the plan as submitted, which itself never changes (no database)."""
from datetime import date

import pytest

from datetime import datetime

from app.edits import apply_edits, check_edits, merge_edits
from app.models import HoldingPlan, MonthPlan, OrderEdit, OrderLine, SkuResult


def _month(month: str, opening: float, demand: float, orders: list[tuple[date, int]], arrivals: float = 0.0) -> MonthPlan:
    lines = [OrderLine(date=d, qty=q) for d, q in orders]
    order = sum(q for _, q in orders)
    return MonthPlan(month=month, opening=opening, demand=demand, order=order, closing=opening + arrivals + order - demand,
                     order_month=bool(orders), orders=lines, arrivals=arrivals)


def _sku(code: str = "100", city: str | None = "YGN", holding: float | None = 30.0, moq: float = 0) -> SkuResult:
    jan = _month("2027-01", 10, 20, [(date(2027, 1, 4), 30), (date(2027, 1, 18), 20)], arrivals=5)
    feb = _month("2027-02", jan.closing, 25, [(date(2027, 2, 1), 25)])
    return SkuResult.model_construct(
        sap_code=code, city=city, supplier="CFC", description=f"Item {code}", moq=moq, holding_days=holding,
        order_plan=[jan, feb], plan_order_qty=30, plan_moq_applied=True, plan_status="TO_ORDER", edited=False)


def _plan(*skus: SkuResult) -> HoldingPlan:
    return HoldingPlan.model_construct(skus=list(skus), plan_counts={"TO_ORDER": len(skus), "NO_ORDER_NEEDED": 0,
                                                                     "HOLDING_NOT_SET": 0, "NO_DEMAND_DATA": 0,
                                                                     "ZERO_FORECAST": 0})


def test_an_edit_changes_that_order_its_month_and_the_stock_after_it():
    plan = _plan(_sku())
    out = apply_edits(plan, [OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 18), qty=50)])
    jan, feb = out.skus[0].order_plan
    second = jan.orders[1]
    assert (second.qty, second.original_qty) == (50, 20)
    assert jan.orders[0].original_qty is None          # not edited
    assert jan.order == 80 and jan.edited and not feb.edited
    assert jan.closing == 10 + 5 + 80 - 20               # opening + arrivals + order - demand
    assert feb.opening == jan.closing and feb.closing == jan.closing + 25 - 25
    assert feb.orders[0].qty == 25                       # later orders are not worked out again
    assert out.skus[0].edited


def test_the_plan_as_submitted_is_left_untouched():
    plan = _plan(_sku())
    apply_edits(plan, [OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 4), qty=0)])
    assert plan.skus[0].order_plan[0].orders[0].qty == 30
    assert plan.skus[0].plan_order_qty == 30


def test_editing_the_next_order_changes_the_rows_next_order_and_status():
    plan = _plan(_sku(), _sku("200"))
    out = apply_edits(plan, [OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 4), qty=0)])
    row = out.skus[0]
    assert row.plan_order_qty == 0 and not row.plan_moq_applied
    assert row.plan_status == "NO_ORDER_NEEDED"
    assert out.plan_counts["TO_ORDER"] == 1 and out.plan_counts["NO_ORDER_NEEDED"] == 1


def test_edits_match_rows_by_code_and_city():
    plan = _plan(_sku(city="YGN"), _sku(city="MDY"))
    out = apply_edits(plan, [OrderEdit(sap_code="100", city="MDY", date=date(2027, 2, 1), qty=7)])
    assert out.skus[0].order_plan[1].orders[0].qty == 25
    assert out.skus[1].order_plan[1].orders[0].qty == 7


def test_merge_keeps_real_changes_logs_them_and_drops_edits_set_back():
    plan = _plan(_sku(moq=25))
    at = datetime(2026, 12, 15, 10, 0)
    jan4, jan18 = date(2027, 1, 4), date(2027, 1, 18)
    current = [OrderEdit(sap_code="100", city="YGN", date=jan18, qty=50)]
    edits, log = merge_edits(plan, current, [
        OrderEdit(sap_code="100", city="YGN", date=jan4, qty=12),   # new edit, below the MOQ of 25
        OrderEdit(sap_code="100", city="YGN", date=jan18, qty=20),  # back to the submitted 20: edit removed
        OrderEdit(sap_code="100", city="YGN", date=date(2027, 2, 1), qty=25),  # no change: nothing logged
    ], at)
    assert edits == [OrderEdit(sap_code="100", city="YGN", date=jan4, qty=12)]
    assert [(e.date, e.original, e.old, e.new, e.below_moq) for e in log] == [
        (jan4, 30, 30, 12, True),
        (jan18, 20, 50, 20, True),   # 20 is below the MOQ of 25 too
    ]
    assert log[0].description == "Item 100" and log[0].supplier == "CFC" and log[0].at == at


def test_check_accepts_a_good_change_and_names_the_bad_ones():
    plan = _plan(_sku(), _sku("300", holding=None))
    check_edits(plan, [OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 4), qty=12)])
    bad = [
        (OrderEdit(sap_code="999", city="YGN", date=date(2027, 1, 4), qty=1), "999"),
        (OrderEdit(sap_code="100", city="MDY", date=date(2027, 1, 4), qty=1), "Mandalay"),
        (OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 5), qty=1), "no planned order on 5 Jan 2027"),
        (OrderEdit(sap_code="100", city="YGN", date=date(2027, 1, 4), qty=-1), "whole number"),
        (OrderEdit(sap_code="300", city="YGN", date=date(2027, 1, 4), qty=1), "holding"),
    ]
    for change, words in bad:
        with pytest.raises(ValueError, match=words):
            check_edits(plan, [change])
