"""Each SKU's BU: PG when its stock is in the PG Expiry Check, PDG when it is in the PDG Stock List, and for a SKU in
neither, its principal's BU."""
from datetime import date

from app.models import HoldingPlan, SkuResult


def _row(code: str, supplier: str, city: str = "YGN", pg: float | None = 0.0, pdg: float | None = 0.0,
         pg_non: float | None = 0.0, pdg_non: float | None = 0.0) -> dict:
    sku = SkuResult.model_construct(
        sap_code=code, supplier=supplier, description=code, packing_size=1, lead_time_days=None, moq=0, sellable=0,
        sit=0, available=0, pg_sellable=pg, pdg_sellable=pdg, pg_non_sellable=pg_non, pdg_non_sellable=pdg_non,
        demand_values=[], valid_count=0, avg_sales=None, buffer=None, holding_days=None, target=None, required=None,
        order_qty=None, moq_applied=False, stock_cover_months=None, next_calc_date=None, status="NO_DEMAND_DATA",
        zero_forecast=False, city=city)
    return sku.model_dump()


def _bus(*rows: dict) -> dict[tuple[str, str | None], str | None]:
    plan = HoldingPlan.model_validate({
        "plan_date": date(2026, 10, 12), "actual_months": [], "forecast_months": [], "skus": list(rows),
        "settings_used": [], "blocked_suppliers": [], "counts": {}})
    return {(s.sap_code, s.city): s.bu for s in plan.skus}


def test_bu_comes_from_the_stock_file_the_sku_is_in():
    bus = _bus(_row("1", "A", pg=5), _row("2", "B", pdg=3), _row("3", "C", pdg_non=2), _row("4", "D", pg_non=-1))
    assert bus == {("1", "YGN"): "PG", ("2", "YGN"): "PDG", ("3", "YGN"): "PDG", ("4", "YGN"): "PG"}


def test_every_region_row_of_a_sku_gets_the_same_bu():
    bus = _bus(_row("1", "A", city="YGN"), _row("1", "A", city="MDY", pdg=4))
    assert bus == {("1", "YGN"): "PDG", ("1", "MDY"): "PDG"}


def test_a_sku_in_both_files_is_pg_and_pdg():
    assert _bus(_row("1", "A", pg=1, city="YGN"), _row("1", "A", pdg=1, city="MDY"))[("1", "YGN")] == "PG + PDG"


def test_a_sku_in_neither_file_takes_its_principals_bu():
    bus = _bus(_row("1", "A", pg=5), _row("2", "A"), _row("3", "B", pdg=1), _row("4", "B"))
    assert bus[("2", "YGN")] == "PG" and bus[("4", "YGN")] == "PDG"


def test_no_bu_when_the_principal_has_none_or_more_than_one():
    bus = _bus(_row("1", "A"), _row("2", "M", pg=1), _row("3", "M", pdg=1), _row("4", "M"))
    assert bus[("1", "YGN")] is None  # A has no stock in either file
    assert bus[("4", "YGN")] is None  # M has PG and PDG SKUs: no single BU to take


def test_no_bu_in_runs_saved_before_the_stock_reports():
    assert _bus(_row("1", "A", pg=None, pdg=None, pg_non=None, pdg_non=None))[("1", "YGN")] is None
