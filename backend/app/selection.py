"""SKUs left out of a plan on the New plan page: every SKU is in unless the planner unticks it."""
from app.models import ParsedInput, SkuOption


def exclude_skus(parsed: ParsedInput, codes: list[str]) -> ParsedInput:
    """A copy of parsed without the SKUs whose SAP codes are given, recorded as left out, and without their warnings.
    Raises ValueError for a code not in the Sales Forecast file, or when every SKU would be left out."""
    if not codes:
        return parsed
    wanted = set(codes)
    known = {s.sap_code for s in parsed.skus}
    unknown = [c for c in codes if c not in known]
    if unknown:
        raise ValueError(f"SKU '{unknown[0]}' is not in the Sales Forecast file, so it can't be left out.")
    kept = [s for s in parsed.skus if s.sap_code not in wanted]
    if not kept:
        raise ValueError("Every SKU is left out. Keep at least one SKU in the plan.")
    left_out = [SkuOption(sap_code=s.sap_code, description=s.description, supplier=s.supplier)
                for s in parsed.skus if s.sap_code in wanted]
    warnings = [w for w in parsed.warnings if w.sap_code not in wanted]
    return parsed.model_copy(update={"skus": kept, "excluded_skus": left_out, "warnings": warnings})
