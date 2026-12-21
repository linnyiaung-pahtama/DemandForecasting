from datetime import date, datetime, timedelta
from datetime import date as _date
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.weeks import week_start


class InputFileError(Exception):
    """Raised for an unusable input file; the message is shown to the user."""


class SitArrival(BaseModel):
    """Stock in transit landing on a day: the first day of its arrival week of the month. Kept as in the file; only
    the calculation moves an arrival dated before the plan date to the plan date."""
    date: _date
    cartons: float
    source: Literal["sit", "commit"] = "sit"  # the Stock in Transit file, or a commit entered on New plan


class Commit(BaseModel):
    """Stock already agreed with a principal but not yet in the Stock in Transit file, entered by hand on New plan:
    it is treated exactly like stock in transit arriving in that week and region."""
    sap_code: str
    cartons: float
    arrival_week: _date  # the first day of the estimated arrival week of the month (1st, 8th, 15th, 22nd or 29th)
    region: str  # "YGN" / "MDY"

    @field_validator("arrival_week")
    @classmethod
    def _week_of_the_month(cls, day: _date) -> _date:
        """The first day of a week of the month, as the commit editor and the commits file give it. Any other day is
        an old saved Monday (weeks used to run Monday to Sunday): that week counts in the week of the month holding
        its Thursday, where most of its days are."""
        return day if week_start(day) == day else week_start(day + timedelta(days=3))


class CityInput(BaseModel):
    """One city's share of a SKU's inputs: its stock (from the stock reports' branches), its stock in transit and
    its forecast (from the Data sheet's YGN IMS / MDY IMS columns)."""
    sellable: float = 0.0
    non_sellable: float = 0.0
    pg_sellable: float = 0.0
    pdg_sellable: float = 0.0
    pg_non_sellable: float = 0.0
    pdg_non_sellable: float = 0.0
    sit: float = 0.0
    sit_arrivals: list[SitArrival] = []
    forecast: dict[str, float] = {}  # "YYYY-MM" -> cartons
    # The weekly forecast: "YYYY-MM" -> cartons per week that exists in that month (see weekly.forecast_weeks), only
    # for plan months whose weekly forecast is complete. None without weekly columns (and in older runs).
    weekly: dict[str, list[float]] | None = None


class SkuInput(BaseModel):
    sap_code: str
    supplier: str
    description: str
    packing_size: float | None
    moq: float
    shelf_life_months: float | None = None  # no longer read from the file; older saved runs still carry a value
    lead_time_days: int | None
    sellable: float
    non_sellable: float
    sit: float
    mtd_sales: float  # raw value, may be negative
    forecast: dict[str, float]  # "YYYY-MM" -> cartons, ordered by month
    pg_sellable: float | None = None  # None only in runs saved before stock came from the stock reports
    pdg_sellable: float | None = None
    pg_non_sellable: float | None = None
    pdg_non_sellable: float | None = None
    # From the Stock in Transit file, sorted by date (sit is their total). None in runs saved before the file existed,
    # whose SIT counts as arriving on the plan date.
    sit_arrivals: list[SitArrival] | None = None
    # Yangon ("YGN") and Mandalay ("MDY") inputs; the fields above are their sums. None in runs saved before the
    # city split (and for a Data sheet without city forecast columns), which plan one combined row per SKU.
    cities: dict[str, CityInput] | None = None
    # A city row's weekly forecast (copied from CityInput by holding._city_sku); None on the SKU itself.
    weekly: dict[str, list[float]] | None = None


class ParseWarning(BaseModel):
    sap_code: str | None
    column: str | None
    message: str


class SkuOption(BaseModel):
    """A Sales Forecast SKU: for the New plan page's SKU and commit pickers, and as a SKU left out of a plan."""
    sap_code: str
    description: str
    supplier: str


class ParsedInput(BaseModel):
    skus: list[SkuInput]
    forecast_months: list[str]
    mtd_month: str  # "YYYY-MM"
    mtd_label: str  # header text
    mtd_end: date
    default_plan_date: date
    warnings: list[ParseWarning]
    commits: list[Commit] = []  # entered on New plan; already added to the SKUs' stock in transit
    weekly_months: list[str] = []  # plan months with a complete weekly forecast for both regions
    # The SKUs left out on New plan: not in `skus`, so not planned (and not recalculated). Empty in older runs.
    excluded_skus: list[SkuOption] = []


