"""Each SKU's business unit (BU). The stock reports are the only source: a SKU with stock in the PG Expiry Check is
PG, one in the PDG Stock List is PDG, one in both is "PG + PDG". A SKU in neither (out of stock, or new) takes its
principal's BU when all of that principal's SKUs with stock are in one BU; otherwise it has none. Runs saved before
the stock reports have no breakdown, so no BU."""
from __future__ import annotations

from collections import defaultdict
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .models import SkuResult

BOTH = "PG + PDG"


def _own_bu(rows: list[SkuResult]) -> str | None:
    """A SKU's BU from its own stock lines, over all its region rows (sellable and non-sellable)."""
    pg = any((r.pg_sellable or 0) != 0 or (r.pg_non_sellable or 0) != 0 for r in rows)
    pdg = any((r.pdg_sellable or 0) != 0 or (r.pdg_non_sellable or 0) != 0 for r in rows)
    return BOTH if pg and pdg else "PG" if pg else "PDG" if pdg else None


def fill_bu(skus: list[SkuResult]) -> None:
    """Set bu on every row of skus, in place."""
    by_code: dict[str, list[SkuResult]] = defaultdict(list)
    for s in skus:
        by_code[s.sap_code].append(s)
    own = {code: _own_bu(rows) for code, rows in by_code.items()}
    # The BUs each principal's SKUs with stock are in: "PG + PDG" counts as both.
    principal: dict[str, set[str]] = defaultdict(set)
    for code, bu in own.items():
        if bu:
            principal[by_code[code][0].supplier].update(bu.split(" + "))
    for code, rows in by_code.items():
        found = principal[rows[0].supplier]
        bu = own[code] or (next(iter(found)) if len(found) == 1 else None)
        for r in rows:
            r.bu = bu
