import { fmtQty } from './format'
import { skuArrivals, weekEnd, weekStart, type PlanMode } from './mode'
import type { SkuResult } from '../types'

/**
 * The SKU drawer's "Stock by week" chart: a projection of stock on hand at the start of each week from the plan
 * date, worked out on the frontend from figures already on the SKU. It follows the order plan's day-by-day rules
 * (start at sellable stock; each day its SIT lands, then the day's demand is used) with two differences, both so the
 * chart shows what the planner would see on the shelf:
 * - a planned order lands on its order date plus the lead time (the order plan counts it on the order date), and
 * - stock never goes below 0 (sales missed while out of stock are not made up later).
 */

export const PROJECTION_WEEKS = 10

const DAY_MS = 24 * 60 * 60 * 1000
const EPS = 1e-9

// ISO dates are handled as UTC midnights so time zones and daylight saving never shift a day.
function toUtc(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
}

/** The ISO date `n` days after `date`. */
export function addDays(date: string, n: number): string {
  return new Date(toUtc(date) + n * DAY_MS).toISOString().slice(0, 10)
}

const monthDays = new Map<string, number>()

function daysInMonth(month: string): number {
  let n = monthDays.get(month)
  if (n === undefined) {
    n = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
    monthDays.set(month, n)
  }
  return n
}

/** The ISO date after `date`, without making a Date: the day walks below take a step per day of the year. */
function nextDay(date: string): string {
  const day = Number(date.slice(8, 10))
  if (day < daysInMonth(date.slice(0, 7))) return `${date.slice(0, 8)}${String(day + 1).padStart(2, '0')}`
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  return month === 12 ? `${year + 1}-01-01` : `${date.slice(0, 5)}${String(month + 1).padStart(2, '0')}-01`
}

