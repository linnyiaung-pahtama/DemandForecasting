// The Command Center's figures, worked out from a plan the same way the plan page does (order plan mode).
import type { HoldingPlan, SupplierSummary } from '../types'
import { DAYS_PER_MONTH } from './format'
import { hasOrderPlan, poLines } from './mode'

export interface CenterFigures {
  hasOrderPlan: boolean
  toOrder: number // cartons in the next orders
  lines: number // plan rows with a next order
  principals: number // principals with a next order
  runOutSkus: number // SKUs (not rows) that run out before stock in transit lands
  zeroForecastSkus: number
  blocked: number // SKUs with no holding set
  coverDays: number | null // sellable + SIT over monthly sales, weighted by sales; null with no sales
  regions: { YGN: number; MDY: number } | null // cartons to order per city; null before the city split
}

const distinctSkus = (codes: string[]) => new Set(codes).size

export function centerFigures(plan: HoldingPlan): CenterFigures {
  const byPrincipal = poLines(plan.skus, 'plan')
  const ordered = [...byPrincipal.values()].flat()
  const toOrder = ordered.reduce((sum, s) => sum + (s.plan_order_qty ?? 0), 0)

  const selling = plan.skus.filter((s) => (s.avg_sales ?? 0) > 0)
  const sales = selling.reduce((sum, s) => sum + (s.avg_sales ?? 0), 0)
  const stock = selling.reduce((sum, s) => sum + s.available, 0)

  const split = plan.skus.some((s) => s.city !== null)
  const regions = split ? { YGN: 0, MDY: 0 } : null
  if (regions) for (const s of ordered) if (s.city) regions[s.city] += s.plan_order_qty ?? 0

  return {
    hasOrderPlan: hasOrderPlan(plan),
    toOrder,
    lines: ordered.length,
    principals: byPrincipal.size,
    runOutSkus: distinctSkus(plan.skus.filter((s) => s.runs_out_on).map((s) => s.sap_code)),
    zeroForecastSkus: distinctSkus(plan.skus.filter((s) => s.zero_forecast).map((s) => s.sap_code)),
    // SKUs with no holding; runs saved before SKU settings count their blocked principals' SKUs
  blocked: plan.blocked_skus?.length ?? new Set(plan.skus.filter((s) => s.holding_days === null).map((s) => s.sap_code)).size,
    coverDays: sales > 0 ? Math.round((stock / sales) * DAYS_PER_MONTH) : null,
    regions,
  }
}

export interface SalesPoint {
  month: string
  actual: number | null
  forecast: number | null
  bridge: number | null // joins the last actual to the first forecast: drawn, but not a value of either line
}

/** All SKUs' actual sales, then the planners' forecast, per month, with a bridge joining the two lines. */
export function salesSeries(plan: HoldingPlan): SalesPoint[] {
  const total = (month: string, source: 'actual' | 'forecast') =>
    plan.skus.reduce((sum, s) => {
      const v = s.demand_values.find((d) => d.month === month && d.source === source)
      return sum + (v && v.valid && v.value !== null ? v.value : 0)
    }, 0)
  const points: SalesPoint[] = [
    ...plan.actual_months.map((month) => ({ month, actual: total(month, 'actual'), forecast: null, bridge: null })),
    ...plan.forecast_months.map((month) => ({ month, actual: null, forecast: total(month, 'forecast'), bridge: null })),
  ]
  const last = plan.actual_months.length - 1
  if (last >= 0 && plan.forecast_months.length > 0) {
    points[last].bridge = points[last].actual
    points[last + 1].bridge = points[last + 1].forecast
  }
  return points
}

/** Principals by cartons in their next orders, largest first. */
export function topPrincipals(plan: HoldingPlan, n = 9): { name: string; cartons: number }[] {
  return [...poLines(plan.skus, 'plan')]
    .map(([name, rows]) => ({ name, cartons: rows.reduce((sum, s) => sum + (s.plan_order_qty ?? 0), 0) }))
    .sort((a, b) => b.cartons - a.cartons || a.name.localeCompare(b.name))
    .slice(0, n)
}

export const OTHERS = 'Others'

/** The 12-month order plan per month: the `top` largest principals each, the rest as Others. Null without one. */
export function monthlyStack(
  summary: SupplierSummary[],
  months: string[],
  top = 5,
): { keys: string[]; rows: Record<string, string | number>[] } | null {
  const withPlan = summary.filter((s) => s.plan_monthly_order_qty !== null)
  if (withPlan.length === 0 || months.length === 0) return null
  const ranked = [...withPlan].sort(
    (a, b) => (b.plan_twelve_month_total ?? 0) - (a.plan_twelve_month_total ?? 0) || a.supplier.localeCompare(b.supplier),
  )
  const big = ranked.slice(0, top)
  const rest = ranked.slice(top)
  const at = (s: SupplierSummary, i: number) => s.plan_monthly_order_qty?.[i] ?? 0
  const rows = months.map((month, i) => {
    const row: Record<string, string | number> = { month }
    for (const s of big) row[s.supplier] = at(s, i)
    if (rest.length > 0) row[OTHERS] = rest.reduce((sum, s) => sum + at(s, i), 0)
    return row
  })
  return { keys: [...big.map((s) => s.supplier), ...(rest.length > 0 ? [OTHERS] : [])], rows }
}

export interface PlanFilters {
  principal?: string
  runout?: boolean
  zero?: boolean
}

/**
 * A link to a plan's page with its filters set (the plan page reads them once, then drops them). `forecast` opens
 * the order demand forecast: the only table of a plan saved before order plans.
 */
export function planLink(runId: number, filters: PlanFilters & { forecast?: boolean } = {}): string {
  const params = new URLSearchParams()
  if (filters.principal) params.set('principal', filters.principal)
  if (filters.runout) params.set('runout', '1')
  if (filters.zero) params.set('zero', '1')
  if (filters.forecast) params.set('mode', 'forecast')
  const query = params.toString()
  return `/runs/${runId}${query ? `?${query}` : ''}`
}

export const FILTER_PARAMS = ['principal', 'runout', 'zero'] as const

/** The filters a link set, or null when it set none. */
export function readPlanFilters(params: URLSearchParams): PlanFilters | null {
  if (!FILTER_PARAMS.some((p) => params.has(p))) return null
  const filters: PlanFilters = {}
  const principal = params.get('principal')
  if (principal) filters.principal = principal
  if (params.get('runout') === '1') filters.runout = true
  if (params.get('zero') === '1') filters.zero = true
  return filters
}
