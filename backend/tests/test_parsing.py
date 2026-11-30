from datetime import date
import pytest
from pathlib import Path
from app.parsing import drop_unused_warnings, parse_input
from app.models import InputFileError, ParseWarning
from tests.helpers import DEFAULT_HEADERS, make_workbook

SAMPLE = Path(__file__).parent / "fixtures" / "sample_input.xlsx"
STOCK_COLUMNS_MESSAGE = ("Stock and SIT columns in the Data sheet are ignored; stock comes from the PDG Stock List "
                         "and PG Expiry Check files, and stock in transit from the Stock in Transit file.")
SETTINGS_COLUMNS_MESSAGE = ("MOQ and Lead Time columns in the Data sheet are ignored; they come from Principal settings.")

def test_parses_sample_file():
    p = parse_input(SAMPLE.read_bytes())
    assert len(p.skus) == 212
    assert len({s.supplier for s in p.skus}) == 17
    assert p.forecast_months == ["2026-10","2026-11","2026-12","2027-01","2027-02","2027-03",
                                 "2027-04","2027-05","2027-06","2027-07","2027-08","2027-09"]
    assert p.mtd_month == "2026-10"
    assert p.mtd_end == date(2026, 10, 11)
    assert p.default_plan_date == date(2026, 10, 12)
    sku = next(s for s in p.skus if s.sap_code == "3401111006")
    assert sku.supplier == "MayMyo Fresh Coffee"
    assert sku.lead_time_days is None and sku.packing_size == 30
    assert sku.shelf_life_months is None   # the Shelf Life month column is not read
    assert sku.sellable == 0 and sku.pg_sellable is None   # stock comes from the stock reports
    assert sku.sit == 0 and sku.sit_arrivals is None   # SIT comes from the Stock in Transit file
    assert sku.forecast["2026-10"] == pytest.approx(128.71, abs=0.01)

def test_sample_has_no_shelf_life_or_mtd_warnings():
    # shelf life is not read, and the MTD quantity is not used, so their odd values are not warned about
    p = parse_input(SAMPLE.read_bytes())
    assert not [w for w in p.warnings if w.column in ("Shelf Life month", p.mtd_label)]
    assert sum(1 for s in p.skus if s.mtd_sales < 0) == 10  # the raw value is kept

def test_detects_columns_by_pattern_in_next_cycle_file():
    headers = ["SAP Code","By Principal","Description","Packing Size","MOQ","Shelf Life month",
               "Lead Time","Total Sellable (Ctns)","Total Non-Sellable (Ctns)",
               "SIT  Ctns (pending order)","Nov'26   MTD Sale (1-8 Nov)",
               "2026 Nov IMS","2026  Dec IMS"]
    data = make_workbook([["1001","Honesty","X",12,0,6,14,10,0,0,5,100,90]], headers=headers)
    p = parse_input(data)
    assert p.forecast_months == ["2026-11","2026-12"]
    assert p.mtd_month == "2026-11" and p.default_plan_date == date(2026, 11, 9)

def test_supplier_names_are_trimmed():
    data = make_workbook([["1001","Honesty  ","X",12,0,6,14,10,0,0,5] + [10]*12])
    assert parse_input(data).skus[0].supplier == "Honesty"

def test_numeric_sap_code_has_no_decimal():
    data = make_workbook([[127902330249,"MVE","X",12,0,"-",30,10,0,0,5] + [10]*12])
    assert parse_input(data).skus[0].sap_code == "127902330249"

def test_blank_and_text_numbers_become_zero_with_warning():
    data = make_workbook([["1001","Honesty","X",12,0,6,14,None,0,0,5,"n/a"] + [10]*11])
    p = parse_input(data)
    assert p.skus[0].forecast["2026-10"] == 0
    assert {w.column for w in p.warnings} >= {"2026 Oct IMS"}

