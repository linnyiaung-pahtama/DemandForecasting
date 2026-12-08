# UI/UX redesign: handoff for implementation

This folder holds the approved redesign mockups for the Order Plan Tool frontend and the brief for building them into `frontend/src`. The live canvas is https://claude.ai/artifact/VC268kdrrtk8JJC97vxtfc (the files in `mockups/` are a copy of it).

## Ground rules

- **Frontend only.** Do not change any calculation, API response shape, export sheet or database schema unless a section below marks the item as **New feature (backend)**. Build those last, and only after the restyle is done.
- **Keep every existing behaviour**: both plan modes (`?mode=forecast`), Months | Weeks columns, region filter for runs split by city, legacy-run messages ("Recalculate to see the order plan", runs saved before the stock or SIT files), commits editing, blocked principals, run-out flags, warnings grouped by source.
- Keep `npm --prefix frontend run test` and the backend tests passing. Update the tests in `frontend/src/lib/*.test.ts` only where a helper's output legitimately changes.
- Keep real `<button>`, `<a href>`, `<input>` with `<label>`; `aria-label` on icon-only buttons; text contrast at least 4.5:1; hit targets at least 36-44px.
- Mockup numbers, file names and run history are illustrative. Use the real data from the API everywhere.

## How to read the mockup files

Each `mockups/*.dc.html` is one screen in a templating format used by the design canvas. Ignore `support.js`, `<x-dc>`, `<helmet>`, `<sc-for>` (a loop), `<sc-if>` (a condition) and `{{ holes }}`. What matters:

- **The markup and inline styles** give layout, spacing, sizes, colours and copy. Treat the copy as final unless it contradicts the app's real behaviour.
- **The `renderVals()` function** at the bottom holds the sample rows and the per-state styles (for example the chip colours per status, or the input style for edited / missing / invalid values).
- The files do not render outside the canvas; open the canvas link above to see them.

| Mockup | Replaces |
|---|---|
| `Main.dc.html` | `pages/PlanPage.tsx` (plus `WarningsPanel`, `ModeSwitch`, `ColumnSwitch`, `StatusChip`) |
| `SkuDrawer.dc.html` | `components/SkuDetail.tsx` |
| `NewPlan.dc.html` | `pages/UploadPage.tsx` (plus `CommitEditor`) |
| `PrincipalSummary.dc.html` | `pages/SupplierPage.tsx` |
| `Settings.dc.html` | `pages/SettingsPage.tsx` |
| `History.dc.html` | `pages/HistoryPage.tsx` |

## 1. Design tokens and global styles (`index.css`, `index.html`)

Replace the "stock-ledger" theme with these tokens and rebuild the base element styles from them.

```css
:root {
  --ground: #F5F6F8;        /* page background */
  --surface: #FFFFFF;
  --surface-alt: #F9FAFB;   /* table headers, footers */
  --surface-sunk: #F2F4F7;  /* segmented control track, neutral chips */
  --ink: #0E1726;           /* top bar, headings, active tab */
  --ink-2: #1F2A3C;         /* active nav item on the dark bar */
  --text: #1D2939;
  --text-2: #344054;
  --muted: #5D6B7E;
  --on-dark-muted: #C2CBD8;
  --line: #E4E7EC;
  --line-strong: #CDD3DC;
  --action: #2347C8;  --action-dark: #1A379E;  --action-tint: #EEF2FF;  --action-line: #B9C6F5;
  --order: #B4460A;   --order-tint: #FFF2E8;   --order-line: #F9CFAE;    /* ONLY for cartons to order */
  --danger: #B42318;  --danger-tint: #FEF3F2;  --danger-line: #FECDCA;
  --warn: #8A4B06;    --warn-tint: #FFF4DB;    --warn-line: #F5D9A0;
  --ok: #067647;      --ok-tint: #ECFDF3;
  --brand-mark: #FF8A3D;
  --radius: 12px; --radius-md: 10px; --radius-sm: 8px;
}
```

- Fonts (Google Fonts link in `index.html`): **Inter** 400/500/600/700 for text, **Space Grotesk** 500/600/700 for page titles, section headings and big numbers, **JetBrains Mono** 400/500 for SAP codes and file names. Keep `font-feature-settings: 'tnum' 1`. Update `<meta name="theme-color">` to `#0E1726`.
- Base sizes: body 14px, table text 13px, table headers 12px semibold muted, chips 12px semibold pill.
- Colour rules: blue = actions and links; orange = quantities to order (the pill: orange text, orange tint, orange border, radius 5px); red = blocked / runs out; amber = warnings. No left-border accent cards anywhere (replace `.alert` left borders and the `count-card` left borders).
- Buttons: 40px (header actions) or 36-38px (toolbars), radius 8px. Primary = solid `--action`. Secondary = white with `--line-strong` border.
- Segmented controls (plan mode, Months | Weeks): `--surface-sunk` track, 3px padding, selected item white with a small shadow.
- Icons: inline stroke SVGs (1.8px stroke) as in the mockups; no emoji.

