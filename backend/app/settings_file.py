"""SKU settings as an Excel file: one SKU per row, written by the export and the template, and read back for the planner
to review on SKU settings before saving (reading saves nothing).

Columns, found by their headers in the first rows: SAP code, SKU name, Principal, Holding (days), MOQ (cartons), Lead
time (days) and Order cycle (weeks). SKU name and Principal are for reading only (rows are matched by SAP code) and may
be left out. Blank holding or lead time means not set, blank MOQ 0, blank order cycle 4 weeks: the same as a SKU with no
saved settings."""
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.export import _safe
from app.models import DEFAULT_ORDER_CYCLE_WEEKS, InputFileError, SkuSettings, SkuSettingView
from app.parsing import HEADER_SEARCH_ROWS, _collapse, _norm, _to_number

MIN_HOLDING, MAX_HOLDING = 15, 720  # days (half a month to 24 months)
MAX_LEAD_TIME_DAYS = 365
MIN_ORDER_CYCLE, MAX_ORDER_CYCLE = 1, 52  # weeks

SHEET = "SKU settings"
HEADERS = ["SAP code", "SKU name", "Principal", "Holding (days)", "MOQ (cartons)", "Lead time (days)",
           "Order cycle (weeks)"]
_FIELDS = ["code", "name", "supplier", "holding", "moq", "lead", "cycle"]
_REQUIRED = {"code", "holding", "moq", "lead", "cycle"}
MISSING_HEADERS = ("No header row with SAP code, Holding (days), MOQ (cartons), Lead time (days) and Order cycle "
                   "(weeks) was found. Start from the SKU settings template.")
MAX_ERRORS = 5   # rows named in one message; the rest are counted


def _whole(value) -> bool:
    return value is not None and float(value).is_integer()


def setting_problem(name: str, holding, moq, lead, cycle) -> str | None:
    """What is wrong with one SKU's values (numbers or None), as "<name>: …", or None when they are fine."""
    if holding is not None and not (_whole(holding) and MIN_HOLDING <= holding <= MAX_HOLDING):
        return f"{name}: holding must be a whole number of days from {MIN_HOLDING} to {MAX_HOLDING}, or blank."
    if not (_whole(moq) and moq >= 0):
        return f"{name}: MOQ must be a whole number of cartons, 0 or more."
    if lead is not None and not (_whole(lead) and 0 <= lead <= MAX_LEAD_TIME_DAYS):
        return f"{name}: lead time must be a whole number of days from 0 to {MAX_LEAD_TIME_DAYS}, or blank."
    if not (_whole(cycle) and MIN_ORDER_CYCLE <= cycle <= MAX_ORDER_CYCLE):
        return f"{name}: order cycle must be a whole number of weeks from {MIN_ORDER_CYCLE} to {MAX_ORDER_CYCLE}."
    return None


def _code(value) -> str:
    """A SAP code cell as text: Excel often stores codes as numbers (3401211001 or 3401211001.0)."""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    text = _collapse(value)
    if text.startswith("'="):   # written by the export as text (see settings_workbook): the code has no "'"
        text = text[1:]
    return text


def parse_settings_file(data: bytes) -> list[SkuSettings]:
    """Each row with something in it as a SKU's settings, in file order. Raises InputFileError for a file that can't be
    read, has no header row or no SKUs, or naming the rows with a blank SAP code, a SAP code already on an earlier
    row, or a value out of range. A SAP code no plan has seen is accepted: it may arrive with the next data."""
    try:
        wb = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise InputFileError("Could not read the file as an Excel .xlsx workbook.") from None
    ws = wb[SHEET] if SHEET in wb.sheetnames else wb.worksheets[0]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    wanted = {_norm(h): f for h, f in zip(HEADERS, _FIELDS)}
    header = None
    for i, row in enumerate(rows[:HEADER_SEARCH_ROWS]):
        found = {wanted[_norm(v)]: c for c, v in enumerate(row) if _norm(v) in wanted}
        if _REQUIRED <= found.keys():
            header = i, found
            break
    if header is None:
        raise InputFileError(MISSING_HEADERS)
    header_index, col = header

    items: list[SkuSettings] = []
    seen: dict[str, int] = {}
    errors: list[str] = []
    for i, row in enumerate(rows[header_index + 1:], start=header_index + 2):
        def cell(name: str):
            c = col[name]
            return row[c] if c < len(row) else None

        if all(_collapse(cell(n)) == "" for n in col):
            continue
        where = f"Row {i}: "
        code = _code(cell("code"))
        values = {}
        for field in ("holding", "moq", "lead", "cycle"):
            raw = cell(field)
            values[field] = None if _collapse(raw) == "" else _to_number(raw)
            if values[field] is None and _collapse(raw) != "":
                values[field] = float("nan")   # text that isn't a number: reported as out of range below
        moq = 0.0 if values["moq"] is None else values["moq"]
        cycle = DEFAULT_ORDER_CYCLE_WEEKS if values["cycle"] is None else values["cycle"]
        if not code:
            errors.append(f"{where}the SAP code is blank.")
            continue
        if code in seen:
            errors.append(f"{where}{code} is already on row {seen[code]}.")
            continue
        seen[code] = i
        problem = setting_problem(code, values["holding"], moq, values["lead"], cycle)
        if problem:
            errors.append(where + problem)
            continue
        items.append(SkuSettings(
            sap_code=code, holding_days=None if values["holding"] is None else float(values["holding"]),
            moq=float(moq), lead_time_days=None if values["lead"] is None else int(values["lead"]),
            order_cycle_weeks=int(cycle)))

    if errors:
        more = len(errors) - MAX_ERRORS
        raise InputFileError(" ".join(errors[:MAX_ERRORS]) + (f" And {more} more rows." if more > 0 else ""))
    if not items:
        raise InputFileError("No SKUs were found under the header row.")
    return items


def settings_workbook(wb: Workbook, rows: list[SkuSettingView]) -> None:
    """The settings sheet (headers, then one row per SKU) as the first sheet of wb."""
    ws = wb.active
    ws.title = SHEET
    for c, h in enumerate(HEADERS, start=1):
        cell = ws.cell(row=1, column=c, value=h)
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="F2F2F2")
        ws.column_dimensions[get_column_letter(c)].width = {1: 14, 2: 44, 3: 32}.get(c, len(h) + 4)
    for r in rows:
        # Codes and names come from uploaded files: _safe keeps one starting with "=" as text, not a formula.
        ws.append([_safe(r.sap_code), _safe(r.description), _safe(r.supplier), r.holding_days, r.moq,
                   r.lead_time_days, r.order_cycle_weeks])
        ws.cell(row=ws.max_row, column=1).number_format = "@"
    ws.freeze_panes = "A2"


def build_settings_export(rows: list[SkuSettingView]) -> bytes:
    wb = Workbook()
    settings_workbook(wb, rows)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()
