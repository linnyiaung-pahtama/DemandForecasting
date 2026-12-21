"""The warehouse list: which warehouses hold sellable stock. A PG Expiry Check row's warehouse is its Whs Code, a PDG
Stock List row's its Location (a warehouse name). Also the list as an Excel file (File, Warehouse, Sellable), written by
the export and the template and read back for the planner to review on Warehouses before saving."""
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

from app.models import InputFileError, StockSource, Warehouse
from app.parsing import HEADER_SEARCH_ROWS, _collapse, _norm

SHEET = "Warehouses"
HEADERS = ["File", "Warehouse", "Sellable"]
MISSING_HEADERS = "No header row with File, Warehouse and Sellable was found. Start from the warehouse list template."
MAX_ERRORS = 5
MAX_NAME = 200
_YES = {"yes", "y", "sellable", "true", "1"}
_NO = {"no", "n", "non-sellable", "non sellable", "non", "false", "0"}


def warehouse_key(name) -> str:
    """How a warehouse is matched: case and runs of spaces (non-breaking ones too) don't matter."""
    return _norm(name)


def warehouse_name(name) -> str:
    """A warehouse as shown and stored: its runs of spaces made one plain space."""
    return _collapse(name)


def warehouse_lookup(items: list[Warehouse]) -> dict[tuple[str, str], bool]:
    """(File, key) -> sellable."""
    return {(w.source, warehouse_key(w.name)): w.sellable for w in items}


def _source(value) -> StockSource | None:
    text = _norm(value).upper()
    return text if text in ("PG", "PDG") else None   # type: ignore[return-value]


def _sellable(value) -> bool | None:
    if isinstance(value, bool):
        return value
    text = _norm(value)
    return True if text in _YES else False if text in _NO else None


def parse_warehouse_file(data: bytes) -> list[Warehouse]:
    """Each row with something in it as a warehouse, in file order. Raises InputFileError for a file that can't be
    read, has no header row or no warehouses, or naming the rows with a bad File, a blank warehouse, a Sellable that is
    not yes or no, or a warehouse already on an earlier row of the same File."""
    try:
        wb = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise InputFileError("Could not read the file as an Excel .xlsx workbook.") from None
    ws = wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    wanted = {_norm(h): i for i, h in enumerate(HEADERS)}
    header = None
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        found = {wanted[_norm(v)]: c for c, v in enumerate(row) if _norm(v) in wanted}
        if len(found) == len(HEADERS):
            header = i, found
            break
    if header is None:
        raise InputFileError(MISSING_HEADERS)
    header_index, col = header

    items: list[Warehouse] = []
    seen: dict[tuple[str, str], int] = {}
    errors: list[str] = []
    for i, row in enumerate(rows[header_index + 1:], start=header_index + 2):
        cells = [row[col[k]] if col[k] < len(row) else None for k in range(len(HEADERS))]
        if all(_collapse(c) == "" for c in cells):
            continue
        where = f"Row {i}: "
        source, raw_name, sellable = _source(cells[0]), cells[1], _sellable(cells[2])
        if isinstance(raw_name, str) and raw_name.startswith("'="):   # written by the export as text: no "'"
            raw_name = raw_name[1:]
        name = warehouse_name(raw_name)
        if source is None:
            errors.append(f"{where}File must be PG or PDG.")
            continue
        if not name:
            errors.append(f"{where}the warehouse is blank.")
            continue
        if len(name) > MAX_NAME:
            errors.append(f"{where}the warehouse is longer than {MAX_NAME} characters.")
            continue
        key = (source, warehouse_key(name))
        if key in seen:
            errors.append(f"{where}{source} {name} is already on row {seen[key]}.")
            continue
        seen[key] = i
        if sellable is None:
            errors.append(f"{where}Sellable must be Yes or No.")
            continue
        items.append(Warehouse(source=source, name=name, sellable=sellable))

    if errors:
        more = len(errors) - MAX_ERRORS
        raise InputFileError(" ".join(errors[:MAX_ERRORS]) + (f" And {more} more rows." if more > 0 else ""))
    if not items:
        raise InputFileError("No warehouses were found under the header row.")
    return items


def warehouse_workbook(wb: Workbook, rows: list[Warehouse]) -> None:
    """The list sheet (headers, then one row per warehouse) as the first sheet of wb, with pick lists."""
    from app.export import _safe   # here, not at the top: export imports stock, which imports this module

    ws = wb.active
    ws.title = SHEET
    for c, h in enumerate(HEADERS, start=1):
        cell = ws.cell(row=1, column=c, value=h)
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="F2F2F2")
    for letter, width in (("A", 8), ("B", 52), ("C", 10)):
        ws.column_dimensions[letter].width = width
    for w in rows:
        # Names come from uploaded files: _safe keeps one starting with "=" as text, not a formula.
        ws.append([w.source, _safe(w.name), "Yes" if w.sellable else "No"])
    for column, choices in (("A", '"PG,PDG"'), ("C", '"Yes,No"')):
        dv = DataValidation(type="list", formula1=choices, allow_blank=True)
        dv.add(f"{column}2:{column}5000")
        ws.add_data_validation(dv)
    ws.freeze_panes = "A2"


def build_warehouse_export(rows: list[Warehouse]) -> bytes:
    wb = Workbook()
    warehouse_workbook(wb, rows)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()
