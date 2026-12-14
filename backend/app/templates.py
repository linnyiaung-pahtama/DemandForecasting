"""Blank templates for the inputs the planners prepare themselves: the Sales Forecast file, the two stock reports and
the Stock in Transit file (the Actual Sales file is a system export, so it has none). Each template has exactly the
layout and headers its parser looks for, dated from the day it is downloaded, and no data rows."""
import calendar
from collections.abc import Callable
from datetime import date, timedelta
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.worksheet import Worksheet

from app.months import PLAN_MONTHS, next_months
from app.sit import SIT_NAME
from app.stock import PDG_NAME, PG_NAME
from app.weekly import forecast_weeks

_BOLD = Font(bold=True)
_LABEL_FILL = PatternFill("solid", fgColor="DDEBF7")
_HEADER_FILL = PatternFill("solid", fgColor="F2F2F2")
SIT_MONTHS = 3  # the plan month and the next 2: deliveries further out are rare


def _mon(month: str) -> str:
    """"2026-12" -> "Dec"."""
    return calendar.month_abbr[int(month[5:])]


def _header(ws: Worksheet, row: int, headers: list[str], widths: dict[str, float] | None = None) -> None:
    for c, h in enumerate(headers, start=1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.font = _BOLD
        cell.fill = _HEADER_FILL
        ws.column_dimensions[get_column_letter(c)].width = (widths or {}).get(h, max(10, len(h) + 2))


def _labels(ws: Worksheet, row: int, labels: dict[int, str]) -> None:
    """Group labels ("YGN IMS", "MDY") over the first column of each region's block."""
    for c, text in labels.items():
        cell = ws.cell(row=row, column=c, value=text)
        cell.font = _BOLD
        cell.fill = _LABEL_FILL


def _pick_list(ws: Worksheet, column: int, first_row: int, choices: list[str]) -> None:
    """A drop-down of the accepted values (blank is still allowed) for the column, below the header."""
    dv = DataValidation(type="list", formula1='"' + ",".join(choices) + '"', allow_blank=True)
    letter = get_column_letter(column)
    dv.add(f"{letter}{first_row}:{letter}5000")
    ws.add_data_validation(dv)


def _notes(wb: Workbook, lines: list[str]) -> None:
    ws = wb.create_sheet("How to fill")
    ws.column_dimensions["A"].width = 110
    for r, text in enumerate(lines, start=1):
        ws.cell(row=r, column=1, value=text)


def _sales_forecast(wb: Workbook, today: date) -> None:
    """The Data sheet as parse_input reads it, with the weekly forecast by region: row 1 the YGN IMS / MDY IMS
    labels, row 2 the headers, SKUs from row 3. The MTD month is this month (MTD up to yesterday), and the weeks cover
    it and the 11 months after it."""
    ws = wb.active
    ws.title = "Data"
    month = f"{today.year:04d}-{today.month:02d}"
    mtd_end = max(today.day - 1, 1)
    mtd = f"{_mon(month)}'{today.year % 100:02d} MTD Sale (1-{mtd_end} {_mon(month)})"
    weeks = [f"{m[:4]} {_mon(m)} IMS week {n}" for m in next_months(month, PLAN_MONTHS)
             for n in range(1, len(forecast_weeks(m)) + 1)]
    fixed = ["SAP Code", "By Principal", "Description", "UOM", mtd]
    _header(ws, 2, fixed + weeks + weeks, {"Description": 40, mtd: 26, **{w: 20 for w in weeks}})
    _labels(ws, 1, {len(fixed) + 1: "YGN IMS", len(fixed) + len(weeks) + 1: "MDY IMS"})
    ws.freeze_panes = ws.cell(row=3, column=len(fixed) + 1)
    _notes(wb, [
        "Sales Forecast file: only the Data sheet is read. One SKU per row from row 3.",
        "SAP Code: the SKU's code. By Principal: its principal. Description: its name. "
        "UOM: pieces per carton. It converts the Actual Sales file to cartons, and shows the plan in pieces when "
        "Pcs is picked; a SKU with no UOM stays in cartons.",
        f"{mtd}: sets the plan month and the default plan date (the day after); its value is not used. "
        "Change the dates in the header if needed.",
        "Weekly forecast in cartons, under YGN IMS (Yangon) and MDY IMS (Mandalay). Weeks run Sunday to Saturday "
        "inside each month, week 1 holding the 1st.",
        "Each month's forecast is the sum of its weeks. The plan month and the next 2 are needed for the order.",
    ])


def _pg(wb: Workbook, today: date) -> None:
    ws = wb.active
    ws.title = PG_NAME
    _header(ws, 1, ["Item Code", "BranchName", "Location", "Ctn"])
    _pick_list(ws, 3, 2, ["Sellable", "Non-Sellable"])
    ws.freeze_panes = "A2"
    _notes(wb, [
        f"{PG_NAME}: one row per item, batch, warehouse and bin; rows for the same item add up.",
        "Item Code: the SAP Code. Ctn: cartons. Location: Sellable or Non-Sellable.",
        "BranchName: Mandalay, Taunggyi, Naypyitaw and SubDistributor-Upper count as Mandalay; any other branch "
        "as Yangon. Blank means Yangon.",
    ])


def _pdg(wb: Workbook, today: date) -> None:
    ws = wb.active
    ws.title = PDG_NAME
    _header(ws, 1, ["StockCode", "WH B", "Bin_Qty", "U_Ratio", "Sell or Non"])
    _pick_list(ws, 2, 2, ["Yangon", "Mandalay"])
    _pick_list(ws, 5, 2, ["Non"])
    ws.freeze_panes = "A2"
    _notes(wb, [
        f"{PDG_NAME}: one row per stock code, location, bin and batch; rows for the same code add up.",
        "StockCode: the SAP Code. Bin_Qty: pieces. U_Ratio: pieces per carton (cartons = Bin_Qty / U_Ratio).",
        "WH B: Mandalay or Yangon (blank means Yangon). Sell or Non: blank is sellable, Non is non-sellable.",
    ])


def _sit_weeks(month: str) -> int:
    """How many Monday-to-Sunday weeks touch the month, W1 holding the 1st (at most 5, as the file allows)."""
    first = date(int(month[:4]), int(month[5:]), 1)
    days = calendar.monthrange(first.year, first.month)[1]
    return min(5, -(-(first.weekday() + days) // 7))


def _sit(wb: Workbook, today: date) -> None:
    """Arrival columns for Yangon then Mandalay, row 1 the YGN / MDY labels, row 2 the headers."""
    ws = wb.active
    ws.title = SIT_NAME.removesuffix(" file")
    month = f"{today.year:04d}-{today.month:02d}"
    arrivals = [f"{_mon(m)} W{n} Arrival" for m in next_months(month, SIT_MONTHS) for n in range(1, _sit_weeks(m) + 1)]
    fixed = ["SAP Code", "Description"]
    _header(ws, 2, fixed + arrivals + arrivals, {"Description": 40, **{a: 15 for a in arrivals}})
    _labels(ws, 1, {len(fixed) + 1: "YGN", len(fixed) + len(arrivals) + 1: "MDY"})
    ws.freeze_panes = ws.cell(row=3, column=len(fixed) + 1)
    first_monday = date(today.year, today.month, 1) - timedelta(days=date(today.year, today.month, 1).weekday())
    _notes(wb, [
        f"{SIT_NAME}: cartons on their way, by the week they arrive, under YGN (Yangon) and MDY (Mandalay).",
        "Weeks run Monday to Sunday and W1 is the week holding the 1st, so the last week of a month and W1 of the "
        f"next are the same week unless the 1st is a Monday (here {_mon(month)} W1 starts {first_monday:%d %b %Y}).",
        "A delivery counts from the Monday of its week. Leave a cell blank for no delivery. Description is not read.",
    ])


_BUILDERS: dict[str, tuple[str, Callable[[Workbook, date], None]]] = {
    "forecast": ("Sales Forecast", _sales_forecast),
    "pg": (PG_NAME, _pg),
    "pdg": (PDG_NAME, _pdg),
    "sit": (SIT_NAME.removesuffix(" file"), _sit),
}


def build_template(kind: str, today: date) -> tuple[str, bytes]:
    """(file name, .xlsx bytes) of the template for "forecast", "pg", "pdg" or "sit"; KeyError for any other kind."""
    name, build = _BUILDERS[kind]
    wb = Workbook()
    build(wb, today)
    out = BytesIO()
    wb.save(out)
    return f"{name} template.xlsx", out.getvalue()
