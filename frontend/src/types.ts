// Mirrors backend/app/models.py field-for-field. Dates are ISO strings (YYYY-MM-DD),
// datetimes are ISO date-time strings. SalesExport is backend-only and has no type here.

/** Stock in transit landing on a day: the first day of its arrival week of the month. */
export interface SitArrival {
  date: string // ISO date
  cartons: number
  source?: 'sit' | 'commit' // the Stock in Transit file (also when missing, in older runs) or a commit
}

/** Stock agreed with a principal, not yet in the Stock in Transit file, entered on New plan. */
export interface Commit {
  sap_code: string
  cartons: number
  arrival_week: string // ISO date of the week's first day (1st, 8th, 15th, 22nd or 29th)
  region: City
}

export interface SkuOption {
  sap_code: string
  description: string
  supplier: string
}

export interface SkuInput {
  sap_code: string
  supplier: string
  description: string
  packing_size: number | null
  moq: number
  shelf_life_months: number | null
  lead_time_days: number | null
  sellable: number
  non_sellable: number
  sit: number
  mtd_sales: number // raw value, may be negative
  forecast: Record<string, number> // "YYYY-MM" -> cartons, ordered by month
  pg_sellable: number | null // null only in runs saved before stock came from the stock reports
  pdg_sellable: number | null
  pg_non_sellable: number | null
  pdg_non_sellable: number | null
  sit_arrivals: SitArrival[] | null // from the Stock in Transit file; null in runs saved before it
}

export interface ParseWarning {
  sap_code: string | null
  column: string | null
  message: string
}

export interface ParsedInput {
  skus: SkuInput[]
  forecast_months: string[]
  mtd_month: string // "YYYY-MM"
  mtd_label: string // header text
  mtd_end: string
  default_plan_date: string
  warnings: ParseWarning[]
  commits?: Commit[] // entered on New plan; missing in older runs
  excluded_skus?: SkuOption[] // unticked on New plan, so not in the plan; missing in older runs
}

export interface ActualSales {
  months: string[] // the 3 actual months, oldest first
  cartons: Record<string, Record<string, number>> // Data SAP code -> "YYYY-MM" -> cartons (months present in the export)
  skus_with_sales: number // Data SKUs with at least one export row in the actual months
  warnings: ParseWarning[]
}

export type StockSource = 'PG' | 'PDG'

/** A warehouse on the warehouse list: a PG Whs Code or a PDG Location name, and whether its stock is sellable. */
export interface Warehouse {
  source: StockSource
  name: string
  sellable: boolean
}

export interface StockFileSummary {
  source: StockSource
  as_of: string | null
  skus_with_stock: number // Data SKUs with at least one line in this file
  sellable_cartons: number // summed over Data SKUs only (sellable or not comes from the warehouse list)
  non_sellable_cartons: number
  uploaded?: boolean // false when the plan was made without this report (the other one was enough)
}

export interface StockResult {
  pg: StockFileSummary
  pdg: StockFileSummary
  skus_with_stock: number // Data SKUs with a line in either file
  warnings: ParseWarning[] // report warnings (PG then PDG), then merge warnings
  // The Stock in Transit file's summary and warnings; missing / null for runs saved before that file.
  sit?: SitFileSummary | null
  sit_warnings?: ParseWarning[]
}

export interface SitFileSummary {
  skus_with_sit: number // Sales Forecast SKUs with SIT above 0
  cartons: number
  first_arrival: string | null
  last_arrival: string | null
}

export interface InspectResponse {
  file_name: string
  sales_file_name: string
  pg_file_name: string | null // null when that stock report wasn't uploaded (one of the two is enough)
  pdg_file_name: string | null
  sit_file_name: string
  sku_count: number
  supplier_count: number
  forecast_months: string[] // all forecast columns found in the Data file
  actual_months: string[] // the 3 months before the MTD month
  forecast_window: string[] // the MTD month and the next 2
  skus_with_sales: number
  mtd_label: string
  mtd_end: string
  default_plan_date: string
  min_plan_date: string
  max_plan_date: string
  stock: StockResult
  warnings: ParseWarning[] // Data file, sales export, stock report and merge, stock date, then SIT file warnings
  skus: SkuOption[] // every Sales Forecast SKU, for the commit picker
  weekly_months?: string[] // plan months with a weekly forecast for both regions; empty without one
  left_out_skus?: string[] // with one stock report only: the SKUs it doesn't cover (the other BU's), left out
}

