import { cityLabel, fmtCycleShort, fmtDayMonth, fmtQty, monthLabel } from './format'
import { skuView, summaryView, type PlanMode } from './mode'
import type { SkuResult, SupplierSummary } from '../types'

/** What the principal summary's figures cover: one order cycle (order plan) or this month (demand forecast). */
export const PERIOD_LABEL: Record<PlanMode, string> = { plan: 'on this cycle', forecast: 'this month' }
export const PO_HEADER: Record<PlanMode, string> = { plan: "This cycle's PO", forecast: "This month's PO" }

/** A principal whose holding is not set: none of its orders are calculated. */
export function isBlocked(s: SupplierSummary): boolean {
  return s.holding_days === null
}

/** The compact settings cell, "30 d · 50 · 45 d · 4 wk"; null when the holding is not set. */
export function settingsLabel(s: SupplierSummary): string | null {
  if (s.holding_days === null) return null
  const moq = s.moq === null ? '—' : fmtQty(s.moq)
  const lead = s.lead_time_days === null ? '—' : `${fmtQty(s.lead_time_days)} d`
  return `${fmtQty(s.holding_days)} d · ${moq} · ${lead} · ${fmtCycleShort(s.order_cycle_weeks)}`
}

/** The settings spelled out, for the cell's hover title and screen readers. */
export function settingsTitle(s: SupplierSummary): string {
  if (s.holding_days === null) return 'Holding not set, so no orders are calculated'
  const parts = [
    `Holding ${fmtQty(s.holding_days)} days`,
    `MOQ ${s.moq === null ? 'not recorded' : fmtQty(s.moq)}`,
    `Lead time ${s.lead_time_days === null ? 'not set' : `${fmtQty(s.lead_time_days)} days`}`,
  ]
  if (s.order_cycle_weeks !== null) parts.push(`Every ${s.order_cycle_weeks} week${s.order_cycle_weeks === 1 ? '' : 's'}`)
  return parts.join(' · ')
}

/** SKUs (distinct SAP codes, any region) per principal that run out before their stock in transit arrives. */
export function runOutCounts(skus: SkuResult[]): Map<string, number> {
  const codes = new Map<string, Set<string>>()
  for (const s of skus) {
    if (!s.runs_out_on) continue
    const set = codes.get(s.supplier) ?? new Set<string>()
    set.add(s.sap_code)
    codes.set(s.supplier, set)
  }
  return new Map([...codes].map(([supplier, set]) => [supplier, set.size]))
}

export type FlagTone = 'red-solid' | 'red' | 'grey' | 'amber'

export interface Flag {
  label: string
  tone: FlagTone
}

/** A principal's flag chips: run-outs, blocked SKUs, no demand, zero forecast (only those above 0). */
export function principalFlags(s: SupplierSummary, runOuts: number): Flag[] {
  const flags: Flag[] = []
  if (runOuts > 0) flags.push({ label: `${runOuts} run${runOuts === 1 ? 's' : ''} out before SIT`, tone: 'red-solid' })
  if (s.blocked_skus > 0) flags.push({ label: `${s.blocked_skus} SKU${s.blocked_skus === 1 ? '' : 's'} blocked`, tone: 'red' })
  if (s.no_demand_skus > 0) flags.push({ label: `${s.no_demand_skus} no demand`, tone: 'grey' })
  if (s.zero_forecast_skus > 0) flags.push({ label: `${s.zero_forecast_skus} zero forecast`, tone: 'amber' })
  return flags
}

export interface SkuFlag {
  label: string
  tone: FlagTone
  note?: string // which region, and when (run-outs)
}

export interface FlaggedSku {
  sap_code: string
  description: string
  row: SkuResult // the row the link opens: the first flagged region
  flags: SkuFlag[]
}

/**
 * The SKUs behind a principal's flags, one entry per SAP code, with the rules the counts use: runs out before SIT
 * or blocked or zero forecast in any region, no demand in every region. Run-outs first, then blocked, then the rest.
 */
export function flaggedSkus(skus: SkuResult[]): FlaggedSku[] {
  const byCode = new Map<string, SkuResult[]>()
  for (const s of skus) byCode.set(s.sap_code, [...(byCode.get(s.sap_code) ?? []), s])
  const out: FlaggedSku[] = []
  for (const [code, rows] of byCode) {
    const flags: SkuFlag[] = []
    const where = (r: SkuResult) => (r.city === null ? '' : `${cityLabel(r.city)}: `)
    const runOuts = rows.filter((r) => r.runs_out_on)
    if (runOuts.length > 0) {
      const note = runOuts
        .map((r) => {
          const arrives = r.runs_out_arrival ? `, before SIT arriving ${fmtDayMonth(r.runs_out_arrival)}` : ''
          return `${where(r)}runs out ${fmtDayMonth(r.runs_out_on as string)}${arrives}`
        })
        .join('; ')
      flags.push({ label: 'Runs out before SIT', tone: 'red-solid', note })
    }
    const blocked = rows.filter((r) => r.status === 'HOLDING_NOT_SET')
    if (blocked.length > 0) flags.push({ label: 'Blocked', tone: 'red', note: 'Holding not set' })
    if (rows.every((r) => r.status === 'NO_DEMAND_DATA')) flags.push({ label: 'No demand', tone: 'grey' })
    const zero = rows.filter((r) => r.zero_forecast)
    if (zero.length > 0) {
      const regions = zero.filter((r) => r.city !== null).map((r) => cityLabel(r.city))
      flags.push({ label: 'Zero forecast', tone: 'amber', note: regions.length ? regions.join(', ') : undefined })
    }
    if (flags.length === 0) continue
    const first = runOuts[0] ?? blocked[0] ?? zero[0] ?? rows[0]
    out.push({ sap_code: code, description: first.description, row: first, flags })
  }
  const rank = (f: FlaggedSku) => ['red-solid', 'red', 'grey', 'amber'].indexOf(f.flags[0].tone)
  return out.sort((a, b) => rank(a) - rank(b) || a.sap_code.localeCompare(b.sap_code))
}
/** This cycle's (or month's) purchase order in cartons; null when it is not calculated. */
export function poQty(s: SupplierSummary, mode: PlanMode): number | null {
  return isBlocked(s) ? null : summaryView(s, mode).totalOrderQty
}

