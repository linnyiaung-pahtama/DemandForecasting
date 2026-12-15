"""PO lines from a plan: each plan row's next order (the order plan's first order), grouped by principal."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import HoldingPlan, POLine
from app.purchase_orders import lines_by_supplier, po_order_date
from tests.test_api import files, row


@pytest.fixture
def plan(db) -> HoldingPlan:
    """The fixture plan with holding set for CFC only: the other principals' rows have no order."""
    client = TestClient(create_app(**db))
    run = client.post("/api/runs", files=files()).json()
    client.put("/api/settings", json=[row("CFC", 90, lead=7)])
    return HoldingPlan.model_validate(client.post(f"/api/runs/{run['id']}/recalculate").json()["result"])


def test_lines_only_for_rows_with_an_order(plan):
    groups = lines_by_supplier(plan)
    assert list(groups) == ["CFC"]
    assert groups["CFC"] and all(line.cartons > 0 for line in groups["CFC"])


def test_line_copies_the_rows_next_order(plan):
    line = lines_by_supplier(plan)["CFC"][0]
    sku = next(s for s in plan.skus if s.sap_code == line.sap_code and s.city == line.city)
    first = next(o for m in sku.order_plan for o in m.orders)
    assert line.cartons == sku.plan_order_qty
    assert line.moq_applied == sku.plan_moq_applied
    assert line.order_date == first.date
    assert line.packing_size == sku.packing_size
    assert line.description == sku.description


def test_lines_sorted_by_code_then_yangon_first(plan):
    keys = [(line.sap_code, line.city) for line in lines_by_supplier(plan)["CFC"]]
    assert keys == sorted(keys, key=lambda k: (k[0], {"YGN": 0, "MDY": 1}.get(k[1], 2)))


def test_po_order_date_is_the_earliest_line():
    def line(d):
        return POLine(sap_code="1", description="x", city="YGN", cartons=1, packing_size=None, moq_applied=False,
                      order_date=d)
    assert po_order_date([line(date(2026, 11, 2)), line(date(2026, 10, 19))]) == date(2026, 10, 19)


def test_old_run_without_order_plan_has_no_lines(plan):
    old = plan.model_copy(update={"skus": [s.model_copy(update={"order_plan": None, "plan_order_qty": None})
                                           for s in plan.skus]})
    assert lines_by_supplier(old) == {}
