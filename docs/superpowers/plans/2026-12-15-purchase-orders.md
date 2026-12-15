# Purchase Orders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a plan's next orders into draft purchase orders per principal, track them on a four-column board, and
download each as an Excel file.

**Architecture:** A pure backend module builds PO lines from a saved plan's `HoldingPlan`; the repository stores POs
as JSON rows in a new `purchase_orders` table with a `po_numbers` counter; five FastAPI routes expose them. The
frontend adds a "Create POs" dialog to the plan header and a `/pos` board page with a PO dialog.

**Tech Stack:** FastAPI, psycopg 3, openpyxl, pytest (throwaway schema via the `db` fixture); React 19 + TypeScript,
react-router, vitest + Testing Library (jsdom, `fireEvent`, `fetch` stubbed with `vi.stubGlobal`).

**Spec:** `docs/superpowers/specs/2026-12-15-purchase-orders-design.md`

## Global Constraints

- Not connected to commits: nothing on New plan reads POs.
- No prices or MMK values anywhere.
- A PO is a copy: recalculating, submitting or deleting its plan never changes it; no foreign key to `runs`.
- PO number `PO-<plan id>-<n>`; n never reused for a plan, even after a delete (`po_numbers.last_n`).
- Statuses exactly: `Draft`, `Approved`, `Sent to principal`, `Received`, `Cancelled`; any → any; each change is
  appended to history with Myanmar time (`repository._now()`).
- Lines editable only while `Draft`; quantities whole cartons ≥ 0.
- Times are Myanmar time ISO text, like `runs.created_at`.
- Frontend checks: `npx vitest run`, `npm run build`, `npm run lint` from `frontend/`. Do not run Prettier.
- Backend tests: `backend\.venv\Scripts\python.exe -m pytest` from `backend/`; never point tests at the real DB.

## Review Focus

1. A plan row with `plan_order_qty` None (holding not set) or 0 → no line; a principal with no lines is not offered.
2. A run saved before the order plan (every `order_plan` None) → Create POs returns 422 and the button is hidden.
3. Delete the highest-numbered PO, then create again → the new number is higher, not reused.
4. PATCH lines on a non-Draft PO → 409, lines unchanged.
5. Packing size missing → pieces blank in the dialog and the Excel file, not 0 or NaN.

---

### Task 1: PO lines from a plan

**Files:**
- Create: `backend/app/purchase_orders.py`
- Modify: `backend/app/models.py` (add models after `SkuResult`)
- Test: `backend/tests/test_purchase_orders.py`

**Interfaces:**
- Produces (models.py):
  `POLine(BaseModel)`: `sap_code: str, description: str, city: str | None, cartons: int, packing_size: float | None,
  moq_applied: bool, order_date: date`
  `PurchaseOrder(BaseModel)`: `id: str, run_id: int, supplier: str, status: str, order_date: date,
  created_at: str, lines: list[POLine], history: list[POStatusChange]`
  `POStatusChange(BaseModel)`: `status: str, at: str`
  `PO_STATUSES = ("Draft", "Approved", "Sent to principal", "Received", "Cancelled")`
- Produces (purchase_orders.py): `lines_by_supplier(plan: HoldingPlan) -> dict[str, list[POLine]]` — only rows with
  `plan_order_qty` > 0; `order_date` = first `OrderLine.date` across the row's `order_plan` months, else
  `plan.plan_date`; dict ordered by supplier name, lines by SAP code then city (YGN before MDY).
  `po_order_date(lines: list[POLine]) -> date` — earliest line date.

- [ ] **Step 1: Write the failing tests** (build `HoldingPlan` from the fixture as `test_api.py` does: post
  `files()` to `/api/runs` with holding set for CFC via `PUT /api/settings`, then recalculate, and read `result`)
  - `test_lines_only_for_rows_with_an_order`: every line has `cartons > 0`; suppliers without holding are absent.
  - `test_line_copies_the_rows_next_order`: for one CFC row, `cartons == plan_order_qty`,
    `moq_applied == plan_moq_applied`, `order_date ==` its first order line's date, `packing_size` copied.
  - `test_po_order_date_is_the_earliest_line`.
  - `test_old_run_without_order_plan_has_no_lines`: set every `order_plan=None, plan_order_qty=None` → `{}`.
- [ ] **Step 2:** Run `python -m pytest tests/test_purchase_orders.py -q` → FAIL (module missing).
- [ ] **Step 3:** Implement the models and both functions.
- [ ] **Step 4:** Run again → PASS.
- [ ] **Step 5:** Commit `feat: purchase order lines from a plan's next orders`.

### Task 2: Storing POs and the routes

**Files:**
- Modify: `backend/app/db.py` (SCHEMA), `backend/app/repository.py`, `backend/app/main.py`
- Test: `backend/tests/test_po_api.py`

