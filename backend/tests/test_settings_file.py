"""SKU settings as an Excel file (export, template, sample, read back for review), and the settings API per SKU."""
from datetime import date
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.main import create_app
from app.models import InputFileError, SkuSettingView
from app.settings_file import HEADERS, build_settings_export, parse_settings_file
from app.templates import build_sample, build_template

TODAY = date(2026, 12, 18)


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def _book(rows: list[list], headers: list[str] = HEADERS) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "SKU settings"
    ws.append(headers)
    for r in rows:
        ws.append(r)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def _setting(code, holding=60, moq=0, lead=7, cycle=4) -> dict:
    return {"sap_code": code, "holding_days": holding, "moq": moq, "lead_time_days": lead, "order_cycle_weeks": cycle}


def _view(code, name="Tea", principal="CFC", holding=60, moq=0, lead=7, cycle=4) -> SkuSettingView:
    return SkuSettingView(sap_code=code, description=name, supplier=principal, holding_days=holding, moq=moq,
                          lead_time_days=lead, order_cycle_weeks=cycle, saved=True)


def _codes(items):
    return [(s.sap_code, s.holding_days, s.moq, s.lead_time_days, s.order_cycle_weeks) for s in items]


# ---- reading the file ---------------------------------------------------------------------------------------------

def test_reads_each_sku_with_blanks_as_not_set():
    items = parse_settings_file(_book([["1001", "Tea", "CFC", 60, 100, 7, 2],
                                       ["1002", None, None, None, None, None, None]]))
    assert _codes(items) == [("1001", 60, 100, 7, 2), ("1002", None, 0, None, 4)]


def test_sap_codes_typed_as_numbers_read_as_text():
    items = parse_settings_file(_book([[3401211001, "Tea", "CFC", 60, 0, 7, 4], [3401211002.0, None, None, 30, 0, 7, 4]]))
    assert [s.sap_code for s in items] == ["3401211001", "3401211002"]


def test_name_and_principal_columns_are_optional():
    book = _book([["1001", 60, 0, 7, 4]],
                 headers=["SAP code", "Holding (days)", "MOQ (cartons)", "Lead time (days)", "Order cycle (weeks)"])
    assert _codes(parse_settings_file(book)) == [("1001", 60, 0, 7, 4)]


def test_names_the_rows_with_bad_values():
    with pytest.raises(InputFileError) as err:
        parse_settings_file(_book([["1001", "", "", 5, 0, 7, 4], ["1002", "", "", 60, -1, 7, 4],
                                   [None, "Tea", "CFC", 60, 0, 7, 4], ["1004", "", "", 60, 0, 7, 60]]))
    text = str(err.value)
    assert "Row 2: 1001: holding must be a whole number of days from 15 to 720, or blank." in text
    assert "Row 3: 1002: MOQ must be a whole number of cartons, 0 or more." in text
    assert "Row 4: the SAP code is blank." in text
    assert "Row 5: 1004: order cycle must be a whole number of weeks from 1 to 52." in text


def test_a_sku_twice_is_refused():
    with pytest.raises(InputFileError, match="Row 3: 1001 is already on row 2."):
        parse_settings_file(_book([["1001", "", "", 60, 0, 7, 4], [1001, "", "", 30, 0, 7, 4]]))


def test_a_file_without_the_headers_is_refused():
    with pytest.raises(InputFileError, match="SKU settings template"):
        parse_settings_file(_book([["CFC", 60]], headers=["Name", "Days"]))


def test_export_keeps_text_starting_with_equals_as_text_and_reads_it_back():
    content = build_settings_export([_view("=1", name="=SUM(A1)", principal="=HYPERLINK(\"x\")")])
    ws = load_workbook(BytesIO(content)).active
    assert [c.value for c in ws[1]] == HEADERS
    for cell in ws[2][:3]:
        assert cell.data_type == "s" and not str(cell.value).startswith("=")
    assert [s.sap_code for s in parse_settings_file(content)] == ["=1"]