class SalesExport(BaseModel):
    pieces: dict[str, dict[str, float]]  # sap code -> "YYYY-MM" -> summed pieces
    months: list[str]  # sorted "YYYY-MM" months with at least one row
    warnings: list[ParseWarning]
    skipped_rows: int = 0  # rows skipped because their year/month could not be read
    city_pieces: dict[str, dict[str, dict[str, float]]] = {}  # city -> sap code -> "YYYY-MM" -> pieces
    has_branch: bool = False  # the export has a BranchName column (without it every row counts as Yangon)


class ActualSales(BaseModel):
    months: list[str]  # the 3 actual months, oldest first
    cartons: dict[str, dict[str, float]]  # Data SAP code -> "YYYY-MM" -> cartons (months present in the export)
    skus_with_sales: int  # Data SKUs with at least one export row in the actual months
    warnings: list[ParseWarning]
    # The same per city ("YGN" / "MDY"); None in runs saved before the city split.
    city_cartons: dict[str, dict[str, dict[str, float]]] | None = None


StockSource = Literal["PG", "PDG"]


class Warehouse(BaseModel):
    """A warehouse on the warehouse list: a PG Whs Code or a PDG Location name, and whether its stock is sellable."""
    source: StockSource
    name: str
    sellable: bool


class StockLine(BaseModel):
    code: str  # normalised like Data SAP codes
    sellable: bool  # from the warehouse list (a warehouse not on it: False)
    cartons: float
    city: str = "YGN"  # from PG BranchName / PDG WH B
    warehouse: str = ""  # PG Whs Code / PDG Location as in the file ("" in reports read before the warehouse list)


class StockReport(BaseModel):
    source: StockSource
    lines: list[StockLine]
    as_of: date | None  # PDG: Printed_Date; PG: most common (expired Date - Day Left)
    skipped_codes: list[str]  # codes of rows skipped for an unreadable quantity (distinct, in file order)
    warnings: list[ParseWarning]  # file-level; every message starts with the report name
    has_city: bool = False  # the report has its city column (PG BranchName / PDG WH B); without it all is Yangon


class StockFileSummary(BaseModel):
    source: StockSource
    as_of: date | None
    skus_with_stock: int  # Data SKUs with at least one line in this file
    sellable_cartons: float  # summed over Data SKUs only
    non_sellable_cartons: float
    uploaded: bool = True  # False when the plan was made without this report (the other one was enough)


class StockResult(BaseModel):
    pg: StockFileSummary
    pdg: StockFileSummary
    skus_with_stock: int  # Data SKUs with a line in either file
    warnings: list[ParseWarning]  # report warnings (PG then PDG), then merge warnings
    # The Stock in Transit file's summary and warnings; None / empty for runs saved before that file.
    sit: "SitFileSummary | None" = None
    sit_warnings: list[ParseWarning] = []


class SitLine(BaseModel):
    """One SKU's cartons under one arrival label ("<month> W<week> Arrival"), summed over the file's columns and rows."""
    code: str
    month: int  # 1-12
    week: int  # 1-5
    cartons: float
    city: str = "YGN"  # from the YGN / MDY label above the column


class SitReport(BaseModel):
    lines: list[SitLine]
    codes: list[str] = []  # every SAP code with a row, blank rows included (distinct, in file order)
    warnings: list[ParseWarning]  # per cell, with the SAP code and column


class SitFileSummary(BaseModel):
    skus_with_sit: int  # Sales Forecast SKUs with SIT above 0
    cartons: float
    first_arrival: date | None
    last_arrival: date | None


StockResult.model_rebuild()  # its `sit` field refers to SitFileSummary, defined after it


