import { demandColumns, fmtDayMonth, fmtQty, monthLabel } from './format'
import { placedOrders, skuView, type PlanMode } from './mode'
import type { DemandValue, MonthPlan, SkuResult } from '../types'

/** The plan rows of one principal, as the order plan table groups them under a principal header row. */
export interface PrincipalGroup {
  supplier: string
  rows: SkuResult[]
  blocked: boolean // holding not set: none of its rows is calculated
  poCartons: number // cartons on this cycle's purchase order (this month's in the forecast) over these rows
}

/** Cartons on the purchase order placed now: the sum of the rows' next-order quantities in the chosen mode. */
export function poCartons(rows: SkuResult[], mode: PlanMode): number {
  return rows.reduce((sum, s) => sum + Math.max(0, skuView(s, mode).orderQty ?? 0), 0)
}

/**
 * Rows grouped by principal, keeping the rows' order inside each group. Groups with the largest purchase order come
 * first; groups ordering nothing keep the order their first row has in `rows` (the filter's status order).
 */
export function groupByPrincipal(rows: SkuResult[], mode: PlanMode, blockedSuppliers: string[] = []): PrincipalGroup[] {
  const blocked = new Set(blockedSuppliers)
  const bySupplier = new Map<string, SkuResult[]>()
  for (const s of rows) {
    const list = bySupplier.get(s.supplier)
    if (list) list.push(s)
    else bySupplier.set(s.supplier, [s])
  }
  const groups = [...bySupplier.entries()].map(([supplier, list]) => ({
    supplier,
    rows: list,
    blocked: blocked.has(supplier) || list.every((s) => s.holding_days === null),
    poCartons: poCartons(list, mode),
  }))
  // Array.prototype.sort is stable, so equal purchase orders keep their first-appearance order.
  return groups.sort((a, b) => b.poCartons - a.poCartons)
}

/** A SKU's settings in one line, e.g. "Holding 30 d · MOQ 50 · Lead time 45 d · Every 4 weeks"; null when its holding
 * is not set. */
export function skuSettingsLine(s: SkuResult): string | null {
  if (s.holding_days === null) return null
  const parts = [`Holding ${fmtQty(s.holding_days)} d`, `MOQ ${fmtQty(s.moq)}`]
  parts.push(s.lead_time_days === null ? 'Lead time not set' : `Lead time ${fmtQty(s.lead_time_days)} d`)
  if (s.order_cycle_weeks !== null) {
    parts.push(s.order_cycle_weeks === 1 ? 'Every week' : `Every ${s.order_cycle_weeks} weeks`)
  }
  return parts.join(' · ')
}

/** The row's next order: a quantity and the day it is placed, no order (with the next time it is checked), or not
 * calculated (holding not set). */
export type NextOrder =
  | { kind: 'order'; qty: number; date: string; moqApplied: boolean }
  | { kind: 'none'; nextCheck: string | null }
  | { kind: 'blocked' }

/**
 * The first order of the row's plan. In the order plan that is the order on the first order date (the plan date) and
 * the next check is the following order date; in the order demand forecast it is the first month's order, placed on
 * the plan date, and the next check is the next calculation date (plan date + lead time).
 */
export function nextOrder(s: SkuResult, mode: PlanMode, planDate: string): NextOrder {
  const view = skuView(s, mode)
  if (view.orderQty === null || (view.months ?? []).some((m) => m.order === null)) return { kind: 'blocked' }
  if (mode === 'forecast') {
    if (view.orderQty > 0) return { kind: 'order', qty: view.orderQty, date: planDate, moqApplied: view.moqApplied }
    return { kind: 'none', nextCheck: s.next_calc_date }
  }
  const lines = (view.months ?? []).flatMap((m) => m.orders)
  const date = lines[0]?.date ?? planDate
  if (view.orderQty > 0) return { kind: 'order', qty: view.orderQty, date, moqApplied: view.moqApplied }
  return { kind: 'none', nextCheck: lines.find((o) => o.date > date)?.date ?? null }
}

/** One bar of the demand mini chart. */
export interface DemandBar {
  month: string // "YYYY-MM"
  source: DemandValue['source']
  value: number | null
  counted: boolean // counted in the average sales (above zero)
  height: number // px; a value not counted is a flat bar
}

