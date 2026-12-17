"""Parsers for the two stock reports: PG Expiry Check and PDG Stock List, turned into plain stock lines."""
import zipfile
from io import BytesIO
from xml.etree import ElementTree

from openpyxl import load_workbook

from app.cities import CITIES, branch_city
from app.models import (CityInput, InputFileError, ParsedInput, ParseWarning, StockFileSummary, StockLine,
                        StockReport, StockResult, StockSource)
from app.parsing import _is_number, _norm, _to_number, find_header_row

PG_NAME = "PG Expiry Check"
PDG_NAME = "PDG Stock List"

# The column naming each row's branch: PG BranchName (Mandalay, Taunggyi, Naypyitaw… → city rule), PDG WH B
# (Yangon / Mandalay). Optional; without it every row counts as Yangon.
CITY_COLUMN = {"PG": "BranchName", "PDG": "WH B"}

_PG_REQUIRED = ["Item Code", "Location", "Ctn"]  # PG's Location says Sellable / Non-Sellable
_PDG_REQUIRED = ["StockCode", "Bin_Qty", "U_Ratio", "Sell or Non"]  # PDG's Sell or Non decides; Location is not read
# The reports' own dates (PG expired Date - Day Left, PDG Printed_Date) are not read: report.as_of is always None.

_MAIN_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_PKG_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"


def _hidden_rows(data: bytes, sheet_title: str) -> int:
    """Number of rows the sheet hides (e.g. by a filter); 0 if the workbook XML can't be read.

    Read-only openpyxl does not expose row visibility, so this reads the sheet's XML part directly.
    """
    try:
        with zipfile.ZipFile(BytesIO(data)) as z:
            rel_id = next(s.get(_REL_NS + "id")
                          for s in ElementTree.fromstring(z.read("xl/workbook.xml")).iter(_MAIN_NS + "sheet")
                          if s.get("name") == sheet_title)
            target = next(r.get("Target")
                          for r in ElementTree.fromstring(z.read("xl/_rels/workbook.xml.rels")).iter(_PKG_REL_NS + "Relationship")
                          if r.get("Id") == rel_id)
            part = target[1:] if target.startswith("/") else "xl/" + target
            count = 0
            with z.open(part) as f:
                for _, el in ElementTree.iterparse(f):
                    if el.tag == _MAIN_NS + "row":
                        count += el.get("hidden") in ("1", "true")
                        el.clear()
            return count
    except Exception:
        return 0


