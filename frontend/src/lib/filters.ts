import { skuView, type PlanMode } from './mode'
import type { City, SkuResult, SkuStatus } from '../types'

export interface SkuFilter {
  suppliers: string[] // the principals to show; empty for every principal
  skus?: string[] // the SAP codes to show (both regions' rows); empty or missing for every SKU
  status: SkuStatus | null
  zeroForecastOnly: boolean
  city?: City | null // one city's rows only; null or missing for every row
  runOutOnly?: boolean // only rows flagged as running out before their stock in transit arrives
  // The BUs to show ("PG", "PDG", "NONE" for rows without one; a "PG + PDG" row is in both); empty or missing
  // for every row.
  bus?: string[]
}

const STATUS_ORDER: Record<SkuStatus, number> = {
  TO_ORDER: 0,
  HOLDING_NOT_SET: 1,
  NO_DEMAND_DATA: 2,
  NO_ORDER_NEEDED: 3,
}

/**
 * Filtered SKUs sorted by status (to order first), then order qty descending (no order qty last),
 * then supplier and description. Status and order qty are the chosen mode's.
 */
export function filterSkus(skus: SkuResult[], f: SkuFilter, mode: PlanMode = 'forecast'): SkuResult[] {
  const suppliers = new Set(f.suppliers)
  const codes = new Set(f.skus ?? [])
  const bus = new Set(f.bus ?? [])
  const view = new Map(skus.map((s) => [s, skuView(s, mode)]))
  const status = (s: SkuResult) => view.get(s)!.status
  const qty = (s: SkuResult) => view.get(s)!.orderQty
  return skus
    .filter((s) => suppliers.size === 0 || suppliers.has(s.supplier))
    .filter((s) => codes.size === 0 || codes.has(s.sap_code))
    .filter((s) => !f.city || s.city === f.city)
    .filter((s) => bus.size === 0 || (s.bu ? s.bu.split(' + ') : ['NONE']).some((b) => bus.has(b)))
    .filter((s) => f.status === null || status(s) === f.status)
    .filter((s) => !f.zeroForecastOnly || s.zero_forecast)
    .filter((s) => !f.runOutOnly || !!s.runs_out_on)
    .sort((a, b) => {
      if (status(a) !== status(b)) return STATUS_ORDER[status(a)] - STATUS_ORDER[status(b)]
      const qa = qty(a)
      const qb = qty(b)
      if (qa !== qb) {
        if (qa === null) return 1
        if (qb === null) return -1
        return qb - qa
      }
      return a.supplier.localeCompare(b.supplier) || a.description.localeCompare(b.description)
    })
}