export const BAR_MAX = 22
export const BAR_MIN = 4
export const BAR_FLAT = 3

/** The demand mini chart: a bar per actual month, then per forecast month, scaled to the largest counted value. */
export function demandBars(s: SkuResult, actualMonths: string[], forecastMonths: string[]): DemandBar[] {
  const months = [...actualMonths, ...forecastMonths]
  const values = demandColumns(s, actualMonths, forecastMonths)
  const bars = values.map((d, i) => {
    const value = d?.value ?? null
    const counted = !!d?.valid && value !== null && value > 0
    return {
      month: months[i],
      source: (i < actualMonths.length ? 'actual' : 'forecast') as DemandValue['source'],
      value,
      counted,
    }
  })
  const max = Math.max(0, ...bars.filter((b) => b.counted).map((b) => b.value as number))
  return bars.map((b) => ({
    ...b,
    height: b.counted && max > 0 ? Math.max(BAR_MIN, Math.round(((b.value as number) / max) * BAR_MAX)) : BAR_FLAT,
  }))
}

/** The mini chart's hover text: each month's value, actual sales then forecast, marking values not counted. */
export function demandTitle(bars: DemandBar[]): string {
  const part = (b: DemandBar) =>
    `${monthLabel(b.month)} ${b.value === null ? '—' : fmtQty(b.value)}${b.counted ? '' : ' (not counted)'}`
  const actual = bars.filter((b) => b.source === 'actual').map(part)
  const forecast = bars.filter((b) => b.source === 'forecast').map(part)
  return [actual.length ? `Actual sales: ${actual.join(', ')}` : '', forecast.length ? `Forecast: ${forecast.join(', ')}` : '']
    .filter(Boolean)
    .join('. ')
}

/**
 * A month cell's order dates on one line, e.g. "12 · 26 Oct": the days of the orders above 0 placed in the month (of
 * every order when all are 0). Empty when the month has no dated orders (the order demand forecast).
 */
export function monthDatesLine(m: MonthPlan): string {
  const placed = placedOrders(m)
  const orders = placed.length > 0 ? placed : m.orders
  const parts: string[] = []
  let days: number[] = []
  let current = ''
  const flush = () => {
    if (days.length > 0) parts.push(`${days.join(' · ')} ${fmtDayMonth(`${current}-01`).split(' ')[1]}`)
  }
  for (const o of orders) {
    const month = o.date.slice(0, 7)
    if (month !== current) {
      flush()
      current = month
      days = []
    }
    days.push(Number(o.date.slice(8, 10)))
  }
  flush()
  return parts.join(', ')
}

/** The plan's SKUs with no holding: how many, their plan rows, and how many per principal (by name). */
export interface BlockedSkus {
  skus: number
  rows: number
  principals: { supplier: string; skus: number }[]
}

/**
 * The SKUs not calculated because their holding is not set, grouped by principal. `codes` is the plan's
 * blocked_skus; plans saved before SKU settings have none, so their rows with no holding are used.
 */
export function blockedSkus(skus: SkuResult[], codes: string[] | undefined): BlockedSkus {
  const blocked = new Set(codes ?? skus.filter((s) => s.holding_days === null).map((s) => s.sap_code))
  const rows = skus.filter((s) => blocked.has(s.sap_code))
  const bySupplier = new Map<string, Set<string>>()
  for (const s of rows) bySupplier.set(s.supplier, (bySupplier.get(s.supplier) ?? new Set()).add(s.sap_code))
  return {
    skus: new Set(rows.map((s) => s.sap_code)).size,
    rows: rows.length,
    principals: [...bySupplier]
      .map(([supplier, set]) => ({ supplier, skus: set.size }))
      .sort((a, b) => a.supplier.localeCompare(b.supplier)),
  }
}

/** Names in a sentence: "OMI", "OMI and CFC", "OMI, CFC and Honesty", "OMI, CFC, Honesty and 2 more". */
export function listNames(names: string[], max = 3): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

/** Column groups the plan table's Columns menu shows or hides. */
export type ColumnGroup = 'actual' | 'forecast' | 'stock' | 'settings'

