import { fmtDate, fmtDayMonth, fmtQty, monthLabel } from './format'
import type { UploadFiles } from '../api'
import type { InspectResponse, ParseWarning, SkuOption, SupplierSettingView } from '../types'

/** The five input files of a plan, in the order the New plan page lists them. */
export type SlotKey = 'data' | 'sales' | 'pg' | 'pdg' | 'sit'

export interface Slot {
  key: SlotKey
  label: string // the slot's name on the page
  prefix: string // how the backend names the file at the start of an error ("Sales Forecast file: ...")
}

export const SLOTS: Slot[] = [
  { key: 'data', label: 'Sales Forecast', prefix: 'Sales Forecast file' },
  { key: 'sales', label: 'Actual Sales', prefix: 'Actual Sales file' },
  { key: 'pg', label: 'PG Expiry Check', prefix: 'PG Expiry Check' },
  { key: 'pdg', label: 'PDG Stock List', prefix: 'PDG Stock List' },
  { key: 'sit', label: 'Stock in Transit', prefix: 'Stock in Transit file' },
]

/** The file chosen in each slot, or null. */
export type Files = Record<SlotKey, File | null>

/**
 * The files to read, once there are enough: the Sales Forecast, Actual Sales and Stock in Transit files, and the PG
 * Expiry Check, the PDG Stock List or both (with one, the plan is for that BU). Null while any is missing.
 */
export function uploadFiles(files: Files): UploadFiles | null {
  const { data, sales, pg, pdg, sit } = files
  return data && sales && sit && (pg || pdg) ? { data, sales, pg, pdg, sit } : null
}

/** The stock report left out while the other one is chosen, or null (both chosen, or neither yet). */
export function missingStock(files: Files): 'pg' | 'pdg' | null {
  if (files.pg && !files.pdg) return 'pdg'
  if (files.pdg && !files.pg) return 'pg'
  return null
}

/** How many files the plan needs: four once one stock report is chosen without the other, else five. */
export function filesNeeded(files: Files): number {
  return missingStock(files) === null ? SLOTS.length : SLOTS.length - 1
}

// The backend's template name per file; the Actual Sales file is a system export, so it has none.
const TEMPLATES: Record<SlotKey, string | null> = { data: 'forecast', sales: null, pg: 'pg', pdg: 'pdg', sit: 'sit' }

/** Where to download a blank template for the file, or null when it has none. */
export function templateUrl(key: SlotKey): string | null {
  const kind = TEMPLATES[key]
  return kind === null ? null : `/api/templates/${kind}`
}

/** Where to download the template filled with made-up sample SKUs, or null when the file has no template. */
export function sampleUrl(key: SlotKey): string | null {
  const template = templateUrl(key)
  return template === null ? null : `${template}/sample`
}

/**
 * A file slot's state: nothing chosen, chosen but not read yet (waiting for the other files, or for a file with a
 * problem to be replaced), being read, read cleanly, read with file-level warnings, or the file that could not be read.
 */
export type SlotState = 'empty' | 'waiting' | 'reading' | 'read' | 'warning' | 'error'

export function slotState(opts: {
  hasFile: boolean
  inspecting: boolean
  read: boolean // the inspect response is in
  failed: boolean // the inspect error names this file
  warnings: number // this file's file-level warnings
}): SlotState {
  if (opts.failed) return 'error'
  if (!opts.hasFile) return 'empty'
  if (opts.inspecting) return 'reading'
  if (opts.read) return opts.warnings > 0 ? 'warning' : 'read'
  return 'waiting'
}

/** The slot an inspect error is about: the backend starts it with the file's name. Null for other errors. */
export function errorSlot(message: string): SlotKey | null {
  return SLOTS.find((s) => message.startsWith(`${s.prefix}:`))?.key ?? null
}

/** The error without the file name in front, for showing it on that file's row. */
export function errorWithoutPrefix(message: string, key: SlotKey): string {
  const slot = SLOTS.find((s) => s.key === key)
  if (!slot || !message.startsWith(`${slot.prefix}:`)) return message
  return message.slice(slot.prefix.length + 1).trim()
}

// The Actual Sales file's warnings (backend sales.py). The inspect response lists the Sales Forecast file's warnings
// and then these in one list, so the first one that matches marks where the Actual Sales file's warnings start.
const SALES_WARNING =
  /sales export|^No sales rows for|Actual Sales file|^could not read the year\/month|^non-numeric Qty|^has sales but no usable packing size/

export interface InspectWarnings {
  data: ParseWarning[]
  sales: ParseWarning[]
  stock: ParseWarning[] // both stock reports, and their date checks
  sit: ParseWarning[]
}

const warningKey = (w: ParseWarning) => `${w.sap_code}|${w.column}|${w.message}`

/**
 * The inspect response's one warning list split by the file it came from. The list is the Sales Forecast file's,
 * the Actual Sales file's, the stock reports' (also in `stock.warnings`), the stock date checks (which start with the
 * report's name), then the Stock in Transit file's (also in `stock.sit_warnings`).
 */