def test_data_sheet_without_stock_columns_parses():
    headers = [h for h in DEFAULT_HEADERS if h not in ("Total Sellable (Ctns)", "Total Non-Sellable (Ctns)")]
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 3, 5] + [10] * 12], headers=headers))
    assert [w.message for w in p.warnings] == [STOCK_COLUMNS_MESSAGE, SETTINGS_COLUMNS_MESSAGE]  # the SIT column
    assert p.skus[0].sellable == 0 and p.skus[0].non_sellable == 0 and p.skus[0].sit == 0
    assert p.skus[0].pg_sellable is None and p.skus[0].pdg_non_sellable is None


def test_each_stock_column_triggers_the_single_ignored_warning():
    headers = [h for h in DEFAULT_HEADERS if h not in ("Total Sellable (Ctns)", "Total Non-Sellable (Ctns)")]
    headers.insert(7, "Sellable (PG)")
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 9, 3, 5] + [10] * 12], headers=headers))
    assert [w.message for w in p.warnings] == [STOCK_COLUMNS_MESSAGE, SETTINGS_COLUMNS_MESSAGE]
    assert p.warnings[0].sap_code is None and p.warnings[0].column is None
    assert p.skus[0].sit == 0 and p.skus[0].sellable == 0


def test_moq_and_lead_columns_are_optional_and_ignored():
    stock = ("Total Sellable (Ctns)", "Total Non-Sellable (Ctns)", "SIT Ctns (pending order) ")
    without = [h for h in DEFAULT_HEADERS if h not in stock + ("MOQ", "Lead Time")]
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 6, 5] + [10] * 12], headers=without))
    assert p.warnings == [] and p.skus[0].moq == 0 and p.skus[0].lead_time_days is None
    with_cols = [h for h in DEFAULT_HEADERS if h not in stock]
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 8000, 6, -5, 5] + [10] * 12], headers=with_cols))
    assert [w.message for w in p.warnings] == [SETTINGS_COLUMNS_MESSAGE]
    assert p.warnings[0].sap_code is None and p.warnings[0].column is None
    assert p.skus[0].moq == 0 and p.skus[0].lead_time_days is None   # the values are never read

def test_duplicate_sap_code_keeps_first_with_warning():
    row = ["1001","Honesty","X",12,0,6,14,10,0,0,5] + [10]*12
    p = parse_input(make_workbook([row, row]))
    assert len(p.skus) == 1 and any("duplicate" in w.message for w in p.warnings)

def test_rejects_missing_data_sheet():
    with pytest.raises(InputFileError, match="Data"):
        parse_input(make_workbook([], sheet="Other"))

def test_rejects_missing_required_column():
    headers = ["SAP Code","By Principal","Description"]
    with pytest.raises(InputFileError, match="Packing Size"):
        parse_input(make_workbook([], headers=headers))

def test_rejects_non_excel_bytes():
    with pytest.raises(InputFileError):
        parse_input(b"SAP Code,By Principal\n1,2\n")

def test_numeric_text_is_parsed():
    data = make_workbook([["1001","Honesty","X"," 12 ","0"," 6 ","14.4","1,250.5","3","  7","1,000"] + ["1,250.5"]*12])
    p = parse_input(data)
    s = p.skus[0]
    assert s.packing_size == 12 and s.moq == 0 and s.shelf_life_months is None
    assert s.lead_time_days is None
    assert s.sit == 0 and s.mtd_sales == 1000
    assert s.forecast["2026-10"] == 1250.5
    # the old-style stock, MOQ and lead time columns are ignored
    assert [w.message for w in p.warnings] == [STOCK_COLUMNS_MESSAGE, SETTINGS_COLUMNS_MESSAGE]


# ---- header handling and value cleaning ------------------------------------------------------

