"""Importing a longer sales export (e.g. 24 months) into the sales history, from the Data hub. The export is in
pieces, like a plan's sales file; pieces become cartons with each SKU's packing size from the latest plan."""
from dataclasses import dataclass

from app.models import InputFileError, SalesExport


@dataclass
class HistoryImport:
    history: dict[tuple[str, str], dict[str, float]]
    months: list[str]  # complete months imported, oldest first
    skipped: list[str]  # SAP codes left out: not in the latest plan, or no packing size there


def import_history(export: SalesExport, packing: dict[str, float | None], before: str,
                   by_city: bool) -> HistoryImport:
    """Cartons per SAP code, region and month, for the months before `before` (the current month isn't complete).
    `by_city`: the latest plan is split by Yangon and Mandalay, so the export must say each row's branch."""
    if by_city and not export.has_branch:
        raise InputFileError("The sales export has no BranchName column, which is needed to split the history "
                             "between Yangon and Mandalay.")
    sources = export.city_pieces if by_city else {"": export.pieces}
    history: dict[tuple[str, str], dict[str, float]] = {}
    skipped, months = set(), set()
    for city, codes in sources.items():
        for code, by_month in codes.items():
            size = packing.get(code)
            if not size or size <= 0:
                skipped.add(code)
                continue
            kept = {m: pieces / size for m, pieces in by_month.items() if m < before}
            if kept:
                history[(code, city)] = kept
                months.update(kept)
    if not history:
        raise InputFileError("The sales export has no complete months for any SKU in the latest plan: none of its "
                             "items could be turned into cartons.")
    return HistoryImport(history=history, months=sorted(months), skipped=sorted(skipped))
