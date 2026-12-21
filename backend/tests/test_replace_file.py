"""Replace one input file of a draft plan (Actual Sales, PG Expiry Check, PDG Stock List or Stock in Transit) and
recalculate it in place, keeping its plan date, the SKUs left out and its commits. A new Sales Forecast needs a new
plan."""
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.templates import build_sample
from tests.helpers import PG_HEADERS, make_pdg_workbook, make_pg_workbook, make_sales_workbook, make_sit_workbook

TODAY = date(2026, 12, 8)
CODES = ["9999900001", "9999900002", "9999900003", "9999900004"]   # 1-2: Principal A (PG); 3-4: Principal B (PDG)


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def _sales(qty: float) -> bytes:
    return make_sales_workbook([["PG", "Yangon", "P", "B", c, "x", 2026, m, qty, 0]
                                for c in CODES for m in ("Sep", "Oct", "Nov")])


def _files(*stock: str) -> dict:
    files = {"data_file": ("f.xlsx", build_sample("forecast", TODAY)[1]),
             "sit_file": ("sit.xlsx", build_sample("sit", TODAY)[1]),
             "sales_file": ("s.xlsx", _sales(240))}
    for kind in stock:
        files[f"{kind}_file"] = (f"{kind}.xlsx", build_sample(kind, TODAY)[1])
    return files


def _plan(client, *stock: str, **data) -> dict:
    res = client.post("/api/runs", files=_files(*stock), data=data)
    assert res.status_code == 200, res.text
    return res.json()


def _replace(client, run_id: int, kind: str, name: str, content: bytes):
    return client.post(f"/api/runs/{run_id}/files/{kind}", files={"file": (name, content)})


def _sku(run: dict, code: str) -> dict:
    return next(s for s in run["parsed"]["skus"] if s["sap_code"] == code)


def test_new_pg_report_replaces_only_the_pg_stock(client):
    run = _plan(client, "pg", "pdg")
    new_pg = make_pg_workbook([["9999900001", "DC-YGN01", "", 0, "CTN", 100, None, None]])
    res = _replace(client, run["id"], "pg", "pg new.xlsx", new_pg)
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["id"] == run["id"] and after["pg_file_name"] == "pg new.xlsx"
    one, two, three = (_sku(after, c) for c in CODES[:3])
    assert (one["pg_sellable"], one["pg_non_sellable"], one["sellable"]) == (100, 0, 100)
    assert (two["pg_sellable"], two["sellable"]) == (0, 0)
    assert three["pdg_sellable"] == _sku(run, "9999900003")["pdg_sellable"] == 26   # PDG stock is kept
    assert three["sellable"] == 26
    # The new report has no BranchName column: all of it is Yangon, and the plan says so.
    assert one["cities"]["YGN"]["pg_sellable"] == 100 and one["cities"]["MDY"]["pg_sellable"] == 0
    messages = [w["message"] for w in after["stock"]["warnings"]]
    assert "PG Expiry Check has no BranchName column; all its stock counts as Yangon" in messages
    assert after["stock"]["pg"]["sellable_cartons"] == 100 and after["stock"]["pg"]["skus_with_stock"] == 1
    assert after["stock"]["pdg"] == run["stock"]["pdg"]
    assert after["result"]["plan_date"] == run["result"]["plan_date"]


def test_a_replaced_stock_report_uses_the_warehouse_list_as_it_is_now(client):
    run = _plan(client, "pg", "pdg")
    new_pg = make_pg_workbook([["9999900001", "WX-NEW", "", 0, "CTN", 30, None, None]])
    before = _replace(client, run["id"], "pg", "pg1.xlsx", new_pg).json()
    assert _sku(before, "9999900001")["pg_non_sellable"] == 30
    client.put("/api/warehouses", json=[{"source": "PG", "name": "wx-new", "sellable": True}])
    after = _replace(client, run["id"], "pg", "pg2.xlsx", new_pg).json()
    assert _sku(after, "9999900001")["pg_sellable"] == 30
    assert not any("WX-NEW" in w["message"] for w in after["stock"]["warnings"])


def test_new_pdg_report_keeps_the_pg_warnings_and_drops_the_old_pdg_ones(client):
    run = _plan(client, "pg", "pdg")
    first = _replace(client, run["id"], "pdg", "pdg1.xlsx",
                     make_pdg_workbook([["9999900003", "d", "Odd Warehouse", None, 1, 5, None]]))
    assert first.status_code == 200, first.text
    assert any("Odd Warehouse (5 ctns)" in w["message"] for w in first.json()["stock"]["warnings"])
    second = _replace(client, run["id"], "pdg", "pdg2.xlsx",
                      make_pdg_workbook([["9999900003", "d", "DC-YGN01", None, 1, 7, None]])).json()
    messages = [w["message"] for w in second["stock"]["warnings"]]
    assert not any("Odd Warehouse" in m for m in messages)
    assert _sku(second, "9999900003")["pdg_sellable"] == 7
    assert _sku(second, "9999900001")["pg_sellable"] == _sku(run, "9999900001")["pg_sellable"]


