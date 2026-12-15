# Purchase orders — design

## Why

The planner wants the app to turn a plan's orders into purchase orders, one per principal, and to keep track of
where each one stands. Someone downloads the PO's Excel file and sends it to the principal outside the app (email,
for example); the app never sends anything. The model is the coworker's app (`C:\projects\DemandForecastPro`,
"Purchase Orders"), restyled already into ours.

## Goals

- From a plan, create draft POs: one per principal that has an order, holding that plan's next order for each of
  its SKUs and regions.
- A Purchase orders page: a board with four columns — Draft, Approved, Sent to principal, Received — that cards
  move between, by dragging or by buttons.
- Open a PO to see its lines, change quantities while it is a draft, download its Excel file, cancel it or
  delete it, and see when its status changed.

## Non-goals

- **Not connected to commits** (planner's decision, 15 Dec 2026). Approved or sent POs are not offered on New plan;
  commits stay typed by hand. Linking them is a later step (see memory "commit carry-over idea").
- No sending from the app, no email.
- No prices or MMK values: the app has no prices. Cards and files show cartons and pieces only.
- No principal-specific Excel layouts yet ("not yet"); one simple layout for all.

## Anti-goals

- A PO must never change because its plan was recalculated, edited or deleted later: it is a copy.
- Creating POs must not change the plan in any way.

## Approaches considered

1. **The coworker's whole flow (chosen).** Create from a plan with a principal picker, a four-column board with
   drag and buttons, a PO dialog with editable draft quantities, Excel per PO, status history.
2. A plain list grouped by status with buttons. Less to build, scales to many POs, but looks less like his.
3. Excel only: "Create POs" downloads one file per principal, nothing stored or tracked. Loses the "where is this
   order" view, which is most of the point.

The planner picked 1.

## What a PO holds

- **Number:** `PO-<plan id>-<n>`, n counting from 1 within that plan (e.g. `PO-261211084740-3`). *(Builder's
  call, from the review.)* A number is never used twice, even after a delete — a deleted PO may already have been
  sent under it — so the last n per plan is stored apart from the POs (a small `po_numbers` table: run_id, last_n).
- **Principal**, **plan id** (the plan it came from), **order date**, **status**, **created at** (Myanmar time).
- **Lines:** for each plan row (SKU × region) of that principal whose order-plan next order is above 0
  (`plan_order_qty > 0`): SAP code, description, region (YGN / MDY, or none for a run without regions), cartons
  (`plan_order_qty`), packing size (pieces per carton, may be missing), whether MOQ raised it (`plan_moq_applied`),
  and that order's date (the first order of the row's order plan; the plan date if it has none).
- **Order date** of the PO: the earliest line date.
- **History:** each status change with its time.

A plan saved before the order plan existed (no `order_plan`) has no next orders: "Create POs" is not offered there.

## Statuses

Draft → Approved → Sent to principal → Received, plus Cancelled. Any status can be set from any other (the board
allows dragging back, as his does); every change is added to the history. Quantities can be edited only in Draft.
Cancelled POs leave the board; a line under it says how many are hidden, with a "Show cancelled" toggle that adds a
fifth Cancelled column, so a cancelled PO can still be opened, moved back or deleted *(builder's call, from the
review)*. Delete removes a PO entirely (asked once more).

## Screens

**Plan page.** A "Create POs" button in the plan header, beside Recalculate / Submit / Export. It opens a dialog
listing every principal with at least one line: name, number of lines, cartons. All are ticked, except principals
that already have a non-cancelled PO from this plan, which are unticked and marked "already has PO-…". They can be
ticked again on purpose (for example after deleting lines from the first PO); the server does not refuse it, the
dialog's warning is the guard *(builder's call, from the review)*. "Create N
draft POs" makes them and goes to the Purchase orders page. Works on draft and submitted plans alike.

**Purchase orders page** (`/pos`, sidebar link "Purchase orders" after Plans). The redesign's look: gradient
caption, title, a short line on what POs are. Four columns, each with a coloured dot, its count and its cartons
total. A card: PO number (mono), principal (bold), "N lines · N ctn", order date, "plan #…". Dragging a card onto
another column changes its status; every card also opens the PO dialog, so nothing needs dragging. Empty state:
"No purchase orders yet. Open a plan and click Create POs."

**PO dialog.** Number, status, principal. A table of lines: SKU (code, description), region, cartons (an input
while Draft), pieces, MOQ mark. The status history ("Draft 15 Dec, 10:02 → Approved …"). Buttons: Excel, Delete,
and by status — Draft: Save quantities, Approve; Approved: Mark sent; Sent: Mark received; any but Received /
Cancelled: Cancel PO. Quantities must be whole cartons, 0 or more; a line set to 0 stays on the PO but is left out
of the Excel file.

## Excel file (one per PO)

`<PO number> <principal>.xlsx`, one sheet: PO number, principal, order date, plan id, status at the top, then a
table — SAP code, description, region (Yangon / Mandalay), cartons, pieces (cartons × packing size, blank when the
packing size is missing) — and a total row. Uses the export module's existing helpers, so text is made safe the
same way as the plan export.

## Backend

- Tables `purchase_orders` (id text primary key, run_id bigint, supplier, status, order_date, created_at,
  lines_json, history_json) and `po_numbers` (run_id primary key, last_n) — no foreign key to `runs`, so a plan
  can still be deleted and its POs stay.
- Routes: `POST /api/runs/{id}/pos` (body: the principals; 422 when none has lines, 404 for a missing plan),
  `GET /api/pos`, `PATCH /api/pos/{id}` (status and/or lines; lines refused unless Draft), `DELETE /api/pos/{id}`,
  `GET /api/pos/{id}/export`.
- Tests in the throwaway-schema style of the existing ones.

## Left to the builder

Component split, dialog markup (a native `<dialog>` is fine), exact column widths and colours within the redesign's
tokens, test names.
