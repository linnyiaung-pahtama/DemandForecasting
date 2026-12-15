"""Importing a longer sales export into the sales history (Data hub)."""
import pytest
from fastapi.testclient import TestClient

from app.history_import import import_history
from app.main import create_app
from app.models import InputFileError
from app.sales import parse_sales
from tests.helpers import make_sales_workbook
from tests.test_api import files

ROW = lambda branch, code, y, m, qty: ["C", branch, "P", "B", code, "item", y, m, qty, 0]


def test_pieces_become_cartons_by_city_for_complete_months():
    export = parse_sales(make_sales_workbook([
        ROW("Yangon", "100", 2026, 5, 240), ROW("Mandalay", "100", 2026, 5, 120), ROW("Bago", "100", 2026, 6, 24),
        ROW("Yangon", "100", 2026, 7, 12),  # the current month: not complete, left out
        ROW("Yangon", "200", 2026, 5, 10),  # no packing size
        ROW("Yangon", "300", 2026, 5, 10),  # not in the latest plan
    ]))
    result = import_history(export, {"100": 12, "200": None}, before="2026-07", by_city=True)
    assert result.history == {("100", "YGN"): {"2026-05": 20, "2026-06": 2}, ("100", "MDY"): {"2026-05": 10}}
    assert result.months == ["2026-05", "2026-06"] and result.skipped == ["200", "300"]


def test_without_regions_the_months_are_kept_combined():
    export = parse_sales(make_sales_workbook([["100", 2026, 5, 24]], headers=["itemCode", "Year", "Month", "Qty"]))
    assert import_history(export, {"100": 12}, before="2026-07", by_city=False).history == {("100", ""): {"2026-05": 2}}


def test_a_plan_split_by_region_needs_the_branch_column():
    export = parse_sales(make_sales_workbook([["100", 2026, 5, 24]], headers=["itemCode", "Year", "Month", "Qty"]))
    with pytest.raises(InputFileError, match="BranchName"):
        import_history(export, {"100": 12}, before="2026-07", by_city=True)


def test_nothing_usable():
    export = parse_sales(make_sales_workbook([ROW("Yangon", "300", 2026, 5, 10)]))
    with pytest.raises(InputFileError, match="none of its items"):
        import_history(export, {"100": 12}, before="2026-07", by_city=True)


def test_import_over_the_api(db):
    client = TestClient(create_app(**db))
    assert client.post("/api/history", files={"file": ("h.xlsx", b"nope")}).status_code == 422  # no plan yet
    run = client.post("/api/runs", files=files()).json()
    code = next(s["sap_code"] for s in run["result"]["skus"])
    sales = make_sales_workbook([ROW("Yangon", code, 2025, m, 100) for m in range(1, 13)])
    r = client.post("/api/history", files={"file": ("history.xlsx", sales)})
    assert r.status_code == 200 and r.json()["months"] == [f"2025-{m:02d}" for m in range(1, 13)]
    assert "2025-01" in client.get("/api/history").json()["months"]
    assert client.get("/api/audit").json()[0]["action"] == "Sales history imported"
    assert client.post("/api/history", files={"file": ("h.xlsx", b"nope")}).status_code == 422