def _load(data: bytes, required: list[str], missing_message: str):
    """(rows, header row index, normalized header -> column, sheet title) of the first sheet with the required headers."""
    try:
        wb = load_workbook(BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise InputFileError("Could not read the file as an Excel .xlsx workbook.") from None
    try:
        for ws in wb.worksheets:
            ws.reset_dimensions()  # read-only mode trusts the stored sheet size, which exports sometimes get wrong
            rows = list(ws.iter_rows(values_only=True))
            header = find_header_row(rows, required)
            if header is not None:
                return rows, header[0], header[1], ws.title
    finally:
        wb.close()
    raise InputFileError(missing_message)


def _code(v) -> str:
    return str(int(v)) if _is_number(v) else str(v).strip()


def _parse(data: bytes, source: StockSource, name: str, required: list[str], missing_message: str) -> StockReport:
    rows, header_idx, columns, title = _load(data, required, missing_message)
    col = {n: columns[_norm(n)] for n in required}
    c_code = col[required[0]]
    c_city = columns.get(_norm(CITY_COLUMN[source]))

    lines: list[StockLine] = []
    skipped_codes: list[str] = []
    unknown_flags: dict[str, list] = {}  # normalized value -> [text of first occurrence, row count]
    unreadable = 0
    seen_data = False

    for row in rows[header_idx + 1:]:
        def cell(i: int):
            return row[i] if i < len(row) else None

        raw_code = cell(c_code)
        if raw_code is None or str(raw_code).strip() == "":
            continue
        seen_data = True
        code = _code(raw_code)

        if source == "PG":
            cartons = _to_number(cell(col["Ctn"]))
            flag_cell = cell(col["Location"])
            flag = _norm(flag_cell)
            known = flag in ("sellable", "non-sellable")
            sellable = flag == "sellable"
        else:
            bin_qty, ratio = _to_number(cell(col["Bin_Qty"])), _to_number(cell(col["U_Ratio"]))
            cartons = bin_qty / ratio if bin_qty is not None and ratio is not None and ratio > 0 else None
            flag_cell = cell(col["Sell or Non"])
            flag = _norm(flag_cell)
            known = flag in ("", "non")
            sellable = flag == ""

        if cartons is None:
            unreadable += 1
            if code not in skipped_codes:
                skipped_codes.append(code)
            continue
        if not known:
            entry = unknown_flags.setdefault(flag, [str(flag_cell).strip() if flag_cell is not None else "", 0])
            entry[1] += 1
        lines.append(StockLine(code=code, sellable=sellable, cartons=cartons,
                               city=branch_city(cell(c_city) if c_city is not None else None)))

    if not seen_data:
        raise InputFileError("No data rows under the header row.")

    warnings: list[ParseWarning] = []

    def warn(message: str) -> None:
        warnings.append(ParseWarning(sap_code=None, column=None, message=message))

    for value, n in unknown_flags.values():
        if source == "PG":
            warn(f"{name}: {n} rows have Location '{value}' (not Sellable or Non-Sellable); counted as non-sellable")
        else:
            warn(f"{name}: {n} rows have Sell or Non '{value}' (not blank or Non); counted as non-sellable")
    if unreadable:
        what = "Ctn" if source == "PG" else "Bin_Qty or U_Ratio"
        warn(f"{name}: {unreadable} rows have no readable {what}; skipped")
    hidden = _hidden_rows(data, title)
    if hidden:
        warn(f"{name}: {hidden} rows are hidden by a filter; they are still counted")

    return StockReport(source=source, lines=lines, as_of=None, skipped_codes=skipped_codes, warnings=warnings,
                       has_city=c_city is not None)


def parse_pg(data: bytes) -> StockReport:
    return _parse(data, "PG", PG_NAME, _PG_REQUIRED,
                  "No sheet has Item Code, Location and Ctn columns (looked in the first 10 rows of each sheet).")


def parse_pdg(data: bytes) -> StockReport:
    return _parse(data, "PDG", PDG_NAME, _PDG_REQUIRED,
                  "No sheet has StockCode, Bin_Qty, U_Ratio and Sell or Non columns "
                  "(looked in the first 10 rows of each sheet).")


# ---- stock totals per Data SKU ------------------------------------------------------------------

def _totals(report: StockReport, data_codes: set[str], city: str | None = None) -> dict[str, list[float]]:
    """Data SKU code -> [sellable cartons, non-sellable cartons] over the report's lines (one city's lines only when
    `city` is given)."""
    totals: dict[str, list[float]] = {}
    for line in report.lines:
        if line.code in data_codes and (city is None or line.city == city):
            totals.setdefault(line.code, [0.0, 0.0])[0 if line.sellable else 1] += line.cartons
    return totals


def uncovered_skus(parsed: ParsedInput, report: StockReport) -> list[str]:
    """The SKUs a plan made from this one stock report doesn't cover: not in it, and their principal has no SKU in it
    either (a principal's SKUs are one BU, so an out-of-stock SKU of a principal in the file is kept). In file order."""
    in_file = {line.code for line in report.lines}
    principals = {s.supplier for s in parsed.skus if s.sap_code in in_file}
    return [s.sap_code for s in parsed.skus if s.sap_code not in in_file and s.supplier not in principals]


def _not_uploaded(source: StockSource) -> StockReport:
    """An empty report for the stock file left out: has_city so it adds no "no city column" warning."""
    return StockReport(source=source, lines=[], as_of=None, skipped_codes=[], warnings=[], has_city=True)


def apply_stock(parsed: ParsedInput, pg: StockReport | None,
                pdg: StockReport | None) -> tuple[ParsedInput, StockResult]:
    """A copy of parsed whose SKUs carry the PG and PDG stock, plus a summary and the merge warnings. A report given
    as None wasn't uploaded: it counts as no stock, without warnings, and its summary says so."""
    uploaded = {"PG": pg is not None, "PDG": pdg is not None}
    pg = pg if pg is not None else _not_uploaded("PG")
    pdg = pdg if pdg is not None else _not_uploaded("PDG")
    data_codes = {s.sap_code for s in parsed.skus}
    pg_totals, pdg_totals = _totals(pg, data_codes), _totals(pdg, data_codes)

    by_city = any(s.cities is not None for s in parsed.skus)
    city_totals = {city: (_totals(pg, data_codes, city), _totals(pdg, data_codes, city)) for city in CITIES}

    skus = []
    for sku in parsed.skus:
        pg_sell, pg_non = pg_totals.get(sku.sap_code, (0.0, 0.0))
        pdg_sell, pdg_non = pdg_totals.get(sku.sap_code, (0.0, 0.0))
        update = {
            "sellable": pg_sell + pdg_sell, "non_sellable": pg_non + pdg_non,
            "pg_sellable": pg_sell, "pdg_sellable": pdg_sell,
            "pg_non_sellable": pg_non, "pdg_non_sellable": pdg_non}
        if sku.cities is not None:
            cities = {}
            for city in CITIES:
                c_pg, c_pdg = city_totals[city]
                cps, cpn = c_pg.get(sku.sap_code, (0.0, 0.0))
                cds, cdn = c_pdg.get(sku.sap_code, (0.0, 0.0))
                base = sku.cities.get(city) or CityInput()
                cities[city] = base.model_copy(update={
                    "sellable": cps + cds, "non_sellable": cpn + cdn, "pg_sellable": cps, "pdg_sellable": cds,
                    "pg_non_sellable": cpn, "pdg_non_sellable": cdn})
            update["cities"] = cities
        skus.append(sku.model_copy(update=update))

    warnings = [*pg.warnings, *pdg.warnings]
    if by_city:
        warnings += [w for report in (pg, pdg) for w in _city_warning(report)]
    summaries = []
    for report, totals in ((pg, pg_totals), (pdg, pdg_totals)):
        warnings += _merge_warnings(report, totals, data_codes, uploaded[report.source])
        summaries.append(_summary(report, totals, uploaded[report.source]))
    warnings += _negative_stock(skus)

    result = StockResult(pg=summaries[0], pdg=summaries[1],
                         skus_with_stock=len(pg_totals.keys() | pdg_totals.keys()), warnings=warnings)
    return parsed.model_copy(update={"skus": skus}), result



_NAMES = {"PG": PG_NAME, "PDG": PDG_NAME}


def _city_warning(report: StockReport) -> list[ParseWarning]:
    """For a plan by region: the report has no branch column, so all its stock counts as Yangon."""
    if report.has_city:
        return []
    return [ParseWarning(sap_code=None, column=None, message=(
        f"{_NAMES[report.source]} has no {CITY_COLUMN[report.source]} column; all its stock counts as Yangon"))]


def _merge_warnings(report: StockReport, totals: dict, data_codes: set[str], uploaded: bool) -> list[ParseWarning]:
    """What matching the report's lines to the Sales Forecast SKUs found: codes not in it, no stock at all, rows of a
    SKU that couldn't be read."""
    name = _NAMES[report.source]
    warnings = []
    not_in_data = {line.code for line in report.lines if line.code not in data_codes}
    if not_in_data:
        warnings.append(ParseWarning(sap_code=None, column=None,
                                     message=f"{name}: {len(not_in_data)} stock codes are not in the Data sheet; ignored"))
    if not totals and uploaded:
        warnings.append(ParseWarning(
            sap_code=None, column=None,
            message=f"{name} has no stock for any SKU in the Data sheet — check that it is the right report"))
    for code in report.skipped_codes:
        if code in data_codes:
            warnings.append(ParseWarning(
                sap_code=code, column="Stock",
                message=f"{name}: a stock row for this SKU could not be read and was skipped"))
    return warnings


def _summary(report: StockReport, totals: dict, uploaded: bool) -> StockFileSummary:
    return StockFileSummary(
        source=report.source, as_of=report.as_of, skus_with_stock=len(totals),
        sellable_cartons=sum(t[0] for t in totals.values()),
        non_sellable_cartons=sum(t[1] for t in totals.values()), uploaded=uploaded)


def _negative_stock(skus) -> list[ParseWarning]:
    return [ParseWarning(sap_code=sku.sap_code, column="Total Sellable",
                         message="negative stock — check the stock report")
            for sku in skus if sku.sellable < 0]


def _is_from(warning: ParseWarning, source: StockSource) -> bool:
    """A stock warning about this report: every one of them starts with the report's name."""
    return warning.message.startswith(_NAMES[source])


def replace_stock_report(parsed: ParsedInput, stock: StockResult,
                         report: StockReport) -> tuple[ParsedInput, StockResult]:
    """A plan's SKUs and stock summary with one stock report swapped for a new one (or added, when the plan was made
    without it). The other report's stock, summary and warnings stay as they were. SKUs left out of the plan still
    count as Sales Forecast SKUs, so their codes aren't reported as unknown."""
    source = report.source
    other = "PDG" if source == "PG" else "PG"
    mine, theirs = source.lower(), other.lower()
    data_codes = {s.sap_code for s in parsed.skus} | {s.sap_code for s in parsed.excluded_skus}
    totals = _totals(report, data_codes)
    city_totals = {city: _totals(report, data_codes, city) for city in CITIES}

    def with_report(base, sell: float, non: float):
        return base.model_copy(update={
            f"{mine}_sellable": sell, f"{mine}_non_sellable": non,
            "sellable": sell + getattr(base, f"{theirs}_sellable"),
            "non_sellable": non + getattr(base, f"{theirs}_non_sellable")})

    skus = []
    for sku in parsed.skus:
        updated = with_report(sku, *totals.get(sku.sap_code, (0.0, 0.0)))
        if sku.cities is not None:
            updated = updated.model_copy(update={"cities": {
                city: with_report(sku.cities.get(city) or CityInput(),
                                  *city_totals[city].get(sku.sap_code, (0.0, 0.0)))
                for city in CITIES}})
        skus.append(updated)

    kept = [w for w in stock.warnings if not _is_from(w, source) and w.column != "Total Sellable"]
    new = [*report.warnings, *(_city_warning(report) if any(s.cities is not None for s in skus) else []),
           *_merge_warnings(report, totals, data_codes, True)]
    other_summary = getattr(stock, theirs)
    with_other = {s.sap_code for s in skus
                  if getattr(s, f"{theirs}_sellable") or getattr(s, f"{theirs}_non_sellable")}
    result = stock.model_copy(update={
        mine: _summary(report, totals, True),
        "skus_with_stock": len(set(totals) | with_other) if other_summary.uploaded else len(totals),
        "warnings": [*kept, *new, *_negative_stock(skus)]})
    return parsed.model_copy(update={"skus": skus}), result
