import { fmtCycle, fmtDate, fmtMonths, fmtQty } from './format'
import type { SettingField, SupplierSettings, SupplierSettingView } from '../types'

export const HOLDING_MIN = 15 // days (half a month)
export const HOLDING_MAX = 720 // days (24 months)
export const LEAD_TIME_MAX = 365
export const ORDER_CYCLE_MIN = 1
export const ORDER_CYCLE_MAX = 52 // weeks

const HOLDING_ERROR = `Holding must be a whole number of days from ${HOLDING_MIN} to ${HOLDING_MAX}, or blank.`
const MOQ_ERROR = 'MOQ must be a whole number of cartons, 0 or more.'
const LEAD_ERROR = `Lead time must be a whole number of days from 0 to ${LEAD_TIME_MAX}, or blank.`
const CYCLE_ERROR = `Order cycle must be a whole number of weeks from ${ORDER_CYCLE_MIN} to ${ORDER_CYCLE_MAX}.`

// Plain digits only, so "1e1" and "0x10" are rejected rather than silently parsed.
const WHOLE = /^\d+$/

export interface Parsed {
  value: number | null
  error: string | null
}

/** Parses one holding input: whole days from 15 to 720. Blank means "not set" (null, no error). */
export function validateHolding(text: string): Parsed {
  const trimmed = text.trim()
  if (trimmed === '') return { value: null, error: null }
  const value = WHOLE.test(trimmed) ? Number(trimmed) : NaN
  if (!Number.isFinite(value) || value < HOLDING_MIN || value > HOLDING_MAX) {
    return { value: null, error: HOLDING_ERROR }
  }
  return { value, error: null }
}

// Whole number, either plain ("8000") or with correctly grouped thousands ("8,000"), so a typo like "8,00" is an error.
const MOQ_TEXT = /^(\d+|\d{1,3}(,\d{3})+)$/

/** Parses one MOQ input: a whole number of cartons, 0 or more. Thousands separators ("8,000") are allowed; blank is not. */
export function validateMoq(text: string): Parsed {
  const trimmed = text.trim()
  if (!MOQ_TEXT.test(trimmed)) return { value: null, error: MOQ_ERROR }
  return { value: Number(trimmed.replace(/,/g, '')), error: null }
}

/**
 * One change-log value: holding in days ("not set" when blank), MOQ in cartons, lead time in days ("blank"),
 * order cycle in weeks. Lines written before those settings moved to days and weeks read in months.
 */
export function logValue(field: SettingField, value: number | null): string {
  if (field === 'deleted') return value === null ? 'saved settings' : `holding ${fmtQty(value)} day${value === 1 ? '' : 's'}`
  if (value === null) return field === 'holding_days' || field === 'holding_months' ? 'not set' : 'blank'
  if (field === 'moq') return fmtQty(value)
  if (field === 'holding_days' || field === 'lead_time_days') return `${fmtQty(value)} day${value === 1 ? '' : 's'}`
  if (field === 'order_cycle_weeks') return `${value} week${value === 1 ? '' : 's'}`
  if (field === 'order_cycle_months') return `${value} month${value === 1 ? '' : 's'}`
  return `${fmtMonths(value)} month${value === 1 ? '' : 's'}`
}

/** Parses one order-cycle input: whole weeks from 1 to 52. Blank is an error: there is always a cycle. */
export function validateOrderCycle(text: string): Parsed {
  const trimmed = text.trim()
  const value = WHOLE.test(trimmed) ? Number(trimmed) : NaN
  if (!Number.isFinite(value) || value < ORDER_CYCLE_MIN || value > ORDER_CYCLE_MAX) {
    return { value: null, error: CYCLE_ERROR }
  }
  return { value, error: null }
}

/** Parses one lead-time input: whole days from 0 to 365. Blank means "not set" (null, no error). */
export function validateLeadTime(text: string): Parsed {
  const trimmed = text.trim()
  if (trimmed === '') return { value: null, error: null }
  const value = WHOLE.test(trimmed) ? Number(trimmed) : NaN
  if (!Number.isFinite(value) || value > LEAD_TIME_MAX) return { value: null, error: LEAD_ERROR }
  return { value, error: null }
}

export type EditedSettings = Omit<SupplierSettings, 'supplier' | 'moq' | 'order_cycle_weeks'> & {
  moq: number
  order_cycle_weeks: number
}

export type SettingInput = 'holding' | 'moq' | 'lead' | 'cycle'

/**
 * How one settings input is shown: plain; edited (differs from the saved value, "was X" under it); missing (holding
 * left blank, so the principal's SKUs are not calculated); invalid (the validation error under it).
 */
export type FieldState = 'plain' | 'edited' | 'missing' | 'invalid'

export interface FieldView {
  state: FieldState
  changed: boolean // the parsed value differs from the saved one (an invalid value always counts as changed)
  hint: string | null
}

/** A saved value as the "was X" hint under an edited input shows it. */
export function savedValueText(input: SettingInput, value: number | null): string {
  if (value === null) return 'not set'
  if (input === 'cycle') return fmtCycle(value)
  return fmtQty(value)
}

/**
 * The state and hint of one input. `saved` is the value loaded from the server, `parsed` the validated draft, and
 * `skuCount` the principal's SKUs in the latest run (all of them are blocked while its holding is not set).
 */
