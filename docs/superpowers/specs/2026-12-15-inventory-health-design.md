# Inventory health — design (short)

**Why:** brought over from the coworker's app (`public/intel.js` `ROUTES.inventory`, `lib/analytics.js`), third of
the features the planner asked to add ("add all", 15 Dec 2026). Built while the planner was away; the calls below
are mine, following the coworker's app, and open to change.

**What:** a sidebar page for one plan (the latest, or `?run=`), worked out in the browser from the plan as the plan
page shows it (`frontend/src/lib/inventoryHealth.ts`). No backend change.

**Calls made**
- Same rules and thresholds as the coworker's app: cover = available ÷ (average sales ÷ 30 days, this app's month; his uses 30.4); cover bands Out,
  < 2 wk, 2–4 wk, 1–2 mo, 2–3 mo, 3–6 mo, > 6 mo; overstock above 2.5 × holding days; a city is short when it runs
  out before SIT or has under 14 days of cover; the other city can give stock above its buffer and a month of sales;
  the move is the larger of the planned order and a month of sales, at most that spare stock, whole cartons.
- Cartons, not money: the app has no prices, so his inventory and overstock values (MMK) become carton counts.
- No expiry risk: the app doesn't keep stock lots' expiry dates. Said on the page. (Keeping them is a separate change
  to the stock parsers; see the near-expiry idea noted earlier.)
- No alert feed: his feed mixes in forecast and PO signals that belong to later features.
- Lists show the first 80 rows; each SKU links to its row on the order plan.
- The plan picker is shared with the Command Center (`components/PlanPicker.tsx`).

**Approaches considered:** compute in the backend (one more endpoint) vs in the browser from the plan the page
already loads. The browser was chosen, as for the Command Center: every figure comes from fields the plan has.