class InspectResponse(BaseModel):
    file_name: str
    sales_file_name: str
    pg_file_name: str | None  # None when that stock report wasn't uploaded (one of the two is enough)
    pdg_file_name: str | None
    sit_file_name: str
    sku_count: int
    supplier_count: int
    forecast_months: list[str]  # all forecast columns found in the Data file
    actual_months: list[str]  # the 3 months before the MTD month
    forecast_window: list[str]  # the MTD month and the next 2
    skus_with_sales: int
    mtd_label: str
    mtd_end: date
    default_plan_date: date
    min_plan_date: date
    max_plan_date: date
    stock: StockResult
    warnings: list[ParseWarning]  # Data file, sales export, stock report and merge, then SIT file warnings
    skus: list[SkuOption] = []  # every Sales Forecast SKU, for the commit picker
    weekly_months: list[str] = []  # plan months with a weekly forecast for both regions; empty without one
    # With one stock report only: the SKUs it doesn't cover (the other BU's), suggested to be left out of the plan
    left_out_skus: list[str] = []


class SkuStatus(str, Enum):
    TO_ORDER = "TO_ORDER"
    NO_ORDER_NEEDED = "NO_ORDER_NEEDED"
    HOLDING_NOT_SET = "HOLDING_NOT_SET"
    NO_DEMAND_DATA = "NO_DEMAND_DATA"


class DemandValue(BaseModel):
    month: str  # "YYYY-MM"
    source: Literal["actual", "forecast"]
    value: float | None
    valid: bool


class OrderLine(BaseModel):
    """One planned order of the order plan: the date it is placed and its quantity."""
    date: _date  # the alias keeps the field name from shadowing the type
    qty: int
    moq_applied: bool = False
    original_qty: int | None = None  # set in the updated order plan when this order was edited: the submitted qty
    # In the updated order plan of a submitted plan: qty was worked out again from actual sales (original_qty is the
    # submitted qty; POs keep using that until the planner edits the order).
    recalculated: bool = False
    # The order's arithmetic: qty = buffer + cover - counted, rounded up (never below 0), then raised to the MOQ.
    # None in order plans saved before the buffer was kept whole.
    cover: float | None = None  # forecast sales from this order until the next order date
    counted: float | None = None  # stock on hand plus SIT still to arrive, when the order is placed


class MonthPlan(BaseModel):
    month: str  # "YYYY-MM"
    opening: float
    demand: float
    order: int | None  # None when holding is not set; in the order plan, the sum of the month's orders
    moq_applied: bool = False
    closing: float
    order_month: bool = True  # False only for order-plan months without an order date
    orders: list[OrderLine] = []  # the order plan's orders dated in this month; empty in the forecast
    # The order plan's SIT landing in this month (closing = opening + arrivals + order - demand). None in the forecast
    # and in order plans saved before arrival days, whose opening already included all SIT.
    arrivals: float | None = None
    edited: bool = False  # in the updated order plan: one of this month's orders was edited


class DemandWeek(BaseModel):
    """One forecast week's demand for a plan row: the weekly forecast as the file gives it. Used on the
    week's days other than Sundays (all its days when it has none); see weekly.demand_days."""
    start: date  # first day of the week inside its month
    end: date  # last day of the week inside its month
    cartons: float


class WeekActual(BaseModel):
    """What a plan row really sold in one week of the month (keyed by the week's first day), typed by the planner."""
    sap_code: str
    city: str | None
    week: date
    cartons: float


class ActualChange(BaseModel):
    """One change to a plan's actual sales: `week` is any day of the week; cartons None clears it."""
    sap_code: str
    city: str | None
    week: date
    cartons: float | None


class ActualWeek(BaseModel):
    """A week with actual sales on a plan row, with the forecast it replaced (days from the plan date only)."""
    start: date
    end: date
    cartons: float
    forecast: float


