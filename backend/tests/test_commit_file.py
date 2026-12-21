"""The commits Excel file: one commit per row (SAP Code, Cartons, Arrival date, Region), read into commit lines for
the commit editor. The template and sample for it read back cleanly."""
from datetime import date, datetime
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook, load_workbook

from app.commit_file import parse_commit_file
from app.main import create_app
from app.models import InputFileError
from app.templates import build_sample, build_template

TODAY = date(2026, 12, 8)   # a Tuesday
HEADERS = ["SAP Code", "Description", "Cartons", "Arrival date", "Region"]


def _book(rows: list[list], headers: list[str] = HEADERS, title: str = "Commits") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = title
    ws.append(headers)
    for r in rows:
        ws.append(r)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


def _lines(data: bytes) -> list[tuple]:
    return [(c.sap_code, c.cartons, c.arrival_week, c.region) for c in parse_commit_file(data)]


def test_reads_each_row_as_a_commit_arriving_on_the_first_day_of_its_week():
    data = _book([
        [1001, "Tea", 20, datetime(2026, 12, 17), "Yangon"],     # its week of the month starts on 15 Dec
        ["1002", None, "1,250.5", date(2026, 12, 21), "Mandalay"],
    ])
    assert _lines(data) == [("1001", 20, date(2026, 12, 15), "YGN"), ("1002", 1250.5, date(2026, 12, 15), "MDY")]


def test_region_may_be_a_code_and_blank_means_yangon():
    data = _book([["1001", None, 5, date(2026, 12, 14), "MDY"], ["1002", None, 5, date(2026, 12, 14), None]])
    assert [line[3] for line in _lines(data)] == ["MDY", "YGN"]


def test_arrival_date_may_be_typed_as_text():
    data = _book([["1001", None, 5, "2026-12-16", "Yangon"], ["1002", None, 5, "16 Dec 2026", "Yangon"]])
    assert [line[2] for line in _lines(data)] == [date(2026, 12, 15), date(2026, 12, 15)]


def test_blank_rows_are_skipped_and_the_header_can_sit_lower():
    wb = Workbook()
    ws = wb.active
    ws.append(["Commits for December"])
    ws.append([])
    ws.append(HEADERS)
    ws.append(["1001", None, 5, date(2026, 12, 14), "Yangon"])
    ws.append([None, None, None, None, None])
    ws.append(["1002", None, 7, date(2026, 12, 21), "Yangon"])
    out = BytesIO()
    wb.save(out)
    assert [line[0] for line in _lines(out.getvalue())] == ["1001", "1002"]


def test_each_bad_row_is_named_with_what_is_wrong():
    data = _book([
        ["1001", None, 5, date(2026, 12, 14), "Yangon"],
        [None, None, 5, date(2026, 12, 14), "Yangon"],
        ["1003", None, 0, date(2026, 12, 14), "Yangon"],
        ["1004", None, 5, "soon", "Yangon"],
        ["1005", None, 5, date(2026, 12, 14), "Bago"],
    ])
    with pytest.raises(InputFileError) as err:
        parse_commit_file(data)
    message = str(err.value)
    assert "Row 3: the SAP Code is blank." in message
    assert "Row 4: Cartons must be a number above 0." in message
    assert "Row 5: Arrival date 'soon' is not a date." in message
    assert "Row 6: Region must be Yangon or Mandalay." in message


def test_a_file_without_the_headers_is_refused():
    with pytest.raises(InputFileError, match="SAP Code, Cartons, Arrival date and Region"):
        parse_commit_file(_book([["1001", 5]], headers=["Code", "Qty"]))


def test_a_file_with_no_commits_is_refused():
    with pytest.raises(InputFileError, match="No commits"):
        parse_commit_file(_book([]))


def test_a_file_that_is_not_excel_is_refused():
    with pytest.raises(InputFileError, match="Excel"):
        parse_commit_file(b"not a workbook")


def test_template_reads_back_with_a_row_filled_in():
    name, content = build_template("commits", TODAY)
    assert name == "Commits template.xlsx"
    wb = load_workbook(BytesIO(content))
    ws = wb["Commits"]
    assert [c.value for c in ws[1]] == HEADERS
    assert "How to fill" in wb.sheetnames
    ws.append(["1001", "Tea", 12, date(2026, 12, 30), "Mandalay"])
    out = BytesIO()
    wb.save(out)
    assert _lines(out.getvalue()) == [("1001", 12, date(2026, 12, 29), "MDY")]


def test_sample_has_commits_for_the_made_up_skus_from_the_plan_week_on():
    name, content = build_sample("commits", TODAY)
    assert name == "Commits sample.xlsx"
    lines = _lines(content)
    assert lines and {line[0] for line in lines} <= {"9999900001", "9999900002", "9999900003", "9999900004"}
    assert {line[3] for line in lines} == {"YGN", "MDY"}
    assert all(line[2] >= date(2026, 12, 8) for line in lines)   # never before the plan week
    notes = load_workbook(BytesIO(content))["How to fill"]
    assert "made-up" in notes["A1"].value


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_read_endpoint_returns_the_commit_lines(client):
    data = _book([["1001", None, 20, date(2026, 12, 17), "Yangon"]])
    res = client.post("/api/commits/read", files={"file": ("commits.xlsx", data)})
    assert res.status_code == 200, res.text
    assert res.json() == [{"sap_code": "1001", "cartons": 20.0, "arrival_week": "2026-12-15", "region": "YGN"}]


def test_read_endpoint_reports_a_bad_file(client):
    res = client.post("/api/commits/read", files={"file": ("commits.xlsx", b"nope")})
    assert res.status_code == 422 and "Commits file:" in res.json()["detail"]


def test_commits_template_and_sample_download(client):
    res = client.get("/api/templates/commits")
    assert res.status_code == 200
    assert res.headers["content-disposition"] == 'attachment; filename="Commits template.xlsx"'
    res = client.get("/api/templates/commits/sample")
    assert res.status_code == 200 and parse_commit_file(res.content)