export type SkuStatus = 'TO_ORDER' | 'NO_ORDER_NEEDED' | 'HOLDING_NOT_SET' | 'NO_DEMAND_DATA'

export interface DemandValue {
  month: string // "YYYY-MM"
  source: 'actual' | 'forecast'
  value: number | null
  valid: boolean
}

/** One planned order of the order plan: the date it is placed and its quantity. */
export interface OrderLine {
  date: string // ISO date
  qty: number
  moq_applied: boolean
  original_qty?: number | null // in the updated order plan of a submitted plan: the qty as submitted, when edited
  // In the updated order plan of a submitted plan: qty was worked out again from actual sales (original_qty is the
  // submitted qty, which POs keep using until the order is edited).
  recalculated?: boolean
  // The order's arithmetic: qty = buffer + cover − counted, rounded up (never below 0), then raised to the MOQ.
  // Missing in plans calculated before the buffer was kept whole.
  cover?: number | null // forecast sales from this order until the next order date
  counted?: number | null // stock on hand plus stock in transit still to arrive, when the order is placed
}

export interface MonthPlan {
  month: string // "YYYY-MM"
  opening: number
  demand: number
  order: number | null // null when holding is not set; in the order plan, the sum of the month's orders
  moq_applied: boolean
  closing: number
  order_month: boolean // false only for order-plan months without an order date
  orders: OrderLine[] // the order plan's orders dated in this month; empty in the forecast
  // The order plan's SIT landing in this month (closing = opening + arrivals + order - demand); null in the forecast
  // and in order plans saved before arrival days.
  arrivals: number | null
  edited?: boolean // in the updated order plan: one of this month's orders was edited
}

export interface SkuResult {
  sap_code: string
  supplier: string
  description: string
  packing_size: number | null
  lead_time_days: number | null
  moq: number
  sellable: number
  sit: number
  available: number
  pg_sellable: number | null // breakdown of sellable; null in older runs
  pdg_sellable: number | null
  pg_non_sellable: number | null
  pdg_non_sellable: number | null
  demand_values: DemandValue[] // actuals then forecasts, oldest first
  valid_count: number
  avg_sales: number | null // average monthly sales of the valid values; null with no demand data
  buffer: number | null // cartons: avg_sales ÷ 30 × holding_days; null when holding is not set
  holding_days: number | null
  target: number | null
  required: number | null
  order_qty: number | null
  moq_applied: boolean
  stock_cover_months: number | null
  next_calc_date: string | null
  status: SkuStatus
  zero_forecast: boolean
  monthly: MonthPlan[] | null // the 12-month plan; null for runs saved before it
  // The order plan (ordering every order_cycle_weeks from the plan date) and its this-month values; the fields
  // above are the order demand forecast's. Null / false for runs saved before the weekly order cycle.
  order_cycle_weeks: number | null
  order_plan: MonthPlan[] | null
  plan_order_up_to: number | null
  plan_cover?: number | null // the plan-date order's sales until the next order (missing in older plans)
  plan_required: number | null
  plan_order_qty: number | null
  plan_moq_applied: boolean
  plan_status: SkuStatus | null
  // SIT arrivals (null in runs saved before the Stock in Transit file) and the run-out flag: the day stock first runs
  // out before SIT still due, and that next arrival. Null when not flagged.
  sit_arrivals: SitArrival[] | null
  runs_out_on: string | null
  runs_out_arrival: string | null
  // The city this row plans ('YGN' / 'MDY'): a SKU has a row per city with something in it. Null for the one
  // combined row per SKU of runs saved before the city split.
  city: City | null
  // Frontend only: a row adding a SKU's regions together (Both regions picked on the plan table, lib/combine), and the
  // regions it adds. Its orders were worked out per region, so it has no arithmetic of its own.
  regions?: City[]
  // The demand shaped by the weekly forecast, one entry per week of each shaped plan month; null or missing when the
  // demand is flat (no weekly forecast, or a run saved before it).
  demand_weeks?: DemandWeek[] | null
  edited?: boolean // in the updated order plan of a submitted plan: one of this row's orders was edited
  // The row's weeks with actual sales, in date order (missing or null without any).
  actual_weeks?: ActualWeek[] | null
  // "PG", "PDG" or "PG + PDG": the stock report(s) the SKU is in, else its principal's BU; null when it can't be told.
  bu?: string | null
}