class SkuResult(BaseModel):
    sap_code: str
    supplier: str
    description: str
    packing_size: float | None
    lead_time_days: int | None
    moq: float
    sellable: float
    sit: float
    available: float
    pg_sellable: float | None = None  # breakdown of sellable, copied from SkuInput; None in older runs
    pdg_sellable: float | None = None
    pg_non_sellable: float | None = None
    pdg_non_sellable: float | None = None
    demand_values: list[DemandValue]  # actuals then forecasts, oldest first
    valid_count: int
    avg_sales: float | None  # average monthly sales of the valid values; None with no demand data
    buffer: float | None  # cartons: avg_sales / 30 x holding_days; None when holding is not set
    holding_days: float | None
    target: float | None
    required: int | None
    order_qty: int | None
    moq_applied: bool
    stock_cover_months: float | None
    next_calc_date: date | None
    status: SkuStatus
    zero_forecast: bool
    monthly: list[MonthPlan] | None = None  # the 12-month plan; None for runs saved before it
    # The order plan (ordering every order_cycle_weeks from the plan date) and its this-month values; the fields
    # above are the order demand forecast's. All None / False for runs saved before the weekly order cycle.
    order_cycle_weeks: int | None = None
    order_plan: list[MonthPlan] | None = None
    plan_order_up_to: float | None = None
    plan_cover: float | None = None  # the plan-date order's sales until the next order
    plan_required: int | None = None
    plan_order_qty: int | None = None
    plan_moq_applied: bool = False
    plan_status: SkuStatus | None = None
    # The SKU's SIT arrivals, copied from SkuInput (None in runs saved before the Stock in Transit file), and the
    # run-out flag: the day sellable stock plus arrivals so far, less demand, first falls below 0 before SIT still
    # due arrives, and that next arrival. Both None when not flagged.
    sit_arrivals: list[SitArrival] | None = None
    runs_out_on: date | None = None
    runs_out_arrival: date | None = None
    # The city this row plans ("YGN" / "MDY"): a SKU has a row per city with something in it. None for the one
    # combined row per SKU of runs saved before the city split.
    city: str | None = None
    # The demand shaped by the weekly forecast: every week of every plan month with a complete weekly forecast, in
    # date order (weeks of 0 included). None when the row's demand is flat: no weekly forecast, an all-zero one, no
    # avg sales, or a run saved before the weekly forecast (or between 8 and 13 Dec 2026, when shaping was off).
    demand_weeks: list[DemandWeek] | None = None
    edited: bool = False  # in the updated order plan of a submitted plan: one of this row's orders was edited
    # The row's weeks with actual sales, in date order, when a plan is read with them laid on (see actuals.py).
    actual_weeks: list[ActualWeek] | None = None
    # "PG", "PDG" or "PG + PDG": from the stock report(s) the SKU is in, else its principal's (see bu.py). Worked out
    # whenever a plan is read, so older runs get it too; None when it can't be told.
    bu: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _from_month_holding(cls, data: Any) -> Any:
        """A run saved while holding was in months stored `buffer` as the monthly average and had no average of
        its own; its target (average x holding months) is the buffer in cartons."""
        if isinstance(data, dict) and "holding_months" in data and "holding_days" not in data:
            data = {**data, "avg_sales": data.get("buffer"), "buffer": data.get("target"),
                    "holding_days": _months_to_days(data["holding_months"])}
        return data


DEFAULT_ORDER_CYCLE_WEEKS = 4  # for a principal whose cycle has not been entered
DAYS_PER_MONTH = 30  # holding days per month: buffer = average monthly sales / 30 x holding days


def _months_to_days(months: float | None) -> float | None:
    return None if months is None else months * DAYS_PER_MONTH


class SupplierSettings(BaseModel):
    supplier: str
    holding_days: float | None
    moq: float | None = None  # None only in runs saved before MOQ moved to supplier settings
    lead_time_days: int | None = None
    order_cycle_weeks: int | None = None  # None only in runs saved before the weekly order cycle

    @model_validator(mode="before")
    @classmethod
    def _from_month_holding(cls, data: Any) -> Any:
        """Runs saved while holding was in months: 1 month counts as 30 days."""
        if isinstance(data, dict) and "holding_months" in data and "holding_days" not in data:
            data = {**data, "holding_days": _months_to_days(data["holding_months"])}
        return data


# "holding_months" and "order_cycle_months" only appear in change-log lines written before those settings moved
# to days and weeks.
SettingField = Literal["holding_days", "moq", "lead_time_days", "order_cycle_weeks", "holding_months",
                       "order_cycle_months", "deleted"]   # deleted: old_value is the holding the row had


