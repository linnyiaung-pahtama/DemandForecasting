from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.models import InputFileError, Warehouse
from app.warehouse_seed import STARTING_WAREHOUSES
from app.warehouses import build_warehouse_export, parse_warehouse_file, warehouse_key, warehouse_lookup


def _file(rows: list[list], headers=("File", "Warehouse", "Sellable")) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.append(list(headers))
    for r in rows:
        ws.append(r)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


# ---- matching and the list file ----------------------------------------------------------------

def test_key_ignores_case_and_runs_of_spaces_including_non_breaking_ones():
    assert warehouse_key("Damage\xa0Warehouse\xa0\xa0Pinlon - Yangon ") == warehouse_key("damage warehouse pinlon - YANGON")


def test_lookup_is_by_file_and_key():
    look = warehouse_lookup([Warehouse(source="PG", name="DC-YGN01", sellable=True),
                             Warehouse(source="PDG", name="DC-YGN01", sellable=False)])
    assert look[("PG", "dc-ygn01")] is True and look[("PDG", "dc-ygn01")] is False


def test_file_reads_rows_with_yes_no_and_sellable_words():
    items = parse_warehouse_file(_file([["PG", "WX-1", "Yes"], ["pdg", " Event  Warehouse ", "Non-Sellable"],
                                        ["PG", "WX-2", "sellable"], ["PG", "WX-3", "N"]]))
    assert [(w.source, w.name, w.sellable) for w in items] == [
        ("PG", "WX-1", True), ("PDG", "Event Warehouse", False), ("PG", "WX-2", True), ("PG", "WX-3", False)]


def test_file_refuses_bad_rows_naming_them():
    with pytest.raises(InputFileError) as e:
        parse_warehouse_file(_file([["PG", "WX-1", "Yes"], ["PG", "wx-1", "No"], ["XX", "A", "Yes"],
                                    ["PG", None, "Yes"], ["PDG", "B", "maybe"]]))
    msg = str(e.value)
    assert "Row 3: PG wx-1 is already on row 2." in msg
    assert "Row 4: File must be PG or PDG." in msg
    assert "Row 5: the warehouse is blank." in msg
    assert "Row 6: Sellable must be Yes or No." in msg


def test_file_without_headers_or_rows_is_refused():
    with pytest.raises(InputFileError, match="No header row with File, Warehouse and Sellable"):
        parse_warehouse_file(_file([["PG", "A", "Yes"]], headers=("a", "b", "c")))
    with pytest.raises(InputFileError, match="No warehouses were found"):
        parse_warehouse_file(_file([]))
    with pytest.raises(InputFileError, match="Could not read"):
        parse_warehouse_file(b"nope")


def test_export_reads_back_and_keeps_formula_like_names_as_text():
    rows = [Warehouse(source="PG", name="=WX", sellable=True), Warehouse(source="PDG", name="Event", sellable=False)]
    data = build_warehouse_export(rows)
    ws = load_workbook(BytesIO(data)).active
    assert [c.value for c in ws[1]] == ["File", "Warehouse", "Sellable"]
    assert [c.value for c in ws[3]] == ["PDG", "Event", "No"]
    assert parse_warehouse_file(data) == rows


def test_starting_list_has_every_warehouse_of_the_december_files():
    pg = [n for s, n, _ in STARTING_WAREHOUSES if s == "PG"]
    pdg = {n: v for s, n, v in STARTING_WAREHOUSES if s == "PDG"}
    assert len(pg) == 132 and len(pdg) == 13
    assert pdg["Damage Warehouse Pinlon - Yangon"] is False and pdg["DC-YGN01"] is True
    assert ("PG", "WR-YGN02", False) in STARTING_WAREHOUSES and ("PG", "DC-YGN01", True) in STARTING_WAREHOUSES


# ---- storage -----------------------------------------------------------------------------------

def test_a_new_database_starts_with_the_list_once(db):
    from app.repository import Repository
    repo = Repository(**db)
    assert len(repo.get_warehouses()) == 145
    assert [a.action for a in repo.get_audit()] == ["Warehouse list filled"]
    assert repo.get_audit()[0].detail == "132 PG, 13 PDG"
    for w in repo.get_warehouses():
        repo.delete_warehouse(w.source, w.name)
    assert Repository(**db).get_warehouses() == []   # not filled again