## 2. App shell (`App.tsx`)

- Dark top bar (`--ink`, 56px), since replaced by a sidebar that folds to icons (`docs/superpowers/specs/2026-12-08-sidebar-nav-design.md`): brand mark (carton outline in `--brand-mark`) + "Order Plan", then nav: **New plan**, **Runs** (was History, route stays `/history`), **Principal settings**. Active item: `--ink-2` background, white text. "Runs" is also active on run pages.
- **Run header** (new shared component, e.g. `components/RunHeader.tsx`, used by the plan and principal summary pages): white band with
  - breadcrumb "Runs › Run #N",
  - title "Plan for {plan date}" + "Latest run" badge when it is the newest run,
  - meta line: SKU count, principal count, regions when split by city, and a "5 input files" button that opens the file names (today's "From a + b + c" line),
  - the legacy-run note when `isLegacyRun`,
  - actions Recalculate (secondary) and Export to Excel (primary),
  - **tabs**: Order plan, Principal summary, Commits (count), Inputs and warnings (count). Order plan and Principal summary keep their current routes; Commits and Inputs and warnings can be routes (`/runs/:id/commits`, `/runs/:id/inputs`) or tabs on the plan page. They move the `CommitsPanel` and the full `WarningsPanel` off the plan page.

## 3. Order plan (`Main.dc.html`)

Top to bottom:

1. **Needs attention strip**: one white card split into up to three cells, each with an icon tile, a bold one-line headline, one line of detail and one action. Show a cell only when it applies:
   - principals with no holding (names + rows not calculated) → link to Principal settings,
   - SKUs that run out before their SIT (from `runs_out_on`) → button that filters the table to those rows,
   - file warnings + per-SKU warnings counts, with the first file warning as detail → link to the Inputs and warnings tab.
2. **Table card** with two toolbars:
   - Row 1: **status tabs with counts** replacing the count cards: All, To order, No order needed, Holding not set, No demand data, Zero forecast (Zero forecast keeps its current flag behaviour). Right side: plan mode segmented control, Months | Weeks (order plan mode only, as now), and an info button that opens the explanation now shown as the long footnote under the table.
   - Row 2: search with icon, Principal select, region as three toggle buttons (Both regions / Yangon / Mandalay, only for runs split by city), "Zero forecast only" as a bordered checkbox, a **Columns** menu to show or hide column groups (Actual sales, Sales forecast, Stock, Principal settings), and the row count on the right.
3. **Grouped table.** Rows are grouped under a principal header row (grey band) showing the name, a pill with its settings ("Holding 30 d · MOQ 50 · Lead time 45 d · Every 4 weeks", or a red "Holding not set" pill with a "Set holding for X" link), row count and the cartons on this cycle's PO. That removes the four principal-settings columns from every row (they stay available through the Columns menu). Columns:
   - **SKU** (sticky left): SAP code in mono 12px muted above the description (one line, ellipsis, full text on hover). Replaces the three sticky Principal / SAP code / Description columns.
   - Region.
   - **Next order** (new): the first order's quantity as the orange pill and its date below ("12 Oct"); "None" + next check date when the first order is 0; "—" + "Not calculated" when blocked.
   - **Demand, 6 mo**: a 6-bar mini chart (actual months grey `#98A2B3`, forecast months blue `--action`, values not counted as a flat 3px `#D0D5DD` bar) with "avg N" below. The hover title lists the six values. When the Actual sales / Sales forecast column groups are switched on in the Columns menu, show today's number columns instead.
   - Available, Buffer, Order-up-to (or Target in forecast mode, as now).
   - One column per month: orange pill with the month's **total** and all its order dates on one small line below ("12 · 26 Oct"). Keep "·" for non-order months and "—" for blocked. Weeks view keeps its current cells, restyled the same way, with the SIT arrival lines.
   - 12-mo total, Status (status chip + "Runs out before SIT" as a solid red chip + "Commit" as a blue-tint chip).
   - Selected row: `--action-tint` background and a 3px inset blue bar on the sticky cell.
4. **Legend footer** under the table: order pill, actual / forecast / not counted bar colours, and "Click a row for its arithmetic".

## 4. SKU detail drawer (`SkuDrawer.dc.html`)

Turn the side panel into a 480px drawer that slides over the table from the right (no longer shrinking the table). Close button top right; Esc closes; focus moves into the drawer and returns to the row.

- Header: SAP code (mono), description as the title, "principal · region · pcs per carton", status chips.
- Run-out alert (full red-tint box, not a left border) with the date it runs out, the SIT arrival week and when today's order would land.
- 2×2 key figures: **Next order** (orange tile, with "Rounded up to MOQ" when `moq_applied`), Available (with PG + PDG + SIT breakdown), Buffer (holding days × avg sales), Order-up-to (cycle and lead time).
- Tabs: **Overview**, **Arithmetic** (today's numbered `orderExplanation` steps), **12 months** (today's monthly table), **Warnings** (count).
- Overview content:
  - **Stock by week** chart, **New feature (frontend)**: weekly bars of projected stock for the next 10 weeks with a dashed buffer line, red bars where stock falls below one week's demand, and tags for SIT and order arrivals. It can be derived on the frontend from available stock, avg sales, `skuArrivals` and the order dates plus lead time; if that duplicates backend logic, ask before adding it to the API.
  - Demand inputs as six small tiles (actual = grey, forecast = blue tint), headed with the average.
  - "Coming in and going out": SIT arrivals, commits and the next orders in one dated list, with "Show all N orders".
  - Principal settings used, with an Edit link.

## 5. New plan (`NewPlan.dc.html`)

Two columns: numbered steps on the left, a sticky "Ready to calculate" checklist on the right.

1. **Input files**: one row per file slot (Sales Forecast, Actual Sales, PG Expiry Check, PDG Stock List, Stock in Transit) showing state (empty, reading, read, warning, error), the file name in mono, the key facts read from it (from the inspect response) and a Replace button. Above the rows, a drop zone that accepts several files at once.
   - **New feature (backend)**: auto-assigning dropped files to their slots needs a way to recognise each file (for example its sheet names). Until then, the drop zone can accept one file per slot, or be left out.
2. **Plan date and what was read**: date input with the detected and allowed range explained in one sentence, then a facts grid (SKUs, actual months, forecast months, SKUs with stock, sellable stock PG / PDG, stock in transit).
3. **Warnings**: file-level warnings as rows (source | message), and per-SKU warnings behind "Show N SKU warnings, grouped by file".
4. **Commits** (optional): the existing editor restyled as a grid (SKU with description below, Cartons, Arrival week, Region, remove icon button) and an "Add commit" button.

The checklist lists files read, plan date, warnings to glance at, principals without holding (with a link) and the commit count, then a full-width **Calculate plan** button that stays disabled under today's rules.

## 6. Principal summary (`PrincipalSummary.dc.html`)

- Run header with the Principal summary tab active; plan mode control.
- Three totals: cartons to order on this cycle (orange), lines to order, principals not calculated (red, with a Set holding link).
- One table, largest PO first: expand button + principal, compact settings ("30 d · 50 · 45 d · 4 wk", or red "Holding not set"), SKUs, to order, **this cycle's PO** as the orange pill, a **12-month mini bar chart** (first month orange; hover shows each month's cartons), and flag chips (run-outs, no demand, zero forecast, blocked rows). This replaces the separate 12-month table; keep the exact numbers reachable (hover title, and keep them in the Excel export).
- Expanded row: "PO lines for {date} · N lines · N cartons", the lines table, "Show N more lines".
  - **New feature**: "Copy lines" (frontend, clipboard as tab-separated text) and "Download PO sheet" (backend, one principal's PO lines as .xlsx).
- Principals with nothing to order collapse behind "Show N principals with nothing to order on this cycle".

## 7. Principal settings (`Settings.dc.html`)

- Search, and filter buttons: All, Holding missing (count), Edited (count).
- Principals missing holding listed first, on a faint red row with a "Holding not set" note under the name.
- Inputs 38px, right-aligned numbers. States (styles in `renderVals`): plain; **edited** = blue tint with "was X" under it; **missing** = red border, "Required" placeholder and "Required: N rows blocked"; **invalid** = red tint with the error under it. Order cycle stays a select with the same edited state.
- A dark save bar pinned to the bottom of the table: unsaved change count, errors to fix, Discard, and "Save and recalculate run #N" (disabled while there are errors).
- Change log moves to a right-hand column: grouped by day, each entry "time · principal · setting · old → new" (old value struck through).

## 8. Runs (`History.dc.html`)

- Title "Runs", a New plan button, search by file name or run number, total count.
- Rows grouped under month headings. Columns: run number (link), plan date + Latest badge, calculated date/time, **input files** as five small blocks (solid = included, dashed = saved before that file was used) with the full file names on hover, SKUs, lines to order, cartons (orange), and Open plan / Summary buttons.
- **New feature (backend)**: "lines to order" and "cartons" per run need to be added to the runs list response (or left out of the first version).

## Suggested order of work

1. Tokens, fonts, base styles, top bar.
2. Run header with tabs; move Commits and Inputs and warnings into their tabs.
3. Order plan toolbars, needs-attention strip, grouped table with the Next order and demand mini-chart columns.
4. SKU drawer (without the weekly chart first).
5. Principal summary, Settings, Runs, New plan.
6. New features, each as its own change: weekly stock chart, Copy lines, PO sheet download, runs list totals, multi-file drop.

Check each screen in the browser preview at 1440px and at a phone width (toolbars wrap, tables scroll inside their card).
