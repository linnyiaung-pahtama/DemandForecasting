# SKU-level settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Holding days, MOQ, lead time and order cycle are set per SKU (SAP code) instead of per principal.

**Architecture:** A new `sku_settings` table replaces `supplier_settings` for reading; a one-time copy at startup
spreads each principal's row onto its SAP codes (from every saved run). `plan_all` looks settings up by SAP code.
Old plans' per-principal `settings_used` are spread onto their SKUs when the plan is read (a model validator), so
everything downstream only ever sees per-SKU settings.

**Tech Stack:** FastAPI, pydantic, psycopg/PostgreSQL, openpyxl; React 19 + TypeScript + Vite, vitest.

**Spec:** docs/superpowers/specs/2026-12-19-sku-settings-design.md

## Global Constraints

- Limits unchanged: holding 15–720 whole days or blank; MOQ whole ≥ 0 (blank → 0); lead time 0–365 whole or blank;
  cycle 1–52 whole weeks (blank → 4).
- One row per SAP code; it covers both regions.
- Tests use throwaway schemas only; never the real DB. Never run Prettier.
- Backend tests: from `backend/`, `.\.venv\Scripts\python.exe -m pytest <files> -q -p no:cacheprovider`.
- Frontend: `npx vitest run --pool=vmThreads --maxWorkers=2`, `npx tsc -b`, `npm run lint`, `npm run build`.
- Commit locally on main with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. SAP codes read from Excel as numbers (3401211001 → "3401211001", 3.401211001E9) must match the plan's codes.
2. A plan saved before the switch must open, show no "settings changed" right after the copy, and run Scenario lab.
3. The copy must run once only and never again, even after every SKU row is deleted.
4. A principal with some SKUs blocked and some not must still show its order totals for the planned SKUs.
5. SKU names/principals that start with "=" must stay text in the export.

---

### Task 1: SKU settings storage and the switch-over copy

**Files:** Modify `backend/app/db.py`, `backend/app/models.py`, `backend/app/repository.py`.
Test: `backend/tests/test_sku_settings_repo.py` (new); update `backend/tests/test_repository.py`,
`backend/tests/test_copy_from_sqlite.py`.

**Interfaces — Produces:**
- `models.SkuSettings(sap_code: str, holding_days: float | None, moq: float | None = None, lead_time_days: int | None = None, order_cycle_weeks: int | None = None)` with the same holding_months→days validator as `SupplierSettings`.
- `models.SettingsLogEntry.sap_code: str | None = None` (None = an old principal line).
- `models.SkuSettingView(sap_code, description: str | None, supplier: str | None, bu: str | None, holding_days, moq: float, lead_time_days, order_cycle_weeks: int, saved: bool)`.
- `Repository.get_sku_settings() -> dict[str, SkuSettings]`
- `Repository.save_sku_settings(items: list[SkuSettings], principals: dict[str, str]) -> list[SettingsLogEntry]` (log rows carry `sap_code` and `supplier = principals.get(code, "")`).
- `Repository.delete_sku_settings(sap_code: str, supplier: str = "") -> bool`
- `Repository.sku_directory() -> dict[str, tuple[str, str]]`: SAP code → (description, principal) from the latest run each code appears in.
- `Repository.get_principal_settings()` = today's `get_settings` renamed (only the copy test still reads it); `save_settings`/`delete_settings` for principals are removed.
- db: table `sku_settings(sap_code text PK, holding_days double precision NULL, moq double precision NOT NULL DEFAULT 0, lead_time_days integer NULL, order_cycle_weeks integer NOT NULL DEFAULT 4, updated_at text NOT NULL)`; `settings_log.sap_code text NULL`; table `app_flags(name text PK, at text NOT NULL)`; `_copy_principal_settings(conn)` called from `init_schema`, guarded by flag `sku_settings_copied`, which it always sets. When it copies anything it writes audit `("SKU settings copied from principal settings", "<n> SKUs from <m> principals")`.

- [ ] Write tests: copy spreads A's row onto its two codes and B's onto its one; a code whose principal has no row gets nothing; a code's principal is taken from its latest run; the audit line is written; deleting every SKU row and opening a new `Repository` copies nothing; save logs per field with sap_code and supplier; delete returns False when missing; `sku_directory` returns the latest description/principal.
- [ ] Run them → fail. Implement. Run → pass. Update test_repository/test_copy_from_sqlite to the new names. Commit "feat: store settings per SKU and copy principal settings onto SKUs once".

### Task 2: Planning, scenario, summary and plan export per SKU

**Files:** `backend/app/models.py` (HoldingPlan), `holding.py`, `scenario.py`, `summary.py`, `export.py`, `edits.py`.
Tests: update `test_holding.py`, `test_scenario*.py`, `test_summary.py`, `test_export.py`, plus new cases.