export function splitInspectWarnings(info: InspectResponse): InspectWarnings {
  const sitCount = info.stock.sit_warnings?.length ?? 0
  const rest = info.warnings.slice(0, info.warnings.length - sitCount)
  const sit = info.warnings.slice(info.warnings.length - sitCount)
  const stockKeys = new Set(info.stock.warnings.map(warningKey))
  const isStock = (w: ParseWarning) =>
    stockKeys.has(warningKey(w)) ||
    (w.sap_code === null && (w.message.startsWith('PG Expiry Check') || w.message.startsWith('PDG Stock List')))
  const stock = rest.filter(isStock)
  const files = rest.filter((w) => !isStock(w))
  const salesStart = files.findIndex((w) => SALES_WARNING.test(w.message))
  return {
    data: salesStart === -1 ? files : files.slice(0, salesStart),
    sales: salesStart === -1 ? [] : files.slice(salesStart),
    stock,
    sit,
  }
}

/** Each slot's file-level warnings (not tied to a SKU): the stock reports' are told apart by their name in front. */
export function slotWarnings(split: InspectWarnings): Record<SlotKey, ParseWarning[]> {
  const fileLevel = (ws: ParseWarning[]) => ws.filter((w) => w.sap_code === null)
  const stock = fileLevel(split.stock)
  return {
    data: fileLevel(split.data),
    sales: fileLevel(split.sales),
    pg: stock.filter((w) => w.message.startsWith('PG Expiry Check')),
    pdg: stock.filter((w) => w.message.startsWith('PDG Stock List')),
    sit: fileLevel(split.sit),
  }
}

/** "Jul 2026 – Sep 2026" (or one month, or "none"). */
export function monthRange(months: string[]): string {
  if (months.length === 0) return 'none'
  if (months.length === 1) return monthLabel(months[0])
  return `${monthLabel(months[0])} – ${monthLabel(months[months.length - 1])}`
}

/** The Stock in Transit file's summary in a few words. */
export function sitText(info: InspectResponse): string {
  const sit = info.stock.sit ?? null
  if (sit === null || sit.skus_with_sit === 0) return 'No stock in transit'
  return (
    `${sit.skus_with_sit} of ${info.sku_count} SKUs, ${fmtQty(sit.cartons)} cartons` +
    (sit.first_arrival && sit.last_arrival
      ? ` arriving ${fmtDayMonth(sit.first_arrival)} – ${fmtDayMonth(sit.last_arrival)}`
      : '')
  )
}

/** What was read from each file, shown on its row. */
export function slotFact(key: SlotKey, info: InspectResponse): string {
  switch (key) {
    case 'data':
      return (
        `Data sheet: ${info.sku_count} SKUs, ${info.supplier_count} principals, forecast ${monthRange(info.forecast_window)}` +
        (info.weekly_months && info.weekly_months.length > 0
          ? ` · weekly forecast for Yangon and Mandalay, ${monthRange(info.weekly_months)}`
          : ' · no weekly forecast: demand is spread evenly')
      )
    case 'sales':
      return `${monthRange(info.actual_months)} · ${info.skus_with_sales} of ${info.sku_count} SKUs have actual sales`
    case 'pg':
    case 'pdg':
      return `${fmtQty(info.stock[key].sellable_cartons)} sellable cartons`
    case 'sit':
      return sitText(info)
  }
}

/** The plan date's detected value and allowed range in one sentence. */
export function planDateNote(info: InspectResponse): string {
  const detected = `Detected ${fmtDate(info.default_plan_date)}: sales month-to-date ends on ${fmtDate(info.mtd_end)}.`
  if (info.min_plan_date === info.max_plan_date) return `${detected} It is the only plan date allowed.`
  return `${detected} You can pick any day from ${fmtDate(info.min_plan_date)} to ${fmtDate(info.max_plan_date)}, the end of that month.`
}

export interface BlockedPrincipal {
  supplier: string
  skus: number // the file's SKUs of this principal
}

/**
 * The principals in the Sales Forecast file that will not be calculated: no stored settings, or holding not set
 * (as the backend plans them). In the order they first appear in the file.
 */
export function blockedPrincipals(skus: SkuOption[], settings: SupplierSettingView[]): BlockedPrincipal[] {
  const holding = new Map(settings.map((s) => [s.supplier, s.holding_days]))
  const counts = new Map<string, number>()
  for (const s of skus) counts.set(s.supplier, (counts.get(s.supplier) ?? 0) + 1)
  return [...counts.entries()]
    .filter(([supplier]) => (holding.get(supplier) ?? null) === null)
    .map(([supplier, n]) => ({ supplier, skus: n }))
}

/** "1 commit", "3 SKUs": a count with its noun, plural when not 1. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmtQty(n)} ${n === 1 ? one : many}`
}
