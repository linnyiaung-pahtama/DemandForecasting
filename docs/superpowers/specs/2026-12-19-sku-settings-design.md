# SKU-level settings — design

## Why

SKUs under the same principal can need different holding days, MOQ, lead time and order cycle. Today one row per
principal (`supplier_settings`) feeds every SKU of that principal, so a SKU that differs cannot be planned right.

## What changes, in one line

Settings move from one row per principal to one row per SKU. The principal row goes away. Every SKU carries its own
holding days, MOQ, lead time and order cycle.

## Goals

- Each SKU (by SAP code) has its own holding days, MOQ (cartons), lead time (days) and order cycle (weeks).
- The plan uses each SKU's own values for its buffer, MOQ raise, lead time and order dates.
- The Settings page lists SKUs, with a Principal column, and keeps today's tools: Edit per row, Delete, Export,
  Import (review, then save), Template and Sample, change log.
- At the switch, each principal's saved values are copied onto its SKUs, so nothing that plans today stops planning.

## Non-goals

- No principal-level default or fallback (that was approach A; not chosen).
- No separate settings for Yangon and Mandalay: one row per SAP code covers both regions.
- Saved plans are not recalculated automatically; they keep their numbers until someone recalculates them.
- No change to the order rule itself (buffer + sales to next order − stock and in transit, rounded up, then MOQ).

## Anti-goals

- A SKU that plans today must not become "holding isn't set" because of the switch.
- Settings must not be lost if a SKU moves to a different principal in the data: rows are keyed by SAP code only.

## Approaches considered

- **A. Principal default with SKU overrides.** Least typing, new SKUs covered automatically; but every number needs a
  "whose value is this?" check. Not chosen.
- **B. Every SKU has its own full settings, no principal row.** One plain rule; more rows to keep up, and a new SKU
  has no holding until someone sets it. **Chosen by the planner.**
- **C. Holding and MOQ per SKU, lead time and cycle per principal.** Keeps order dates aligned per principal but
  cannot record a SKU whose lead time or cycle differs. Not chosen.

## Decided with the planner

- Approach B.
- A Principal column on the Settings table (sortable/filterable) and in the Excel export.
- On import, rows are matched by SAP code; the Principal and SKU name columns are for reading only and are ignored.
- At the switch, copy each principal's values onto every SKU it has.

## How it works

### Storage

- New table `sku_settings`, keyed by `sap_code`, with `holding_days` (nullable), `moq` (default 0),
  `lead_time_days` (nullable), `order_cycle_weeks` (default 4), plus `updated_at`.
- Change log and audit entries are per SAP code (today they are per principal; the log's key column now holds the SAP
  code, and the entry shows the SKU name and principal where known).
- `supplier_settings` is kept in the database untouched (not dropped) after the copy, so the switch can be checked or
  undone by hand. The app stops reading it.

### The switch (one-time copy)

- Runs once at startup when it has never run before and `supplier_settings` has rows; it records that it ran.
- The SKUs to copy onto: every SAP code seen in any saved run, with the principal it had in the **latest** run it
  appears in. (Builder's call, see below.) Each gets that principal's holding, MOQ, lead time and cycle.
- A SAP code whose principal has no saved row gets nothing (it was unplannable before too).
- Writes one audit entry summarising the copy (how many SKUs, from how many principals).
- Tests run it against throwaway schemas only.

### Planning (`holding.py`)

- `plan_all` takes settings keyed by SAP code. Each SKU row (each region) looks up its own SAP code.
- No row, or holding not set → the SKU is not planned and shows "holding isn't set", as a whole principal does today.
- `blocked_suppliers` becomes the list of blocked SKUs (SAP codes). Wherever the UI listed blocked principals (plan
  page banner, New plan page warning, Command Center count, Scenario lab) it lists blocked SKUs, grouped under their
  principal where it helps reading.
- `settings_used` records the values each SKU was calculated with, so "settings changed since this plan was
  calculated" compares per SKU and names the SKUs (grouped by principal).
- Order dates come from each SKU's own cycle. SKUs of one principal can now have different order dates.
- The old Data sheet `moq` / `lead_time_days` fields stay unread.

### Purchase orders

- Unchanged: still one purchase order per principal; each line keeps its own first order date and the order's date is
  the earliest line. This already works when lines have different dates.

### Settings page

- One row per SAP code: SAP code, SKU name, Principal, BU, Holding (days), MOQ (cartons), Lead time (days), Order cycle
  (weeks), actions (Edit, Delete).
- The rows are every SKU in the latest run plus every SAP code that has saved settings (a SKU not in the latest run
  shows its code, and name/principal from the most recent run it appears in, if any).
- Principal, SKU and BU filters like the plan page's (with select all / deselect all), and a "Holding not set only"
  filter so the planner can find SKUs that will not plan.
- Edit / Save / Cancel, Save all / Cancel all, inline delete confirm, change log: as today, per SKU.
- Limits stay as today: holding 15–720, lead time 0–365, cycle 1–52, MOQ ≥ 0.

### Excel export / import / template / sample

- Sheet "SKU settings", headers: SAP code, SKU name, Principal, Holding (days), MOQ (cartons), Lead time (days), Order
  cycle (weeks).
- Import matches by SAP code; blank holding/lead → not set, blank MOQ → 0, blank cycle → 4 (as today). Errors as
  today ("Row N: …", duplicate SAP code, out of range, at most 5 rows named). An SAP code the app has never seen is
  still accepted (it may arrive in the next data) and shown as added in the review.
- Formula-safe export of text cells as today (`_safe`).
- Template and Sample rebuilt for the new columns.

### Principal-level views

- The Principal summary (Supplier page and its export) drops its Holding, MOQ, Lead time and Order cycle columns.
  The settings live on the Settings page and in each SKU's breakdown. *Decided by the planner.*
- Monthly principal totals count a month as an order month when any of its SKUs orders in it (today they use the first
  SKU's months, which assumes all SKUs share a cycle). *My call.*
- A principal with only some SKUs blocked shows how many are blocked instead of a yes/no. *My call.*

### Calls made after the builder check

- **Plans saved before the switch:** when read, each principal entry in `settings_used` is spread onto that
  principal's SKUs. Straight after the copy, nothing shows as "settings changed", and Scenario lab, the Principal
  summary and the "saved before…" check keep working on old plans.
- **Old principal lines in the change log** stay visible, labelled as principal entries, next to the new SKU lines.
- **"Latest run" for the Settings page rows** means the same run it means today (`latest_run_id`).
- **The one-time copy runs once only.** It records that it ran, so deleting every SKU row later doesn't bring the old
  principal values back after a restart.

## Left to the builder

- Table/column names, API paths and model names.
- Which runs to read for the switch's SKU list, as long as it covers every SAP code in saved runs.
- Exact wording of banners and notes, following the app's current voice.
- Page performance with hundreds of rows (the plan page already handles more).
