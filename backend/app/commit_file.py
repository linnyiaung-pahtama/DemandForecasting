"""The commits Excel file: one commit per row, read into commit lines for the commit editor on New plan and on a
plan's Commits page. The editor then checks them against the plan (its SKUs and weeks) before they are used, so this
only checks that each row is a complete commit.

Columns, found by their headers in the first rows: SAP Code, Cartons, Arrival date and Region (Description and any
other column are not read). The arrival date can be any day: the commit arrives on the Monday of its week. Region is
Yangon or Mandalay (or YGN / MDY); blank means Yangon, as in the stock reports."""
from datetime import date, datetime, timedelta
from io import BytesIO

from openpyxl import load_workbook

from app.cities import CITY_NAME, label_city
from app.models import Commit, InputFileError
from app.parsing import HEADER_SEARCH_ROWS, _collapse, _norm, _to_number
from app.stock import _code

SHEET = "Commits"
COLUMNS = {"sap code": "code", "cartons": "cartons", "arrival date": "arrival", "arrival week": "arrival",
           "region": "region"}
MISSING_HEADERS = ("No header row with SAP Code, Cartons, Arrival date and Region was found. Start from the "
                   "Commits template.")
MAX_ERRORS = 5   # rows named in one message; the rest are counted


def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _arrival(v) -> date | None:
    """A date cell, or a date typed as text ("2026-12-16" or "16 Dec 2026")."""
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, str):
        for fmt in ("%Y-%m-%d", "%d %b %Y", "%d %B %Y", "%d-%b-%Y", "%d/%m/%Y"):
            try:
                return datetime.strptime(v.strip(), fmt).date()
            except ValueError:
                continue
    return None


def _region(v) -> str | None:
    if v is None or not str(v).strip():
        return "YGN"
    return label_city(v)


def parse_commit_file(data: bytes) -> list[Commit]:
    """Each row with something in it as a commit, in file order. Raises InputFileError for a file that can't be read,
    has no header row or no commits, or naming the rows that aren't complete commits."""
    try:
        wb = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise InputFileError("Could not read the file as an Excel .xlsx workbook.") from None
    ws = wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    header = None
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        found = {COLUMNS[_norm(v)]: c for c, v in enumerate(row) if _norm(v) in COLUMNS}
        if {"code", "cartons", "arrival", "region"} <= found.keys():
            header = i, found
            break
    if header is None:
        raise InputFileError(MISSING_HEADERS)
    header_index, col = header

    commits: list[Commit] = []
    errors: list[str] = []
    for i, row in enumerate(rows[header_index + 1:], start=header_index + 2):
        def cell(name: str):
            c = col[name]
            return row[c] if c < len(row) else None

        if all(_collapse(cell(n)) == "" for n in col):
            continue
        where = f"Row {i}: "
        code = _code(cell("code")) if cell("code") is not None else ""
        cartons = _to_number(cell("cartons"))
        arrival = _arrival(cell("arrival"))
        region = _region(cell("region"))
        if not code:
            errors.append(f"{where}the SAP Code is blank.")
        elif cartons is None or not cartons > 0:
            errors.append(f"{where}Cartons must be a number above 0.")
        elif arrival is None:
            given = _collapse(cell("arrival"))
            errors.append(f"{where}Arrival date '{given}' is not a date." if given else f"{where}Arrival date is blank.")
        elif region is None:
            errors.append(f"{where}Region must be {' or '.join(CITY_NAME.values())}.")
        else:
            commits.append(Commit(sap_code=code, cartons=cartons, arrival_week=_monday(arrival), region=region))

    if errors:
        more = len(errors) - MAX_ERRORS
        raise InputFileError(" ".join(errors[:MAX_ERRORS]) + (f" And {more} more rows." if more > 0 else ""))
    if not commits:
        raise InputFileError("No commits were found under the header row.")
    return commits