/** Shown until the planner changes them: the sales months as numbers, and stock. */
export const DEFAULT_COLUMNS: Record<ColumnGroup, boolean> = { actual: true, forecast: true, stock: true, settings: false }

/** The saved Columns choice (JSON from browser storage); the default for anything missing or unreadable. */
export function readColumns(raw: string | null): Record<ColumnGroup, boolean> {
  let saved: unknown = null
  try {
    saved = raw === null ? null : JSON.parse(raw)
  } catch {
    saved = null
  }
  const result = { ...DEFAULT_COLUMNS }
  if (saved === null || typeof saved !== 'object' || Array.isArray(saved)) return result
  for (const key of Object.keys(result) as ColumnGroup[]) {
    const value = (saved as Record<string, unknown>)[key]
    if (typeof value === 'boolean') result[key] = value
  }
  return result
}

/** The Principal filter button's text: "All principals", the one name, or "N principals". */
export function principalsLabel(picked: string[]): string {
  if (picked.length === 0) return 'All principals'
  if (picked.length === 1) return picked[0]
  return `${picked.length} principals`
}

/** One BU in the BU filter's checklist: "PG", "PDG", or "NONE" (No BU); `rows` is how many plan rows it has. */
export interface BuChoice {
  key: string
  label: string
  rows: number
}

const BU_LABEL: Record<string, string> = { PG: 'PG', PDG: 'PDG', NONE: 'No BU' }

/** The BU filter's checklist: PG and PDG always, No BU only when some row has no BU. A PG + PDG row counts in both. */
export function buChoices(skus: { bu?: string | null }[]): BuChoice[] {
  const rows: Record<string, number> = { PG: 0, PDG: 0, NONE: 0 }
  for (const s of skus) for (const b of s.bu ? s.bu.split(' + ') : ['NONE']) rows[b] = (rows[b] ?? 0) + 1
  return (['PG', 'PDG', 'NONE'] as const)
    .filter((key) => key !== 'NONE' || rows.NONE > 0)
    .map((key) => ({ key, label: BU_LABEL[key], rows: rows[key] }))
}

/** The BU filter's button text: "All BUs", or the picked BUs by name ("PG, No BU"). */
export function busLabel(picked: string[]): string {
  return picked.length === 0 ? 'All BUs' : picked.map((b) => BU_LABEL[b] ?? b).join(', ')
}

/** One SKU in the SKU filter's checklist: `rows` is how many plan rows it has (one per region). */
export interface SkuChoice {
  code: string
  description: string
  supplier: string
  rows: number
}

/**
 * The SKUs to list in the SKU filter, each once, by principal then description. With principals picked, only
 * theirs are listed.
 */
export function skuChoices(skus: SkuResult[], principals: string[]): SkuChoice[] {
  const only = new Set(principals)
  const byCode = new Map<string, SkuChoice>()
  for (const s of skus) {
    if (only.size > 0 && !only.has(s.supplier)) continue
    const seen = byCode.get(s.sap_code)
    if (seen) seen.rows += 1
    else byCode.set(s.sap_code, { code: s.sap_code, description: s.description, supplier: s.supplier, rows: 1 })
  }
  return [...byCode.values()].sort(
    (a, b) => a.supplier.localeCompare(b.supplier) || a.description.localeCompare(b.description),
  )
}

/** The SKU filter's button text: "All SKUs", the one SAP code picked, or "3 SKUs". */
export function skusLabel(picked: string[]): string {
  if (picked.length === 0) return 'All SKUs'
  if (picked.length === 1) return picked[0]
  return `${picked.length} SKUs`
}
/** How many plan rows the table draws at first, and how many more each time the list is scrolled near its end. */
export const ROW_CHUNK = 40

/**
 * How many of `total` rows to draw: the `limit` asked for so far (Infinity for Show all), but always far enough to
 * include the open row (`selectedIndex`, -1 for none), so a link to a SKU further down still shows it.
 */
export function rowsToDraw(total: number, limit: number, selectedIndex: number): number {
  return Math.min(total, Math.max(limit, selectedIndex + 1))
}