class SkuSettings(BaseModel):
    """One SKU's settings (both regions). In plans saved before settings moved to SKUs, settings_used held one entry
    per principal; HoldingPlan spreads those onto the principal's SKUs when the plan is read."""
    sap_code: str
    holding_days: float | None
    moq: float | None = None  # None only when spread from a run saved before MOQ moved to supplier settings
    lead_time_days: int | None = None
    order_cycle_weeks: int | None = None  # None only when spread from a run saved before the weekly order cycle

    @model_validator(mode="before")
    @classmethod
    def _from_month_holding(cls, data: Any) -> Any:
        if isinstance(data, dict) and "holding_months" in data and "holding_days" not in data:
            data = {**data, "holding_days": _months_to_days(data["holding_months"])}
        return data


def _is_principal_entry(entry: Any) -> bool:
    """A settings_used entry written while settings were per principal."""
    if isinstance(entry, dict):
        return "supplier" in entry and "sap_code" not in entry
    return isinstance(entry, SupplierSettings)


class SettingsLogEntry(BaseModel):
    id: int
    supplier: str   # the principal; for SKU lines the SKU's principal when it was saved ("" if unknown)
    sap_code: str | None = None   # None for lines written while settings were per principal
    field: SettingField
    old_value: float | None
    new_value: float | None
    changed_at: datetime


class HoldingPlan(BaseModel):
    plan_date: date
    actual_months: list[str]
    forecast_months: list[str]  # the 3 used
    plan_months: list[str] = []  # the 12 months of the 12-month plan; empty for runs saved before it
    skus: list[SkuResult]
    settings_used: list[SkuSettings]   # one per SAP code, in the order the SKUs first appear
    blocked_suppliers: list[str]   # principals whose every SKU has no holding (any of them, in older plans)
    counts: dict[str, int]  # TO_ORDER, NO_ORDER_NEEDED, HOLDING_NOT_SET, NO_DEMAND_DATA, ZERO_FORECAST
    plan_counts: dict[str, int] | None = None  # the same keys by order-plan status; None for older runs
    blocked_skus: list[str] = []   # SAP codes with no holding, sorted

    @model_validator(mode="before")
    @classmethod
    def _per_sku(cls, data: Any) -> Any:
        """Plans saved while settings were per principal: their settings_used entries are spread onto each of the
        principal's SAP codes, and blocked_skus is worked out from the SKU rows as calculated."""
        if not isinstance(data, dict):
            return data
        skus = data.get("skus") or []

        def get(s, key):
            return s.get(key) if isinstance(s, dict) else getattr(s, key, None)

        used = data.get("settings_used") or []
        if any(_is_principal_entry(e) for e in used):
            by_supplier = {get(e, "supplier"): e for e in used}
            spread: dict[str, Any] = {}
            for s in skus:
                entry, code = by_supplier.get(get(s, "supplier")), get(s, "sap_code")
                if entry is not None and code not in spread:
                    values = entry if isinstance(entry, dict) else entry.model_dump()
                    spread[code] = {**{k: v for k, v in values.items() if k != "supplier"}, "sap_code": code}
            data = {**data, "settings_used": list(spread.values())}
        if "blocked_skus" not in data:
            data = {**data, "blocked_skus": sorted({get(s, "sap_code") for s in skus
                                                    if get(s, "holding_days") is None})}
        return data

    @model_validator(mode="after")
    def _fill_bu(self) -> "HoldingPlan":
        from .bu import fill_bu
        fill_bu(self.skus)
        return self


class RunListItem(BaseModel):
    id: int
    created_at: datetime
    file_name: str
    sales_file_name: str
    pg_file_name: str | None = None  # None for runs saved before the stock reports
    pdg_file_name: str | None = None
    sit_file_name: str | None = None  # None for runs saved before the Stock in Transit file
    plan_date: date
    sku_count: int
    submitted_at: datetime | None = None  # when the plan was submitted; None until then (and for older runs)
    saved_at: datetime | None = None  # when the plan was saved; None for a working copy, not listed on Plans


class OrderEdit(BaseModel):
    """One order of a submitted plan set to a new quantity: the row (SAP code + city) and the order's date."""
    sap_code: str
    city: str | None = None  # None for the one combined row of runs saved before the city split
    date: _date
    qty: int


class EditLogEntry(BaseModel):
    """One change to a submitted plan's order: the quantity as submitted, before this change, and after it."""
    at: datetime
    sap_code: str
    city: str | None
    description: str
    supplier: str
    date: _date
    original: int
    old: int
    new: int
    below_moq: bool


