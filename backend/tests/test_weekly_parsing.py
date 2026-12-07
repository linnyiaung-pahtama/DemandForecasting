import pytest

from app.models import InputFileError
from app.parsing import parse_input
from tests.helpers import DEFAULT_HEADERS, make_workbook, with_city_forecast, with_city_weekly

ROW = ["1001", "Honesty", "X", 12, 0, 6, 14, 10, 0, 0, 5] + [10] * 12
BASE = with_city_forecast(make_workbook([ROW]))   # Yangon Oct = 10, Mandalay 0; plan months Oct 2026 - Sep 2027


def test_weekly_forecast_is_read_per_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [0, 0, 0, 0, 0]}}))
    c = p.skus[0].cities
    assert c["YGN"].weekly == {"2026-10": [3, 6, 6, 6, 4]} and c["MDY"].weekly == {"2026-10": [0, 0, 0, 0, 0]}
    assert p.weekly_months == ["2026-10"]


def test_no_weekly_columns_leaves_weekly_empty():
    p = parse_input(BASE)
    assert p.skus[0].cities["YGN"].weekly is None and p.weekly_months == []


def test_one_region_only_is_rejected():
    with pytest.raises(InputFileError, match="Yangon weekly forecast columns but no Mandalay weekly forecast"):
        parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6, 6, 4]}}))


def test_partial_month_is_left_out_with_a_warning():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6]}, "MDY": {"2026-10": [1, 1, 1]}}))
    assert p.skus[0].cities["YGN"].weekly is None
    assert ("Yangon weekly forecast for Oct 2026 is missing week 4, week 5; demand in that month is spread evenly"
            in [w.message for w in p.warnings])


def test_week_that_does_not_exist_is_ignored_with_a_warning():   # Feb 2027 has 4 weeks
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2027-02": [1, 1, 1, 1, 7]}, "MDY": {"2027-02": [0, 0, 0, 0, 0]}}))
    assert p.skus[0].cities["YGN"].weekly == {"2027-02": [1, 1, 1, 1]}
    assert any(w.sap_code == "1001" and w.message == "week 5 does not exist in Feb 2027; ignored" for w in p.warnings)


def test_weeks_not_adding_up_to_the_month_warn_once_per_sku_and_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6, 6, 4], "2026-11": [1, 1, 1, 1, 1]},
                                            "MDY": {"2026-10": [0, 0, 0, 0, 0], "2026-11": [0, 0, 0, 0, 0]}}))
    msgs = [w.message for w in p.warnings if w.sap_code == "1001" and "adds up to" in w.message]
    assert msgs == ["Yangon weekly forecast for Oct 2026 adds up to 25; the monthly forecast is 10"]


def test_plan_months_without_weekly_get_one_warning_per_region():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [0, 0, 0, 0, 0]}}))
    m = [w.message for w in p.warnings if w.message.startswith("No Yangon weekly forecast for")]
    assert m == ["No Yangon weekly forecast for Nov 2026, Dec 2026, Jan 2027, Feb 2027, Mar 2027, Apr 2027, May 2027, "
                 "Jun 2027, Jul 2027, Aug 2027, Sep 2027; demand in those months is spread evenly"]


def test_combined_weekly_headers_are_ignored_without_a_warning():
    headers = DEFAULT_HEADERS + ["2026 Oct IMS week 1"]
    p = parse_input(with_city_forecast(make_workbook([ROW + [4]], headers=headers)))
    assert not [w for w in p.warnings if w.column == "2026 Oct IMS week 1"]


def test_weekly_blank_and_negative_cells():
    p = parse_input(with_city_weekly(BASE, {"YGN": {"2026-10": [3, None, "n/a", -2, 4]}, "MDY": {"2026-10": [0] * 5}}))
    assert p.skus[0].cities["YGN"].weekly == {"2026-10": [3, 0, 0, 0, 4]}
    assert {w.message for w in p.warnings if w.sap_code == "1001"} >= {"empty or non-numeric value treated as 0",
                                                                       "negative forecast treated as 0"}


