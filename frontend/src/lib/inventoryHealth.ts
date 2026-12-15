// Inventory health: where a plan's stock is wrong. Worked out from the plan as the plan page shows it (cartons).
// Expiry isn't covered: the app doesn't keep stock lots' expiry dates.
import type { City, HoldingPlan, SkuResult } from '../types'
import { DAYS_PER_MONTH } from './format'

/** Days of sellable + SIT at the average sales rate; null with no sales. */
export function coverDays(s: SkuResult): number | null {
  if (!s.avg_sales || s.avg_sales <= 0) return null
  return Math.round(s.available / (s.avg_sales / DAYS_PER_MONTH))
}

const BANDS: { label: string; tone: string; test: (d: number) => boolean }[] = [
  { label: 'Out', tone: 'var(--danger)', test: (d) => d <= 0 },
  { label: '< 2 wk', tone: 'var(--danger)', test: (d) => d > 0 && d < 14 },
  { label: '2–4 wk', tone: 'var(--warn)', test: (d) => d >= 14 && d < 30 },
  { label: '1–2 mo', tone: 'var(--ok)', test: (d) => d >= 30 && d < 60 },
  { label: '2–3 mo', tone: 'var(--ok)', test: (d) => d >= 60 && d < 90 },
  { label: '3–6 mo', tone: 'var(--violet)', test: (d) => d >= 90 && d < 180 },
  { label: '> 6 mo', tone: 'var(--pink)', test: (d) => d >= 180 },
]

/** How many rows (with sales) fall in each stock-cover band. */
export function coverBuckets(skus: SkuResult[]): { label: string; tone: string; count: number }[] {
  const days = skus.map(coverDays).filter((d): d is number => d !== null)
  return BANDS.map((b) => ({ label: b.label, tone: b.tone, count: days.filter(b.test).length }))
}

export const OVERSTOCK_TIMES = 2.5 // cover above this many times the holding days
export const SHORT_DAYS = 14 // a city with less cover than this is short

export interface RunOut {
  sku: SkuResult
  gapDays: number // days from running out until the SIT lands
}
export interface Overstock {
  sku: SkuResult
  coverDays: number
}
export interface Transfer {
  sku: SkuResult // the row that is short
  from: City
  qty: number
}

export interface InventoryHealth {
  sellable: number
  sit: number
  runOuts: RunOut[]
  runOutSkus: number
  overstock: Overstock[]
  transfers: Transfer[]
}

const dayMs = 86_400_000

export function inventoryHealth(plan: HoldingPlan): InventoryHealth {
  const skus = plan.skus
  const runOuts = skus
    .filter((s) => s.runs_out_on)
    .map((s) => ({
      sku: s,
      gapDays: s.runs_out_arrival ? Math.round((Date.parse(s.runs_out_arrival) - Date.parse(s.runs_out_on!)) / dayMs) : 0,
    }))
    .sort((a, b) => a.sku.runs_out_on!.localeCompare(b.sku.runs_out_on!) || a.sku.sap_code.localeCompare(b.sku.sap_code))

  const overstock = skus
    .map((s) => ({ sku: s, coverDays: coverDays(s) }))
    .filter((r): r is Overstock => r.coverDays !== null && !!r.sku.holding_days && r.coverDays > r.sku.holding_days * OVERSTOCK_TIMES)
    .sort((a, b) => b.sku.available - a.sku.available || b.coverDays - a.coverDays)

  // Yangon <-> Mandalay: stock above one buffer and a month of sales in one city can cover a shortage in the other.
  const byCode = new Map<string, Partial<Record<City, SkuResult>>>()
  for (const s of skus) if (s.city) byCode.set(s.sap_code, { ...byCode.get(s.sap_code), [s.city]: s })
  const transfers: Transfer[] = []
  for (const cities of byCode.values()) {
    const { YGN: y, MDY: m } = cities
    if (!y || !m) continue
    for (const [need, give] of [
      [y, m],
      [m, y],
    ]) {
      if (!need.avg_sales || need.buffer === null || give.buffer === null) continue
      const cover = coverDays(need)
      const short = !!need.runs_out_on || (cover !== null && cover < SHORT_DAYS)
      const surplus = give.sellable - give.buffer - (give.avg_sales ?? 0)
      if (!short || surplus <= 1) continue
      const qty = Math.floor(Math.min(surplus, Math.max(need.plan_order_qty ?? 0, need.avg_sales)))
      if (qty > 0) transfers.push({ sku: need, from: give.city!, qty })
    }
  }
  transfers.sort((a, b) => b.qty - a.qty)

  return {
    sellable: skus.reduce((n, s) => n + s.sellable, 0),
    sit: skus.reduce((n, s) => n + s.sit, 0),
    runOuts,
    runOutSkus: new Set(runOuts.map((r) => r.sku.sap_code)).size,
    overstock,
    transfers,
  }
}
