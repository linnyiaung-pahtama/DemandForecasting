"""Principal settings as an Excel file (export, template, sample, read back for review) and deleting a principal's
settings."""
from datetime import date
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.main import create_app
from app.models import InputFileError, SupplierSettings
from app.settings_file import HEADERS, build_settings_export, parse_settings_file
from app.templates import build_sample, build_template

TODAY = date(2026, 12, 18)


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def _book(rows: list[list], headers: list[str] = HEADERS) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Principal settings"
    ws.append(headers)
    for r in rows:
        ws.append(r)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def _setting(name, holding=60, moq=0, lead=7, cycle=4) -> dict:
    return {"supplier": name, "holding_days": holding, "moq": moq, "lead_time_days": lead, "order_cycle_weeks": cycle}


# ---- reading the file ---------------------------------------------------------------------------------------------

def test_reads_each_principal_with_blanks_as_not_set():
    items = parse_settings_file(_book([["CFC", 60, 100, 7, 2], ["OMI", None, None, None, None]]))
    assert [(s.supplier, s.holding_days, s.moq, s.lead_time_days, s.order_cycle_weeks) for s in items] == [
        ("CFC", 60, 100, 7, 2), ("OMI", None, 0, None, 4)]


def test_names_the_rows_with_bad_values():
    with pytest.raises(InputFileError) as err:
        parse_settings_file(_book([["CFC", 5, 0, 7, 4], ["OMI", 60, -1, 7, 4], [None, 60, 0, 7, 4],
                                   ["Aurora", 60, 0, 7, 60]]))
    text = str(err.value)
    assert "Row 2: CFC: holding must be a whole number of days from 15 to 720, or blank." in text
    assert "Row 3: OMI: MOQ must be a whole number of cartons, 0 or more." in text
    assert "Row 4: the principal is blank." in text
    assert "Row 5: Aurora: order cycle must be a whole number of weeks from 1 to 52." in text


def test_a_principal_twice_is_refused():
    with pytest.raises(InputFileError, match="Row 3: CFC is already on row 2."):
        parse_settings_file(_book([["CFC", 60, 0, 7, 4], ["CFC", 30, 0, 7, 4]]))


def test_a_file_without_the_headers_is_refused():
    with pytest.raises(InputFileError, match="Principal settings template"):
        parse_settings_file(_book([["CFC", 60]], headers=["Name", "Days"]))


def test_export_keeps_a_name_starting_with_equals_as_text_and_reads_it_back():
    content = build_settings_export([SupplierSettings(supplier="=HYPERLINK(\"x\")", holding_days=60, moq=0,
                                                      lead_time_days=None, order_cycle_weeks=4)])
    cell = load_workbook(BytesIO(content)).active["A2"]
    assert cell.data_type == "s" and not str(cell.value).startswith("=")
    assert [s.supplier for s in parse_settings_file(content)] == ["=HYPERLINK(\"x\")"]


def test_template_and_sample_read_back():
    name, content = build_template("settings", TODAY)
    assert name == "Principal settings template.xlsx"
    assert [c.value for c in load_workbook(BytesIO(content)).active[1]] == HEADERS
    name, content = build_sample("settings", TODAY)
    assert name == "Principal settings sample.xlsx"
    assert {s.supplier for s in parse_settings_file(content)} == {"Sample Principal A", "Sample Principal B"}


# ---- API -------------------------------------------------------------------------------------------------------------

def test_export_then_read_gives_the_saved_settings(client):
    client.put("/api/settings", json=[_setting("CFC", moq=50), _setting("OMI", holding=None, lead=None, cycle=2)])
    logged = len(client.get("/api/settings/log").json())
    res = client.get("/api/settings/export")
    assert res.status_code == 200
    assert "Principal settings" in res.headers["content-disposition"]
    read = client.post("/api/settings/read", files={"file": ("s.xlsx", res.content)})
    assert read.status_code == 200, read.text
    assert read.json() == [_setting("CFC", moq=50), _setting("OMI", holding=None, lead=None, cycle=2)]
    # reading saves nothing
    assert len(client.get("/api/settings/log").json()) == logged


def test_read_reports_a_bad_file(client):
    res = client.post("/api/settings/read", files={"file": ("s.xlsx", b"not excel")})
    assert res.status_code == 422
    assert res.json()["detail"] == "Settings file: Could not read the file as an Excel .xlsx workbook."


def test_settings_template_and_sample_download(client):
    assert client.get("/api/templates/settings").status_code == 200
    assert client.get("/api/templates/settings/sample").status_code == 200


def test_delete_clears_the_settings_and_logs_it(client):
    client.put("/api/settings", json=[_setting("CFC"), _setting("OMI")])
    assert [s["saved"] for s in client.get("/api/settings").json()] == [True, True]
    res = client.delete("/api/settings/CFC")
    assert res.status_code == 200, res.text
    assert [s["supplier"] for s in res.json()] == ["OMI"]
    log = client.get("/api/settings/log").json()
    assert (log[0]["supplier"], log[0]["field"], log[0]["old_value"], log[0]["new_value"]) == ("CFC", "deleted", 60, None)
    assert any(e["action"] == "Principal settings deleted" and e["detail"] == "CFC"
               for e in client.get("/api/audit").json())


def test_delete_without_saved_settings_is_404(client):
    res = client.delete("/api/settings/Nobody")
    assert res.status_code == 404
    assert res.json()["detail"] == "Nobody has no saved settings."


def test_delete_handles_names_with_slashes(client):
    client.put("/api/settings", json=[_setting("A/B Foods")])
    assert client.delete("/api/settings/A%2FB%20Foods").status_code == 200
