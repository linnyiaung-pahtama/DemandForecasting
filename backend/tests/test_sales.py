from pathlib import Path
import pytest
from app.models import InputFileError
from app.parsing import parse_input
from app.sales import parse_sales, actual_cartons
from tests.helpers import make_workbook, make_sales_workbook

FIX = Path(__file__).parent / "fixtures"
DATA = parse_input((FIX / "sample_input.xlsx").read_bytes())
ROW = lambda code, month, qty, year=2026: ["PG", "Yangon", "P", "B", code, "x", year, month, qty, 0]

def test_real_export_converts_to_cartons():
    act = actual_cartons(parse_sales((FIX / "sales_export.xlsx").read_bytes()), DATA)
    assert act.months == ["2026-07", "2026-08", "2026-09"]
    c = act.cartons["3102111001"]
    assert c["2026-07"] == pytest.approx(2113 / 40)
    assert c["2026-08"] == pytest.approx(1451 / 40) and c["2026-09"] == pytest.approx(1647 / 40)
    assert act.skus_with_sales == 141 and act.warnings == []

def test_sums_all_rows_of_an_item_and_month():
    ex = parse_sales(make_sales_workbook([ROW("3102111001", "Jul", 40), ROW("3102111001", "Jul", 80)]))
    assert ex.pieces["3102111001"]["2026-07"] == 120

def test_numeric_item_codes_match():
    ex = parse_sales(make_sales_workbook([ROW(3102111001, "Aug", 40)]))
    assert "3102111001" in ex.pieces

def test_pivot_sheet_without_qty_is_skipped():
    # real fixture has a pivot sheet with itemCode but no Qty; parse must still find Sheet1
    assert parse_sales((FIX / "sales_export.xlsx").read_bytes()).months == ["2026-07", "2026-08", "2026-09"]

def test_export_covering_other_months_warns_and_uses_overlap():
    ex = parse_sales(make_sales_workbook([ROW("3102111001", m, 40) for m in ("Aug", "Sep", "Oct")]))
    act = actual_cartons(ex, DATA)
    msgs = [w.message for w in act.warnings]
    assert any("Jul 2026" in m for m in msgs)            # missing actual month named
    assert any("Oct 2026" in m for m in msgs)            # extra month ignored, named
    assert set(act.cartons["3102111001"]) == {"2026-08", "2026-09"}

def test_export_with_no_actual_months_is_rejected():
    with pytest.raises(InputFileError, match="Jul 2026"):
        actual_cartons(parse_sales(make_sales_workbook([ROW("3102111001", "Nov", 40)])), DATA)

def test_unknown_item_and_missing_packing_and_bad_qty_warn():
    data = parse_input(make_workbook([["1001", "S", "x", None, 0, 6, 7, 10, 0, 0, 0] + [10] * 12]))
    ex = parse_sales(make_sales_workbook([ROW("1001", "Jul", 40), ROW("9999", "Jul", 5), ROW("1001", "Aug", "n/a")]))
    assert any("n/a" in w.message or w.column == "Qty" for w in ex.warnings)    # bad Qty row skipped
    act = actual_cartons(ex, data)
    msgs = " ".join(w.message for w in act.warnings)
    assert "9999" in msgs or any(w.sap_code == "9999" for w in act.warnings)    # not in Data
    assert "1001" not in act.cartons                                             # no packing size
    assert any(w.sap_code == "1001" for w in act.warnings)

def test_not_an_export_is_rejected():
    with pytest.raises(InputFileError, match="itemCode"):
        parse_sales((FIX / "sample_input.xlsx").read_bytes())    # the Data file
    with pytest.raises(InputFileError, match="xlsx"):
        parse_sales(b"not a workbook")


def test_out_of_range_year_is_skipped_with_warning():
    ex = parse_sales(make_sales_workbook([ROW("A1", "Jul", 40, year=-2026), ROW("A2", "Jul", 40, year=99999),
                                          ROW("A3", "Jul", 40)]))
    assert list(ex.pieces) == ["A3"] and ex.months == ["2026-07"]
    assert [w.sap_code for w in ex.warnings] == ["A1", "A2"]
    assert all("year/month" in w.message for w in ex.warnings)