**Interfaces:**
- Consumes: Task 1 models and `lines_by_supplier`, `po_order_date`.
- Produces (repository): `create_pos(run_id: int, groups: dict[str, list[POLine]]) -> list[PurchaseOrder]`
  (one transaction: `INSERT ... ON CONFLICT DO UPDATE SET last_n = po_numbers.last_n + k RETURNING last_n` to take
  k numbers), `list_pos() -> list[PurchaseOrder]` (newest first), `get_po(id) -> PurchaseOrder | None`,
  `save_po(po: PurchaseOrder) -> None`, `delete_po(id) -> bool`.
- Produces (routes):
  `POST /api/runs/{run_id}/pos` body `{"suppliers": [str]}` → `list[PurchaseOrder]` (404 missing plan; 422 when none
  of the given suppliers has lines, detail names that); suppliers not in the plan are ignored.
  `GET /api/pos` → `list[PurchaseOrder]`.
  `PATCH /api/pos/{id}` body `{"status"?: str, "lines"?: [{"sap_code","city","cartons"}]}` → `PurchaseOrder`
  (404; 422 unknown status or cartons not a whole number ≥ 0; 409 lines on a non-Draft PO; a status equal to the
  current one adds no history). Lines are matched by (sap_code, city); only `cartons` changes.
  `DELETE /api/pos/{id}` → 204 (404 when missing).
- Tables: `purchase_orders (id text PRIMARY KEY, run_id bigint NOT NULL, supplier text NOT NULL, status text NOT NULL,
  order_date text NOT NULL, created_at text NOT NULL, lines_json text NOT NULL, history_json text NOT NULL)`,
  `po_numbers (run_id bigint PRIMARY KEY, last_n integer NOT NULL)`, both `IF NOT EXISTS`.

- [ ] **Step 1: Write the failing tests** (client fixture as in `test_delete_run.py`; set holding for every supplier
  with `PUT /api/settings` and recalculate so lines exist)
  - `test_create_makes_one_draft_per_chosen_principal`: two suppliers → two POs, status `Draft`, ids
    `PO-<run>-1`, `PO-<run>-2`, history `[{"status": "Draft", ...}]`.
  - `test_create_with_no_lines_is_422`; `test_create_for_missing_plan_is_404`.
  - `test_numbers_are_not_reused_after_delete`: create 2, delete `-2`, create 1 → `-3`.
  - `test_po_is_a_copy`: change holding, recalculate the plan → GET PO lines unchanged; delete the plan → PO still
    listed.
  - `test_status_change_is_recorded`: PATCH Approved → status Approved, 2 history entries.
  - `test_lines_editable_only_in_draft`: PATCH cartons on Draft → saved; after Approved → 409, unchanged.
  - `test_bad_cartons_is_422` (−1 and 2.5); `test_unknown_status_is_422`; `test_delete_po`.
- [ ] **Step 2:** Run `python -m pytest tests/test_po_api.py -q` → FAIL (404/405 routes).
- [ ] **Step 3:** Implement tables, repository methods and routes.
- [ ] **Step 4:** Run again → PASS; then the whole backend suite → all pass.
- [ ] **Step 5:** Commit `feat: store purchase orders and move them through their statuses`.

### Task 3: PO Excel file

**Files:**
- Modify: `backend/app/export.py`, `backend/app/main.py`
- Test: add to `backend/tests/test_po_api.py`

**Interfaces:**
- Produces: `build_po_export(po: PurchaseOrder) -> bytes` in export.py (reuses `_safe`, `CITY_NAME`);
  `GET /api/pos/{id}/export` → xlsx, `Content-Disposition: attachment; filename="<id> <supplier>.xlsx"` (supplier
  passed through `_safe` and stripped of `"`); 404 when missing.
- Sheet "Purchase order": rows 1–5 label/value — `PO number`, `Principal`, `Order date` (date cell), `Plan`,
  `Status`; row 7 headers `SAP code, Description, Region, Cartons, Pieces`; lines with cartons > 0 from row 8;
  then a `Total` row summing cartons and pieces. Region via `CITY_NAME` (blank when city is None). Pieces =
  cartons × packing size, blank when packing size is None.