/**
 * The principals listed in the table (a purchase order this cycle, largest first, then those whose holding is not
 * set) and those with nothing to order, which the page folds away. With `noPlan` (an older run in plan mode) no order
 * figures exist, so every principal is listed.
 */
export function splitPrincipals(
  summary: SupplierSummary[],
  mode: PlanMode,
  noPlan: boolean,
): { shown: SupplierSummary[]; idle: SupplierSummary[] } {
  const byName = (a: SupplierSummary, b: SupplierSummary) => a.supplier.localeCompare(b.supplier)
  const ordering = summary
    .filter((s) => !noPlan && (poQty(s, mode) ?? 0) > 0)
    .sort((a, b) => (poQty(b, mode) ?? 0) - (poQty(a, mode) ?? 0) || byName(a, b))
  const blocked = summary.filter(isBlocked).sort(byName)
  const rest = summary.filter((s) => !isBlocked(s) && !ordering.includes(s)).sort(byName)
  return noPlan ? { shown: [...rest, ...blocked], idle: [] } : { shown: [...ordering, ...blocked], idle: rest }
}

export interface SummaryTotals {
  cartons: number // cartons on this cycle's purchase orders
  principalsWithPo: number
  lines: number // PO lines: SKU and region pairs to order
  blocked: string[] // principals whose holding is not set
}

/** The three totals above the table, in the chosen mode. */
export function summaryTotals(
  summary: SupplierSummary[],
  linesBySupplier: Map<string, SkuResult[]>,
  mode: PlanMode,
): SummaryTotals {
  let cartons = 0
  let principalsWithPo = 0
  for (const s of summary) {
    const qty = poQty(s, mode) ?? 0
    cartons += qty
    if (qty > 0) principalsWithPo += 1
  }
  let lines = 0
  for (const l of linesBySupplier.values()) lines += l.length
  return {
    cartons,
    principalsWithPo,
    lines,
    blocked: summary.filter(isBlocked).map((s) => s.supplier).sort((a, b) => a.localeCompare(b)),
  }
}

/** "OMI", "OMI and CFC", "A, B and 3 more". */
export function nameList(names: string[], max = 2): string {
  if (names.length <= 1) return names.join('')
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function shortMonth(key: string): string {
  return SHORT[Number(key.slice(5, 7)) - 1] ?? key
}

/** The chart column's heading: "Next 12 months, Oct to Sep". */
export function monthRangeLabel(months: string[]): string {
  if (months.length === 0) return 'Next 12 months'
  return `Next ${months.length} months, ${shortMonth(months[0])} to ${shortMonth(months[months.length - 1])}`
}

export type BarKind = 'order' | 'zero' | 'not-order' | 'none'

export interface MonthBar {
  month: string // "YYYY-MM"
  kind: BarKind // an order above 0, 0 cartons, a month without an order date, or not calculated
  qty: number | null
  height: number // px, at least the flat 3px bar
  first: boolean // the first plan month's order: drawn orange
  title: string // "Oct 2026: 4,820 cartons"
}

export const BAR_MIN = 3

/**
 * The 12-month mini chart of a principal's monthly order totals. `monthly` is null when nothing is calculated (holding
 * not set, or an older run); a null month is one without an order date.
 */
export function monthBars(monthly: (number | null)[] | null, months: string[], maxHeight = 26): MonthBar[] {
  const values = months.map((_, i) => (monthly === null ? undefined : monthly[i]))
  const max = Math.max(1, ...values.map((v) => (typeof v === 'number' ? v : 0)))
  return months.map((month, i) => {
    const v = values[i]
    const kind: BarKind = v === undefined ? 'none' : v === null ? 'not-order' : v > 0 ? 'order' : 'zero'
    const label = monthLabel(month)
    const title =
      kind === 'none'
        ? `${label}: not calculated`
        : kind === 'not-order'
          ? `${label}: no order date`
          : `${label}: ${fmtQty(v as number)} cartons`
    return {
      month,
      kind,
      qty: typeof v === 'number' ? v : null,
      height: kind === 'order' ? Math.max(BAR_MIN, Math.round(((v as number) / max) * maxHeight)) : BAR_MIN,
      first: i === 0 && kind === 'order',
      title,
    }
  })
}

// A cell copied into a spreadsheet: tabs and line breaks would split it.
function cell(text: string): string {
  return text.replace(/[\t\r\n]+/g, ' ').trim()
}

/**
 * A principal's PO lines as tab-separated text with a header row, to paste into a spreadsheet or an email:
 * SAP Code, Description, Region (runs split by city only), Cartons, Order date (ISO).
 */
export function poLinesTsv(lines: SkuResult[], mode: PlanMode, byCity: boolean, orderDate: string): string {
  const header = ['SAP Code', 'Description', ...(byCity ? ['Region'] : []), 'Cartons', 'Order date']
  const rows = lines.map((s) => [
    cell(s.sap_code),
    cell(s.description),
    ...(byCity ? [cityLabel(s.city)] : []),
    String(skuView(s, mode).orderQty ?? 0),
    orderDate,
  ])
  return [header, ...rows].map((r) => r.join('\t')).join('\n')
}