def test_integer_and_numeric_text_months_are_accepted():
    ex = parse_sales(make_sales_workbook([ROW("A1", 7, 40), ROW("A1", 8.0, 10), ROW("A2", "9", 5)]))
    assert ex.pieces == {"A1": {"2026-07": 40, "2026-08": 10}, "A2": {"2026-09": 5}}
    assert ex.warnings == [] and ex.skipped_rows == 0


def test_out_of_range_integer_month_is_skipped():
    ex = parse_sales(make_sales_workbook([ROW("A1", 13, 40), ROW("A2", 0, 40), ROW("A3", 7.5, 40), ROW("A4", 7, 40)]))
    assert list(ex.pieces) == ["A4"] and ex.skipped_rows == 3 and len(ex.warnings) == 3


def test_date_typed_month_uses_its_month_and_year():
    from datetime import date, datetime
    ex = parse_sales(make_sales_workbook([ROW("A1", datetime(2026, 7, 1), 40, year=None),
                                          ROW("A1", date(2026, 8, 15), 10, year=2026),
                                          ROW("A1", datetime(2026, 9, 1), 5, year="n/a")]))
    assert ex.pieces == {"A1": {"2026-07": 40, "2026-08": 10, "2026-09": 5}}
    assert ex.months == ["2026-07", "2026-08", "2026-09"] and ex.skipped_rows == 0


def test_no_actual_months_message_mentions_unreadable_rows():
    ex = parse_sales(make_sales_workbook([ROW("A1", "Nov", 40), ROW("A2", "Jul", 5, year="x"), ROW("A3", "??", 5)]))
    assert ex.skipped_rows == 2
    with pytest.raises(InputFileError, match=r"Jul 2026.*\(2 rows had an unreadable year/month\)"):
        actual_cartons(ex, DATA)


def test_no_actual_months_message_without_skipped_rows_is_unchanged():
    with pytest.raises(InputFileError) as err:
        actual_cartons(parse_sales(make_sales_workbook([ROW("A1", "Nov", 40)])), DATA)
    assert "unreadable" not in str(err.value)


# The export with "Date - Year" and "Branch" headers, a Total row and the report's filter note under the data.
NEW_HEADERS = ["Company", "Branch", "Principal", "Brand", "ItemCode", "ItemName", "Date - Year", "Month", "Qty", "Amount"]


def test_export_with_date_year_and_branch_headers_is_read_by_region():
    export = parse_sales(make_sales_workbook([
        ["PG", "Bago", "P", "B", "5001121001", "x", 2026, "Oct", 414, 1],
        ["PG", "Mandalay", "P", "B", "5001121001", "x", 2026, "Oct", 100, 1],
        ["PG", "Taunggyi", "P", "B", "5001121001", "x", 2026, "Nov", 6, 1],
        ["Total", None, None, None, None, None, None, None, 520, 3],
        [],
        ["Applied filters:\nDate is on or after 01-Oct-26"],
    ], headers=NEW_HEADERS, sheet="Export"))
    assert export.pieces == {"5001121001": {"2026-10": 514, "2026-11": 6}}
    assert export.has_branch
    assert export.city_pieces["YGN"] == {"5001121001": {"2026-10": 414}}
    assert export.city_pieces["MDY"] == {"5001121001": {"2026-10": 100, "2026-11": 6}}
    assert export.warnings == [] and export.skipped_rows == 0


def test_the_usual_header_wins_when_both_names_are_there():
    headers = ["Branch", "BranchName", "itemCode", "Date - Year", "Year", "Month", "Qty"]
    export = parse_sales(make_sales_workbook([["Yangon", "Mandalay", "A1", 1999, 2026, "Oct", 5]], headers=headers))
    assert export.pieces == {"A1": {"2026-10": 5}}
    assert export.city_pieces["MDY"] == {"A1": {"2026-10": 5}}