export function settingFieldView(input: SettingInput, saved: number | null, parsed: Parsed, skuCount: number): FieldView {
  if (parsed.error) return { state: 'invalid', changed: true, hint: parsed.error }
  const changed = parsed.value !== saved
  if (input === 'holding' && parsed.value === null) {
    const required = skuCount > 0 ? `Required: ${skuCount} SKU${skuCount === 1 ? '' : 's'} blocked` : 'Required'
    return { state: 'missing', changed, hint: changed ? `was ${savedValueText(input, saved)} · ${required}` : required }
  }
  if (changed) return { state: 'edited', changed, hint: `was ${savedValueText(input, saved)}` }
  return { state: 'plain', changed, hint: null }
}

export type SettingsFilter = 'all' | 'missing' | 'edited'

/** Principals with no holding first (their SKUs are blocked), otherwise in the order given. */
export function missingHoldingFirst<T extends { holding_days: number | null }>(rows: T[]): T[] {
  return [...rows.filter((r) => r.holding_days === null), ...rows.filter((r) => r.holding_days !== null)]
}

/**
 * The rows to show: name search (case-insensitive) and the All / Holding missing / Edited filter. "Holding missing"
 * goes by the saved holding, so a row does not disappear while its holding is being typed in.
 */
export function filterSettingsRows<T extends { supplier: string; holding_days: number | null }>(
  rows: T[],
  query: string,
  filter: SettingsFilter,
  edited: ReadonlySet<string>,
): T[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => {
    if (q && !r.supplier.toLowerCase().includes(q)) return false
    if (filter === 'missing') return r.holding_days === null
    if (filter === 'edited') return edited.has(r.supplier)
    return true
  })
}

const SHORT_FIELD: Record<SettingField, string> = {
  holding_days: 'Holding',
  moq: 'MOQ',
  lead_time_days: 'Lead time',
  order_cycle_weeks: 'Order cycle',
  // lines written before holding moved to days and the cycle to weeks
  holding_months: 'Holding (months)',
  order_cycle_months: 'Order cycle (months)',
  deleted: 'Deleted',
}

/** The setting's name in the change log, e.g. "Lead time". */
export function logFieldLabel(field: SettingField): string {
  return SHORT_FIELD[field]
}

/** "2026-11-26" -> "Today, 26 Nov"; the same year -> "25 Nov"; an earlier year -> "25 Nov 2025". `today` is ISO. */
export function logDayLabel(isoDay: string, today: string): string {
  const full = fmtDate(isoDay)
  const short = full.replace(/ \d{4}$/, '')
  if (isoDay === today) return `Today, ${short}`
  return isoDay.slice(0, 4) === today.slice(0, 4) ? short : full
}

/** Change-log entries grouped by the day they were made, in the order given (the API sends newest first). */
export function groupLogByDay<T extends { changed_at: string }>(
  entries: T[],
  today: string,
): { day: string; label: string; entries: T[] }[] {
  const groups: { day: string; label: string; entries: T[] }[] = []
  for (const e of entries) {
    const day = e.changed_at.slice(0, 10)
    let group = groups.find((g) => g.day === day)
    if (!group) {
      group = { day, label: logDayLabel(day, today), entries: [] }
      groups.push(group)
    }
    group.entries.push(e)
  }
  return groups
}

/** A principal's settings as they were before any were saved: what a new principal starts from. */
function unsaved(supplier: string): SupplierSettingView {
  return { supplier, holding_days: null, moq: 0, lead_time_days: null, order_cycle_weeks: 4, sku_count: 0, saved: false }
}

function sameSettings(a: SupplierSettings, b: SupplierSettings): boolean {
  return (
    a.holding_days === b.holding_days &&
    (a.moq ?? 0) === (b.moq ?? 0) &&
    a.lead_time_days === b.lead_time_days &&
    a.order_cycle_weeks === b.order_cycle_weeks
  )
}

/**
 * A settings file read for review: the rows with any principal not listed yet added (unsaved, nothing set, so its
 * values show as changes), the principals whose values the file changes (in file order) and those it adds.
 * Principals the file leaves out are left as they are.
 */
export function mergeImport(
  rows: SupplierSettingView[],
  imported: SupplierSettings[],
): { rows: SupplierSettingView[]; changed: string[]; added: string[] } {
  const listed = new Map(rows.map((r) => [r.supplier, r]))
  const added = imported.filter((s) => !listed.has(s.supplier)).map((s) => s.supplier)
  const changed = imported.filter((s) => {
    const row = listed.get(s.supplier)
    return !row || !sameSettings(row, s)
  })
  return {
    rows: added.length === 0 ? rows : [...rows, ...added.map(unsaved)],
    changed: changed.map((s) => s.supplier),
    added,
  }
}

/**
 * The suppliers whose edited holding, MOQ, lead time or order cycle differs from the loaded values, as full rows to save.
 * Values are compared as parsed numbers; a cleared holding or lead time is included as null.
 */
export function changedSettings(
  original: SupplierSettingView[],
  edited: Record<string, EditedSettings>,
): SupplierSettings[] {
  const out: SupplierSettings[] = []
  for (const o of original) {
    const e = edited[o.supplier]
    if (!e) continue
    if (
      e.holding_days !== o.holding_days ||
      e.moq !== o.moq ||
      e.lead_time_days !== o.lead_time_days ||
      e.order_cycle_weeks !== o.order_cycle_weeks
    ) {
      out.push({
        supplier: o.supplier,
        holding_days: e.holding_days,
        moq: e.moq,
        lead_time_days: e.lead_time_days,
        order_cycle_weeks: e.order_cycle_weeks,
      })
    }
  }
  return out
}