def test_a_plan_from_one_stock_report_can_add_the_other(client):
    run = _plan(client, "pg")
    res = _replace(client, run["id"], "pdg", "pdg.xlsx", build_sample("pdg", TODAY)[1])
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["pdg_file_name"] == "pdg.xlsx" and after["stock"]["pdg"]["uploaded"] is True


def test_new_actual_sales_replace_the_sales(client):
    run = _plan(client, "pg", "pdg")
    res = _replace(client, run["id"], "sales", "sales new.xlsx", _sales(480))
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["sales_file_name"] == "sales new.xlsx"
    assert after["actual"] != run["actual"]
    assert after["parsed"] == run["parsed"]


def test_new_stock_in_transit_keeps_the_commits(client):
    run = _plan(client, "pg", "pdg")
    plan_date = date.fromisoformat(run["result"]["plan_date"])
    week = (plan_date - timedelta(days=plan_date.weekday()) + timedelta(days=14)).isoformat()
    commit = {"sap_code": "9999900002", "cartons": 9, "arrival_week": week, "region": "YGN"}
    assert client.put(f"/api/runs/{run['id']}/commits", json=[commit]).status_code == 200
    sit = make_sit_workbook([["9999900002", "Principal A", "x", 0, 0, 0, 0, 0, 33]],
                            headers=["SAP Code", "By Principal", "Description", "Dec W1 Arrival", "Dec W2 Arrival",
                                     "Dec W3 Arrival", "Dec W4 Arrival", "Dec W5 Arrival", "Jan W1 Arrival"])
    res = _replace(client, run["id"], "sit", "sit new.xlsx", sit)
    assert res.status_code == 200, res.text
    after = res.json()
    assert after["sit_file_name"] == "sit new.xlsx"
    two = _sku(after, "9999900002")
    assert two["sit"] == 42   # 33 from the new file + the 9-carton commit
    assert [c["sap_code"] for c in after["parsed"]["commits"]] == ["9999900002"]
    assert _sku(after, "9999900001")["sit"] == 0    # its 30 came from the old file
    assert after["stock"]["sit"]["skus_with_sit"] == 1


def test_left_out_skus_stay_out(client):
    run = _plan(client, "pg", "pdg", excluded_skus='["9999900004"]')
    after = _replace(client, run["id"], "sales", "s2.xlsx", _sales(100)).json()
    assert "9999900004" not in {s["sap_code"] for s in after["result"]["skus"]}
    assert [s["sap_code"] for s in after["parsed"]["excluded_skus"]] == ["9999900004"]


def test_replacing_is_recorded_in_the_audit_trail(client):
    run = _plan(client, "pg", "pdg")
    _replace(client, run["id"], "pg", "pg new.xlsx", build_sample("pg", TODAY)[1])
    entries = client.get("/api/audit").json()
    assert any(e["action"] == "Input file replaced" and "PG Expiry Check: pg new.xlsx" in e["detail"] for e in entries)


def test_the_sales_forecast_cant_be_replaced(client):
    run = _plan(client, "pg", "pdg")
    res = _replace(client, run["id"], "forecast", "f.xlsx", build_sample("forecast", TODAY)[1])
    assert res.status_code == 422
    assert res.json()["detail"] == "A new Sales Forecast needs a new plan: make one on New plan."


def test_an_unreadable_file_changes_nothing(client):
    run = _plan(client, "pg", "pdg")
    res = _replace(client, run["id"], "pg", "bad.xlsx", make_pg_workbook([], headers=["Nothing"] + PG_HEADERS[1:2]))
    assert res.status_code == 400
    assert res.json()["detail"].startswith("PG Expiry Check: ")
    assert client.get(f"/api/runs/{run['id']}").json()["pg_file_name"] == "pg.xlsx"


def test_a_submitted_plan_is_frozen(client):
    run = _plan(client, "pg", "pdg")
    client.post(f"/api/runs/{run['id']}/save")
    assert client.post(f"/api/runs/{run['id']}/submit").status_code == 200
    res = _replace(client, run["id"], "sales", "s2.xlsx", _sales(100))
    assert res.status_code == 409
    assert "can't be changed" in res.json()["detail"]