/** One forecast week's demand: used on the week's days other than Sundays (all its days when it has none). */
export interface DemandWeek {
  start: string // first day of the week inside its month
  end: string // last day of the week inside its month
  cartons: number
}

/** A week with actual sales on a plan row, with the forecast it replaced (days from the plan date only). */
export interface ActualWeek {
  start: string
  end: string
  cartons: number
  forecast: number
}

/** What a plan row really sold in one week of the month (`week`: the week's first day), typed by the planner. */
export interface WeekActual {
  sap_code: string
  city: City | null
  week: string
  cartons: number
}

export type City = 'YGN' | 'MDY'

/** One SKU's settings (both regions). Plans saved while settings were per principal come with them spread onto the
 * principal's SKUs. */
export interface SkuSettings {
  sap_code: string
  holding_days: number | null
  moq: number | null // null only in runs saved before MOQ moved to supplier settings
  lead_time_days: number | null
  order_cycle_weeks: number | null // null only in runs saved before the weekly order cycle
}

// 'holding_months' and 'order_cycle_months' only appear in change-log lines written before those settings moved to
// days and weeks.
export type SettingField =
  | 'holding_days'
  | 'moq'
  | 'lead_time_days'
  | 'order_cycle_weeks'
  | 'holding_months'
  | 'order_cycle_months'
  | 'deleted' // a SKU's saved settings removed; old_value is the holding it had

export interface SettingsLogEntry {
  id: number
  supplier: string // the SKU's principal when it was saved ('' if unknown); the principal itself on old lines
  sap_code: string | null // null on lines written while settings were per principal
  field: SettingField
  old_value: number | null
  new_value: number | null
  changed_at: string
}

export interface HoldingPlan {
  plan_date: string
  actual_months: string[]
  forecast_months: string[] // the 3 used
  plan_months: string[] // the 12 months of the 12-month plan; empty for runs saved before it
  skus: SkuResult[]
  settings_used: SkuSettings[]
  blocked_suppliers: string[] // principals whose every SKU has no holding
  blocked_skus?: string[] // SAP codes with no holding (missing only from servers before SKU settings)
  counts: Record<string, number> // TO_ORDER, NO_ORDER_NEEDED, HOLDING_NOT_SET, NO_DEMAND_DATA, ZERO_FORECAST
  plan_counts: Record<string, number> | null // the same keys by order-plan status; null for older runs
}

export interface RunListItem {
  id: number
  created_at: string
  file_name: string
  sales_file_name: string
  pg_file_name: string | null // null for runs saved before the stock reports
  pdg_file_name: string | null
  sit_file_name: string | null // null for runs saved before the Stock in Transit file
  plan_date: string
  sku_count: number
  submitted_at?: string | null // when the plan was submitted (Myanmar time); null until then
  saved_at?: string | null // when the plan was saved; null for a working copy, which Plans doesn't list
}

export interface RunRecord extends RunListItem {
  parsed: ParsedInput
  actual: ActualSales
  result: HoldingPlan
  stock: StockResult | null // null for runs saved before the stock reports
  // Edits on a submitted plan: how many orders differ from the plan as submitted, every change (newest first), and
  // which version `result` is. Missing from servers before edits.
  edit_count?: number
  edit_log?: EditLogEntry[]
  version?: PlanVersion
  actuals?: WeekActual[] // the plan's actual sales by week (missing from servers before them)
  // SAP codes whose settings changed since the plan was calculated; empty once submitted. Recalculate to use them.
  settings_changed?: string[]
  // The other plan for this plan date that is submitted; null if none (or this one is). Only one per date is.
  date_submitted_by?: number | null
}

export type PlanVersion = 'original' | 'updated'

/** One order of a submitted plan set to a new quantity. */
export interface OrderEdit {
  sap_code: string
  city: City | null
  date: string
  qty: number
}