def test_template_and_sample_read_back():
    name, content = build_template("settings", TODAY)
    assert name == "SKU settings template.xlsx"
    assert [c.value for c in load_workbook(BytesIO(content)).active[1]] == HEADERS
    name, content = build_sample("settings", TODAY)
    assert name == "SKU settings sample.xlsx"
    assert _codes(parse_settings_file(content)) == [("1000000001", 45, 10, 14, 4), ("1000000002", None, 0, None, 2)]


# ---- API -------------------------------------------------------------------------------------------------------------

def test_put_get_and_log(client):
    assert client.put("/api/settings", json=[_setting("1001", moq=50)]).status_code == 200
    [row] = client.get("/api/settings").json()
    assert (row["sap_code"], row["holding_days"], row["moq"], row["saved"]) == ("1001", 60, 50, True)
    assert (row["description"], row["supplier"]) == (None, None)   # in no plan yet
    log = client.get("/api/settings/log").json()
    assert {(e["sap_code"], e["field"]) for e in log} == {("1001", "holding_days"), ("1001", "moq"),
                                                          ("1001", "lead_time_days")}
    assert any(e["action"] == "SKU settings saved" for e in client.get("/api/audit").json())


def test_put_names_the_sap_code_of_a_bad_value(client):
    res = client.put("/api/settings", json=[_setting("1001", holding=5)])
    assert res.status_code == 422 and "1001" in res.json()["detail"]
    res = client.put("/api/settings", json=[{"supplier": "CFC", "holding_days": 60}])
    assert res.status_code == 422


def test_export_then_read_gives_the_saved_settings(client):
    client.put("/api/settings", json=[_setting("1001", moq=50), _setting("1002", holding=None, lead=None, cycle=2)])
    logged = len(client.get("/api/settings/log").json())
    res = client.get("/api/settings/export")
    assert res.status_code == 200
    assert "SKU settings" in res.headers["content-disposition"]
    read = client.post("/api/settings/read", files={"file": ("s.xlsx", res.content)})
    assert read.status_code == 200, read.text
    assert read.json() == [_setting("1001", moq=50), _setting("1002", holding=None, lead=None, cycle=2)]
    assert len(client.get("/api/settings/log").json()) == logged   # reading saves nothing


def test_read_reports_a_bad_file(client):
    res = client.post("/api/settings/read", files={"file": ("s.xlsx", b"not excel")})
    assert res.status_code == 422
    assert res.json()["detail"] == "Settings file: Could not read the file as an Excel .xlsx workbook."


def test_settings_template_and_sample_download(client):
    assert client.get("/api/templates/settings").status_code == 200
    assert client.get("/api/templates/settings/sample").status_code == 200


def test_delete_clears_the_settings_and_logs_it(client):
    client.put("/api/settings", json=[_setting("1001"), _setting("1002")])
    assert [s["saved"] for s in client.get("/api/settings").json()] == [True, True]
    res = client.delete("/api/settings/1001")
    assert res.status_code == 200, res.text
    assert [s["sap_code"] for s in res.json()] == ["1002"]
    log = client.get("/api/settings/log").json()
    assert (log[0]["sap_code"], log[0]["field"], log[0]["old_value"], log[0]["new_value"]) == (
        "1001", "deleted", 60, None)
    assert any(e["action"] == "SKU settings deleted" and e["detail"] == "1001"
               for e in client.get("/api/audit").json())


def test_delete_without_saved_settings_is_404(client):
    res = client.delete("/api/settings/9999")
    assert res.status_code == 404
    assert res.json()["detail"] == "9999 has no saved settings."


def test_delete_handles_codes_with_slashes(client):
    client.put("/api/settings", json=[_setting("A/1")])
    assert client.delete("/api/settings/A%2F1").status_code == 200
