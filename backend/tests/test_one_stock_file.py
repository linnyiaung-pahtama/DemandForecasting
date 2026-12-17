"""New plan with only one of the two stock files (PG Expiry Check, PDG Stock List): the other is optional once one is
uploaded, and the check suggests leaving out the SKUs the uploaded file doesn't cover (the other BU's)."""
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.templates import build_sample
from tests.helpers import make_sales_workbook

TODAY = date(2026, 12, 8)
CODES = ["9999900001", "9999900002", "9999900003", "9999900004"]   # 1-2: Principal A (PG); 3-4: Principal B (PDG)


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def _files(*stock: str) -> dict:
    files = {"data_file": ("f.xlsx", build_sample("forecast", TODAY)[1]),
             "sit_file": ("sit.xlsx", build_sample("sit", TODAY)[1]),
             "sales_file": ("s.xlsx", make_sales_workbook([["PG", "Yangon", "P", "B", c, "x", 2026, m, 240, 0]
                                                           for c in CODES for m in ("Sep", "Oct", "Nov")]))}
    for kind in stock:
        files[f"{kind}_file"] = (f"{kind}.xlsx", build_sample(kind, TODAY)[1])
    return files


def test_check_with_only_pg_suggests_leaving_out_the_pdg_skus(client):
    res = client.post("/api/inspect", files=_files("pg"))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["left_out_skus"] == ["9999900003", "9999900004"]
    assert body["pdg_file_name"] is None and body["stock"]["pdg"]["uploaded"] is False


def test_check_with_only_pdg_suggests_leaving_out_the_pg_skus(client):
    body = client.post("/api/inspect", files=_files("pdg")).json()
    assert body["left_out_skus"] == ["9999900001", "9999900002"]


def test_check_with_both_leaves_nothing_out(client):
    assert client.post("/api/inspect", files=_files("pg", "pdg")).json()["left_out_skus"] == []


def test_neither_stock_file_is_refused(client):
    res = client.post("/api/inspect", files=_files())
    assert res.status_code == 400
    assert res.json()["detail"] == "Upload the PG Expiry Check, the PDG Stock List, or both."


def test_plan_from_one_stock_file_records_the_other_as_not_uploaded(client):
    res = client.post("/api/runs", files=_files("pdg"),
                      data={"excluded_skus": '["9999900001", "9999900002"]'})
    assert res.status_code == 200, res.text
    run = res.json()
    assert run["pg_file_name"] is None and run["pdg_file_name"] == "pdg.xlsx"
    assert {s["sap_code"] for s in run["result"]["skus"]} == {"9999900003", "9999900004"}