/** The ISO date of the last day of a "YYYY-MM" month. */
export function monthEnd(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, '0')}`
}

export type ArrivalKind = 'sit' | 'commit' | 'order'

/** Stock landing on a day: SIT from the file, a commit, or a planned order (on its order date + lead time). */
export interface Landing {
  kind: ArrivalKind
  date: string // the day it lands
  cartons: number
  orderedOn?: string // orders only: the day the order is placed
}

export interface StockWeek {
  start: string // ISO date the week starts (the plan date, then every 7 days)
  stock: number // cartons on hand at the start of the week, after anything landing that day
  weekDemand: number // the demand over the 7 days from `start`
  low: boolean // stock is below one week's demand
  runsOut: boolean // stock on hand falls to 0 during this week
  landings: Landing[] // what landed since the previous week's start (for the first week: on the plan date)
}

export type StockProjection =
  | {
      kind: 'chart'
      weeks: StockWeek[]
      buffer: number | null
      ordersIncluded: boolean // false in the forecast mode and for an older run without an order plan
      leadTimeDays: number | null
    }
  | { kind: 'none'; reason: 'blocked' | 'no-demand' }

/** The days a forecast week's demand is used on: its days other than Sundays, or all its days when it has none. */
function demandDays(start: string, end: string): string[] {
  const days: string[] = []
  for (let day = start; day <= end; day = nextDay(day)) days.push(day)
  const working = days.filter((day) => new Date(toUtc(day)).getUTCDay() !== 0)
  return working.length > 0 ? working : days
}

/**
 * A day's demand, as the backend's weekly.daily_demand works it out: in a month the weekly forecast shapes, the
 * day's week's demand ÷ its demand days (0 on Sundays); in any other month, its month's demand (the 12-month plan's,
 * else avg sales) ÷ the month's days.
 */
function dailyDemand(sku: SkuResult): (day: string) => number {
  const byMonth = new Map((sku.monthly ?? []).map((m) => [m.month, m.demand]))
  const perDay = new Map<string, number>()
  const shaped = new Set<string>()
  for (const week of sku.demand_weeks ?? []) {
    shaped.add(week.start.slice(0, 7))
    const days = demandDays(week.start, week.end)
    for (const day of days) perDay.set(day, week.cartons / days.length)
  }
  return (day) => {
    const month = day.slice(0, 7)
    if (shaped.has(month)) return perDay.get(day) ?? 0
    return (byMonth.get(month) ?? sku.avg_sales ?? 0) / daysInMonth(month)
  }
}

/** The forecast demand of the week of the month starting on `start`, from the plan date (backend actuals._forecast). */
export function forecastInWeek(sku: SkuResult, planDate: string, start: string): number {
  const daily = dailyDemand(sku)
  let total = 0
  for (let day = start > planDate ? start : planDate; day <= weekEnd(start); day = nextDay(day)) total += daily(day)
  return Math.round(total * 100) / 100
}

/** Planned orders above 0 as landings: the order plan's (plan mode only), each on its order date + lead time. */
function orderLandings(sku: SkuResult, mode: PlanMode): Landing[] {
  if (mode !== 'plan' || sku.order_plan === null) return []
  const lead = sku.lead_time_days ?? 0
  return sku.order_plan
    .flatMap((m) => m.orders)
    .filter((o) => o.qty > 0)
    .map((o) => ({ kind: 'order' as const, date: addDays(o.date, lead), cartons: o.qty, orderedOn: o.date }))
}

/** Everything landing from the plan date, by day: SIT and commits, then planned orders (order plan only). */
function landingsByDay(sku: SkuResult, planDate: string, mode: PlanMode): Map<string, Landing[]> {
  const landings: Landing[] = [
    ...skuArrivals(sku, planDate).map((a) => ({
      kind: a.source === 'commit' ? ('commit' as const) : ('sit' as const),
      date: a.date,
      cartons: a.cartons,
    })),
    ...orderLandings(sku, mode),
  ]
  const byDay = new Map<string, Landing[]>()
  for (const l of landings) byDay.set(l.date, [...(byDay.get(l.date) ?? []), l])
  return byDay
}

/**
 * The plan table's stock view: stock left at the end of each day in `ends` (ISO dates, ascending), by the same rules
 * as the chart: sellable stock on the plan date, plus SIT, commits and (order plan only) planned orders on the day
 * they land, less each day's demand, never below 0. null for a day before the plan date, and for every day when
 * holding is not set.
 */
export function stockAtEnds(sku: SkuResult, planDate: string, mode: PlanMode, ends: string[]): (number | null)[] {
  if (sku.holding_days === null || ends.length === 0) return ends.map(() => null)
  const walk = stockWalk(sku, planDate, mode, ends[ends.length - 1])
  return ends.map((end) => walk.get(end)?.stock ?? null)
}

/**
 * Each period's sales (ascending first and last days, e.g. weeks or months), by stockAtEnds' rules: the demand of its
 * days from the plan date, but only what is on hand once stock runs out. null for a period ending before the plan
 * date, and for every period when holding is not set.
 */
export function salesInPeriods(
  sku: SkuResult,
  planDate: string,
  mode: PlanMode,
  periods: { start: string; end: string }[],
): (number | null)[] {
  if (sku.holding_days === null || periods.length === 0) return periods.map(() => null)
  const walk = stockWalk(sku, planDate, mode, periods.reduce((last, p) => (p.end > last ? p.end : last), planDate))
  return periods.map((p) => {
    if (p.end < planDate) return null
    let sold = 0
    for (let day = p.start < planDate ? planDate : p.start; day <= p.end; day = nextDay(day)) sold += walk.get(day)?.sold ?? 0
    return sold
  })
}

type Walk = Map<string, { stock: number; sold: number }>

// Each SKU's walks, kept while the SKU object lives: the plan table asks for a row's stock several times (openings,
// closings, sales) and on every redraw, and the walk is the same each time. A plan's SKU objects are never changed in
// place (an edit or a recalculation brings new ones), so a walk can't go stale. Keyed by plan date and mode; a walk
// to a later day serves every earlier one.
const walks = new WeakMap<SkuResult, Map<string, { last: string; walk: Walk }>>()

/** Day by day from the plan date to (at least) `last`: the stock left at the day's end and what was sold that day. */
function stockWalk(sku: SkuResult, planDate: string, mode: PlanMode, last: string): Walk {
  let mine = walks.get(sku)
  if (!mine) walks.set(sku, (mine = new Map()))
  const key = `${planDate}|${mode}`
  const kept = mine.get(key)
  if (kept && kept.last >= last) return kept.walk
  const walk = walkDays(sku, planDate, mode, last)
  mine.set(key, { last, walk })
  return walk
}

function walkDays(sku: SkuResult, planDate: string, mode: PlanMode, last: string): Walk {
  const daily = dailyDemand(sku)
  const byDay = landingsByDay(sku, planDate, mode)
  // A week with actual sales sells nothing on its days but the last, which sells the actual (as backend actuals.py).
  const actual = new Map((sku.actual_weeks ?? []).map((w) => [w.start, w]))
  const walk = new Map<string, { stock: number; sold: number }>()
  let stock = Math.max(0, sku.sellable)
  for (let day = planDate; day <= last; day = nextDay(day)) {
    for (const l of byDay.get(day) ?? []) stock += l.cartons
    const week = actual.get(weekStart(day))
    const demand = week ? (day === week.end ? week.cartons : 0) : daily(day)
    const sold = Math.min(stock, demand)
    stock -= sold
    walk.set(day, { stock, sold })
  }
  return walk
}

/**
 * The stock at the start of each week (each week's first day, ascending), before that day's landings and sales:
 * the end of the day before, by stockAtEnds' rules. The week holding the plan date starts on the plan date with sellable stock;
 * a week ending before the plan date, and every week when holding is not set, has none.
 */
export function stockAtWeekStarts(sku: SkuResult, planDate: string, mode: PlanMode, starts: string[]): (number | null)[] {
  return stockAtPeriodStarts(sku, planDate, mode, starts.map((s) => ({ start: s, end: weekEnd(s) })))
}

/**
 * The opening stock of each period (ascending first and last days, e.g. weeks or months): the stock before its first
 * day's landings and sales, so the end of the period before. The period holding the plan date opens on the plan date
 * with sellable stock; a period ending before the plan date, and every period when holding is not set, has none.
 */
export function stockAtPeriodStarts(
  sku: SkuResult,
  planDate: string,
  mode: PlanMode,
  periods: { start: string; end: string }[],
): (number | null)[] {
  const ends = stockAtEnds(sku, planDate, mode, periods.map((p) => addDays(p.start, -1)))
  return periods.map((p, i) => {
    if (sku.holding_days === null || p.end < planDate) return null
    return p.start <= planDate ? Math.max(0, sku.sellable) : ends[i]
  })
}

/** A planned order landing: placed on `ordered`, on hand from `lands` (the order date + the lead time). */
export interface OrderLanding {
  ordered: string
  lands: string
  cartons: number
}

/** The planned orders above 0 by the first day of the week they land in (order plan only; none in the forecast). */
export function orderLandingsByWeek(sku: SkuResult, mode: PlanMode): Map<string, OrderLanding[]> {
  return orderLandingsBy(sku, mode, weekStart)
}

/** The planned orders above 0 by the month ("YYYY-MM") they land in (order plan only). */
export function orderLandingsByMonth(sku: SkuResult, mode: PlanMode): Map<string, OrderLanding[]> {
  return orderLandingsBy(sku, mode, (date) => date.slice(0, 7))
}

function orderLandingsBy(sku: SkuResult, mode: PlanMode, period: (date: string) => string): Map<string, OrderLanding[]> {
  const byPeriod = new Map<string, OrderLanding[]>()
  for (const l of orderLandings(sku, mode)) {
    const key = period(l.date)
    byPeriod.set(key, [...(byPeriod.get(key) ?? []), { ordered: l.orderedOn ?? l.date, lands: l.date, cartons: l.cartons }])
  }
  return byPeriod
}

/** Projected stock for the next `weeks` weeks from the plan date; 'none' when holding is not set or there is no demand. */
export function stockByWeek(
  sku: SkuResult,
  planDate: string,
  mode: PlanMode,
  weeks = PROJECTION_WEEKS,
): StockProjection {
  if (sku.holding_days === null) return { kind: 'none', reason: 'blocked' }
  if (sku.avg_sales === null || sku.avg_sales <= 0) return { kind: 'none', reason: 'no-demand' }

  const daily = dailyDemand(sku)
  const byDay = landingsByDay(sku, planDate, mode)

  const out: StockWeek[] = []
  let stock = Math.max(0, sku.sellable)
  let pending: Landing[] = [] // landed since the last week start
  for (let i = 0; i < weeks * 7; i++) {
    const day = addDays(planDate, i)
    for (const l of byDay.get(day) ?? []) {
      stock += l.cartons
      pending.push(l)
    }
    if (i % 7 === 0) {
      let weekDemand = 0
      for (let d = 0; d < 7; d++) weekDemand += daily(addDays(day, d))
      out.push({ start: day, stock, weekDemand, low: stock < weekDemand - EPS, runsOut: false, landings: pending })
      pending = []
    }
    const before = stock
    stock = Math.max(0, stock - daily(day))
    if (before > EPS && stock <= EPS) out[out.length - 1].runsOut = true
  }
  return {
    kind: 'chart',
    weeks: out,
    buffer: sku.buffer,
    ordersIncluded: mode === 'plan' && sku.order_plan !== null,
    leadTimeDays: sku.lead_time_days,
  }
}

/** The chart's note on what the projection is built from: the weekly-forecast demand for a shaped SKU. */
export function projectionNote(sku: SkuResult): string {
  const demand = sku.demand_weeks ? 'the demand placed by the weekly forecast' : 'avg sales'
  return `A projection from sellable stock, ${demand} and the stock in transit landing on its day.`
}

/** A short figure for a narrow chart column: "1,600", then "12.3k" and "123k" from 10,000. */
export function fmtCompact(n: number): string {
  const abs = Math.abs(n)
  if (abs < 10_000) return fmtQty(Math.round(n))
  const k = n / 1000
  return `${abs < 100_000 ? Math.round(k * 10) / 10 : Math.round(k)}k`
}

/** Each week's landings added up by kind (SIT, commit, order), in that order, for the chart's tags. */
export function landingTotals(week: StockWeek): { kind: ArrivalKind; cartons: number }[] {
  const kinds: ArrivalKind[] = ['sit', 'commit', 'order']
  return kinds
    .map((kind) => ({ kind, cartons: week.landings.filter((l) => l.kind === kind).reduce((s, l) => s + l.cartons, 0) }))
    .filter((t) => t.cartons > 0)
}
