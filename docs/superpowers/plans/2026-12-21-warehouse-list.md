# Warehouse list Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Sellable / non-sellable stock is decided from a warehouse list the tool keeps, not from the upload.

**Architecture:** A `warehouses` table (File + normalized key, display name, sellable) filled once from the planner's
December files; `stock.parse_pg/parse_pdg` take the list and read Whs Code / Location; a Warehouses page edits it.

**Tech Stack:** FastAPI, pydantic, psycopg, openpyxl; React 19 + TypeScript, vitest.

**Spec:** docs/superpowers/specs/2026-12-21-warehouse-list-design.md

## Global Constraints

- Matching key: `parsing._norm(name)` (casefold, whitespace runs incl. U+00A0 → one space, trimmed).
- Unknown-warehouse warning: `"{report}: {n} warehouse(s) {is/are} not on the warehouse list: A (12.5 ctns), B (3 ctns); counted as non-sellable. Add them on the Warehouses page."`
  Up to 8 named, largest first, then "and N more". A blank cell is named "(blank)".
- Starting list filled once (app_flags `warehouses_filled`), audit "Warehouse list filled" "132 PG, 13 PDG".
- Never touch the real DB; tests use throwaway schemas.

## Review Focus

- A file whose warehouse column is missing → clear "No sheet has …" error naming Whs Code / Location.
- Same warehouse typed with different case / non-breaking spaces matches one row.
- Import file with a duplicate warehouse or a blank / unknown Sellable value is refused naming the rows.
- Adding a warehouse that already exists (different case) updates it, does not duplicate.
- Replacing a stock file on a draft plan uses the current list.

### Task 1: Warehouse model, list file, seed and storage (backend)

Files: `app/models.py` (Warehouse), `app/warehouses.py` (key, parse/export file), `app/warehouse_seed.py`,
`app/db.py` (table + `_fill_warehouses`), `app/repository.py` (get/save/delete), tests `tests/test_warehouses.py`.

### Task 2: Stock parsing reads Whs Code / Location through the list

Files: `app/stock.py`, `app/models.py` (StockLine.warehouse), `app/main.py` (pass the list), tests updated
(`test_stock`, `test_cities`, `test_export`, `test_holding`, `test_summary`, `test_templates`, `test_replace_file`),
`tests/helpers.py` (fixture list).

### Task 3: API

`GET/PUT /api/warehouses`, `DELETE /api/warehouses/{source}/{name}`, `POST /api/warehouses/read`,
`GET /api/warehouses/export`, templates `warehouses` + sample; audit lines. Tests in `tests/test_warehouses_api.py`.

### Task 4: Templates and samples for PG / PDG

PG: Item Code, BranchName, Whs Code, Ctn. PDG: StockCode, WH B, Location, Bin_Qty, U_Ratio. Samples use listed
warehouses (DC-YGN01 sellable, WD-YGN01 / "Damage Warehouse Pinlon - Yangon" non-sellable).

### Task 5: Frontend Warehouses page

`src/lib/warehouses.ts` (+ tests): filter, merge import, change list. `src/pages/WarehousesPage.tsx` (+ test),
route `/warehouses`, sidebar entry under Execution, api functions, types.

### Task 6: Full suites, review, browser check, merge on request.
