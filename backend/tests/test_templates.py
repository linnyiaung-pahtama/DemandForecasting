"""Template downloads for the inputs the planners prepare (Sales Forecast, PG Expiry Check, PDG Stock List, Stock in
Transit): each one, filled in, reads cleanly with the app's own parser."""
from datetime import date
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.main import create_app
from app.months import next_months
from app.parsing import parse_input
from app.sit import parse_sit
from app.stock import parse_pdg, parse_pg
from app.templates import build_template
from app.weekly import forecast_weeks
from tests.helpers import make_sales_workbook

TODAY = date(2026, 12, 8)


def _fill(content: bytes, value_for) -> bytes:
    """The template with one data row under its header row (the first row with a header in it, from the top, that
    value_for gives a value): value_for(header) -> the cell's value, or None to leave it blank."""
    wb = load_workbook(BytesIO(content))
    ws = wb["Data"] if "Data" in wb.sheetnames else wb.worksheets[0]
    header_row = next(r for r in ws.iter_rows(min_row=1, max_row=10)
                      if any(c.value is not None and value_for(str(c.value)) is not None for c in r))
    target = ws.max_row + 1
    for c in header_row:
        if c.value is not None and (v := value_for(str(c.value))) is not None:
            ws.cell(row=target, column=c.column, value=v)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def _forecast_row(header: str):
    return {"SAP Code": "1001", "By Principal": "A", "Description": "Tea", "UOM": 24}.get(
        header, 10 if " IMS week " in header else None)


def test_sales_forecast_template_reads_as_a_weekly_forecast_from_this_month():
    name, content = build_template("forecast", TODAY)
    assert name == "Sales Forecast template.xlsx"
    parsed = parse_input(_fill(content, _forecast_row))
    assert parsed.mtd_month == "2026-12" and parsed.default_plan_date == date(2026, 12, 8)  # MTD 1-7 Dec
    assert parsed.warnings == []
    (sku,) = parsed.skus
    assert (sku.sap_code, sku.supplier, sku.packing_size) == ("1001", "A", 24)
    for city in ("YGN", "MDY"):
        assert list(sku.cities[city].weekly) == next_months("2026-12", 12)
        assert sku.cities[city].forecast["2027-03"] == 10 * len(forecast_weeks("2027-03"))


def test_sales_forecast_template_starts_in_row_1():
    ws = load_workbook(BytesIO(build_template("forecast", TODAY)[1]))["Data"]
    labels = [c.value for c in ws[1] if c.value is not None]
    assert labels == ["YGN IMS", "MDY IMS"]                     # row 1: the region labels, no empty row
    assert ws["A2"].value == "SAP Code" and ws.freeze_panes == "F3"   # row 2: headers; SKUs from row 3


def test_sales_forecast_template_on_the_first_of_a_month():
    _, content = build_template("forecast", date(2027, 1, 1))
    parsed = parse_input(_fill(content, _forecast_row))
    assert parsed.mtd_month == "2027-01" and parsed.warnings == []


def test_pg_template_reads_as_pg_stock():
    name, content = build_template("pg", TODAY)
    assert name == "PG Expiry Check template.xlsx"
    filled = _fill(content, {"Item Code": "1001", "BranchName": "Mandalay", "Location": "Sellable", "Ctn": 5}.get)
    report = parse_pg(filled)
    assert [(l.code, l.city, l.sellable, l.cartons) for l in report.lines] == [("1001", "MDY", True, 5)]
    assert report.warnings == []


def test_pdg_template_reads_as_pdg_stock():
    name, content = build_template("pdg", TODAY)
    assert name == "PDG Stock List template.xlsx"
    filled = _fill(content, {"StockCode": "1001", "WH B": "Yangon", "Bin_Qty": 48, "U_Ratio": 24}.get)
    report = parse_pdg(filled)   # Sell or Non left blank: sellable
    assert [(l.code, l.city, l.sellable, l.cartons) for l in report.lines] == [("1001", "YGN", True, 2)]
    assert report.warnings == []


def test_sit_template_has_both_regions_for_this_month_and_the_next_two():
    name, content = build_template("sit", TODAY)
    assert name == "Stock in Transit template.xlsx"
    filled = _fill(content, lambda h: "1001" if h == "SAP Code" else (3 if h.endswith("Arrival") else None))
    report = parse_sit(filled)
    assert report.warnings == []
    assert {l.city for l in report.lines} == {"YGN", "MDY"}
    assert {l.month for l in report.lines} == {12, 1, 2}
    # Dec 2026 starts on a Tuesday: W1 (30 Nov) to W5 (28 Dec); every week of each month has its column
    assert sorted(l.week for l in report.lines if l.city == "YGN" and l.month == 12) == [1, 2, 3, 4, 5]


def test_unknown_template_is_refused():
    with pytest.raises(KeyError):
        build_template("sales", TODAY)   # the Actual Sales file is a system export: no template


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_template_download(client):
    res = client.get("/api/templates/pdg")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml")
    assert res.headers["content-disposition"] == 'attachment; filename="PDG Stock List template.xlsx"'
    ws = load_workbook(BytesIO(res.content)).worksheets[0]
    assert [c.value for c in ws[1]] == ["StockCode", "WH B", "Bin_Qty", "U_Ratio", "Sell or Non"]
    assert client.get("/api/templates/sales").status_code == 404


def test_filled_templates_pass_the_new_plan_check(client):
    """The four templates, filled with one SKU, plus an Actual Sales file read together without an error."""
    today = TODAY
    files = {
        "data_file": _fill(build_template("forecast", today)[1], _forecast_row),
        "pg_file": _fill(build_template("pg", today)[1], {"Item Code": "1001", "Location": "Sellable", "Ctn": 5}.get),
        "pdg_file": _fill(build_template("pdg", today)[1], {"StockCode": "1001", "Bin_Qty": 48, "U_Ratio": 24}.get),
        "sit_file": _fill(build_template("sit", today)[1],
                          lambda h: "1001" if h == "SAP Code" else (1 if h == "Dec W3 Arrival" else None)),
        "sales_file": make_sales_workbook([["PG", "Yangon", "P", "B", "1001", "x", 2026, m, 240, 0]
                                           for m in ("Sep", "Oct", "Nov")]),
    }
    res = client.post("/api/inspect", files={k: (f"{k}.xlsx", v) for k, v in files.items()})
    assert res.status_code == 200, res.text