class RunRecord(RunListItem):
    parsed: ParsedInput
    actual: ActualSales
    result: HoldingPlan
    stock: StockResult | None = None  # None for runs saved before the stock reports
    # Edits on a submitted plan: how many orders differ from the plan as submitted, every change made, newest first,
    # and which version `result` shows ("updated": with the edits; "original": as submitted).
    edit_count: int = 0
    edit_log: list[EditLogEntry] = []
    actuals: list[WeekActual] = []  # the plan's actual sales by week, laid on `result` unless version is "original"
    version: Literal["original", "updated"] = "original"
    # Principals whose settings changed since this plan was calculated (empty once submitted): recalculate to use them.
    settings_changed: list[str] = []
    # The other plan for this plan date that is submitted (None once this one is): only one plan per date is.
    date_submitted_by: int | None = None


class SupplierSummary(BaseModel):
    """A principal's roll-up. It has no settings columns: settings are per SKU."""
    supplier: str
    sku_count: int
    skus_to_order: int
    total_order_qty: int
    blocked_skus: int
    no_demand_skus: int
    zero_forecast_skus: int
    monthly_order_qty: list[int] | None = None  # per plan month; None for runs saved before the 12-month plan
    twelve_month_total: int | None = None
    # The order plan's figures. None for runs saved before the weekly order cycle; the monthly totals are
    # also None when none of the principal's SKUs has holding set, and None in months without an order date.
    plan_skus_to_order: int | None = None
    plan_total_order_qty: int | None = None
    plan_monthly_order_qty: list[int | None] | None = None
    plan_twelve_month_total: int | None = None


class SkuSettingView(BaseModel):
    """A row of SKU settings: the SKU's saved values, or the defaults (holding not set, MOQ 0, no lead time, 4 weeks)
    for a SKU in the latest plan with nothing saved."""
    sap_code: str
    description: str | None   # from the latest plan the SKU is in; None when no plan has it
    supplier: str | None
    bu: str | None = None
    holding_days: float | None
    moq: float
    lead_time_days: int | None
    order_cycle_weeks: int
    saved: bool = False


# ---- Purchase orders ---------------------------------------------------------------------------------------------

PO_STATUSES = ("Draft", "Approved", "Sent to principal", "Received", "Cancelled")


class POLine(BaseModel):
    """One line of a purchase order: a plan row's next order (SKU x region), copied when the PO was made."""
    sap_code: str
    description: str
    city: str | None  # "YGN" / "MDY"; None for plans saved before the city split
    cartons: int
    packing_size: float | None  # pieces per carton; None when the Data sheet has none
    moq_applied: bool
    order_date: date


class POStatusChange(BaseModel):
    status: str
    at: str  # Myanmar time, ISO text


class PurchaseOrder(BaseModel):
    """A purchase order for one principal, made from a plan. A copy: later changes to the plan don't touch it."""
    id: str  # "PO-<plan id>-<n>"
    run_id: int
    supplier: str
    status: str
    order_date: date  # the earliest line's order date
    created_at: str
    lines: list[POLine]
    history: list[POStatusChange]


class POCreate(BaseModel):
    """POST /api/runs/{id}/pos: the principals to make draft POs for."""
    suppliers: list[str]


class POLineChange(BaseModel):
    sap_code: str
    city: str | None
    cartons: int = Field(ge=0)  # whole cartons; 2.5 or -1 is refused


class POUpdate(BaseModel):
    """PATCH /api/pos/{id}: a new status and/or new line quantities (draft only)."""
    status: Literal["Draft", "Approved", "Sent to principal", "Received", "Cancelled"] | None = None
    lines: list[POLineChange] | None = None


class AuditEntry(BaseModel):
    """A line of the audit trail: one change to plans, settings or POs."""
    at: str  # Myanmar time, "YYYY-MM-DDTHH:MM:SS"
    action: str
    detail: str
    run_id: int | None = None


class HistorySummary(BaseModel):
    keys: int  # SKU-city series in the sales history
    months: list[str]  # months with any sales, oldest first


class HistoryImportResult(BaseModel):
    series: int  # SKU-region series written
    months: list[str]  # complete months imported, oldest first
    skipped: list[str]  # SAP codes left out: not in the latest plan, or no packing size there
