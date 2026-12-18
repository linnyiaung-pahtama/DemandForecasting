"""Blank templates for the inputs the planners prepare themselves: the Sales Forecast file, the two stock reports and
the Stock in Transit file, and the commits file (the Actual Sales file is a system export, so it has none). Each template has exactly the
layout and headers its parser looks for, dated from the day it is downloaded, and no data rows.

Each also has a sample: the same file filled with made-up SKUs (codes 99999…, "Sample" names) to show how it is
filled in. The samples match each other, so together they make a small plan."""
import calendar
from collections.abc import Callable
from datetime import date, timedelta
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.worksheet import Worksheet

from app.models import DEFAULT_ORDER_CYCLE_WEEKS
from app.months import PLAN_MONTHS, next_months
from app.settings_file import (MAX_HOLDING, MAX_LEAD_TIME_DAYS, MAX_ORDER_CYCLE, MIN_HOLDING, MIN_ORDER_CYCLE,
                               settings_workbook)
from app.settings_file import SHEET as SETTINGS_SHEET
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


def _commits(wb: Workbook, today: date) -> None:
    """One commit per row, as parse_commit_file reads it."""
    ws = wb.active
    ws.title = "Commits"
    _header(ws, 1, ["SAP Code", "Description", "Cartons", "Arrival date", "Region"],
            {"Description": 40, "Arrival date": 14})
    for r in range(2, 501):
        ws.cell(row=r, column=4).number_format = "d mmm yyyy"
    _pick_list(ws, 5, 2, ["Yangon", "Mandalay"])
    ws.freeze_panes = "A2"
    _notes(wb, [
        "Commits: stock already agreed with a principal that isn't in the Stock in Transit file yet. One commit per "
        "row.",
        "SAP Code: the SKU's code, as in the Sales Forecast file. Description is not read: it's there to help you.",
        "Cartons: a number above 0. Region: Yangon or Mandalay (blank means Yangon).",
        "Arrival date: any day of the week it's expected; it counts as arriving on that week's Monday, like the Stock "
        "in Transit file. It can't be before the plan week.",
        "Upload the file under Commits on New plan, or on a plan's Commits page. Its lines are added under any "
        "commits already there, to check before they're used.",
    ])


def _settings(wb: Workbook, today: date) -> None:
    """One SKU per row, as parse_settings_file reads it (and the settings export writes it)."""
    settings_workbook(wb, [])
    for column, low, high in ((4, MIN_HOLDING, MAX_HOLDING), (6, 0, MAX_LEAD_TIME_DAYS),
                              (7, MIN_ORDER_CYCLE, MAX_ORDER_CYCLE)):
        dv = DataValidation(type="whole", operator="between", formula1=str(low), formula2=str(high), allow_blank=True)
        letter = get_column_letter(column)
        dv.add(f"{letter}2:{letter}5000")
        wb.active.add_data_validation(dv)
    _notes(wb, [
        "SKU settings: one SKU per row. Import it on SKU settings: its values show there as changes to check, and "
        "nothing is saved until you press Save.",
        "SAP code: the SKU's code exactly as in the Sales Forecast file. Rows are matched by it.",
        "SKU name and Principal: for reading only; the import doesn't use them, and they can be left blank.",
        f"Holding (days): days of stock to keep, {MIN_HOLDING} to {MAX_HOLDING}. Blank means not set: the SKU gets no "
        "order until it is.",
        "MOQ (cartons): the smallest order of the SKU. Blank or 0 means no minimum.",
        f"Lead time (days): 0 to {MAX_LEAD_TIME_DAYS}; it only sets the next calculation date. Blank means not set.",
        f"Order cycle (weeks): how often the SKU is ordered, {MIN_ORDER_CYCLE} to {MAX_ORDER_CYCLE}. "
        f"Blank means {DEFAULT_ORDER_CYCLE_WEEKS}.",
        "SKUs not in the file are left as they are: the import changes and adds, it never deletes.",
    ])


# ---- Samples ---------------------------------------------------------------------------------------------------------

# (SAP code, principal, description, UOM, weekly cartons in Yangon, in Mandalay). Principal A is PG, B is PDG.
_SAMPLE_SKUS = [
    ("9999900001", "Sample Principal A", "Sample Green Tea 20 bags", 24, 12, 5),
    ("9999900002", "Sample Principal A", "Sample Coffee Mix 30 sticks", 12, 8, 3),
    ("9999900003", "Sample Principal B", "Sample Red Wine 750 ml", 6, 4, 2),
    ("9999900004", "Sample Principal B", "Sample Chili Sauce 300 g", 24, 10, 4),
]


def _rows(ws: Worksheet, first_row: int, rows: list[list]) -> None:
    for r, values in enumerate(rows, start=first_row):
        for c, v in enumerate(values, start=1):
            if v is not None:
                ws.cell(row=r, column=c, value=v)


def _headers(ws: Worksheet, row: int) -> list[str]:
    return [str(c.value) for c in ws[row]]