ROW = ["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5]
BASE = ["SAP Code", "By Principal", "Description", "Packing Size", "MOQ", "Shelf Life month", "Lead Time",
        "Total Sellable (Ctns)", "Total Non-Sellable (Ctns)", "SIT Ctns (pending order)"]


def test_forecast_gap_is_rejected():
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Oct IMS", "2026 Dec IMS"]
    with pytest.raises(InputFileError, match=r"consecutive.*2026-11.*2026-10.*2026-12"):
        parse_input(make_workbook([ROW + [10, 10]], headers=headers))


def test_forecast_starting_after_mtd_month_is_rejected():
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Nov IMS", "2026 Dec IMS"]
    with pytest.raises(InputFileError, match="2026-11.*2026-10"):
        parse_input(make_workbook([ROW + [10, 10]], headers=headers))


def test_duplicate_forecast_month_is_rejected():
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Oct IMS", "2026 October IMS"]
    with pytest.raises(InputFileError, match="2026-10"):
        parse_input(make_workbook([ROW + [10, 10]], headers=headers))


def test_unmatched_ims_header_gives_warning():
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Oct IMS", "2026 Nov IMS", "Dec IMS (revised)"]
    p = parse_input(make_workbook([ROW + [10, 10, 10]], headers=headers))
    assert p.forecast_months == ["2026-10", "2026-11"]
    w = next(w for w in p.warnings if w.column == "Dec IMS (revised)")
    assert w.sap_code is None and "forecast" in w.message


def test_sept_and_curly_apostrophe_headers_parse():
    headers = BASE + ["Sept\u201926 MTD Sale (1-8 Sept)", "2026 Sept IMS", "2026 October IMS", "2026 Nov IMS"]
    p = parse_input(make_workbook([ROW + [10, 10, 10]], headers=headers))
    assert p.mtd_month == "2026-09" and p.mtd_end == date(2026, 9, 8)
    assert p.forecast_months == ["2026-09", "2026-10", "2026-11"]
    assert [w.message for w in p.warnings] == [STOCK_COLUMNS_MESSAGE, SETTINGS_COLUMNS_MESSAGE]


def test_four_letter_june_forecast_header_parses():
    headers = BASE + ["Jun'27 MTD Sale (1-8 June)", "2027 June IMS", "2027 July IMS"]
    p = parse_input(make_workbook([ROW + [10, 10]], headers=headers))
    assert p.forecast_months == ["2027-06", "2027-07"] and p.mtd_month == "2027-06"


def test_data_sheet_without_shelf_life_column_parses():
    headers = [h for h in BASE if h != "Shelf Life month"] + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Oct IMS",
                                                             "2026 Nov IMS", "2026 Dec IMS"]
    row = ["1001", "Honesty", "X", 12, 0, 14, 10, 0, 0, 5, 10, 20, 30]
    p = parse_input(make_workbook([row], headers=headers))
    s = p.skus[0]
    assert s.sap_code == "1001" and s.packing_size == 12 and s.shelf_life_months is None
    assert s.forecast == {"2026-10": 10, "2026-11": 20, "2026-12": 30}


def test_shelf_life_column_is_ignored_when_present():
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5] + [10] * 12]))
    assert p.skus[0].shelf_life_months is None
    assert not [w for w in p.warnings if w.column == "Shelf Life month"]


def test_negative_forecast_is_clamped_with_warning():
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5, -40] + [10] * 11]))
    assert p.skus[0].forecast["2026-10"] == 0
    w = next(w for w in p.warnings if "negative forecast" in w.message)
    assert w.sap_code == "1001" and w.column == "2026 Oct IMS"


# ---- forecast-window coverage ---------------------------------------------------------------

def test_missing_window_months_get_file_level_warnings():
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)", "2026 Oct IMS"]
    p = parse_input(make_workbook([ROW + [10]], headers=headers))
    missing = [w for w in p.warnings if "No forecast column" in w.message]
    assert [w.message for w in missing] == ["No forecast column for Nov 2026 — counted as missing",
                                            "No forecast column for Dec 2026 — counted as missing"]
    assert all(w.sap_code is None for w in missing)