def test_parsing_does_not_load_the_calculation():
    # File reading stays apart from the calculation (the Excel uploads will later come from a database).
    import subprocess
    import sys
    from pathlib import Path
    code = "import sys, app.parsing; print('app.holding' in sys.modules)"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True,
                         cwd=Path(__file__).resolve().parent.parent)
    assert out.stdout.strip() == "False", out.stderr


# ---- a file with the weekly forecast only (no YGN IMS / MDY IMS month columns) --------------------------------------

WEEKS_ONLY_BASE = make_workbook([ROW[:11]], headers=DEFAULT_HEADERS[:11])   # SAP Code ... MTD, no forecast months
FULL = [1, 1, 1, 1, 1]   # Oct, Nov and Dec 2026 each have 5 weeks


def test_weekly_only_file_takes_each_month_from_its_weeks():
    p = parse_input(with_city_weekly(WEEKS_ONLY_BASE, {
        "YGN": {"2026-10": [3, 6, 6, 6, 4], "2026-11": FULL, "2026-12": [2, 2, 2, 2, 2]},
        "MDY": {"2026-10": FULL, "2026-11": [0] * 5, "2026-12": [0] * 5},
    }))
    s = p.skus[0]
    assert s.cities["YGN"].forecast == {"2026-10": 25, "2026-11": 5, "2026-12": 10}
    assert s.cities["MDY"].forecast == {"2026-10": 5, "2026-11": 0, "2026-12": 0}
    assert s.forecast == {"2026-10": 30, "2026-11": 5, "2026-12": 10}
    assert s.cities["YGN"].weekly["2026-10"] == [3, 6, 6, 6, 4]
    assert p.forecast_months == ["2026-10", "2026-11", "2026-12"]
    assert p.weekly_months == ["2026-10", "2026-11", "2026-12"]
    assert not [w for w in p.warnings if "adds up to" in w.message or "forecast column for" in w.message]


def test_weekly_only_month_missing_a_week_has_no_forecast():
    p = parse_input(with_city_weekly(WEEKS_ONLY_BASE, {
        "YGN": {"2026-10": [3, 6, 6], "2026-11": FULL, "2026-12": FULL},
        "MDY": {"2026-10": FULL, "2026-11": FULL, "2026-12": FULL},
    }))
    assert "2026-10" not in p.skus[0].cities["YGN"].forecast
    assert p.skus[0].cities["MDY"].forecast["2026-10"] == 5
    messages = [w.message for w in p.warnings]
    assert "Yangon weekly forecast for Oct 2026 is missing week 4, week 5; that month has no forecast" in messages
    assert "No Yangon forecast for Oct 2026 — counted as missing" in messages


def test_weekly_only_months_without_weeks_get_one_warning_per_region():
    p = parse_input(with_city_weekly(WEEKS_ONLY_BASE, {"YGN": {"2026-10": FULL}, "MDY": {"2026-10": FULL}}))
    m = [w.message for w in p.warnings if w.message.startswith("No Yangon weekly forecast for")]
    assert m == ["No Yangon weekly forecast for Nov 2026, Dec 2026, Jan 2027, Feb 2027, Mar 2027, Apr 2027, May 2027, "
                 "Jun 2027, Jul 2027, Aug 2027, Sep 2027; those months have no forecast"]


def test_weekly_only_file_without_the_calculation_months_is_rejected():
    with pytest.raises(InputFileError, match="None of the forecast months used in the calculation"):
        parse_input(with_city_weekly(WEEKS_ONLY_BASE, {"YGN": {"2027-01": FULL}, "MDY": {"2027-01": FULL}}))


def test_file_with_no_forecast_at_all_is_still_rejected():
    with pytest.raises(InputFileError, match="No forecast columns found"):
        parse_input(WEEKS_ONLY_BASE)


def test_duplicate_weekly_column_is_rejected():
    once = with_city_weekly(BASE, {"YGN": {"2026-10": [3, 6, 6, 6, 4]}, "MDY": {"2026-10": [0, 0, 0, 0, 0]}})
    twice = with_city_weekly(once, {"YGN": {"2026-10": [1]}})   # a second Yangon "2026 Oct IMS week 1"
    with pytest.raises(InputFileError, match="Yangon weekly forecast for Oct 2026 week 1 appears in more than one column"):
        parse_input(twice)