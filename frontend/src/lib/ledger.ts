import { DAYS_PER_MONTH } from './format'
import { arrivalsByMonth, arrivalsByWeek, skuArrivals, type PlanMode } from './mode'
import {
  orderLandingsByMonth,
  orderLandingsByWeek,
  salesInPeriods,
  stockAtEnds,
  stockAtPeriodStarts,
  type OrderLanding,
} from './stockByWeek'
import type { QtyUnit } from './units'
import type { SkuResult } from '../types'

/**
 * One period column of a SKU's stock rows in the plan table: what it opens with, what arrives (stock in transit,
 * commits, planned orders landing), what is sold and what it closes with. opening + sit + commit + lands - sold =
 * closing. In cartons.
 */
export interface LedgerPeriod {
  opening: number
  sit: number
  commit: number
  lands: number
  landings: OrderLanding[] // the planned orders landing, for their dates
  sold: number
  closing: number
}

/** A period column: `key` is its first day (weeks) or "YYYY-MM" (months); first and last days. */
export interface LedgerColumn {
  key: string
  start: string
  end: string
}

/**
 * Each period's stock figures by the plan table's stock rules (stockAtEnds and the rest). null for a period ending
 * before the plan date, and for every period when holding is not set.
 */
export function periodLedger(
  sku: SkuResult,
  planDate: string,
  mode: PlanMode,
  columns: LedgerColumn[],
  by: 'week' | 'month',
): (LedgerPeriod | null)[] {
  const openings = stockAtPeriodStarts(sku, planDate, mode, columns)
  const closings = stockAtEnds(sku, planDate, mode, columns.map((c) => c.end))
  const sold = salesInPeriods(sku, planDate, mode, columns)
  const arrivals = (by === 'week' ? arrivalsByWeek : arrivalsByMonth)(skuArrivals(sku, planDate))
  const landings = (by === 'week' ? orderLandingsByWeek : orderLandingsByMonth)(sku, mode)
  return columns.map((c, i) => {
    const opening = openings[i]
    const closing = closings[i]
    if (opening === null || closing === null) return null
    const arriving = arrivals.get(c.key) ?? { sit: 0, commit: 0 }
    const lands = landings.get(c.key) ?? []
    return {
      opening,
      sit: arriving.sit,
      commit: arriving.commit,
      lands: lands.reduce((sum, l) => sum + l.cartons, 0),
      landings: lands,
      sold: sold[i] ?? 0,
      closing,
    }
  })
}

/**
 * Days of holding (DOH): how many days the stock lasts at the average monthly sales, stock ÷ avg sales × 30, in whole
 * days. Never below 0; null without sales.
 */
export function daysOfHolding(stock: number, avgSales: number | null): number | null {
  if (avgSales === null || avgSales <= 0) return null
  return Math.max(0, Math.round((stock / avgSales) * DAYS_PER_MONTH))
}

/**
 * The figures as shown: in cartons, whole numbers, with sold taken from the rest so the column still adds up after
 * rounding (never below 0). Pieces are shown as they are.
 */
export function roundLedger(p: LedgerPeriod, unit: QtyUnit): LedgerPeriod {
  if (unit === 'pcs') return p
  const r = {
    ...p,
    opening: Math.round(p.opening),
    sit: Math.round(p.sit),
    commit: Math.round(p.commit),
    lands: Math.round(p.lands),
    closing: Math.round(p.closing),
  }
  return { ...r, sold: Math.max(0, r.opening + r.sit + r.commit + r.lands - r.closing) }
}
