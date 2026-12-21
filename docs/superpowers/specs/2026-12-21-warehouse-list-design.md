# Warehouse list: sellable or not decided by the tool, not the upload

Approved 2026-12-21.

## Why

Today whoever uploads the stock files decides what is sellable: PG Expiry Check's `Location` column says
Sellable / Non-Sellable on each row and PDG Stock List's `Sell or Non` column says blank / Non. The planner wants
the uploads to carry only where the stock is, and the tool to decide from a list it keeps, edited like SKU settings.

## What

- PG Expiry Check needs Item Code, **Whs Code** and Ctn (Location is no longer read).
- PDG Stock List needs StockCode, Bin_Qty, U_Ratio and **Location** (Sell or Non is no longer read). PDG Location holds
  warehouse names ("Promotion Warehouse Pinlon - Yangon"), some with non-breaking spaces.
- One warehouse list: rows of File (PG or PDG), Warehouse (the PG Whs Code or the PDG Location name) and Sellable
  (yes / no). A warehouse is matched ignoring case and runs of spaces (non-breaking spaces count as spaces).
- A warehouse not on the list: its stock is non-sellable, and the report gets one warning naming each such warehouse
  with its cartons, e.g. "PG Expiry Check: 2 warehouses are not on the warehouse list: WX-YGN09 (12.5 ctns),
  WX-MDY02 (3 ctns); counted as non-sellable. Add them on the Warehouses page." (user's choice, over stopping the
  upload).
- A "Warehouses" page beside SKU settings: add, edit, delete; Excel export and import (import is reviewed before
  saving, never deletes) with a template and a sample; every change in the audit trail.
- Starting list, filled once on first start (app_flags 'warehouses_filled'), on AWS too: from the planner's PG and PDG
  files of December 2026: 132 PG codes, each with the answer most of its cartons had (about 22 of 14,378 cartons
  change from today), and the 13 PDG location names.
- Saved plans keep their numbers: they store totals, not warehouse rows. A list change reaches new plans and stock
  files replaced later.
- The PG and PDG templates, samples and notes follow.

## Approaches

1. A stored list with its own page (chosen): the planner keeps it once, uploads stay plain.
2. Upload the list with each plan: puts the decision back on the uploader. Rejected.
3. A list in the code: nobody could change it. Rejected.

PDG by BinCode (it starts with codes like WD-YGN03) was considered; the planner kept Location: no guessing at a bin
pattern.

## Left to the builder

Page layout and wording; how many unknown warehouses a warning names before "and N more"; tie-break of the starting
list (cartons, then rows, then non-sellable).
