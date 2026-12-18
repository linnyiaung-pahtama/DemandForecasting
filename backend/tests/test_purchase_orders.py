"""PO lines from a plan: each plan row's next order (the order plan's first order), grouped by principal."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import HoldingPlan, POLine
from app.purchase_orders import lines_by_supplier, po_order_date
from tests.test_api import files, principal_rows, row


@pytest.fixture
def plan(db) -> HoldingPlan:
    """The fixture plan with holding set for CFC only: the other principals' rows have no order."""
    client = TestClient(create_app(**db))
    run = client.post("/api/runs", files=files()).json()
    client.put("/api/settings", json=principal_rows("CFC", 90, lead=7))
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


# ---- the PO Excel file ----

from io import BytesIO

from openpyxl import load_workbook

from app.export import build_po_export
from app.models import POStatusChange, PurchaseOrder


def _po(lines):
    return PurchaseOrder(id="PO-261211084740-3", run_id=261211084740, supplier="CFC", status="Approved",
                         order_date=date(2026, 12, 14), created_at="2026-12-15T10:02:00", lines=lines,
                         history=[POStatusChange(status="Draft", at="2026-12-15T10:02:00")])


def _line(code, city, cartons, packing):
    return POLine(sap_code=code, description=f"Item {code}", city=city, cartons=cartons, packing_size=packing,
                  moq_applied=False, order_date=date(2026, 12, 14))


def _sheet(po):
    return load_workbook(BytesIO(build_po_export(po)))["Purchase order"]


def test_po_export_lists_lines_and_total():
    ws = _sheet(_po([_line("100", "YGN", 3, 24), _line("100", "MDY", 2, 24)]))
    assert [[c.value for c in r] for r in ws["A1:B5"]][:2] == [["PO number", "PO-261211084740-3"],
                                                              ["Principal", "CFC"]]
    assert ws["B3"].value.date() == date(2026, 12, 14)
    assert ws["B4"].value == 261211084740 and ws["B5"].value == "Approved"
    assert ws["B4"].number_format == "0"   # not 2.61211E+11 in Excel
    assert [c.value for c in ws[7]] == ["SAP code", "Description", "Region", "Cartons", "Pieces"]
    assert [c.value for c in ws[8]] == ["100", "Item 100", "Yangon", 3, 72]
    assert [c.value for c in ws[9]] == ["100", "Item 100", "Mandalay", 2, 48]
    assert [c.value for c in ws[10]] == ["Total", None, None, 5, 120]


def test_po_export_skips_zero_lines():
    ws = _sheet(_po([_line("100", "YGN", 0, 24), _line("200", "YGN", 4, 12)]))
    assert ws["A8"].value == "200" and ws["A9"].value == "Total"


def test_po_export_pieces_blank_without_packing_size():
    ws = _sheet(_po([_line("100", None, 3, None)]))
    assert [c.value for c in ws[8]] == ["100", "Item 100", None, 3, None]
    assert ws["E9"].value is None


def test_po_export_text_is_made_safe():
    po = _po([_line("100", "YGN", 1, 1)]).model_copy(update={"supplier": "=HYPERLINK(1)"})
    assert _sheet(po)["B2"].value == "'=HYPERLINK(1)"