export interface EditLogEntry {
  at: string
  sap_code: string
  city: City | null
  description: string
  supplier: string
  date: string // the order's date
  original: number // as submitted
  old: number // before this change
  new: number
  below_moq: boolean
}

export interface SupplierSummary {
  supplier: string
  sku_count: number
  skus_to_order: number
  total_order_qty: number
  blocked_skus: number
  no_demand_skus: number
  zero_forecast_skus: number
  monthly_order_qty: number[] | null // per plan month; null for runs saved before the 12-month plan
  twelve_month_total: number | null
  // The order plan's figures; null for older runs. Monthly totals are also null when none of the principal's SKUs
  // has holding set, and null in months without an order date.
  plan_skus_to_order: number | null
  plan_total_order_qty: number | null
  plan_monthly_order_qty: (number | null)[] | null
  plan_twelve_month_total: number | null
}

/** A row of SKU settings: the SKU's saved values, or the defaults for a SKU in the latest plan with nothing saved. */
export interface SkuSettingView {
  sap_code: string
  description: string | null // from the latest plan the SKU is in; null when no plan has it
  supplier: string | null
  bu: string | null
  holding_days: number | null
  moq: number
  lead_time_days: number | null
  order_cycle_weeks: number
  saved: boolean // has saved settings
}

export type POStatus = 'Draft' | 'Approved' | 'Sent to principal' | 'Received' | 'Cancelled'

/** A purchase order line: a plan row's next order (SKU x region), copied when the PO was made. */
export interface POLine {
  sap_code: string
  description: string
  city: City | null
  cartons: number
  packing_size: number | null
  moq_applied: boolean
  order_date: string
}

/** A purchase order for one principal, made from a plan ("PO-<plan id>-<n>"). */
export interface PurchaseOrder {
  id: string
  run_id: number
  supplier: string
  status: POStatus
  order_date: string
  created_at: string
  lines: POLine[]
  history: { status: POStatus; at: string }[]
}

export interface POLineChange {
  sap_code: string
  city: City | null
  cartons: number
}

/** Scenario lab: changes tried on a plan (never saved). */
export interface ScenarioRequest {
  demand_pct: number
  holding_pct: number
  cycle_weeks: number | null // null: each principal's own
  apply_moq: boolean
  default_holding_days: number | null // for principals whose holding isn't set; null leaves them blocked
}

export interface ScenarioPrincipal {
  supplier: string
  order_qty: number
  twelve_month: number
}

export interface ScenarioFigures {
  to_order: number
  lines: number
  run_out_skus: number
  blocked: number
  twelve_month: number
  monthly: number[]
  principals: ScenarioPrincipal[]
}

export interface ScenarioResult {
  plan_months: string[]
  base: ScenarioFigures
  scenario: ScenarioFigures
}

/** A line of the audit trail: one change to plans, settings or POs (Myanmar time). */
export interface AuditEntry {
  at: string
  action: string
  detail: string
  run_id: number | null
}

/** Forecast intelligence: past forecasts scored against the sales that came later. */
export interface AccuracyBucket {
  key: string // a lag ("0" = the plan's own month), a month or a principal
  accuracy: number | null
  bias: number | null
  points: number
  forecast: number
  actual: number
}

export interface ForecastMiss {
  sap_code: string
  city: City | null
  description: string
  supplier: string
  forecast: number
  actual: number
  wmape: number | null // null when nothing was sold
  bias: number | null
}

export interface Accuracy {
  plans: number
  points: number
  accuracy: number | null
  bias: number | null
  by_lag: AccuracyBucket[]
  by_month: AccuracyBucket[]
  by_principal: AccuracyBucket[]
  worst: ForecastMiss[]
}

/** The statistical forecast from the sales history beside a plan's forecast. */
export interface BaselineRow {
  sap_code: string
  city: City | null
  description: string
  supplier: string
  planner_3m: number
  stat_3m: number
  gap: number
  model: string
  label: string
  accuracy: number | null
  history_months: number
}

export interface Baseline {
  history_months: number
  months: string[]
  stat_accuracy: number | null
  models: Record<string, number>
  rows: BaselineRow[]
}

export interface HistorySummary {
  keys: number
  months: string[]
}
export interface HistoryImportResult {
  series: number
  months: string[]
  skipped: string[]
}