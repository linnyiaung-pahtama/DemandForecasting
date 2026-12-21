// Weekly actual sales typed into a saved plan (backend app/actuals.py): week names, which weeks can take one, reading
// a typed number, and the quantity a PO uses for an order worked out again from actuals.
import { cityLabel } from './format'
import { weekEnd } from './mode'
import { forecastInWeek } from './stockByWeek'
import type { City, HoldingPlan, OrderLine, SkuResult } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
}

/** "Dec W1": the month's short name and the week's number in it (`start` is the week's first day). */
export function weekLabel(start: string): string {
  const day = Number(start.slice(8, 10))
  return `${MONTHS[Number(start.slice(5, 7)) - 1]} W${Math.floor((day - 1) / 7) + 1}`
}

/**
 * The first days of the weeks that can take an actual: weeks of the plan months that end on or after the plan date
 * and have started by `today` (all ISO dates).
 */
export function actualWeeks(planDate: string, planMonths: string[], today: string): string[] {
  const weeks: string[] = []
  for (const month of planMonths) {
    for (let day = 1; day <= daysInMonth(month); day += 7) {
      const start = `${month}-${String(day).padStart(2, '0')}`
      if (start > today) return weeks
      // the plan's days of the week (from the plan date) must have started
      if (weekEnd(start) >= planDate && (start > planDate ? start : planDate) <= today) weeks.push(start)
    }
  }
  return weeks
}

/** A typed actual: cartons (0 or more, up to 2 decimals, commas allowed), null for blank (clear it), or 'invalid'. */
export function parseActual(text: string): number | null | 'invalid' {
  const t = text.trim().replace(/,/g, '')
  if (t === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return 'invalid'
  return Number(t)
}

/**
 * The plan predates the order plan, or its orders were worked out before they kept the whole buffer (no `cover`):
 * the server won't lay actuals on it, as today's formula would change its orders anyway (backend older_formula).
 */
export function olderFormula(plan: HoldingPlan): boolean {
  return plan.skus.some((s) => s.order_plan === null || s.order_plan.some((m) => m.orders.some((o) => o.cover == null)))
}

/** Today's date in Myanmar (UTC+6:30), the day the server checks a week has started against. */
export function todayInMyanmar(now: number = Date.now()): string {
  return new Date(now + 6.5 * 3600 * 1000).toISOString().slice(0, 10)
}

/** A region's actual for a week, as ActualCell shows it. */
export interface ActualRegion {
  city: City
  label: string // "Yangon" / "Mandalay"
  value: number | null // the actual typed for the week; null without one
  forecast: number // the week's forecast from the plan date: what the actual replaces
}

export const regionKey = (sapCode: string, city: City) => `${sapCode}|${city}`
export const actualKey = (sapCode: string, city: City, week: string) => `${sapCode}|${city}|${week}`

/**
 * The regions a plan row's week takes actuals for: its own region, or both for a row adding them together (`rows`
 * finds each region's row by regionKey, `values` the typed actuals by actualKey). Null for a row with no region.
 */
export function actualRegions(
  sku: SkuResult,
  week: string,
  rows: Map<string, SkuResult>,
  values: Map<string, number>,
  planDate: string,
): ActualRegion[] | null {
  const cities = sku.regions ?? (sku.city !== null ? [sku.city] : null)
  if (cities === null) return null
  return cities.map((city) => {
    const row = sku.city === city ? sku : (rows.get(regionKey(sku.sap_code, city)) ?? sku)
    const kept = row.actual_weeks?.find((w) => w.start === week)
    return {
      city,
      label: cityLabel(city),
      value: values.get(actualKey(sku.sap_code, city, week)) ?? null,
      forecast: kept ? kept.forecast : forecastInWeek(row, planDate, week),
    }
  })
}

/** The quantity a PO uses for an order: the submitted one when it was worked out again from actuals, else its own. */
export function poQty(order: OrderLine): number {
  return order.recalculated && order.original_qty != null ? order.original_qty : order.qty
}