def test_full_window_has_no_coverage_warning():
    p = parse_input(SAMPLE.read_bytes())
    assert not any("No forecast column" in w.message for w in p.warnings)


def test_forecast_entirely_before_the_window_is_rejected():
    months = ["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun"]
    headers = BASE + ["Oct'26 MTD Sale (1-11 Oct)"] + [
        f"{2025 if m in ('Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec') else 2026} {m} IMS" for m in months]
    with pytest.raises(InputFileError, match="Oct 2026.*Nov 2026.*Dec 2026"):
        parse_input(make_workbook([ROW + [10] * 12], headers=headers))


# ---- negative stock and v1-only wording -------------------------------------------------------

def test_data_sheet_stock_and_sit_values_are_not_read():
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, -20, 0, -3, 5] + [10] * 12]))
    assert p.skus[0].sit == 0 and p.skus[0].sellable == 0
    assert not [w for w in p.warnings if "negative" in w.message]


def test_unused_shelf_life_and_mtd_values_do_not_warn():
    rows = [["1001", "Honesty", "X", 12, 0, 0, 14, 10, 0, 0, -5] + [10] * 12,
            ["1002", "Honesty", "X", 12, 0, -2, 14, 10, 0, 0, "n/a"] + [10] * 12,
            ["1003", "Honesty", "X", 12, 0, "n/a", 14, 10, 0, 0, None] + [10] * 12]
    p = parse_input(make_workbook(rows))
    assert [w.message for w in p.warnings] == [STOCK_COLUMNS_MESSAGE, SETTINGS_COLUMNS_MESSAGE]
    assert [s.mtd_sales for s in p.skus] == [-5, 0, 0]


def test_drop_unused_warnings_clears_those_stored_by_older_runs():
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5, -40] + [10] * 11]))
    sit = next(w for w in p.warnings if "negative forecast" in w.message)
    old = [ParseWarning(sap_code="1001", column="Shelf Life month", message="shelf life 0 treated as unknown (no cap)"),
           ParseWarning(sap_code="1001", column="Shelf  Life month", message="negative shelf life (not used)"),
           ParseWarning(sap_code="1001", column=p.mtd_label, message="negative MTD sales (returns) treated as 0")]
    stored = p.model_copy(update={"warnings": p.warnings + old})
    assert drop_unused_warnings(stored).warnings == p.warnings
    assert sit in drop_unused_warnings(stored).warnings


# ---- SIT from the Stock in Transit file, UOM as packing size ---------------------------------

def test_sit_column_not_required():
    headers = [h for h in DEFAULT_HEADERS if h != "SIT Ctns (pending order) "]
    row = ["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 5] + [10] * 12
    p = parse_input(make_workbook([row], headers=headers))
    assert p.skus[0].sit == 0


def test_sit_column_ignored_with_note():
    stock = ("Total Sellable (Ctns)", "Total Non-Sellable (Ctns)")
    headers = [h for h in DEFAULT_HEADERS if h not in stock]
    p = parse_input(make_workbook([["1001", "Honesty", "X", 12, 0, 6, 14, 99, 5] + [10] * 12], headers=headers))
    assert p.skus[0].sit == 0
    note = next(w for w in p.warnings if w.message == STOCK_COLUMNS_MESSAGE)
    assert note.sap_code is None and note.column is None


def test_uom_accepted_as_packing_size():
    headers = ["UOM" if h == "Packing Size" else h for h in DEFAULT_HEADERS]
    p = parse_input(make_workbook([["1001", "Honesty", "X", 25, 0, 6, 14, 10, 0, 0, 5] + [10] * 12], headers=headers))
    assert p.skus[0].packing_size == 25.0


def test_missing_packing_size_and_uom():
    headers = [h for h in DEFAULT_HEADERS if h != "Packing Size"]
    with pytest.raises(InputFileError, match=r"missing required column\(s\): Packing Size \(or UOM\)"):
        parse_input(make_workbook([], headers=headers))