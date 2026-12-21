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
from app.templates import build_sample, build_template
from app.weekly import forecast_weeks
from tests.helpers import make_sales_workbook, starting_warehouses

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
    filled = _fill(content, {"Item Code": "1001", "BranchName": "Mandalay", "Whs Code": "WH-MDY01", "Ctn": 5}.get)
    report = parse_pg(filled, starting_warehouses())
    assert [(l.code, l.city, l.sellable, l.cartons) for l in report.lines] == [("1001", "MDY", True, 5)]
    assert report.warnings == []


def test_pdg_template_reads_as_pdg_stock():
    name, content = build_template("pdg", TODAY)
    assert name == "PDG Stock List template.xlsx"
    filled = _fill(content, {"StockCode": "1001", "WH B": "Yangon", "Location": "DC-YGN01", "Bin_Qty": 48,
                                "U_Ratio": 24}.get)
    report = parse_pdg(filled, starting_warehouses())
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
    # the weeks of the month: W1 1-7 Dec ... W5 29-31 Dec; a 28-day February has no W5
    assert sorted(l.week for l in report.lines if l.city == "YGN" and l.month == 12) == [1, 2, 3, 4, 5]
    assert sorted(l.week for l in report.lines if l.city == "YGN" and l.month == 2) == [1, 2, 3, 4]
    notes = " ".join(str(c.value) for row in load_workbook(BytesIO(content))["How to fill"].iter_rows() for c in row if c.value)
    assert "Monday" not in notes and "1-7, 8-14, 15-21, 22-28" in notes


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
    assert [c.value for c in ws[1]] == ["StockCode", "WH B", "Location", "Bin_Qty", "U_Ratio"]
    assert client.get("/api/templates/sales").status_code == 404


def test_filled_templates_pass_the_new_plan_check(client):
    """The four templates, filled with one SKU, plus an Actual Sales file read together without an error."""
    today = TODAY
    files = {
        "data_file": _fill(build_template("forecast", today)[1], _forecast_row),
        "pg_file": _fill(build_template("pg", today)[1], {"Item Code": "1001", "Whs Code": "DC-YGN01", "Ctn": 5}.get),
        "pdg_file": _fill(build_template("pdg", today)[1], {"StockCode": "1001", "Location": "DC-YGN01", "Bin_Qty": 48,
                                                                  "U_Ratio": 24}.get),
        "sit_file": _fill(build_template("sit", today)[1],
                          lambda h: "1001" if h == "SAP Code" else (1 if h == "Dec W3 Arrival" else None)),
        "sales_file": make_sales_workbook([["PG", "Yangon", "P", "B", "1001", "x", 2026, m, 240, 0]
                                           for m in ("Sep", "Oct", "Nov")]),
    }
    res = client.post("/api/inspect", files={k: (f"{k}.xlsx", v) for k, v in files.items()})
    assert res.status_code == 200, res.text


# ---- Samples: the templates filled with made-up SKUs, to show how each file is filled in ----------------------------

SAMPLE_CODES = {"9999900001", "9999900002", "9999900003", "9999900004"}


def test_sales_forecast_sample_reads_cleanly_with_made_up_skus():
    name, content = build_sample("forecast", TODAY)
    assert name == "Sales Forecast sample.xlsx"
    parsed = parse_input(content)
    assert parsed.warnings == [] and parsed.mtd_month == "2026-12"
    assert {s.sap_code for s in parsed.skus} == SAMPLE_CODES
    assert {s.supplier for s in parsed.skus} == {"Sample Principal A", "Sample Principal B"}
    assert all(s.description.startswith("Sample ") and s.packing_size for s in parsed.skus)
    for sku in parsed.skus:   # a forecast in both regions for all 12 months
        for city in ("YGN", "MDY"):
            assert list(sku.cities[city].weekly) == next_months("2026-12", 12)
            assert all(v > 0 for v in sku.cities[city].forecast.values())


def test_pg_sample_has_principal_a_stock_in_both_regions():
    name, content = build_sample("pg", TODAY)
    assert name == "PG Expiry Check sample.xlsx"
    report = parse_pg(content, starting_warehouses())   # its warehouses are on the starting list
    assert report.warnings == []
    assert {l.code for l in report.lines} == {"9999900001", "9999900002"}
    assert {l.city for l in report.lines} == {"YGN", "MDY"} and {l.sellable for l in report.lines} == {True, False}


def test_pdg_sample_has_principal_b_stock_in_pieces():
    name, content = build_sample("pdg", TODAY)
    assert name == "PDG Stock List sample.xlsx"
    report = parse_pdg(content, starting_warehouses())   # its warehouses are on the starting list
    assert report.warnings == []
    assert {l.code for l in report.lines} == {"9999900003", "9999900004"}
    assert {l.city for l in report.lines} == {"YGN", "MDY"} and {l.sellable for l in report.lines} == {True, False}
    assert all(float(l.cartons).is_integer() for l in report.lines)   # Bin_Qty a whole number of cartons


def test_sit_sample_has_arrivals_in_both_regions():
    name, content = build_sample("sit", TODAY)
    assert name == "Stock in Transit sample.xlsx"
    report = parse_sit(content)
    assert report.warnings == []
    assert {l.code for l in report.lines} <= SAMPLE_CODES and {l.city for l in report.lines} == {"YGN", "MDY"}


def test_samples_say_they_are_made_up():
    for kind in ("forecast", "pg", "pdg", "sit"):
        notes = load_workbook(BytesIO(build_sample(kind, TODAY)[1]))["How to fill"]
        assert "made-up" in notes["A1"].value and "template" in notes["A1"].value, kind


def test_sample_download(client):
    res = client.get("/api/templates/pg/sample")
    assert res.status_code == 200
    assert res.headers["content-disposition"] == 'attachment; filename="PG Expiry Check sample.xlsx"'
    assert parse_pg(res.content, starting_warehouses()).lines
    assert client.get("/api/templates/sales/sample").status_code == 404


def test_the_four_samples_make_a_plan_together(client):
    """The four samples plus an Actual Sales file for the same SKUs read together without an error."""
    files = {kind: build_sample(kind, TODAY)[1] for kind in ("forecast", "pg", "pdg", "sit")}
    sales = make_sales_workbook([["PG", "Yangon", "P", "B", code, "x", 2026, m, 240, 0]
                                 for code in sorted(SAMPLE_CODES) for m in ("Sep", "Oct", "Nov")])
    res = client.post("/api/inspect", files={
        "data_file": ("f.xlsx", files["forecast"]), "pg_file": ("pg.xlsx", files["pg"]),
        "pdg_file": ("pdg.xlsx", files["pdg"]), "sit_file": ("sit.xlsx", files["sit"]),
        "sales_file": ("s.xlsx", sales)})
    assert res.status_code == 200, res.text