**Interfaces — Produces:**
- `HoldingPlan.settings_used: list[SkuSettings]`; a before-validator spreads old entries (with `supplier`, no `sap_code`) onto each unique SAP code in `skus` with that supplier.
- `HoldingPlan.blocked_skus: list[str] = []` (SAP codes, sorted, unique); filled by the before-validator from `skus` with holding None when the key is absent. `blocked_suppliers` now means principals whose every SKU is blocked.
- `plan_all(parsed, actual, settings: dict[str, SkuSettings], plan_date)`; a code with no row plans with holding None, MOQ 0, lead None, cycle 4.
- `scenario_inputs(..., settings_used: list[SkuSettings], ...) -> (..., dict[str, SkuSettings])`; `figures` groups principals from `plan.skus`; `blocked = len(plan.blocked_skus)`.
- `SupplierSummary` loses `holding_days`, `moq`, `lead_time_days`, `order_cycle_weeks`. Monthly totals are None only when every SKU of the principal is blocked; a plan month counts when any SKU has `order_month` there.
- Plan export: "Principal Summary" drops Holding and Order Cycle; "Settings Used" becomes SAP Code, SKU Name, Principal, Holding (days), MOQ, Lead Time (days), Order Cycle (weeks).
- edits.py message: "its holding isn't set".

- [ ] Tests: two SKUs of one principal with holding 30 and 60 get buffers from their own values; cycles 2 and 4 give different order dates; old-run JSON with principal settings_used loads as per-SKU entries and `blocked_skus` filled; a principal half blocked still has monthly totals; scenario runs on an old run.
- [ ] Fail → implement → pass; run the backend tests that import these modules. Commit "feat: plan each SKU with its own settings".

### Task 3: SKU settings Excel file, template and sample

**Files:** `backend/app/settings_file.py`, `backend/app/templates.py`; tests `backend/tests/test_settings_file.py`, `test_templates.py`.

**Interfaces — Produces:** `SHEET = "SKU settings"`, `HEADERS = ["SAP code", "SKU name", "Principal", "Holding (days)", "MOQ (cartons)", "Lead time (days)", "Order cycle (weeks)"]`; required headers: SAP code and the four values. `parse_settings_file(bytes) -> list[SkuSettings]`; numbers as codes become their whole-number text; errors "Row N: the SAP code is blank." / "Row N: <code> is already on row M." / "Row N: <code>: holding must …". `settings_workbook(wb, rows: list[SkuSettingView])`, `build_settings_export(rows)`; every text cell through `_safe`. Sample: ("1000000001", "Sample SKU A", "Sample Principal A", 45, 10, 14, 4) and ("1000000002", "Sample SKU B", "Sample Principal A", blank, 0, blank, 2).

- [ ] Tests (rewrite the principal ones): read, numeric code, duplicate, blank code, out of range, export→read round trip, "=" name stays text. Fail → implement → pass. Commit "feat: SKU settings Excel file".

### Task 4: Settings API per SKU

**Files:** `backend/app/main.py`; tests `test_settings_file.py` (endpoint cases), `test_api.py`, others that call `/api/settings`.

**Interfaces — Produces:** `GET /api/settings -> list[SkuSettingView]` (codes in the latest run ∪ saved codes; description/principal/BU from the latest run, else `sku_directory`; sorted by principal then code); `PUT /api/settings` body items `{sap_code, holding_days, moq, lead_time_days, order_cycle_weeks}` (422 names the SAP code); `DELETE /api/settings/{sap_code}` (404 "<code> has no saved settings."); `GET /api/settings/export` file "SKU settings YYYY-MM-DD.xlsx"; `POST /api/settings/read -> list[SkuSettings]`. Audits "SKU settings saved"/"SKU settings deleted". `settings_changed` returns SAP codes whose current settings differ from `settings_used`. All `plan_all` calls use `repo.get_sku_settings()`.

- [ ] Tests, fail → implement → pass; then the full backend suite in the background. Commit "feat: settings API per SKU".

### Task 5: Settings page per SKU

**Files:** `frontend/src/types.ts`, `api.ts`, `lib/settings.ts` (+ test), `pages/SettingsPage.tsx` (+ test), `styles/settings.css`.

**Interfaces — Produces:** TS `SkuSettings`, `SkuSettingView`, `SettingsLogEntry.sap_code: string | null`; `saveSettings(items: SkuSettings[])`, `deleteSettings(sapCode)`, `readSettingsFile -> SkuSettings[]`; `mergeImport` keyed by `sap_code`. Page: title "SKU settings"; columns SAP code, SKU name, Principal, BU, Holding, MOQ, Lead time, Order cycle, actions; Principal / SKU / BU multi-select filters like the plan page's plus "Holding not set only"; Edit/Save/Cancel, Save all/Cancel all, delete confirm, import review, export, Template · Sample; change log shows SKU lines as "<name> (<code>)" and old lines labelled "Principal <name>". Sidebar label "SKU settings".

- [ ] lib tests then page tests, fail → implement → pass; tsc, lint. Commit "feat: SKU settings page".

### Task 6: Other pages

**Files:** `lib/newPlan.ts` + `UploadPage.tsx` (blocked SKUs grouped by principal), `lib/commandCenter.ts` (blocked = `blocked_skus.length`), `components/RunHeader.tsx` (banner "SKU settings changed since this plan was calculated (n SKUs: Principal A, Principal B)."), `lib/principalSummary.ts` + Supplier page + `PlanPage.tsx`/`lib/planView.ts` (drop the principal settings line/columns), `ScenarioLabPage.tsx` copy ("SKUs whose holding isn't set").

- [ ] Update their tests first, fail → implement → pass; full frontend suite, tsc, lint, build. Commit "feat: show blocked SKUs and per-SKU settings changes".

### Task 7: Verify

- [ ] Restart the scratch backend (8001, ui_scratch schema), check the copy happened, Settings page edit/import/export, a plan recalculated with two SKUs set differently. Final review by a fresh reviewer; fix Critical/Important findings with tests.