def _sample_forecast(wb: Workbook, today: date) -> None:
    """Every week of every month for both regions: the SKU's weekly cartons, a little higher in alternate months."""
    ws = wb["Data"]
    headers = _headers(ws, 2)
    weeks = [h for h in headers if " IMS week " in h]
    half = len(weeks) // 2   # Yangon's weeks, then Mandalay's

    def week_value(base: int, header: str) -> int:
        month_index = list(dict.fromkeys(w.rsplit(" week ", 1)[0] for w in weeks[:half])).index(
            header.rsplit(" week ", 1)[0])
        return base + (month_index % 2) * max(1, base // 4)

    rows = []
    for code, principal, description, uom, ygn, mdy in _SAMPLE_SKUS:
        rows.append([code, principal, description, uom, (ygn + mdy) * 2,
                     *[week_value(ygn, w) for w in weeks[:half]], *[week_value(mdy, w) for w in weeks[half:]]])
    _rows(ws, 3, rows)


def _sample_pg(wb: Workbook, today: date) -> None:
    """Principal A's stock: Yangon and Mandalay branches (Taunggyi counts as Mandalay) and a non-sellable line."""
    _rows(wb[PG_NAME], 2, [
        ["9999900001", "Yangon", "Sellable", 40],
        ["9999900001", "Mandalay", "Sellable", 15],
        ["9999900001", "Yangon", "Non-Sellable", 2],
        ["9999900002", "Yangon", "Sellable", 25],
        ["9999900002", "Taunggyi", "Sellable", 6],
    ])


def _sample_pdg(wb: Workbook, today: date) -> None:
    """Principal B's stock in pieces (Bin_Qty) with pieces per carton (U_Ratio), and a non-sellable line."""
    _rows(wb[PDG_NAME], 2, [
        ["9999900003", "Yangon", 120, 6, None],
        ["9999900003", "Mandalay", 36, 6, None],
        ["9999900004", "Yangon", 480, 24, None],
        ["9999900004", "Yangon", 48, 24, "Non"],
    ])


def _sample_sit(wb: Workbook, today: date) -> None:
    """A few deliveries: this month and next, in both regions."""
    ws = wb[SIT_NAME.removesuffix(" file")]
    headers = _headers(ws, 2)
    first = next(i for i, h in enumerate(headers) if h.endswith(" Arrival"))
    half = sum(1 for h in headers if h.endswith(" Arrival")) // 2
    ygn, mdy = first, first + half   # where each region's arrival columns start (same names in both)
    month = f"{today.year:04d}-{today.month:02d}"
    this, after = (_mon(m) for m in next_months(month, 2))

    def column(start: int, label: str) -> int:
        return headers.index(label, start) + 1

    deliveries = [  # (SAP code, description, region's first column, header, cartons)
        ("9999900001", "Sample Green Tea 20 bags", ygn, f"{this} W3 Arrival", 30),
        ("9999900003", "Sample Red Wine 750 ml", mdy, f"{after} W1 Arrival", 12),
        ("9999900004", "Sample Chili Sauce 300 g", ygn, f"{after} W2 Arrival", 20),
    ]
    for r, (code, description, start, label, cartons) in enumerate(deliveries, start=3):
        ws.cell(row=r, column=1, value=code)
        ws.cell(row=r, column=2, value=description)
        ws.cell(row=r, column=column(start, label), value=cartons)


def _sample_commits(wb: Workbook, today: date) -> None:
    """Two commits, two and five weeks from now, so they are after the plan week whenever the sample is used."""
    ws = wb["Commits"]
    _rows(ws, 2, [
        ["9999900002", "Sample Coffee Mix 30 sticks", 20, today + timedelta(weeks=2), "Yangon"],
        ["9999900003", "Sample Red Wine 750 ml", 8, today + timedelta(weeks=5), "Mandalay"],
    ])


def _sample_settings(wb: Workbook, today: date) -> None:
    """Two sample SKUs of one principal: one with everything set, one with holding and lead time left blank."""
    _rows(wb[SETTINGS_SHEET], 2, [
        ["1000000001", "Sample SKU A", "Sample Principal A", 45, 10, 14, 4],
        ["1000000002", "Sample SKU B", "Sample Principal A", None, 0, None, 2],
    ])


def _sample_note(wb: Workbook, name: str) -> None:
    """The sample's How to fill sheet starts by saying the data is made up."""
    ws = wb["How to fill"]
    ws.insert_rows(1, 2)
    ws.cell(row=1, column=1, value=f"This is a sample: the SKUs and numbers are made-up, to show how the {name} is "
                                   "filled in. Use the template for your real data.")
    ws.cell(row=1, column=1).font = _BOLD


_SAMPLES: dict[str, Callable[[Workbook, date], None]] = {
    "forecast": _sample_forecast,
    "pg": _sample_pg,
    "pdg": _sample_pdg,
    "sit": _sample_sit,
    "commits": _sample_commits,
    "settings": _sample_settings,
}

_BUILDERS: dict[str, tuple[str, Callable[[Workbook, date], None]]] = {
    "forecast": ("Sales Forecast", _sales_forecast),
    "pg": (PG_NAME, _pg),
    "pdg": (PDG_NAME, _pdg),
    "sit": (SIT_NAME.removesuffix(" file"), _sit),
    "commits": ("Commits", _commits),
    "settings": ("SKU settings", _settings),
}


def build_template(kind: str, today: date) -> tuple[str, bytes]:
    """(file name, .xlsx bytes) of the template for "forecast", "pg", "pdg", "sit" or "commits"; KeyError for any
    other kind."""
    name, build = _BUILDERS[kind]
    wb = Workbook()
    build(wb, today)
    out = BytesIO()
    wb.save(out)
    return f"{name} template.xlsx", out.getvalue()


def build_sample(kind: str, today: date) -> tuple[str, bytes]:
    """(file name, .xlsx bytes) of the template for kind filled with the made-up sample SKUs; KeyError for any other
    kind."""
    name, build = _BUILDERS[kind]
    wb = Workbook()
    build(wb, today)
    _SAMPLES[kind](wb, today)
    _sample_note(wb, name)
    out = BytesIO()
    wb.save(out)
    return f"{name} sample.xlsx", out.getvalue()