def test_the_list_is_filled_once_even_when_the_flag_is_already_being_set(db):
    # a second process that starts while the first is filling finds the flag taken and adds no audit line
    from app.db import _fill_warehouses, connect
    from app.repository import Repository
    Repository(**db)
    with connect(**db) as conn:
        conn.execute("DELETE FROM app_flags WHERE name = 'warehouses_filled'")
        conn.execute("INSERT INTO app_flags (name, at) VALUES ('warehouses_filled', 'x')")
        _fill_warehouses(conn)
        assert conn.execute("SELECT count(*) AS n FROM audit_log").fetchone()["n"] == 1


def test_save_adds_changes_and_reports_only_real_changes(db):
    from app.repository import Repository
    repo = Repository(**db)
    changes = repo.save_warehouses([Warehouse(source="PG", name="WX-NEW", sellable=True),
                                    Warehouse(source="PG", name="wr-ygn02", sellable=True),
                                    Warehouse(source="PG", name="DC-YGN01", sellable=True)])
    assert changes == ["PG WX-NEW added: sellable", "PG WR-YGN02: non-sellable → sellable"]
    stored = {(w.source, w.name): w.sellable for w in repo.get_warehouses()}
    assert stored[("PG", "WX-NEW")] is True and stored[("PG", "WR-YGN02")] is True   # name kept as first written
    assert len(stored) == 146


def test_delete_says_whether_there_was_one(db):
    from app.repository import Repository
    repo = Repository(**db)
    assert repo.delete_warehouse("PDG", "event  WAREHOUSE - yangon") is True
    assert repo.delete_warehouse("PDG", "Event Warehouse - Yangon") is False


# ---- API ---------------------------------------------------------------------------------------

@pytest.fixture
def client(db):
    from app.main import create_app
    return TestClient(create_app(**db))


def test_api_lists_saves_and_deletes_with_audit_lines(client):
    listed = client.get("/api/warehouses").json()
    assert len(listed) == 145 and listed[0]["source"] == "PG" and listed[-1]["source"] == "PDG"
    res = client.put("/api/warehouses", json=[{"source": "PG", "name": "  WX-NEW ", "sellable": False}])
    assert res.status_code == 200 and {"source": "PG", "name": "WX-NEW", "sellable": False} in res.json()
    res = client.delete("/api/warehouses/PG/WX-NEW")
    assert res.status_code == 200 and len(res.json()) == 145
    assert client.delete("/api/warehouses/PG/WX-NEW").status_code == 404
    actions = [(a["action"], a["detail"]) for a in client.get("/api/audit").json()]
    assert actions[:2] == [("Warehouse deleted", "PG WX-NEW"), ("Warehouse list saved", "PG WX-NEW added: non-sellable")]


def test_api_refuses_a_bad_warehouse(client):
    assert client.put("/api/warehouses", json=[{"source": "XX", "name": "A", "sellable": True}]).status_code == 422
    res = client.put("/api/warehouses", json=[{"source": "PG", "name": "   ", "sellable": True}])
    assert res.status_code == 422 and "warehouse" in res.json()["detail"].lower()


def test_api_reads_a_file_without_saving_and_exports_the_list(client):
    res = client.post("/api/warehouses/read", files={"file": ("w.xlsx", _file([["PG", "WX-9", "No"]]))})
    assert res.json() == [{"source": "PG", "name": "WX-9", "sellable": False}]
    assert len(client.get("/api/warehouses").json()) == 145
    bad = client.post("/api/warehouses/read", files={"file": ("w.xlsx", b"x")})
    assert bad.status_code == 422 and bad.json()["detail"].startswith("Warehouse file: ")
    exported = client.get("/api/warehouses/export")
    assert len(parse_warehouse_file(exported.content)) == 145


def test_api_template_and_sample(client):
    assert parse_warehouse_file(client.get("/api/templates/warehouses/sample").content)
    ws = load_workbook(BytesIO(client.get("/api/templates/warehouses").content)).active
    assert [c.value for c in ws[1]] == ["File", "Warehouse", "Sellable"]