- [ ] **Step 1: Write the failing tests**: `test_po_export_lists_lines_and_total` (open with openpyxl: header values
  at A1:B5, headers on row 7, a line row, Total equals the sum), `test_po_export_skips_zero_lines`,
  `test_po_export_pieces_blank_without_packing_size` (build a `PurchaseOrder` by hand for this one).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: an Excel file per purchase order`.

### Task 4: Create POs from a plan

**Files:**
- Modify: `frontend/src/types.ts`, `frontend/src/api.ts`, `frontend/src/components/RunHeader.tsx`,
  `frontend/src/pages/RunLayout.tsx` (pass what RunHeader needs), `frontend/src/styles/base.css` (dialog styles)
- Create: `frontend/src/components/CreatePosDialog.tsx`, `frontend/src/lib/purchaseOrders.ts`
- Test: `frontend/src/lib/purchaseOrders.test.ts`, `frontend/src/components/CreatePosDialog.test.tsx`

**Interfaces:**
- Produces (types.ts): `POLine`, `PurchaseOrder`, `POStatus` matching Task 1 (dates as ISO strings).
- Produces (api.ts): `listPos(): Promise<PurchaseOrder[]>`, `createPos(runId: number, suppliers: string[]):
  Promise<PurchaseOrder[]>`, `updatePo(id: string, change: { status?: POStatus; lines?: {sap_code: string;
  city: string | null; cartons: number}[] }): Promise<PurchaseOrder>`, `deletePo(id: string): Promise<void>`,
  `poExportUrl(id: string): string` (encodeURIComponent the id).
- Produces (lib/purchaseOrders.ts): `principalOrders(result: HoldingPlan): {supplier: string; lines: number;
  cartons: number}[]` (rows with `plan_order_qty` > 0, by supplier name) — the dialog's list, same rule as Task 1;
  `hasOrderPlan` reuse from `lib/mode` for hiding the button.
- RunHeader gains a `Create POs` button (icon `box`) between Submit and Export, hidden when the run has no order
  plan; it opens `CreatePosDialog` (a native `<dialog>` shown with `showModal`, focus on the first checkbox,
  Escape closes). The dialog loads `listPos()` to mark principals with a non-cancelled PO from this run: unticked,
  "already has PO-…". Button text `Create N draft POs` (disabled at 0). On success navigate to `/pos`.

- [ ] **Step 1: Write the failing tests**: `principalOrders` counts lines and cartons and skips zero/None;
  dialog test (stub fetch): lists principals ticked, one with an existing PO unticked with its number, clicking
  create POSTs the ticked names to `/api/runs/<id>/pos`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; build and lint clean.
- [ ] **Step 5:** Commit `feat: create draft purchase orders from a plan`.

### Task 5: Purchase orders page

**Files:**
- Create: `frontend/src/pages/PurchaseOrdersPage.tsx`, `frontend/src/components/PoDialog.tsx`,
  `frontend/src/styles/pos.css`
- Modify: `frontend/src/App.tsx` (route `/pos`, `<main className="page">`), `frontend/src/components/Sidebar.tsx`
  (`{ to: '/pos', name: 'Purchase orders', icon: 'box' }` after Plans), `frontend/src/components/Sidebar.test.tsx`
  (expected links)
- Test: `frontend/src/pages/PurchaseOrdersPage.test.tsx`

**Interfaces:**
- Consumes: Task 4 api functions and types.
- Board: caption "Execution", title "Purchase orders", one line "Drafts come from a plan's next orders. Download
  each as Excel and send it to the principal; move it along as it goes." Columns Draft / Approved / Sent to principal
  / Received (dots: muted, action, violet, ok) with count and cartons total; a card per PO (number mono, principal
  bold, "N lines · N ctn", "order <d Mon>", "plan #<id>") is a button that opens `PoDialog`, and is draggable
  (HTML5 drag; dropping on a column PATCHes the status). "N cancelled hidden · Show cancelled" toggle adds a
  Cancelled column. Empty: "No purchase orders yet. Open a plan and click Create POs."
- PoDialog: number, status chip, principal; table SKU (code, description) / Region / Cartons (number input in
  Draft) / Pieces / MOQ mark; history "Draft 15 Dec, 10:02 → …"; buttons Excel (link), Delete (asks once more in the
  dialog), and per status: Draft — Save quantities, Approve (saves quantities first); Approved — Mark sent; Sent —
  Mark received; any but Received/Cancelled — Cancel PO; Cancelled — Back to draft. Errors from the API show in the
  dialog.

- [ ] **Step 1: Write the failing tests** (stub fetch with two POs, one Draft one Approved): cards in the right
  columns; opening the Draft shows inputs and Approve PATCHes `{status: "Approved"}` after saving lines; the
  Approved one has no inputs and offers Mark sent; Delete asks, then DELETEs; cancelled POs hidden until the toggle.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; full vitest, build, lint clean.
- [ ] **Step 5:** Commit `feat: purchase orders board`.

### Task 6: Check it end to end and document it

**Files:**
- Modify: `README.md` (a short "Purchase orders" section: where they come from, statuses, Excel, not linked to
  commits yet)

- [ ] **Step 1:** In the browser (scratch backend 8001 / frontend 5174): open a plan, Create POs, move one through
  every status, edit a draft quantity, download its Excel, cancel and show cancelled, delete one, create again and
  see the number move on.
- [ ] **Step 2:** Update README; commit `docs: purchase orders`.
