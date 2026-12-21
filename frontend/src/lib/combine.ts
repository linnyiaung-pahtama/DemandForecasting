import type { ActualWeek, City, DemandValue, MonthPlan, OrderLine, SitArrival, SkuResult, SkuStatus } from '../types'

/**
 * The plan table with Both regions picked: one row per SKU adding its Yangon and Mandalay rows together. Orders are
 * still worked out per region (each region has its own stock); this only adds the results, so totals don't change.
 * The row has no city and lists the regions it adds in `regions`. Rows of plans made before the region split (no city)
 * are left as they are. SKUs keep the order of their first row.
 */
export function combineRegions(skus: SkuResult[]): SkuResult[] {
  const byCode = new Map<string, SkuResult[]>()
  for (const s of skus) {
    const list = byCode.get(s.sap_code)
    if (list) list.push(s)
    else byCode.set(s.sap_code, [s])
  }
  return [...byCode.values()].map((rows) => (rows[0].city === null ? rows[0] : combine(rows)))
}

/** The sum, or null when every value is null. */
function total(values: (number | null | undefined)[]): number | null {
  const known = values.filter((v): v is number => v != null)
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0)
}

/** The sum, or null when any value is missing (a figure one region doesn't have can't be added up). */
function strictTotal(values: (number | null | undefined)[]): number | null {
  return values.some((v) => v == null) ? null : (values as number[]).reduce((a, b) => a + b, 0)
}

function status(statuses: SkuStatus[]): SkuStatus {
  if (statuses.includes('TO_ORDER')) return 'TO_ORDER'
  return statuses.every((s) => s === statuses[0]) ? statuses[0] : 'NO_ORDER_NEEDED'
}

function demandValues(rows: SkuResult[]): DemandValue[] {
  return rows[0].demand_values.map((d, i) => {
    const value = total(rows.map((r) => r.demand_values[i]?.value))
    return { ...d, value, valid: value !== null && value > 0 }
  })
}

function orderLines(lists: OrderLine[][]): OrderLine[] {
  const byDate = new Map<string, OrderLine[]>()
  for (const line of lists.flat()) byDate.set(line.date, [...(byDate.get(line.date) ?? []), line])
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, lines]) => {
      const line: OrderLine = {
        date,
        qty: lines.reduce((sum, o) => sum + o.qty, 0),
        moq_applied: lines.some((o) => o.moq_applied),
        cover: strictTotal(lines.map((o) => o.cover)),
        counted: strictTotal(lines.map((o) => o.counted)),
      }
      if (lines.some((o) => o.original_qty != null)) {
        line.original_qty = lines.reduce((sum, o) => sum + (o.original_qty ?? o.qty), 0)
      }
      return line
    })
}

function months(lists: (MonthPlan[] | null)[]): MonthPlan[] | null {
  if (lists.some((l) => l === null)) return null
  const all = lists as MonthPlan[][]
  return all[0].map((m, i) => {
    const same = all.map((l) => l[i])
    return {
      month: m.month,
      opening: same.reduce((sum, p) => sum + p.opening, 0),
      demand: same.reduce((sum, p) => sum + p.demand, 0),
      order: total(same.map((p) => p.order)),
      moq_applied: same.some((p) => p.moq_applied),
      closing: same.reduce((sum, p) => sum + p.closing, 0),
      order_month: same.some((p) => p.order_month),
      orders: orderLines(same.map((p) => p.orders)),
      arrivals: total(same.map((p) => p.arrivals)),
      edited: same.some((p) => p.edited) || undefined,
    }
  })
}

function arrivals(rows: SkuResult[]): SitArrival[] | null {
  if (rows.every((r) => r.sit_arrivals === null)) return null
  const byDate = new Map<string, number>()
  for (const a of rows.flatMap((r) => r.sit_arrivals ?? [])) byDate.set(a.date, (byDate.get(a.date) ?? 0) + a.cartons)
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, cartons]) => ({ date, cartons }))
}

function combine(rows: SkuResult[]): SkuResult {
  const first = rows[0]
  const sum = (pick: (r: SkuResult) => number) => rows.reduce((a, r) => a + pick(r), 0)
  const available = sum((r) => r.available)
  const avg = total(rows.map((r) => r.avg_sales))
  const runOut = rows
    .filter((r) => r.runs_out_on !== null)
    .sort((a, b) => a.runs_out_on!.localeCompare(b.runs_out_on!))[0]
  return {
    ...first,
    city: null,
    regions: rows.map((r) => r.city as City),
    sellable: sum((r) => r.sellable),
    sit: sum((r) => r.sit),
    available,
    pg_sellable: strictTotal(rows.map((r) => r.pg_sellable)),
    pdg_sellable: strictTotal(rows.map((r) => r.pdg_sellable)),
    pg_non_sellable: strictTotal(rows.map((r) => r.pg_non_sellable)),
    pdg_non_sellable: strictTotal(rows.map((r) => r.pdg_non_sellable)),
    demand_values: demandValues(rows),
    valid_count: Math.max(...rows.map((r) => r.valid_count)),
    avg_sales: avg,
    buffer: strictTotal(rows.map((r) => r.buffer)),
    target: strictTotal(rows.map((r) => r.target)),
    required: strictTotal(rows.map((r) => r.required)),
    order_qty: strictTotal(rows.map((r) => r.order_qty)),
    moq_applied: rows.some((r) => r.moq_applied),
    stock_cover_months: avg && available >= 0 ? available / avg : null,
    status: status(rows.map((r) => r.status)),
    zero_forecast: rows.every((r) => r.zero_forecast),
    monthly: months(rows.map((r) => r.monthly)),
    order_plan: months(rows.map((r) => r.order_plan)),
    plan_order_up_to: strictTotal(rows.map((r) => r.plan_order_up_to)),
    plan_cover: strictTotal(rows.map((r) => r.plan_cover)),
    plan_required: strictTotal(rows.map((r) => r.plan_required)),
    plan_order_qty: strictTotal(rows.map((r) => r.plan_order_qty)),
    plan_moq_applied: rows.some((r) => r.plan_moq_applied),
    plan_status: rows.every((r) => r.plan_status === null) ? null : status(rows.map((r) => r.plan_status ?? r.status)),
    sit_arrivals: arrivals(rows),
    runs_out_on: runOut?.runs_out_on ?? null,
    runs_out_arrival: runOut?.runs_out_arrival ?? null,
    // The weekly shape is per region; the added-up row shows flat months.
    demand_weeks: null,
    edited: rows.some((r) => r.edited) || undefined,
    actual_weeks: actualWeeks(rows),
  }
}

/** Both regions' actual sales weeks added up by week; null when neither has any. */
function actualWeeks(rows: SkuResult[]): ActualWeek[] | null {
  const byStart = new Map<string, ActualWeek>()
  for (const w of rows.flatMap((r) => r.actual_weeks ?? [])) {
    const had = byStart.get(w.start)
    byStart.set(w.start, had ? { ...had, cartons: had.cartons + w.cartons, forecast: had.forecast + w.forecast } : { ...w })
  }
  if (byStart.size === 0) return null
  return [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start))
}
